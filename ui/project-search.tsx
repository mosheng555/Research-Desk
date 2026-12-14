import { sourceLocation, t } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Field, Modal } from './common';
import { api, date } from './types';

const labels={card:'论文阅读卡',paper:'文献与正文',evidence:'原文摘录与证据',discussion:'文献讨论',idea:'研究想法'};
type Kind=keyof typeof labels;
export type SearchHit={kind:Kind;id:string;title:string;location:string;excerpt:string;chunkId?:string;fileId?:string;matchedTerm?:string;alias?:string;semantic?:boolean};
type Group={total:number;rows:SearchHit[];offset:number;token:number;semanticStatus?:'ready'|'unavailable'};
type Results=Record<Kind,Group>;

function Highlight({value,query}:{value:string;query:string}){
  const term=query.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
  const index=value.toLowerCase().indexOf(term);
  if(!term||index<0)return <>{value}</>;
  return <>{value.slice(0,index)}<mark>{value.slice(index,index+term.length)}</mark>{value.slice(index+term.length)}</>;
}

export function ProjectSearch({projectId,visible,close,open}:{projectId:string;visible:boolean;close:()=>void;open:(hit:SearchHit)=>void}){
  const [query,setQuery]=useState('');
  const [hybrid,setHybrid]=useState(false);
  const [matched,setMatched]=useState('');
  const [results,setResults]=useState<Results|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const ticket=useRef(0);
  const list=useRef<HTMLDivElement>(null);
  const scroll=useRef(0);
  useLayoutEffect(()=>{if(visible&&list.current)list.current.scrollTop=scroll.current;},[visible]);
  useEffect(()=>{
    if(visible)void api('research.projectSearch.prepare',{projectId}).catch(()=>{});
  },[visible,projectId]);
  async function search(kind?:Kind,offset=0){
    if(busy||(!kind&&!query.trim()))return;
    const current=++ticket.current;
    setBusy(true);setError('');
    try{
      if(kind&&results){
        const next=await api<Group>('research.projectSearch.page',{projectId,kind,offset,token:results[kind].token});
        if(ticket.current===current){
          setResults({...results,[kind]:next});
          list.current?.querySelector('[data-kind="'+kind+'"]')?.scrollIntoView({block:'start'});
        }
      }else{
        const value=query.trim();
        const next=await api<Results>('research.projectSearch',{projectId,query:value,hybrid});
        if(ticket.current===current){
          setResults(next);setMatched(value);scroll.current=0;
          if(list.current)list.current.scrollTop=0;
        }
      }
    }catch(problem){
      if(ticket.current===current)setError(String(problem instanceof Error?problem.message:problem).replace(/^Error invoking remote method '[^']+': Error: /,''));
    }finally{if(ticket.current===current)setBusy(false);}
  }
  if(!visible)return null;
  return <Modal title={t("搜索当前课题")} close={close}>
    <form className="search-project-form" onSubmit={event=>{event.preventDefault();search();}}>
      <Field name={t("关键词")}><input autoFocus maxLength={160} value={query} onChange={event=>setQuery(event.target.value)}
        placeholder={t("论文名、阅读卡、原文、讨论或想法")}/></Field>
      <Button type="submit" icon="search" level="primary" disabled={!query.trim()||busy}>{busy?t("搜索中…"):t("搜索")}</Button>
      <label className="research-check search-project-mode"><input type="checkbox" checked={hybrid} disabled={busy}
        onChange={event=>setHybrid(event.target.checked)}/>{t("同时查语义相近的原文")}</label>
    </form>
    {error&&<p role="alert">{t(error)}</p>}
    {results&&<div ref={list} onScroll={event=>{scroll.current=event.currentTarget.scrollTop;}} className="project-search-results" aria-live="polite">
      <p className="muted">{t('「{query}」的搜索结果',{query:matched})}</p>
      {results.paper.semanticStatus==='unavailable'&&<p className="muted">{t("当前向量索引或检索模型不可用，已完成关键词搜索。")}</p>}
      {!Object.values(results).some(group=>group.total)&&<p>{t("当前课题里没有匹配内容。")}</p>}
      {(Object.keys(labels) as Kind[]).filter(kind=>results[kind].total>0).map(kind=><section key={kind} data-kind={kind}>
        <h3>{t(labels[kind])} · {results[kind].total}</h3>
        {results[kind].total>results[kind].rows.length&&<div className="actions">
          <Button disabled={busy||results[kind].offset===0} onClick={()=>void search(kind,Math.max(0,results[kind].offset-25))}>{t("上一页")}</Button>
          <span>{results[kind].offset+1}–{results[kind].offset+results[kind].rows.length}</span>
          <Button disabled={busy||results[kind].offset+results[kind].rows.length>=results[kind].total}
            onClick={()=>void search(kind,results[kind].offset+results[kind].rows.length)}>{t("下一页")}</Button>
        </div>}
        {results[kind].rows.map(hit=><button className="file-button project-search-hit" key={hit.id} onClick={()=>open(hit)}>
          <span><strong>{hit.title}</strong><small><Highlight value={hit.excerpt} query={hit.matchedTerm??matched}/></small><small>{hit.location&&(kind==='discussion'||kind==='idea'?date(hit.location):sourceLocation(hit.location))}</small>
            {hit.alias&&<small>{t("通过课题术语匹配 ·")+' '}{hit.alias}</small>}{hit.semantic&&<small>{t("语义匹配")}</small>}</span>
        </button>)}
      </section>)}
    </div>}
  </Modal>;
}
