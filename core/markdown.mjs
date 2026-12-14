function tableRow(line) {
  if(!line.includes('|'))return null;
  const source=line.trim();
  const cells=[];
  let cell='';
  for(let index=0;index<source.length;index++){
    const char=source[index];
    if(char==='\\'&&['|','\\'].includes(source[index+1])){
      cell+=source[++index];
    }else if(char==='|'){
      cells.push(cell.trim());
      cell='';
    }else cell+=char;
  }
  if(!cells.length)return null;
  if(source.startsWith('|'))cells.shift();
  if(!source.endsWith('|')||cell)cells.push(cell.trim());
  return cells;
}

const alignment=cell=>cell.endsWith(':')?(cell.startsWith(':')?'center':'right'):'left';

export function markdownBlocks(text) {
  const lines=text.split(/\r?\n/);
  const blocks=[];
  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    const math=blockMath(line,lines,index);
    if(math){
      blocks.push({type:'math',text:math.text});
      if(math.tail)blocks.push({type:'line',text:math.tail});
      index=math.end;
      continue;
    }
    const fence=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){
      const content=[];
      const closes=new RegExp('^ {0,3}'+fence[1][0]+'{'+fence[1].length+',}[ \\t]*$');
      while(++index<lines.length&&!closes.test(lines[index]))content.push(lines[index]);
      blocks.push({type:'code',text:content.join('\n')});
      continue;
    }
    const header=tableRow(line);
    const separator=header?.length&&index+1<lines.length?tableRow(lines[index+1]):null;
    if(!header?.length||separator?.length!==header.length||!separator.every(cell=>/^:?-{3,}:?$/.test(cell))){
      blocks.push({type:'line',text:line});
      continue;
    }
    const rows=[];
    index++;
    while(index+1<lines.length){
      const next=lines[index+1];
      if(/^\s*(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|`{3,}|~{3,})/.test(next))break;
      const cells=tableRow(next);
      if(!cells?.length)break;
      const width=header.length;
      const row=cells.slice(0,width);
      if(cells.length>width)row[width-1]=cells.slice(width-1).join(' | ');
      while(row.length<width)row.push('');
      rows.push(row);
      index++;
    }
    blocks.push({type:'table',header,align:separator.map(alignment),rows});
  }
  return blocks;
}

function blockMath(line,lines,index) {
  const source=line.trim();
  const open=source.startsWith('$$')?'$$':source.startsWith('\\[')?'\\[':null;
  if(!open)return null;
  const close=open==='$$'?'$$':'\\]';
  const inside=source.slice(open.length);
  const firstClose=inside.indexOf(close);
  if(firstClose>=0)return firstClose===inside.length-close.length?{text:inside.slice(0,firstClose).trim(),end:index}:null;
  const content=[inside];
  for(let end=index+1;end<lines.length;end++){
    const next=lines[end].trim();
    const endDelimiter=next.indexOf(close);
    if(endDelimiter>=0)return {text:[...content,next.slice(0,endDelimiter)].join('\n').trim(),end,tail:next.slice(endDelimiter+close.length).trim()};
    content.push(lines[end]);
  }
  return null;
}

export function decodeMathEntities(text) {
  return text.replace(/&(?:#x0*a0|#0*160|nbsp|amp|lt|gt);/gi,value=>({
    '&amp;':'&','&lt;':'<','&gt;':'>',
  })[value.toLowerCase()]??' ');
}

export function normalizeTex(text) {
  return decodeMathEntities(text).trim()
    .replace(/\\+_(?=\{|\d)/g,'_')
    .replace(/\\{2,}(?=[{}]|(?:frac|left|right|cdot|times|cup|cap|sum|sqrt|vec|align|text)\b)/g,'\\');
}

export function inlineParts(text) {
  const tokens=/(?<code>`[^\n`]+`)|(?<strong>\*\*[^*\n]+\*\*)|(?<double>(?<![\\$])\$\$(?!\$)[^$\n]+?(?<!\\)\$\$(?!\$))|(?<single>(?<![\\$])\$(?!\$)[^$\n]+?(?<!\\)\$(?!\$))|(?<latex>\\\([^\n]+?\\\)|\\\[[^\n]+?\\\])|(?<br>\\?<br[ \t]*\/?[ \t]*>|&lt;br[ \t]*\/?[ \t]*&gt;)/gi;
  const parts=[];
  let offset=0;
  for(const match of text.matchAll(tokens)){
    if(match.index>offset)parts.push({type:'text',text:text.slice(offset,match.index)});
    const {code,strong,double,single,latex,br}=match.groups;
    if(code)parts.push({type:'code',text:code.slice(1,-1)});
    if(strong)parts.push({type:'strong',text:strong.slice(2,-2)});
    if(double||latex)parts.push({type:'math',text:(double??latex).slice(2,-2)});
    if(single)parts.push({type:'math',text:single.slice(1,-1)});
    if(br)parts.push({type:'break',text:''});
    offset=match.index+match[0].length;
  }
  if(offset<text.length)parts.push({type:'text',text:text.slice(offset)});
  return parts;
}

// Reading cards store provenance separately in ref/quote. Only remove citation
// markers from generated prose, never from quoted sources, code or equations.
const protectedSpan=/(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|(?<![\\$])\$(?!\$)[^$]+?(?<!\\)\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/gu;
const citation=/[【〔［\[]\s*(?:(?:片段|原文|来源|文献|引用|source|ref)\s*)?[:：]?\s*(?:[0-9０-９]+(?:\s*[,，、;；至到–—-]\s*[0-9０-９]+)*)?\s*[\]】〕］]/giu;

function withoutCitations(prose) {
  return prose.replace(citation,(mark,index,text)=>{
    const before=text.slice(Math.max(0,index-30),index);
    // Retain array subscripts and numerical intervals in plain text.
    if(/(?:\b[a-zA-Z]|[a-z_]\w*_\w+|array|arr|list|data|matrix|tensor|vector)$/u.test(before))return mark;
    if(/^\[\s*0\s*[,，]/u.test(mark)||/(?:区间|取值|范围|维度|向量|数组|矩阵|索引|interval|range|[=∈])\s*(?:为|是|在|内|[:：])?\s*$/iu.test(before))return mark;
    return '';
  }).replace(/[ \t]+(?=[，。；：、！？）])/gu,'').replace(/[ \t]{2,}/gu,' ');
}

// A JSON string containing a single backslash before "tau", "frac" etc.
// is legal JSON, but becomes a control character after parsing.
function restoreMath(span) {
  return span.replace(/\t(?=au\b|heta\b|imes\b|ext\b|anh\b|op\b)/gu,'\\t')
    .replace(/\f(?=rac\b|orall\b)/gu,'\\f').replace(/[\u0008](?=eta\b|ar\b|oldsymbol\b|egin\b)/gu,'\\b')
    .replace(/\r(?=ight\b|ho\b|angle\b)/gu,'\\r').replace(/\n(?=abla\b|eq\b|u\b)/gu,'\\n')
    .replace(/\\{2,}(?=(?:phi|varphi|tau|alpha|beta|gamma|theta|lambda|sigma|mu|pi|Delta|mathcal|mathbb|mathbf|mathrm|mathit|frac|sqrt|cdot|times|sum|vec|text)\b)/gu,'\\');
}

export function summaryMarkup(value) {
  return String(value??'').split(protectedSpan).map((part,index)=>{
    if(index%2)return part.startsWith('`')?part:restoreMath(part);
    return withoutCitations(part.replace(/\\([[\]【】])/gu,'$1'))
      .replace(/\\\*/gu,'*');
  }).join('').trim().replace(/^[*•]\s+(?=\S)/u,'');
}
