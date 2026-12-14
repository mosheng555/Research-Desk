import { t } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GraphIdeaEvidence, explorationModes } from './graph-explorer';
import { Button, Empty, Field, Modal, PageTitle, Pill, Plain, type Task } from './common';
import { api, date, type ComparisonDimension, type GraphExploration, type GraphIdea, type IdeaFields, type IdeaStatus, type IdeaToolsData, type IdeaVerification, type Knowledge, type Material, type PaperComparison, type ResearchIdea } from './types';
import { ExperimentText, IdeaWorkbench } from './idea-workbench';
import { ComparisonCombination } from './comparison-combination';
import { ClaimGraph } from './research-workspace';

const dimensions:Record<ComparisonDimension,string>={
  question:'研究问题',method:'方法',dataset:'数据与实验条件',baseline:'对照与基线',metrics:'指标与主要发现',limits:'局限',
};
const verdicts={
  comparable:{title:'可直接比较',tone:'positive'},
  conditional:{title:'需要满足比较条件',tone:'warn'},
  insufficient:{title:'当前资料不足',tone:'neutral'},
} as const;
const statuses:IdeaStatus[]=['待探索','验证中','已复盘'];
const fields=[
  {key:'basis',label:'已有依据',placeholder:'哪些论文或观测支持这个问题？',limit:1600},
  {key:'hypothesis',label:'待验证假设',placeholder:'什么条件下，预期会发生什么变化？',limit:1600},
  {key:'experiment',label:'最小实验',placeholder:'记录数据、对照组和可执行的验证步骤',limit:2400},
  {key:'criterion',label:'判断标准',placeholder:'什么结果会支持或推翻假设？',limit:1600},
] as const;
type Draft = Omit<ResearchIdea,'id'|'createdAt'|'updatedAt'> & {id?:string;updatedAt?:string};
const blank:Draft={title:'',basis:'',hypothesis:'',experiment:'',criterion:'',status:'待探索',source:null};
const emptyVerification:IdeaVerification={support:'',supportRef:'',challenge:'',challengeRef:'',firstTest:'',stop:''};
type Study = {comparisons:PaperComparison[];ideas:ResearchIdea[];running:boolean};
type Props = {
  projectId:string;files:Material[];page:'comparison'|'ideas'|null;selectedIds:string[];ready:boolean;task:Task;
  requestedComparison:string;clearRequestedComparison:()=>void;showTasks:()=>void;requestedIdea:string;clearRequestedIdea:()=>void;
  graphIdeasOnly:boolean;onIdeaFilter:(onlyGraph:boolean)=>void;
  settings:()=>void;library:()=>void;showComparison:()=>void;showIdeas:()=>void;showRef:(id:string,direct?:boolean)=>void;openDiscussion:(id:string)=>void;
  ideaFromDiscussion:{id:string;question:string}|null;clearDiscussionDraft:()=>void;
  changeSelection:(ids:string[])=>void;discussCombination:(ids:string[],question:string)=>void;
};

export function ResearchStudio({projectId,files,page,selectedIds,changeSelection,requestedComparison,clearRequestedComparison,showTasks,ready,task,settings,library,showComparison,showIdeas,showRef,openDiscussion,ideaFromDiscussion,clearDiscussionDraft,requestedIdea,clearRequestedIdea,graphIdeasOnly,onIdeaFilter,discussCombination}:Props){
  const [study,setStudy]=useState<Study|null>(null);
  const [loading,setLoading]=useState(true);
  const [focus,setFocus]=useState<string|null>(null);
  const [fileFilter,setFileFilter]=useState('');
  const [budget,setBudget]=useState(10600);
  const [comparisonId,setComparisonId]=useState('');
  const [running,setRunning]=useState(false);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [knowledge,setKnowledge]=useState<Knowledge|null>(null);
  const [tools,setTools]=useState<IdeaToolsData>({settings:[],impacts:[],suggestions:{},sources:{}});
  const [expandedSources,setExpandedSources]=useState<Record<string,boolean>>({});
  const [expandedIdea,setExpandedIdea]=useState('');
  const [claimsOpen,setClaimsOpen]=useState(false);
  const [combinationOpen,setCombinationOpen]=useState(false);
  const tableScroll=useRef(new Map<string,number>());
  const available=files.filter(file=>!file.deleted);
  const selected=selectedIds.flatMap(id=>available.filter(file=>file.id===id&&file.count>0));
  const comparisons=study?.comparisons??[];
  const current=comparisons.find(item=>item.id===comparisonId)??comparisons[0];
  const isRunning=running||Boolean(study?.running);
  const currentPapers=current?.papers.flatMap(paper=>available.filter(file=>file.id===paper.fileId&&file.count>0))??[];
  const useHistory=selected.length<2||Boolean(current&&selected.length===current.papers.length&&
    selected.every(file=>current.papers.some(paper=>paper.fileId===file.id)));
  const combinationPapers=selected.length>=2?selected:currentPapers;
  const combinationComparisonId=useHistory?current?.id:undefined;

  async function refresh(){setStudy(await api<Study>('research.studio',{projectId}));}
  function load(){
    setLoading(true);
    void task(refresh).finally(()=>setLoading(false));
  }
  const active=page!==null;
  useEffect(()=>{
    if(!active)return;
    load();
    return window.council.subscribe(event=>{if(event.studioProjectId===projectId)void task(refresh);});
  },[active,task,projectId]);
  useEffect(()=>{
    if(ideaFromDiscussion){
      setDraft({...blank,title:ideaFromDiscussion.question.slice(0,120),source:{type:'discussion',id:ideaFromDiscussion.id}});
      clearDiscussionDraft();
    }
  },[ideaFromDiscussion,clearDiscussionDraft]);
  useEffect(()=>{
    if(requestedComparison){setComparisonId(requestedComparison);clearRequestedComparison();}
  },[requestedComparison,clearRequestedComparison]);
  const targetReady=Boolean(study?.ideas.some(idea=>idea.id===requestedIdea));
  useEffect(()=>{
    if(page==='ideas'&&targetReady){
      setExpandedIdea(requestedIdea);
      document.getElementById('research-idea-'+requestedIdea)?.scrollIntoView({block:'nearest'});
      clearRequestedIdea();
    }
  },[page,targetReady,requestedIdea,clearRequestedIdea]);
  async function refreshKnowledge(){setKnowledge(await api<Knowledge>('research.knowledge',{projectId}));}
  useEffect(()=>{
    if(page!=='ideas')return;
    void task(refreshKnowledge);
    let active=true;
    const loadTools=()=>void task(async()=>{
      const data=await api<IdeaToolsData>('research.idea.tools',{projectId});
      if(active)setTools(data);
    });
    loadTools();
    const off=window.council.subscribe(event=>{
      if(event.summaryProjectId===projectId)void task(refreshKnowledge);
      if(event.ideaProjectId===projectId)loadTools();
    });
    return ()=>{active=false;off();};
  },[page,projectId,task]);

  function compare(){
    if(!ready){settings();return;}
    setRunning(true);
    void task(async()=>{
      const result=await api<PaperComparison|null>('research.compare',{projectId,fileIds:selected.map(file=>file.id),focus:focus??'',budget});
      if(!result)return null;
      setStudy(old=>old?{...old,comparisons:[result,...old.comparisons.filter(item=>item.id!==result.id)]}:old);
      setComparisonId(result.id);
      return result;
    },t("对比已保存")).finally(()=>setRunning(false));
  }
  function draftFromComparison(source:PaperComparison,index?:number){
    const suggestion=index===undefined?null:source.suggestions[index];
    const values=suggestion?{title:suggestion.title,basis:suggestion.basis,hypothesis:suggestion.hypothesis,experiment:suggestion.experiment,criterion:suggestion.criterion}:{};
    setDraft({...blank,...values,source:{type:'comparison',id:source.id,suggestion:index}});
  }
  function draftFromCombination(record:GraphExploration,idea:GraphIdea){
    const basis=[idea.basis,idea.bridge,idea.handoff?.inputs,idea.handoff?.assumptions,idea.handoff?.conflicts].filter(Boolean).join('\n\n');
    setDraft({...blank,title:idea.title,basis:basis.slice(0,1600),hypothesis:idea.hypothesis??idea.bridge??'',experiment:idea.experiment,
      criterion:idea.criterion,source:{type:'graph',id:record.id,suggestion:0}});
  }
  function saveIdea(idea:ResearchIdea){
    setStudy(old=>old?{...old,ideas:[idea,...old.ideas.filter(item=>item.id!==idea.id)]}:old);
    setDraft(null);
    setExpandedIdea(idea.id);
    showIdeas();
  }
  function openComparison(id:string){
    setComparisonId(id);
    showComparison();
  }
  function openSource(idea:ResearchIdea){
    if(idea.source?.type==='comparison')openComparison(idea.source.id);
    if(idea.source?.type==='discussion')openDiscussion(idea.source.id);
  }

  if(!page)return null;
  const ideas=(study?.ideas??[]).filter(idea=>!graphIdeasOnly||idea.source?.type==='graph');
  return <div className="lit research-studio">
    {page==='comparison'?<PageTitle title={t("文献对比")} subtitle={t("逐篇核对方法、实验条件与结果，再判断哪些发现可比较")}><Button icon="history" onClick={showTasks}>{t("查看任务")}</Button><Button icon="folder" onClick={library}>{t("返回文献库")}</Button></PageTitle>:
      <PageTitle title={t("研究想法")} subtitle={t("记录假设、最小实验和判断标准")}><Button level="primary" icon="plus" disabled={!study} onClick={()=>setDraft({...blank})}>{t("新建想法")}</Button></PageTitle>}
    {!study&&(loading?<p role="status" className="research-loading">{t("正在读取课题记录…")}</p>:
      <Empty title={t("课题记录暂时无法读取")}><Button onClick={load}>{t("重新读取")}</Button></Empty>)}
    {study&&page==='comparison'&&<>
      <form className="card compare-start" onSubmit={event=>{event.preventDefault();if(!isRunning&&selected.length>=2)compare();}}>
        <div className="lit-tools"><h2>{t("选择文献")+' '}<small>{selected.length} / 4</small></h2>
          <input aria-label={t("按文件名筛选对比文献")} placeholder={t("按文件名搜索")} value={fileFilter} onChange={event=>setFileFilter(event.target.value)}/></div>
        <div className="lit-checklist">{available.filter(file=>file.count>0&&file.name.toLowerCase().includes(fileFilter.trim().toLowerCase())).map(file=>{
          const checked=selectedIds.includes(file.id);
          return <label key={file.id}><input type="checkbox" checked={checked} disabled={isRunning||!checked&&selected.length>=4}
            onChange={event=>changeSelection(event.target.checked?[...selected.map(item=>item.id),file.id]:selectedIds.filter(id=>id!==file.id))}/>
            <span>{file.name}</span></label>;
        })}</div>
        {selected.length<2&&<p className="muted">{t("选择 2–4 篇带原文的论文。")}{available.filter(file=>file.count>0).length<2&&t("可从文献库导入。")}</p>}
        <Field name={t("对比重点（可选）")}><input maxLength={240} value={focus??''} disabled={isRunning} placeholder={t("例如：关注不同数据集上的泛化表现")} onChange={event=>setFocus(event.target.value)}/></Field>
        <details className="comparison-sources"><summary>{t("输出预算")}</summary>
          <Field name={t("本任务最多输出 Token")} hint={t("两轮共用额度，输入用量以模型报告为准")}><input type="number" min={6000} max={40000} value={budget} disabled={isRunning} onChange={event=>setBudget(Number(event.target.value))} required/></Field>
        </details>
        <div className="compare-start-footer">
          {isRunning&&<span className="muted" role="status">{t("正在分析原文。可切换页面，结果会保存到对比记录。")}</span>}
          <Button type="submit" level="primary" icon="spark" disabled={isRunning||selected.length<2}>{isRunning?t("正在生成对比…"):ready?t("生成对比表"):t("配置模型后生成")}</Button>
        </div>
      </form>
      {current&&<details className="card compact-disclosure"><summary>{t("历史对比")}</summary><div className="actions">
        <select aria-label={t("选择对比记录")} value={current.id} onChange={event=>{
          const id=event.target.value;
          setComparisonId(id);
          changeSelection(comparisons.find(item=>item.id===id)?.papers.map(paper=>paper.fileId)??[]);
        }}>
          {comparisons.map(result=><option key={result.id} value={result.id}>{date(result.createdAt)} · {result.focus||result.papers[0].name}</option>)}
        </select>
        <Button disabled={currentPapers.length<2||isRunning} onClick={()=>changeSelection(currentPapers.map(file=>file.id))}>{t("使用这组论文")}</Button>
        </div></details>}
      {current&&<section className="card comparison-result">
        <h2>{t("对比矩阵")}</h2>
        {current.focus&&<p className="comparison-focus">{t("对比重点 ·")+' '}{current.focus}</p>}
        <ComparisonResult value={current} files={available} showRef={showRef} openSources={expandedSources}
          toggleSource={(key,open)=>setExpandedSources(old=>old[key]===open?old:{...old,[key]:open})}
          tableScroll={tableScroll.current.get(current.id)??0}
          onTableScroll={offset=>tableScroll.current.set(current.id,offset)}/>
      </section>}
      {combinationPapers.length>=2&&<details className="card compact-disclosure" onToggle={event=>{if(event.currentTarget.open)setCombinationOpen(true);}}>
        <summary>{t('分析结合点')}</summary>
        {combinationOpen&&<ComparisonCombination key={(combinationComparisonId??'selection')+':'+combinationPapers.map(file=>file.id).join(',')}
          {...{projectId,ready,task,settings,showRef}} papers={combinationPapers} files={available} comparisonId={combinationComparisonId}
          initialFocus={(useHistory?current?.focus:focus)??''} save={draftFromCombination} discuss={discussCombination}/>}
      </details>}
      {current&&<details className="card comparison-ideas compact-disclosure"><summary>{t('待验证的研究想法')}{current.suggestions.length>0?' · '+current.suggestions.length:''}</summary>
        <div className="lit-tools"><h2>{t("待验证的研究想法")}</h2><Button icon="plus" onClick={()=>draftFromComparison(current)}>{t("记录自己的想法")}</Button></div>
        {current.suggestions.length?<div className="idea-grid">{current.suggestions.map((idea,index)=><article className="idea-card" key={index}>
          <h3>{idea.title}</h3><IdeaDetails idea={idea}/>
          <SourceLinks value={current} refs={idea.refs} files={available} named showRef={showRef}/>
          <Button icon="plus" level="primary" onClick={()=>draftFromComparison(current,index)}>{t("保存为研究想法")}</Button>
        </article>)}</div>:<p className="muted">{t("当前结果没有可关联到多篇原文的候选想法。")}</p>}
      </details>}
    </>}
    {study&&page==='ideas'&&<>
      <label className="research-check idea-filter"><input type="checkbox" checked={graphIdeasOnly}
        onChange={event=>onIdeaFilter(event.target.checked)}/>{t('只看图谱线索')}</label>
      {ideas.length?<div className="saved-ideas">{ideas.map(idea=>{
      const source=idea.source;
      const origin=source?.type==='comparison'?comparisons.find(item=>item.id===source.id):null;
      const suggestion=idea.source?.type==='comparison'&&idea.source.suggestion!==undefined?origin?.suggestions[idea.source.suggestion]:null;
      const workbench=tools.settings.find(item=>item.id===idea.id);
      const expanded=expandedIdea===idea.id;
      return <article className="card idea-card" key={idea.id} id={'research-idea-'+idea.id}>
        <button className="saved-idea-toggle" type="button" aria-expanded={expanded} aria-controls={'idea-body-'+idea.id}
          onClick={()=>setExpandedIdea(expanded?'':idea.id)}>
          <strong>{idea.title}</strong><Pill tone={idea.status==='验证中'?'warn':idea.status==='已复盘'?'positive':'neutral'}>{t(idea.status)}</Pill>
        </button>
        {expanded&&<div id={'idea-body-'+idea.id} className="saved-idea-body">
        {idea.question&&<p className="muted idea-question">{idea.question}</p>}
        {idea.hypothesis&&<div className="idea-hypothesis"><strong>{t("待验证假设")}</strong><Plain value={idea.hypothesis}/></div>}
        <IdeaVerificationCard {...{idea,showRef}} files={available} edit={()=>setDraft(idea)}/>
        <IdeaWorkbench {...{projectId,idea,ready,task,showRef,settings}} state={workbench} impacts={tools.impacts}
          queryHint={tools.suggestions[idea.id]} sourceFiles={tools.sources[idea.id]??[]} files={available} edit={()=>setDraft(idea)}/>
        <details className="graph-evidence"><summary>{t("已有依据、最小实验和判断标准")}</summary><IdeaDetails idea={idea} omitHypothesis/></details>
        {origin&&suggestion&&<SourceLinks value={origin} refs={suggestion.refs} files={available} named showRef={showRef}/>}
        {idea.source?.type==='graph'&&<GraphIdeaOrigin projectId={projectId} source={idea.source} files={available} task={task} showRef={showRef}/>}
        {source?.type==='papers'&&<details className="graph-evidence"><summary>{t("论文出处")}</summary>
          {source.fileIds.map(fileId=>{
            const file=available.find(item=>item.id===fileId);
            const ref=source.refs.find(item=>item.startsWith(fileId+':'));
            return <div key={fileId}>{file?.name??t("已移除文献")} {file&&ref&&<Button level="ghost" icon="eye" onClick={()=>showRef(ref)}>{t("查看原文")}</Button>}</div>;
          })}
        </details>}
        {!workbench?.trackingSince&&knowledge?.signals.filter(signal=>signal.ideaId===idea.id).map(signal=><section key={signal.fileId} className="idea-signal">
          <h3>{t("新文献线索")}</h3><p>{signal.name}</p><p>{signal.text}</p>
          <small className="muted">{t("匹配词")+' '}{signal.terms.join('、')}</small>
          <div className="actions"><Button icon="eye" onClick={()=>showRef(signal.ref)}>{t("核对原文")}</Button>
            <Button level="ghost" onClick={()=>void task(async()=>{await api('research.signal.dismiss',{projectId,ideaId:idea.id,fileId:signal.fileId});await refreshKnowledge();})}>{t("标记已查看")}</Button></div>
        </section>)}
        <div className="idea-card-foot"><small className="muted">{t("更新于")+' '}{date(idea.updatedAt)}</small><div className="actions">
          {(source?.type==='comparison'||source?.type==='discussion')&&<Button icon="link" onClick={()=>openSource(idea)}>{source.type==='comparison'?t("查看原对比"):t("查看原讨论")}</Button>}
          <Button onClick={()=>setDraft(idea)}>{t("编辑")}</Button>
        </div></div>
        </div>}
      </article>;
      })}</div>:<Empty icon="spark" title={graphIdeasOnly?t('还没有加入验证的线索'):t('还没有研究想法')}/>}
      <details className="card compact-disclosure" onToggle={event=>{if(event.currentTarget.open)setClaimsOpen(true);}}>
        <summary>{t('独立主张与证据')}</summary>
        {claimsOpen&&<ClaimGraph {...{projectId,comparisons,task,showRef}} files={available}/>}
      </details>
    </>}
    {draft&&<IdeaEditor key={draft.id??'new'} projectId={projectId} draft={draft} files={available} task={task} close={()=>setDraft(null)} saved={saveIdea}/>}
  </div>;
}

function GraphIdeaOrigin({projectId,source,files,task,showRef}:{
  projectId:string;source:{id:string;suggestion:number};files:Material[];task:Task;showRef:(id:string)=>void;
}){
  const [record,setRecord]=useState<GraphExploration|null>(null);
  const idea=record?.ideas[source.suggestion];
  return <details className="graph-evidence" onToggle={event=>{
    if(event.currentTarget.open&&!record)void task(async()=>setRecord(await api<GraphExploration>('research.graph.exploration',{projectId,id:source.id})));
  }}><summary>{t("想法来源与原文")}</summary>
    {record&&idea&&<>
      <p>{record.mode==='combine'?t("结合分析"):t(explorationModes[record.mode])} · {record.labels.join(' / ')}</p>
      {idea.gap&&<p>{t("待核对的空白")+' '}{idea.gap}</p>}
      {idea.search&&<p>{t("查新检索词")+' '}{idea.search}</p>}
      {idea.strongestCounter&&<p>{t("待核对的质疑")+' '}{idea.strongestCounter}</p>}
      <GraphIdeaEvidence idea={idea} files={files} showRef={showRef}/>
    </>}
  </details>;
}

function ComparisonResult({value,files,showRef,openSources,toggleSource,tableScroll,onTableScroll}:{
  value:PaperComparison;files:Material[];showRef:(id:string,direct?:boolean)=>void;openSources:Record<string,boolean>;
  toggleSource:(key:string,open:boolean)=>void;tableScroll:number;onTableScroll:(offset:number)=>void;
}){
  const verdict=verdicts[value.assessment.verdict];
  const table=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(table.current)table.current.scrollLeft=tableScroll;},[value.id]);
  function disclosure(key:string){
    const id=value.id+':'+key;
    return {open:openSources[id]??false,toggle:(open:boolean)=>toggleSource(id,open)};
  }
  return <>
    <div className="comparison-table" role="region" tabIndex={0} aria-label={t("跨文献对比矩阵")}
      ref={table}
      onScroll={event=>onTableScroll(event.currentTarget.scrollLeft)}><table>
      <thead><tr><th scope="col">{t("对比维度")}</th>{value.papers.map(paper=><th scope="col" key={paper.fileId}>
        <strong>{files.find(file=>file.id===paper.fileId)?.name??paper.name}</strong>
        <small>{t("抽取")+' '}{paper.selected} / {paper.total}{' '+t("个原文片段")}</small>
      </th>)}</tr></thead>
      <tbody>{Object.entries(dimensions).map(([key,label])=><tr key={key}><th scope="row">{t(label)}</th>{value.papers.map(paper=>{
        const cell=paper.cells[key as ComparisonDimension];
        return <td key={paper.fileId}>{cell.text||<span className="muted">{t("当前片段资料不足")}</span>}
          <SourceLinks value={value} refs={cell.refs} files={files} showRef={showRef} {...disclosure(key+':'+paper.fileId)}/></td>;
      })}</tr>)}</tbody>
    </table></div>
    <section className="comparison-assessment">
      <div><h3>{t("结果可比性")}</h3><Pill tone={verdict.tone}>{t(verdict.title)}</Pill></div>
      {Boolean(value.supplementCount)&&<small className="muted">{t("定向补查新增")+' '}{value.supplementCount}{' '+t("个原文片段")}</small>}
      <p>{value.assessment.text}</p>
      <SourceLinks value={value} refs={value.assessment.refs} files={files} named showRef={showRef} {...disclosure('assessment')}/>
    </section>
  </>;
}

function SourceLinks({value,refs,files,named,showRef,open,toggle}:{value:PaperComparison;refs:string[];files:Material[];named?:boolean;showRef:(id:string,direct?:boolean)=>void;open?:boolean;toggle?:(open:boolean)=>void}){
  const links=value.sources.filter(source=>refs.includes(source.chunkId));
  if(!links.length)return null;
  return <details className="comparison-sources" open={open} onToggle={event=>toggle?.(event.currentTarget.open)}><summary>{t("查看原文")}</summary>
    <ul>{links.map(source=>{
      const file=files.find(file=>file.id===source.fileId);
      const name=file?.name;
      const label=(named?(name??value.papers.find(paper=>paper.fileId===source.fileId)?.name)+' · ':'')+source.location;
      return <li key={source.chunkId}>{name?<><button className="lit-link" onClick={()=>showRef(source.chunkId)}>{label}</button>
        {file?.extension==='.pdf'&&<button className="lit-link compare-pdf-preview" onClick={()=>showRef(source.chunkId,true)}>{t("预览 PDF 页")}</button>}</>:
        <span className="muted">{label}{' '+t("· 原文已移除")}</span>}</li>;
    })}</ul>
  </details>;
}

function IdeaDetails({idea,omitHypothesis=false}:{idea:IdeaFields;omitHypothesis?:boolean}){
  return <dl className="idea-details">{fields.filter(({key})=>idea[key]&&(!omitHypothesis||key!=='hypothesis')).map(({key,label})=><div key={key}><dt>{t(label)}</dt>
    <dd>{key==='experiment'?<ExperimentText value={idea[key]}/>:<Plain value={idea[key]}/>}</dd></div>)}</dl>;
}

function IdeaVerificationCard({idea,files,showRef,edit}:{idea:ResearchIdea;files:Material[];showRef:(id:string)=>void;edit:()=>void}){
  const data=idea.verification;
  const fromGraph=idea.source?.type==='graph';
  const legacyOrigin=fromGraph&&data?.support==='想法来源：两篇论文原文，尚未计入支持／反例／限定证据，请在验证页手动分类。';
  const support=legacyOrigin?'':data?.support;
  const reference=(ref:string|undefined)=>{
    const file=files.find(file=>file.id===ref?.split(':')[0]);
    return file&&ref?<Button level="ghost" icon="eye" onClick={()=>showRef(ref)}>{t("查看原文")}</Button>:null;
  };
  return <section className="idea-verification">
    <div className="lit-tools"><h3>{t("判断这个想法是否值得验证")}</h3><Button level="ghost" onClick={edit}>{t("补充验证依据")}</Button></div>
    <div className="research-fields">
      <div><h4>{t("支持它的证据")}</h4><Plain value={support||(!fromGraph?idea.basis:'')||'待补充'}/>{!legacyOrigin&&reference(data?.supportRef)}</div>
      <div><h4>{data?.challenge&&!data.challengeRef?t("待核对的质疑"):t("可能推翻它的证据")}</h4><Plain value={data?.challenge||'待补充'}/>{reference(data?.challengeRef)}</div>
    </div>
    {(data?.firstTest||data?.stop)&&<dl className="idea-details">
      {data.firstTest&&<div><dt>{t("最便宜的一次验证")}</dt><dd><ExperimentText value={data.firstTest}/></dd></div>}
      {data.stop&&<div><dt>{t("什么结果会让我放弃")}</dt><dd><Plain value={data.stop}/></dd></div>}
    </dl>}
  </section>;
}

function IdeaEditor({projectId,draft,close,saved,files,task}:{projectId:string;draft:Draft;close:()=>void;saved:(idea:ResearchIdea)=>void;files:Material[];task:Task}){
  const [value,setValue]=useState(draft);
  const [evidence,setEvidence]=useState<{id:string;fileId:string;quote:string}[]>([]);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void task(async()=>{
      const data=await api<{evidence:typeof evidence}>('research.library',{projectId});
      if(active)setEvidence(data.evidence);
    });
    return ()=>{active=false;};
  },[projectId,task]);
  const check=value.verification??emptyVerification;
  function verify(key:keyof IdeaVerification,next:string){
    setValue({...value,verification:{...check,[key]:next}});
  }
  async function submit(){
    setError('');
    setSaving(true);
    try {saved(await api<ResearchIdea>('research.idea.save',{projectId,...value}));}
    catch(problem){setError((problem instanceof Error?problem.message:String(problem)).replace(/^Error invoking remote method '[^']+': Error: /,''));}
    finally {setSaving(false);}
  }
  return <Modal title={value.id?t("编辑研究想法"):t("保存研究想法")} close={()=>{if(!saving)close();}}>
    <form className="idea-editor" onSubmit={event=>{event.preventDefault();if(!saving&&value.title.trim())void submit();}}>
      <Field name={t("想法标题")}><input autoFocus required maxLength={120} value={value.title} onChange={event=>setValue({...value,title:event.target.value})}/></Field>
      <Field name={t("验证状态")}><select value={value.status} onChange={event=>setValue({...value,status:event.target.value as IdeaStatus})}>{statuses.map(status=><option key={status} value={status}>{t(status)}</option>)}</select></Field>
      {fields.map(({key,label,limit,placeholder})=><Field name={t(label)} key={key}>
        <textarea rows={2} maxLength={limit} placeholder={t(placeholder)} value={value[key]} onChange={event=>setValue({...value,[key]:event.target.value})}/>
      </Field>)}
      <details open={Boolean(value.verification)}><summary>{t("支持证据、反证与停止条件")}</summary>
        <div className="research-fields">{([['support','supportRef','支持它的证据'],['challenge','challengeRef','可能推翻它的证据']] as const)
          .map(([key,ref,label])=><div key={key}>
            <Field name={t(label)}><textarea rows={3} maxLength={900} value={check[key]} onChange={event=>verify(key,event.target.value)}/></Field>
            <Field name={key==='support'?t("关联支持摘录"):t("关联反证摘录")}><select value={check[ref]} onChange={event=>verify(ref,event.target.value)}>
              <option value="">{t("不关联摘录")}</option>
              {check[ref]&&!evidence.some(item=>item.id===check[ref])&&<option value={check[ref]}>{t("保留已有原文关联")}</option>}
              {evidence.flatMap(item=>{
                const file=files.find(file=>file.id===item.fileId);
                return file?[<option key={item.id} value={item.id}>{file.name} · {item.quote.slice(0,90)}</option>]:[];
              })}
            </select></Field>
          </div>)}</div>
        <Field name={t("最便宜的一次验证")}><textarea rows={2} maxLength={1200} value={check.firstTest} onChange={event=>verify('firstTest',event.target.value)}/></Field>
        <Field name={t("什么结果会让我放弃")}><textarea rows={2} maxLength={900} value={check.stop} onChange={event=>verify('stop',event.target.value)}/></Field>
      </details>
      {error&&<p className="error" role="alert">{error}</p>}
      <div className="actions"><Button onClick={close} disabled={saving}>{t("取消")}</Button><Button type="submit" icon="check" level="primary" disabled={saving||!value.title.trim()}>{saving?t("正在保存…"):t("保存想法")}</Button></div>
    </form>
  </Modal>;
}
