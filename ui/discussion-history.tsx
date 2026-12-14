import { t } from './i18n';
import { useState } from 'react';
import { Button, Modal, type Task } from './common';
import { Icon } from './icons';
import { api, date, statuses, type DiscussionThread, type Material } from './types';

type Action = 'trash'|'restore'|'delete';
type Request = {action:Action;threads:DiscussionThread[]};
const generating = (thread:DiscussionThread) => ['running','pausing'].includes(thread.status);

export function DiscussionHistory({projectId,threads,files,open,refresh,task}:{
  projectId:string;threads:DiscussionThread[];files:Material[];open:(id:string)=>void;refresh:()=>Promise<void>;task:Task;
}) {
  const [trash,setTrash]=useState(false);
  const [managing,setManaging]=useState(false);
  const [checked,setChecked]=useState<string[]>([]);
  const [pending,setPending]=useState<Request|null>(null);
  const [undo,setUndo]=useState<DiscussionThread[]>([]);
  const [busy,setBusy]=useState(false);
  const visible=threads.filter(thread=>Boolean(thread.trashedAt)===trash);
  const selected=visible.filter(thread=>checked.includes(thread.id));
  const trashCount=threads.filter(thread=>thread.trashedAt).length;
  const namesFor=(thread:DiscussionThread)=>thread.fileIds.map(id=>files.find(file=>file.id===id)?.name??'已移除文献');

  function apply({action,threads:items}:Request) {
    setBusy(true);
    void task(async()=>{
      await api('research.discussion.manage',{projectId,threadIds:items.map(thread=>thread.id),action,
        stopRunning:action==='trash'&&items.some(generating)});
      await refresh();
      setChecked([]);
      setPending(null);
      setUndo(action==='trash'?items:[]);
    },action==='delete'?'讨论已彻底删除':action==='restore'?'讨论已恢复':undefined).finally(()=>setBusy(false));
  }
  function request(action:Action,items:DiscussionThread[]){
    if(action==='delete'||action==='trash'&&items.some(generating))setPending({action,threads:items});
    else apply({action,threads:items});
  }

  return <section className="card discussion-history">
    <div className="lit-tools"><h2>{trash?t("讨论回收站"):t("历史讨论")}</h2><div className="actions">
      {visible.length>0&&<Button aria-pressed={managing} disabled={busy} onClick={()=>{setManaging(!managing);setChecked([]);}}>{managing?t("完成管理"):t("管理")}</Button>}
      <Button disabled={busy} onClick={()=>{setTrash(!trash);setManaging(false);setChecked([]);}}>{trash?t("返回历史讨论"):`回收站（${trashCount}）`}</Button>
    </div></div>
    {!!undo.length&&<div className="discussion-history-feedback" role="status"><span>{t("已移除")+' '}{undo.length}{' '+t("场讨论")}</span>
      <Button level="ghost" disabled={busy} onClick={()=>apply({action:'restore',threads:undo})}>{t("撤销")}</Button></div>}
    {managing&&selected.length>0&&<div className="actions discussion-history-feedback">
      <Button disabled={busy} onClick={()=>request(trash?'restore':'trash',selected)}>{trash?t("恢复所选"):t("移除所选")} {selected.length}{' '+t("场")}</Button>
      {trash&&<Button level="danger" disabled={busy} onClick={()=>request('delete',selected)}>{t("彻底删除所选")}</Button>}
    </div>}
    {visible.length?visible.map(thread=>{
      const names=namesFor(thread);
      const summary=<><strong title={thread.title}>{thread.title}</strong>
        <small>{t(statuses[thread.status]??thread.status)} · {date(thread.updatedAt)} · {thread.rounds}{' '+t("轮")}</small>
        {names.length>0&&<small title={names.join('、')}>{names.map(name=>name.replace(/\.pdf$/iu,'')).map(name=>name.length>45?name.slice(0,42)+'…':name).join('、')}</small>}
        {thread.preview&&<small className="discussion-history-preview">{thread.preview}</small>}</>;
      return <div className="discussion-history-row" key={thread.id}>
        {managing&&<input type="checkbox" aria-label={`选择 ${thread.title} · ${date(thread.updatedAt)}`} disabled={busy}
          checked={checked.includes(thread.id)} onChange={event=>setChecked(event.target.checked?[...checked,thread.id]:checked.filter(id=>id!==thread.id))}/>}
        {trash?<div className="discussion-history-label">{summary}</div>:
          <button type="button" className="file-button" disabled={busy} onClick={()=>open(thread.runId)}>
            <span className="file-icon"><Icon name="forum"/></span><span>{summary}</span><Icon name="chevron"/>
          </button>}
        {trash?<div className="actions"><Button disabled={busy} onClick={()=>request('restore',[thread])}>{t("恢复")}</Button>
          <Button disabled={busy} onClick={()=>request('delete',[thread])}>{t("彻底删除")}</Button></div>:
          <Button level="ghost" disabled={busy} onClick={()=>request('trash',[thread])}>{generating(thread)?t("停止并移除"):t("移到回收站")}</Button>}
      </div>;
    }):<p className="muted">{trash?t("回收站为空。"):t("已开始的讨论会保存在这里。")}</p>}
    {pending&&<Modal title={pending.action==='delete'?t("彻底删除讨论"):t("停止并移除讨论")} close={()=>{if(!busy)setPending(null);}}>
      <p>{pending.action==='delete'?t("删除后无法恢复。"):t("正在生成的讨论将停止，已有内容可从回收站恢复。")}</p>
      <ul>{pending.threads.map(thread=><li key={thread.id}><strong>{thread.title}</strong> · {thread.rounds}{' '+t("轮 ·")+' '}{date(thread.updatedAt)}
        {namesFor(thread).length>0&&<div className="muted">{namesFor(thread).join('、')}</div>}</li>)}</ul>
      <div className="actions end"><Button disabled={busy} onClick={()=>setPending(null)}>{t("取消")}</Button>
        <Button level="danger" disabled={busy} onClick={()=>apply(pending)}>{pending.action==='delete'?t("彻底删除"):t("停止并移除")}</Button></div>
    </Modal>}
  </section>;
}
