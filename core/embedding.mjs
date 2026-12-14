import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { condaEnvironment, condaPython } from './conda.mjs';

export const BGE_VERSION = 'bge-small-zh-v1.5-int8';
const qwenWorker=fileURLToPath(new URL('../resources/qwen_embedding.py',import.meta.url)).replace(/([/\\])app\.asar([/\\])/,'$1app.asar.unpacked$2');
let state={ mode:'bge', path:'', python:'python', runtime:'python', condaPrefix:'' };
let worker;

export function embeddingSettings() { return { ...state }; }
export function configureEmbedding(input) {
  const setup = { mode:input.mode === 'qwen' ? 'qwen' : 'bge', path:input.path ? resolve(String(input.path)) : '', python:input.python ? String(input.python) : 'python', runtime:input.runtime==='conda'?'conda':'python', condaPrefix:input.condaPrefix ? resolve(String(input.condaPrefix)) : '' };
  if (setup.mode==='qwen' && (!setup.path || !existsSync(join(setup.path,'model.safetensors')) || !existsSync(join(setup.path,'tokenizer.json')) || !existsSync(join(setup.path,'config.json')))) throw new Error('请选含 safetensors 权重和分词器的 Qwen3 Embedding 目录');
  if (setup.mode==='qwen' && setup.runtime==='conda' && !condaPython(setup.condaPrefix)) throw new Error('请选择带有 Python 的 Conda 环境目录');
  if (setup.mode==='qwen' && setup.runtime==='python' && setup.python!=='python' && (!/\.exe$/i.test(setup.python) || !existsSync(setup.python))) throw new Error('请选有效的 Python 运行程序');
  if (JSON.stringify(setup)!==JSON.stringify(state)) closeEmbedding();
  state=setup;
  return embeddingSettings();
}

export function embeddingVersion() {
  if (state.mode!=='qwen') return BGE_VERSION;
  try {
    const signature = ['config.json','tokenizer.json','model.safetensors'].map(name=>{
      const data=statSync(join(state.path,name));
      return [data.mtimeMs,data.size];
    });
    return 'qwen3-embedding-0.6b:' + createHash('sha256').update(JSON.stringify([state.path,signature,1024,512])).digest('hex').slice(0,16);
  } catch { return 'qwen3-embedding-0.6b:unavailable'; }
}

class PersistentEmbedding {
  constructor(settings, version) {
    this.version=version;
    this.waiting=new Map();
    const { PATH, Path, SystemRoot, SYSTEMROOT, TEMP, TMP, USERPROFILE, LOCALAPPDATA, CONDA_PREFIX }=process.env;
    // Preserve the user's platform/runtime paths while keeping provider secrets out of the interpreter.
    const env={ PATH,Path,SystemRoot,SYSTEMROOT,TEMP,TMP,USERPROFILE,LOCALAPPDATA,CONDA_PREFIX,PYTHONIOENCODING:'utf-8',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TOKENIZERS_PARALLELISM:'false' };
    const useConda=settings.runtime==='conda';
    const python=useConda?condaPython(settings.condaPrefix):settings.python;
    if(!python)throw new Error('Conda 环境不可用，请重新选择环境');
    this.child=spawn(python,[qwenWorker,settings.path],{ windowsHide:true, stdio:['pipe','pipe','pipe'], env:useConda?condaEnvironment(settings.condaPrefix,env):env });
    this.child.stderr.resume();
    this.child.stdin.on('error',()=>this.stop('模型工作进程无法接收请求'));
    this.child.on('error',()=>this.stop('无法启动 Qwen 向量 Python 运行环境'));
    this.child.on('exit',()=>this.stop('Qwen 向量进程已退出，请检查 PyTorch 与 Transformers 环境'));
    const lines=createInterface({ input:this.child.stdout });
    lines.on('line',line=>{
      let response;
      try { response=JSON.parse(line); } catch { return; }
      const entry=this.waiting.get(response.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.waiting.delete(response.id);
      if (response.error) entry.reject(new Error(response.error)); else entry.resolve(response);
    });
  }
  send(texts,query) {
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      const timer=setTimeout(()=>this.stop('Qwen 向量运行超时'),180000);
      this.waiting.set(id,{resolve,reject,timer});
      this.child.stdin.write(JSON.stringify({id,texts,query})+'\n');
    });
  }
  stop(reason) {
    for(const item of this.waiting.values()){ clearTimeout(item.timer);item.reject(new Error(reason)); }
    this.waiting.clear();
    if(!this.child.killed)this.child.kill();
    if(worker===this)worker=null;
  }
}

export async function qwenEmbedding(texts, query = false) {
  const version=embeddingVersion();
  if(state.mode!=='qwen'||version.endsWith('unavailable'))throw new Error('没有可用的 Qwen3 Embedding 路径');
  if(worker?.version!==version){closeEmbedding();worker=new PersistentEmbedding(state,version);}
  const current=worker;
  const all=[];
  for(let offset=0;offset<texts.length;offset+=24){
    const batch=await current.send(texts.slice(offset,offset+24),query);
    if(batch.dimension!==1024 || batch.embeddings?.length!==Math.min(texts.length-offset,24))throw new Error('向量维度或批量形状不符');
    all.push(...batch.embeddings);
  }
  return all;
}

export function closeEmbedding() { worker?.stop('向量模型已关闭或更换'); }
