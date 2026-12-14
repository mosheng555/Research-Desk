import { useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, date, type Boot, type Chunk, type Detail, type ImportProgress, type Material, type Project, type ProjectDetail, type ProjectFilesPreview, type TodayUsage } from './types';
import { Brand, Icon } from './icons';
import { Button, Empty, Field, Modal, type Task } from './common';
import { Discussion, Reports, SourceDialog } from './meeting';
import { Settings } from './settings';
import './theme.css';
import { DiscussionFollowup, DiscussionStart, PreviousRounds } from './research-views';
import { DiscussionHistory } from './discussion-history';
import { Literature, LibraryWelcome } from './literature';
import { ResearchStudio } from './research-studio';
import { ResearchTasks } from './research-workspace';
import { ProjectSearch, type SearchHit } from './project-search';
import { setUiLanguage, sourceLocation, t, uiLanguage } from './i18n';

const navigation = [
  {id:'library', text:'文献库', icon:'library'},
  {id:'translation', text:'中英对照', icon:'book'},
  {id:'graph', text:'知识图谱', icon:'graph'},
  {id:'discussion', text:'文献讨论', icon:'forum'},
  {id:'comparison', text:'文献对比', icon:'grid'},
  {id:'ideas', text:'研究想法', icon:'bulb'},
  {id:'tasks', text:'科研任务', icon:'vote'},
] as const;
type Page = (typeof navigation)[number]['id']|'reports'|'settings';
const available = (project:Project) => !project.kind && !project.archived && !project.deleted;
const getProjects = (boot:Boot) => boot.projects.filter(available);
const isResearchPage = (page:Page):page is 'library'|'translation'|'graph' => page==='library'||page==='translation'||page==='graph';
const oneLine=(text:string)=>text.replace(/\s+/gu,' ').trim();
const titleKey=(text:string)=>oneLine(text.normalize('NFKC')).toLowerCase();
function ProjectPicker({projects,active,contexts,select}:{projects:Project[];active?:Project;contexts:Map<string,string>;select:(id:string)=>void}){
  const trigger=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  function toggle(){
    if(!menu.current||!trigger.current)return;
    if(menu.current.matches(':popover-open')){menu.current.hidePopover();return;}
    const rect=trigger.current.getBoundingClientRect();
    menu.current.style.left=rect.left+'px';
    menu.current.style.top=rect.bottom+7+'px';
    menu.current.showPopover();
    (menu.current.querySelector<HTMLButtonElement>('[aria-current=true]')??menu.current.querySelector('button'))?.focus();
  }
  return <>
    <button type="button" id="active-research" ref={trigger} className="research-project-picker" value={active?.id??''}
      title={active?.title} aria-haspopup="dialog" aria-expanded={open} aria-controls="research-project-menu"
      aria-label={t("切换课题")+(active?' · '+active.title:'')} onClick={toggle}>
      <span>{active?.title??t("选择课题")}</span><Icon name="chevron"/>
    </button>
    <div id="research-project-menu" ref={menu} popover="auto" role="dialog" aria-label={t("选择课题")} className="research-project-menu"
      onToggle={event=>setOpen(event.currentTarget.matches(':popover-open'))}
      onKeyDown={event=>{
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        const rows=Array.from(event.currentTarget.querySelectorAll('button'));
        if(!rows.length)return;
        const index=rows.indexOf(document.activeElement as HTMLButtonElement);
        const next=event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length;
        event.preventDefault();rows[next].focus();
      }}>
      {projects.length?projects.map(project=><button key={project.id} type="button" value={project.id}
        aria-current={project.id===active?.id?'true':undefined} onClick={()=>{
          menu.current?.hidePopover();trigger.current?.focus();select(project.id);
        }}><span><strong>{project.title}</strong>{contexts.has(project.id)&&<small>{contexts.get(project.id)}</small>}</span>
          {project.id===active?.id&&<Icon name="check"/>}</button>):<p>{t("还没有课题")}</p>}
    </div>
  </>;
}
function filesPreview(files:Material[]):ProjectFilesPreview {
  const active=files.filter(file=>!file.deleted);
  return {count:active.length,names:active.slice(0,8).map(file=>file.name)};
}
function projectContext(projects:Project[],previews:Boot['projectFiles']){
  const projectTime=new Intl.DateTimeFormat(uiLanguage(),{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const details=new Map<string,string>();
  const groups=new Map<string,Project[]>();
  for(const project of projects){
    const name=titleKey(project.title);
    const group=groups.get(name);
    if(group)group.push(project);
    else groups.set(name,[project]);
  }
  for(const group of groups.values()){
    if(group.length<2)continue;
    const rows=group.map(project=>{
      const preview=previews[project.id];
      const questions=[project.description].flatMap(value=>value?.trim()?[t('研究问题 ·')+' '+oneLine(value)]:[]);
      const papers=(preview?.names??[]).map(name=>t('文献 ·')+' '+oneLine(name.replace(/\.pdf$/iu,'')));
      const count=preview?.count;
      const time=new Date(project.createdAt);
      return {id:project.id,
        hints:[...questions,...papers,...(count===undefined?[]:[count===0?t('未导入文献'):t('{count} 篇文献',{count})])],
        created:Number.isNaN(time.getTime())?'':projectTime.format(time)};
    });
    for(const row of rows){
      const hint=row.hints.find(value=>rows.every(other=>other===row||!other.hints.includes(value)));
      if(hint){details.set(row.id,hint);continue;}
      const timestamp=row.created&&t('创建于')+' '+row.created;
      details.set(row.id,timestamp&&rows.every(other=>other===row||other.created!==row.created)?
        timestamp:[timestamp,t('课题标识')+' '+row.id.slice(0,8)].filter(Boolean).join(' · '));
    }
  }
  return details;
}

function App() {
  const [boot,setBoot]=useState<Boot|null>(null);
  const [usage,setUsage]=useState<TodayUsage|null>(null);
  const [compact,setCompact]=useState(()=>localStorage.getItem('desk.compact')==='1');
  const [help,setHelp]=useState(false);
  const [showUsage,setShowUsage]=useState(false);
  const [searchingProject,setSearchingProject]=useState('');
  const [error,setError]=useState('');
  const [projectId,setProjectId]=useState('');
  const [project,setProject]=useState<ProjectDetail|null>(null);
  const [page,setPage]=useState<Page>('library');
  const [discussionFiles,setDiscussionFiles]=useState<string[]>([]);
  const [discussionPrefill,setDiscussionPrefill]=useState<{question:string;restartId?:string;quick?:boolean}|null>(null);
  const [comparisonFiles,setComparisonFiles]=useState<string[]>([]);
  const [requestedComparison,setRequestedComparison]=useState('');
  const [requestedPaper,setRequestedPaper]=useState('');
  const [requestedIdea,setRequestedIdea]=useState('');
  const [graphIdeasOnly,setGraphIdeasOnly]=useState(false);
  const [ideaFromDiscussion,setIdeaFromDiscussion]=useState<{id:string;question:string}|null>(null);
  const [runId,setRunId]=useState('');
  const [run,setRun]=useState<Detail|null>(null);
  const [live,setLive]=useState<Record<string,{text:string;roleName:string}>>({});
  const [editing,setEditing]=useState<'create'|Project|null>(null);
  const [source,setSource]=useState<{chunk:Chunk;file:Material;projectId:string;quote?:string}|null>(null);
  const [preview,setPreview]=useState<{src:string;title:string;mark?:{left:string;top:string;width:string;height:string}}|null>(null);
  const [toast,setToast]=useState<{type:string;text:string}|null>(null);
  const [loadingProject,setLoadingProject]=useState(false);
  const [imports,setImports]=useState<Record<string,ImportProgress|null>>({});
  const content=useRef<HTMLDivElement>(null);
  const toastTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const selectedProject=useRef('');
  const projectRevision=useRef(0);
  const runRevision=useRef(0);
  const viewScroll=useRef(new Map<string,number>());
  const sourceRequest=useRef(0);
  const currentPage=useRef(page);
  currentPage.current=page;
  const routeKey=projectId+':'+page+(page==='discussion'?':'+runId:'');

  const notice=useCallback((type:string,text:string)=>{
    clearTimeout(toastTimer.current);
    setToast({type,text});
    toastTimer.current=setTimeout(()=>setToast(null),type==='error'?10000:4300);
  },[]);
  const task:Task=useCallback(async(work,message)=>{
    try{
      const result=await work();
      if(message&&result!==null)notice('success',message);
      return result;
    }catch(error){
      notice('error',String(error instanceof Error?error.message:error).replace(/^Error invoking remote method '[^']+': Error: /,''));
      return undefined;
    }
  },[notice]);
  const clearDiscussionDraft=useCallback(()=>setIdeaFromDiscussion(null),[]);
  const clearRequestedPaper=useCallback(()=>setRequestedPaper(''),[]);
  const clearRequestedIdea=useCallback(()=>setRequestedIdea(''),[]);
  useLayoutEffect(()=>{
    if(content.current&&project)content.current.scrollTop=requestedPaper&&page==='library'?0:viewScroll.current.get(routeKey)??0;
  },[routeKey,Boolean(project)]);

  function selectProject(id:string) {
    if(id===selectedProject.current)return;
    selectedProject.current=id;
    projectRevision.current++;
    runRevision.current++;
    sourceRequest.current++;
    setSource(null);setPreview(null);setSearchingProject('');
    localStorage.setItem('research.project',id);
    setLoadingProject(Boolean(id));
    setComparisonFiles([]);setRequestedComparison('');setIdeaFromDiscussion(null);
    setRequestedPaper('');setRequestedIdea('');setGraphIdeasOnly(false);
    setProject(null);setProjectId(id);setDiscussionFiles([]);setDiscussionPrefill(null);setRunId('');setRun(null);setPage('library');
  }

  useEffect(()=>{
    api<Boot>('boot').then(data=>{
      setUiLanguage(data.connection.language);
      setBoot(data);
      const projects=getProjects(data).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
      const selected=projects.find(p=>p.id===localStorage.getItem('research.project'))??projects[0];
      if(selected)selectProject(selected.id);
    }).catch(problem=>setError(String(problem)));
  },[]);
  useEffect(()=>{if(boot)document.documentElement.dataset.theme=boot.connection.theme;},[boot?.connection.theme]);
  const refreshBoot=()=>void task(async()=>{
    const next=await api<Boot>('boot');setUiLanguage(next.connection.language);setBoot(next);
    const projects=getProjects(next);
    if(!projectId&&projects.length)selectProject(projects.at(-1)!.id);
  });
  const refreshProject=useCallback(async()=>{
    if(!projectId||selectedProject.current!==projectId)return;
    const version=++projectRevision.current;
    await task(async()=>{
      const data=await api<ProjectDetail>('project.detail',{id:projectId});
      if(projectRevision.current===version){
        setProject(data);
        setBoot(old=>old&&Object.hasOwn(old.projectFiles,data.project.id)?{
          ...old,projects:old.projects.map(item=>item.id===data.project.id?data.project:item),
          projectFiles:{...old.projectFiles,[data.project.id]:filesPreview(data.files)},
        }:old);
      }
    });
    if(projectRevision.current===version)setLoadingProject(false);
  },[projectId,task]);
  useEffect(()=>{void refreshProject();},[refreshProject]);
  useEffect(()=>{
    const shortcut=(event:KeyboardEvent)=>{
      if(projectId&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){
        event.preventDefault();setSearchingProject(projectId);
      }
    };
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[projectId]);

  useEffect(()=>{
    const refreshUsage=()=>{void api<TodayUsage>('usage.today').then(setUsage).catch(()=>setUsage(null));};
    refreshUsage();
    const timer=setInterval(refreshUsage,15000);
    const unsubscribe=window.council.subscribe(event=>{
      if(event.usageChanged)refreshUsage();
      const {summary,importedFile,importProgress}=event;
      if(summary&&event.summaryProjectId===projectId)setProject(current=>current?.project.id===projectId?{
        ...current,summaries:[...(current.summaries??[]).filter(item=>item.id!==summary.id),summary],
      }:current);
      if(event.importProjectId&&importProgress!==undefined)setImports(old=>({...old,[event.importProjectId!]:importProgress}));
      if(importedFile&&event.importProjectId===projectId)setProject(current=>{
        if(current?.project.id!==projectId)return current;
        const index=current.files.findIndex(file=>file.id===importedFile.id);
        if(index<0)return {...current,files:[...current.files,importedFile]};
        const files=current.files.slice();files[index]=importedFile;
        return {...current,files};
      });
    });
    window.addEventListener('focus',refreshUsage);
    return ()=>{clearInterval(timer);unsubscribe();window.removeEventListener('focus',refreshUsage);};
  },[projectId]);

  const refreshRun=useCallback(async()=>{
    if(!runId)return;
    const version=++runRevision.current;
    await task(async()=>{
      const data=await api<Detail>('run.detail',{id:runId});
      if(runRevision.current===version)setRun(data);
    });
  },[runId,task]);
  useEffect(()=>{setLive({});void refreshRun();},[refreshRun]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const unsubscribe=window.council.subscribe(event=>{
      if(event.runId!==runId)return;
      const id=event.turnId;
      if(event.delta&&id)setLive(old=>({...old,[id]:{text:(old[id]?.text??'')+event.delta,roleName:event.roleName??'角色'}}));
      if(event.event){
        const turnId=event.event.turnId;
        if(turnId&&['agent.finished','agent.completed','agent.interrupted'].includes(event.event.type)){
          setLive(old=>{const next={...old};delete next[turnId];return next;});
        }
        clearTimeout(timer);
        timer=setTimeout(()=>void refreshRun(),100);
        if(event.event.type==='run.settled'||event.event.type==='run.completed')void refreshProject();
      }
    });
    return ()=>{clearTimeout(timer);unsubscribe();};
  },[runId,refreshRun,refreshProject]);

  function openRun(id:string) {
    if(id!==runId){runRevision.current++;setRun(null);setRunId(id);}
    setPage('discussion');
  }
  function startDiscussion(files:string[]=[],prefill:typeof discussionPrefill=null){
    runRevision.current++;
    setDiscussionFiles(files);setDiscussionPrefill(prefill);setRunId('');setRun(null);setPage('discussion');
  }
  // 第二参兼容旧调用方的 direct:boolean 与聊天侧的 quote:string；带引句时预览按句定位。
  function showRef(chunkId:string,second:boolean|string=false,quote?:string) {
    const precise=typeof second==='string'?second:quote;
    const openPdf=second===true||Boolean(precise);
    const version=++sourceRequest.current;
    void task(async()=>{
      const entry={...await api<{chunk:Chunk;file:Material;prev?:Chunk;next?:Chunk}>('file.reference',{projectId,chunkId}),projectId,quote:precise};
      if(version!==sourceRequest.current)return;
      if(openPdf&&entry.file.extension==='.pdf')await loadPreview(entry,version);
      else setSource(entry);
    });
  }
  function openSearchHit(hit:SearchHit){
    if(hit.chunkId){showRef(hit.chunkId,true);return;}
    setSearchingProject('');
    if(hit.kind==='discussion')openRun(hit.id);
    else if(hit.kind==='idea'){setRequestedIdea(hit.id);setGraphIdeasOnly(false);setPage('ideas');}
    else if(hit.fileId){setRequestedPaper(hit.fileId);setPage('library');}
  }
  async function loadPreview(source:{chunk:Chunk;file:Material;projectId:string;quote?:string},version:number) {
      const result=await api<{preview?:string;mime?:string;bounds?:number[]}>('file.preview',{projectId:source.projectId,id:source.file.id,page:source.chunk.page??1,mediaIndex:source.chunk.mediaIndex});
      if(!result.preview)throw new Error('当前材料没有页面预览');
      if(version!==sourceRequest.current)return;
      const box=source.chunk.box;
      const [width,height]=source.chunk.pixels??result.bounds??[];
      let mark;
      if(box?.length&&width>0&&height>0){
        const points=Array.isArray(box[0])?box as number[][]:null;
        const [left,top,right,bottom]=points?[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))]:box as number[];
        mark={left:left/width*100+'%',top:top/height*100+'%',width:(right-left)/width*100+'%',height:(bottom-top)/height*100+'%'};
      }
      if(source.quote){
        try{
          // 有引句时页内搜索做句级定位；搜不到或失败则沿用片段块框。
          const boxes=await api<number[][]>('file.quote.locate',{projectId:source.projectId,chunkId:source.chunk.id,quote:source.quote});
          if(boxes.length){
            const [x0,y0,x1,y1]=boxes.reduce((acc,part)=>[Math.min(acc[0],part[0]),Math.min(acc[1],part[1]),Math.max(acc[2],part[0]+part[2]),Math.max(acc[3],part[1]+part[3])],[boxes[0][0],boxes[0][1],boxes[0][0]+boxes[0][2],boxes[0][1]+boxes[0][3]]);
            mark={left:x0*100+'%',top:y0*100+'%',width:(x1-x0)*100+'%',height:(y1-y0)*100+'%'};
          }
        }catch{ /* 定位失败不影响块框回退 */ }
        if(version!==sourceRequest.current)return;
      }
      setPreview({mark,src:'data:'+result.mime+';base64,'+result.preview,title:source.file.name+' · '+sourceLocation(source.chunk.location)});setSource(null);
  }
  function showPreview(){if(source)void task(()=>loadPreview(source,++sourceRequest.current));}
  function saveProject(data:{title:string;description?:string}) {
    if(!editing)return;
    const renaming=editing!=='create';
    return task(async()=>{
      const saved=renaming?await api<Project>('project.edit',{id:editing.id,title:data.title}):await api<Project>('project.create',data);
      setBoot(old=>old?{...old,projects:renaming?old.projects.map(item=>item.id===saved.id?saved:item):[...old.projects,saved]}:old);
      if(renaming){
        setProject(old=>old?.project.id===saved.id?{...old,project:{...old.project,title:saved.title}}:old);
        void refreshProject();
      }else selectProject(saved.id);
      setEditing(null);
      return saved;
    },renaming?'课题名称已保存':'课题已创建');
  }
  const current=project?.project.id===projectId?project:null;
  const projects=useMemo(()=>boot?getProjects(boot):[],[boot?.projects]);
  const contexts=useMemo(()=>{
    if(!boot)return new Map<string,string>();
    return projectContext(current?projects.map(item=>item.id===projectId?current.project:item):projects,
      current&&Object.hasOwn(boot.projectFiles,projectId)?{...boot.projectFiles,[projectId]:filesPreview(current.files)}:boot.projectFiles);
  },[projects,boot?.projectFiles,boot?.connection.language,projectId,current?.project,current?.files]);
  if(!boot)return <div className="loading research-opening"><p>{error||t("正在打开科研工作台…")}</p></div>;
  const activeProject=projects.find(item=>item.id===projectId);
  const context=contexts.get(projectId);
  const detail=run?.run.id===runId?run:null;
  const inDiscussion=page==='discussion'||page==='reports';
  const openCurrentRun=(id:string)=>{if(selectedProject.current===current?.project.id)openRun(id);};
  const pageLabel=page==='settings'?'设置':page==='reports'?'讨论报告':page==='comparison'?'文献对比':navigation.find(item=>item.id===page)?.text;
  return <div className={'shell research-shell'+(compact?' compact':'')}>
    <header className="topbar">
      <Brand edition={boot.edition}/>
      <div className="research-toolbar">
        <div className="crumb">
          <Button className="rail-toggle" level="ghost" icon="sidebar" aria-expanded={!compact} aria-label={t(compact?'展开侧栏':'收起侧栏')} title={t(compact?'展开侧栏':'收起侧栏')}
            onClick={()=>{localStorage.setItem('desk.compact',compact?'0':'1');setCompact(!compact);}}/>
          <span>{t("科研工作台")}</span><Icon name="chevron"/><strong>{t(pageLabel??'')}</strong></div>
        <div className="research-top-actions">
          {current&&<Button className="project-search-trigger" icon="search" aria-label={t("搜索课题")} aria-keyshortcuts="Control+k" onClick={()=>setSearchingProject(current.project.id)}>{t("搜索课题")}<kbd aria-hidden="true">Ctrl K</kbd></Button>}
          <Button icon="help" level="ghost" aria-label={t('快速上手')} title={t('快速上手')} onClick={()=>setHelp(true)}/>
          <Button className="research-usage" icon="spark" aria-label={t("今日 Token 用量")} title={t("今日 Token 用量")} onClick={()=>setShowUsage(true)}>
            <span className="research-usage-label">{t("今日 Token")+' '}<strong>{usage?usage.total.toLocaleString(uiLanguage()):'…'}</strong></span>
          </Button>
          {/Windows/i.test(navigator.userAgent)&&<div className="window-controls" aria-label={t("窗口控制")}>
            <Button icon="minimize" level="ghost" aria-label={t("最小化")} title={t("最小化")} onClick={()=>void window.council.windowControl('minimize')}/>
            <Button icon="maximize" level="ghost" aria-label={t("最大化或还原")} title={t("最大化或还原")} onClick={()=>void window.council.windowControl('maximize')}/>
            <Button icon="x" level="ghost" aria-label={t("关闭")} title={t("关闭")} onClick={()=>void window.council.windowControl('close')}/>
          </div>}
        </div>
      </div>
    </header>
    <aside className="sidebar">
      <div className="research-project">
        <div className="research-project-heading"><span>{t("当前课题")}</span><div className="research-project-actions">
          {activeProject&&<Button icon="edit" level="ghost" aria-label={t("重命名当前课题")} title={t("重命名当前课题")} onClick={()=>setEditing(activeProject)}/>}
          <Button icon="plus" level="ghost" aria-label={t("新建课题")} title={t("新建课题")} onClick={()=>setEditing('create')}/>
        </div></div>
        <ProjectPicker projects={projects} active={activeProject} contexts={contexts} select={selectProject}/>
        {context&&<p id="active-research-context" className="research-project-context" title={context}>{context}</p>}
      </div>
      <nav aria-label={t("科研导航")}>{[
        {label:'文献研读',items:navigation.slice(0,3)},
        {label:'研究工作',items:navigation.slice(3)},
      ].map(group=><div className="nav-group" key={group.label}>
        <h2>{t(group.label)}</h2>
        {group.items.map(item=>{
          const active=item.id===page||item.id==='discussion'&&inDiscussion;
          return <button key={item.id} className={'nav-item '+(active?'selected':'')} aria-current={active?'page':undefined} onClick={()=>{setRequestedIdea('');setGraphIdeasOnly(false);setPage(item.id);}}><Icon name={item.icon}/><span>{t(item.text)}</span></button>;
        })}
      </div>)}</nav>
      <div className="research-sidebar-footer">
        <button className={'nav-item '+(page==='settings'?'selected':'')} aria-current={page==='settings'?'page':undefined} onClick={()=>setPage('settings')}><Icon name="gear"/><span>{t("设置")}</span></button>
        <span><i className={'dot '+(boot.connection.keySet?'':'stale')}/>{boot.connection.keySet?t("模型已配置"):t("模型待配置")}</span>
      </div>
    </aside>
    <main className="main">
      <div className="content" ref={content} onScroll={event=>viewScroll.current.set(routeKey,event.currentTarget.scrollTop)}>
        {current&&<div hidden={!isResearchPage(page)}><Literature key={current.project.id} project={current} page={isResearchPage(page)?page:'library'} visible={isResearchPage(page)} task={task} refresh={refreshProject} showRef={showRef} opened={openCurrentRun} ready={boot.connection.keySet} settings={()=>setPage('settings')} navigate={setPage} discussPaper={id=>startDiscussion([id])}
          requestedPaper={requestedPaper} clearRequestedPaper={clearRequestedPaper} importProgress={imports[current.project.id]}
          openIdea={id=>{setRequestedIdea(id);setGraphIdeasOnly(false);setPage('ideas');}}
          openGraphIdeas={()=>{setRequestedIdea('');setGraphIdeasOnly(true);setPage('ideas');}}
          comparePapers={ids=>{if(ids)setComparisonFiles(ids);setPage('comparison');}}/></div>}
        {current&&<ResearchStudio key={current.project.id} projectId={current.project.id} files={current.files} requestedIdea={requestedIdea} clearRequestedIdea={clearRequestedIdea}
          graphIdeasOnly={graphIdeasOnly} onIdeaFilter={setGraphIdeasOnly} page={page==='comparison'||page==='ideas'?page:null}
          selectedIds={comparisonFiles} changeSelection={setComparisonFiles} requestedComparison={requestedComparison} clearRequestedComparison={()=>setRequestedComparison('')}
          ready={boot.connection.keySet} task={task} settings={()=>setPage('settings')} library={()=>setPage('library')} showTasks={()=>setPage('tasks')}
          showComparison={()=>setPage('comparison')} showIdeas={()=>{setGraphIdeasOnly(false);setPage('ideas');}} showRef={showRef} openDiscussion={id=>{
            if(current.runs.some(run=>run.id===id))openRun(id);
            else notice('error','请先在历史讨论的回收站恢复这场讨论');
          }} discussCombination={(ids,question)=>startDiscussion(ids,{question,quick:true})}
          ideaFromDiscussion={ideaFromDiscussion} clearDiscussionDraft={clearDiscussionDraft}/>}
        {current&&page==='tasks'&&<ResearchTasks refresh={refreshProject} openPaper={id=>{setRequestedPaper(id);setPage('library');}} key={current.project.id} project={current} task={task} ready={boot.connection.keySet} settings={()=>setPage('settings')}
          openComparison={id=>{setRequestedComparison(id);setPage('comparison');}} openDiscussion={openRun}/>}
        {page!=='settings'&&!current&&(loadingProject?<p className="research-loading" role="status">{t("正在打开课题…")}</p>:projectId?<Empty title={t("课题暂时无法打开")}><Button onClick={()=>{setLoadingProject(true);void refreshProject();}}>{t("重新载入")}</Button></Empty>:<LibraryWelcome create={()=>setEditing('create')}/>)}
        {current&&inDiscussion&&<div className="research-discussions">
          {detail&&<Button icon="forum" level="ghost" onClick={()=>startDiscussion()}>{t("全部文献讨论")}</Button>}
          {!runId&&<>
            <DiscussionStart key={JSON.stringify([current.project.id,discussionFiles,discussionPrefill])} files={current.files} projectId={current.project.id} initial={discussionFiles} restartId={discussionPrefill?.restartId} quick={discussionPrefill?.quick} ready={boot.connection.keySet} settings={()=>setPage('settings')} task={task} opened={openCurrentRun}/>
            <DiscussionHistory key={current.project.id} projectId={current.project.id} threads={current.discussions??[]} files={current.files} open={openRun} refresh={refreshProject} task={task}/>
          </>}
          {runId&&!detail&&<p className="research-loading" role="status">{t("正在打开讨论…")}</p>}
          {detail&&page==='discussion'&&<>
            <PreviousRounds detail={detail} projectId={current.project.id} task={task} refresh={()=>void refreshRun()} restart={round=>startDiscussion(round.fileIds,{question:round.question,restartId:round.id})}/>
            <Discussion key={detail.run.id} research detail={detail} materials={current.files} task={task} live={live} refresh={()=>{void refreshProject();void refreshRun();}} showRef={showRef} go={next=>{if(next==='reports')setPage('reports');}}/>
            {detail.run.report&&['completed','cancelled'].includes(detail.run.status)&&<div className="discussion-idea-action"><Button icon="spark" onClick={()=>{
              setIdeaFromDiscussion({id:detail.run.id,question:detail.researchQuestion??detail.run.title});setPage('ideas');
            }}>{t("记为研究想法")}</Button></div>}
            {['completed','cancelled'].includes(detail.run.status)&&<DiscussionFollowup key={detail.run.id} detail={detail} files={current.files} projectId={current.project.id} task={task} ready={boot.connection.keySet} settings={()=>setPage('settings')} opened={openCurrentRun} refresh={()=>void refreshRun()} showRef={showRef}/>}
          </>}
          {detail&&page==='reports'&&<><Button level="ghost" onClick={()=>setPage('discussion')}>{t("返回讨论")}</Button><Reports research detail={detail} task={task} refresh={()=>void refreshRun()} showRef={showRef}/></>}
        </div>}
        {page==='settings'&&<Settings value={boot.connection} update={connection=>{setUiLanguage(connection.language);setBoot(current=>current?{...current,connection}:current);}} task={task} refresh={refreshBoot}/>}
      </div>
    </main>
    {showUsage&&<Modal title={t("今日 Token 用量")} close={()=>setShowUsage(false)}>{usage?<UsageDetails usage={usage}/>:<p>{t("暂时无法读取用量。")}</p>}</Modal>}
    {current&&<ProjectSearch key={current.project.id} projectId={current.project.id} visible={searchingProject===current.project.id}
      close={()=>setSearchingProject('')} open={openSearchHit}/>}
    {help&&<Modal title={t('快速上手')} close={()=>setHelp(false)}>
      <ol className="help-steps">{[
        ['建立研究课题','用一个问题命名课题，把 PDF 或文本拖入文献库。'],
        ['文献研读','点击论文查看阅读卡。点击原文编号核实依据，或打开中英对照。'],
        ['研究工作','勾选多篇文献进行整理，选择其中 2–4 篇对比，或在知识图谱中查看共同主题。'],
        ['科研任务','在这里查看后台进度，继续翻译或重试失败的任务。'],
      ].map(([label,description])=><li key={label}><strong>{t(label)}</strong><p>{t(description)}</p></li>)}</ol>
      <div className="actions end">
        {!boot.connection.keySet&&<Button icon="gear" onClick={()=>{setHelp(false);setPage('settings');}}>{t('配置模型')}</Button>}
        <Button level="primary" onClick={()=>{setHelp(false);if(current)setPage('library');else setEditing('create');}}>{t(current?'前往文献库':'建立研究课题')}</Button>
      </div>
    </Modal>}
    {editing&&<ProjectForm projects={projects} project={editing==='create'?undefined:editing} close={()=>setEditing(null)} save={saveProject}/>}
    {source&&<SourceDialog source={source} close={()=>{sourceRequest.current++;setSource(null);}} preview={showPreview} openWeb={()=>void task(()=>api('file.openWebSource',{projectId:source.projectId,id:source.file.id}))}/>}
    {preview&&<Modal title={preview.title} close={()=>setPreview(null)}>{page==='comparison'&&<Button icon="arrow" onClick={()=>setPreview(null)}>{t("返回对比矩阵")}</Button>}<div className="preview"><div><img src={preview.src} alt={preview.title}/>{preview.mark&&<span className="preview-mark" style={preview.mark} aria-label={t("引用位置")}/>}</div></div></Modal>}
    {toast&&<div role={toast.type==='error'?'alert':'status'} className={'toast '+toast.type}><Icon name={toast.type==='error'?'alert':'check'}/><span>{t(toast.text)}</span><Button icon="x" level="ghost" aria-label={t("关闭提示")} onClick={()=>setToast(null)}/></div>}
  </div>;
}

function UsageDetails({usage}:{usage:TodayUsage}) {
  const labels={summary:'论文总结',translation:'双语翻译',discussion:'文献讨论',comparison:'文献对比',other:'模型测试与其他'};
  const format=(number:number)=>number.toLocaleString(uiLanguage());
  return <section className="research-usage-detail">
    <p className="muted">{usage.id}{' '+t("· 按电脑本地时间统计模型返回的用量")}</p>
    <p className="research-usage-total"><strong>{format(usage.total)}</strong> Token</p>
    <dl>{Object.entries(labels).map(([key,label])=><div key={key}><dt>{t(label)}</dt><dd>{format(usage.byKind[key as keyof typeof labels])}</dd></div>)}</dl>
    {usage.splitReported>0&&<p>{t("已报告的明细 · 输入")+' '}{format(usage.prompt)}{' '+t("· 输出")+' '}{format(usage.completion)}</p>}
    <p className="muted">{usage.reported}{' '+t("次返回用量")}{usage.unreported>0?' · '+usage.unreported+' '+t("次未返回用量，实际消耗可能更高"):''}</p>
  </section>;
}

function ProjectForm({projects,project,close,save}:{projects:Project[];project?:Project;close:()=>void;save:(data:{title:string;description?:string})=>Promise<unknown>|undefined}) {
  const [title,setTitle]=useState(project?.title??'');
  const [description,setDescription]=useState('');
  const saving=useRef(false);
  const [busy,setBusy]=useState(false);
  const titleChanged=title.trim()!==project?.title;
  const duplicate=Boolean(title.trim()&&titleChanged&&projects.some(item=>item.id!==project?.id&&titleKey(item.title)===titleKey(title)));
  const disabled=busy||!title.trim()||!titleChanged||duplicate;
  return <Modal title={project?t("重命名课题"):t("新建研究课题")} close={()=>{if(!saving.current)close();}}>
    <form onSubmit={async event=>{
      event.preventDefault();
      if(disabled||saving.current)return;
      saving.current=true;
      setBusy(true);
      try{await save(project?{title}:{title,description});}
      finally{saving.current=false;setBusy(false);}
    }}>
      {project?.createdAt&&<p className="muted">{t("创建于")+' '}{date(project.createdAt)}</p>}
      <Field name={t("课题名称")}><input autoFocus required maxLength={100} value={title} disabled={busy} aria-invalid={duplicate||undefined}
        aria-describedby={duplicate?'project-name-error':undefined} onChange={event=>setTitle(event.target.value)} placeholder={t("例如：临床智能体的评测方法")}/></Field>
      {duplicate&&<p id="project-name-error" className="notice" role="alert">{t("已有同名课题。可以在名称中写明研究对象或问题。")}</p>}
      {!project&&<Field name={t("研究问题（选填）")}><textarea rows={3} value={description} disabled={busy} maxLength={5000} onChange={event=>setDescription(event.target.value)}/></Field>}
      <div className="actions end"><Button disabled={busy} onClick={close}>{t("取消")}</Button><Button level="primary" type="submit" disabled={disabled}>{project?t("保存名称"):t("创建课题")}</Button></div>
    </form>
  </Modal>;
}

createRoot(document.getElementById('root')!).render(<App/>);
