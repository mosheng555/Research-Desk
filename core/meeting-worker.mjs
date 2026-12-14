import { parentPort, workerData } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { Store } from './store.mjs';
import { recordUsage } from './model-usage.mjs';
import { Qwen, normalizeConnection } from './provider.mjs';
import { Meetings } from './meeting.mjs';
import { calculate } from './tools.mjs';
import { research } from './research.mjs';

const store=new Store(workerData.path,Buffer.from(workerData.databaseKey));
let settings=workerData.settings;
const leases=new Map(workerData.leases);
const inFlight=new Map();
const embedding={
  version:()=>settings.embeddingVersion,
  query:value=>new Promise(resolve=>{
    const id=randomUUID();
    inFlight.set(id,resolve);
    parentPort.postMessage({type:'embed',id,text:value});
  }),
};
const qwen=new Qwen(()=>settings.key,fetch,()=>settings.concurrent,()=>normalizeConnection(settings.modelConnection),(_kind,usage)=>{
  recordUsage(store,'discussion',usage);
  parentPort.postMessage({type:'event',value:{usageChanged:true}});
});
const engine=new Meetings(store,qwen,value=>parentPort.postMessage({type:'event',value}),{
  calculate,
  research:(input,signal)=>research(input,settings.searchUrl,signal),
},embedding,runId=>leases.get(runId)??null);
const methods=new Set(['create','resume','control','cancelAndWait','previewPdf','note','addVote','decide','assignChair','branch']);

parentPort.on('message',async message=>{
  if(message.type==='embedding-result'){
    const resolve=inFlight.get(message.id);
    if(resolve){inFlight.delete(message.id);resolve(message.value);}
    return;
  }
  if(message.type==='settings') {settings=message.settings;return;}
  if(message.type==='lease') { if(message.expiry===null)leases.delete(message.runId);else leases.set(message.runId,message.expiry);return; }
  if(!methods.has(message.method))return;
  try {parentPort.postMessage({id:message.id,result:await engine[message.method](...message.args)});}
  catch(error){parentPort.postMessage({id:message.id,error:error.message});}
});
