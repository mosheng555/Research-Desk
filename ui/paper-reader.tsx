import { useState, useEffect } from 'react';
import { t, sourceLocation } from './i18n';
import { Button, Empty, Field, Plain, SummaryInline, type Task } from './common';
import { summaryMarkup } from '../core/markdown.mjs';
import { Icon } from './icons';
import { PdfReader } from './pdf-reader';
import { statuses, summaryLabels, type Paper } from './library-tools';
import { api, type Material, type SummaryStatus, type PaperSummary, type SummaryCardData, type FindingReview } from './types';

type ReaderProps={file:Material;paper:Paper;summary?:SummaryStatus;projectId:string;task:Task;metadata:(id:string,patch:Partial<Paper>)=>Promise<void>;reload:()=>Promise<void>;close:()=>void;showRef:(id:string,direct?:boolean)=>void;ready:boolean;settings:()=>void;translation:boolean;openTranslation:()=>void;discuss:()=>void};
export function Reader({file,paper,summary,projectId,task,metadata,reload,close,showRef,ready,settings,translation,openTranslation,discuss}:ReaderProps){
  const [citation,setCitation]=useState(paper.citation);
  const [reason,setReason]=useState(paper.reason);
  const [draftStatus,setDraftStatus]=useState<string>();
  const state=draftStatus??paper.status;
  const pdf=file.extension==='.pdf';
  return <><div hidden={translation}><section className="card lit-reader-head"><Button icon="folder" level="ghost" onClick={close}>{t("返回文献列表")}</Button><h1>{file.name}</h1><div className="actions lit-paper-actions">{pdf&&<Button level="primary" icon="book" onClick={openTranslation}>{t("打开中英对照")}</Button>}<Button icon="forum" disabled={!file.count} onClick={discuss}>{t("讨论这篇论文")}</Button></div>
    <details><summary>{t("题录与阅读状态 ·")+' '}{t(paper.status)}</summary><Field name={t("题录（作者、年份、DOI）")}><input maxLength={500} value={citation} onChange={e=>setCitation(e.target.value)}/></Field><Field name={t("为什么收录这篇论文")}><input maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></Field><div className="actions"><select value={state} aria-label={t("阅读状态")} onChange={e=>setDraftStatus(e.target.value)}>{statuses.map(s=><option key={s} value={s}>{t(s)}</option>)}</select><Button onClick={()=>void task(()=>metadata(file.id,{status:state,reason,citation}),t("文献信息已保存"))}>{t("保存文献信息")}</Button></div></details></section>
    {pdf?<SummaryCard file={file} projectId={projectId} status={summary} task={task} showRef={showRef} ready={ready} settings={settings} reload={reload}/>:
      <TextReader {...{projectId,file,paper,task,metadata}}/>}</div>
    <div hidden={!translation}>
    {pdf&&<PdfReader projectId={projectId} fileId={file.id} ready={ready} active={translation} settings={settings} task={task}/>}
    </div></>;
}

function TextReader({projectId,file,paper,task,metadata}:Pick<ReaderProps,'projectId'|'file'|'paper'|'task'|'metadata'>){
  const [excerpt,setExcerpt]=useState<{text:string;location:string}|null>(null);
  const [pending,setPending]=useState(true);
  const position=paper.position;
  useEffect(()=>{
    if(!file.count)return;
    let active=true;
    setPending(true);
    void task(()=>api<{text:string;location:string}>('research.read',{projectId,fileId:file.id,chunkId:file.id+':'+position}))
      .then(result=>{if(active){setExcerpt(result??null);setPending(false);}});
    return ()=>{active=false;};
  },[projectId,file.id,file.count,position,task]);
  const move=(step:number)=>void task(()=>metadata(file.id,{position:position+step}));
  if(!file.count)return <Empty title={t('未提取到可阅读的原文')}/>;
  return <section className="card text-reader">
    <div className="row">
      <Button disabled={pending||position<=1} onClick={()=>move(-1)}>{t('上一段')}</Button>
      <span>{t('原文片段')} {position} / {file.count}</span>
      <Button disabled={pending||position>=file.count} onClick={()=>move(1)}>{t('下一段')}</Button>
    </div>
    {pending?<p role="status">{t('正在读取…')}</p>:excerpt?<><small>{sourceLocation(excerpt.location)}</small><p className="lit-original">{excerpt.text}</p></>:<Empty title={t('未提取到可阅读的原文')}/>}
  </section>;
}

function SummaryCard({file,projectId,status,task,showRef,ready,settings,reload}:{file:Material;projectId:string;status?:SummaryStatus;task:Task;showRef:(id:string,direct?:boolean)=>void;ready:boolean;settings:()=>void;reload:()=>Promise<void>}){
  const [summary,setSummary]=useState<PaperSummary|null>(null);
  const [pending,setPending]=useState(false);
  useEffect(()=>{
    let active=true;
    if(status)void task(async()=>{
      const result=await api<PaperSummary|null>('research.summary',{projectId,fileId:file.id});
      if(active)setSummary(result);
    });
    return ()=>{active=false;};
  },[file.id,projectId,status?.updatedAt,status?.status,task]);
  const state=status?.status??summary?.status;
  const request=(regenerate=false)=>{
    setPending(true);
    void task(()=>api('research.summary.request',{projectId,fileId:file.id,regenerate})).finally(()=>setPending(false));
  };
  return <section className="card lit-summary">
    <header><Icon name="spark"/><h2>{t("AI 论文阅读卡")}</h2>{state&&<span className="pill">{t(summaryLabels[state])}</span>}</header>
    {!file.count?<p className="muted">{t("检测不到可提取的原文。可导入带文字层的 PDF。")}</p>:
      state==='running'?<p role="status">{t("正在分析研究问题、方法、发现与局限。你可以继续阅读原文。")}</p>:
      state==='queued'?<div className="actions">{ready?<p role="status">{t("已排入总结队列。")}</p>:<><p>{t("配置模型后，这篇论文会自动开始总结。")}</p><Button icon="gear" onClick={settings}>{t("配置模型")}</Button></>}</div>:
      state==='ready'&&summary?.status==='ready'?<>
        <p className="muted">{summary.partial?t("根据代表性抽样片段生成，部分内容可能未覆盖。"):t("根据已提取原文生成。")}{' '+t("共参考")+' '}{summary.sourceCount} / {summary.totalCount}{' '+t("个片段。")}</p>
        {summary.card?<ReadingCard card={summary.card} showRef={showRef}
          finding={(index)=><FindingCheck key={summary.updatedAt+':'+index} {...{projectId,ready,settings,task,showRef,index}}
            fileId={file.id} saved={summary.findingReviews?.[index]}/>}/>:<>
          <div className="actions"><Button level="primary" icon="spark" disabled={pending} onClick={ready?()=>request():settings}>{t("生成新版阅读卡")}</Button></div>
          <details><summary>{t("查看以往的长篇总结")}</summary><Plain value={summaryMarkup(summary.text??'')}/>
            <div className="actions">{summary.refs?.map(ref=><Button key={ref} icon="link" onClick={()=>showRef(ref)}>{t("原文片段")+' '}{ref.split(':').at(-1)}</Button>)}</div>
          </details>
        </>}
        {summary.card&&!summary.card.design&&<div className="actions"><Button icon="spark" disabled={pending} onClick={ready?()=>request():settings}>{t("补全深读模块")}</Button>{summary.error&&<span role="alert">{summary.error}</span>}</div>}
        <div className="actions"><Button icon="sync" disabled={pending} onClick={()=>request(true)}>{t("重新生成阅读卡")}</Button><Button icon="download" onClick={()=>void task(()=>api('research.summary.export',{projectId,fileId:file.id}))}>{t("导出 Markdown")}</Button></div>
      </>:state==='ready'?<p role="status">{t("正在载入总结…")}</p>:
      <div className="actions">{state==='failed'&&<p role="status">{summary?.error||t("总结中断，请重试。")}</p>}<Button icon={ready?'spark':'gear'} disabled={pending} onClick={ready?()=>request():settings}>{ready?(state==='failed'?t("重新生成"):t("生成论文总结")):t("配置模型")}</Button></div>}
    {state!=='ready'&&summary?.legacy&&<details><summary>{t("查看以往的长篇总结")}</summary><Plain value={summaryMarkup(summary.legacy)}/></details>}
  </section>;
}

function ReadingCard({card,showRef,finding}:{card:SummaryCardData;showRef:(id:string)=>void;finding:(index:number)=>React.ReactNode}){
  const sections=[['question','研究问题'],['method','方法与数据'],['findings','主要发现'],['limits','局限与待核问题'],['design','实验设计与对照'],['metrics','指标与关键数字'],['reproduce','复现条件'],['followup','值得追问的问题']] as const;
  const [section,setSection]=useState('');
  const available=sections.filter(([key])=>card[key]!==undefined);
  return <>
    <p className="lit-abstract"><SummaryInline value={card.overview}/></p>
    {card.topics.length>0&&<div className="lit-topic-tags">{card.topics.map(topic=><Button key={topic.label} level="ghost" onClick={()=>showRef(topic.ref)}><SummaryInline value={topic.label}/></Button>)}</div>}
    <nav className="lit-depth-nav" aria-label={t("阅读卡目录")}>
      {available.map(([key,label])=><button key={key} aria-current={section===key?'location':undefined} onClick={()=>{
        setSection(key);document.getElementById('reading-section-'+key)?.scrollIntoView({block:'start'});
      }}>{t(label)}</button>)}
    </nav>
    <div className={'lit-summary-grid'+(card.method.some(step=>step.text.length>160)?' long-method':'')}>{available.map(([key,label],number)=><section id={'reading-section-'+key} key={key} className={section===key?'reading-selected':''}>
      <h3><small>{String(number+1).padStart(2,'0')}</small>{t(label)}</h3>
      {card[key]?.length?<ul>{card[key]!.map((point,index)=><li key={index}>
        <p><SummaryInline value={point.text}/> {point.ref&&<button className="lit-inline-ref" title={t("查看原文")} onClick={()=>showRef(point.ref!)}><Icon name="link"/>{t("原文")+' '}{point.ref.split(':').at(-1)}</button>}</p>
        {key==='findings'&&finding(index)}
      </li>)}</ul>:<p className="muted">{t("当前材料未提供足够信息。")}</p>}
    </section>)}</div>
  </>;
}

function FindingCheck({projectId,fileId,index,saved,ready,settings,task,showRef}:{
  projectId:string;fileId:string;index:number;saved?:FindingReview|null;ready:boolean;settings:()=>void;task:Task;showRef:(id:string,direct?:boolean,quote?:string)=>void;
}){
  const [latest,setLatest]=useState<FindingReview|null>(null);
  const [busy,setBusy]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const value=latest??saved;
  async function run(){
    if(!ready){settings();return;}
    setBusy(true);
    const result=await task(()=>api<FindingReview>('research.summary.finding.review',{projectId,fileId,index}));
    if(result){setLatest(result);setExpanded(true);}
    setBusy(false);
  }
  const fields=[['dataset','数据集'],['baseline','对照与基线'],['metric','指标与数值'],['statistics','统计检验']] as const;
  return <div className="reading-finding-check">
    <div className="actions">
      <Button level="ghost" icon="search" disabled={busy} onClick={()=>void run()}>{busy?t("正在核对原文…"):value?t("重新核实"):t("核实这条结论")}</Button>
      {value&&<Button level="ghost" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{value.verdict} · {expanded?t("收起"):t("查看")}</Button>}
    </div>
    {expanded&&value&&<div className="finding-review-result">
      <p><SummaryInline value={value.finding}/></p>
      <dl className="idea-details">{fields.map(([key,label])=><div key={key}><dt>{t(label)}</dt><dd>{value[key]?<SummaryInline value={value[key]}/>:t("本次未找到明确依据")}</dd></div>)}</dl>
      <small className="muted">{t('检索 {scanned} 个原文片段，核对其中 {sampled} 个。',{scanned:value.scanned,sampled:value.sampled})}</small>
      {value.sources.map((item,index)=><div key={item.ref+index}><blockquote>{item.quote}</blockquote>
        <Button level="ghost" icon="eye" onClick={()=>showRef(item.ref,true,item.quote)}>{t("查看 PDF 原文")}</Button></div>)}
    </div>}
  </div>;
}

