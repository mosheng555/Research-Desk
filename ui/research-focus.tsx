import { Icon } from './icons';
import { t } from './i18n';
import { useEffect, useState } from 'react';
import {api} from './types';
import {Button, Field, Modal, Plain, type Task} from './common';

type BriefKey='overview'|'papers'|'evidence'|'open'|'plan';
type Brief = {revision:string;title:string;fields:Record<BriefKey,string>;selection?:{papers:string[];evidence:string[];ideas:string[]};sources:{ref:string;name:string;location:string;quote:string}[]};
type BriefOption={id:string;label:string;recent:boolean};
const groups=[['papers','论文',12],['evidence','原文摘录',12],['ideas','研究想法',6]] as const;
type Group=(typeof groups)[number][0];
const labels:Record<BriefKey,string>={overview:'汇报概述',papers:'文献阅读',evidence:'证据与发现',open:'问题与讨论',plan:'下周计划'};
type BriefOptions={start:string;draft:Brief|null}&Record<Group,BriefOption[]>;

export function GroupBrief({projectId,task,showRef,close}:{projectId:string;task:Task;showRef:(ref:string)=>void;close:()=>void}){
  const [options,setOptions]=useState<BriefOptions|null>(null);
  const [draft,setDraft]=useState<Brief|null>(null);
  const [picked,setPicked]=useState<Record<Group,string[]>>({papers:[],evidence:[],ideas:[]});
  const [all,setAll]=useState(false),[sources,setSources]=useState(false);
  const [busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[rebuild,setRebuild]=useState(false),[preview,setPreview]=useState(false);
  useEffect(()=>{
    let active=true;
    void task(async()=>{
      const result=await api<BriefOptions>('research.brief.options',{projectId});
      if(active){setOptions(result);setDraft(result.draft);
        if(result.draft?.selection)setPicked({papers:result.draft.selection.papers??[],evidence:result.draft.selection.evidence??[],ideas:result.draft.selection.ideas??[]});}
    });
    return ()=>{active=false;};
  },[projectId,task]);
  function build(){
    setBusy(true);
    void task(async()=>{setDraft(await api<Brief>('research.brief.build',{projectId,...picked}));setDirty(true);setRebuild(false);setPreview(false);})
      .finally(()=>setBusy(false));
  }
  function save(){
    setBusy(true);
    void task(async()=>{setDraft(await api<Brief>('research.brief.save',{projectId,draft}));setDirty(false);setPreview(false);},t("组会简报已保存"))
      .finally(()=>setBusy(false));
  }
  function regenerate(){
    if(!Object.values(picked).some(items=>items.length))return;
    if(dirty){setRebuild(true);return;}
    build();
  }
  return <Modal title={t("本周组会简报")} close={()=>{if(!busy)close();}}>
    {options&&<details open={!options.draft}><summary>{t("选择简报材料")}</summary>
      <label className="research-check"><input type="checkbox" checked={all} onChange={event=>setAll(event.target.checked)}/>{t("也查看")+' '}{options.start}{' '+t("之前的材料")}</label>
      {groups.map(([key,label,max])=>{
        const visible=options[key].filter(item=>all||item.recent);
        return <section key={key} className="brief-pick"><h3>{t(label)} <small>{picked[key].length} / {max}</small></h3>
          {visible.length?<div className="lit-checklist">{visible.map(item=><label key={item.id}>
            <input type="checkbox" checked={picked[key].includes(item.id)} disabled={busy||!picked[key].includes(item.id)&&picked[key].length>=max}
              onChange={event=>setPicked({...picked,[key]:event.target.checked?[...picked[key],item.id]:picked[key].filter(id=>id!==item.id)})}/><span>{item.label}</span>
          </label>)}</div>:<p className="muted">{t("暂无可选材料")}</p>}
        </section>;
      })}
      {!draft&&<div className="actions"><Button icon="report" disabled={busy||!Object.values(picked).some(items=>items.length)}
        onClick={build}>{t("生成简报草稿")}</Button></div>}
      {draft&&<p className="muted">{t("勾选或取消上面的材料后，用下方「重新生成」按新勾选重建。")}</p>}
    </details>}
    {draft&&<>
      <div className="actions"><Button icon="eye" onClick={()=>setPreview(!preview)}>{preview?t("返回编辑"):t("预览排版")}</Button></div>
      {preview?
        <Plain value={'# '+draft.title+'\n\n'+(Object.keys(labels) as BriefKey[]).map(key=>'## '+t(labels[key])+'\n\n'+draft.fields[key]).join('\n\n')+
          (draft.sources.length?'\n\n## 原文依据\n\n'+draft.sources.map(source=>'- '+source.name+' · '+source.location+'\n  > '+source.quote).join('\n\n'):'')}/>
        :<>
      <Field name={t("简报标题")}><input disabled={busy} value={draft.title} maxLength={160} onChange={event=>{setDraft({...draft,title:event.target.value});setDirty(true);}}/></Field>
      {(Object.keys(labels) as BriefKey[]).map(key=><Field key={key} name={t(labels[key])}>
        <textarea rows={3} disabled={busy} value={draft.fields[key]} maxLength={8000}
          onChange={event=>{setDraft({...draft,fields:{...draft.fields,[key]:event.target.value}});setDirty(true);}}/>
      </Field>)}
      {!!draft.sources.length&&<details className="graph-evidence"><summary>展开原文依据（{draft.sources.length} 条）</summary>
        {draft.sources.map(source=><div key={source.ref}><strong>{source.name} · {source.location}</strong>
          <blockquote>{source.quote}</blockquote><Button onClick={()=>showRef(source.ref)}>{t("定位原文")}</Button></div>)}
      </details>}
      <label className="research-check"><input type="checkbox" checked={sources} onChange={event=>setSources(event.target.checked)}/>{t("导出时附上原文依据")}</label>
      <div className="actions"><Button level="primary" disabled={busy||!dirty||!draft.title.trim()} onClick={save}>{t("保存简报")}</Button>
        <Button icon="sync" disabled={busy||!Object.values(picked).some(items=>items.length)} onClick={regenerate}>{t("重新生成")}</Button>
        {rebuild&&<Button disabled={busy} onClick={build}>{t("替换当前编辑内容")}</Button>}
        <Button icon="download" disabled={busy||dirty} onClick={()=>void task(()=>api('research.brief.export',{projectId,includeSources:sources}))}>{t("导出 Markdown")}</Button></div>
        </>}
    </>}
  </Modal>;
}

type Activity={ideaId?:string;ideaTitle?:string;failures:number};
export function TodayActivity({projectId,task,resume,tasks,openIdea}:{projectId:string;task:Task;
  resume:{label:string;open:()=>void}|null;tasks:()=>void;openIdea:(id:string)=>void;
}){
  const [data,setData]=useState<Activity|null>(null);
  useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let revision=0;
    const refresh=()=>void task(async()=>{
      const ticket=++revision;
      const result=await api<Activity>('research.activity',{projectId});
      if(active&&revision===ticket)setData(result);
    });
    refresh();
    const schedule=()=>{clearTimeout(timer);timer=setTimeout(refresh,200);};
    const unsubscribe=window.council.subscribe(event=>{
      if(event.ideaProjectId===projectId||
        event.summaryProjectId===projectId||event.translationProjectId===projectId&&event.translation?.job||event.studioProjectId===projectId)schedule();
    });
    window.addEventListener('focus',schedule);
    return ()=>{active=false;clearTimeout(timer);window.removeEventListener('focus',schedule);unsubscribe();};
  },[projectId,task]);
  if(!resume&&!data?.ideaId&&!data?.failures)return null;
  return <section className="today-activity" aria-label={t("今日动态")}>
    {resume&&<div><Icon name="book"/><span title={resume.label}><strong>{t("上次阅读")}</strong><small>{resume.label}</small></span><Button onClick={resume.open}>{t("继续阅读")}<Icon name="arrow"/></Button></div>}
    {data?.ideaId&&<div><Icon name="bulb"/><span title={data.ideaTitle}><strong>{t("研究想法收到新证据")}</strong><small>{data.ideaTitle}</small></span><Button onClick={()=>openIdea(data.ideaId!)}>{t("核对这条想法")}</Button></div>}
    {Boolean(data?.failures)&&<div><Icon name="alert"/><span><strong>{data!.failures}{' '+t("项科研任务待重试")}</strong></span><Button onClick={tasks}>{t("打开科研任务")}</Button></div>}
  </section>;
}