import base64
import csv
import io
import json
import os
import posixpath
import re
import sys
import zipfile
import unicodedata
from pathlib import Path
from pathlib import PurePosixPath
from contextlib import redirect_stdout

from defusedxml import ElementTree

MAX_OUTPUT_CHARS = 4_000_000
OFFICE_TYPES = {'.docx', '.xlsx', '.pptx'}
IMAGES = {'.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'}
ocr_engine = None


def check_office(content):
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = archive.infolist()
        if len(entries) > 15000 or sum(item.file_size for item in entries) > 180_000_000:
            raise ValueError('Office 文件展开尺寸超限')
        for item in entries:
            path = PurePosixPath(item.filename)
            if path.is_absolute() or '..' in path.parts or '\\' in item.filename or ':' in item.filename:
                raise ValueError('Office 文件含不安全的内部路径')


def decode(content):
    encodings = ('utf-16', 'utf-8-sig', 'gb18030') if content.startswith((b'\xff\xfe', b'\xfe\xff')) else ('utf-8-sig', 'gb18030')
    for encoding in encodings:
        try:
            text = content.decode(encoding)
        except UnicodeDecodeError:
            continue
        if '\x00' not in text:
            return text
    raise ValueError('未能识别文本编码')


def ocr(content):
    global ocr_engine
    import numpy as np
    from PIL import Image, ImageOps
    from rapidocr_onnxruntime import RapidOCR

    Image.MAX_IMAGE_PIXELS = 25_000_000
    with Image.open(io.BytesIO(content)) as original:
        image = ImageOps.exif_transpose(original).convert('RGB')
        image.thumbnail((2400, 2400))
    if ocr_engine is None:
        ocr_engine = RapidOCR()
    output, _ = ocr_engine(np.array(image)[:, :, ::-1].copy())
    return [{'text': item[1], 'box': item[0], 'confidence': float(item[2]), 'pixels': list(image.size)} for item in (output or [])]


def embedded_media(archive, ext):
    names = set(archive.namelist())
    slides = sorted((name for name in names if re.fullmatch(r'ppt/slides/slide\d+\.xml', name)), key=lambda name: int(re.search(r'(\d+)\.xml', name)[1]))
    parts = ['word/document.xml'] if ext == '.docx' else slides
    for part in parts:
        directory, name = posixpath.split(part)
        rels = directory + '/_rels/' + name + '.rels'
        if rels not in names or part not in names:
            continue
        targets = {node.attrib.get('Id'):node.attrib['Target'] for node in ElementTree.fromstring(archive.read(rels))
                   if node.attrib.get('Type','').endswith('/image') and node.attrib.get('TargetMode') != 'External' and 'Target' in node.attrib}
        used = set()
        for node in ElementTree.fromstring(archive.read(part)).iter():
            relationship = next((value for key, value in node.attrib.items() if key.endswith('}embed')), None)
            if relationship not in targets or relationship in used:
                continue
            used.add(relationship)
            raw = targets[relationship]
            member = posixpath.normpath(raw.lstrip('/') if raw.startswith('/') else posixpath.join(directory,raw))
            if member not in names or PurePosixPath(member).suffix.lower() not in IMAGES:
                continue
            page = int(re.search(r'(\d+)\.xml', part)[1]) if ext == '.pptx' else None
            yield member, page


def media_preview(ext, content, index):
    check_office(content)
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = list(embedded_media(archive, ext))
        if not 1 <= index <= len(entries):
            raise ValueError('嵌入图片定位不可用')
        member, _ = entries[index - 1]
        return extract(PurePosixPath(member).suffix.lower(), archive.read(member), 1)


def extract(ext, content, preview_page=None):
    chunks, warnings = [], []
    remaining = MAX_OUTPUT_CHARS

    def add(location, value, **extra):
        nonlocal remaining
        text = str(value).strip()
        if not text or remaining <= 0:
            return
        for start in range(0, min(len(text), remaining), 1500):
            piece = text[max(0, start - 100):min(start + 1500, len(text))]
            chunks.append({'location': location, 'text': piece, **extra})
        remaining -= len(text)

    if ext in OFFICE_TYPES:
        check_office(content)
    def add_media():
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            items=list(embedded_media(archive,ext))
            if len(items)>12:
                warnings.append('嵌入图片较多，已提取前 12 张，其余可在原文件中查看')
            for index,(member,page) in enumerate(items[:12],1):
                label=(f'第 {page} 张幻灯片 · ' if page else '') + f'嵌入图片 {index} · {posixpath.basename(member)}'
                try:
                    lines=ocr(archive.read(member))
                except (ImportError,OSError,ValueError):
                    lines=[]
                if not lines:
                    add(label,'此图片未提取到可用文字。可预览图片。',mediaIndex=index,page=page)
                for line in lines:
                    add(label,line.pop('text'),mediaIndex=index,page=page,**line)
    if ext == '.pdf':
        import fitz
        with fitz.open(stream=content, filetype='pdf') as doc:
            if doc.needs_pass:
                raise ValueError('请先解锁加密 PDF')
            if len(doc) > 1000:
                warnings.append('仅解析前 1000 页，请拆分剩余页面后导入')
            if preview_page is not None:
                if not 1 <= preview_page <= len(doc):
                    raise ValueError('页面编号超出范围')
                page = doc[preview_page - 1]
                scale = min(1.5, 1600 / max(page.rect.width, page.rect.height, 1))
                return {'preview': base64.b64encode(page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).tobytes('png')).decode(), 'mime':'image/png', 'bounds':[page.rect.width, page.rect.height]}
            ocr_unavailable = False
            for index in range(min(len(doc), 1000)):
                page = doc[index]
                blocks = [(x0, y0, x1, y1, content) for x0, y0, x1, y1, content, _, kind in page.get_text('blocks', sort=True) if kind == 0 and content.strip()]
                if blocks:
                    for x0, y0, x1, y1, text in blocks:
                        add(f'第 {index + 1} 页', text, page=index + 1, box=[x0,y0,x1,y1])
                    try:
                        drawings=page.get_drawings()
                        if 7 <= len(drawings) <= 1500:
                            for table_no,table in enumerate(page.find_tables(paths=drawings).tables[:8],1):
                                for row_no,row in enumerate(table.extract()[:120],1):
                                    add(f'第 {index + 1} 页 · 表 {table_no} · 行 {row_no}', ' | '.join(f'{column}={value}' for column,value in enumerate(row,1) if value),page=index+1,box=list(table.bbox))
                    except Exception:
                        warnings.append(f'第 {index + 1} 页表格结构未能还原，已保留原始文字')
                elif not ocr_unavailable:
                    try:
                        scale = min(2.0, 2400 / max(page.rect.width, page.rect.height, 1))
                        lines = ocr(page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).tobytes('png'))
                        for row in lines:
                            add(f'第 {index + 1} 页 · OCR', page=index + 1, **{'value':row.pop('text')}, **row)
                        if not lines:
                            warnings.append(f'第 {index + 1} 页 OCR 未识别到文字')
                    except ImportError:
                        warnings.append(f'OCR 组件不可用，扫描页从第 {index + 1} 页起未识别')
                        ocr_unavailable = True
    elif ext in IMAGES:
        from PIL import Image, ImageOps
        Image.MAX_IMAGE_PIXELS = 25_000_000
        if preview_page is not None:
            with Image.open(io.BytesIO(content)) as original:
                image = ImageOps.exif_transpose(original).convert('RGB')
                image.thumbnail((1500, 1500))
                output = io.BytesIO()
                image.save(output, format='PNG')
                return {'preview':base64.b64encode(output.getvalue()).decode(), 'mime':'image/png', 'bounds':list(image.size)}
        try:
            for i, line in enumerate(ocr(content), 1):
                add(f'图片 · OCR 第 {i} 行', line.pop('text'), **line)
        except ImportError:
            warnings.append('未安装 OCR 组件，仍可预览并补录图片内容')
        if not chunks:
            warnings.append('没有识别到文字，请使用图片说明登记非文字内容')
    elif ext == '.docx':
        from docx import Document
        doc = Document(io.BytesIO(content))
        heading = ''
        for index, paragraph in enumerate(doc.paragraphs, 1):
            if paragraph.style.name.startswith('Heading'):
                heading = paragraph.text
            add(f'{heading + " · " if heading else ""}段落 {index}', paragraph.text)
        for index, table in enumerate(doc.tables, 1):
            for row, values in enumerate(table.rows, 1):
                add(f'表格 {index} · 行 {row}', ' | '.join(f'{column}={cell.text}' for column, cell in enumerate(values.cells, 1)))
        add_media()
    elif ext == '.xlsx':
        import openpyxl
        source = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=False, keep_links=False)
        values = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True, keep_links=False)
        try:
            for sheet in source:
                for row_no, (row, cache) in enumerate(zip(sheet.iter_rows(), values[sheet.title].iter_rows(values_only=True)), 1):
                    if remaining <= 0 or row_no > 30000:
                        warnings.append(f'{sheet.title} 超过解析上限')
                        break
                    cells = []
                    for cell, saved in zip(row, cache):
                        if cell.value is None:
                            continue
                        value = f'{cell.value}〔保存值: {saved if saved is not None else "未计算"}〕' if cell.data_type == 'f' else str(cell.value)
                        cells.append(f'{cell.coordinate}={value}')
                    add(f'{sheet.title} · 行 {row_no}', ' | '.join(cells))
        finally:
            source.close()
            values.close()
    elif ext == '.pptx':
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            numbered = re.compile(r'ppt/(slides/slide|notesSlides/notesSlide)(\d+)\.xml$')
            matches = sorted(((int(match[2]), match[1], name) for name in archive.namelist() if (match := numbered.fullmatch(name))))
            for page, kind, name in matches:
                root = ElementTree.fromstring(archive.read(name))
                values = [node.text for node in root.iter() if node.tag.endswith('}t') and node.text]
                add(f'第 {page} 张幻灯片' + (' · 备注' if kind.startswith('notes') else ''), '\n'.join(values), page=page)
            embedded = [name for name in archive.namelist() if name.startswith(('ppt/media/', 'ppt/charts/')) and not name.endswith('/')]
            if embedded:
                warnings.append('另含图片或图表：' + ', '.join(map(os.path.basename, embedded[:20])))
        add_media()
    elif ext == '.csv':
        source = decode(content)
        try:
            dialect = csv.Sniffer().sniff(source[:4000], delimiters=',;\t')
        except csv.Error:
            dialect = 'excel'
        for row_no, row in enumerate(csv.reader(io.StringIO(source), dialect), 1):
            if remaining <= 0:
                break
            add(f'CSV · 第 {row_no} 条', ' | '.join(f'{column}={value}' for column, value in enumerate(row, 1)))
    elif ext == '.json':
        value = json.loads(decode(content))
        entries = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else [('$', value)]
        for key, value in entries:
            add(f'JSON · {key}', json.dumps(value, ensure_ascii=False, indent=2))
    elif ext in {'.txt', '.md', '.log', '.tsv'}:
        lines = decode(content).splitlines()
        for start in range(0, len(lines), 12):
            if remaining <= 0:
                break
            add(f'第 {start + 1}–{min(start + 12, len(lines))} 行', '\n'.join(lines[start:start + 12]))
    else:
        raise ValueError('不支持的格式 ' + ext)
    if remaining <= 0:
        warnings.append('提取文字已达上限，后续内容需拆分导入')
    return {'chunks':chunks, 'warnings':warnings[:100]}


def write_docx(output):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    doc = Document()
    font = doc.styles['Normal']
    font.font.name = 'Microsoft YaHei'
    font.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), 'Microsoft YaHei')
    blocks = output.get('blocks')
    if blocks is None:
        blocks = [{'type': 'line', 'text': line} for line in output.get('markdown', '').splitlines()]
    align = {'left': WD_ALIGN_PARAGRAPH.LEFT, 'center': WD_ALIGN_PARAGRAPH.CENTER, 'right': WD_ALIGN_PARAGRAPH.RIGHT}
    for block in blocks:
        if block['type'] == 'table':
            table = doc.add_table(rows=0, cols=len(block['header']))
            table.style = 'Table Grid'
            for index, cells in enumerate([block['header'], *block['rows']]):
                row = table.add_row()
                if index == 0:
                    row._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
                for column, (cell, parts) in enumerate(zip(row.cells, cells)):
                    paragraph = cell.paragraphs[0]
                    paragraph.alignment = align[block['align'][column]]
                    for part in parts:
                        if part['type'] == 'break':
                            paragraph.add_run().add_break()
                            continue
                        run = paragraph.add_run(('$' + part['text'] + '$') if part['type'] == 'math' else part['text'])
                        run.bold = index == 0 or part['type'] == 'strong' or part.get('bold', False)
                        if part['type'] == 'code':
                            run.font.name = 'Consolas'
            continue
        line = block['text']
        if block['type'] == 'math':
            doc.add_paragraph('$$' + line + '$$')
            continue
        if block['type'] == 'code':
            doc.add_paragraph(line)
            continue
        match = re.match(r'^(#{1,6})\s+(.*)', line)
        if match:
            doc.add_heading(match[2], min(len(match[1]), 4))
        elif line.startswith('- '):
            doc.add_paragraph(line[2:], style='List Bullet')
        elif line.strip():
            doc.add_paragraph(line)
    buffer = io.BytesIO()
    doc.save(buffer)
    return {'base64':base64.b64encode(buffer.getvalue()).decode()}


def embeddings(request):
    import numpy as np
    import onnxruntime as ort
    model = Path(os.environ['COUNCIL_EMBEDDING_DIR'])
    vocabulary = json.loads((model / 'tokenizer.json').read_text(encoding='utf8'))['model']['vocab']
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model / 'model_int8.onnx'), options, providers=['CPUExecutionProvider'])
    tokenizer = re.compile(r'[\u3400-\u9fff\uf900-\ufaff]|[a-z0-9]+|[^\w\s]|[^\W_]', re.IGNORECASE)
    unknown = vocabulary['[UNK]']

    def encode(text):
        text = ''.join(character for character in unicodedata.normalize('NFKD', text.lower()) if unicodedata.category(character) != 'Mn')
        ids = [vocabulary['[CLS]']]
        for token in tokenizer.findall(text):
            if token in vocabulary:
                ids.append(vocabulary[token])
            elif len(token) > 64:
                ids.append(unknown)
            else:
                start, subtokens = 0, []
                while start < len(token):
                    end = len(token)
                    while end > start:
                        piece = token[start:end] if start == 0 else '##' + token[start:end]
                        if piece in vocabulary:
                            break
                        end -= 1
                    if end == start:
                        subtokens = [unknown]
                        break
                    subtokens.append(vocabulary[piece])
                    start = end
                ids.extend(subtokens)
            if len(ids) >= 255:
                break
        return ids[:255] + [vocabulary['[SEP]']]

    rows = request['texts']
    if not isinstance(rows, list) or len(rows) > 1500:
        raise ValueError('向量批次超限')
    result = []
    for start in range(0, len(rows), 12):
        sequences = [encode(str(value)[:4000]) for value in rows[start:start + 12]]
        width = max(map(len, sequences))
        ids = np.array([row + [vocabulary['[PAD]']] * (width - len(row)) for row in sequences], dtype=np.int64)
        attention = np.array([[1] * len(row) + [0] * (width - len(row)) for row in sequences], dtype=np.int64)
        inputs = {'input_ids':ids, 'attention_mask':attention, 'token_type_ids':np.zeros_like(ids)}
        inferred = session.run(None, {entry.name:inputs[entry.name] for entry in session.get_inputs()})[0]
        values = inferred[:, 0, :] if inferred.ndim == 3 else inferred
        values = values / np.maximum(np.linalg.norm(values, axis=1, keepdims=True), 1e-9)
        result += [base64.b64encode(row.astype('<f4').tobytes()).decode() for row in values]
    return {'embeddings':result}


if __name__ == '__main__':
    try:
        operation = sys.argv[1]
        content = sys.stdin.buffer.read(105_000_001)
        if len(content) > 105_000_000:
            raise ValueError('处理大小超限')
        with redirect_stdout(sys.stderr):
            if operation == 'docx':
                response = write_docx(json.loads(content))
            elif operation == 'embed':
                response = embeddings(json.loads(content))
            elif operation == 'arxiv-feed':
                if len(content) > 2_000_000 or b'<!DOCTYPE' in content.upper():
                    raise ValueError('arXiv 响应异常')
                root = ElementTree.fromstring(content)
                atom = '{http://www.w3.org/2005/Atom}'
                if root.tag != atom + 'feed':
                    raise ValueError('arXiv 没有返回 Atom 题录')
                papers = []
                for entry in root.findall(atom + 'entry'):
                    identifier = entry.findtext(atom + 'id', '').strip()
                    match = re.fullmatch(r'https?://arxiv\.org/abs/((?:\d{4}\.\d{4,5}|[a-z][a-z.-]+/\d{7})(?:v\d+)?)', identifier, re.I)
                    if not match:
                        raise ValueError('arXiv 返回了错误条目，请检查检索词后重试')
                    title = ' '.join(entry.findtext(atom + 'title', '').split())
                    abstract = ' '.join(entry.findtext(atom + 'summary', '').split())
                    if title and abstract:
                        doi = entry.findtext('{http://arxiv.org/schemas/atom}doi', '').strip()
                        papers.append({'id': match[1], 'title': title[:600], 'abstract': abstract[:8000], 'doi': doi[:260]})
                total = root.findtext('{http://a9.com/-/spec/opensearch/1.1/}totalResults', '')
                response = {'papers': papers, 'returned': len(root.findall(atom + 'entry')),
                            'total': int(total) if total.isdecimal() else None}
            elif operation == 'pdf-merge':
                import fitz
                with fitz.open() as merged:
                    for item in json.loads(content):
                        with fitz.open(stream=base64.b64decode(item), filetype='pdf') as part:
                            merged.insert_pdf(part)
                    response = {'pdf': base64.b64encode(merged.tobytes(garbage=4, deflate=True)).decode('ascii')}
            elif operation == 'pdf-overlay-translation':
                import fitz
                background, overlay = (base64.b64decode(item) for item in json.loads(content))
                with fitz.open(stream=background, filetype='pdf') as original, \
                        fitz.open(stream=overlay, filetype='pdf') as translation:
                    if len(original) != 1 or len(translation) != 1:
                        raise ValueError('原页和译文必须各包含一页')
                    page = original[0]
                    translated = translation[0]
                    if abs(page.rect.width - translated.rect.width) > .1 or abs(page.rect.height - translated.rect.height) > .1:
                        raise ValueError('译文尺寸与原文页不一致')
                    if translated.get_contents():
                        page.show_pdf_page(page.rect, translation, 0, keep_proportion=False)
                    response = {'pdf': base64.b64encode(original.tobytes(garbage=4, deflate=True)).decode('ascii')}
            elif operation == 'pdf-pages':
                import fitz
                with fitz.open(stream=content, filetype='pdf') as document:
                    if document.needs_pass:
                        raise ValueError('此 PDF 已加密，请先解锁')
                    if len(document) == 0:
                        raise ValueError('PDF 没有可阅读的页面')
                    response = {'pages':len(document)}
            elif operation == 'pdf-review-figures':
                import fitz
                payload = json.loads(content)
                affected = []
                with fitz.open(stream=base64.b64decode(payload['pdf']), filetype='pdf') as translated:
                    page = translated[0]
                    scale = payload['scale']
                    for index, region in enumerate(payload['regions']):
                        source = fitz.Pixmap(base64.b64decode(payload['source'][index]))
                        clip = fitz.Rect(*(value * (page.rect.height if i % 2 else page.rect.width)
                                           for i, value in enumerate(region)))
                        result = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=clip, colorspace=fitz.csGRAY)
                        # Compare overlapping interiors with one pixel of tolerance for PDF rasterization.
                        height = min(source.height, result.height)
                        width = min(source.width, result.width)
                        reference, output = source.samples, result.samples
                        ink = changed = 0
                        for y in range(1, height - 1):
                            for x in range(1, width - 1):
                                pixel = reference[y * source.width + x]
                                if pixel > 155:
                                    continue
                                ink += 1
                                if all(output[(y + dy) * result.width + x + dx] > pixel + 60
                                       for dy in (-1, 0, 1) for dx in (-1, 0, 1)):
                                    changed += 1
                        if ink >= 30 and changed > ink * .15:
                            affected.append(index)
                response = {'affected': affected}
            elif operation == 'pdf-translation-layout':
                import fitz
                from pdf_layout import translation_layout
                with fitz.open(stream=content, filetype='pdf') as document:
                    number = int(sys.argv[2])
                    response = translation_layout(document[number - 1], number)
            elif operation == 'pdf-positioned-layout':
                import fitz
                from pdf_layout import positioned_layout
                with fitz.open(stream=content, filetype='pdf') as document:
                    response = positioned_layout(document, int(sys.argv[2]), ocr)
            elif operation == 'pdf-text-pages':
                import fitz
                with fitz.open(stream=content, filetype='pdf') as document:
                    pages = []
                    requested = [int(value) for value in sys.argv[2].split(',')] if len(sys.argv) > 2 else range(1, len(document) + 1)
                    for number in requested:
                        page = document[number-1]
                        text = page.get_text(sort=True).strip()
                        readable = len(re.findall(r'\w', text)) >= 28 and text.count('\ufffd') <= max(2, len(text) * .025)
                        pages.append({'page': number, 'text': text[:18000], 'readable': readable, 'truncated': len(text) > 18000})
                    response = {'pages': pages}
            elif operation == 'pdf-quote':
                import fitz
                with fitz.open(stream=content, filetype='pdf') as document:
                    page = document[int(sys.argv[2])-1]
                    quote = base64.b64decode(sys.argv[3]).decode('utf-8')
                    candidates = [quote] if len(quote) <= 240 else []
                    candidates.extend(line.strip()[:220] for line in quote.splitlines()[:20] if len(line.strip()) >= 8)
                    boxes = []
                    for phrase in dict.fromkeys(candidates):
                        if not phrase.strip():
                            continue
                        matches = page.search_for(phrase)
                        for match in matches[:5]:
                            rect = match * page.rotation_matrix
                            box = [rect.x0 / page.rect.width, rect.y0 / page.rect.height,
                                   rect.width / page.rect.width, rect.height / page.rect.height]
                            if box not in boxes:
                                boxes.append(box)
                        if len(boxes) >= 16 or phrase == quote and boxes:
                            break
                    response = {'boxes': boxes[:16]}
            elif operation == 'pdf-region':
                import fitz
                with fitz.open(stream=content, filetype='pdf') as document:
                    number = int(sys.argv[2])
                    if not 1 <= number <= len(document):
                        raise ValueError('原文页码超出范围')
                    page = document[number - 1]
                    x0, y0, x1, y1 = map(float, sys.argv[3:7])
                    clip = fitz.Rect(x0 * page.rect.width, y0 * page.rect.height,
                                     x1 * page.rect.width, y1 * page.rect.height)
                    scale = min(5, 1800 / max(clip.width, clip.height, 1))
                    image = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=clip, alpha=False)
                    response = {'preview':base64.b64encode(image.tobytes('png')).decode('ascii'),'mime':'image/png'}
            elif operation == 'vision-page':
                import fitz
                with fitz.open(stream=content, filetype='pdf') as document:
                    page = document[int(sys.argv[2])-1]
                    scale = min(3.0, 1700 / max(page.rect.width,page.rect.height,1))
                    image = page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
                    response = {'preview':base64.b64encode(image.tobytes('jpeg',jpg_quality=88)).decode('ascii'),'mime':'image/jpeg'}
            elif operation == 'media':
                response = media_preview(sys.argv[2],content,int(sys.argv[3]))
            else:
                response = extract(sys.argv[2], content, int(sys.argv[3]) if len(sys.argv) > 3 else None)
        sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False, default=lambda v: v.tolist()).encode('utf-8'))
    except Exception as error:
        sys.stdout.buffer.write(json.dumps({'error':str(error)}, ensure_ascii=False).encode('utf-8'))
        sys.exit(1)
