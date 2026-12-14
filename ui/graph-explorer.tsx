import { t } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Field, Plain, type Task } from './common';
import { ExperimentText } from './idea-workbench';
import { api, date, type ExplorationMode, type GraphExploration, type GraphIdea, type Material } from './types';

export const explorationModes:Record<ExplorationMode,string>={
  auto:'自动探索',custom:'自定义问题',transfer:'方法迁移',gap:'找验证空白',dispute:'追查结果分歧',handoff:'比较两项具体做法',
};
const presetModes=['transfer','gap','dispute','handoff'] as const;
const modeHints:Record<ExplorationMode,string>={
  auto:'从方法、数据、实验和结论边界里找最值得验证的切入点。',
  custom:'按你写的问题，从两篇论文查找依据并提出验证办法。',
  transfer:'试着把一篇论文的方法组件放进另一篇的任务。',
  gap:'找出已有实验还需要核对的边界条件。',
  dispute:'对齐实验条件，查找结论分歧的可能原因。',
  handoff:'选论文 A 的方法与论文 B 的实验条件，检查两者如何衔接。',
};
type Point = {index:number;ref:string;text:string;location:string};
const modeLabel=(record:GraphExploration)=>record.mode==='combine'?'结合分析':explorationModes[record.mode as ExplorationMode]??record.mode;
const zeroTitle=(record:GraphExploration)=>record.kind==='unavailable'?'正文不可用':
  record.dropped?.length?'模型输出未通过校验':
  record.schema==='clues-2'?'旧记录无法判定':'当前资料不足以形成有据可查的候选线索';
const zeroBody=(record:GraphExploration,files:Material[])=>{
  const lines=[t('原因：{reason}',{reason:t(record.reason||'未提供更多说明。')})];
  const coverage=record.coverage;
  if(coverage)lines.push(t('已取证片段：')+' '+record.fileIds.map((fileId,index)=>
    t('{paper} {count} 段',{paper:t(index===0?'论文 A':'论文 B'),count:coverage[fileId]??0})).join(' · '));
  if(record.dropped?.length)lines.push(t('淘汰记录：')+' '+record.dropped.map(entry=>t('候选 {number}：{reason}',{number:entry.index+1,reason:entry.why})+
    (entry.missingFiles?.length?t('（缺 {papers} 的依据）',{papers:entry.missingFiles.map(id=>files.find(item=>item.id===id)?.name??id).join(', ')}):'')).join(' · '));
  if(record.repaired)lines.push(t('本轮已做过一次针对性补救。'));
  if(record.schema==='clues-2')lines.push(t('说明：该记录早于提示词、schema 与校验一致化修复，无法判定当次淘汰原因，请重新生成。'));
  return lines.join('\n');
};
type Props = {
  projectId:string;files:Material[];ready:boolean;settings:()=>void;task:Task;showRef:(ref:string)=>void;openIdea:(id:string)=>void;openPaper:(id:string)=>void;
};

export function GraphExplorer({projectId,files,ready,settings,task,showRef,openIdea,openPaper}:Props){
  const [mode,setMode]=useState<ExplorationMode>('auto');
  const [focus,setFocus]=useState('');
  const [history,setHistory]=useState<GraphExploration[]>([]);
  const [recordId,setRecordId]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [lastRunId,setLastRunId]=useState('');
  const [running,setRunning]=useState(false);
  const [saved,setSaved]=useState<Record<string,string>>({});
  const [saving,setSaving]=useState<string[]>([]);
  const [paperA,setPaperA]=useState(''),[paperB,setPaperB]=useState('');
  const [method,setMethod]=useState<Point|null>(null),[design,setDesign]=useState<Point|null>(null);
  const handoff=mode==='handoff';
  const custom=mode==='custom';
  const directional=mode==='transfer'||handoff;
  const usable=useMemo(()=>files.filter(file=>!file.deleted&&file.count>0),[files]);
  const initialFiles=useRef(usable);
  useEffect(()=>{
    let current=true;
    void task(async()=>{
      const records=await api<GraphExploration[]>('research.graph.explorations',{projectId});
      if(!current)return;
      setHistory(records);
      const latest=records.find(record=>record.home!==false&&record.fileIds.length===2&&record.mode!=='combine'&&
        record.fileIds.every(id=>initialFiles.current.some(file=>file.id===id))&&(record.mode!=='handoff'||record.methodPoints?.length===2));
      if(latest&&latest.mode!=='combine'){
        setMode(latest.mode);
        setFocus(latest.focus);
        setPaperA(latest.fileIds[0]);
        setPaperB(latest.fileIds[1]);
        setMethod(latest.methodPoints?.[0]??null);
        setDesign(latest.methodPoints?.[1]??null);
      }
    }).finally(()=>{if(current)setLoaded(true);});
    return ()=>{current=false;};
  },[projectId,task]);
  useEffect(()=>{
    if(!loaded)return;
    const ids=usable.map(file=>file.id);
    const left=ids.includes(paperA)?paperA:ids.find(id=>id!==paperB)??'';
    const right=paperB!==left&&ids.includes(paperB)?paperB:ids.find(id=>id!==left)??'';
    if(left!==paperA){setPaperA(left);setMethod(null);}
    if(right!==paperB){setPaperB(right);setDesign(null);}
  },[loaded,usable,paperA,paperB]);
  const matches=(record:GraphExploration)=>record.home!==false&&record.fileIds.length===2&&
    record.fileIds[0]===paperA&&record.fileIds[1]===paperB&&record.mode===mode&&record.focus===focus.trim()&&
    (!handoff||(record.methodPoints?.length===2&&record.methodPoints.every((point,index)=>{
      const selected=index===0?method:design;
      return point.index===selected?.index&&point.ref===selected.ref&&point.text===selected.text;
    })));
  const exact=history.find(matches);
  const result=history.find(record=>record.id===recordId)??exact;
  const stale=result?.sourceRev?.some((revision,index)=>{
    const fileId=result.fileIds[index],file=usable.find(item=>item.id===fileId);
    return !file||revision!==fileId+':'+(file.hash??'')+':'+(file.count??0);
  });
  const canGenerate=loaded&&!running&&usable.some(file=>file.id===paperA)&&usable.some(file=>file.id===paperB)&&
    paperA!==paperB&&(!handoff||Boolean(method&&design))&&(!custom||Boolean(focus.trim()));

  function generate(){
    if(!canGenerate)return;
    if(!ready){settings();return;}
    setRunning(true);
    void task(async()=>{
      const record=await api<GraphExploration>('research.graph.explore',{projectId,topicIds:[],fileIds:[paperA,paperB],mode,focus,
        selection:handoff?[method,design]:undefined,home:true});
      setHistory(old=>[record,...old.filter(item=>item.id!==record.id)].slice(0,20));
      setRecordId('');
      setLastRunId(record.id);
    }).finally(()=>setRunning(false));
  }
  function ideaPayload(record:GraphExploration,item:GraphIdea,index:number){
    return {projectId,title:item.title,basis:item.bridge??item.basis??'',hypothesis:item.hypothesis??item.bridge??'',
      experiment:item.experiment,criterion:item.criterion,
      verification:{firstTest:item.firstStep??item.experiment,stop:item.criterion,supportRef:'',
        support:'',challengeRef:'',challenge:item.strongestCounter??''},
      status:'待探索' as const,source:{type:'graph' as const,id:record.id,suggestion:index}};
  }
  function save(record:GraphExploration,item:GraphIdea,index:number){
    const key=record.id+':'+index;
    if(saved[key]){openIdea(saved[key]);return;}
    setSaving(old=>[...old,key]);
    void task(async()=>{
      const idea=await api<{id:string}>('research.idea.save',ideaPayload(record,item,index));
      setSaved(old=>({...old,[key]:idea.id}));
      openIdea(idea.id);
    },'已加入验证：工作台打开同一条记录，重复点击不会新增副本').finally(()=>setSaving(old=>old.filter(value=>value!==key)));
  }
  if(usable.length<2)return <section className="card graph-explorer">
    <h2>{t("发现创新线索")}</h2><p className="muted">{t("需要两篇已解析正文的论文。可以在文献库查看导入和解析状态。")}</p>
  </section>;

  return <section className="card graph-explorer" aria-label={t("发现创新线索")}>
    <h2>{t("发现创新线索")}</h2>
    <form onSubmit={event=>{event.preventDefault();if(canGenerate)generate();}}>
      {!handoff&&<div className="research-fields">
        <Field name={t("论文 A")} hint={directional?t("提供方法的一方"):undefined}>
          <select value={paperA} disabled={running||!loaded} onChange={event=>{setPaperA(event.target.value);setMethod(null);setRecordId('');}}>
            <option value="">{t("选择一篇论文")}</option>
            {usable.filter(file=>file.id!==paperB).map(file=><option key={file.id} value={file.id}>{file.name}</option>)}
          </select>
        </Field>
        <Field name={t("论文 B")} hint={directional?t("提供应用场景或实验条件的一方"):undefined}>
          <select value={paperB} disabled={running||!loaded} onChange={event=>{setPaperB(event.target.value);setDesign(null);setRecordId('');}}>
            <option value="">{t("选择一篇论文")}</option>
            {usable.filter(file=>file.id!==paperA).map(file=><option key={file.id} value={file.id}>{file.name}</option>)}
          </select>
        </Field>
      </div>}
      <details className="graph-evidence" open={mode!=='auto'||undefined}><summary>{t('探索设置')} · {t(explorationModes[mode])}</summary>
      <div className="graph-explore-fields">
        <Field name={t("探索方向")} hint={t(modeHints[mode])}>
          <select value={mode} onChange={event=>{setMode(event.target.value as ExplorationMode);setRecordId('');}} disabled={running||!loaded}>
            <option value="auto">{t(explorationModes.auto)}</option>
            <option value="custom">{t(explorationModes.custom)}</option>
            <optgroup label={t("预设方向")}>
              {presetModes.map(key=><option key={key} value={key}>{t(explorationModes[key])}</option>)}
            </optgroup>
          </select>
        </Field>
        <Button disabled={running||!loaded||!paperA||!paperB} onClick={()=>{
          setPaperA(paperB);setPaperB(paperA);setMethod(null);setDesign(null);setRecordId('');
        }}>{t("交换 A/B")}</Button>
      </div>
      </details>
      {handoff&&<div className="research-fields">
        <PointPicker kind="method" label={t("论文 A 与方法")} projectId={projectId} files={usable.filter(file=>file.id!==paperB)}
          fileId={paperA} point={method} busy={running} task={task} showRef={showRef} openPaper={openPaper}
          changeFile={id=>{setPaperA(id);setMethod(null);setRecordId('');}} changePoint={point=>{setMethod(point);setRecordId('');}}/>
        <PointPicker kind="design" label={t("论文 B 与实验条件")} projectId={projectId} files={usable.filter(file=>file.id!==paperA)}
          fileId={paperB} point={design} busy={running} task={task} showRef={showRef} openPaper={openPaper}
          changeFile={id=>{setPaperB(id);setDesign(null);setRecordId('');}} changePoint={point=>{setDesign(point);setRecordId('');}}/>
      </div>}
      <Field name={custom?t("想探索的问题"):t("研究重点（可选）")}><textarea value={focus} maxLength={360} rows={2} disabled={running||!loaded} required={custom}
        placeholder={custom?t("例如 两篇的评价指标能否区分路径顺序错误？"):t("例如 只看低成本、用现有数据就能做的实验")}
        onChange={event=>{setFocus(event.target.value);setRecordId('');}}/></Field>
      <div className="graph-explore-action">
        <Button type="submit" level="primary" icon="spark" disabled={!canGenerate}>
          {running?t("正在探索…"):!loaded?t("正在读取历史…"):!ready?t("配置模型后生成"):exact?t("重新生成"):t("生成线索")}
        </Button>
      </div>
    </form>
    {history.length>0&&<div className="graph-explore-results">
      <div className="lit-tools"><h3>{t("候选线索")}</h3>
        <select aria-label={t("探索记录")} value={recordId} disabled={running} onChange={event=>setRecordId(event.target.value)}>
          <option value="">{t("当前条件")}</option>
          {history.filter(record=>record.kind!=='unavailable').map(record=><option key={record.id} value={record.id}>{date(record.createdAt)} ·
            {t(modeLabel(record))} · {record.focus||record.labels.join(' / ')}</option>)}
        </select>
      </div>
      {!result&&<p className="muted">{t("当前条件还没有结果。可以生成新线索，或从上方选择探索记录。")}</p>}
      {result&&<>
      {recordId?<p className="clue-restore">{t("历史记录 ·")+' '}{date(result.createdAt)} · {t(modeLabel(result))} · {result.labels.join(' / ')}{result.focus&&' · '+result.focus}</p>:
        result.id!==lastRunId&&<p className="clue-restore">{t("已恢复同条件上次结果 ·")+' '}{date(result.createdAt)}</p>}
      {stale&&<p className="notice">{t("这条记录的原文已更新或移除。可选择当前论文后重新生成。")}</p>}
      {!!result.ideas.length&&result.repairFailed&&<p className="muted">{t("部分候选补查未完成，以下是已通过校验的线索。")}</p>}
      {!result.ideas.length&&<div className="clue-zero">
        <h3>{t(zeroTitle(result))}</h3>
        <p className="muted clue-zero-body">{zeroBody(result,files)}</p>
      </div>}
      <div className="idea-grid">{result.ideas.map((idea,index)=>
        <ClueCard key={result.id+':'+index} record={result} idea={idea} files={files} showRef={showRef}
          saved={Boolean(saved[result.id+':'+index])} saving={saving.includes(result.id+':'+index)}
          onSave={()=>save(result,idea,index)}/>)}</div>
      </>}
    </div>}
  </section>;
}

function ClueCard({record,idea,files,showRef,saved,saving,onSave}:{
  record:GraphExploration;idea:GraphIdea;files:Material[];showRef:(ref:string)=>void;
  saved:boolean;saving:boolean;onSave:()=>void;
}){
  const quoteOf=(fileId:string)=>idea.evidence.find(source=>source.fileId===fileId);
  const quoteA=quoteOf(record.fileIds[0]),quoteB=quoteOf(record.fileIds[1]);
  const nameOf=(fileId:string)=>files.find(file=>file.id===fileId&&!file.deleted)?.name??t('已移除的论文');
  const factRow=(label:string,fact:string|undefined,quote:GraphIdea['evidence'][number]|undefined)=>
    <div className="clue-fact"><dt>{t(label)}</dt><dd><Plain value={fact??'—'}/>
      {quote&&<blockquote>{quote.quote}<small>{nameOf(quote.fileId)} · {quote.location}{quote.background?' '+t("· 背景提及"):''}</small></blockquote>}
      {quote&&files.some(file=>file.id===quote.fileId&&!file.deleted)&&<Button level="ghost" icon="eye" onClick={()=>showRef(quote.ref)}>{t("查看原文")}</Button>}
    </dd></div>;
  if(!idea.bridge)return <article className="idea-card">
    <h3>{idea.title}</h3>
    <dl className="idea-details">
      <div><dt>{t("可检验假设")}</dt><dd><Plain value={idea.hypothesis??idea.basis??''}/></dd></div>
      <div><dt>{t("论文之间的联系")}</dt><dd><Plain value={idea.basis??''}/></dd></div>
    </dl>
    <details className="graph-evidence"><summary>{t("待核对的空白与实验方案")}</summary>
      <dl className="idea-details">
        <div><dt>{t("待核对的空白")}</dt><dd><Plain value={idea.gap}/></dd></div>
        <div><dt>{t("最小实验")}</dt><dd><ExperimentText value={idea.experiment}/></dd></div>
        <div><dt>{t("判断标准")}</dt><dd><Plain value={idea.criterion}/></dd></div>
        <div><dt>{t("查新检索词")}</dt><dd>{idea.search}</dd></div>
      </dl>
    </details>
    <EvidenceDrawer idea={idea} files={files} showRef={showRef}/>
    <div className="actions">{saved?<Button icon="arrow" level="primary" onClick={onSave}>{t("打开研究想法")}</Button>:
      <Button icon="plus" level="primary" disabled={saving} onClick={onSave}>{t("保存为研究想法")}</Button>}</div>
  </article>;
  return <article className="idea-card">
    <h3>{idea.title}{idea.angle&&<span className="clue-badge">{idea.angle}</span>}{idea.similar&&<span className="clue-badge">{t("可能相似")}</span>}</h3>
    {idea.recommendWhy&&<p className="muted">{t("推荐原因：")}{idea.recommendWhy}</p>}
    {idea.mergedFrom?.length?<p className="muted">{t("已合并实质相同的候选：")}{idea.mergedFrom.join('；')}</p>:null}
    <dl className="idea-details">
      {factRow('论文 A 已做',idea.factA,quoteA)}
      {factRow('论文 B 已做',idea.factB,quoteB)}
      <div><dt>{t("待验证假设")}</dt><dd><Plain value={idea.bridge??''}/></dd></div>
      <div><dt>{t("第一步怎么做")}</dt><dd><Plain value={idea.firstStep??''}/></dd></div>
      <div><dt>{t("什么结果改变决定")}</dt><dd><Plain value={idea.criterion}/></dd></div>
    </dl>
    <details className="graph-evidence"><summary>{t("进一步检查与完整实验")}</summary>
      <dl className="idea-details">
        {idea.interface&&<>
          <div><dt>{t("A 输出什么")}</dt><dd><Plain value={idea.interface.aOutputs}/></dd></div>
          <div><dt>{t("B 需要什么")}</dt><dd><Plain value={idea.interface.bNeeds}/></dd></div>
          <div><dt>{t("两者之间缺什么")}</dt><dd><Plain value={idea.interface.missing}/></dd></div>
        </>}
        {idea.handoff&&<>
          <div><dt>{t("衔接所需输入")}</dt><dd><Plain value={idea.handoff.inputs}/></dd></div>
          <div><dt>{t("依赖的假设")}</dt><dd><Plain value={idea.handoff.assumptions}/></dd></div>
          <div><dt>{t("潜在冲突")}</dt><dd><Plain value={idea.handoff.conflicts}/></dd></div>
        </>}
        {idea.strongestCounter&&<div><dt>{t("更强质疑或更简单基线")}</dt><dd><Plain value={idea.strongestCounter}/></dd></div>}
        {idea.additionalValue&&<div><dt>{t("新方法可能在哪些样本上额外有用")}</dt><dd><Plain value={idea.additionalValue}/></dd></div>}
        {idea.gap&&<div><dt>{t("待核对的空白")}</dt><dd><Plain value={idea.gap}/></dd></div>}
        <div><dt>{t("最小实验")}</dt><dd><ExperimentText value={idea.experiment}/></dd></div>
        {idea.search&&<div><dt>{t("查新检索词")}</dt><dd>{idea.search}</dd></div>}
      </dl>
    </details>
    <EvidenceDrawer idea={idea} files={files} showRef={showRef}/>
    <div className="actions">
      {saved?<Button icon="arrow" level="primary" onClick={onSave}>{t("打开研究想法")}</Button>:
        <Button icon="plus" level="primary" disabled={saving} onClick={onSave}>{saving?t("保存中…"):t("加入验证")}</Button>}
    </div>
  </article>;
}

function EvidenceDrawer({idea,files,showRef}:{idea:GraphIdea;files:Material[];showRef:(ref:string)=>void}){
  const count=new Set(idea.evidence.map(source=>source.fileId)).size;
  return <details className="graph-evidence">
    <summary>{t('看 {count} 篇原文依据',{count})}</summary>
    {idea.evidence.map(source=>{
      const file=files.find(item=>item.id===source.fileId&&!item.deleted);
      return <div key={source.ref} className="graph-idea-evidence">
        <strong>{file?.name??t("已移除的论文")}{source.location?' · '+source.location:''}{source.background?' '+t("· 背景提及"):''}</strong>
        <blockquote>{source.quote}</blockquote>
        {file&&<Button icon="eye" level="ghost" onClick={()=>showRef(source.ref)}>{t("查看原文")}</Button>}
      </div>;
    })}
  </details>;
}

export function GraphIdeaEvidence({idea,files,showRef}:{idea:GraphIdea;files:Material[];showRef:(ref:string)=>void}){
  return <details className="graph-evidence">
    <summary>{t('查看 {count} 篇论文的原文依据',{count:new Set(idea.evidence.map(source=>source.fileId)).size})}</summary>
    {idea.evidence.map(source=>{
      const file=files.find(item=>item.id===source.fileId&&!item.deleted);
      return <div key={source.ref} className="graph-idea-evidence">
        <strong>{file?.name??t("已移除的论文")}{source.location?' · '+source.location:''}</strong>
        <blockquote>{source.quote}</blockquote>
        {file&&<Button icon="eye" level="ghost" onClick={()=>showRef(source.ref)}>{t("查看原文")}</Button>}
      </div>;
    })}
  </details>;
}

function PointPicker({kind,label,projectId,files,fileId,point,busy,task,changeFile,changePoint,openPaper,showRef}:{
  kind:'method'|'design';label:string;projectId:string;files:Material[];fileId:string;point:Point|null;busy:boolean;task:Task;
  changeFile:(id:string)=>void;changePoint:(point:Point|null)=>void;openPaper:(id:string)=>void;showRef:(id:string)=>void;
}){
  const [data,setData]=useState<{fileId:string;points:Point[]}|null>(null);
  const choices=data?.fileId===fileId?data.points:null;
  useEffect(()=>{
    let active=true;
    if(fileId)void task(async()=>{
      const points=await api<Point[]>('research.graph.methods',{projectId,fileId,kind});
      if(active)setData({fileId,points});
    });
    return ()=>{active=false;};
  },[projectId,fileId,kind,task]);
  return <div>
    <Field name={t(label)}><select value={fileId} disabled={busy} onChange={event=>changeFile(event.target.value)}>
      <option value="">{t("选择一篇论文")}</option>{files.map(file=><option key={file.id} value={file.id}>{file.name}</option>)}
    </select></Field>
    {fileId&&choices&&<>{choices.length?<Field name={kind==='method'?t("具体方法"):t("具体实验条件")}>
      <select value={point?.index??''} disabled={busy} onChange={event=>changePoint(choices.find(option=>String(option.index)===event.target.value)??null)}>
        <option value="">{t("选择阅读卡中的一条")}</option>{choices.map(option=><option key={option.index} value={option.index}>{option.text}</option>)}
      </select></Field>:<p className="muted">{t("阅读卡中还没有可定位原文的条目。")+' '}<Button level="ghost" onClick={()=>openPaper(fileId)}>{t("打开阅读卡")}</Button></p>}</>}
    {point&&<Button level="ghost" onClick={()=>showRef(point.ref)}>{point.location||t("查看所选原文")}</Button>}
  </div>;
}
