import { t } from './i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { api, type Connection, type ModelChannel, type ModelChannelId, type OllamaSnapshot } from './types';
import { Button, Field, type Task } from './common';
import { Icon } from './icons';
import './model-connection.css';

const logos:Partial<Record<ModelChannelId,string>>={
  openai:new URL('./assets/model-channels/openai.svg',import.meta.url).href,
  deepseek:new URL('./assets/model-channels/deepseek.svg',import.meta.url).href,
  qwen:new URL('./assets/model-channels/qwen.ico',import.meta.url).href,
  ollama:new URL('./assets/model-channels/ollama.svg',import.meta.url).href,
};
const gib=(bytes:number)=>`${(bytes/1024**3).toLocaleString('zh-CN',{maximumFractionDigits:1})} GiB`;
const message=(error:unknown)=>(error instanceof Error?error.message:String(error))
  .replace(/^Error invoking remote method '[^']+': Error: /u,'');

export function ModelConnectionForm({value,simple=false,update,task}:{value:Connection;simple?:boolean;update:(value:Connection)=>void;task:Task}) {
  const [provider,setProvider]=useState(value.provider);
  const [baseUrl,setBaseUrl]=useState(value.baseUrl);
  const [model,setModel]=useState(value.model);
  const [contextWindow,setContextWindow]=useState(String(value.channels.find(channel=>channel.id===value.provider)?.contextWindow??''));
  const [key,setKey]=useState('');
  const [pending,setPending]=useState<'save'|'catalog'|null>(null);
  const [problem,setProblem]=useState('');
  const [answer,setAnswer]=useState('');
  const [catalog,setCatalog]=useState<string[]>([]);
  const [snapshot,setSnapshot]=useState<OllamaSnapshot|null>(null);
  const [detecting,setDetecting]=useState(false);
  const scanId=useRef(0);
  const listId=useId();
  const local=provider==='ollama';
  const saved=value.channels.find(channel=>channel.id===provider);
  const reusesKey=Boolean(saved?.keySet&&saved.baseUrl===baseUrl.trim().replace(/\/+$/u,''));
  const credential=local||reusesKey||Boolean(key.trim());

  function clearFeedback(){
    setProblem('');setAnswer('');
  }
  function cancelDetection(){
    scanId.current++;
    setDetecting(false);setSnapshot(null);
  }
  async function detect(address:string){
    const request=++scanId.current;
    setDetecting(true);setSnapshot(null);clearFeedback();
    try{
      const data=await api<OllamaSnapshot>('model.ollama.detect',{baseUrl:address});
      if(request!==scanId.current)return;
      setSnapshot(data);
      const available=data.models.filter(item=>!/embed|rerank|:cloud$/iu.test(item.name));
      setModel(current=>current||available[0]?.name||'');
    }catch(error){if(request===scanId.current)setProblem(message(error));}
    finally{if(request===scanId.current)setDetecting(false);}
  }
  useEffect(()=>{
    if(provider==='ollama')void detect(baseUrl);
    return ()=>{scanId.current++;};
  },[provider]);
  function select(channel:ModelChannel){
    if(channel.id===provider)return;
    cancelDetection();clearFeedback();
    setProvider(channel.id);setBaseUrl(channel.baseUrl);setModel(channel.model);setContextWindow(String(channel.contextWindow??''));setKey('');setCatalog([]);
  }
  async function listModels(){
    if(pending)return;
    setPending('catalog');clearFeedback();
    try{
      const result=await api<{models:string[]}>('model.catalog',{provider,baseUrl,key});
      const models=[...new Set(result.models)].sort();
      setCatalog(models);
      setAnswer(models.length?t('已加载 {count} 个模型 ID。',{count:models.length}):t('服务返回了空模型列表。可手动输入模型 ID。'));
    }catch(error){setProblem(message(error));}
    finally{setPending(null);}
  }
  function save(){
    if(pending||!credential)return;
    setPending('save');clearFeedback();
    void task(async()=>{
      try{
        const result=await api<{connection:Connection;contextWindow?:number}>('model.configure',{provider,baseUrl,model,key,contextWindow});
        setBaseUrl(result.connection.baseUrl);setModel(result.connection.model);setKey('');
        setAnswer(t('连接成功，已启用')+(result.contextWindow?' · '+result.contextWindow.toLocaleString()+' token':''));update(result.connection);
      }catch(error){setProblem(message(error));}
    }).finally(()=>setPending(null));
  }

  return <form className="model-connection" onSubmit={event=>{event.preventDefault();save();}}>
    <div className="model-channel-status">{value.keySet?t("当前使用")+' '+t(value.channels.find(channel=>channel.id===value.provider)?.name??value.provider)+' · '+value.model:t("选择模型渠道")}</div>
    <div className="model-channels" role="group" aria-label={t("模型渠道")}>
      {value.channels.map(channel=><button type="button" key={channel.id} aria-pressed={provider===channel.id} disabled={Boolean(pending)}
        title={channel.configured?t(channel.name)+' '+t("· 已保存配置"):t(channel.name)}
        className="model-channel" onClick={()=>select(channel)}>
        <span className="model-channel-mark">{logos[channel.id]?<img src={logos[channel.id]} alt=""/>:<Icon name="link"/>}</span>
        <span>{t(channel.name)}</span>
      </button>)}
    </div>
    <Field name={local?t("本机服务地址"):t("API 地址")} hint={provider==='qwen'?t("默认使用阿里云百炼北京地址。其他地域请填写对应地址。"):undefined}>
      <input className="mono" value={baseUrl} required disabled={Boolean(pending)}
        onChange={event=>{setBaseUrl(event.target.value);setContextWindow('');setCatalog([]);cancelDetection();clearFeedback();}}/>
    </Field>
    {local&&<OllamaCheck snapshot={snapshot} detecting={detecting} disabled={Boolean(pending)||!baseUrl.trim()}
      detect={()=>void detect(baseUrl)} model={model} choose={value=>{setModel(value);clearFeedback();}}/>}
    <Field name={t("模型 ID")}>
      <input className="mono" value={model} required disabled={Boolean(pending)}
        list={catalog.length?listId:undefined} placeholder={local?t("选择已安装模型或输入其名称"):t("输入模型服务提供的 ID")}
        onChange={event=>{setModel(event.target.value);setContextWindow('');clearFeedback();}}/>
    </Field>
    {catalog.length>0&&<datalist id={listId}>{catalog.map(id=><option key={id} value={id}/>)}</datalist>}
    {!local&&<Field name={t("API 密钥")} hint={reusesKey?t("留空沿用此渠道已保存的密钥。"):t("每个渠道独立保存密钥。")}>
      <input type="password" autoFocus={simple} autoComplete="off" disabled={Boolean(pending)} value={key}
        onChange={event=>{setKey(event.target.value);setCatalog([]);clearFeedback();}} placeholder={reusesKey?'••••••••':t("输入密钥")}/>
    </Field>}
    <details>
      <summary>{t("高级模型设置")}</summary>
      <Field name={t("上下文窗口（Token）")} hint={t("留空读取服务报告的窗口。服务未报告时按 16,384 Token 估算。")}>
        <input type="number" min={4096} max={2000000} step={1} placeholder={t("自动检测")} value={contextWindow} disabled={Boolean(pending)}
          onChange={event=>{setContextWindow(event.target.value);clearFeedback();}}/>
      </Field>
    </details>
    {problem&&<p className="chat-web-error" role="alert">{problem}</p>}
    <div className="actions">
      <Button type="submit" icon="check" level="primary" disabled={Boolean(pending)||!baseUrl.trim()||!model.trim()||!credential}>
        {pending==='save'?t("正在测试…"):t("测试并启用")}
      </Button>
      {!local&&<Button icon="sync" disabled={Boolean(pending)||!baseUrl.trim()||!credential} onClick={()=>void listModels()}>
        {pending==='catalog'?t("正在读取…"):t("获取模型列表")}
      </Button>}
    </div>
    {answer&&<p className="muted" role="status">{answer}</p>}
  </form>;
}

function OllamaCheck({snapshot,detecting,disabled,detect,model,choose}:{
  snapshot:OllamaSnapshot|null;detecting:boolean;disabled:boolean;detect:()=>void;model:string;choose:(id:string)=>void;
}){
  const hardware=snapshot?.hardware;
  return <section className="ollama-check" aria-label={t("Ollama 本机检测")}>
    <div className="lit-tools"><h3>{t("本机检测")}</h3><Button icon="sync" disabled={detecting||disabled} onClick={detect}>{t("重新检测")}</Button></div>
    {detecting&&<p role="status">{t("正在读取电脑配置和 Ollama 模型…")}</p>}
    {snapshot&&<p role="status" className="ollama-status">
      {snapshot.reachable?`Ollama 服务已连接 · ${snapshot.models.length} 个已安装模型`:
        snapshot.executable?t("已找到 Ollama 程序，服务未响应。启动 Ollama 后可重新检测。"):t("当前地址未连接到 Ollama。可启动已安装的 Ollama，或核对本机服务地址。")}
    </p>}
    {hardware&&<dl className="ollama-hardware">
      <div><dt>{t("处理器")}</dt><dd>{hardware.cpu||hardware.arch} · {hardware.logicalCores}{' '+t("个逻辑核心")}</dd></div>
      <div><dt>{t("内存")}</dt><dd>{gib(hardware.ram)}{' '+t("· 检测时空闲")+' '}{gib(hardware.freeRam)}</dd></div>
      <div><dt>{t("显卡")}</dt><dd>{hardware.gpus.length?hardware.gpus.map(gpu=>gpu.name+(gpu.vram?' · '+gib(gpu.vram)+' 显存':'')).join('、'):t("系统未返回可识别的显卡信息")}</dd></div>
    </dl>}
    {snapshot?.models.length?<Field name={t("已安装模型")}><select disabled={disabled}
      value={snapshot.models.some(item=>item.name===model)?model:''} onChange={event=>{if(event.target.value)choose(event.target.value);}}>
      <option value="">{t("选择本机模型")}</option>{snapshot.models.map(item=><option key={item.name} value={item.name}>
        {[item.name,item.parameterSize,item.quantization,item.size?gib(item.size):''].filter(Boolean).join(' · ')}
      </option>)}
    </select></Field>:snapshot?.reachable&&<p className="muted">{t("本机还没有已安装的模型。")}</p>}
  </section>;
}
