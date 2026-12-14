export const BASE_URL = 'http://127.0.0.1:8000/v1';
export const MODEL = 'local-model';

export function normalizeConnection(input = {}) {
  let url;
  try { url=new URL(String(input.baseUrl??BASE_URL).trim().replace(/\\/g,'')); }
  catch { throw new Error('请输入有效的 API 地址'); }
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))||url.username||url.password||url.search||url.hash) throw new Error('本机接口可用 HTTP，其他接口请使用不含凭据或参数的 HTTPS 地址');
  const model=String(input.model??MODEL).trim();
  if (!model||model.length>180||/[\r\n]/.test(model))throw new Error('请输入服务返回的模型 ID');
  const contextWindow=input.contextWindow==null||input.contextWindow===''?null:Number(input.contextWindow);
  if(contextWindow!==null&&(!Number.isSafeInteger(contextWindow)||contextWindow<4096||contextWindow>2000000))throw new Error('上下文窗口需填写 4096–2000000 Token');
  return {baseUrl:url.href.replace(/\/+$/,''),model,...(input.provider&&{provider:input.provider}),...(contextWindow&&{contextWindow})};
}

function jsonObject(payload,schema){
  const instruction='请只返回一个有效的 JSON 对象，必须遵守以下结构：\n'+JSON.stringify(schema);
  const [first,...rest]=payload.messages;
  payload.messages=first?.role==='system'&&typeof first.content==='string'?
    [{...first,content:first.content+'\n\n'+instruction},...rest]:[{role:'system',content:instruction},...payload.messages];
  payload.response_format={type:'json_object'};
}

export function parseJson(text) {
  const clean = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(clean); } catch { throw new Error('模型返回了无效 JSON'); }
}

export async function readSSE(body, onFrame) {
  if (!body) throw new Error('推理服务未返回流');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let doneMarker = false;
  function consume(event) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data.trim() === '[DONE]') { doneMarker = true; return; }
    onFrame(JSON.parse(data));
  }
  try {
    while (!doneMarker) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let delimiter;
      while ((delimiter = /\r?\n\r?\n/.exec(pending)) && !doneMarker) {
        consume(pending.slice(0, delimiter.index));
        pending = pending.slice(delimiter.index + delimiter[0].length);
      }
      if (done) { if (pending.trim()) consume(pending); break; }
      if (pending.length > 2_000_000) throw new Error('模型单个事件超出允许长度');
    }
  } finally { await reader.cancel().catch(() => {}); }
  return doneMarker;
}

export class Qwen {
  constructor(key, fetcher = fetch, limit = () => 1, configuration = normalizeConnection, recordUsage = null) { this.recordUsage=recordUsage; this.key = key; this.fetcher = fetcher; this.limit=limit; this.configuration=configuration; this.active=0; this.queue=[]; }
  drain() {
    while (this.queue.length && this.active < this.limit()) {
      const first=this.queue[0];
      const foreground=this.queue.findIndex(item=>!item.background);
      const index=first.background&&Date.now()-first.queuedAt<60000&&foreground>=0?foreground:0;
      const [entry]=this.queue.splice(index,1);
      this.active++;
      entry.signal?.removeEventListener('abort',entry.abort);
      entry.resolve(()=>{this.active--;this.drain();});
    }
  }
  schedule(signal,background=false) {
    return new Promise((resolve,reject)=>{
      if(signal?.aborted){reject(signal.reason);return;}
      const entry={signal,resolve,background,queuedAt:Date.now(),abort:()=>{this.queue=this.queue.filter(item=>item!==entry);reject(signal.reason);}};
      signal?.addEventListener('abort',entry.abort,{once:true});
      this.queue.push(entry);
      this.drain();
    });
  }
  connection() { return {...this.configuration(),key:this.key()}; }
  async request(path, body, signal, connection=this.connection()) {
    const {key,baseUrl,provider}=connection;
    if (!key&&provider!=='ollama') throw new Error('请先在模型设置中填写 API 密钥');
    let response;
    try {
      response = await this.fetcher(baseUrl + path, {
        method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
        headers: { ...(key&&{Authorization:'Bearer '+key}), 'Content-Type': 'application/json' },
        signal, redirect: 'error',
      });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const failure = new Error('无法连接模型接口，请检查地址和服务状态');
      failure.transient = true;
      throw failure;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const descriptions = {401:'API 密钥无效',403:'API 密钥无权限',404:'模型或接口不存在',429:'模型服务限流'};
      const error = new Error(descriptions[response.status] ?? '模型接口返回 HTTP ' + response.status);
      error.status = response.status;
      error.transient = response.status === 429 || response.status >= 500;
      throw error;
    }
    return response;
  }
  async models() {
    const connection=this.connection();
    const response = await this.request('/models', undefined, AbortSignal.timeout(10000),connection);
    const catalog = (await response.json()).data;
    const entries=Array.isArray(catalog)?catalog.filter(entry=>typeof entry?.id==='string'):[];
    const info=entries.find(entry=>entry.id===connection.model);
    const reported=info?.max_model_len??info?.context_length??info?.meta?.n_ctx;
    return { connected:Boolean(info), models:entries.map(entry=>entry.id), contextWindow:Number.isSafeInteger(reported)&&reported>0?reported:null };
  }
  async getContextWindow() {
    const {contextWindow,baseUrl,model,provider}=this.configuration();
    if(contextWindow)return contextWindow;
    const identity=JSON.stringify([provider,baseUrl,model]);
    const time=Date.now();
    if(this.windowProbe?.identity!==identity||this.windowProbe.until<=time){
      const probe={identity,until:time+60000};
      probe.value=this.models().then(result=>{
        if(result.contextWindow)probe.until=Date.now()+300000;
        return result.contextWindow;
      }).catch(()=>null);
      this.windowProbe=probe;
    }
    return await this.windowProbe.value??16384;
  }
  async chat(messages, { signal, schema, tools, toolChoice, maxTokens = 2048, onDelta, onUsage, onStart, background=false, usageKind = 'other', timeouts = {} } = {}) {
    const done = await this.schedule(signal,background);
    const timeout = new AbortController();
    const active = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    const stream = Boolean(onDelta) && !schema && !tools;
    const connection=this.connection();
    const {model,provider}=connection;
    const payload = { model, messages, [provider==='openai'?'max_completion_tokens':'max_tokens']:maxTokens, stream };
    if ((!provider||provider==='custom')&&/qwen/i.test(model)) payload.chat_template_kwargs={ enable_thinking:false };
    if (provider==='deepseek'&&model!=='deepseek-reasoner')payload.thinking={type:'disabled'};
    if (provider==='qwen'&&/^qwen-(?:plus|flash|turbo|max)(?:$|-)/iu.test(model))payload.enable_thinking=false;
    if (provider==='ollama')payload.reasoning_effort='none';
    if (stream) payload.stream_options = { include_usage:true };
    if(schema){
      if(provider==='deepseek'||provider==='qwen')jsonObject(payload,schema);
      else payload.response_format={type:'json_schema',json_schema:{name:'structured_turn',schema,strict:true}};
    }
    if (tools) payload.tools = tools;
    if (toolChoice) payload.tool_choice = toolChoice;
    const abort = message => timeout.abort(Object.assign(new Error(message), { transient: true }));
    const total = setTimeout(() => abort('模型调用超过总时限'), timeouts.total ?? 600000);
    let idle = setTimeout(() => abort('模型连接或首个响应超时'), timeouts.first ?? 180000);
    let usage;
    let responded=false;
    try {
      onStart?.();
      let response;
      try { response = await this.request('/chat/completions', payload, active, connection); }
      catch (error) {
        if(![400,422].includes(error.status))throw error;
        if(stream)delete payload.stream_options;
        else if(schema&&['openai','ollama'].includes(provider))jsonObject(payload,schema);
        else if(payload.enable_thinking===undefined&&payload.reasoning_effort===undefined)throw error;
        if(provider==='qwen')delete payload.enable_thinking;
        if(provider==='ollama')delete payload.reasoning_effort;
        response = await this.request('/chat/completions', payload, active, connection);
      }
      responded=true;
      if (!stream || !response.headers.get('content-type')?.includes('text/event-stream')) {
        const frame = await response.json();
        usage=frame.usage;
        const choice = frame.choices?.[0];
        const message = choice?.message;
        if (!message) throw new Error('模型响应缺少消息');
        const text = message.content ?? '';
        if (frame.usage) onUsage?.(frame.usage);
        if (text && onDelta) onDelta(text);
        return { text, usage: frame.usage, finish: choice.finish_reason, toolCalls: message.tool_calls ?? [] };
      }
      let text = '';
      let finish;
      const done = await readSSE(response.body, frame => {
        clearTimeout(idle);
        idle = setTimeout(() => abort('模型流长时间没有新事件'), timeouts.idle ?? 90000);
        usage = frame.usage ?? usage;
        if (frame.error) throw new Error('推理服务在流中返回错误');
        const choice = frame.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta) { text += delta; onDelta(delta); }
        finish = choice?.finish_reason ?? finish;
        if (frame.usage) onUsage?.(frame.usage);
      });
      if (!done && !finish) throw new Error('模型流提前中断');
      if (!text.trim()) throw new Error('模型没有生成公开文本');
      return { text, usage, finish, toolCalls: [] };
    } catch (error) {
      if (active.aborted) throw active.reason;
      throw error;
    } finally {
      clearTimeout(total);clearTimeout(idle);done();
      if (responded && this.recordUsage) {
        try { this.recordUsage(usageKind,usage); }
        catch (error) { console.error('无法保存模型用量',error.code??error.name); }
      }
    }
  }
}
