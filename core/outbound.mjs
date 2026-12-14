import { id, now } from './store.mjs';

export class OutboundActions {
  constructor(store, fetcher=fetch) {
    this.store=store;
    this.fetcher=fetcher;
    for(const action of store.list('externalAction')) if(action.status==='sending') store.put('externalAction',{...action,status:'unknown',finishedAt:now(),detail:'上次发送中断，请在接收端核查'});
  }
  list() { return this.store.list('externalAction').sort((a,b)=>b.preparedAt.localeCompare(a.preparedAt)).slice(0,75); }
  prepare(target,payload) {
    let url;
    try { url=new URL(String(target??'').trim()); }
    catch { throw new Error('请输入有效的 HTTPS 接收地址'); }
    if(url.protocol!=='https:'||url.username||url.password||url.hash||url.href.length>2048)throw new Error('仅支持无凭据和片段的 HTTPS 接收地址');
    let body;
    try { body=JSON.stringify(JSON.parse(String(payload??'')),null,2); }
    catch { throw new Error('请输入有效的 JSON 内容'); }
    if(Buffer.byteLength(body)>100_000)throw new Error('JSON 内容超过 100 KB');
    return this.store.put('externalAction',{id:id(),target:url.href,body,status:'prepared',preparedAt:now()});
  }
  cancel(actionId) {
    const action=this.store.get('externalAction',actionId);
    if(action?.status!=='prepared')throw new Error('只能取消尚未发送的动作');
    return this.store.put('externalAction',{...action,status:'cancelled',finishedAt:now()});
  }
  async send(actionId) {
    const action=this.store.tx(()=>{
      const entry=this.store.get('externalAction',actionId);
      if(entry?.status!=='prepared')throw new Error('此动作已处理或不存在');
      return this.store.put('externalAction',{...entry,status:'sending',sentAt:now()});
    });
    let outcome;
    try {
      const response=await this.fetcher(action.target,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':action.id},body:action.body,redirect:'error',signal:AbortSignal.timeout(15000)});
      await response.body?.cancel().catch(()=>{});
      outcome=response.ok?{status:'succeeded',httpStatus:response.status,detail:'接收端已确认请求'}
        :{status:'unknown',httpStatus:response.status,detail:'接收端返回错误。请到接收端核查是否已处理。'};
    } catch { outcome={status:'unknown',detail:'发送中断或超时。请到接收端核查是否已处理。'}; }
    return this.store.put('externalAction',{...action,...outcome,finishedAt:now()});
  }
}
