import { lstat,realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

const size=async path=>(await lstat(path,{throwIfNoEntry:false}))?.size??0;
const tally=rows=>({count:rows.length,bytes:rows.reduce((sum,row)=>sum+row.bytes,0)});

export function researchStorage({store,previewMemory,clearPreviews,reveal}){
  let cleaning=false;
  const diskBytes=async()=>(await size(store.path))+(await size(store.path+'-wal'));
  async function downloads(){
    const files=new Map();
    for(const row of store.list('arxivPaper')){
      if(row.status!=='downloaded'||typeof row.path!=='string'||!isAbsolute(row.path))continue;
      const known=files.get(row.path);
      if(known){known.projectIds.add(row.projectId);continue;}
      const info=await lstat(row.path).catch(()=>null);
      if(info?.isFile()&&await realpath(row.path).catch(()=>null)===row.path)
        files.set(row.path,{path:row.path,bytes:info.size,hash:row.hash,title:row.title,projectIds:new Set([row.projectId])});
    }
    return files;
  }
  return {
    'research.storage':async ()=>{
      const {originals,translations,cache}=store.pdfStorage();
      const sizes=new Map(originals.map(row=>[row.id,row.bytes]));
      const projects=new Map(store.list('project').map(row=>[row.id,row.title]));
      const library=store.list('file').filter(file=>file.extension==='.pdf'&&sizes.has(file.id));
      const stored=tally(library.map(file=>({bytes:sizes.get(file.id)})));
      const summaries=new Map(store.list('pdfTranslationReview').map(row=>[row.id,row]));
      const edited=[];
      for(const [index,row] of translations.entries()){
        const summary=summaries.get(row.id);
        if(summary?.edited||!summary&&store.get('pdfTranslation',row.id)?.blocks?.some(block=>block.edited))edited.push(row);
        if(index%4===0)await setImmediate();
      }
      const sourceFiles=await downloads();
      const groups=new Map();
      function group(hash,item){
        if(!hash)return;
        if(!groups.has(hash))groups.set(hash,[]);
        groups.get(hash).push(item);
      }
      for(const file of library)group(file.hash,{name:file.name,project:projects.get(file.projectId),location:store.path});
      for(const file of sourceFiles.values())group(file.hash,{name:file.title,
        project:[...file.projectIds].map(id=>projects.get(id)).filter(Boolean).join('、'),location:file.path,external:true});
      return {originals:stored,translations:tally(translations),edited:tally(edited),downloads:tally([...sourceFiles.values()]),
        cache:{...cache,memory:previewMemory()},disk:await diskBytes(),database:store.path,
        duplicates:[...groups.values()].filter(group=>group.length>1).slice(0,100)};
    },
    'research.storage.clear':async ()=>{
      if(cleaning)throw new Error('预览缓存正在清理');
      cleaning=true;
      try{
        const before=await diskBytes();
        const removed=store.clearPdfCache();
        clearPreviews();
        const compacted=removed.count?await new Promise(resolve=>{
          const worker=new Worker(new URL('./compact-store.mjs',import.meta.url),{workerData:store.path,execArgv:[]});
          worker.once('message',resolve);worker.once('error',()=>resolve(false));worker.once('exit',()=>resolve(false));
        }):true;
        return {...removed,compacted,reclaimed:Math.max(0,before-await diskBytes())};
      }finally{cleaning=false;}
    },
    'research.storage.reveal':async ({path})=>{
      if(path===store.path||(await downloads()).has(path))reveal(path);
      else throw new Error('文件位置已变动，请重新统计');
    },
  };
}
