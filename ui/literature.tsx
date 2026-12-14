import { t } from './i18n';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Empty, Field, Modal, PageTitle, type Task } from './common';
import { api, type ImportProgress, type Material, type ProjectDetail, type SummaryStatus } from './types';
import { Reader } from './paper-reader';
import { OrganizeDialog, summaryLabels, useShelf, type Paper } from './library-tools';
import { PaperGraph } from './paper-graph';
import { Icon } from './icons';
import { GroupBrief, TodayActivity } from './research-focus';
import './literature.css';

type Entry = {id:string;fileId:string;quote:string;note:string;topic:string;relation:string;translation:string};
type Library = {papers:Paper[];evidence:Entry[]};
type Props = {project:ProjectDetail;page:'library'|'translation'|'graph';visible:boolean;task:Task;refresh:()=>Promise<void>;showRef:(id:string,direct?:boolean)=>void;opened:(id:string)=>void;ready:boolean;settings:()=>void;navigate:(page:'library'|'translation'|'ideas'|'tasks')=>void;discussPaper:(id:string)=>void;comparePapers:(ids?:string[])=>void;
  requestedPaper:string;clearRequestedPaper:()=>void;openIdea:(id:string)=>void;openGraphIdeas:()=>void;importProgress?:ImportProgress|null};


const empty:Library={papers:[],evidence:[]};

export function LibraryWelcome({create}:{create:()=>void}) {
  const steps=[
    ['upload','导入与整理','拖入 PDF 或文本，按阅读进度筛选文献。'],
    ['book','对照精读','对照译文阅读 PDF，回到原文核实阅读卡中的发现。'],
    ['forum','比较与讨论','选择两到四篇论文，比较方法、实验条件和结论。'],
  ];
  return <div className="lit">
    <section className="lit-hero lit-welcome"><div>
      <h1>{t("科研工作台")}</h1>
      <p>{t("在一个课题里收藏论文、对照原文精读，并沿着证据讨论研究问题。")}</p>
      <Button icon="plus" level="primary" onClick={create}>{t("建立研究课题")}</Button>
    </div></section>
    <ol className="welcome-steps">{steps.map(([icon,title,body])=><li key={title}>
      <Icon name={icon}/><h2>{t(title)}</h2><p>{t(body)}</p>
    </li>)}</ol>
  </div>;
}

export function Literature({project,page,visible,task,refresh,showRef,opened,ready,settings,navigate,discussPaper,comparePapers,requestedPaper,clearRequestedPaper,openIdea,openGraphIdeas,importProgress}:Props) {
  const projectId=project.project.id;
  const files=useMemo(()=>project.files.filter(file=>!file.deleted),[project.files]);
  const summaries=useMemo(()=>new Map(project.summaries?.map(item=>[item.id,item])),[project.summaries]);
  const [library,setLibrary]=useState<Library>(empty);
  const [loaded,setLoaded]=useState(false);
  const storageKey='research.reader:'+projectId;
  const [organizing,setOrganizing]=useState(false);
  const [reader,setReader]=useState(()=>localStorage.getItem(storageKey)??'');
  const [recent,setRecent]=useState(()=>localStorage.getItem(storageKey+':recent')??'');
  const [importCount,setImportCount]=useState(0);
  const [dragging,setDragging]=useState(false);
  const active=useRef(false);
  const dragDepth=useRef(0);
  const [selectingPapers,setSelectingPapers]=useState(false);
  const [checkedPapers,setCheckedPapers]=useState<string[]>([]);
  const selected=new Set(checkedPapers);
  const selection=files.filter(file=>selected.has(file.id));
  const canCompare=selection.length>=2&&selection.length<=4&&selection.every(file=>file.count>0);
  const [brief,setBrief]=useState(false);
  const [busy,setBusy]=useState(false);
  const [deleting,setDeleting]=useState(false);
  const [pendingDelete,setPendingDelete]=useState<Material[]|null>(null);
  const [issues,setIssues]=useState<string[]>([]);
  const [graphVisited,setGraphVisited]=useState(false);
  const libraryView=useRef<HTMLDivElement>(null);
  const readerScroll=useRef(new Map<string,number>());
  const restoreReader=useRef(false);
  useEffect(()=>{if(page==='graph'&&visible)setGraphVisited(true);},[page,visible]);
  const load=useCallback(async()=>{setLibrary(await api<Library>('research.library',{projectId}));},[projectId]);
  useEffect(()=>{active.current=true;void task(load).finally(()=>setLoaded(true));return ()=>{active.current=false;};},[projectId,task]);
  function openReader(id:string){
    if(page==='library'&&visible&&reader!==id){
      const content=libraryView.current?.closest('.content');
      if(content)readerScroll.current.set(reader,content.scrollTop);
      restoreReader.current=true;
    }
    localStorage.setItem(storageKey,id);
    if(id){localStorage.setItem(storageKey+':recent',id);setRecent(id);}
    setReader(id);
    if(id)void task(()=>metadata(id,{opened:true}));
  }
  useLayoutEffect(()=>{
    if(!restoreReader.current||page!=='library'||!visible)return;
    const content=libraryView.current?.closest('.content');
    if(content)content.scrollTop=readerScroll.current.get(reader)??0;
    restoreReader.current=false;
  },[reader,page,visible]);
  useEffect(()=>{
    if(requestedPaper&&project.files.some(file=>file.id===requestedPaper&&!file.deleted)){
      openReader(requestedPaper);clearRequestedPaper();
    }
  },[requestedPaper,project.files]);
  const papers=useMemo(()=>new Map(library.papers.map(item=>[item.id,item])),[library.papers]);
  const paper=(id:string):Paper=>papers.get(id)??{id,position:1,status:'待阅读',reason:'',citation:''};
  const evidence=useMemo(()=>{
    const activeIds=new Set(files.map(file=>file.id));
    return library.evidence.filter(entry=>activeIds.has(entry.fileId));
  },[files,library.evidence]);
  const pdfs=useMemo(()=>files.filter(file=>file.extension==='.pdf'),[files]);
  const current=page==='translation'?pdfs.find(file=>file.id===(reader||recent)):files.find(file=>file.id===reader);
  const lastRead=files.find(file=>file.id===recent);
  const lastPdfPage=lastRead?.extension==='.pdf'?Number(localStorage.getItem('research.pdfPage:'+projectId+':'+lastRead.id)):null;
  async function action(work:()=>Promise<unknown>){setBusy(true);try{await task(work);}finally{setBusy(false);}}
  function removePapers(list:Material[]){
    setDeleting(true);
    void task(async()=>{
      for(const file of list)await api('file.delete',{projectId,id:file.id});
      await refresh();
      setPendingDelete(null);
      resetSelection();
    },t('文献已删除')).finally(()=>setDeleting(false));
  }
  function add(dropped?:File[]){void action(async()=>{
    setImportCount(0);setIssues([]);
    const result=dropped?await window.council.dropFiles(projectId,dropped):await api<{name:string;error?:string;warnings?:string[]}[]>('file.add',{projectId});
    setIssues(result.flatMap(item=>item.error?[item.name+' · '+item.error]:('warnings' in item&&Array.isArray(item.warnings)?item.warnings.map(w=>item.name+' · '+w):[])));
    if(!active.current)return;
    await refresh();
    const count=result.filter(item=>!item.error).length;
    setImportCount(count);
  });}
  async function metadata(fileId:string,patch:Partial<Paper>&{opened?:boolean}){
    const saved=await api<Paper>('research.paper',{projectId,fileId,...patch});
    setLibrary(old=>({...old,papers:[...old.papers.filter(p=>p.id!==fileId),saved]}));
  }
  const {filtered,tags,toolbar,clear}=useShelf(files,papers);
  function resetSelection(){setSelectingPapers(false);setCheckedPapers([]);}
  return <div className="lit" ref={libraryView}>
    {page==='library'&&!current&&<section className="lit-hero library-heading"><div>
      <h1>{project.project.title}</h1>
      {project.project.description&&<p>{project.project.description}</p>}
      <div className="actions">
        <Button level="primary" icon="upload" disabled={busy} onClick={()=>add()}>{busy?t("正在导入…"):t("导入文献")}</Button>
        <Button icon="report" onClick={()=>setBrief(true)}>{t("本周组会简报")}</Button>
      </div>
    </div></section>}
    {page==='library'&&!current&&<TodayActivity {...{projectId,task,openIdea}} tasks={()=>navigate('tasks')} resume={lastRead?{
      label:lastRead.name+(lastPdfPage?' '+t('· PDF 第 {page} 页',{page:lastPdfPage}):''),
      open:()=>{openReader(lastRead.id);if(lastPdfPage)navigate('translation');},
    }:null}/>}
    {!ready&&page==='library'&&!current&&project.summaries?.some(item=>item.status==='queued')&&<div className="lit-feedback">
      <Icon name="spark"/>{t('自动生成阅读卡需要先配置模型。')}<Button level="ghost" icon="gear" onClick={settings}>{t('配置模型')}</Button>
    </div>}
    {page==='translation'&&<><PageTitle title={t("中英对照")} subtitle={t("原文 PDF 与 XeLaTeX 中文译文 PDF 并排阅读")}/>{pdfs.length>0?<div className="card lit-translation-select"><Field name={t("选择文献")}><select value={current?.id??''} onChange={e=>openReader(e.target.value)}><option value="" disabled>{t("选择一篇已导入文献")}</option>{pdfs.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}</select></Field></div>:<Empty title={t("请先导入 PDF 文献")}><Button onClick={()=>navigate('library')}>{t("前往文献库")}</Button></Empty>}</>}

    {(importProgress||busy&&!importCount)&&page==='library'&&<div className="lit-feedback" role="status"><i className="dot"/>
      {importProgress?t("正在提取文献原文 ·")+' '+(importProgress.done+1)+' / '+importProgress.total+' · '+importProgress.name:t("正在提取文献原文，可切换页面继续工作。")}
    </div>}
    {importCount>0&&page==='library'&&<div className="lit-feedback" role="status"><Icon name="check"/>{t("文献库已更新 ·")} {importCount} {t("份文献可阅读")}</div>}
    {issues.length>0&&page==='library'&&<details className="card lit-import-issues"><summary>{t("导入提示 ·")+' '}{issues.length}{' '+t("条")}</summary>{issues.map((item,i)=><p key={i}>{item}</p>)}</details>}
    {current&&<div hidden={(page!=='library'&&page!=='translation')||!visible}>{loaded?
      <Reader key={current.id} file={current} paper={paper(current.id)} summary={summaries.get(current.id)} projectId={projectId} task={task} metadata={metadata} reload={load} close={()=>openReader('')} showRef={showRef} ready={ready} settings={settings} translation={page==='translation'&&visible} openTranslation={()=>{openReader(current.id);navigate('translation');}} discuss={()=>discussPaper(current.id)}/>:
      <p role="status">{t("正在恢复阅读位置…")}</p>}</div>}
    {page==='library'&&!current&&<section className={'card lit-shelf '+(dragging?'drop-active':'')}
      onDragEnter={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();dragDepth.current++;setDragging(true);}}}
      onDragLeave={()=>{dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDragging(false);}}
      onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect=busy?'none':'copy';}}}
      onDrop={e=>{e.preventDefault();dragDepth.current=0;setDragging(false);if(!busy&&e.dataTransfer.files.length)add(Array.from(e.dataTransfer.files));}}>
        {files.length>0&&toolbar(selectingPapers,()=>selectingPapers?resetSelection():setSelectingPapers(true))}
        {selectingPapers&&<div className="paper-selection">
          <span role="status">{t('已选 {count} 篇',{count:selection.length})}</span>
          <Button level="ghost" disabled={!filtered.length||filtered.length>1000} onClick={()=>setCheckedPapers(filtered.map(file=>file.id))}>{t('全选筛选结果')}</Button>
          <Button level="ghost" disabled={!selection.length} onClick={()=>setCheckedPapers([])}>{t("清空")}</Button>
          <Button disabled={!selection.length} onClick={()=>setOrganizing(true)}>{t('批量整理')}</Button>
          <Button level="danger" icon="trash" disabled={!selection.length||deleting} onClick={()=>setPendingDelete(selection)}>{t('删除所选')}</Button>
          <Button level="primary" icon="grid" disabled={!canCompare} onClick={()=>comparePapers(selection.map(file=>file.id))}>{t('对比 2–4 篇')}</Button>
        </div>}
        {organizing&&<OrganizeDialog count={selection.length} tags={tags} close={()=>setOrganizing(false)} save={async(action,value)=>{
          const result=await task(()=>api<Paper[]>('research.paper.batch',{projectId,fileIds:selection.map(file=>file.id),action,value}),t('已更新文献'));
          if(!result)return false;
          const changed=new Set(result.map(item=>item.id));
          setLibrary(old=>({...old,papers:[...old.papers.filter(item=>!changed.has(item.id)),...result]}));
          resetSelection();return true;
        }}/>}
        <PaperRows files={filtered} visible={visible} render={file=><div key={file.id} className={'lit-paper-row'+(selected.has(file.id)&&selectingPapers?' picked':'')}>
          {selectingPapers&&<label className="paper-picker"><input type="checkbox" aria-label={t("选择文献")+' '+file.name} checked={selected.has(file.id)}
            disabled={!selected.has(file.id)&&selection.length>=1000}
            onChange={event=>setCheckedPapers(event.target.checked?[...checkedPapers,file.id]:checkedPapers.filter(id=>id!==file.id))}/></label>}
          <button type="button" className="favorite-paper" aria-label={t('收藏')+' '+file.name} title={t(paper(file.id).favorite?'取消收藏':'收藏')} aria-pressed={!!paper(file.id).favorite}
            onClick={()=>void task(()=>metadata(file.id,{favorite:!paper(file.id).favorite}))}><Icon name="star"/></button>
          <button type="button" className="remove-paper" aria-label={t('删除文献')+' '+file.name} title={t("删除文献")} disabled={deleting}
            onClick={()=>setPendingDelete([file])}><Icon name="trash"/></button>
          <button className="lit-paper" onClick={()=>openReader(file.id)}>
            <span className="lit-format" data-pdf={file.extension==='.pdf'}>{file.extension.slice(1).toUpperCase()}</span>
            <span title={file.name}><strong>{file.name.replace(/\.pdf$/i,'')}</strong><small title={paper(file.id).tags?.join(' · ')}>{paper(file.id).tags?.map(tag=><em key={tag}>{tag}</em>)}{paper(file.id).citation||paper(file.id).reason||file.count+' '+t("个原文片段")}</small></span>
            <span className="reading-state" data-status={paper(file.id).status}>{t(paper(file.id).status)}</span>
            <SummaryBadge summary={summaries.get(file.id)}/>
            <Icon name="chevron"/>
          </button>
        </div>}/>
        {!files.length?<button className="library-drop" disabled={busy} onClick={()=>add()}>
          <Icon name="upload"/><strong>{t("拖入 PDF，开始整理课题文献")}</strong><span>{t("可一次导入多份 PDF 或文本，原件保存在当前课题。")}</span>
        </button>:!filtered.length&&<Empty icon="search" title={t("没有匹配的文献")} description={t("可以更换关键词或阅读状态。")}>
          <Button onClick={clear}>{t("清除筛选")}</Button>
        </Empty>}
      </section>}
    {(graphVisited||page==='graph')&&<div hidden={page!=='graph'}>
      <PaperGraph active={page==='graph'&&visible} projectId={projectId} files={files} task={task} showRef={showRef} comparePapers={comparePapers} modelReady={ready} settings={settings}
        revision={JSON.stringify([files.map(file=>[file.id,file.hash,file.count]),[...summaries.values()].filter(item=>item.status==='ready').map(item=>[item.id,item.updatedAt]),evidence.map(item=>[item.id,item.topic,item.relation,item.quote])])}
        openPaper={id=>{openReader(id);navigate('library');}} openIdea={openIdea} openGraphIdeas={openGraphIdeas}/>
    </div>}
    {brief&&<GroupBrief projectId={projectId} task={task} showRef={showRef} close={()=>setBrief(false)}/>}
    {pendingDelete&&<Modal title={t("删除文献")} close={()=>{if(!deleting)setPendingDelete(null);}}>
      <p>{t("原文、阅读卡、译稿、摘录与索引会一并清除，删除后无法恢复。")}</p>
      <ul>{pendingDelete.slice(0,5).map(file=><li key={file.id}><strong>{file.name}</strong></li>)}
        {pendingDelete.length>5&&<li className="muted">{t('共 {count} 篇文献',{count:pendingDelete.length})}</li>}</ul>
      <div className="actions end"><Button disabled={deleting} onClick={()=>setPendingDelete(null)}>{t("取消")}</Button>
        <Button level="danger" icon="trash" disabled={deleting} onClick={()=>removePapers(pendingDelete)}>{deleting?t("删除中…"):t("删除")}</Button></div>
    </Modal>}
  </div>;
}

function SummaryBadge({summary}:{summary?:SummaryStatus}){
  const icons={ready:'check',queued:'clock',running:'sync',failed:'alert'};
  return <span className="lit-summary-badge" data-state={summary?.status}>
    {summary&&<><Icon name={icons[summary.status]}/>{t(summaryLabels[summary.status])}</>}
  </span>;
}

function PaperRows({files,visible,render}:{files:Material[];visible:boolean;render:(file:Material)=>ReactNode}){
  const rowHeight=74;
  const bounds=useRef<HTMLDivElement>(null);
  const [windowRows,setWindowRows]=useState({start:0,end:40});
  const windowed=files.length>80;
  useLayoutEffect(()=>{
    const list=bounds.current,scroller=list?.closest('.content');
    if(!visible||!windowed||!list||!scroller)return;
    let frame=0;
    function measure(){
      if(!list||!scroller)return;
      const offset=scroller.getBoundingClientRect().top-list.getBoundingClientRect().top;
      const start=Math.min(Math.max(0,Math.floor(offset/rowHeight)-6),Math.max(0,files.length-1));
      const end=Math.max(start+1,Math.min(files.length,Math.ceil((offset+scroller.clientHeight)/rowHeight)+6));
      setWindowRows(old=>old.start===start&&old.end===end?old:{start,end});
    }
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
    measure();
    scroller.addEventListener('scroll',schedule,{passive:true});
    const observer=new ResizeObserver(schedule);observer.observe(scroller);
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();scroller.removeEventListener('scroll',schedule);};
  },[visible,windowed,files]);
  if(!windowed)return <>{files.map(render)}</>;
  const end=Math.min(windowRows.end,files.length),start=Math.min(windowRows.start,end);
  return <div className="paper-window" ref={bounds} style={{paddingTop:start*rowHeight,paddingBottom:(files.length-end)*rowHeight}}>
    {files.slice(start,end).map(render)}
  </div>;
}
