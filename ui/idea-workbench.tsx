import { t } from './i18n';
import { useState } from 'react';
import { Button, Field, Modal, Pill, Plain, type Task } from './common';
import { api, date, type ExperimentPlan, type IdeaToolsData, type IdeaWeakness, type Material, type NoveltyCheck, type ResearchIdea } from './types';

export function ExperimentText({value}:{value:string}){
  const formatted=value.replace(/([^\n])[ \t]+(?=\d{1,2}[.、]\s+\*\*)/gu,'$1\n');
  return <Plain value={formatted}/>;
}

type WorkbenchProps = {
  projectId:string;idea:ResearchIdea;state?:IdeaToolsData['settings'][number];impacts:IdeaToolsData['impacts'];
  ready:boolean;task:Task;files:Material[];showRef:(ref:string,direct?:boolean)=>void;settings:()=>void;
  sourceFiles:string[];queryHint?:string;edit:()=>void;
};

export function IdeaWorkbench({projectId,idea,state,impacts,ready,task,files,showRef,settings,sourceFiles,queryHint,edit}:WorkbenchProps){
  const [view,setView]=useState<'check'|'plan'|'weakness'|null>(null);
  const [trackingBusy,setTrackingBusy]=useState(false);
  const [preparing,setPreparing]=useState(false);
  const [prepared,setPrepared]=useState<IdeaWeakness|null>(null);
  const payload={projectId,ideaId:idea.id};
  const tracking=Boolean(state?.trackingSince);
  const latest=prepared?.revision===idea.updatedAt&&prepared.at>=(state?.weakness?.at??'')?prepared:state?.weakness;
  const weakness=latest?.revision===idea.updatedAt?latest:undefined;
  const current=impacts.filter(item=>item.ideaId===idea.id&&item.revision===idea.updatedAt&&item.weaknessAt===weakness?.at);
  function prepare(){
    if(!ready){settings();return;}
    setPreparing(true);
    void task(async()=>{
      setPrepared(await api<IdeaWeakness>('research.idea.verification.prepare',payload));
      setView('weakness');
    }).finally(()=>setPreparing(false));
  }
  return <div className="idea-workbench">
    <div className="actions">
      <Button icon="spark" level="primary" disabled={preparing} onClick={()=>weakness?setView('weakness'):prepare()}>
        {preparing?t('正在核对论文与假设…'):weakness?t('查看 AI 验证建议'):t('AI 准备验证')}
      </Button>
      <Button icon="search" onClick={()=>setView('check')}>{t("查查有没有人做过")}</Button>
    </div>
    <details className="idea-tools-more graph-evidence"><summary>{t('更多验证操作')}</summary><div className="actions">
      <Button icon="grid" onClick={()=>setView('plan')}>{t('查看实验方案')}</Button>
      <Button disabled={preparing} onClick={()=>setView('weakness')}>{t('手动选择论文核对')}</Button>
      <Button icon="history" aria-pressed={tracking} disabled={trackingBusy} onClick={()=>{
        if(!ready&&!tracking){settings();return;}
        setTrackingBusy(true);
        void task(()=>api('research.idea.track',{...payload,enabled:!tracking})).finally(()=>setTrackingBusy(false));
      }}>{tracking?t("已跟踪文献"):t("持续跟踪新文献")}</Button>
    </div></details>
    {weakness&&<p className="muted">{t("待验证的前提 ·")+' '}{weakness.premise}</p>}
    {tracking&&<small className="muted">{weakness?t("新导入的论文完成阅读卡后，会核对这个前提。"):t("新导入的 PDF 完成阅读卡后会评估与此假设的关系。")}</small>}
    {current.length>0&&<details className="graph-evidence" open={current.some(item=>!item.read)}>
      <summary>{weakness?t("前提的新文献反馈"):t("新文献反馈")} · {current.filter(item=>!item.read).length}{' '+t("条待核对")}</summary>
      {current.map(item=><section className="idea-signal" key={item.id}>
        <strong>{files.find(file=>file.id===item.fileId)?.name??t("原文献")}</strong>
        {item.status==='ready'?<><p><Pill>{item.kind}</Pill> {item.text}</p><blockquote>{item.quote}</blockquote></>:
          <p role="status">{t("本次未取得可核对的判断，可重试。")}</p>}
        <div className="actions">
          {item.ref&&<Button icon="eye" onClick={()=>showRef(item.ref!)}>{t("核对原文")}</Button>}
          {item.status==='ready'&&<Button onClick={edit}>{t("编辑研究想法")}</Button>}
          {item.status==='failed'&&tracking&&<Button onClick={()=>void task(()=>api('research.idea.impact.review',{...payload,fileId:item.fileId,retry:true}))}>{t("重新评估")}</Button>}
          {!item.read&&<Button level="ghost" onClick={()=>void task(()=>api('research.idea.impact.review',{...payload,fileId:item.fileId}))}>{t("标记已查看")}</Button>}
        </div>
      </section>)}
    </details>}
    {view==='check'&&<CheckDialog {...{projectId,idea,ready,task,showRef,queryHint}} previous={state?.check} close={()=>setView(null)}/>}
    {view==='plan'&&<PlanDialog {...{projectId,idea,ready}} previous={state?.plan??null} suggestion={weakness} close={()=>setView(null)}/>}
    {view==='weakness'&&<WeaknessDialog {...{projectId,idea,ready,files,sourceFiles,showRef}} previous={latest}
      draft={result=>{setPrepared(result);setView('plan');}} close={()=>setView(null)}/>}
  </div>;
}

function WeaknessDialog({projectId,idea,files,sourceFiles,previous,ready,showRef,close,draft}:Pick<WorkbenchProps,
  'projectId'|'idea'|'files'|'sourceFiles'|'ready'|'showRef'>&{previous?:IdeaWeakness;close:()=>void;draft:(result:IdeaWeakness)=>void}){
  const options=files.filter(file=>file.count>0);
  const [selected,setSelected]=useState(()=>(previous?.papers.map(paper=>paper.fileId)??sourceFiles).filter(id=>options.some(file=>file.id===id)).slice(0,4));
  const [value,setValue]=useState(previous);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function run(){
    if(!ready){setError('请先在设置中配置模型。');return;}
    setBusy(true);setError('');
    try{setValue(await api<IdeaWeakness>('research.idea.weakness',{projectId,ideaId:idea.id,fileIds:selected}));}
    catch(problem){setError(message(problem));}
    finally{setBusy(false);}
  }
  return <Modal title={t('验证建议与原文')} close={close}>
    <details className="graph-evidence" open={!previous||undefined}><summary>{t('手动选择论文核对')}</summary>
    <form onSubmit={event=>{event.preventDefault();if(selected.length&&!busy)void run();}}>
      <fieldset disabled={busy} className="weakness-papers">
        <legend>{t("选择 1–4 篇用于核对的论文")}</legend>
        {!options.length&&<p>{t("请先在文献库导入含可读原文的论文。")}</p>}
        {options.map(file=><label className="research-check" key={file.id}>
          <input type="checkbox" checked={selected.includes(file.id)} disabled={selected.length>=4&&!selected.includes(file.id)}
            onChange={event=>setSelected(event.target.checked?[...selected,file.id]:selected.filter(id=>id!==file.id))}/>{file.name}
        </label>)}
      </fieldset>
      <Button type="submit" level="primary" disabled={!selected.length||busy}>{busy?t("正在核对论文与假设…"):value?t("重新检查"):t("开始检查")}</Button>
      {error&&<p className="notice" role="alert">{error}</p>}
    </form></details>
    {value&&<section className="novelty-results">
      <h3>{value.premise}</h3>
      {value.revision!==idea.updatedAt&&<p className="notice">{t("想法有过更新，请根据当前内容重新检查。")}</p>}
      <p>{value.why}</p>
      <dl className="idea-details"><div><dt>{t("最先做的检查")}</dt><dd>{value.test}</dd></div><div><dt>{t("什么结果会改变判断")}</dt><dd>{value.criterion}</dd></div></dl>
      {value.revision===idea.updatedAt&&<Button icon="arrow" level="primary" disabled={busy} onClick={()=>draft(value)}>{t('带入实验草稿')}</Button>}
      {value.papers.map(row=>{
        const file=files.find(item=>item.id===row.fileId);
        return <section key={row.fileId} className="novelty-row">
          <strong>{file?.name??t("已移除的论文")}</strong>
          <p><Pill>{t(row.status)}</Pill> {row.comment}</p>
          {row.sources.map((item,index)=><details className="graph-evidence" key={item.ref+index}>
            <summary>{t("查看原文依据")}</summary><blockquote>{item.quote}</blockquote>
            {file&&<Button icon="eye" onClick={()=>showRef(item.ref,true)}>{t("定位原文")}</Button>}
          </details>)}
        </section>;
      })}
    </section>}
  </Modal>;
}

function CheckDialog({projectId,idea,previous,ready,showRef,queryHint,task,close}:Pick<WorkbenchProps,'projectId'|'idea'|'ready'|'task'|'showRef'|'queryHint'>&{
  previous?:NoveltyCheck|null;close:()=>void;
}){
  const [query,setQuery]=useState(previous?.query??queryHint??idea.title);
  const [seed,setSeed]=useState(previous?.seed??'');
  const [showSeed,setShowSeed]=useState(Boolean(previous?.seed));
  const [external,setExternal]=useState(false);
  const [authorization,setAuthorization]=useState<string|null>(null);
  const [confirming,setConfirming]=useState(false);
  const [result,setResult]=useState(previous);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const payload={projectId,ideaId:idea.id};
  function clearAuthorization(){
    setExternal(false);
    setAuthorization(null);
  }
  function changeScope(){
    if(!authorization)return;
    clearAuthorization();
    setError('检索范围已更改，请重新勾选以确认本次联网。');
  }
  async function toggleExternal(checked:boolean){
    setError('');
    if(!checked){clearAuthorization();return;}
    if(!query.trim()){setError('请输入检索词后再勾选。');return;}
    setConfirming(true);
    try{
      const token=await api<string|null>('research.idea.check.authorize',{...payload,query,seed});
      setAuthorization(token);
      setExternal(Boolean(token));
      if(token)setShowSeed(true);
    }catch(error){setError(message(error));}
    finally{setConfirming(false);}
  }
  async function run(){
    if(!ready){setError('请先在设置中配置模型。');return;}
    setBusy(true);setError('');
    try{setResult(await api<NoveltyCheck>('research.idea.check',{...payload,query,seed:external?seed:'',external,authorization}));}
    catch(error){setError(message(error));}
    finally{if(authorization)clearAuthorization();setBusy(false);}
  }
  return <Modal title={t("查查有没有人做过")} close={close}>
    <form onSubmit={event=>{event.preventDefault();if(!busy&&!confirming&&query.trim())void run();}}>
      <Field name={t("查新检索词")} hint={t("用方法、任务和适用条件组合检索，可改用英文关键词。")}>
        <input value={query} disabled={busy||confirming} onChange={event=>{setQuery(event.target.value);changeScope();}} maxLength={240} required/>
      </Field>
      <label className="research-check"><input type="checkbox" checked={external} disabled={busy||confirming}
        onChange={event=>void toggleExternal(event.target.checked)}/>{' '+t("同时检索外部题录（每次需确认）")}</label>
      {showSeed&&<Field name={t("种子 DOI（可选）")} hint={t("联网时可沿这篇论文的参考文献和后续引用继续找。")}><input value={seed} maxLength={240} disabled={busy||confirming}
        onChange={event=>{setSeed(event.target.value);changeScope();}}/></Field>}
      <div className="actions"><Button type="submit" icon="search" level="primary" disabled={busy||confirming||!query.trim()}>{busy?t("正在查找和核对…"):t("开始查新")}</Button>
        {!showSeed&&<Button level="ghost" disabled={busy||confirming} onClick={()=>setShowSeed(true)}>{t("添加种子 DOI")}</Button>}
      </div>
      {error&&<p className="notice" role="alert">{error}</p>}
    </form>
    {result&&<div className="novelty-results">
      <h3>{t("查新结果 ·")+' '}{date(result.at)}</h3>
      {result.revision!==idea.updatedAt&&<p className="notice">{t("想法在这次查新后有过更新。")}</p>}
      <p className="muted">{t("检索词")+' '}{result.query}</p>
      <p className="muted">{t("本次检索范围")+' '}{result.scope.join('、')}</p>
      {result.warnings.map(warning=><p key={warning} className="notice">{warning}</p>)}
      {!result.rows.length&&<p>{t("在本次范围内没有找到候选资料。")}</p>}
      {result.rows.length>0&&!result.rows.some(row=>row.kind==='高度重合')&&<p>{t("本次提供的材料中暂无可确认的高度重合工作。")}</p>}
      {result.rows.map((row,index)=><section className="novelty-row" key={row.doi||row.fileId+index}>
        {index===0&&['高度重合','部分重合'].includes(row.kind)&&<h4>{t("本次找到的最接近工作")}</h4>}
        <div className="idea-card-head"><strong>{row.title}</strong><Pill tone={row.kind==='高度重合'?'warn':'neutral'}>{t(row.kind)}</Pill></div>
        <small className="muted">{row.level} · {row.origin}</small>
        {row.work||row.overlap||row.gap?<dl className="idea-details">
          <div><dt>{t("做了什么")}</dt><dd>{row.work||t("材料未明确")}</dd></div>
          <div><dt>{t("重合之处")}</dt><dd>{row.overlap||t("待核对")}</dd></div>
          <div><dt>{t("还需核查")}</dt><dd>{row.gap||t("待核对")}</dd></div>
        </dl>:<p className="muted">{t("建议打开资料核对方法和实验条件。")}</p>}
        {row.quote&&<details className="graph-evidence"><summary>{t("查看判断依据")}</summary><blockquote>{row.quote}</blockquote></details>}
        <div className="actions">
          {row.ref&&<Button icon="eye" onClick={()=>{close();showRef(row.ref);}}>{t("核对原文")}</Button>}
          {row.doi&&<Button icon="link" onClick={()=>void task(()=>api('research.idea.check.open',{...payload,doi:row.doi}))}>{t("打开 DOI")}</Button>}
        </div>
      </section>)}
    </div>}
  </Modal>;
}

const planFields=[
  ['data','手头有哪些数据或资源？',800],['control','现在有哪些可用对照？',800],['focus','最想先验证哪一点？',800],
  ['steps','实验步骤',2800],['metric','观察指标与替代解释',800],['threshold','我确认的判断标准',400],
  ['thresholdBasis','判断标准的依据',500],['result','实际结果与复盘',2000],
] as const;
const message=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+': Error: /,'');

function PlanDialog({projectId,idea,previous,ready,close,suggestion}:Pick<WorkbenchProps,'projectId'|'idea'|'ready'>&{
  previous:ExperimentPlan|null;close:()=>void;suggestion?:IdeaWeakness;
}){
  const [plan,setPlan]=useState<ExperimentPlan>(previous??{data:'',control:'',focus:'',steps:'',metric:'',threshold:'',thresholdBasis:'',result:'',decision:'待验证'});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const payload={projectId,ideaId:idea.id};
  async function generate(){
    setBusy(true);setError('');
    try{
      const value=await api<ExperimentPlan>('research.idea.plan.draft',{...payload,data:plan.data,control:plan.control,focus:plan.focus});
      setPlan(current=>({...current,steps:value.steps,metric:value.metric,thresholdBasis:current.threshold&&current.thresholdBasis?current.thresholdBasis:value.thresholdBasis}));
    }catch(error){setError(message(error));}
    finally{setBusy(false);}
  }
  async function save(){
    setBusy(true);setError('');
    try{
      await api('research.idea.plan.save',{...payload,plan,previous});
      close();
    }catch(error){setError(message(error));}
    finally{setBusy(false);}
  }
  const field=([key,label,max]:typeof planFields[number])=><Field key={key} name={t(label)}>
    <textarea rows={key==='steps'?5:2} maxLength={max} disabled={busy} value={plan[key]}
      onChange={event=>setPlan({...plan,[key]:event.target.value})}/>
  </Field>;
  return <Modal title={t('实验方案')} close={close}>
    <p>{idea.hypothesis||idea.title}</p>
    {suggestion&&<div className="idea-draft-suggestion">
      <p className="muted">{t('可用 AI 建议填入空白字段，已有内容会原样保留。')}</p>
      <Button icon="spark" disabled={busy||Boolean(plan.focus&&plan.steps&&plan.metric)} onClick={()=>setPlan(current=>({...current,
        focus:current.focus||suggestion.premise,steps:current.steps||suggestion.test,metric:current.metric||suggestion.criterion,
      }))}>{t('填入空白字段')}</Button>
    </div>}
    {planFields.slice(0,3).map(field)}
    <Button icon="spark" disabled={busy||!ready||![plan.data,plan.control,plan.focus].every(value=>value.trim())}
      onClick={generate}>{busy?t("正在处理…"):ready?t("起草实验步骤和指标"):t("配置模型后起草")}</Button>
    {planFields.slice(3,7).map(field)}
    <details className="graph-evidence" open={Boolean(plan.result)||undefined}><summary>{t("记录实际结果与下一步")}</summary>
      {field(planFields[7])}
      <Field name={t("复盘决定")}><select value={plan.decision} onChange={event=>setPlan({...plan,decision:event.target.value})}>
        {['待验证','继续','调整','搁置'].map(value=><option key={value} value={value}>{t(value)}</option>)}
      </select></Field>
    </details>
    {error&&<p className="notice" role="alert">{error}</p>}
    <Button level="primary" icon="check" disabled={busy} onClick={save}>{t("保存实验方案")}</Button>
  </Modal>;
}
