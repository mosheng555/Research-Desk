import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { id, now } from './store.mjs';
import { BGE_VERSION, embeddingSettings, embeddingVersion, qwenEmbedding } from './embedding.mjs';

const worker = fileURLToPath(new URL('../resources/worker.py', import.meta.url));
export const formats = ['txt','md','json','pdf','png','jpg','jpeg','webp','bmp','tif','tiff','docx','xlsx','csv','pptx','tsv','log'];

export function documentWorker(args, input, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const script = worker.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2');
    const { PATH, Path, SystemRoot, SYSTEMROOT, TEMP, TMP, USERPROFILE, LOCALAPPDATA, OMP_NUM_THREADS } = process.env;
    const child = spawn(process.env.COUNCIL_PYTHON || 'python', [script, ...args], {
      windowsHide:true, stdio:['pipe','pipe','pipe'], env:{ PATH, Path, SystemRoot, SYSTEMROOT, TEMP, TMP, USERPROFILE, LOCALAPPDATA, OMP_NUM_THREADS, PYTHONIOENCODING:'utf-8', PYTHONPATH:process.env.COUNCIL_PYTHON_LIBS, COUNCIL_EMBEDDING_DIR:process.env.COUNCIL_EMBEDDING_DIR },
    });
    const output = [];
    let length = 0;
    const cancelled=()=>{child.kill();reject(signal.reason);};
    signal?.addEventListener('abort',cancelled,{once:true});
    const timeout = setTimeout(() => { child.kill(); reject(new Error('文件处理超时，请拆分文件后重试')); }, 240000);
    child.stdout.on('data', data => {
      length += data.length;
      if (length > 35_000_000) { child.kill(); reject(new Error('解析结果过大')); }
      else output.push(data);
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timeout);signal?.removeEventListener('abort',cancelled);reject(new Error('无法启动 Python 文件处理器，请检查安装说明')); });
    child.on('close', () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort',cancelled);
      let result;
      try { result = JSON.parse(Buffer.concat(output).toString('utf8')); }
      catch { reject(new Error('文件处理器返回异常')); return; }
      if (result.error) reject(new Error(result.error)); else resolve(result);
    });
    child.stdin.end(input);
  });
}

export async function ingest(store, projectId, path, imagePdf = false, scheduleIndex = null, bytes = null) {
  const extension = extname(path).toLowerCase();
  if (!formats.includes(extension.slice(1))) throw new Error('不支持的文件类型');
  if (!bytes) {
    const info=await stat(path);
    if(!info.isFile())throw new Error('请拖入文件而不是文件夹');
    if (info.size > 100_000_000) throw new Error('单文件超过 100 MB，请拆分后导入');
  }
  const input = bytes ?? await readFile(path);
  if (input.length > 100_000_000) throw new Error('单文件超过 100 MB');
  if (extension === '.pdf' && !input.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('内容与 PDF 扩展名不符');
  if (['.docx','.pptx','.xlsx'].includes(extension) && !input.subarray(0, 2).equals(Buffer.from('PK'))) throw new Error('内容与 Office 扩展名不符');
  const hash = createHash('sha256').update(input).digest('hex');
  const same = store.list('file', projectId).find(file => file.hash === hash && !file.deleted);
  if (same) return same;
  const visual=imagePdf&&extension==='.pdf' ? await documentWorker(['pdf-pages'],input):null;
  const result = visual ? {chunks:[],warnings:[]} : await documentWorker(['extract',extension], input);
  const embeddedCount=scheduleIndex?0:await indexChunks(result.chunks,result.warnings);
  const file = { id:id(), projectId, name:basename(path), extension, hash, size:input.length, warnings:result.warnings, createdAt:now(), parserVersion:1, count:result.chunks.length, embeddedCount, embeddingVersion:result.chunks[0]?.embeddingVersion, ...(visual?{visionPages:visual.pages}:{}) };
  const saved=store.tx(() => {
    const project = store.get('project',projectId);
    if (!project || project.deleted) throw new Error('导入过程中课题已移除');
    const duplicate = store.list('file',projectId).find(item=>item.hash===hash&&!item.deleted);
    if (duplicate) return duplicate;
    store.put('file', file);
    store.original(file.id, input);
    result.chunks.forEach((chunk, index) => store.put('chunk', { ...chunk, id:file.id + ':' + (index + 1), fileId:file.id, projectId }));
    return file;
  });
  if (scheduleIndex && saved.id===file.id && file.count) scheduleIndex(file.id);
  return saved;
}

const segmenter = new Intl.Segmenter('zh', { granularity:'word' });
function tokens(text) {
  return [...segmenter.segment(text.toLowerCase())].filter(part => part.isWordLike).map(part => part.segment);
}
function vector(text) {
  const result = new Map();
  for (const token of tokens(text)) {
    const keys = [token, ...Array.from(token).slice(0,-1).map((letter, index) => '~' + letter + Array.from(token)[index + 1])];
    for (const key of keys) result.set(key, 1 + (result.get(key) ?? 0));
  }
  return result;
}
const norm = value => Math.hypot(...value.values()) || 1;

const queryCache = new Map();
export function semanticQuery(value) {
  if (!value.trim()) return null;
  const query = value.slice(0,650);
  const version=embeddingVersion();
  const cacheKey=version+'\n'+query;
  if (!queryCache.has(cacheKey)) {
    if (queryCache.size >= 80) queryCache.delete(queryCache.keys().next().value);
    const request = embeddingVectors([query],true).then(vectors=>({ encoded:vectors[0],version })).catch(()=>{queryCache.delete(cacheKey);return null;});
    queryCache.set(cacheKey,request);
  }
  return queryCache.get(cacheKey);
}

export async function embeddingVectors(values,query) {
  if(embeddingSettings().mode==='qwen') return qwenEmbedding(values,query);
  if(!process.env.COUNCIL_EMBEDDING_DIR) throw new Error('没有内置向量资源');
  const texts=query ? values.map(value=>'为这个句子生成表示以用于检索相关文章：'+value) : values;
  const result=await documentWorker(['embed'],Buffer.from(JSON.stringify({ texts })));
  return result.embeddings;
}

export async function indexChunks(chunks,warnings,{strict=false}={}) {
  if (!chunks.length) return 0;
  if (embeddingSettings().mode!=='qwen' && !process.env.COUNCIL_EMBEDDING_DIR) return 0;
  const selected=chunks.slice(0,1000);
  const version=embeddingVersion();
  try {
    const result=await embeddingVectors(selected.map(chunk=>chunk.text),false);
    if (version!==embeddingVersion() || result.length!==selected.length) throw new Error('嵌入模型发生改变或返回不完整结果');
    selected.forEach((chunk,index)=>{ chunk.embedding=result[index];chunk.embeddingVersion=version; });
    if(selected.length<chunks.length) warnings.push('超过 1000 个片段的部分保留中文关键词索引');
    return selected.length;
  } catch (error) {
    if (strict) throw error;
    warnings.push('本地向量索引未能完成，可用中文关键词检索。' + error.message);
    return 0;
  }
}

export async function reindexFile(store, projectId, fileId, {strict=true}={}) {
  const file=store.get('file',fileId);
  if (!file || file.deleted || file.projectId!==projectId) throw new Error('材料不可用');
  const chunks=store.list('chunk',projectId).filter(chunk=>chunk.fileId===fileId);
  const version=embeddingVersion();
  const warnings=file.warnings.filter(warning=>!warning.startsWith('本地向量')&&!warning.startsWith('超过 1000 个'));
  const indexed=await indexChunks(chunks,warnings,{strict});
  const current=store.get('file',fileId);
  if (embeddingVersion()!==version || !current || current.deleted) throw new Error('资料或模型配置已更新，请重新构建向量');
  store.tx(()=>{
    for (const chunk of chunks.slice(0,indexed)) store.put('chunk',chunk);
    store.put('file',{...current,warnings,embeddingVersion:version,embeddedCount:indexed});
  });
  return {indexed,total:chunks.length};
}

function fullText(chunks, terms) {
  if (!terms.length || !chunks.length) return new Map();
  const database=new DatabaseSync(':memory:');
  try {
    database.exec('CREATE VIRTUAL TABLE search USING fts5(key UNINDEXED, content)');
    const insert=database.prepare('INSERT INTO search VALUES (?, ?)');
    for(const chunk of chunks) insert.run(chunk.id,tokens(chunk.text).join(' '));
    const expression=[...new Set(terms)].slice(0,36).map(word=>'"'+word.replaceAll('"','""')+'"').join(' OR ');
    return new Map(database.prepare('SELECT key FROM search WHERE search MATCH ? ORDER BY bm25(search) LIMIT 120').all(expression).map((item,index)=>[item.key,1/(1+index/6)]));
  } finally { database.close(); }
}

export function cosine(encoded, target) {
  if (!encoded || !target) return null;
  const buffer=Buffer.isBuffer(encoded)?encoded:Buffer.from(encoded,'base64');
  if (buffer.length!==target.length || buffer.length%4) return null;
  let score=0;
  for(let offset=0;offset<buffer.length;offset+=4) score+=buffer.readFloatLE(offset)*target.readFloatLE(offset);
  return Number.isFinite(score) ? score : null;
}

// 检索得分全并列（问句词项在原文零命中）时的兜底：每篇论文取头/中/尾实质片段并轮询交错，
// 保证限额按篇均分，而不是只取第一篇开头。
export function coverageChunks(chunks, limit = 24, characterCap = 24000) {
  const perFile = new Map();
  for (const chunk of chunks) {
    if (!chunk.text?.trim() || chunk.vision) continue;
    const list = perFile.get(chunk.fileId) ?? [];
    list.push(chunk);
    perFile.set(chunk.fileId, list);
  }
  const columns = [...perFile.values()].map(parts => {
    const substantive = parts.filter(chunk => chunk.text.trim().length >= 200);
    const pool = substantive.length ? substantive : parts;
    return [...new Set([0, Math.floor(pool.length / 2), pool.length - 1])].map(index => pool[index]);
  });
  const flat = [];
  const rows = Math.max(0, ...columns.map(column => column.length));
  for (let offset = 0; offset < rows; offset++) for (const column of columns) if (column[offset]) flat.push(column[offset]);
  const ranked = [];
  let size = 0;
  for (const chunk of flat) {
    if (ranked.length >= limit || size >= characterCap) break;
    const text = chunk.text.slice(0, characterCap - size);
    size += text.length;
    ranked.push({ ...chunk, text });
  }
  return ranked;
}

export function retrieve(chunks, query, limit = 7, characterCap = 6300, semantic) {
  const q = vector(query.slice(0, 3000));
  const queryNorm = norm(q);
  const terms = tokens(query.slice(0, 3000));
  const index = fullText(chunks,terms);
  const target = semantic?.encoded ? Buffer.from(semantic.encoded,'base64') : null;
  const scored = chunks.map(chunk => {
    const lower = chunk.text.toLowerCase();
    const lexical = terms.filter(term => lower.includes(term)).length / Math.max(1, terms.length);
    const features = vector(chunk.text);
    const similarity = [...q].reduce((sum, [word, count]) => sum + count * (features.get(word) ?? 0), 0) / (queryNorm * norm(features));
    const embedding = (chunk.embeddingVersion ?? BGE_VERSION) === semantic?.version ? cosine(chunk.embedding,target) : null;
    const score = lexical * 0.37 + similarity * 0.28 + (index.get(chunk.id) ?? 0) * 0.25 + (embedding === null ? 0 : Math.max(0,embedding-0.25)*0.8);
    return { chunk, score };
  }).sort((a, b) => b.score - a.score);
  const ranked = [];
  let size = 0;
  for (const { chunk } of scored) {
    if (ranked.length >= limit || size >= characterCap) break;
    const text = chunk.text.slice(0, characterCap - size);
    size += text.length;
    ranked.push({ ...chunk, text });
  }
  return ranked;
}
