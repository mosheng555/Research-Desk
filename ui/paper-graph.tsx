import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Button, Empty, PageTitle, SummaryInline, type Task } from './common';
import { Icon } from './icons';
import { api, type Material } from './types';
import { GraphExplorer } from './graph-explorer';
import { GraphDisagreements } from './graph-disagreements';
import { GraphBranches } from './graph-branches';
import { MethodFlow } from './knowledge-views';

type Link = {fileId:string;ref:string;relation:string;quote:string;location:string};
type Topic = {id:string;label:string;fileIds:string[];links:Link[]};
type Graph = {topics:Topic[];overviews:Record<string,string>};
type Focus = {kind:'paper'|'topic';id:string};
type HomeView = 'clues'|'method'|'relations';
const initial:Graph={topics:[],overviews:{}};
const shortTitle=(name:string)=>name.replace(/\.pdf$/i,'');

export function PaperGraph({active,projectId,files,revision,task,openPaper,showRef,comparePapers,modelReady,settings,openIdea,openGraphIdeas}:{
  active:boolean;projectId:string;files:Material[];revision:string;task:Task;openPaper:(id:string)=>void;showRef:(id:string,direct?:boolean)=>void;
  comparePapers:(ids:string[])=>void;modelReady:boolean;settings:()=>void;openIdea:(id:string)=>void;
  openGraphIdeas:()=>void;
}){
  const [graph,setGraph]=useState<Graph>(initial);
  const [ready,setReady]=useState(false);
  const [broken,setBroken]=useState(false);
  const [scope,setScope]=useState('');
  const [sharedOnly,setSharedOnly]=useState(false);
  const [focus,setFocus]=useState<Focus|null>(null);
  const [branchTopicId,setBranchTopicId]=useState('');
  const [topicPage,setTopicPage]=useState(0);
  const [disagreement,setDisagreement]=useState<Topic|null>(null);
  const [view,setView]=useState<HomeView|null>(null);
  const [relation,setRelation]=useState('');
  const [local,setLocal]=useState<Focus|null>(null);
  const loadedRevision=useRef('');
  const activeFiles=files.filter(file=>!file.deleted);
  const currentView=view??(activeFiles.length===1?'method':'relations');
  const relationsOpen=currentView==='relations'&&activeFiles.length>0;
  useEffect(()=>{
    if(!active||!relationsOpen||loadedRevision.current===revision)return;
    let current=true;
    void task(async()=>{
      try{
        const value=await api<Graph>('research.graph',{projectId});
        if(current){loadedRevision.current=revision;setGraph(value);setBroken(false);}
      }catch(error){if(current)setBroken(true);throw error;}
      finally{if(current)setReady(true);}
    });
    return ()=>{current=false;};
  },[active,relationsOpen,projectId,revision,task]);
  const relations=[...new Set(graph.topics.flatMap(topic=>topic.links.map(link=>link.relation)))];
  const filtered=relation?graph.topics.map(topic=>{
    const links=topic.links.filter(link=>link.relation===relation);
    return {...topic,links,fileIds:[...new Set(links.map(link=>link.fileId))]};
  }).filter(topic=>topic.links.length):graph.topics;
  const ordered=filtered.filter(topic=>(!scope||topic.fileIds.includes(scope))&&(!local||
    (local.kind==='paper'?topic.fileIds.includes(local.id):topic.id===local.id)));
  const shared=ordered.filter(topic=>topic.fileIds.length>1);
  const pool=sharedOnly?shared:ordered;
  const relatedIds=[...new Set(pool.flatMap(topic=>topic.fileIds))];
  const limited=Boolean(scope||local||relation||sharedOnly);
  const ids=limited?relatedIds:[...relatedIds,...activeFiles.map(file=>file.id)];
  if(scope&&ids.includes(scope))ids.unshift(scope);
  if(local?.kind==='paper'&&ids.includes(local.id))ids.unshift(local.id);
  const byId=new Map(activeFiles.map(file=>[file.id,file]));
  const shown=[...new Set(ids)].slice(0,6).map(id=>byId.get(id)).filter((file):file is Material=>!!file);
  const shownIds=new Set(shown.map(file=>file.id));
  const visible=pool.filter(topic=>topic.fileIds.some(id=>shownIds.has(id)));
  const start=Math.min(topicPage,Math.max(0,Math.ceil(visible.length/7)-1))*7;
  // Place topics near the mean row of the papers they connect to.
  const rows=new Map(shown.map((file,index)=>[file.id,index]));
  function center(item:Topic){
    const indices=item.fileIds.flatMap(id=>rows.has(id)?[rows.get(id)!]:[]);
    return indices.reduce((sum,row)=>sum+row,0)/indices.length;
  }
  const topics=visible.slice(start,start+7).sort((a,b)=>center(a)-center(b));
  const focusedTopic=topics.find(topic=>focus?.kind==='topic'&&topic.id===focus.id);
  const focusedPaper=shown.find(file=>focus?.kind==='paper'&&file.id===focus.id);
  const topic=focusedTopic??(!focusedPaper?topics[0]:undefined);
  const paper=focusedPaper??(!topic?shown[0]:undefined);
  const selected:Focus|undefined=topic?{kind:'topic',id:topic.id}:paper?{kind:'paper',id:paper.id}:undefined;
  const topicPapers=topic?.fileIds.flatMap(id=>activeFiles.filter(file=>file.id===id))??[];
  const paperTopics=paper?ordered.filter(item=>item.fileIds.includes(paper.id)):[];
  const branchTopic=topic?.id===branchTopicId?topic:undefined;
  function reset(){
    setFocus(null);setTopicPage(0);setLocal(null);setBranchTopicId('');setDisagreement(null);
  }
  function toggleBranch(id:string){
    setFocus({kind:'topic',id});
    setBranchTopicId(old=>old===id?'':id);
  }
  function selectTopic(item:Topic){
    setSharedOnly(false);
    const position=ordered.filter(candidate=>candidate.fileIds.some(id=>shownIds.has(id))).findIndex(candidate=>candidate.id===item.id);
    if(position>=0)setTopicPage(Math.floor(position/7));
    setFocus({kind:'topic',id:item.id});
  }
  return <>
    <PageTitle title={t("知识图谱")}><Button icon="arrow" level="ghost" onClick={openGraphIdeas}>{t('查看已保存线索')}</Button></PageTitle>
    {activeFiles.length>0&&<div className="graph-tabs" aria-label={t("知识图谱入口")}>
      <Button aria-pressed={relationsOpen} onClick={()=>setView('relations')}>{t("文献关系")}</Button>
      <Button aria-pressed={currentView==='clues'} onClick={()=>setView('clues')}>{t("发现创新线索")}</Button>
      <Button aria-pressed={currentView==='method'} onClick={()=>setView('method')}>{t("看懂单篇方法")}</Button>
    </div>}
    {activeFiles.length===0?<Empty title={t("还没有文献")} description={t("导入文献后可查看论文与主题的关系。")}/>:currentView==='method'?
      <MethodFlow projectId={projectId} files={files} task={task} showRef={showRef} openPaper={openPaper} ready={modelReady} settings={settings} revision={revision}/>:
      currentView==='clues'?<GraphExplorer key={projectId} projectId={projectId} files={activeFiles} ready={modelReady} settings={settings} task={task}
        showRef={showRef} openIdea={openIdea} openPaper={openPaper}/>:
    <section className="card graph-claims">
    {relationsOpen&&<><div className="graph-workbench">
      <div className="graph-header">
        <div><p>{shared.length?<>{t("找到")+' '}<strong>{shared.length}</strong>{' '+t("个共同主题，点主题可查看各篇论文的依据。")}</>:
          !ready?t("正在读取课题原文…"):broken?t("图谱读取失败，请重新打开此页面。"):t("目前没有找到带原文依据的共同主题。可点选论文查看各自涉及的主题。")}</p></div>
        <select aria-label={t("图谱文献范围")} value={scope} onChange={event=>{setScope(event.target.value);setSharedOnly(false);reset();}}>
          <option value="">{t('全部文献（{count}）',{count:activeFiles.length})}</option>{activeFiles.map(file=><option key={file.id} value={file.id}>{shortTitle(file.name)}</option>)}
        </select>
      </div>
      <div className="graph-tabs" aria-label={t("显示范围")}>
        <Button aria-pressed={!sharedOnly} onClick={()=>{setSharedOnly(false);reset();}}>{t("全部主题")}</Button>
        <Button aria-pressed={sharedOnly} disabled={!shared.length} onClick={()=>{setSharedOnly(true);reset();}}>{t("只看共同主题")}</Button>
        <select aria-label={t('关系类型')} value={relation} onChange={event=>{setRelation(event.target.value);setSharedOnly(false);reset();}}>
          <option value="">{t('全部关系')}</option>
          {relations.map(value=><option key={value} value={value}>{t(value)}</option>)}
        </select>
        <Button icon="expand" aria-pressed={!!local} disabled={!selected&&!local} onClick={()=>{
          setLocal(local?null:selected??null);setTopicPage(0);setDisagreement(null);setBranchTopicId('');
        }}>{t(local?'退出聚焦':'聚焦所选节点')}</Button>
        {limited&&<Button level="ghost" onClick={()=>{setScope('');setRelation('');setSharedOnly(false);reset();}}>{t('清除筛选')}</Button>}
      </div>
      <div className="graph-layout">
        <div>
          <GraphNetwork papers={shown} topics={topics} selected={selected} onSelect={setFocus} exploration={[]}
            branchId={branchTopic?.id} onToggleBranch={toggleBranch}/>
          <div className="graph-pagination">
            {ids.length>6&&!scope&&<small className="muted">{t('图中显示 {count} 篇，可用文献筛选查看其他论文。',{count:shown.length})}</small>}
            {scope&&relatedIds.length>6&&<small className="muted">{t("右侧详情列出全部相关论文。")}</small>}
            {visible.length>7&&<div className="actions"><Button disabled={!start} onClick={()=>setTopicPage(start/7-1)}>{t("上一组主题")}</Button>
              <small>{start+1}–{Math.min(start+7,visible.length)} / {visible.length}</small>
              <Button disabled={start+7>=visible.length} onClick={()=>setTopicPage(start/7+1)}>{t("下一组主题")}</Button></div>}
          </div>
        </div>
        <aside className="graph-inspector" aria-label={t("节点详情")} aria-live="polite">
          {topic&&<>
            <div className="graph-inspector-heading"><small>{topicPapers.length>1?t("共同主题"):t("单篇主题")} · {topicPapers.length}{' '+t("篇")}</small><h3>{topic.label}</h3></div>
            {topicPapers.length>1&&<p className="muted">{t("连线表示原文提及或已有专题摘录。实验条件与结果可进一步对比。")}</p>}
            <div className="actions">
              <Button icon="branch" aria-expanded={Boolean(branchTopic)} onClick={()=>toggleBranch(topic.id)}>{branchTopic?t("收起主题分支"):t("展开主题分支")}</Button>
              {topicPapers.length>=2&&topicPapers.length<=4&&<Button icon="grid" onClick={()=>comparePapers(topicPapers.map(file=>file.id))}>{t("对比相关论文")}</Button>}
              {topicPapers.filter(file=>file.count>0).length>=2&&<Button icon="forum" onClick={()=>{
                setDisagreement(topic);
                requestAnimationFrame(()=>document.getElementById('graph-disagreements')?.scrollIntoView({block:'start'}));
              }}>{t("哪些结论有分歧")}</Button>}
            </div>
            {topicPapers.map(file=><article key={file.id}>
              <h4>{shortTitle(file.name)}</h4>
              {graph.overviews[file.id]&&<p><SummaryInline value={graph.overviews[file.id]}/></p>}
              {topic.links.filter(link=>link.fileId===file.id).map(link=><details className="graph-evidence" key={link.ref+link.relation}>
                <summary>{t(link.relation)}{link.location?' · '+link.location:''}</summary>
                <p>{link.quote}</p><Button icon="eye" level="ghost" onClick={()=>showRef(link.ref)}>{t("查看原文")}</Button>
              </details>)}
            </article>)}
          </>}
          {paper&&<>
            <div className="graph-inspector-heading"><small>{t("文献节点")}</small><h3>{shortTitle(paper.name)}</h3></div>
            {graph.overviews[paper.id]&&<p><SummaryInline value={graph.overviews[paper.id]}/></p>}
            <Button icon="file" onClick={()=>openPaper(paper.id)}>{t("打开阅读卡")}</Button>
            <article><h4>{t("相关主题")}</h4>
              {paperTopics.length?<div className="graph-paper-topics">{paperTopics.map(item=><button key={item.id} onClick={()=>selectTopic(item)}>{item.label} <small>{item.fileIds.length}{' '+t("篇")}</small></button>)}</div>:
                <p className="muted">{ready?t("阅读卡或原文出现可定位的主题后，会在这里显示连线。"):t("正在查找原文主题…")}</p>}
            </article>
          </>}
        </aside>
      </div>
      <GraphBranches key={JSON.stringify(activeFiles.map(file=>[file.id,file.hash,file.count]))}
        topic={branchTopic} files={activeFiles} projectId={projectId} ready={modelReady}
        settings={settings} task={task} showRef={showRef} openIdea={openIdea}/>
    </div>
    {disagreement&&<div id="graph-disagreements"><GraphDisagreements key={disagreement.id} projectId={projectId}
      files={activeFiles.filter(file=>file.count>0&&disagreement.fileIds.includes(file.id))} initialQuestion={disagreement.label}
      task={task} ready={modelReady} settings={settings} showRef={showRef} openIdea={openIdea}/></div>}
    </>}
    </section>}
  </>;
}

function GraphNetwork({papers,topics,selected,onSelect,exploration,branchId,onToggleBranch}:{
  papers:Material[];topics:Topic[];selected?:Focus;onSelect:(focus:Focus)=>void;exploration:string[];branchId?:string;onToggleBranch:(id:string)=>void;
}){
  const surface=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const container=surface.current;
    const layer=canvas.current;
    if(!container||!layer)return;
    function draw(){
      if(!container||!layer)return;
      const area=container.getBoundingClientRect();
      if(!area.width||!area.height)return;
      const scale=window.devicePixelRatio||1;
      layer.width=Math.round(area.width*scale);
      layer.height=Math.round(area.height*scale);
      const context=layer.getContext('2d');
      if(!context)return;
      context.scale(scale,scale);
      const nodes=new Map(Array.from(container.querySelectorAll<HTMLElement>('[data-node]')).map(node=>[node.dataset.node,node.getBoundingClientRect()]));
      for(const topic of topics){
        const right=nodes.get('t:'+topic.id);
        if(!right)continue;
        for(const paper of topic.fileIds){
          const left=nodes.get('p:'+paper);
          if(!left)continue;
          const x1=left.right-area.left,x2=right.left-area.left;
          const y1=left.top+left.height/2-area.top,y2=right.top+right.height/2-area.top;
          const middle=(x1+x2)/2;
          const highlighted=selected?.kind==='topic'?selected.id===topic.id:selected?.id===paper;
          context.lineWidth=highlighted?2.6:1.1;
          context.strokeStyle=highlighted?getComputedStyle(container).getPropertyValue('--accent').trim():'#8eab9a66';
          context.setLineDash(topic.fileIds.length>1?[]:[4,3]);
          context.beginPath();
          context.moveTo(x1,y1);
          context.bezierCurveTo(middle,y1,middle,y2,x2,y2);
          context.stroke();
        }
      }
    }
    const observer=new ResizeObserver(draw);
    observer.observe(container);
    const theme=new MutationObserver(draw);
    theme.observe(document.documentElement,{attributeFilter:['data-theme']});
    draw();
    return ()=>{observer.disconnect();theme.disconnect();};
  },[papers,topics,selected?.id,selected?.kind]);
  return <div className="graph-network">
    <div className="graph-network-labels"><strong>{t("论文")}</strong><strong>{t("主题")}</strong></div>
    <div className="graph-network-body" ref={surface}>
      <canvas ref={canvas} aria-hidden="true"/>
      <div className="graph-nodes">{papers.map(file=><button key={file.id} type="button" data-node={'p:'+file.id} title={shortTitle(file.name)}
        aria-pressed={selected?.kind==='paper'&&selected.id===file.id} onClick={()=>onSelect({kind:'paper',id:file.id})}>
        <Icon name="file"/><span>{shortTitle(file.name)}</span></button>)}</div>
      <div className="graph-nodes">{topics.length?topics.map(topic=><div className="graph-topic-node" key={topic.id}><button type="button" data-node={'t:'+topic.id} title={topic.label}
        aria-pressed={selected?.kind==='topic'&&selected.id===topic.id} className={(topic.fileIds.length>1?'graph-shared ':'')+(exploration.includes(topic.id)?'graph-topic-chosen':'')}
        onClick={()=>onSelect({kind:'topic',id:topic.id})}><span>{topic.label}</span><small>{topic.fileIds.length}{' '+t("篇")}</small></button>
        <button className="graph-branch-arrow" type="button" aria-expanded={branchId===topic.id} aria-label={(branchId===topic.id?t("收起")+' ':t("展开")+' ')+topic.label}
          onClick={()=>onToggleBranch(topic.id)}><Icon name={branchId===topic.id?'down':'chevron'}/></button></div>):
        <p className="muted">{t("暂无可连线的主题")}</p>}</div>
    </div>
  </div>;
}
