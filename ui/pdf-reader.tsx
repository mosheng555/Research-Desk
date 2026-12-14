import { t } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Button, Empty, Field, Modal, Plain, Pill, type Task } from './common';
import { Icon } from './icons';
import { api, type PdfRegion, type TranslationJob, type TranslationStage } from './types';
import { FigureQuestion, regionStyle } from './figure-evidence';

const reviewLabels={small:'字号过小',overflow:'文字超出原段落框',missing:'此段译文待补，暂留原文',untranslated:'译文夹有英文残留，请核对',figure:'疑似图表遮挡',scan:'扫描页或缺少可译正文',fidelity:'请核对数字、术语或引用'};
type ReviewIssue={kind:keyof typeof reviewLabels;index?:number;region?:PdfRegion};
type Info = {pages:number;completed:number[];currentLayoutJob:boolean;job?:TranslationJob;stages?:TranslationStage[];review?:{page:number;issues:ReviewIssue[]}[]};
type PageView = {preview:string;mime:string};
type Segment = {source:string;text:string;region:PdfRegion;edited:boolean;kind?:string;missing?:boolean;untranslated?:boolean;checks?:string[];compact?:boolean;math?:{token:string;text:string}[]};
type Term = {source:string;target:string};
type TranslationView = PageView & {pages:number;mathFallback:boolean;legacy?:boolean;mode?:string;blocks?:Segment[];figures?:PdfRegion[];revision?:string};
type Props = {projectId:string;fileId:string;ready:boolean;active:boolean;settings:()=>void;task:Task};
const formulaText=(block:Segment,text:string)=>text.replace(/⟦M[1-9]\d*⟧/gu,
  token=>block.math?.find(item=>item.token===token)?.text??token);

function pagePreviews<T extends PageView>(){
  const ready=new Map<string,T>(), pending=new Map<string,Promise<T|null>>();
  let size=0;
  function put(key:string,value:T){
    ready.set(key,value);size+=value.preview.length;
    while(size>10_000_000||ready.size>12){
      const oldest=ready.keys().next().value!;
      size-=ready.get(oldest)!.preview.length;ready.delete(oldest);
    }
  }
  return {
    peek:(key:string)=>ready.get(key),
    get(key:string,load:()=>Promise<T|null>){
      const previous=ready.get(key);
      if(previous){ready.delete(key);ready.set(key,previous);return Promise.resolve(previous);}
      const existing=pending.get(key);
      if(existing)return existing;
      const request=load().then(result=>{if(result)put(key,result);return result;}).finally(()=>pending.delete(key));
      pending.set(key,request);
      return request;
    },
  };
}

export function PdfReader({projectId,fileId,ready,active,settings,task}:Props){
  const pageKey='research.pdfPage:'+projectId+':'+fileId;
  const [page,setPage]=useState(()=>Number(localStorage.getItem(pageKey))||1);
  const [subpage,setSubpage]=useState(1);
  const [info,setInfo]=useState<Info|null>(null);
  const [originalCache]=useState(()=>pagePreviews<PageView>());
  const [translatedCache]=useState(()=>pagePreviews<TranslationView>());
  const [visibleSource,setSource]=useState<{page:number;view:PageView|null}|null>(null);
  const [visibleTranslation,setTranslated]=useState<{page:number;subpage:number;key:string;view:TranslationView|null}|null>(null);
  const [revisions,setRevisions]=useState<Record<number,number>>({});
  const [stages,setStages]=useState<Record<number,string>>({});
  const prefetching=useRef(false);
  const infoRequest=useRef(0);
  const source=originalCache.peek(String(page))??(visibleSource?.page===page?visibleSource.view:null);
  const translationKey=(number:number,part=1)=>number+':'+part+':'+(revisions[number]??0);
  const translated=translatedCache.peek(translationKey(page,subpage))??
    (visibleTranslation?.page===page&&visibleTranslation.subpage===subpage?visibleTranslation.view:null);
  const translationCurrent=Boolean(translatedCache.peek(translationKey(page,subpage))||
    visibleTranslation?.key===translationKey(page,subpage));
  const [zoom,setZoom]=useState(100);
  const [immersive,setImmersive]=useState(false);
  const [ratio,setRatio]=useState(()=>Math.min(70,Math.max(30,Number(localStorage.getItem('desk.pdfSplit'))||50)));
  useEffect(()=>{
    if(!active){setImmersive(false);return;}
    if(!immersive)return;
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!document.querySelector('dialog[open]'))setImmersive(false);
    };
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[active,immersive]);
  function resize(value:number){
    setRatio(Math.max(30,Math.min(70,Math.round(value))));
  }
  useEffect(()=>{localStorage.setItem('desk.pdfSplit',String(ratio));},[ratio]);
  const [syncScroll,setSyncScroll]=useState(true);
  const [reading,setReading]=useState(false);
  const [busy,setBusy]=useState<{page:number;total:number}|null>(null);
  const [error,setError]=useState('');
  const [repaired,setRepaired]=useState<number|null>(null);
  const [failedPage,setFailedPage]=useState<number|null>(null);
  const [reload,setReload]=useState(0);
  const batch=useRef<{cancelled:boolean;page:number}|null>(null);
  const alive=useRef(true);
  const originalPanel=useRef<HTMLDivElement>(null);
  const translationPanel=useRef<HTMLDivElement>(null);
  const paneScroll=useRef({original:0,translation:0});
  const [segment,setSegment]=useState<number|null>(null);
  const [editing,setEditing]=useState(false);
  const [repairing,setRepairing]=useState(false);
  const [reviewTarget,setReviewTarget]=useState<ReviewIssue|null>(null);
  const [glossary,setGlossary]=useState(false);
  const [autoFigure,setAutoFigure]=useState(false);
  const [selecting,setSelecting]=useState(false);
  const [region,setRegion]=useState<PdfRegion|null>(null);
  const [drawing,setDrawing]=useState<PdfRegion|null>(null);
  const origin=useRef<[number,number]|null>(null);

  function selectPage(number:number){
    setError('');setFailedPage(null);
    paneScroll.current={original:0,translation:0};
    originalPanel.current?.scrollTo(0,0);
    translationPanel.current?.scrollTo(0,0);
    setPage(number);
    setSubpage(1);
    setSegment(null);setEditing(false);
    setReviewTarget(null);
    clearRegion();
    localStorage.setItem(pageKey,String(number));
  }
  useLayoutEffect(()=>{
    if(!active)return;
    if(originalPanel.current&&source)originalPanel.current.scrollTop=paneScroll.current.original;
    if(translationPanel.current&&translated)translationPanel.current.scrollTop=paneScroll.current.translation;
  },[active,Boolean(source),Boolean(translated)]);
  function syncPosition(side:'original'|'translation',panel:HTMLDivElement,force=false){
    const position=panel.scrollTop;
    if(!force&&paneScroll.current[side]===position)return;
    paneScroll.current[side]=position;
    if(!active||!syncScroll||!source||translated?.pages!==1||subpage!==1||!translationCurrent)return;
    const otherSide=side==='original'?'translation':'original';
    const other=side==='original'?translationPanel.current:originalPanel.current;
    const pageHeight=panel.querySelector('img')?.clientHeight??0;
    const otherHeight=other?.querySelector('img')?.clientHeight??0;
    if(!other||!pageHeight||!otherHeight)return;
    other.scrollTop=position/pageHeight*otherHeight;
    paneScroll.current[otherSide]=other.scrollTop;
  }
  function clearRegion(){
    setAutoFigure(false);
    origin.current=null;
    setSelecting(false);setDrawing(null);setRegion(null);
  }
  function coordinates(event:PointerEvent<HTMLDivElement>):[number,number]{
    const rect=event.currentTarget.getBoundingClientRect();
    const unit=(value:number)=>Math.min(1,Math.max(0,value));
    return [unit((event.clientX-rect.left)/rect.width),unit((event.clientY-rect.top)/rect.height)];
  }
  function selection(event:PointerEvent<HTMLDivElement>):PdfRegion|null{
    if(!origin.current)return null;
    const [x0,y0]=origin.current;
    const [x1,y1]=coordinates(event);
    return [Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)];
  }
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;if(batch.current)batch.current.cancelled=true;};
  },[]);
  function refreshInfo(){
    const request=++infoRequest.current;
    return api<Info>('research.pdf.info',{projectId,fileId}).then(result=>{
      if(!alive.current||request!==infoRequest.current)return;
      setInfo(result);setStages(Object.fromEntries((result.stages??[]).map(({page,label})=>[page,label])));
      return result.job;
    });
  }
  useEffect(()=>{
    if(!active||info)return;
    void refreshInfo().catch(error=>{if(alive.current)setError(friendly(error));});
  },[active,projectId,fileId]);
  useEffect(()=>{if(info&&(!Number.isInteger(page)||page<1||page>info.pages))selectPage(1);},[info?.pages]);
  function invalidate(number:number){
    setRevisions(old=>({...old,[number]:(old[number]??0)+1}));
  }
  useEffect(()=>window.council.subscribe(event=>{
    const update=event.translation;
    if(event.translationProjectId!==projectId||!update||update.fileId!==fileId)return;
    if(update.stage){const {page,label}=update.stage;setStages(old=>({...old,[page]:label}));}
    if(update.changedPage){
      const number=update.changedPage;
      setInfo(old=>old?{...old,completed:old.completed.includes(number)?old.completed:[...old.completed,number]}:old);
      invalidate(number);
    }
    if(update.job||update.changedPage)void refreshInfo().catch(()=>{});
  }),[projectId,fileId]);
  const loadOriginal=(number:number)=>originalCache.get(String(number),()=>api<PageView>('research.pdf.original',{projectId,fileId,page:number}));
  const loadTranslation=(number:number,part=1)=>translatedCache.get(translationKey(number,part),
    ()=>api<TranslationView|null>('research.pdf.translated',{projectId,fileId,page:number,subpage:part}));
  useEffect(()=>{
    if(!active||!info||page<1||page>info.pages)return;
    localStorage.setItem(pageKey,String(page));
    if(originalCache.peek(String(page)))return;
    let valid=true;
    const timer=setTimeout(()=>void loadOriginal(page).then(view=>{if(valid)setSource({page,view});})
      .catch(error=>{if(valid)setError(friendly(error));}),75);
    return ()=>{valid=false;clearTimeout(timer);};
  },[active,projectId,fileId,page,info?.pages,reload]);
  const done=info?.completed.includes(page)??false;
  const finishedInBatch=Boolean(info?.currentLayoutJob&&info.job&&info.job.next>page);
  const currentKey=translationKey(page,subpage);
  useEffect(()=>{
    if(!active||!info||!done)return;
    if(finishedInBatch&&translated?.legacy&&subpage!==1){setSubpage(1);return;}
    if(translatedCache.peek(currentKey))return;
    let valid=true;
    const timer=setTimeout(()=>void loadTranslation(page,subpage).then(view=>{
      if(valid)setTranslated({page,subpage,key:currentKey,view});
    }).catch(error=>{if(valid)setError(friendly(error));}),75);
    return ()=>{valid=false;clearTimeout(timer);};
  },[active,projectId,fileId,page,subpage,done,finishedInBatch,currentKey,info?.pages,reload]);
  useEffect(()=>{
    if(!active||!info||!source)return;
    let valid=true;
    const timer=setTimeout(async()=>{
      if(prefetching.current)return;
      prefetching.current=true;
      try{
        for(const number of [page+1,page-1]){
          if(!valid||number<1||number>info.pages)continue;
          await loadOriginal(number);
          if(valid&&info.completed.includes(number))await loadTranslation(number);
        }
      }catch{}finally{prefetching.current=false;}
    },300);
    return ()=>{valid=false;clearTimeout(timer);};
  },[active,page,info?.pages,Boolean(source),currentKey]);

  async function generate(all:boolean,regenerate=false){
    if(!ready){settings();return;}
    if(!info||batch.current||info.job?.status==='running')return;
    setError('');setFailedPage(null);
    if(all){
      setSubpage(1);setRepaired(null);
      try{await api('research.pdf.batch',{projectId,fileId});}
      catch(problem){if(alive.current)setError(friendly(problem));}
      finally{if(alive.current)void refreshInfo().then(job=>{if(job?.status==='failed')setError('');}).catch(()=>{});}
      return;
    }
    if(!regenerate&&info.completed.includes(page))return;
    if(regenerate){setSubpage(1);setSegment(null);setReviewTarget(null);}
    const job={cancelled:false,page};
    batch.current=job;
    setBusy({page,total:info.pages});
    try{
      await api('research.pdf.translate',{projectId,fileId,page,regenerate});
      if(alive.current){
        if(info.job?.next===page)setRepaired(page);
        setInfo(current=>current?{...current,completed:[...new Set([...current.completed,page])]}:current);
      }
    }catch(error){
      if(!job.cancelled&&alive.current){setFailedPage(page);setError(friendly(error));}
    }finally{
      batch.current=null;
      if(alive.current)setBusy(null);
    }
  }
  function stop(){
    if(!batch.current)return;
    batch.current.cancelled=true;
    void task(()=>api('research.pdf.cancel',{projectId,fileId,page:batch.current?.page}));
  }
  const completed=info?.completed.length??0;
  const full=info?.job;
  const fullRunning=full?.status==='running';
  const canEdit=translationCurrent&&!busy&&!fullRunning&&!repairing&&!translated?.legacy;
  const failed=full?.status==='failed'&&!busy&&repaired!==full.next;
  const translationPages=translated?.pages??subpage;
  const blocks=translated?.blocks??[];
  const selectedSegment=segment===null?null:blocks[segment];
  const reviewPages=info?.review??[];
  const currentReview=reviewPages.find(item=>item.page===page)?.issues??[];
  const reviewRegion=reviewTarget?.region;
  function scrollToReview(panel:HTMLDivElement|null){
    if(!panel||!reviewRegion)return;
    const mark=panel.querySelector('.pdf-review-mark');
    if(!mark)return;
    const offset=mark.getBoundingClientRect().top-panel.getBoundingClientRect().top;
    panel.scrollTo({top:panel.scrollTop+offset-panel.clientHeight*.25});
  }
  useLayoutEffect(()=>{
    if(!active||!reviewRegion)return;
    scrollToReview(originalPanel.current);
    scrollToReview(translationPanel.current);
  },[active,reviewRegion,source,translated]);
  function locateReview(number:number,issue:ReviewIssue){
    if(page!==number)selectPage(number);
    setSubpage(1);setSegment(issue.index??null);setReviewTarget({...issue});
  }
  function reflow(compact:boolean){
    if(segment===null||!translated?.revision)return;
    setRepairing(true);
    void task(async()=>{
      await api('research.pdf.edit',{projectId,fileId,page,index:segment,revision:translated.revision,compact});
      setReviewTarget(null);
    },t("译稿已局部重排")).finally(()=>setRepairing(false));
  }
  function linkBlock(index:number,left:boolean){
    setReviewTarget(null);
    setSegment(index);
    if(!left&&canEdit)setEditing(true);
    if(!left&&!canEdit)requestAnimationFrame(()=>translationPanel.current?.closest('.pdf-comparison')?.querySelector('.pdf-region-hint,.pdf-repair')?.scrollIntoView({block:'nearest'}));
    const fromPanel=left?originalPanel.current:translationPanel.current;
    const panel=left?translationPanel.current:originalPanel.current;
    const selector='[data-segment="'+index+'"]';
    const from=fromPanel?.querySelector(selector);
    const target=panel?.querySelector(selector);
    if(fromPanel&&from&&panel&&target){
      const fromTop=from.getBoundingClientRect().top-fromPanel.getBoundingClientRect().top;
      const targetTop=target.getBoundingClientRect().top-panel.getBoundingClientRect().top;
      if(Math.abs(fromTop-targetTop)>1)panel.scrollTo({top:panel.scrollTop+targetTop-fromTop,behavior:'smooth'});
    }
  }
  function marks(left:boolean){
    return blocks.map((block,index)=><button type="button" key={index} className={'pdf-segment-hotspot'+(!left&&!translated?.legacy&&(block.missing||block.untranslated)?' needs-translation':'')}
      disabled={!translationCurrent||Boolean(busy)||repairing}
      title={left?t("定位译文对应段落"):translated?.legacy?t("请先修复本页排版"):t("点击修订或重译这一段")}
      data-segment={index} aria-pressed={segment===index} style={regionStyle(block.region)}
      aria-label={(left?t("定位译文对应段落："):t("修订译文："))+formulaText(block,block.source).slice(0,70)} onClick={()=>linkBlock(index,left)}/>);
  }
  return <section className={'pdf-comparison'+(active&&immersive?' immersive':'')}>
    <div className="card pdf-toolbar">
      <div className="actions">
        <Button disabled={!info||page<=1} onClick={()=>selectPage(page-1)}>{t("上一页")}</Button>
        <label className="pdf-jump"><span>{t("原文页")}</span><select aria-label={t("原文页码")} value={page} disabled={!info} onChange={e=>selectPage(Number(e.target.value))}>
          {Array.from({length:info?.pages??0},(_,i)=><option key={i} value={i+1}>{i+1} / {info?.pages}{reviewPages.some(item=>item.page===i+1)?' '+t("· 待检查"):''}</option>)}
        </select></label>
        <Button disabled={!info||page>=info.pages} onClick={()=>selectPage(page+1)}>{t("下一页")}</Button>
        <select aria-label={t("两栏缩放")} value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[100,125,150].map(value=><option key={value} value={value}>{value===100?t("适合栏宽"):value+'%'}</option>)}</select>
        <Button aria-pressed={syncScroll} onClick={()=>setSyncScroll(!syncScroll)}>{t("同步滚动")}</Button>
        <Button className="focus-toggle" icon={immersive?'collapse':'expand'} aria-pressed={immersive} onClick={()=>setImmersive(!immersive)}>{t(immersive?'退出沉浸':'沉浸阅读')}</Button>
        <Button onClick={()=>setGlossary(true)}>{t("课题术语表")}</Button>
      </div>
      <div className="actions">
        {fullRunning?<><span role="status">{t(stages[full.next]||'正在处理原文')} · {full.next} / {full.pages}{' '+t("页")}</span><Button icon="pause" onClick={()=>void task(()=>api('research.pdf.batch.pause',{projectId,fileId}))}>{t("暂停整篇翻译")}</Button></>:
          busy?<><span role="status">{t(stages[busy.page]||'正在处理原文')} · {busy.page} / {busy.total}{' '+t("页")}</span><Button icon="stop" onClick={stop}>{t("停止翻译")}</Button></>:
          <Button icon="spark" disabled={!info||(completed===info.pages&&info.currentLayoutJob&&full?.status==='completed')} onClick={()=>void generate(true)}>{full&&full.status!=='completed'?t("继续整篇翻译"):info&&completed===info.pages?t("更新整篇排版"):t("翻译整篇并编译")}</Button>}
        <Button icon="download" disabled={!completed} onClick={()=>void task(()=>api('research.pdf.export',{projectId,fileId}))}>{t("导出已译 PDF")}{info?' · '+completed+'/'+info.pages:''}</Button>
      </div>
    </div>
    {!!reviewPages.length&&<details className="card pdf-review"><summary>{t("待检查页（")}{reviewPages.length}）</summary>
      <div className="actions">{reviewPages.map(item=><Button key={item.page} aria-pressed={page===item.page}
        onClick={()=>locateReview(item.page,item.issues[0])}>{t("第")+' '}{item.page}{' '+t("页 ·")+' '}{item.issues.length}{' '+t("处")}</Button>)}</div>
      {currentReview.length>0&&<ul>{currentReview.map((issue,index)=><li key={index}><Button level="ghost"
        onClick={()=>locateReview(page,issue)}>{issue.index!==undefined?t("段落")+' '+(issue.index+1)+' · ':''}{t(reviewLabels[issue.kind])}</Button></li>)}</ul>}
    </details>}
    {error&&<div className="notice actions pdf-repair" role="alert">
      <span>{failedPage&&<strong>{t("第")} {failedPage} {t("页")} · </strong>}{error}</span>
      {failedPage&&failedPage!==page?<Button onClick={()=>selectPage(failedPage)}>{t("查看出错页")}</Button>:
        failedPage?<Button disabled={Boolean(busy)||fullRunning||repairing} onClick={()=>void generate(false,true)}>{t("重试本页")}</Button>:
        <Button onClick={()=>{setError('');setReload(value=>value+1);void refreshInfo().catch(e=>setError(friendly(e)));}}>{t("重新载入")}</Button>}
      <Button level="ghost" icon="x" aria-label={t("关闭提示")} onClick={()=>setError('')}/>
    </div>}
    {failed&&!error&&full&&<div className="notice actions pdf-repair" role="alert">
      <span>{t("整篇翻译停在第")} {full.next} {t("页。")} {friendly(full.error)}</span>
      {page!==full.next&&<Button onClick={()=>selectPage(full.next)}>{t("查看出错页")}</Button>}
      <Button disabled={repairing} onClick={()=>void generate(true)}>{t("继续整篇翻译")}</Button>
    </div>}
    {translated?.legacy&&!busy&&!fullRunning&&<div className="pdf-region-hint actions pdf-repair">
      <span>{t("这是旧版译稿。先修复分栏和漏译，再点击右侧段落修改。")}</span>
      <Button level="primary" icon="sync" disabled={repairing} onClick={()=>void generate(false,true)}>{t("修复本页翻译与排版")}</Button>
    </div>}
    {full?.status==='completed'&&full.skipped.length>0&&<div className="notice">{t("以下页缺少可译文字或超过单页容量")+' '}{full.skipped.join('、')}</div>}
    {(selecting||selectedSegment&&!translated?.legacy)&&<div className="pdf-region-hint actions" role="status">
      {selecting?<span>{t("在左侧原文拖动，框住图表和图例。")}</span>:selectedSegment&&<>
        <span>{selectedSegment.missing?t("此段暂留原文"):selectedSegment.edited?t("已修订的段落"):t("已定位段落")}</span>
        {fullRunning&&<span>{t("请先暂停整篇翻译，再修订段落。")}</span>}
        <Button disabled={!canEdit} onClick={()=>setEditing(true)}>{t("修订这一段")}</Button>
        {!selectedSegment.missing&&<Button disabled={Boolean(busy)||fullRunning||repairing||!translationCurrent}
          onClick={()=>reflow(!selectedSegment.compact)}>{selectedSegment.compact?t("恢复原行距"):t("在原位紧凑重排")}</Button>}
      </>}
    </div>}
    {region&&<FigureQuestion key={region.join(',')} {...{projectId,fileId,page,region,ready,settings,task}} close={clearRegion}
      initialQuestion={autoFigure?'请逐项给出这张图能辨认的英文标签、轴和图例及中文释义，并简述如何读图。模糊或缺失的地方请指出。':''}/>}
    <div className="pdf-panes" style={{gridTemplateColumns:'minmax(0,'+ratio+'fr) 16px minmax(0,'+(100-ratio)+'fr)'}}>
      <section className="pdf-pane">
        <header><h2><Icon name="file"/>{' '+t("原文 PDF")}</h2><div className="actions">
          <Button icon="grid" aria-pressed={selecting} disabled={!source} onClick={()=>{if(selecting)clearRegion();else{setRegion(null);setSelecting(true);}}}>{selecting?t("取消框选"):t("框选图表")}</Button>
          <Button icon="download" level="ghost" onClick={()=>void task(()=>api('research.pdf.saveOriginal',{projectId,fileId}))}>{t("保存原件")}</Button>
        </div></header>
        <div className="pdf-page-scroll" ref={originalPanel}
          onScroll={event=>{if(active&&source)syncPosition('original',event.currentTarget);}}>
          {source?<div className={'pdf-region-page'+(selecting?' selecting':'')} style={{width:zoom+'%'}}
            onPointerDown={event=>{
              if(!selecting||event.button!==0||!event.isPrimary)return;
              origin.current=coordinates(event);setDrawing(selection(event));
              event.currentTarget.setPointerCapture(event.pointerId);
            }} onPointerMove={event=>{if(selecting&&event.isPrimary&&origin.current)setDrawing(selection(event));}}
            onPointerUp={event=>{
              if(!selecting||!event.isPrimary)return;
              const picked=selection(event);
              origin.current=null;setDrawing(null);
              if(picked&&picked[2]-picked[0]>=0.015&&picked[3]-picked[1]>=0.015){setRegion(picked);setSelecting(false);}
            }} onPointerCancel={()=>{origin.current=null;setDrawing(null);}}>
              <img draggable={false} alt={t("原文 PDF 第")+' '+page+' '+t("页")} src={'data:'+source.mime+';base64,'+source.preview}
                onLoad={()=>{if(active&&originalPanel.current){
                  if(reviewRegion)scrollToReview(originalPanel.current);
                  else originalPanel.current.scrollTop=paneScroll.current.original;
                }}}/>
              {reviewRegion&&<span className="pdf-review-mark" style={regionStyle(reviewRegion)}/>}
              {!selecting&&<>{marks(true)}{translated?.figures?.map((box,index)=><button type="button" key={index} className="pdf-figure-hotspot"
                style={regionStyle(box)} aria-label={t("查看图表")+' '+(index+1)+' '+t("的中文释义")} onClick={()=>{setAutoFigure(true);setRegion(box);}}/>)}</>}
              {(drawing||region)&&<span className="pdf-region-outline" style={regionStyle((drawing??region)!)}/>}
          </div>:
            <Empty title={error?t("原文 PDF 暂未载入"):t("正在载入原文 PDF")}/>}
        </div>
      </section>
      <div role="separator" tabIndex={0} aria-label={t('调整原文宽度')} aria-orientation="vertical"
        aria-valuenow={ratio} aria-valuemin={30} aria-valuemax={70} className="pdf-divider" title={t('拖动调整栏宽，双击恢复等宽')}
        onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);}}
        onPointerMove={event=>{
          if(!event.currentTarget.hasPointerCapture(event.pointerId))return;
          const bounds=event.currentTarget.parentElement!.getBoundingClientRect();
          resize((event.clientX-bounds.left-8)*100/(bounds.width-16));
        }}
        onDoubleClick={()=>resize(50)}
        onKeyDown={event=>{
          if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key))return;
          event.preventDefault();
          resize(event.key==='Home'?30:event.key==='End'?70:event.key==='Enter'?50:ratio+(event.key==='ArrowLeft'?-5:5));
        }}/>
      <section className="pdf-pane">
        <header><h2><Icon name="file"/>{' '+t("中文译文 PDF")}</h2><div className="actions">
          {translated&&<Button icon="eye" onClick={()=>setReading(true)}>{t("放大查看")}</Button>}
          {translated?.legacy&&<Pill tone="warn">{t("旧版译稿")}</Pill>}
          {translated&&!translated.legacy&&translated.mode!=='original'&&<Pill tone="positive">{blocks.length?t("点击段落可修订"):t("原页版式")}</Pill>}
          {translationPages>1&&<><Button level="ghost" disabled={repairing||subpage<=1} onClick={()=>setSubpage(subpage-1)} aria-label={t("上一张旧版译文页")}>‹</Button><span>{t("旧译稿")+' '}{subpage}/{translationPages}</span><Button level="ghost" disabled={repairing||subpage>=translationPages} onClick={()=>setSubpage(subpage+1)} aria-label={t("下一张旧版译文页")}>›</Button></>}
          {done&&!translated?.legacy&&<Button icon="sync" level="ghost" disabled={Boolean(busy)||fullRunning||repairing} onClick={()=>void generate(false,true)}>{t("重新翻译并编译")}</Button>}
          {done&&<Button icon="download" level="ghost" disabled={repairing} onClick={()=>void task(()=>api('research.pdf.export',{projectId,fileId,page}))}>{t("保存本页")}</Button>}
        </div></header>
        <div className="pdf-page-scroll" ref={translationPanel}
          onScroll={event=>{if(active&&translated)syncPosition('translation',event.currentTarget);}}>
          {translated?<><div className="pdf-region-page" style={{width:zoom+'%'}}><img alt={t("原文第")+' '+page+' '+t("页的中文 PDF")} src={'data:'+translated.mime+';base64,'+translated.preview}
            onLoad={()=>{if(subpage===1){
              if(reviewRegion)scrollToReview(translationPanel.current);
              else if(originalPanel.current)syncPosition('original',originalPanel.current,true);
            }}}/>{subpage===1&&marks(false)}
            {subpage===1&&reviewRegion&&<span className="pdf-review-mark" style={regionStyle(reviewRegion)}/>}</div>{translated.mode==='ocr'&&!translated.legacy&&<p className="muted">{t("扫描页中识别到的文字已在原位翻译。")}</p>}{translated.mode==='original'&&<p className="muted">{t("此页没有识别出可译正文，已保留原页。")}</p>}{translated.mathFallback&&<p className="muted">{t("本页公式以文字保留。")}</p>}</>:
            done?<Empty title={t("正在载入已编译的 PDF")}><Button onClick={()=>invalidate(page)}>{t("重新载入")}</Button></Empty>:
              <Empty icon="file" title={busy?.page===page?t("正在生成本页译文 PDF"):t("本页译文尚未生成")} description={t("翻译原文第")+' '+page+' '+t("页并用本机 XeLaTeX 排版。")} >
                <Button level="primary" icon={ready?'spark':'gear'} disabled={!info||Boolean(busy)||fullRunning} onClick={()=>void generate(false)}>{ready?t("翻译并编译本页"):t("配置模型")}</Button>
              </Empty>}
        </div>
      </section>
    </div>
    {reading&&<TranslationReading view={translated} page={page} pages={info?.pages??page} subpage={subpage} ready={done}
      changePage={selectPage} changeSubpage={setSubpage} close={()=>setReading(false)}/>}
    {editing&&selectedSegment&&<SegmentEditor block={selectedSegment} close={()=>setEditing(false)}
      suggest={()=>api('research.pdf.suggest',{projectId,fileId,page,index:segment,revision:translated?.revision})}
      save={async(text,term)=>{
        await api('research.pdf.edit',{projectId,fileId,page,index:segment,revision:translated?.revision,text,term});
        setReviewTarget(null);setEditing(false);setError('');
      }}/>}
    {glossary&&<GlossaryEditor projectId={projectId} task={task} close={()=>setGlossary(false)}/>}
  </section>;
}

function TranslationReading({view,page,pages,subpage,ready,changePage,changeSubpage,close}:{
  view:TranslationView|null;page:number;pages:number;subpage:number;ready:boolean;
  changePage:(page:number)=>void;changeSubpage:(page:number)=>void;close:()=>void;
}){
  const [mode,setMode]=useState<'text'|'pdf'>('pdf');
  const [zoom,setZoom]=useState(100);
  const scroll=useRef<HTMLDivElement>(null);
  const readable=Boolean(view?.blocks?.length);
  const textMode=mode==='text'&&readable;
  useLayoutEffect(()=>{scroll.current?.scrollTo(0,0);},[page,subpage,textMode]);
  return <Modal title={t("查看中文译文")} close={close}>
    <div className="pdf-reading-view">
      <div className="pdf-reading-toolbar">
        <div className="actions">
          <Button disabled={page<=1} onClick={()=>changePage(page-1)}>{t("前一原文页")}</Button>
          <span aria-live="polite">{t("原文页")+' '}{page} / {pages}</span>
          <Button disabled={page>=pages} onClick={()=>changePage(page+1)}>{t("后一原文页")}</Button>
        </div>
        <div className="actions">
          <Button aria-pressed={textMode} disabled={!readable} onClick={()=>setMode('text')}>{t("舒适阅读")}</Button>
          <Button aria-pressed={!textMode} onClick={()=>setMode('pdf')}>{t("原页版式")}</Button>
          {!textMode&&<select aria-label={t("译文预览缩放")} value={zoom} onChange={event=>setZoom(Number(event.target.value))}>
            <option value={100}>{t("适合宽度")}</option><option value={125}>125%</option><option value={150}>150%</option><option value={200}>200%</option>
          </select>}
          {!textMode&&(view?.pages??0)>1&&<div className="actions">
            <Button aria-label={t("上一张译文版面")} disabled={subpage<=1} onClick={()=>changeSubpage(subpage-1)}>‹</Button>
            <span>{t("译文")+' '}{subpage} / {view?.pages}</span>
            <Button aria-label={t("下一张译文版面")} disabled={subpage>=(view?.pages??1)} onClick={()=>changeSubpage(subpage+1)}>›</Button>
          </div>}
        </div>
      </div>
      <div ref={scroll} className={'pdf-reading-scroll'+(textMode?' reading-text':'')} tabIndex={0} aria-label={t("译文阅读区")}>
        {textMode?<article className="pdf-reading-text">{view?.blocks?.map((block,index)=>{
          const heading=block.kind==='heading'||(!block.kind&&/^(摘要|引言|结论|参考文献|\d+(?:\.\d+)*\.?\s+\S{1,30})$/u.test(block.text.trim()));
          const className=block.kind==='title'?'reading-title':heading?'reading-heading':block.kind==='caption'?'reading-caption':undefined;
          return <section key={index} className={className}>
            {block.missing&&<p className="muted">{t("此段暂留原文")}</p>}
            <Plain value={formulaText(block,block.text)}/>
          </section>;
        })}</article>:view?<div className="pdf-reading-sheet" style={{width:zoom+'%'}}>
          <img alt={t("原文第")+' '+page+' 页的中文 PDF，译文版面 '+subpage} src={'data:'+view.mime+';base64,'+view.preview}/>
        </div>:<Empty title={ready?t("正在载入译文"):t("本页译文尚未生成")}/>}
      </div>
    </div>
  </Modal>;
}

function SegmentEditor({block,suggest,close,save}:{block:Segment;suggest:()=>Promise<{text:string;fidelity:boolean}>;close:()=>void;save:(text:string,term?:Term)=>Promise<void>}){
  const [text,setText]=useState(block.missing?block.math?.map(item=>item.token).join(' ')??'':block.text);
  const [add,setAdd]=useState(false);
  const [source,setSource]=useState(''),[target,setTarget]=useState('');
  const [saving,setSaving]=useState(false);
  const [thinking,setThinking]=useState(false);
  const [undo,setUndo]=useState<string|null>(null);
  const [problem,setProblem]=useState('');
  const [hint,setHint]=useState('');
  async function requestDraft(){
    setThinking(true);setProblem('');setHint('');
    try{
      const draft=await suggest();
      setUndo(text);setText(draft.text);
      setHint(draft.fidelity?t("请核对数字、术语或引用"):t("新译文尚未保存，可继续修改。"));
    }catch(error){setProblem(friendly(error));}
    finally{setThinking(false);}
  }
  return <Modal title={t("修订段落译文")} close={()=>{if(!saving)close();}}>
    <details open><summary>{t("对应原文")}</summary><p className="pdf-editor-source">{formulaText(block,block.source)}</p></details>
    {Boolean(block.checks?.length)&&undo===null&&<div className="notice">{t("请对照原文核对以下内容")} · {block.checks?.join('、')}</div>}
    <div className="actions pdf-edit-tools">
      <Button icon="spark" disabled={thinking||saving} onClick={()=>void requestDraft()}>{thinking?t("正在重译…"):t("AI 重译这一段")}</Button>
      {undo!==null&&<Button level="ghost" disabled={thinking||saving} onClick={()=>{setText(undo);setUndo(null);setHint('');}}>{t("撤销重译")}</Button>}
      <span role="status">{hint||t("可直接修改下方译文，保存后只更新本页。")}</span>
    </div>
    <Field name={t("中文译文")}><textarea rows={7} disabled={thinking||saving} placeholder={t("输入中文译文，或点击上方 AI 重译这一段")}  value={text} maxLength={32000} onChange={event=>setText(event.target.value)}/></Field>
    {Boolean(block.math?.length)&&<p className="muted">{t("方括号内的公式标记会替换为原始公式，请保留并沿用原顺序。")}</p>}
    <label className="research-check"><input type="checkbox" checked={add} onChange={event=>setAdd(event.target.checked)}/>{t("把修正的术语用于后续译文")}</label>
    {add&&<TermFields {...{source,target,setSource,setTarget}}/>}
    {problem&&<p role="alert" className="notice">{problem}</p>}
    <div className="actions"><Button level="primary" disabled={thinking||saving||!text.trim()||add&&(!source.trim()||!target.trim())} onClick={()=>{
      setSaving(true);setProblem('');
      void save(text,add?{source,target}:undefined).catch(error=>setProblem(friendly(error))).finally(()=>setSaving(false));
    }}>{saving?t("正在编译…"):t("保存并编译本页")}</Button></div>
  </Modal>;
}

function TermFields({source,target,setSource,setTarget}:{source:string;target:string;setSource:(value:string)=>void;setTarget:(value:string)=>void}){
  return <div className="research-fields"><Field name={t("原文术语")}><input maxLength={100} value={source} onChange={event=>setSource(event.target.value)}/></Field>
    <Field name={t("中文译法")}><input maxLength={100} value={target} onChange={event=>setTarget(event.target.value)}/></Field></div>;
}

function GlossaryEditor({projectId,task,close}:{projectId:string;task:Task;close:()=>void}){
  const [terms,setTerms]=useState<Term[]|null>(null),[source,setSource]=useState(''),[target,setTarget]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{void task(async()=>setTerms(await api<Term[]>('research.glossary',{projectId})));},[projectId,task]);
  function save(term:Term,remove=false){
    setBusy(true);
    void task(async()=>{
      setTerms(await api<Term[]>('research.glossary.save',{projectId,term,remove}));
      if(!remove){setSource('');setTarget('');}
    }).finally(()=>setBusy(false));
  }
  return <Modal title={t("课题术语表")} close={close}>
    <p className="muted">{t("后续翻译采用这些译法。已有页可逐段修订。")}</p>
    {terms?.map(term=><div key={term.source} className="research-list-row lit-tools">
      <span><strong>{term.source}</strong> · {term.target}</span>
      <div className="actions"><Button disabled={busy} onClick={()=>{setSource(term.source);setTarget(term.target);}}>{t("编辑")}</Button>
        <Button level="ghost" disabled={busy} onClick={()=>save(term,true)}>{t("移除")}</Button></div>
    </div>)}
    <TermFields {...{source,target,setSource,setTarget}}/>
    <Button level="primary" disabled={busy||!terms||!source.trim()||!target.trim()} onClick={()=>save({source,target})}>{t("保存术语")}</Button>
  </Modal>;
}

function friendly(error:unknown){
  const message=(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+': Error: /,'');
  if(/模型返回的译文段落无法与原文对应|模型返回的段落格式有误|模型返回的译文不完整/.test(message))
    return t("有些段落没能对上原文。已保存的译稿仍可阅读，重试时会分段处理。");
  if(/连接失败|超时|无法连接|fetch failed/i.test(message))return t("模型没有响应，请确认模型服务已启动，再重试。");
  return t(message||"翻译未完成，请重试。");
}
