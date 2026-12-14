import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';

export class MeetingClient {
  constructor(store,settings,notify,semanticQuery) {
    this.store=store;
    this.settings=settings;
    this.notify=notify;
    this.semanticQuery=semanticQuery;
    this.pending=new Map();
    this.active=new Set();
    this.leases=new Map(store.list('syncBinding').map(binding=>[binding.id,0]));
    this.start();
  }
  start() {
    const location=new URL(new URL('./meeting-worker.mjs',import.meta.url).href.replace('/app.asar/','/app.asar.unpacked/'));
    const thread=new Worker(location,{workerData:{path:this.store.path,databaseKey:this.store.key,settings:this.settings(),leases:[...this.leases]}});
    this.thread=thread;
    thread.on('message',message=>{
      if(message.type==='event') {
        if(message.value.event?.type==='run.settled')this.active.delete(message.value.runId);
        this.notify(message.value);
      } else if(message.type==='embed') {
        Promise.resolve(this.semanticQuery(message.text)).then(value=>{
          if(this.thread===thread)thread.postMessage({type:'embedding-result',id:message.id,value});
        }).catch(()=>{if(this.thread===thread)thread.postMessage({type:'embedding-result',id:message.id,value:null});});
      } else {
        const entry=this.pending.get(message.id);
        if(!entry)return;
        this.pending.delete(message.id);
        if(message.error)entry.reject(new Error(message.error));else entry.resolve(message.result);
      }
    });
    const failed=error=>{
      if(this.thread!==thread)return;
      this.thread=null;
      for(const entry of this.pending.values())entry.reject(new Error('会议工作进程已中断'));
      this.pending.clear();
      this.active.clear();
      this.notify({workerError:error.message});
    };
    thread.on('error',failed);
    thread.on('exit',code=>failed(new Error('工作进程已退出（'+code+'）')));
  }
  settingsChanged() { this.thread?.postMessage({type:'settings',settings:this.settings()}); }
  setLease(runId,expiry) {
    if(expiry===null)this.leases.delete(runId);else this.leases.set(runId,expiry);
    this.thread?.postMessage({type:'lease',runId,expiry});
  }
  get(runId) {
    const run=this.store.get('run',runId);
    if(!run)throw new Error('找不到会议');
    return run;
  }
  request(method,...args) {
    if(!this.thread)this.start();
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      this.pending.set(id,{resolve,reject});
      try { this.thread.postMessage({id,method,args}); }
      catch(error){this.pending.delete(id);reject(error);}
    });
  }
  create(...args) { return this.request('create',...args); }
  async resume(runId,changes) {
    if(this.active.has(runId))throw new Error('会议正在运行或正在暂停');
    this.active.add(runId);
    try { return await this.request('resume',runId,changes); }
    catch(error){this.active.delete(runId);throw error;}
  }
  control(...args) { return this.request('control',...args); }
  cancelAndWait(...args) { return this.request('cancelAndWait',...args); }
  previewPdf(...args) { return this.request('previewPdf',...args); }
  note(...args) { return this.request('note',...args); }
  addVote(...args) { return this.request('addVote',...args); }
  decide(...args) { return this.request('decide',...args); }
  assignChair(...args) { return this.request('assignChair',...args); }
  branch(...args) { return this.request('branch',...args); }
  close() { const thread=this.thread;this.thread=null;void thread?.terminate(); }
}
