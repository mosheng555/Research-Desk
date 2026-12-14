import { useEffect, useState } from 'react';
import { api, type CondaEnvironment, type Connection, type Language } from './types';
import { t } from './i18n';
import { Button, Field, PageTitle, Pill, type Task } from './common';
import { ModelConnectionForm } from './model-connection';
import { ResearchStorage } from './research-storage';

export function Settings({value,update,task,refresh}:{value:Connection;update:(value:Connection)=>void;task:Task;refresh:()=>void}) {
  const [theme,setTheme]=useState(value.theme);
  const [languageBusy,setLanguageBusy]=useState(false);
  const [concurrent,setConcurrent]=useState(value.concurrent);
  const [password,setPassword]=useState('');
  const [embedding,setEmbedding]=useState(value.embedding);
  const [embeddingTest,setEmbeddingTest]=useState('');
  const [embeddingBusy,setEmbeddingBusy]=useState(false);
  const [envs,setEnvs]=useState<CondaEnvironment[]>([]);
  const [envBusy,setEnvBusy]=useState(false);
  const [showStorage,setShowStorage]=useState(false);
  const [embeddingOpen,setEmbeddingOpen]=useState(false);
  function scan() {setEnvBusy(true);void task(async()=>setEnvs(await api<CondaEnvironment[]>('embedding.conda'))).finally(()=>setEnvBusy(false));}
  useEffect(()=>{if(embeddingOpen&&embedding.mode==='qwen'&&embedding.runtime==='conda')scan();},[embeddingOpen,embedding.mode,embedding.runtime]);
  function save() { return api<Connection>('settings.save',{theme,concurrent}); }
  async function changeLanguage(language:Language){
    if(languageBusy||language===value.language)return;
    setLanguageBusy(true);
    try{await task(async()=>update(await api<Connection>('settings.language',{language})));}
    finally{setLanguageBusy(false);}
  }
  return <><PageTitle title={t("设置")}><Button icon="check" onClick={()=>void task(async()=>update(await save()),t("通用设置已保存"))}>{t("保存通用设置")}</Button></PageTitle>
    <div className="pair settings-connection-grid"><section className="card"><h2>{t("模型连接")}</h2>{value.keySet&&<p className="muted">{t("当前连接已加密保存。重新打开应用时会自动加载。")}</p>}<ModelConnectionForm value={value} update={update} task={task}/></section>
    <section className="card">
      <h2>{t("显示与并发")}</h2>
      <Field name={t("界面语言")} hint={t("切换后立即应用并自动保存。")}>
        <select value={value.language??'zh-CN'} disabled={languageBusy} onChange={event=>void changeLanguage(event.target.value as Language)}>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
          <option value="en" lang="en">English</option>
        </select>
      </Field>
      <div className="form-row"><Field name={t("主题")}><select value={theme} onChange={event=>setTheme(event.target.value)}><option value="light">{t("浅色")}</option><option value="dark">{t("深色")}</option></select></Field><Field name={t("模型并发上限")}><select value={concurrent} onChange={event=>setConcurrent(Number(event.target.value))}>{[1,2,3,4].map(value=><option key={value}>{value}</option>)}</select></Field></div>
    </section></div>
    <details className="card compact-disclosure" onToggle={event=>setEmbeddingOpen(event.currentTarget.open)}><summary>{t("向量检索")}</summary>
      <Field name={t("检索模型")}><select value={embedding.mode} onChange={event=>{setEmbedding({...embedding,mode:event.target.value==='qwen'?'qwen':'bge'});setEmbeddingTest('');}}><option value="qwen">{t("Qwen3-Embedding-0.6B · 本机权重")}</option><option value="bge">{t("BGE small zh · 随应用安装")}</option></select></Field>
      {embedding.mode==='qwen'&&<><div className="form-row"><Field name={t("Qwen 权重目录")}><input className="mono" readOnly value={embedding.path}/></Field><Button icon="folder" onClick={()=>void task(async()=>{const path=await api<string|null>('embedding.choose',{kind:'model'});if(path)setEmbedding({...embedding,path});})}>{t("选择目录")}</Button></div>
        <Field name={t("运行环境")}><select value={embedding.runtime} onChange={event=>setEmbedding({...embedding,runtime:event.target.value==='conda'?'conda':'python',condaPrefix:embedding.condaPrefix||envs[0]?.prefix||''})}><option value="conda">{t("Conda 环境")}</option><option value="python">{t("指定 Python")}</option></select></Field>
        {embedding.runtime==='conda'?<div className="form-row"><Field name={t("Conda 环境")} hint={t("所选环境需要安装 PyTorch 和 Transformers。")}><select value={embedding.condaPrefix} onChange={event=>setEmbedding({...embedding,condaPrefix:event.target.value})}><option value="">{t("选择环境")}</option>{embedding.condaPrefix&&!envs.some(env=>env.prefix===embedding.condaPrefix)&&<option value={embedding.condaPrefix}>{embedding.condaPrefix}</option>}{envs.map(env=><option key={env.prefix} value={env.prefix}>{env.name} · {env.prefix}</option>)}</select></Field><Button disabled={envBusy} icon="sync" onClick={scan}>{envBusy?t("扫描中…"):t("刷新环境")}</Button><Button icon="folder" onClick={()=>void task(async()=>{const condaPrefix=await api<string|null>('embedding.choose',{kind:'conda'});if(condaPrefix)setEmbedding({...embedding,condaPrefix});})}>{t("选择环境目录")}</Button></div>:<div className="form-row"><Field name={t("Python 运行程序")} hint={t("使用已安装 PyTorch 和 Transformers 的 Python。")}><input readOnly className="mono" value={embedding.python}/></Field><Button icon="file" onClick={()=>void task(async()=>{const python=await api<string|null>('embedding.choose',{kind:'python'});if(python)setEmbedding({...embedding,python});})}>{t("选择 Python")}</Button></div>}</>}
      {embedding.warning&&<p className="warning">{embedding.warning}</p>}
      <p className="muted">{t("测试会加载本机权重。新导入的文献会使用当前模型建立索引。")}</p>
      <div className="actions"><Button icon="check" level="primary" disabled={embeddingBusy||(embedding.mode==='qwen'&&embedding.runtime==='conda'&&!embedding.condaPrefix)} onClick={()=>{setEmbeddingBusy(true);setEmbeddingTest('');void task(async()=>{const result=await api<{connection:Connection;dimension:number;ms:number}>('embedding.configure',embedding);setEmbedding(result.connection.embedding);update(result.connection);setEmbeddingTest('已保存 · '+result.dimension+' 维 · '+(result.ms/1000).toFixed(1)+' 秒');}).finally(()=>setEmbeddingBusy(false));}}>{embeddingBusy?t("正在加载并验证…"):t("测试并保存检索配置")}</Button>{embeddingTest&&<Pill tone="positive">{embeddingTest}</Pill>}</div>
    </details>
    <details className="card compact-disclosure" onToggle={event=>{if(event.currentTarget.open)setShowStorage(true);}}><summary>{t('存储占用')}</summary>
      {showStorage&&<ResearchStorage task={task}/>}
    </details>
    <details className="card compact-disclosure"><summary>{t("数据与诊断")}</summary><Field name={t("加密备份密码")} hint={t("至少 8 字符。恢复时需输入原备份密码。")}><input type="password" value={password} onChange={event=>setPassword(event.target.value)}/></Field><div className="actions"><Button icon="download" disabled={password.length<8} onClick={()=>void task(()=>api('project.backup',{password}))}>{t("创建加密备份")}</Button><Button icon="upload" disabled={password.length<8} onClick={()=>void task(async()=>{const result=await api('project.import',{backup:true,password});refresh();return result;})}>{t("恢复备份")}</Button><Button icon="terminal" onClick={()=>void task(()=>api('diagnostic.export'))}>{t("导出诊断")}</Button></div>
    </details>
  </>;
}
