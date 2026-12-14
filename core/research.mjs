import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { BlockList } from 'node:net';

const blocked = new BlockList();
for (const [address,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
]) blocked.addSubnet(address,bits);

export function httpsSource(value) {
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||url.hostname.endsWith('.local'))throw new Error('请输入公开的 HTTPS 网页地址');
  url.hash='';
  return url;
}

// Resolve once and pin the public address used for the TLS connection.
export async function fetchPublicText(value,signal) {
  const url=httpsSource(value);
  const deadline=AbortSignal.timeout(16000);
  const active=signal?AbortSignal.any([signal,deadline]):deadline;
  const [record]=await lookup(url.hostname,{family:4,all:true});
  active.throwIfAborted();
  if(!record||blocked.check(record.address))throw new Error('该地址不属于可访问的公开网页');
  return new Promise((resolve,reject)=>{
    const request=get(url,{
      agent:false, family:4, signal:active,
      lookup:(_host,options,callback)=>options.all?callback(null,[record]):callback(null,record.address,4),
      headers:{'User-Agent':'CouncilDesk (desktop research reader)','Accept':'application/json, text/html, text/plain','Accept-Encoding':'identity'},
    },async response=>{
      try {
        if(response.statusCode<200||response.statusCode>=300)throw new Error('来源返回 HTTP '+response.statusCode+(response.statusCode>=300&&response.statusCode<400?'，请提供跳转后的 HTTPS 地址':''));
        const type=String(response.headers['content-type']??'');
        if(!/^text\/|^application\/(?:json|xhtml\+xml)/i.test(type))throw new Error('该链接未返回可读取的网页文本');
        const chunks=[];
        let size=0;
        for await(const chunk of response){
          const available=900000-size;
          chunks.push(chunk.subarray(0,available));
          size+=chunk.length;
          if(size>=900000)break;
        }
        resolve({type,text:Buffer.concat(chunks).toString('utf8')});
      }catch(error){response.destroy();reject(error);}
    });
    request.on('error',reject);
  });
}

const plain=value=>String(value??'').replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
  .replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|quot|lt|gt|#39);/gi,entity=>({
    '&amp;':'&','&quot;':'"','&lt;':'<','&gt;':'>','&#39;':"'",
  })[entity.toLowerCase()]??' ').replace(/\s+/g,' ').trim();

function excerpts(text, query) {
  const body=/<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(text)?.[1]??text;
  const clean=body.replace(/<(script|style|noscript|svg|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const paragraphs=clean.split(/<\/(?:p|div|section|h[1-6]|li|tr|blockquote)>/gi).map(plain).filter(part=>part.length>=35);
  if (!paragraphs.length) return plain(clean).slice(0,7200);
  if (!query) return paragraphs.join('\n\n').slice(0,7200);
  const words=[...new Set(query.toLowerCase().match(/[a-z0-9]{3,}|[\p{Script=Han}]{2}/gu)??[])].slice(0,32);
  const matches=paragraphs.map((part,index)=>{
    const lower=part.toLowerCase();
    return {part,index,score:words.filter(word=>lower.includes(word)).length};
  }).sort((a,b)=>b.score-a.score).slice(0,12).sort((a,b)=>a.index-b.index);
  return matches.map(item=>item.part.slice(0,1600)).join('\n\n').slice(0,7200);
}

async function readPage(url,signal,read,query) {
  const {text,type}=await read(url,signal);
  if (typeof type!=='string'||!/^text\/(?:html|plain)|^application\/xhtml/i.test(type)) throw new Error('该链接未返回可读的网页正文');
  const html=/html/i.test(type);
  const title=html?plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1]):'';
  const content=html?excerpts(text,query):text.trim().slice(0,7200);
  return content?{title:(title||url.hostname).slice(0,160),url:url.href,text:content,kind:'page'}:null;
}

export async function research(input,endpoint,signal,read=fetchPublicText) {
  if(input.url){
    const page=await readPage(httpsSource(input.url),signal,read);
    return page?[page]:[];
  }
  const custom=Boolean(endpoint);
  const url=httpsSource(endpoint||'https://zh.wikipedia.org/w/rest.php/v1/search/page');
  url.searchParams.set('q',input.query);
  if(custom)url.searchParams.set('format','json');else url.searchParams.set('limit','4');
  const {text}=await read(url,signal);
  let data;
  try {data=JSON.parse(text);}catch{throw new Error('搜索接口未返回 JSON，请检查连接器设置');}
  const list=custom?(data.results??data.pages):data.pages;
  if(!Array.isArray(list))throw new Error('搜索结果缺少 results 或 pages 列表');
  const seen=new Set();
  const results=list.flatMap(item=>{
    try {
      const title=plain(item.title).slice(0,160);
      const href=httpsSource(custom?item.url:'https://zh.wikipedia.org/wiki/'+encodeURIComponent(item.key||item.title)).href;
      const content=[plain(item.description),plain(item.content??item.excerpt??item.snippet)].filter(Boolean).join(' · ').slice(0,2500);
      if(!title||seen.has(href))return [];
      seen.add(href);
      return [{title,url:href,text:content,kind:'snippet'}];
    }catch{return [];}
  }).slice(0,4);
  const sources=await Promise.all(results.map(async item=>{
    try {return await readPage(httpsSource(item.url),signal,read,input.query)??item;}
    catch {signal?.throwIfAborted();return item;}
  }));
  return sources.filter(item=>item.text);
}
