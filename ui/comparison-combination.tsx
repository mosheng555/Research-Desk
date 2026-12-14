import { t } from './i18n';
import { useEffect, useState } from 'react';
import { Button, Field, Pill, Plain, type Task } from './common';
import { GraphIdeaEvidence } from './graph-explorer';
import { api, date, type GraphExploration, type GraphIdea, type Material } from './types';

export type CombinationMethod = {fileId:string;label:string;ref:string;quote:string};

export function ComparisonCombination({projectId,papers,files,comparisonId,initialFocus,ready,task,settings,showRef,save,discuss,methods}:{
  projectId:string;papers:Material[];files:Material[];comparisonId?:string;initialFocus:string;ready:boolean;task:Task;
  settings:()=>void;showRef:(ref:string)=>void;save:(record:GraphExploration,idea:GraphIdea)=>void;discuss?:(ids:string[],question:string)=>void;
  methods?:CombinationMethod[];
}) {
  const [focus,setFocus]=useState<string|null>(null);
  const [pairChoice,setPairChoice]=useState('');
  const [history,setHistory]=useState<GraphExploration[]>([]);
  const [recordId,setRecordId]=useState('');
  const [busy,setBusy]=useState(false);
  const pairs=papers.flatMap((paper,index)=>papers.slice(index+1).map(other=>[paper.id,other.id]));
  const pair=pairs.length===1?pairs[0]:pairs.find(ids=>ids.join(',')===pairChoice);
  const matches=pair?history.filter(record=>record.comparisonId===comparisonId&&pair.every(id=>record.fileIds.includes(id))&&
    (methods?methods.every((method,index)=>record.fileIds[index]===method.fileId&&
      record.labels[index]===`方法 ${index===0?'A':'B'} · ${method.label}`&&
      record.methodRefs?.[index]===method.ref):!record.methodRefs)):[];
  const record=matches.find(item=>item.id===recordId)??matches[0];
  const idea=record?.ideas[0];
  useEffect(()=>{
    let active=true;
    void task(async()=>{
      const items=await api<GraphExploration[]>('research.combination.history',{projectId});
      if(active)setHistory(old=>[...old,...items.filter(item=>!old.some(existing=>existing.id===item.id))]);
    });
    return ()=>{active=false;};
  },[projectId,task]);

  function analyze(){
    if(!pair||busy)return;
    if(!ready){settings();return;}
    setBusy(true);
    void task(async()=>{
      const result=await api<GraphExploration>('research.graph.explore',{projectId,fileIds:pair,mode:'combine',focus:(focus??initialFocus).trim(),comparisonId,selection:methods});
      setHistory(old=>[result,...old.filter(item=>item.id!==result.id)]);
      setRecordId(result.id);
    }).finally(()=>setBusy(false));
  }

  return <section className="card combination-analysis">
    <h2>{t("可以怎样结合")}</h2>
    <form onSubmit={event=>{event.preventDefault();analyze();}}>
      {pairs.length>1&&<Field name={t("选两篇论文深入分析")}><select value={pairChoice} disabled={busy}
        onChange={event=>{setPairChoice(event.target.value);setRecordId('');}}>
        <option value="">{t("选择一组")}</option>
        {pairs.map(ids=><option key={ids.join(',')} value={ids.join(',')}>{ids.map(id=>papers.find(paper=>paper.id===id)?.name.replace(/\.pdf$/iu,'')).join(' ＋ ')}</option>)}
      </select></Field>}
      {pair&&<p className="muted combination-pair">{pair.map(id=>papers.find(paper=>paper.id===id)?.name.replace(/\.pdf$/iu,'')).join(' ＋ ')}</p>}
      <Field name={t("想对接的方法或研究问题（可选）")}><input value={focus??initialFocus} maxLength={360} disabled={busy}
        placeholder={t("例如，把第二篇的奖励用到第一篇的路径评分")} onChange={event=>setFocus(event.target.value)}/></Field>
      <div className="actions combination-actions">
        {matches.length>1&&<select aria-label={t("选择结合分析记录")} value={record?.id} disabled={busy} onChange={event=>setRecordId(event.target.value)}>
          {matches.map(item=><option key={item.id} value={item.id}>{date(item.createdAt)}{item.focus?' · '+item.focus:''}</option>)}
        </select>}
        <Button icon="spark" type="submit" level="primary" disabled={busy||!pair}>{busy?t("正在核对两篇原文…"):ready?methods?t("分析这两个方法能否结合"):t("分析结合点"):t("配置模型后分析")}</Button>
      </div>
    </form>
    {record&&!idea&&<div className="combination-result"><strong>{t("本轮暂无可推荐的接法")}</strong><Plain value={record.reason??''}/></div>}
    {record&&idea&&<article className="combination-result" aria-label={t("待验证的结合方案")}>
      <div className="lit-tools"><h3>{idea.title}</h3><Pill>{methods?t("待验证想法"):t("待验证方案")}</Pill></div>
      <dl className="combination-details">
        <dt>{t("从哪篇借什么，接到哪里")}</dt><dd><Plain value={idea.handoff?.inputs??idea.hypothesis??idea.bridge??''}/></dd>
        <dt>{t("两篇各自的依据")}</dt><dd><Plain value={idea.basis??idea.bridge??''}/></dd>
        <dt>{t("接得上的条件")}</dt><dd><Plain value={idea.handoff?.assumptions??idea.gap}/></dd>
        <dt>{t("最大的风险")}</dt><dd><Plain value={idea.handoff?.conflicts??idea.gap}/></dd>
        <dt>{t("最小验证")}</dt><dd><Plain value={idea.experiment}/></dd>
        <dt>{t("什么结果值得继续")}</dt><dd><Plain value={idea.criterion}/></dd>
      </dl>
      <GraphIdeaEvidence idea={idea} files={files} showRef={showRef}/>
      <div className="actions">
        <Button icon="plus" onClick={()=>save(record,idea)}>{t("保存为研究想法")}</Button>
        {discuss&&<Button icon="forum" onClick={()=>discuss(record.fileIds,`请核对这个结合方案，并细化最小验证和停止条件。\n\n${idea.title}\n${idea.handoff?.inputs??''}\n${idea.experiment}`.slice(0,2000))}>{t("继续追问")}</Button>}
      </div>
    </article>}
  </section>;
}
