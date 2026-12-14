import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Button, Field, PageTitle, Pill, type Task } from './common';
import { api, statuses, type ComparisonJob, type Knowledge, type Material, type PaperComparison, type ProjectDetail, type SummaryStatus, type TranslationJob } from './types';

const filters=['全部任务','进行中','需要处理','已结束'];
function category(status:string){
  if(['failed','paused','waiting'].includes(status))return 2;
  if(['ready','completed','cancelled'].includes(status))return 3;
  return 1;
}
function TaskError({message}:{message?:string}){
  return message?<p className="task-error">{message}</p>:null;
}
type TaskList = {comparisons:ComparisonJob[];translations:TranslationJob[];summaries:(SummaryStatus&{error?:string})[]};
export function ResearchTasks({project,task,ready,settings,openComparison,openDiscussion,refresh,openPaper}:{
  refresh:()=>Promise<void>;openPaper:(id:string)=>void;project:ProjectDetail;task:Task;ready:boolean;settings:()=>void;openComparison:(id:string)=>void;openDiscussion:(id:string)=>void;
}){
  const projectId=project.project.id;
  const [list,setList]=useState<TaskList|null>(null);
  const [resuming,setResuming]=useState('');
  const [filter,setFilter]=useState(0);
  const [pending,setPending]=useState(false);
  const revision=useRef(0);
  const [budget,setBudget]=useState(10600);
  const files=new Map(project.files.filter(file=>!file.deleted).map(file=>[file.id,file.name]));
  async function load(){
    const ticket=++revision.current;
    const result=await api<TaskList>('research.tasks',{projectId});
    if(ticket===revision.current)setList(result);
  }
  useEffect(()=>{
    void task(load);
    let timer:ReturnType<typeof setTimeout>;
    let runsChanged=false;
    const stop=window.council.subscribe(event=>{
      if(event.runId&&event.event)runsChanged=true;
      if(!runsChanged&&event.translationProjectId!==projectId&&event.studioProjectId!==projectId&&event.summaryProjectId!==projectId)return;
      clearTimeout(timer);
      timer=setTimeout(()=>{
        if(runsChanged){runsChanged=false;void refresh();}
        void task(load);
      },180);
    });
    return ()=>{stop();clearTimeout(timer);revision.current++;};
  },[projectId,task,refresh]);
  const act=(method:string,data:object,requiresModel=true)=>{
    if(requiresModel&&!ready){settings();return;}
    if(pending)return;
    setPending(true);
    void task(async()=>{
      await api(method,{projectId,...data});
      if(method==='run.resume')await refresh();
      await load();
    }).finally(()=>setPending(false));
  };
  const runs=project.runs.filter(run=>run.research);
  const translations=list?.translations.filter(job=>files.has(job.id))??[];
  const summaries=list?.summaries.filter(job=>files.has(job.id))??[];
  const all=[...list?.comparisons??[],...translations,...summaries,...runs];
  const counts=filters.map((_,index)=>index?all.filter(job=>category(job.status)===index).length:all.length);
  const visible=(job:{status:string})=>!filter||category(job.status)===filter;
  const comparisons=list?.comparisons.filter(visible)??[];
  const pages=translations.filter(visible);
  const cards=summaries.filter(visible);
  const discussions=runs.filter(visible);
  return <div className="lit research-workspace">
    <PageTitle title={t("科研任务")} subtitle={t("查看进度、用量和中断后的继续位置")}/>
    <div className="reading-filters task-filters" role="group" aria-label={t('任务状态')}>
      {filters.map((label,index)=><button key={label} aria-pressed={filter===index} onClick={()=>setFilter(index)}>{t(label)}<small>{counts[index]}</small></button>)}
    </div>
    {!list?<p role="status">{t("正在读取…")}</p>:!counts[filter]&&<section className="card"><h2>{t(filter?"没有符合条件的任务":"当前课题没有待处理的任务。")}</h2>{filter?<Button level="ghost" onClick={()=>setFilter(0)}>{t("全部任务")}</Button>:<p className="muted">{t("导入 PDF 后，阅读卡、翻译和讨论的进度会显示在这里。")}</p>}</section>}
    {comparisons.length>0&&<section className="card"><h2>{t("文献对比")}</h2>
      {comparisons.map(job=><article className="research-list-row" key={job.id}>
        <h3>{job.focus||job.fileIds.map(key=>files.get(key)??t('已移除文献')).join(' · ')}</h3>
        <p><Pill>{t(statuses[job.status]??job.status)}</Pill> {job.phase==='initial'?t("首轮精读"):job.phase==='supplement'?t("定向补查"):t("结果已保存")}{' '+t("· 输出预留")+' '}{job.reserved.toLocaleString()} / {job.budget.toLocaleString()}{' '+t("Token · 模型报告总用量")+' '}{job.tokens.toLocaleString()}{job.unreported>0?' · '+job.unreported+' '+t("次未返回用量"):''}</p>
        <TaskError message={job.error}/>
        {job.status==='running'&&<Button icon="pause" disabled={pending} onClick={()=>act('research.compare.pause',{id:job.id},false)}>{t("暂停对比")}</Button>}
        {job.status==='completed'&&<Button icon="eye" onClick={()=>openComparison(job.id)}>{t("查看对比记录")}</Button>}
        {['paused','failed'].includes(job.status)&&<Button icon="play" disabled={pending} onClick={()=>{setResuming(job.id);setBudget(Math.min(40000,Math.max(job.budget,job.reserved+(job.phase==='initial'?8300:5300))));}}>{t("继续任务")}</Button>}
        {resuming===job.id&&<form className="actions" onSubmit={event=>{event.preventDefault();act('research.compare.resume',{id:job.id,budget});setResuming('');}}>
          <Field name={t("本任务累计输出预算")}><input type="number" min={Math.max(6000,job.reserved)} max={40000} value={budget} onChange={event=>setBudget(Number(event.target.value))} required/></Field>
          <Button type="submit" level="primary">{t("继续")}</Button><Button onClick={()=>setResuming('')}>{t("取消")}</Button>
        </form>}
      </article>)}
    </section>}
    {pages.length>0&&<section className="card"><h2>{t("PDF 整篇翻译")}</h2>
      {pages.map(job=><article className="research-list-row" key={job.id}>
        <h3>{files.get(job.id)}</h3><p><Pill>{t(statuses[job.status]??job.status)}</Pill>{' '+t("已译")+' '}{job.translated} / {job.pages}{' '+t("页")}{job.skipped.length>0?' '+t("· 跳过")+' '+job.skipped.length+' '+t("页"):''}</p>
        <progress aria-label={t('已译')} value={job.translated} max={job.pages||1}/>
        <TaskError message={job.error}/>
        {job.status==='running'&&<Button icon="pause" disabled={pending} onClick={()=>act('research.pdf.batch.pause',{fileId:job.id},false)}>{t("暂停翻译")}</Button>}
        {['paused','failed'].includes(job.status)&&<Button icon="play" disabled={pending} onClick={()=>act('research.pdf.batch',{fileId:job.id})}>{t("继续翻译")}</Button>}
      </article>)}
    </section>}
    {cards.length>0&&<section className="card"><h2>{t('论文阅读卡')}</h2>
      {cards.map(summary=><article className="research-list-row" key={summary.id}>
        <h3>{files.get(summary.id)}</h3>
        <div className="actions">
          <Pill tone={summary.status==='failed'?'negative':summary.status==='ready'?'positive':'neutral'}>{t(({queued:'等待总结',running:'正在总结',ready:'阅读卡就绪',failed:'总结待重试'})[summary.status])}</Pill>
          {summary.status==='failed'&&<Button icon="sync" disabled={pending} onClick={()=>act('research.summary.request',{fileId:summary.id})}>{t("重试总结")}</Button>}
          {summary.status==='queued'&&!ready&&<Button icon="gear" onClick={settings}>{t("配置模型")}</Button>}
          {summary.status==='ready'&&<Button icon="book" onClick={()=>openPaper(summary.id)}>{t('打开阅读卡')}</Button>}
        </div>
        <TaskError message={summary.error}/>
      </article>)}
    </section>}
    {discussions.length>0&&<section className="card"><h2>{t('文献讨论')}</h2>
      {discussions.map(run=><article className="research-list-row" key={run.id}>
        <h3>{run.title}</h3>
        <div className="actions"><Pill>{t(statuses[run.status]??run.status)}</Pill>
          <Button onClick={()=>openDiscussion(run.id)}>{t("打开讨论")}</Button>
          {['paused','failed'].includes(run.status)&&<Button icon="play" disabled={pending} onClick={()=>act('run.resume',{id:run.id})}>{t('继续任务')}</Button>}
        </div>
        <TaskError message={run.error}/>
      </article>)}
    </section>}
  </div>;
}

type GraphEvidence = {id:string;fileId:string;quote:string};
export function ClaimGraph({projectId,files,comparisons,task,showRef}:{projectId:string;files:Material[];comparisons:PaperComparison[];task:Task;showRef:(id:string)=>void}){
  const [data,setData]=useState<Knowledge|null>(null);
  const [evidence,setEvidence]=useState<GraphEvidence[]>([]);
  const [title,setTitle]=useState('');
  const [claimId,setClaimId]=useState('');
  const [ref,setRef]=useState('');
  const [condition,setCondition]=useState('');
  const [relation,setRelation]=useState('支持');
  const load=async()=>setData(await api<Knowledge>('research.knowledge',{projectId}));
  useEffect(()=>{void task(async()=>{
    const [,library]=await Promise.all([load(),api<{evidence:GraphEvidence[]}>('research.library',{projectId})]);
    setEvidence(library.evidence);
  });},[projectId,task]);
  const names=new Map(files.filter(file=>!file.deleted).map(file=>[file.id,file.name]));
  const options=new Map(evidence.filter(item=>names.has(item.fileId)).map(item=>[item.id,names.get(item.fileId)+' · '+item.quote.slice(0,66)]));
  for(const comparison of comparisons){
    for(const source of comparison.sources){
      const name=names.get(source.fileId);
      if(name&&!options.has(source.chunkId))options.set(source.chunkId,name+' · '+source.location);
    }
  }
  for(const signal of data?.signals??[])if(!options.has(signal.ref))options.set(signal.ref,signal.name+' · '+signal.text.slice(0,66));
  function save(fields:object,clear:()=>void){
    void task(async()=>{await api('research.claim.save',{projectId,...fields});clear();await load();},t("研究主张已保存"));
  }
  return <section className="research-workspace">
    <form className="research-inline-form" onSubmit={event=>{event.preventDefault();save({title},()=>setTitle(''));}}>
      <Field name={t("要核实的研究主张")}><input value={title} maxLength={200} onChange={event=>setTitle(event.target.value)} placeholder={t("例如 换到新课程后仍可保持同等表现")} required/></Field>
      <Button type="submit" icon="plus" disabled={!title.trim()}>{t("添加主张")}</Button>
    </form>
    {data?.claims.map(claim=><article className="research-list-row" key={claim.id}>
      <div className="lit-tools"><h3>{claim.title}</h3><Button onClick={()=>{setClaimId(claim.id);setRef('');setCondition('');}}>{t("关联原文")}</Button></div>
      <div className="claim-relations">{['支持','反例','限定条件','待验证'].map(label=><section key={label}>
        <h4>{t(label)}</h4>
        {claim.links.filter(link=>link.relation===label).map(link=><div key={link.id} className="claim-evidence">
          <p>{link.condition}</p>
          {names.has(link.fileId)?<button className="lit-link" onClick={()=>showRef(link.ref)}>{names.get(link.fileId)}</button>:<small>{t("原件已移除")}</small>}
          <Button level="ghost" onClick={()=>void task(async()=>{await api('research.claim.unlink',{projectId,claimId:claim.id,linkId:link.id});await load();})}>{t("移除关联")}</Button>
        </div>)}
      </section>)}</div>
      {claimId===claim.id&&<form className="research-inline-form" onSubmit={event=>{event.preventDefault();save({claimId,ref,relation,condition},()=>setClaimId(''));}}>
        <Field name={t("原文片段")}><select value={ref} onChange={event=>setRef(event.target.value)} required><option value="">{t("选择摘录、对比原文或新线索")}</option>{[...options].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>
        <Field name={t("证据关系")}><select value={relation} onChange={event=>setRelation(event.target.value)}>{['支持','反例','限定条件','待验证'].map(label=><option key={label} value={label}>{t(label)}</option>)}</select></Field>
        <Field name={t("适用条件或待查问题")}><input value={condition} onChange={event=>setCondition(event.target.value)} maxLength={600} required/></Field>
        <div className="actions"><Button type="submit" level="primary" disabled={!ref||!condition.trim()}>{t("保存证据关系")}</Button><Button onClick={()=>setClaimId('')}>{t("取消")}</Button></div>
      </form>}
    </article>)}
  </section>;
}
