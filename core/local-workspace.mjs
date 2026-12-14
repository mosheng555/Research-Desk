import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, parse, relative } from 'node:path';

const textExtensions = new Set('.md .txt .csv .tsv .json .jsonc .yaml .yml .toml .html .css .js .jsx .mjs .cjs .ts .tsx .py .sql .xml .svg .vue .svelte .scss'.split(' '));
const excluded = /^(?:\.|node_modules$|__pycache__$|vendor$|dist$|build$|coverage$|release$|credentials?(?:\.|$)|secrets?(?:\.|$)|id_rsa(?:\.|$))/i;
const reserved = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
const maxFileBytes = 80_000;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});

function partsFor(file) {
  const parts = typeof file==='string' && file.length<=220 ? file.split('/') : [];
  if (!parts.length || parts.length>12 || parts.some(part => !part || excluded.test(part) || reserved.test(part) || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part))) {
    throw new Error('文件必须位于项目目录内，并使用普通的相对路径');
  }
  return parts;
}

export async function selectWorkspace(path) {
  const root = await realpath(path);
  if (root === parse(root).root) throw new Error('请选择项目子文件夹');
  return root;
}

async function safePath(root, file) {
  const parts = partsFor(file);
  if (await realpath(root)!==root) throw new Error('本地文件夹已移动，请重新选择');
  let path = root;
  for (const part of parts.slice(0,-1)) {
    path = join(path,part);
    if (!(await lstat(path)).isDirectory() || await realpath(path)!==path) throw new Error('目录已变化或包含链接，请重新发起任务');
  }
  return join(path,parts.at(-1));
}

async function readText(path) {
  const info = await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if (!info) return null;
  if (!info.isFile() || info.nlink!==1 || info.size>maxFileBytes || await realpath(path)!==path) throw new Error('仅支持普通 UTF-8 文本文件');
  const handle = await open(path,'r');
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.dev!==info.dev || actual.ino!==info.ino || actual.nlink!==1) throw new Error('文件已变化，请重新发起任务');
    const buffer = Buffer.alloc(maxFileBytes+1);
    const {bytesRead} = await handle.read(buffer,0,buffer.length,0);
    const bytes = buffer.subarray(0,bytesRead);
    if (bytesRead>maxFileBytes || bytes.includes(0)) throw new Error('仅支持普通 UTF-8 文本文件');
    return {text:decoder.decode(bytes),hash:digest(bytes)};
  } finally { await handle.close(); }
}

export async function workspaceSnapshot(root, task) {
  if (await realpath(root)!==root) throw new Error('本地文件夹已移动，请重新选择');
  const queue = [root], inventory = [];
  let scanned = 0;
  while (queue.length && scanned<40 && inventory.length<200) {
    const dir = queue.shift();
    if (await realpath(dir)!==dir) continue;
    scanned++;
    const entries = await readdir(dir,{withFileTypes:true});
    for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
      if (excluded.test(entry.name)) continue;
      const path = join(dir,entry.name);
      const file = relative(root,path).replaceAll('\\','/');
      try { partsFor(file); } catch { continue; }
      if (entry.isDirectory() && queue.length<40 && file.split('/').length<6) queue.push(path);
      else if (entry.isFile() && textExtensions.has(extname(entry.name).toLowerCase())) inventory.push(file);
      if (inventory.length===200) break;
    }
  }
  const query = task.toLowerCase();
  const score = file => query.includes(file.toLowerCase()) ? 3 : query.includes(basename(file).toLowerCase()) ? 2 : /^readme\./i.test(file) ? 1 : 0;
  inventory.sort((a,b)=>score(b)-score(a));
  const files = [];
  let remaining = 55_000;
  for (const file of inventory.slice(0,18)) {
    if (remaining<1) break;
    const source = await safePath(root,file).then(readText).catch(()=>null);
    if (!source) continue;
    const length = Math.min(remaining,16_000);
    const text = source.text.slice(0,length);
    remaining -= text.length;
    files.push({file,text,hash:source.hash,truncated:text.length<source.text.length});
  }
  return {inventory,files,limited:inventory.length>=200||queue.length>0||files.length<inventory.length||files.some(file=>file.truncated)};
}

export function workspaceProposal(input, value) {
  if (typeof value?.summary!=='string' || !value.summary.trim() || !Array.isArray(value.files) || value.files.length>6) throw new Error('需提供任务说明；每次最多生成或修改六个文件');
  const seen = new Set();
  const files = value.files.map(({file,text,operation})=>{
    partsFor(file);
    if (!textExtensions.has(extname(file).toLowerCase()) || typeof text!=='string' || Buffer.byteLength(text)>maxFileBytes || text.includes('\0') || !['create','replace'].includes(operation)) throw new Error('只能生成或修改常见的 UTF-8 文本文件');
    const key = file.toLowerCase();
    if (seen.has(key)) throw new Error('同一个文件只能提交一次');
    seen.add(key);
    const source = input.files.find(item=>item.file===file);
    if (operation==='replace' && (!source || source.truncated)) throw new Error('修改文件前需要完整读取它：'+file);
    if (operation==='create' && input.inventory.some(item=>item.toLowerCase()===key)) throw new Error('同名文件已存在：'+file);
    if (source?.text.includes('\r\n')) text = text.replace(/\r?\n/g,'\r\n');
    if (source?.text.startsWith('\uFEFF') && !text.startsWith('\uFEFF')) text='\uFEFF'+text;
    return {file,text,before:source?.text??null,hash:source?.hash??null};
  }).filter(file=>file.text!==file.before);
  return {summary:value.summary.trim().slice(0,7000),files};
}

export async function applyWorkspaceFile(root, item) {
  const path = await safePath(root,item.file);
  const bytes = Buffer.from(item.text,'utf8');
  if(bytes.length>maxFileBytes)throw new Error('所选改动合并后的文件超出大小限制');
  let current = await readText(path);
  if (current?.hash===digest(bytes)) return;
  if ((current?.hash??null)!==item.hash) throw new Error('文件已在外部变更，请重新提出修改要求');
  if (!current) {
    const handle = await open(path,'wx');
    try { try { await handle.writeFile(bytes); } finally { await handle.close(); } }
    catch (error) { await unlink(path).catch(()=>{});throw error; }
    return;
  }
  const temporary = join(dirname(path),'.council-'+randomUUID()+'.tmp');
  const handle = await open(temporary,'wx',(await lstat(path)).mode & 0o777);
  try {
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    current = await readText(await safePath(root,item.file));
    if (current?.hash!==item.hash) throw new Error('文件已在外部变更，请重新提出修改要求');
    await rename(temporary,path);
  } finally { await unlink(temporary).catch(()=>{}); }
}

export async function undoWorkspaceFile(root,item) {
  const writtenHash = digest(Buffer.from(item.written??item.text,'utf8'));
  if(item.before!==null) return applyWorkspaceFile(root,{...item,text:item.before,hash:writtenHash});
  const path=await safePath(root,item.file);
  const current=await readText(path);
  if(!current)return;
  if(current.hash!==writtenHash)throw new Error('文件写入后已变更，无法撤销此版本');
  await unlink(path);
}
