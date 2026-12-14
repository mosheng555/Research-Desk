import { t } from './i18n';
import { useEffect, useState } from 'react';
import { Button, Modal, type Task } from './common';
import { api } from './types';

type Bytes={count:number;bytes:number};
type Copy={name:string;project?:string;location:string;external?:boolean};
type Storage={originals:Bytes;translations:Bytes;edited:Bytes;downloads:Bytes;cache:Bytes&{memory:number};
  disk:number;database:string;duplicates:Copy[][]};
const format=(amount:number)=>amount<1024?amount+' B':amount<1048576?(amount/1024).toFixed(1)+' KiB':
  amount<1073741824?(amount/1048576).toFixed(1)+' MiB':(amount/1073741824).toFixed(2)+' GiB';

export function ResearchStorage({task}:{task:Task}){
  const [report,setReport]=useState<Storage|null>(null);
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [result,setResult]=useState<{count:number;compacted:boolean;reclaimed:number}|null>(null);
  async function refresh(){setReport(await api<Storage>('research.storage'));}
  function scan(){
    setBusy(true);
    void task(refresh).finally(()=>setBusy(false));
  }
  useEffect(scan,[]);
  function clean(){
    setConfirm(false);setBusy(true);
    void task(async()=>{
      setResult(await api<{count:number;compacted:boolean;reclaimed:number}>('research.storage.clear'));
      await refresh();
    }).finally(()=>setBusy(false));
  }
  const reveal=(path:string)=>void task(()=>api('research.storage.reveal',{path}));
  return <section className="card research-storage">
    <div className="row"><h2>{t("存储占用")}</h2><Button disabled={busy} icon="sync" onClick={scan}>{busy?t("处理中…"):t("重新统计")}</Button></div>
    {!report&&<p className="muted">{busy?t("正在统计工作区…"):t("点击重新统计获取占用情况。")}</p>}
    {report&&<>
      <div className="storage-totals">
        {([['originals','文献库原始 PDF'],['translations','已译 PDF'],['edited','其中已编辑译稿'],['cache','可重建磁盘预览']] as const)
          .map(([key,label])=><div key={key}><span>{t(label)}</span><strong>{format(report[key].bytes)}</strong><small>{report[key].count} {key==='translations'||key==='edited'||key==='cache'?t('页'):t('份')}</small></div>)}
      </div>
      <p className="muted">{t('工作区数据库与日志占用 {size}。PDF 译稿以工作区保存大小计，内存预览目前占用 {memory}。',{size:format(report.disk),memory:format(report.cache.memory)})}</p>
      <div className="actions"><Button disabled={busy||!report.cache.bytes&&!report.cache.memory} onClick={()=>setConfirm(true)}>{t("清理可重建预览")}</Button>
        <Button level="ghost" icon="folder" onClick={()=>reveal(report.database)}>{t("打开工作区位置")}</Button></div>
      {result&&<p role="status">{t('已清理 {count} 个磁盘预览。',{count:result.count})}{' '}
        {result.compacted?t('本次磁盘占用减少 {size}。',{size:format(result.reclaimed)}):t('数据库整理暂未完成，已清理的页面空间可由数据库复用。')}</p>}
      <details><summary>{t('重复 PDF 与课题位置（{count} 组）',{count:report.duplicates.length})}</summary>
        {!report.duplicates.length&&<p className="muted">{t("没有找到内容指纹相同的 PDF 副本。")}</p>}
        {report.duplicates.map(copies=><article className="research-list-row" key={copies.map(copy=>copy.location+copy.name+copy.project).join('|')}>
          {copies.map((copy,index)=><div className="research-list-row" key={index}><strong>{copy.name}</strong>
            <p>{copy.project||t("课题已移除")} · {copy.external?t("订阅下载文件"):t("文献库数据库")}</p>
            <p className="muted storage-location">{copy.location}</p>
            {copy.external&&<Button level="ghost" icon="folder" onClick={()=>reveal(copy.location)}>{t("在文件夹中查看")}</Button>}</div>)}
        </article>)}
      </details>
    </>}
    {confirm&&report&&<Modal title={t("清理可重建预览")} close={()=>setConfirm(false)}>
      <p>{t('预计清理 {disk} 的磁盘预览和 {memory} 的内存预览。下次打开对应页面会重新生成预览。',{disk:format(report.cache.bytes),memory:format(report.cache.memory)})}</p>
      <div className="actions end"><Button onClick={()=>setConfirm(false)}>{t("取消")}</Button><Button level="primary" onClick={clean}>{t("清理预览")}</Button></div>
    </Modal>}
  </section>;
}
