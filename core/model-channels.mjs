import { normalizeConnection, BASE_URL, MODEL } from './provider.mjs';

export const modelChannels={
  openai:{name:'OpenAI',baseUrl:'https://api.openai.com/v1',model:'gpt-4.1-mini'},
  deepseek:{name:'DeepSeek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash'},
  qwen:{name:'千问',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus'},
  ollama:{name:'Ollama',baseUrl:'http://127.0.0.1:11434/v1',model:''},
  custom:{name:'自定义',baseUrl:BASE_URL,model:MODEL},
};

const loopback=new Set(['127.0.0.1','localhost','[::1]']);

export function inferModelChannel(baseUrl){
  const url=new URL(baseUrl);
  if(url.hostname==='api.openai.com')return 'openai';
  if(url.hostname==='api.deepseek.com')return 'deepseek';
  if(url.hostname==='dashscope.aliyuncs.com'||url.hostname==='dashscope-intl.aliyuncs.com'||
    url.hostname.endsWith('.maas.aliyuncs.com')||url.hostname.endsWith('.dashscope.aliyuncs.com'))return 'qwen';
  if(loopback.has(url.hostname)&&url.port==='11434'&&/^\/(v1)?\/?$/u.test(url.pathname))return 'ollama';
  return 'custom';
}

export function ollamaBaseUrl(value){
  const {baseUrl}=normalizeConnection({baseUrl:value??modelChannels.ollama.baseUrl});
  const url=new URL(baseUrl);
  if(!loopback.has(url.hostname)||!/^\/(v1)?\/?$/u.test(url.pathname))throw new Error('Ollama 地址需指向本机，例如 http://127.0.0.1:11434/v1');
  return url.origin+'/v1';
}

export function activeModelConfig(settings){
  const config=normalizeConnection(settings.modelConnection);
  const provider=config.provider??inferModelChannel(config.baseUrl);
  return {...config,provider};
}

export function storedProfiles(settings){
  const config=activeModelConfig(settings);
  return {...settings.modelProfiles,...((settings.modelConnection||settings.key)&&{
    [config.provider]:{...config,key:settings.key??''},
  })};
}

export function publicModelChannels(settings){
  const profiles=storedProfiles(settings);
  return Object.entries(modelChannels).map(([id,preset])=>{
    const profile=profiles[id];
    return {id,...preset,...(id==='custom'&&!profile&&{baseUrl:'',model:''}),...(profile&&{baseUrl:profile.baseUrl,model:profile.model,contextWindow:profile.contextWindow}),keySet:Boolean(profile?.key),configured:Boolean(profile)};
  });
}

export function resolveModelProfile(settings,input,{catalog=false}={}){
  // Older clients can still supply the URL, model ID and key without a channel.
  const original=normalizeConnection({baseUrl:input.baseUrl,model:catalog?MODEL:input.model,contextWindow:catalog?null:input.contextWindow});
  const provider=input.provider??inferModelChannel(original.baseUrl);
  if(!Object.hasOwn(modelChannels,provider))throw new Error('请选择已支持的模型渠道');
  const baseUrl=provider==='ollama'?ollamaBaseUrl(original.baseUrl):original.baseUrl;
  const config={...original,baseUrl,provider};
  if(provider==='ollama')return {config,key:''};
  const stored=storedProfiles(settings)[provider];
  const typed=typeof input.key==='string'?input.key.trim():'';
  const key=typed||(stored?.baseUrl===baseUrl?stored.key:'');
  if(!key||key.length>4096||/[\r\n]/u.test(key))throw new Error('请输入这个渠道的 API 密钥。更换地址时需重新填写。');
  return {config,key};
}
