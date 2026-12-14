import { useEffect, useState } from 'react';
import { api, type Detail, type Material, type Run } from './types';
import { Button, Field, Modal, Plain, type Task } from './common';
import { formatCitations } from '../core/citations.mjs';
import { HumanReviewDialog, humanReviewLabels } from './run-followup';

const verdicts={supported:'原文支持',inferred:'模型推断',conflicting:'材料冲突',insufficient:'证据不足'};

export function ClaimReviewPanel({run,showRef,edit,refine}:{run:Detail['run'];showRef:(id:string,quote?:string)=>void;
  edit?:{task:Task;refresh:()=>void};refine?:(index:number,claim:string)=>void}) {
  const [selected,setSelected]=useState<number|null>(null);
  if(run.claimReviewError)return <p className="chat-web-error">本轮未能完成结论核验 · {run.claimReviewError}</p>;
  if(!run.claimReview)return null;
  const followup=run.followup?.reviews??[];
  const latest=(index:number)=>followup.findLast(entry=>entry.index===index);
  const unresolved=run.claimReview.filter((item,index)=>{
    const human=latest(index);
    return human?human.status==='pending':item.status==='conflicting'||item.status==='insufficient';
  }).length;
  return <details className="claim-review"><summary>关键主张核验 · {run.claimReview.length} 条{unresolved>0&&<span className="claim-open-count"> · {unresolved} 条待核</span>}</summary>
    <p className="muted">模型初核。可点击摘录对照原文、口径与适用范围。</p>
    {run.claimReview.length===0&&<p>本轮未识别到需要逐条核验的关键主张。</p>}
    {run.claimReview.map((item,index)=><section key={item.claim} id={'claim-'+run.id+'-'+index}>
      <small className={'claim-verdict '+item.status}>{verdicts[item.status]}</small>
      <strong>{item.claim}</strong><p>{item.reason}</p>
      {item.sources.map(source=><button type="button" className="claim-quote" key={source.chunkId+source.quote} onClick={()=>showRef(source.chunkId,source.quote)}>{source.quote}</button>)}
      {latest(index)&&<details><summary>人工记录 · {humanReviewLabels[latest(index)!.status]}</summary>
        {followup.filter(entry=>entry.index===index).slice().reverse().map(entry=><div key={entry.id} className="review-entry">
          <strong>{humanReviewLabels[entry.status]}</strong>{entry.note&&<p>{entry.note}</p>}
          {entry.ref&&<Button icon="link" onClick={()=>showRef(entry.ref)}>核对依据</Button>}
        </div>)}
      </details>}
      {run.status==='completed'&&(edit||refine)&&<div className="actions">
        {edit&&<Button level="ghost" onClick={()=>setSelected(index)}>记录人工核验</Button>}
        {refine&&<Button level="ghost" onClick={()=>refine(index,item.claim)}>补资料后复核</Button>}
      </div>}
    </section>)}
    {edit&&selected!==null&&<HumanReviewDialog run={run} index={selected} task={edit.task} save={edit.refresh} close={()=>setSelected(null)}/>}
  </details>;
}

export function BranchDialog({run,files,close,submit}:{run:Detail['run'];files:Material[];close:()=>void;submit:(change:string,ids:string[])=>Promise<boolean|undefined>}) {
  const [change,setChange]=useState('');
  const materials=[...files,...(run.webSources??[]).map(source=>({id:source.id,name:source.title+' · 网页资料'}))];
  const [selected,setSelected]=useState([...new Set([...run.fileIds.filter(id=>files.some(file=>file.id===id)),...(run.webSources??[]).map(source=>source.id)])]);
  const [saving,setSaving]=useState(false);
  return <Modal title="创建对照版本" close={()=>{if(!saving)close();}}>
    <form onSubmit={event=>{event.preventDefault();setSaving(true);void submit(change.trim(),selected).then(result=>{if(result)close();}).finally(()=>setSaving(false));}}>
      <p className="muted">基于「{run.title}」重新分析。原有结论可随时打开对照。</p>
      <Field name="本次条件变化"><textarea autoFocus value={change} maxLength={3000} rows={4} onChange={event=>setChange(event.target.value)} placeholder="例如预算减少 20%，优先考虑可逆性" required/></Field>
      {materials.length>0&&<fieldset className="chat-material-list"><legend>本版本使用的资料</legend>{materials.map(file=><label className="check" key={file.id}>
        <input type="checkbox" checked={selected.includes(file.id)} onChange={()=>setSelected(ids=>ids.includes(file.id)?ids.filter(id=>id!==file.id):[...ids,file.id])}/>{file.name}
      </label>)}</fieldset>}
      <div className="actions end"><Button disabled={saving} onClick={close}>取消</Button><Button level="primary" type="submit" icon="branch" disabled={saving||!change.trim()}>{saving?'正在创建…':'运行对照版本'}</Button></div>
    </form>
  </Modal>;
}

export function BranchComparison({run,files,showRef,close,task}:{run:Detail['run'];files:Material[];showRef:(id:string,quote?:string)=>void;close:()=>void;task:Task}) {
  const [parent,setParent]=useState<Detail['run']|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let current=true;
    if(run.createdFrom)void task(async()=>{
      const detail=await api<Detail>('run.detail',{id:run.createdFrom?.runId});
      if(current)setParent(detail.run);
      return true;
    }).then(result=>{if(current&&!result)setError(true);});
    return()=>{current=false;};
  },[run.createdFrom?.runId,task]);
  const web=[...(parent?.webSources??[]),...(run.webSources??[])];
  const fileName=(id:string)=>files.find(file=>file.id===id)?.name??web.find(source=>source.id===id)?.title??'原材料不可用';
  const fileIds=(item:Detail['run'])=>[...new Set([...item.fileIds,...(item.webSources??[]).map(source=>source.id)])];
  const baselineRefs=new Set(parent?.reportRefs);
  const newRefs=new Set(run.reportRefs);
  const difference=(from:Set<string>,to:Set<string>)=>[...from].filter(id=>!to.has(id));
  // Close the dialog before opening the existing source drawer.
  const openSource=(id:string,quote?:string)=>{close();showRef(id,quote);};
  return <Modal title="决策版本对照" close={close}>
    <section className="soft-panel"><h3>条件变化</h3><p>{run.branchChange||'从原议题重新分析'}</p>
      {parent&&<><p>新增资料 · {fileIds(run).filter(id=>!fileIds(parent).includes(id)).map(fileName).join('、')||'无'}</p>
        <p>移除资料 · {fileIds(parent).filter(id=>!fileIds(run).includes(id)).map(fileName).join('、')||'无'}</p></>}
    </section>
    {run.comparison&&<section className="soft-panel">
      <h3>推荐变化 · 模型整理</h3>
      <p>原版 · {run.comparison.before}</p><p>新版 · {run.comparison.after}</p><p>{run.comparison.explanation}</p>
      <div className="actions">{run.comparison.refs.map((id,index)=><Button key={id} icon="link" onClick={()=>openSource(id)}>依据 {index+1}</Button>)}</div>
    </section>}
    {run.comparisonError&&<p className="muted">本轮未生成差异摘要，可直接对照两份结论。</p>}
    {parent?<div className="pair chat-comparison">{[parent,run].map((item,index)=>{
      const unique=difference(index?newRefs:baselineRefs,index?baselineRefs:newRefs);
      return <section key={item.id} className="soft-panel"><h3>{index?'对照版本':'原版本'}</h3>
        <Plain value={formatCitations(item.report??'暂无结论',item.reportRefs)}/>
        <div className="actions">{unique.map(id=><Button key={id} icon="link" onClick={()=>openSource(id)}>仅此版本 · 原文 {(item.reportRefs?.indexOf(id)??0)+1}</Button>)}</div>
        <ClaimReviewPanel run={item} showRef={openSource}/>
      </section>;
    })}</div>:<p role="status">{error?'原版本无法打开。':'正在读取原版本…'}</p>}
  </Modal>;
}

export function BudgetDialog({run,close,submit}:{run:Run;close:()=>void;submit:(budget:Run['budget'])=>Promise<boolean|undefined>}) {
  const [budget,setBudget]=useState(run.budget);
  const [saving,setSaving]=useState(false);
  const fields=[['calls','请求次数',5,300],['tokens','Token 上限',1000,2_000_000],['minutes','时间（分钟）',1,240]] as const;
  const valid=fields.every(([key,,min,max])=>Number.isInteger(budget[key])&&budget[key]>=min&&budget[key]<=max);
  return <Modal title="调整本轮限额" close={()=>{if(!saving)close();}}>
    <form onSubmit={event=>{event.preventDefault();setSaving(true);void submit(budget).then(result=>{if(result)close();}).finally(()=>setSaving(false));}}>
      <p>{run.phase} · 已用 {run.calls} 次请求 · {run.tokens.toLocaleString()} token · {Math.ceil(run.elapsedMs/60000)} 分钟</p>
      {fields.map(([key,label,min,max])=><Field name={label} key={key}><input type="number" min={min} max={max} value={budget[key]||''} onChange={event=>setBudget({...budget,[key]:Number(event.target.value)})} required/></Field>)}
      <div className="actions end"><Button disabled={saving} onClick={close}>取消</Button><Button icon="play" type="submit" level="primary" disabled={saving||!valid}>更新并继续</Button></div>
    </form>
  </Modal>;
}
