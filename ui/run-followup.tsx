import { t } from './i18n';
import { useState } from 'react';
import { api, date, type ActionItem, type Detail, type HumanReview } from './types';
import { Button, Field, Modal, type Task } from './common';

export const humanReviewLabels={confirmed:'已确认',corrected:'需更正',pending:'待补证'};

export function HumanReviewDialog({run,index,close,save,task}:{run:Detail['run'];index:number;close:()=>void;save:()=>void;task:Task}) {
  const claim=run.claimReview?.[index];
  const previous=run.followup?.reviews.findLast(item=>item.index===index);
  const [status,setStatus]=useState<HumanReview['status']>(previous?.status??'pending');
  const [note,setNote]=useState(previous?.note??'');
  const [ref,setRef]=useState(previous?.ref??'');
  const [busy,setBusy]=useState(false);
  if(!claim)return null;
  const refs=[...new Set([...claim.sources.map(item=>item.chunkId),...(run.reportRefs??[])])];
  return <Modal title={t("记录人工核验")} close={()=>{if(!busy)close();}}>
    <p>{claim.claim}</p><form onSubmit={event=>{event.preventDefault();setBusy(true);void task(async()=>{
      await api('run.followup.save',{id:run.id,kind:'claim',index,status,note,ref});save();close();
    },t("人工核验已记录")).finally(()=>setBusy(false));}}>
      <Field name={t("核验状态")}><select value={status} onChange={event=>setStatus(event.target.value as HumanReview['status'])}>
        {Object.entries(humanReviewLabels).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
      </select></Field>
      <Field name={t("核对意见或更正")}><textarea rows={3} maxLength={2000} value={note} required={status==='corrected'} onChange={event=>setNote(event.target.value)}/></Field>
      {refs.length>0&&<Field name={t("对应原文")}><select value={ref} onChange={event=>setRef(event.target.value)}>
        <option value="">{t("不指定")}</option>{refs.map((id,number)=><option value={id} key={id}>{claim.sources.find(item=>item.chunkId===id)?.quote.slice(0,90)??t("报告原文")+' '+((run.reportRefs?.indexOf(id)??number)+1)}</option>)}
      </select></Field>}
      <div className="actions end"><Button disabled={busy} onClick={close}>{t("取消")}</Button><Button type="submit" level="primary" disabled={busy||status==='corrected'&&!note.trim()}>{t("保存核验")}</Button></div>
    </form>
  </Modal>;
}

export function DecisionActions({run,task,refresh}:{run:Detail['run'];task:Task;refresh:()=>void}) {
  const [decision,setDecision]=useState<string|null>(null);
  const [action,setAction]=useState<ActionItem|null>(null);
  const [busy,setBusy]=useState(false);
  const [removing,setRemoving]=useState(false);
  const latest=run.followup?.decisions.at(-1);
  const items=run.followup?.actions??[];
  function submit(input:object,after?:()=>void) {
    setBusy(true);
    void task(async()=>{await api('run.followup.save',{...input,id:run.id});refresh();after?.();}).finally(()=>setBusy(false));
  }
  function closeAction(){setAction(null);setRemoving(false);}
  return <section className="decision-actions">
    <div className="row"><h3>{t("决定与行动")}</h3><Button icon="check" onClick={()=>setDecision(latest?.text??'')}>{latest?t("更新决定"):t("确认决定")}</Button></div>
    {latest&&<p className="decision-confirmed">{latest.text} <small className="muted">· {date(latest.at)}</small></p>}
    <div className="row"><span className="muted">{items.length?`已完成 ${items.filter(item=>item.done).length} / ${items.length} 项`:t("暂无行动项")}</span>
      <Button icon="plus" onClick={()=>setAction({id:'',title:'',owner:'',due:'',criteria:'',done:false,updatedAt:''})}>{t("添加行动项")}</Button></div>
    {items.map(item=><div className="action-entry row" key={item.id}><div><label className="check">
      <input type="checkbox" checked={item.done} disabled={busy} onChange={event=>submit({kind:'toggle',actionId:item.id,done:event.target.checked})}/>{item.title}
    </label>{(item.owner||item.due)&&<small>{[item.owner&&'负责人 '+item.owner,item.due&&'截止 '+item.due].filter(Boolean).join(' · ')}</small>}{item.criteria&&<p>{t("验收 ·")+' '}{item.criteria}</p>}</div>
      <Button level="ghost" onClick={()=>setAction(item)} aria-label={t("编辑行动项")+' '+item.title}>{t("编辑")}</Button>
    </div>)}
    {decision!==null&&<Modal title={t("确认最终决定")} close={()=>{if(!busy)setDecision(null);}}><form onSubmit={event=>{event.preventDefault();submit({kind:'decision',text:decision},()=>setDecision(null));}}>
      <Field name={t("最终决定及理由")}><textarea autoFocus rows={4} maxLength={3000} value={decision} required onChange={event=>setDecision(event.target.value)}/></Field>
      <div className="actions end"><Button type="submit" level="primary" disabled={busy||!decision.trim()}>{t("保存决定")}</Button></div>
    </form></Modal>}
    {action&&<Modal title={action.id?t("编辑行动项"):t("添加行动项")} close={()=>{if(!busy)closeAction();}}>
      {removing?<><p>移除「{action.title}」？</p><div className="actions end"><Button onClick={()=>setRemoving(false)}>{t("返回")}</Button><Button level="danger" disabled={busy} onClick={()=>submit({kind:'remove',actionId:action.id},closeAction)}>{t("确认移除")}</Button></div></>:
        <form onSubmit={event=>{event.preventDefault();submit({kind:'action',actionId:action.id,...action},closeAction);}}>
          <Field name={t("行动内容")}><input autoFocus required maxLength={300} value={action.title} onChange={event=>setAction({...action,title:event.target.value})}/></Field>
          <div className="form-row"><Field name={t("负责人")}><input maxLength={100} value={action.owner} onChange={event=>setAction({...action,owner:event.target.value})}/></Field>
            <Field name={t("截止日期")}><input type="date" value={action.due} onChange={event=>setAction({...action,due:event.target.value})}/></Field></div>
          <Field name={t("验收条件")}><textarea rows={3} maxLength={1500} value={action.criteria} onChange={event=>setAction({...action,criteria:event.target.value})}/></Field>
          <div className="actions end">{action.id&&<Button level="ghost" onClick={()=>setRemoving(true)}>{t("移除")}</Button>}<Button type="submit" level="primary" disabled={busy||!action.title.trim()}>{t("保存行动项")}</Button></div>
        </form>}
    </Modal>}
  </section>;
}
