import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Button, Pill, type Task } from './common';
import { ComparisonCombination, type CombinationMethod } from './comparison-combination';
import { Icon } from './icons';
import { api, type Material } from './types';

type Source = {ref:string;quote:string;location:string};
type Detail = Source & {label:string;detail:string};
type Experiment = Detail & {control:string;metric:string;result:string};
type Method = Detail & {experiments:Experiment[]};
type Use = Detail & {methods:Method[]};
type Branch = {uses:Use[];fallback:(Source&{relation:string})[]};
type BranchState = {status:'loading'}|{status:'error';message:string}|{status:'ready';value:Branch};
type GraphTopic = {id:string;label:string;fileIds:string[]};
type Picked = CombinationMethod & {topic:string};
type Node = {
  id:string;fileId:string;label:string;kind:'论文'|'用途'|'方法'|'实验';detail?:Detail;
  experiment?:Experiment;children:Node[];branch?:BranchState;
};
const paperTitle=(name:string)=>name.replace(/\.pdf$/iu,'');
const sameMethod=(left:CombinationMethod,right:CombinationMethod)=>
  left.fileId===right.fileId&&left.ref===right.ref&&left.label===right.label&&left.quote===right.quote;

export function GraphBranches({topic,files,projectId,ready,settings,showRef,task,openIdea}:{
  topic?:GraphTopic;files:Material[];projectId:string;ready:boolean;settings:()=>void;showRef:(ref:string,direct?:boolean)=>void;
  task:Task;openIdea:(id:string)=>void;
}){
  const [branches,setBranches]=useState<Record<string,BranchState>>({});
  const [picked,setPicked]=useState<Picked[]>([]);
  const view=useRef<HTMLElement>(null);
  useEffect(()=>{if(topic)view.current?.scrollIntoView({block:'nearest'});},[topic?.id]);
  const papers=picked.flatMap(method=>files.filter(file=>file.id===method.fileId));
  function fetchBranch(fileId:string,topicId:string){
    const key=JSON.stringify([topicId,fileId]);
    if(branches[key]?.status==='loading')return;
    if(!ready){settings();return;}
    setBranches(old=>({...old,[key]:{status:'loading'}}));
    void api<Branch>('research.graph.branch',{projectId,fileId,topicId})
      .then(value=>setBranches(old=>({...old,[key]:{status:'ready',value}})))
      .catch(error=>setBranches(old=>({...old,[key]:{status:'error',
        message:(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+': Error: /,''),
      }})));
  }
  function choose(method:Picked){
    setPicked(old=>old.some(item=>sameMethod(item,method))?old.filter(item=>!sameMethod(item,method)):
      old.some(item=>item.fileId===method.fileId)?old.map(item=>item.fileId===method.fileId?method:item):[...old,method].slice(0,2));
  }
  return <>
    {topic&&<section ref={view} className="graph-branch" aria-label={t("主题分支")}>
      <TopicBranch key={topic.id} topic={topic} files={files} branches={branches} ready={ready} fetchBranch={fetchBranch}
        picked={picked} choose={choose} showRef={showRef}/>
    </section>}
    {picked.length>0&&<section className="graph-picked" aria-label={t("已选方法")}>
      <h3>{t("已选方法 ·")+' '}{picked.length} / 2</h3>
      <div className="actions">{picked.map(method=><Button key={method.fileId} icon="x" onClick={()=>choose(method)}
        aria-label={t("移除")+' '+method.label}>{method.label} <small>· {paperTitle(files.find(file=>file.id===method.fileId)?.name??'')}</small></Button>)}</div>
      {picked.length===1&&<p className="muted">{t("再从另一篇论文选择一项具体做法。可以切换主题继续选。")}</p>}
      {papers.length===2&&<ComparisonCombination key={JSON.stringify(picked)} projectId={projectId} papers={papers} files={files}
        methods={picked} initialFocus={[...new Set(picked.map(method=>method.topic))].join(' / ').slice(0,360)}
        ready={ready} task={task} settings={settings} showRef={showRef}
        save={(record,idea)=>void task(async()=>{
          const {title,basis,hypothesis,experiment,criterion}=idea;
          const saved=await api<{id:string}>('research.idea.save',{projectId,title,basis,hypothesis,experiment,criterion,
            status:'待探索',source:{type:'graph',id:record.id,suggestion:0}});
          openIdea(saved.id);
        },t("已保存到研究想法"))}/>}
    </section>}
  </>;
}

function TopicBranch({topic,files,branches,fetchBranch,ready,picked,choose,showRef}:{
  topic:GraphTopic;files:Material[];branches:Record<string,BranchState>;fetchBranch:(fileId:string,topicId:string)=>void;
  ready:boolean;picked:Picked[];choose:(method:Picked)=>void;showRef:(ref:string,direct?:boolean)=>void;
}){
  const [expanded,setExpanded]=useState<string[]>([]);
  const [selected,setSelected]=useState<string[]>([]);
  const roots:Node[]=files.filter(file=>topic.fileIds.includes(file.id)).map(file=>{
    const branch=branches[JSON.stringify([topic.id,file.id])];
    return {id:file.id,fileId:file.id,label:paperTitle(file.name),kind:'论文',branch,
      children:branch?.status==='ready'?branch.value.uses.map((use,useIndex)=>({
        id:'use-'+useIndex,fileId:file.id,label:use.label,kind:'用途',detail:use,
        children:use.methods.map((method,methodIndex)=>({
          id:'method-'+methodIndex,fileId:file.id,label:method.label,kind:'方法',detail:method,
          children:method.experiments.map((experiment,experimentIndex)=>({
            id:'experiment-'+experimentIndex,fileId:file.id,label:experiment.label,kind:'实验',detail:experiment,experiment,children:[],
          })),
        })),
      })):[],
    };
  });
  const path:Node[]=[];
  for(const id of selected){
    const node=(path.at(-1)?.children??roots).find(item=>item.id===id);
    if(!node)break;
    path.push(node);
  }
  const current=path.at(-1);
  const method=current?.kind==='方法'&&current.detail?{...current.detail,fileId:current.fileId,topic:topic.label}:null;
  const isPicked=Boolean(method&&picked.some(item=>sameMethod(item,method)));
  function toggle(node:Node,next:string[],open:boolean){
    setSelected(next);
    setExpanded(open?next.slice(0,-1):next);
    if(!open&&node.kind==='论文'&&!node.branch)fetchBranch(node.fileId,topic.id);
  }
  function render(nodes:Node[],parent:string[]=[]){
    return <ul>{nodes.map(node=>{
      const next=[...parent,node.id];
      const open=next.every((id,index)=>expanded[index]===id);
      const active=selected.length===next.length&&next.every((id,index)=>selected[index]===id);
      const expandable=node.kind==='论文'||node.children.length>0;
      return <li key={node.id}><div className="graph-branch-node" data-kind={node.kind}>
        <button type="button" className="graph-branch-label" aria-pressed={active} onClick={()=>setSelected(next)}>
          <small>{node.kind}</small><span>{node.label}</span>
        </button>
        {expandable&&<button type="button" className="graph-branch-arrow" aria-expanded={open}
          aria-label={(open?t("收起")+' ':t("展开")+' ')+node.label} onClick={()=>toggle(node,next,open)}><Icon name={open?'down':'chevron'}/></button>}
      </div>
      {open&&node.children.length>0&&render(node.children,next)}
      {open&&node.kind==='论文'&&!node.children.length&&<p className="graph-branch-status muted" role="status">
        {node.branch?.status==='loading'?t("正在从论文中查找具体用途、做法和实验…"):
          node.branch?.status==='ready'?t("已查看相关原文，详见右侧。"):
          node.branch?.status==='error'?t("分支暂未加载，详见右侧。"):t("配置模型后可提取分支。")}</p>}
      </li>;
    })}</ul>;
  }
  return <>
    <nav className="graph-crumbs" aria-label={t("主题分支路径")}>
      <button type="button" onClick={()=>{setExpanded([]);setSelected([]);}}>{topic.label}</button>
      {path.map((node,index)=><span key={index}><Icon name="chevron"/>
        {index===path.length-1?<strong aria-current="location">{node.label}</strong>:
          <button type="button" onClick={()=>{setSelected(selected.slice(0,index+1));setExpanded(selected.slice(0,index+1));}}>{node.label}</button>}
      </span>)}
    </nav>
    <div className="graph-layout">
      <div className="graph-branch-tree">{render(roots)}</div>
      <aside className="graph-inspector graph-branch-inspector" aria-label={t("分支详情")}>
        {!current&&<p className="muted">展开论文查看它如何用到「{topic.label}」。点节点名称可查看原文依据。</p>}
        {current&&<><small className="muted">{current.kind}</small><h3>{current.label}</h3></>}
        {current?.kind==='论文'&&<>
          {!current.branch&&<Button icon="branch" onClick={()=>toggle(current,selected,false)}>{ready?t("查看具体用途"):t("配置模型后查看")}</Button>}
          {current.branch?.status==='loading'&&<p role="status">{t("正在核对原文…")}</p>}
          {current.branch?.status==='error'&&<><p className="notice" role="alert">{current.branch.message}</p>
            <Button onClick={()=>fetchBranch(current.fileId,topic.id)}>{t("重试")}</Button></>}
          {current.branch?.status==='ready'&&!current.children.length&&<>
            <Pill>{current.branch.value.fallback.some(item=>item.relation==='开篇原文提及')?t("仅找到主题提及"):t("暂无具体做法")}</Pill>
            {current.branch.value.fallback.map(item=><SourceDetails key={item.ref+item.relation} source={item} showRef={showRef}/>)}
          </>}
          {current.children.length>0&&<p className="muted">{t("展开用途可继续查看具体做法。")}</p>}
        </>}
        {current?.detail&&<>
          <p>{current.detail.detail}</p>
          {current.experiment&&<dl className="idea-details">
            <div><dt>{t("对照条件")}</dt><dd>{current.experiment.control||t("所查原文未明确")}</dd></div>
            <div><dt>{t("评价指标")}</dt><dd>{current.experiment.metric||t("所查原文未明确")}</dd></div>
            <div><dt>{t("实验结果")}</dt><dd>{current.experiment.result||t("所查原文未明确")}</dd></div>
          </dl>}
          <SourceDetails source={current.detail} showRef={showRef}/>
          {method&&<>
            {!current.children.length&&<p className="muted">{t("所查片段中暂无可定位的验证实验。")}</p>}
            <Button icon={isPicked?'check':'plus'} aria-pressed={isPicked}
              disabled={picked.length===2&&!picked.some(item=>item.fileId===method.fileId)}
              onClick={()=>choose(method)}>{isPicked?t("已选用于结合分析"):t("选用这个方法")}</Button>
          </>}
        </>}
      </aside>
    </div>
  </>;
}

function SourceDetails({source,showRef}:{source:Source;showRef:(ref:string,direct?:boolean)=>void}){
  return <details className="graph-evidence"><summary>{t("原文依据")}{source.location?' · '+source.location:''}</summary>
    <blockquote>{source.quote}</blockquote><Button icon="eye" level="ghost" onClick={()=>showRef(source.ref,true)}>{t("定位原文")}</Button>
  </details>;
}
