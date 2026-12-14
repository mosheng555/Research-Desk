import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Qwen, BASE_URL, MODEL } from '../core/provider.mjs';

const key=()=>process.env.COUNCIL_API_KEY;
const modelResponse=await fetch(BASE_URL+'/models',{headers:{Authorization:'Bearer '+key()}});
assert.equal(modelResponse.ok,true);
const metadata=(await modelResponse.json()).data.find(record=>record.id===MODEL);
assert.ok(metadata);
const limit=metadata.max_model_len??metadata.context_length??metadata.meta?.n_ctx??null;
console.log('model_context_metadata',JSON.stringify({limit,keys:Object.keys(metadata)}));
for(const n of [1,2]) {
  const provider=new Qwen(key,fetch,()=>n);
  const started=performance.now();
  const settled=await Promise.allSettled(Array.from({length:4},(_,index)=>provider.chat([{role:'user',content:'只输出编号 '+(3200+index)+'。'}],{maxTokens:120,timeouts:{total:60000}})));
  const good=settled.filter((answer,index)=>answer.status==='fulfilled'&&answer.value.text.includes(String(3200+index))).length;
  console.log('concurrency',JSON.stringify({n,good,total:4,ms:Math.round(performance.now()-started)}));
  assert.ok(good>=3);
}
const p=new Qwen(key);
const cancel=new AbortController();
const pending=p.chat([{role:'user',content:'用 30 个段落解释资料来源。'}],{maxTokens:1900,signal:cancel.signal,onDelta:()=>{}});
cancel.abort(new Error('user-cancelled'));
await assert.rejects(pending,/user-cancelled/);
console.log('cancel',true);
