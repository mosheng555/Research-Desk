import re
import base64
from itertools import groupby
from statistics import median

import fitz

EMAIL = re.compile(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}')
LABEL = re.compile(r'^(abstract|keywords?|index terms|ccs concepts)(?:\s*[:.—–-]\s*|\s*$)', re.I)
INTRO = re.compile(r'^(?:1\s*\.?\s+)?introduction\s*$', re.I)
NUMBERED = re.compile(r'^\d+(?:\.\d+)*\.?\s+[A-Za-z][^.!?]{1,105}$')
CAPTION = re.compile(r'^(?:fig(?:ure)?\.?|table|algorithm)\s+[A-Z]?\d+[.:\s]', re.I)
PAGE_NUMBER = re.compile(r'^\d{1,4}$')
BULLET = re.compile(r'^[•◦▪]\s*')
LIST_ITEM = re.compile(r'^\d{1,3}[.)]\s+')
STANDALONE_HEADING = re.compile(
    r'^(abstract|introduction|methods?|related work|results?|discussion|conclusions?|references|acknowledgments)$', re.I)
EQUATION_NUMBER = re.compile(r'^\(\s*\d+[a-z]?\s*\)$', re.I)
MATH_FONT = re.compile(r'math|^cm(?:mi|sy|ex|bsy)|^(?:tx|px)(?:sys|syb|mia|ex)|LibertineTZ|^ms[ab]m', re.I)
MATH_CHAR = re.compile(r'[\U0001d400-\U0001d7ff\u0370-\u03ff\u2190-\u22ff\u27c0-\u2aff]')
MATH_OPERATOR = re.compile(r'[=<>+*/^|−±×÷≤≥≠∼≈⋅·]')
PROSE_WORD = re.compile(r'[A-Za-z]{2,}')


def read_lines(page, positioned=False):
    rows = []
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES
    for index, block in enumerate(page.get_text('rawdict' if positioned else 'dict', flags=flags)['blocks']):
        for line in block.get('lines', []):
            # Vertical preprint identifiers belong to the original margin.
            if line.get('dir', (1, 0))[0] < .95:
                continue
            spans = line['spans']
            if positioned:
                for span in spans:
                    span['text'] = ''.join(char['c'] for char in span['chars'])
            text = ''.join(span['text'] for span in spans).strip()
            if not text:
                continue
            x, y, right, bottom = line['bbox']
            if PAGE_NUMBER.fullmatch(text) and (y < 25 or bottom > page.rect.height - 25):
                continue
            visible = [span for span in spans if span['text'].strip()]
            bold_runs = [''.join(span['text'] for span in group).strip()
                         for bold, group in groupby(spans, key=lambda span: bool(span['flags'] & 16)) if bold]
            rows.append({'x': x, 'y': y, 'right': right, 'bottom': bottom, 'text': text,
                         'size': max(span['size'] for span in spans), 'block': index,
                         'bold': any(span['flags'] & 16 for span in spans),
                         'all_bold': all(span['flags'] & 16 for span in visible),
                         'starts_bold': bool(visible[0]['flags'] & 16),
                         'ends_bold': bool(visible[-1]['flags'] & 16),
                         'emphasis': [phrase for phrase in bold_runs if any(c.isalnum() for c in phrase)],
                         **({'spans': spans, 'baseline': max(visible, key=lambda s: len(s['text'].strip()))['origin'][1],
                             'color': visible[0]['color']} if positioned else {})})
    return rows


def join_lines(lines, preserve_hyphens=False):
    text = ''
    for line in lines:
        value = line['text']
        if text.endswith('-') and (re.match(r'^[A-Z0-9]', value) or preserve_hyphens and re.match(r'^[a-z]', value)):
            text += value
        elif re.search(r'[a-z][\u00ad-]$', text) and re.match(r'^[a-z]', value):
            text = text[:-1] + value
        else:
            text = (text + ' ' + value).strip()
    return text


def first_page_front(rows, cut, width):
    """Use email coordinates to keep each name, affiliation and email together."""
    front = [line for line in rows if line['y'] < cut]
    if not front:
        return []
    candidates = [line for line in front if len(line['text']) >= 12 and not EMAIL.search(line['text'])]
    top_size = max((line['size'] for line in candidates), default=0)
    largest = [line for line in candidates if line['size'] >= top_size * .94 and line['right'] - line['x'] >= width * .18]
    title = []
    if largest and top_size >= median([line['size'] for line in front]) * 1.16:
        first = min(largest, key=lambda line: line['y'])
        title = sorted([line for line in largest if line['block'] == first['block'] or
                        first['y'] <= line['y'] <= first['y'] + top_size * 2.1], key=lambda line: (line['y'], line['x']))
    result = [{'kind': 'title', 'text': join_lines(title)}] if title else []
    remaining = [line for line in front if line not in title]
    # A separated email is a high-confidence anchor for a typeset author card.
    anchors = sorted([line for line in remaining if EMAIL.fullmatch(line['text'])], key=lambda line: line['y'])
    bands = []
    for anchor in anchors:
        if not bands or anchor['y'] - bands[-1][0]['y'] > max(9, anchor['size'] * 1.8):
            bands.append([])
        bands[-1].append(anchor)
    title_end = max((line['bottom'] for line in title), default=0)
    start = title_end - 1
    used = set()
    for band in bands:
        bottom = max(line['bottom'] for line in band) + 2
        seeds = sorted(band, key=lambda line: line['x'])
        columns = [[] for _ in seeds]
        for line in remaining:
            if not start <= line['y'] < bottom or line['right'] - line['x'] > width * .47:
                continue
            midpoint = (line['x'] + line['right']) / 2
            column = min(range(len(seeds)), key=lambda i: abs(midpoint - (seeds[i]['x'] + seeds[i]['right']) / 2))
            columns[column].append(line)
            used.add(id(line))
        cards = ['\n'.join(line['text'] for line in sorted(column, key=lambda line: (line['y'], line['x'])))
                 for column in columns if column]
        if cards:
            result.append({'kind': 'authors', 'cards': cards})
        start = bottom
    leftovers = [line['text'] for line in sorted(remaining, key=lambda line: (line['y'], line['x'])) if id(line) not in used]
    if leftovers:
        result.append({'kind': 'meta', 'text': '\n'.join(leftovers)})
    return result


def body_order(rows, width):
    middle = width / 2
    bucket = lambda line: 'left' if line['right'] <= middle + 7 else 'right' if line['x'] >= middle - 7 else 'wide'
    lanes = {'left': [], 'right': []}
    for line in rows:
        lane = bucket(line)
        if lane != 'wide':
            lanes[lane].append(line)
    two_columns = all(len(lines) >= 4 and sum(len(line['text']) for line in lines) > 150 for lines in lanes.values())
    if not two_columns:
        return [sorted(rows, key=lambda line: (round(line['y'], 1), line['x']))]
    ordered = []
    pending = {'left': [], 'right': [], 'wide': []}
    for line in sorted(rows, key=lambda line: (round(line['y'], 1), line['x'])):
        lane = bucket(line)
        # Full-width headings and text break the column flow. Short centered labels stay in the nearest column.
        if lane == 'wide' and line['right'] - line['x'] >= width * .52:
            if pending['left'] or pending['right']:
                ordered.extend(bucket for bucket in pending.values() if bucket)
                pending = {'left': [], 'right': [], 'wide': []}
            pending['wide'].append(line)
            continue
        if pending['wide']:
            ordered.append(pending['wide'])
            pending['wide'] = []
        if lane == 'wide':
            lane = 'left' if line['x'] < width * .45 else 'right'
        pending[lane].append(line)
    ordered.extend(bucket for bucket in pending.values() if bucket)
    return ordered


def merge_heading_numbers(lines):
    merged = []
    for line in lines:
        if merged:
            previous = merged[-1]
            if (previous['bold'] and line['bold'] and re.fullmatch(r'\d+(?:\.\d+)*\.?', previous['text'])
                    and abs(previous['bottom'] - line['bottom']) <= 3
                    and 0 <= line['x'] - previous['right'] <= 30):
                merged[-1] = {**line, 'text': previous['text'] + ' ' + line['text'], 'x': previous['x']}
                continue
        merged.append(line)
    return merged


def body_blocks(lanes):
    result = []
    normal = median([line['size'] for lane in lanes for line in lane] or [10])
    for lane in lanes:
        paragraph = []
        paragraph_kind = 'body'

        def flush():
            if paragraph:
                result.append({'kind': paragraph_kind, 'text': join_lines(paragraph)})
                paragraph.clear()

        for line in merge_heading_numbers(lane):
            text = line['text']
            marker = LABEL.match(text)
            heading = INTRO.fullmatch(text) or (len(text) <= 110 and line['bold'] and
                                                 (NUMBERED.fullmatch(text) or line['size'] >= normal * 1.14))
            if marker or heading:
                flush()
                heading_text = marker.group(1) if marker else text
                result.append({'kind': 'heading', 'text': heading_text})
                following = text[marker.end():].strip() if marker else ''
                if following:
                    paragraph_kind = 'keywords' if re.match(r'keywords?|index terms', heading_text, re.I) else 'body'
                    paragraph.append({**line, 'text': following})
                continue
            is_caption = bool(CAPTION.match(text))
            if paragraph:
                previous = paragraph[-1]
                if is_caption or line['y'] - previous['bottom'] > max(3.5, line['size'] * .42) or (
                        paragraph_kind != 'caption' and line['block'] != previous['block'] and
                        re.search(r'[.!?]$', previous['text'])):
                    flush()
            if not paragraph:
                paragraph_kind = 'caption' if is_caption else 'body'
            paragraph.append(line)
        flush()
    return result


def translation_layout(page, number):
    rows = read_lines(page)
    cut = min((line['y'] for line in rows if LABEL.match(line['text']) or INTRO.fullmatch(line['text'])), default=0)
    # Only interpret document metadata when a front section is identifiable.
    cover = number == 1 and page.rect.height * .09 < cut < page.rect.height * .68
    front = first_page_front(rows, cut - .8, page.rect.width) if cover else []
    body = [line for line in rows if line['y'] >= cut - .8] if cover else rows
    blocks = front + body_blocks(body_order(body, page.rect.width))
    return {'blocks': blocks, 'width': page.rect.width, 'height': page.rect.height}


def scan_blocks(page, recognize):
    bounds = page.rect
    scale = min(2, 2400 / max(bounds.width, bounds.height))
    image = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
    try:
        lines = recognize(image.tobytes('png'))
    except ImportError:
        return []
    blocks = []
    for row in lines:
        text = row['text'].strip()
        if (row['confidence'] < .75 or not re.search(r'[A-Za-z]{3}', text) or EMAIL.search(text)
                or MATH_CHAR.search(text) or re.search(r'\b[A-Za-z\d]\s*[=^_]\s*\S', text)):
            continue
        x, y = zip(*row['box'])
        width, height = row['pixels']
        box = fitz.Rect(min(x) * bounds.width / width, min(y) * bounds.height / height,
                        max(x) * bounds.width / width, max(y) * bounds.height / height) & bounds
        if box.is_empty or box.width < box.height or abs(y[1] - y[0]) > (max(y) - min(y)) * .45:
            continue
        page.draw_rect(box, color=None, fill=(1, 1, 1))
        blocks.append({'kind': 'body', 'text': text, 'bbox': list(box), 'size': box.height,
                       'leading': box.height, 'align': 'left'})
    return blocks


def is_positioned_heading(line, normal):
    text = line['text']
    return (line['all_bold'] and len(text) <= 115 and not CAPTION.match(text) and
            (NUMBERED.fullmatch(text) or STANDALONE_HEADING.fullmatch(text) or line['size'] >= normal * 1.17))


def continues_positioned_paragraph(group, line, normal):
    first, previous = group[0], group[-1]
    size = line['size']
    step = line['baseline'] - previous['baseline']
    limit = 1.7 if any(math_span(span) for span in previous['spans']) else 1.55
    if (not size * .35 < step <= size * limit or abs(previous['size'] - size) >= 1.25 or
            min(previous['right'], line['right']) <= max(previous['x'], line['x']) or
            BULLET.match(line['text']) or (CAPTION.match(line['text']) and
            not re.search(r'\b(?:in|see|of|as|from|to|and|by)\s*$', previous['text'], re.I))):
        return False
    if is_positioned_heading(first, normal) or is_positioned_heading(line, normal):
        return (first['block'] == line['block'] and first['size'] >= normal * 1.35 and
                line['size'] >= normal * 1.35 and first['all_bold'] and line['all_bold'])
    if LIST_ITEM.match(line['text']) or (previous['all_bold'] and not line['all_bold'] and
                                        len(group) == 1 and not LIST_ITEM.match(first['text'])):
        return False
    if first['block'] != line['block'] and re.search(r'[.!?][”"\')\]]*$', previous['text']):
        return False
    if LIST_ITEM.match(first['text']) and first['block'] == line['block']:
        return abs(line['x'] - first['x']) <= size * 2.5
    return (BULLET.match(first['text']) or CAPTION.match(first['text']) or
            line['x'] < min(first['x'], previous['x']) + size * .78)


def paragraph_emphasis(group):
    phrases = []
    continues = False
    for row in group:
        current = row['emphasis']
        if continues and row['starts_bold'] and current:
            phrases[-1] += ' ' + current[0]
            phrases.extend(current[1:])
        else:
            phrases.extend(current)
        continues = bool(current and row['ends_bold'])
    return list(dict.fromkeys(phrases))[:12]


def protected_graphics(page, images):
    # A single filled rectangle is commonly a shaded abstract, not a diagram.
    paths = [path for path in page.get_drawings() if not (
        path['type'] == 'f' and len(path['items']) == 1 and path['items'][0][0] == 're')]
    graphics = images + (page.cluster_drawings(drawings=paths) if paths else [])
    return [rect for rect in graphics if rect.width > 20 and rect.height > 14
            and rect.get_area() < page.rect.get_area() * .85]


def intersects_graphic(line, protected):
    box = fitz.Rect(line['x'], line['y'], line['right'], line['bottom'])
    return any((box & area).get_area() > box.get_area() * .24 for area in protected)


def row_box(row):
    return fitz.Rect(row['x'], row['y'], row['right'], row['bottom'])


def math_span(span):
    return bool(MATH_FONT.search(span['font']) or MATH_CHAR.search(span['text']))


def equation_rows(rows, bounds, normal):
    """Collect numbered displays, including disconnected braces, limits and conditions."""
    displays = set()
    for number, label in enumerate(rows):
        if not EQUATION_NUMBER.fullmatch(label['text']):
            continue
        # Equation numbers sit at a column's far edge. In-line references have no isolated row there.
        box = row_box(label)
        nearby = [(i, row) for i, row in enumerate(rows) if i != number and
                  box.x1 - bounds.width * .46 < (row['x'] + row['right']) / 2 < box.x0 and
                  row_box(row).y0 < box.y1 + normal * .55 and row_box(row).y1 > box.y0 - normal * .55 and
                  (prose_words(row) < 3 and (any(math_span(span) for span in row['spans']) or
                   bool(MATH_OPERATOR.search(row['text'])) or re.fullmatch(r'(?:min|max|argmin|argmax)', row['text'])) or
                   re.match(r'^\W*(?:if|otherwise)\b', ' '.join(
                      span['text'] for span in row['spans'] if not math_span(span)), re.I))]
        if not any(any(math_span(span) or MATH_OPERATOR.search(span['text']) for span in row['spans'])
                   for _, row in nearby):
            continue
        displays.add(number)
        displays.update(i for i, row in nearby if not EQUATION_NUMBER.fullmatch(row['text']))
    return displays


def prose_words(row):
    return sum(len(PROSE_WORD.findall(span['text'])) for span in row['spans'] if not math_span(span))


def standalone_equation(row):
    if any(math_span(span) for span in row['spans']) and prose_words(row) < 2:
        return True
    words = PROSE_WORD.findall(row['text'].lower())
    return bool(MATH_OPERATOR.search(row['text']) and not any(word not in {
        'sin', 'cos', 'tan', 'log', 'exp', 'min', 'max', 'argmin', 'argmax', 'softmax', 'linear',
    } for word in words))


def merge_positioned_lines(rows, normal, width):
    """Recover lines split by column paragraph numbering or inline math baselines."""
    # A narrow gutter can be smaller than the gap between a list number and its text.
    # Detect repeated prose on either side before joining fragments on the same baseline.
    middle = width / 2
    long_rows = [r for r in rows if r['right'] - r['x'] >= width * .20 and prose_words(r) >= 3]
    left = [r['right'] for r in long_rows if middle - width * .12 < r['right'] < middle]
    right = [r['x'] for r in long_rows if middle < r['x'] < middle + width * .12]
    gutter = (median(left) + median(right)) / 2 if min(len(left), len(right)) >= 4 else None
    merged = []
    for row in sorted(rows, key=lambda line: (line['baseline'], line['x'])):
        nearest = [
            base for base in merged if abs(base['baseline'] - row['baseline']) <= .9
            and min(base['right'], row['right']) - max(base['x'], row['x']) >= -normal * 1.55
            and not (gutter and base['block'] != row['block'] and
                     min(base['right'] - base['x'], row['right'] - row['x']) > width * .20 and
                     min(base['x'], row['x']) < gutter < max(base['x'], row['x']))
            and not (gutter and max(base['x'], row['x']) >= gutter - normal * .4
                     and min(base['right'], row['right']) <= gutter + normal * .4
                     and min(base['x'], row['x']) < gutter - normal
                     and max(base['right'], row['right']) > gutter + normal)
            and base['color'] == row['color']
        ]
        if not nearest:
            merged.append(row)
            continue
        base = max(nearest, key=lambda item: min(item['right'], row['right']) - max(item['x'], row['x']))
        parts = sorted((base, row), key=lambda item: item['x'])
        base.update(x=parts[0]['x'], y=min(base['y'], row['y']), right=max(base['right'], row['right']),
                    bottom=max(base['bottom'], row['bottom']), size=max(base['size'], row['size']),
                    text=' '.join(item['text'] for item in parts),
                    spans=[span for item in parts for span in item['spans']],
                    all_bold=base['all_bold'] and row['all_bold'],
                    emphasis=[word for item in parts for word in item['emphasis']],
                    starts_bold=parts[0]['starts_bold'], ends_bold=parts[-1]['ends_bold'])
    if gutter:
        # A protruding hyphen must not reserve space in the opposite column.
        # Keep the original glyph bounds for redaction, clip only the layout box.
        for row in merged:
            if row['x'] < gutter - width * .2 and gutter < row['right'] < gutter + 1.3 * normal:
                row['right'] = gutter
    return sorted(merged, key=lambda line: (round(line['baseline'], 1), line['x']))


def attach_inline_parts(rows, normal):
    prose = [row for row in rows if prose_words(row) >= 2]
    anchors_by_id = {id(row) for row in prose}
    attached = set()
    for row in rows:
        if id(row) in anchors_by_id or not any(math_span(span) for span in row['spans']):
            continue
        anchors = [base for base in prose if row['color'] == base['color'] and
                   abs(base['baseline'] - row['baseline']) <= normal * .56 and
                   min(base['right'], row['right']) - max(base['x'], row['x']) >= -normal * .65]
        if not anchors:
            continue
        base = min(anchors, key=lambda line: abs(line['baseline'] - row['baseline']))
        base['spans'] = sorted(base['spans'] + row['spans'], key=lambda span: span['bbox'][0])
        base['x'] = min(base['x'], row['x'])
        base['right'] = max(base['right'], row['right'])
        base['y'] = min(base['y'], row['y'])
        base['bottom'] = max(base['bottom'], row['bottom'])
        attached.add(id(row))
    return [row for row in rows if id(row) not in attached]


ATOM = re.compile(r'\s+|[A-Za-z]+|\d+(?:\.\d+)?|.', re.S)


def formula_atoms(row):
    atoms = []
    last_right = None
    for span in row['spans']:
        if last_right is not None and span['bbox'][0] - last_right > row['size'] * .2:
            atoms.append((' ', fitz.Rect(), False))
        last_right = span['bbox'][2]
        for match in ATOM.finditer(span['text']):
            value = match[0]
            chars = span['chars'][match.start():match.end()]
            if value.isspace() or not value.isprintable():
                atoms.append((value if value.isspace() else '', fitz.Rect(), False))
                continue
            box = fitz.Rect(chars[0]['bbox'])
            for char in chars[1:]:
                box |= fitz.Rect(char['bbox'])
            protected = (MATH_FONT.search(span['font']) or MATH_CHAR.search(value) or
                         (value == span['text'].strip() and len(value) <= 8 and
                          abs(median(char['origin'][1] for char in chars) - row['baseline']) > .95) or
                         re.fullmatch(r'[=<>±×÷−≤≥≠∼≈|]', value))
            atoms.append((value, box, bool(protected)))
    return atoms


def protect_inline(page, row, assets, strokes):
    atoms = formula_atoms(row)
    values = [atom[0] for atom in atoms]
    selected = [atom[2] for atom in atoms]
    seeds = [index for index, marked in enumerate(selected) if marked]
    for seed in seeds:
        for direction in (-1, 1):
            index = seed + direction
            while 0 <= index < len(atoms):
                value = values[index]
                if not value.strip():
                    index += direction
                    continue
                if ((selected[index] or re.fullmatch(r"[()\[\]{}=<>+*/^|−±×÷≤≥≠∼≈⋅·ˆ’′]|\d+(?:\.\d+)?", value))
                    and not (direction == -1 and value in (')', ']', '}') and not selected[index])
                    or value in ('clip', 'max', 'min', 'log', 'exp', 'argmin', 'argmax')):
                    selected[index] = True
                    index += direction
                    continue
                # Interior delimiters belong to a formula, terminal punctuation to the sentence.
                after = index + direction
                while 0 <= after < len(atoms) and not values[after].strip():
                    after += direction
                if value in ',;:' and 0 <= after < len(atoms) and selected[after]:
                    selected[index] = True
                    index = after
                    continue
                break
    for index, value in enumerate(values[1:-1], 1):
        if not value.strip() and selected[index-1] and selected[index+1]:
            selected[index] = True
    text = []
    offset = 0
    for marked, group in groupby(range(len(atoms)), key=lambda index: selected[index]):
        indices = list(group)
        value = ''.join(values[index] for index in indices)
        if not marked:
            text.append(value)
            offset = indices[-1] + 1
            continue
        box = fitz.Rect()
        for index in indices:
            box |= atoms[index][1]
        box &= page.rect
        if not box.is_empty:
            box = (box + (-.25, -.2, .25, .2)) & page.rect
        if box.is_empty:
            text.append(value)
        else:
            # Render the original glyphs, including the PDF's actual superscripts and custom math fonts.
            image = page.get_pixmap(matrix=fitz.Matrix(4, 4), clip=box, alpha=True, annots=False)
            token = '⟦M' + str(len(assets) + 1) + '⟧'
            assets.append({'token': token, 'text': value.strip(), 'width': box.width, 'size': row['size'],
                           'depth': max(0, box.y1 - row['baseline']),
                           'png': base64.b64encode(image.tobytes('png')).decode('ascii')})
            for stroke, margin in strokes:
                if stroke in box:
                    page.add_redact_annot(stroke + (-margin, -margin, margin, margin), fill=False, cross_out=False)
            text.append((' ' if offset and values[offset-1].isspace() else '') + token + ' ')
        offset = indices[-1] + 1
    return ''.join(text).strip()


def adjacent_prose(source, number, first):
    if not 1 <= number <= len(source):
        return ''
    page = source[number - 1]
    rows = read_lines(page)
    images = [fitz.Rect(image['bbox']) for image in page.get_image_info()]
    if any((image & page.rect).get_area() >= page.rect.get_area() * .85 for image in images):
        return ''
    protected = protected_graphics(page, images)
    captions = {line['block'] for line in rows if CAPTION.match(line['text'])}
    rows = [line for line in rows
            if .08 * page.rect.height < line['y'] < .91 * page.rect.height
            and len(line['text']) > 36 and line['block'] not in captions
            and not intersects_graphic(line, protected)]
    flow = [line for lane in body_order(rows, page.rect.width) for line in lane]
    return join_lines(flow[:2] if first else flow[-2:], preserve_hyphens=True)[:320]


def positioned_layout(source, number, recognize):
    """Retain the source artwork and reserve the original prose rectangles for XeLaTeX."""
    with fitz.open() as document:
        document.insert_pdf(source, from_page=number - 1, to_page=number - 1, links=False, annots=False)
        page = document[0]
        if page.rotation:
            page.remove_rotation()
        bounds = page.rect
        graphics = [fitz.Rect(image['bbox']) for image in page.get_image_info()]
        rows = read_lines(page, positioned=True)
        if any((image & bounds).get_area() >= bounds.get_area() * .85 for image in graphics):
            return {'blocks': scan_blocks(page, recognize), 'width': bounds.width, 'height': bounds.height, 'scan': True,
                    'background': base64.b64encode(document.tobytes(garbage=4, deflate=True)).decode('ascii')}
        paths = page.get_drawings()
        protected = protected_graphics(page, graphics)
        # An editable callout with a small number of background paths is ordinary prose.
        protected = [area for area in protected if any((area & image).get_area() > area.get_area() * .5 for image in graphics)
                     or sum((path['rect'] in area) or (area & path['rect']).get_area() > 0 for path in paths) > 3
                     or sum(len(PROSE_WORD.findall(line['text'])) >= 5 and row_box(line) in area
                            for line in rows) < 4]
        figures = sorted([rect & bounds for rect in protected if rect.get_area() > bounds.get_area() * .007],
                         key=lambda area: (-area.get_area(), area.y0))[:16]
        figures = [rect for rect in figures if not rect.is_empty]
        figure_scale = min(1, 900 / max(bounds.width, bounds.height))
        source_figures = [base64.b64encode(page.get_pixmap(
            matrix=fitz.Matrix(figure_scale, figure_scale), clip=rect, colorspace=fitz.csGRAY
        ).tobytes()).decode('ascii') for rect in figures]
        normal = median([line['size'] for line in rows] or [10])
        displayed = equation_rows(rows, bounds, normal)
        candidates = [line for i, line in enumerate(rows) if i not in displayed and not intersects_graphic(line, protected)]
        merged = attach_inline_parts(merge_positioned_lines(candidates, normal, bounds.width), normal)
        groups = []
        for lane in body_order(merged, bounds.width):
            previous = None
            for line in lane:
                box = row_box(line) & bounds
                running_head = (box.y0 < bounds.height * .095 or box.y1 > bounds.height * .94) and line['size'] < normal * .79
                if box.is_empty or running_head or standalone_equation(line) or EQUATION_NUMBER.fullmatch(line['text']):
                    previous = None
                    continue
                if previous and line['color'] == previous['color'] and continues_positioned_paragraph(groups[-1], line, normal):
                    groups[-1].append(line)
                else:
                    groups.append([line])
                previous = line
        blocks, assets = [], []
        # Fraction bars set as simple strokes belong to the original inline formula.
        strokes = [(path['rect'] + (-.05, -.1, .05, .1), max(.8, (path['width'] or .5) * 5 + .1))
                   for path in paths if len(path['items']) == 1 and path['items'][0][0] == 'l' and
                   path['rect'].height < .05 and path['rect'].width < 100]
        occupied = protected + [row_box(row) for row in merged] + [row_box(rows[i]) for i in displayed]
        for group in groups:
            text = join_lines(group, preserve_hyphens=True)
            if EMAIL.search(text) or not re.search(r'[a-zA-Z]{3}', text):
                continue
            bold = all(row['all_bold'] for row in group)
            heading = is_positioned_heading(group[0], normal) or bool(STANDALONE_HEADING.fullmatch(text))
            short_prose = number > 1 and (len(PROSE_WORD.findall(text)) >= 2 or
                                          re.fullmatch(r'[A-Za-z][a-z-]{2,}[.!?]', text))
            if len(text) < 20 and not (INTRO.fullmatch(text) or LABEL.match(text) or heading or short_prose):
                continue
            box = fitz.Rect(min(r['x'] for r in group), min(r['y'] for r in group),
                            max(r['right'] for r in group), max(r['bottom'] for r in group)) & bounds
            if box.width < 8 or box.height < 4:
                continue
            first_asset = len(assets)
            text = join_lines([{**row, 'text': protect_inline(page, row, assets, strokes)} for row in group])
            # Erase exactly the spans that will be replaced, including detached subscripts.
            for row in group:
                for span in row['spans']:
                    glyphs = [char for char in span['chars'] if not char['c'].isspace() and not char.get('synthetic')]
                    if not glyphs:
                        continue
                    band = fitz.Rect()
                    for char in glyphs:
                        left, top, right, bottom = char['bbox']
                        baseline = char['origin'][1]
                        if right > left:
                            band |= fitz.Rect(left, min(top, baseline - span['size'] * .3),
                                              right, max(bottom, baseline + span['size'] * .12))
                    if not band.is_empty:
                        page.add_redact_annot(band, fill=False, cross_out=False)
            bullet = BULLET.match(text)
            kind = 'caption' if CAPTION.match(text) else 'heading' if heading or LABEL.match(text) else 'body'
            emphasis = paragraph_emphasis(group) if not bold else []
            indent = max(0, group[0]['x'] - box.x0)
            continuation = median([row['x'] - box.x0 for row in group[1:]]) if bullet and len(group) > 1 else 0
            size = median(row['size'] for row in group)
            leading = median(b['baseline'] - a['baseline'] for a, b in zip(group, group[1:])) if len(group) > 1 else size * 1.13
            centered = all(abs((row['x'] + row['right'] - box.x0 - box.x1) / 2) <= size * .32 for row in group)
            centered = centered and abs((box.x0 + box.x1 - bounds.width) / 2) <= size * 1.15 and (
                bold or LABEL.match(text))
            justified = len(group) > 2 and not bullet and not bold and all(
                box.x1 - row['right'] <= size * .45 for row in group[:-1])
            own_rows = {tuple(row_box(row)) for row in group}
            next_y = min((area.y0 for area in occupied if tuple(area) not in own_rows and area.y0 > box.y0 + .5
                          and min(area.x1, box.x1) > max(area.x0, box.x0) + .3), default=bounds.height)
            fit_height = max(1, min(next_y - box.y0 - .7, box.height + size * .7))
            blocks.append({'kind': kind, 'text': text[bullet.end():] if bullet else text, 'bbox': list(box),
                           'size': size, 'leading': leading, 'fitHeight': fit_height,
                           'align': 'center' if centered else ('justify' if justified else 'left'),
                           'bold': bold, 'emphasis': emphasis, 'indent': indent,
                           'bullet': bool(bullet), 'continuation': continuation, 'color': group[0]['color'],
                           'math': [{'token': item['token'], 'text': item['text']} for item in assets[first_asset:]]})
        # Keep short sentence endings split at the column boundary with the hyphenated word.
        for left, right in zip(blocks, blocks[1:]):
            if (left['kind'] == right['kind'] == 'body' and left['bbox'][2] < right['bbox'][0]
                    and left['bbox'][1] > right['bbox'][1] and left['text'].endswith('-')):
                tail = re.match(r'[a-z][a-z -]{0,45}[.!?]\s+(?=[A-Z])', right['text'])
                if tail:
                    left['text'] += tail.group().rstrip()
                    right['text'] = right['text'][tail.end():]
        if blocks:
            page.apply_redactions(images=0, graphics=1, text=0)
        background = document.tobytes(garbage=4, deflate=True)
        prose = [block for block in blocks if block['kind'] == 'body' and len(block['text']) > 60]
        context = {}
        if prose and re.match(r'^[a-z]', prose[0]['text']):
            context['before'] = adjacent_prose(source, number - 1, first=False)
        if prose and not re.search(r'[.!?][”"\')\]]*$', prose[-1]['text']):
            context['after'] = adjacent_prose(source, number + 1, first=True)
        return {'blocks': blocks, 'mathAssets': assets, 'context': context, 'width': bounds.width, 'height': bounds.height,
                'figures': [list(rect) for rect in figures], 'sourceFigures': source_figures, 'figureScale': figure_scale,
                'background': base64.b64encode(background).decode('ascii')}
