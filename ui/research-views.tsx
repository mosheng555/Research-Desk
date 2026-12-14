import { t } from './i18n';
import { useState } from 'react';
import { Button, Empty, Field, PageTitle, Plain, type Task } from './common';
import { api, type Detail, type DiscussionContext, type Material } from './types';

type DiscussionDetail=Detail&{discussionContext?:DiscussionContext;run:Detail['run']&{discussionRecall?:{rounds:number[];limited:boolean}}};

function jumpToRound(number:number){
  const round=document.getElementById('previous-discussion-round-'+number);
  if(round instanceof HTMLDetailsElement){
    round.open=true;
    round.querySelector('summary')?.focus({preventScroll:true});
    round.scrollIntoView({block:'center'});
  }
}

function togglePin(detail:DiscussionDetail,projectId:string,runId:string,task:Task,refresh:()=>void){
  return task(async()=>{
    await api('research.discussion.pin',{projectId,runId,keep:!detail.discussionContext?.pins.includes(runId)});
    refresh();
  });
}

export function DiscussionStart({files,projectId,initial,restartId,quick,ready,settings,opened,task}:{files:Material[];projectId:string;initial:string[];restartId?:string;quick?:boolean;ready:boolean;settings:()=>void;opened:(id:string)=>void;task:Task}){
  const [selected,setSelected]=useState(initial);
  const [filter,setFilter]=useState('');
  const [question,setQuestion]=useState('');
  const [busy,setBusy]=useState(false);
  const available=files.filter(file=>!file.deleted&&file.count>0);
  const fileIds=selected.filter(id=>available.some(file=>file.id===id));
  const templates=[
    ['方法与结果',fileIds.length===1?'解读这篇论文的研究问题、方法、实验条件和主要发现，指出哪些结果最值得复现。':'比较所选论文的研究问题、方法、实验条件和主要发现。说明哪些结果可以直接比较，并解释原因。'],
    ['证据与局限','找出各论文最有说服力的实验，以及主要的证据缺口和适用边界。'],
    ['下一步创新','提出一个可检验的研究假设，说明各论文提供了什么依据、有哪些替代解释，以及最小验证方案。'],
  ];
  function start(){
    if(!ready){settings();return;}
    setBusy(true);
    void task(async()=>{
      const run=await api<{id:string}>('research.discuss',{projectId,fileIds,question,restartId,quick});
      opened(run.id);
      await api('run.resume',{id:run.id});
    }).finally(()=>setBusy(false));
  }
  return <>
    <PageTitle title={t("文献讨论")} subtitle={t("直接选择当前课题的新旧文献，围绕一个问题进行对读")}/>
    <section className="card lit-discuss-start">
      <div className="lit-tools"><h2>{t("选入讨论的文献")+' '}<small>{fileIds.length} / 6</small></h2><input aria-label={t("搜索可讨论文献")} placeholder={t("按文件名搜索")} value={filter} onChange={e=>setFilter(e.target.value)}/></div>
      {available.length?<div className="lit-checklist">{available.filter(file=>file.name.toLowerCase().includes(filter.trim().toLowerCase())).map(file=>
        <label key={file.id}><input type="checkbox" checked={fileIds.includes(file.id)} disabled={busy||(!fileIds.includes(file.id)&&fileIds.length>=6)}
          onChange={e=>setSelected(current=>e.target.checked?[...current,file.id]:current.filter(id=>id!==file.id))}/><span>{file.name}</span></label>)}</div>:
        <Empty title={t("当前课题还没有可讨论的文献")} description={t("导入一篇带原文的论文后，就可以在这里选中它。")}/>}
      {available.length>0&&<><Field name={t("研究问题")}><textarea value={question} maxLength={2000} onChange={e=>setQuestion(e.target.value)} placeholder={t("你想比较什么，或想验证哪个想法？")}/></Field>
        <div className="lit-tools lit-discuss-actions">{templates.map(([label,prompt])=><Button key={label} onClick={()=>setQuestion(t(prompt))}>{t(label)}</Button>)}<Button className="lit-start-discuss" level="primary" icon="forum" disabled={busy||!fileIds.length||!question.trim()} onClick={start}>{busy?t("正在创建…"):ready?t("开始文献讨论"):t("配置模型后开始")}</Button></div></>}
    </section>
  </>;
}

export function PreviousRounds({detail,projectId,restart,task,refresh}:{detail:DiscussionDetail;projectId:string;restart:(round:NonNullable<Detail['researchHistory']>[number])=>void;task:Task;refresh:()=>void}){
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
  const rounds=detail.researchHistory??[];
  if(!rounds.length)return null;
  return <section className="card research-rounds">
    <h2>{t("前面的讨论")}</h2>
    {rounds.map((round,index)=><details key={round.id} id={'previous-discussion-round-'+(index+1)} onToggle={event=>{
      const open=event.currentTarget.open;
      setExpanded(prior=>{
        if(prior.has(round.id)===open)return prior;
        const next=new Set(prior);
        if(open)next.add(round.id);else next.delete(round.id);
        return next;
      });
    }}>
      <summary>{t("第")+' '}{index+1}{' '+t("轮 ·")+' '}{round.question}</summary>
      {expanded.has(round.id)&&(round.answer?<Plain value={round.answer}/>:<p className="muted">{t("本轮没有生成回答。")}</p>)}
      <Button icon="refresh" level="ghost" onClick={()=>restart(round)}>{t("从这一轮重新讨论")}</Button>
      <Button level="ghost" onClick={()=>void togglePin(detail,projectId,round.id,task,refresh)}>
        {detail.discussionContext?.pins.includes(round.id)?t("取消重点保留"):t("后续重点保留")}
      </Button>
    </details>)}
  </section>;
}

export function DiscussionFollowup({detail,files,projectId,task,ready,settings,opened,refresh,showRef}:{detail:DiscussionDetail;files:Material[];projectId:string;task:Task;ready:boolean;settings:()=>void;opened:(id:string)=>void;refresh:()=>void;showRef:(id:string)=>void}){
  const [question,setQuestion]=useState('');
  const [selected,setSelected]=useState(detail.run.fileIds);
  const [panel,setPanel]=useState(false);
  const [busy,setBusy]=useState(false);
  const [compacting,setCompacting]=useState(false);
  const [compactStatus,setCompactStatus]=useState('');
  const available=files.filter(file=>!file.deleted&&file.count>0);
  const fileIds=selected.filter(id=>available.some(file=>file.id===id));
  const summaries=detail.discussionContext?.summaries??[];
  const recalled=detail.run.discussionRecall;
  function compact(){
    if(!ready){settings();return;}
    setCompacting(true);setCompactStatus('');
    void task(async()=>{
      const result=await api<{created:number;remaining:number}>('research.discussion.compact',{projectId,runId:detail.run.id,fileIds});
      setCompactStatus(result.created?result.remaining?'已整理部分早期轮次，可再次整理。':'已整理早期讨论。':'目前没有需要整理的早期轮次。');
      refresh();
    }).finally(()=>setCompacting(false));
  }
  function submit(nextQuestion=question){
    if(!ready){settings();return;}
    setBusy(true);
    void task(async()=>{
      const run=await api<{id:string}>('research.discuss',{projectId,parentId:detail.run.id,fileIds,question:nextQuestion,panel});
      opened(run.id);
      await api('run.resume',{id:run.id});
    }).finally(()=>setBusy(false));
  }

  return <form className="card research-followup" onSubmit={event=>{event.preventDefault();if(!busy&&!compacting&&question.trim()&&fileIds.length>0&&fileIds.length<=6)submit();}}>
    <h2>{t("继续讨论")}</h2>
    {Boolean(recalled?.rounds.length)&&<div className="actions" aria-label={t("找回的历史问答")}>
      {recalled?.rounds.map(number=><Button key={number} level="ghost" onClick={()=>jumpToRound(number)}>{t("查看第")+' '}{number}{' '+t("轮")}</Button>)}
    </div>}
    {recalled?.limited&&<p className="muted">{t("本轮使用了部分早期讨论，完整问答仍可上滑查看。")}</p>}
    {summaries.map(summary=><details key={summary.id}>
      <summary>{t("已整理第")+' '}{summary.first}–{summary.last}{' '+t("轮 · 查看摘要")}</summary>
      <ul>{summary.items.map((item,index)=><li key={index}>
        <strong>{item.kind}</strong> · {item.text}{' '}
        <Button level="ghost" onClick={()=>jumpToRound(item.round)} disabled={item.round>(detail.researchHistory?.length??0)}>{t("第")+' '}{item.round}{' '+t("轮")}</Button>
        {item.sources.map(source=><Button key={source.id} level="ghost" onClick={()=>showRef(source.id)}>{source.file} · {source.location}</Button>)}
      </li>)}</ul>
    </details>)}
    <Field name={t("追问")}><textarea maxLength={2000} aria-label={t("继续讨论的问题")} value={question} onChange={event=>setQuestion(event.target.value)} placeholder={t("例如：如果只看这一篇论文，哪些结果最值得复现？")}/></Field>
    <details><summary>{t("调整本轮文献 ·")+' '}{fileIds.length}{' '+t("/ 6 篇")}</summary>
      <div className="lit-checklist">{available.map(file=><label key={file.id}>
        <input type="checkbox" checked={fileIds.includes(file.id)} disabled={busy||!fileIds.includes(file.id)&&fileIds.length>=6}
          onChange={event=>setSelected(old=>event.target.checked?[...old,file.id]:old.filter(id=>id!==file.id))}/>
        <span>{file.name}</span>
      </label>)}</div>
    </details>
    <details><summary>{t("上下文管理")}</summary>
      <div className="actions">
        <Button disabled={busy||compacting||!fileIds.length} onClick={compact}>{compacting?t("正在整理…"):t("立即整理上下文")}</Button>
        <Button onClick={()=>void togglePin(detail,projectId,detail.run.id,task,refresh)}>
          {detail.discussionContext?.pins.includes(detail.run.id)?t("取消保留本轮"):t("后续重点保留本轮")}
        </Button>
      </div>
      {compactStatus&&<p role="status">{compactStatus}</p>}
    </details>
    <div className="row research-followup-actions">
      <label className="check"><input type="checkbox" checked={panel} disabled={busy} onChange={event=>setPanel(event.target.checked)}/>{t("本轮使用多角色讨论")}</label>
      <div className="actions"><Button disabled={busy||compacting||!fileIds.length||fileIds.length>6} onClick={()=>submit(detail.researchQuestion||detail.run.title)}>{t("重新细读并回答")}</Button>
      <Button type="submit" level="primary" icon="arrow" disabled={busy||compacting||!question.trim()||!fileIds.length||fileIds.length>6}>{busy?t("正在创建…"):ready?t("发送追问"):t("配置模型后追问")}</Button></div>
    </div>
  </form>;
}
