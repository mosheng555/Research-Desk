import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Field, SummaryInline, type Task } from './common';
import { api, type Material, type PaperSummary } from './types';

type Point = {index:number;ref:string;text:string;location:string};

function Step({point,onShow}:{point:Point;onShow:(ref:string)=>void}){
  return <div className="method-step"><b>{point.index+1}</b>
    <div className="method-step-body"><div className="prose"><SummaryInline value={point.text}/></div>
      <div className="method-step-meta"><small>{point.location}</small>
        <Button level="ghost" icon="eye" onClick={()=>onShow(point.ref)}>{t("查看原文")}</Button></div></div></div>;
}

export function MethodFlow({projectId,files,task,showRef,openPaper,ready,settings,revision}:{
  projectId:string;files:Material[];task:Task;showRef:(ref:string)=>void;openPaper:(id:string)=>void;
  ready:boolean;settings:()=>void;revision:string;
}){
  const usable=files.filter(file=>!file.deleted&&file.count>0);
  const [fileId,setFileId]=useState('');
  const [data,setData]=useState<{overview:string;methods:Point[];designs:Point[]}|null>(null);
  const [pending,setPending]=useState(false);
  const file=usable.find(item=>item.id===fileId)??usable[0];
  const selectedId=file?.id??'';
  const selectedRef=useRef(selectedId);
  selectedRef.current=selectedId;
  const load=(target:Material)=>Promise.all([
    api<PaperSummary|null>('research.summary',{projectId,fileId:target.id}),
    api<Point[]>('research.graph.methods',{projectId,fileId:target.id,kind:'method'}),
    api<Point[]>('research.graph.methods',{projectId,fileId:target.id,kind:'design'}),
  ]).then(([summary,methods,designs])=>({overview:summary?.card?.overview??'',methods,designs}));
  useEffect(()=>{
    let current=true;
    if(!file){setData(null);return ()=>{current=false;};}
    void task(async()=>{
      const value=await load(file);
      if(current)setData(value);
    });
    return ()=>{current=false;};
  },[projectId,file,task,revision]);
  async function regenerate(){
    const target=file;
    if(!ready){settings();return;}
    setPending(true);
    try{
      await task(async()=>{
        await api('research.summary.request',{projectId,fileId:target.id,regenerate:true});
        for(let round=0;round<60;round++){
          await new Promise(resolve=>setTimeout(resolve,3000));
          const record=await api<PaperSummary|null>('research.summary',{projectId,fileId:target.id});
          if(record?.status==='ready'||record?.status==='failed')return;
        }
      });
      const value=await task(()=>load(target));
      if(value&&selectedRef.current===target.id)setData(value);
    }finally{setPending(false);}
  }
  if(!usable.length)return <Empty title={t("还没有可读的文献")} description={t("导入文献后可在这里查看单篇方法流程与待核对实验。")}/>;
  return <section className="card" aria-label={t("看懂单篇方法")}>
    <h2>{t("看懂单篇方法")}</h2>
    {usable.length>1&&<Field name={t("论文")}><select value={file.id} onChange={event=>setFileId(event.target.value)}>
      {usable.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>}
    {!data?<p className="muted">{t("正在读取阅读卡…")}</p>:<>
      {data.overview&&<p className="method-overview"><strong>{t("本文在做什么")}</strong><SummaryInline value={data.overview}/></p>}
      <div className="method-tools"><h3>{t("方法流程")}</h3>
        <Button icon="sync" disabled={pending} onClick={()=>void regenerate()}>{ready?t("重新生成阅读卡"):t("配置模型")}</Button></div>
      {data.methods.length?data.methods.map(point=><Step key={point.ref} point={point} onShow={showRef}/>):
        <p className="muted">{t("阅读卡中还没有可定位原文的方法条目，可点「重新生成阅读卡」补全。")}</p>}
      <h3>{t("待核对的实验")}</h3>
      {data.designs.length?data.designs.map(point=><Step key={point.ref} point={point} onShow={showRef}/>):
        <p className="muted">{t("阅读卡中还没有可定位原文的实验条件条目。")}</p>}
      <div className="actions"><Button icon="file" onClick={()=>openPaper(file.id)}>{t("打开阅读卡")}</Button></div>
    </>}
  </section>;
}
