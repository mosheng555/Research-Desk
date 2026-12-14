import { useMemo, useState, useDeferredValue } from 'react';
import { Button, Field, Modal } from './common';
import { Icon } from './icons';
import { t, uiLanguage } from './i18n';
import type { Material } from './types';
import './library-tools.css';

export type Paper={id:string;position:number;status:string;citation:string;reason:string;tags?:string[];favorite?:boolean;lastReadAt?:string};
export const statuses=['待阅读','在读','已读','待复核'];
export type BatchAction='favorite'|'status'|'addTag'|'removeTag';

export function useShelf(files:Material[],papers:Map<string,Paper>){
  const [search,setSearch]=useState('');
  const query=useDeferredValue(search).trim().toLowerCase();
  const [status,setStatus]=useState('');
  const [tag,setTag]=useState('');
  const [favorites,setFavorites]=useState(false);
  const [sort,setSort]=useState('');
  const [expanded,setExpanded]=useState(false);
  const language=uiLanguage();
  const tags=useMemo(()=>Array.from(new Set(files.flatMap(file=>papers.get(file.id)?.tags??[]))).sort(),[files,papers]);
  const {matches,counts}=useMemo(()=>{
    const counts=new Map<string,number>();
    const matches=files.filter(file=>{
      const record=papers.get(file.id);
      if(favorites&&!record?.favorite||tag&&!record?.tags?.includes(tag))return false;
      if(query&&![file.name,record?.reason,record?.citation,...record?.tags??[]].join(' ').toLowerCase().includes(query))return false;
      const state=record?.status??statuses[0];
      counts.set(state,(counts.get(state)??0)+1);
      return true;
    });
    if(sort==='title'){
      const collator=new Intl.Collator(language,{numeric:true,sensitivity:'base'});
      matches.sort((a,b)=>collator.compare(a.name,b.name));
    }else if(sort==='recent')matches.sort((a,b)=>(papers.get(b.id)?.lastReadAt??'').localeCompare(papers.get(a.id)?.lastReadAt??''));
    else if(sort==='new')matches.sort((a,b)=>(b.createdAt??'').localeCompare(a.createdAt??''));
    return {matches,counts};
  },[files,papers,tag,favorites,sort,query,language]);
  const filtered=useMemo(()=>status?matches.filter(file=>(papers.get(file.id)?.status??statuses[0])===status):matches,[matches,status,papers]);
  const clear=()=>{setSearch('');setTag('');setFavorites(false);setStatus('');setSort('');};
  return {filtered,clear,tags,toolbar:(selecting:boolean,toggle:()=>void)=><>
    <div className="shelf-toolbar">
      <div className="reading-filters" role="group" aria-label={t('阅读状态')}>
        {['',...statuses].map(value=><button key={value} type="button" aria-pressed={status===value} onClick={()=>setStatus(value)}>
          {t(value||'全部文献')}<small>{value?counts.get(value)??0:matches.length}</small>
        </button>)}
      </div>
      <div className="shelf-actions">
        <label className="shelf-search"><Icon name="search"/><input type="search" aria-label={t('搜索文献')} placeholder={t('搜索标题、题录或标签')} value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <Button icon="filter" aria-expanded={expanded} aria-pressed={expanded||!!tag||favorites||!!sort} onClick={()=>setExpanded(!expanded)}>{t('筛选')}</Button>
        <Button icon="grid" aria-pressed={selecting} onClick={toggle}>{selecting?t('退出多选'):t('多选')}</Button>
      </div>
    </div>
    {expanded&&<div className="organize-filters actions">
      <Button icon="star" aria-pressed={favorites} onClick={()=>setFavorites(!favorites)}>{t('只看收藏')}</Button>
      <select aria-label={t('标签')} value={tag} onChange={event=>setTag(event.target.value)}>
        <option value="">{t('全部标签')}</option>
        {(tag&&!tags.includes(tag)?[tag,...tags]:tags).map(item=><option key={item}>{item}</option>)}
      </select>
      <select aria-label={t('排序')} value={sort} onChange={event=>setSort(event.target.value)}>
        <option value="">{t('默认顺序')}</option><option value="new">{t('最近导入')}</option>
        <option value="recent">{t('最近阅读')}</option><option value="title">{t('按文件名')}</option>
      </select>
      <Button level="ghost" onClick={clear}>{t('清除筛选')}</Button>
    </div>}
  </>};
}

export function OrganizeDialog({count,tags,save,close}:{count:number;tags:string[];save:(action:BatchAction,value:string|boolean)=>Promise<boolean>;close:()=>void}){
  const [action,setAction]=useState<BatchAction>('addTag');
  const [label,setLabel]=useState('');
  const [status,setStatus]=useState(statuses[0]);
  const [favorite,setFavorite]=useState(true);
  const [busy,setBusy]=useState(false);
  const value=action==='favorite'?favorite:action==='status'?status:label.trim();
  return <Modal title={t('整理 {count} 篇文献',{count})} close={()=>{if(!busy)close();}}>
    <form className="organize-form" onSubmit={async event=>{
      event.preventDefault();
      if(busy||value==='')return;
      setBusy(true);
      try{if(await save(action,value))close();}finally{setBusy(false);}
    }}>
      <Field name={t('操作')}><select value={action} onChange={event=>{setAction(event.target.value as BatchAction);setLabel('');}}>
        <option value="addTag">{t('添加标签')}</option><option value="removeTag">{t('移除标签')}</option>
        <option value="status">{t('阅读状态')}</option><option value="favorite">{t('收藏')}</option>
      </select></Field>
      {action==='status'?<Field name={t('阅读状态')}><select value={status} onChange={event=>setStatus(event.target.value)}>{statuses.map(item=><option key={item} value={item}>{t(item)}</option>)}</select></Field>:
        action==='favorite'?<Field name={t('收藏')}><select value={String(favorite)} onChange={event=>setFavorite(event.target.value==='true')}><option value="true">{t('收藏')}</option><option value="false">{t('取消收藏')}</option></select></Field>:
        <Field name={t('标签')}>{action==='addTag'?<><input list="existing-tags" required maxLength={32} value={label} onChange={event=>setLabel(event.target.value)} placeholder={t('输入或选择一个标签')}/><datalist id="existing-tags">{tags.map(item=><option key={item} value={item}/>)}</datalist></>:
          <select required value={label} onChange={event=>setLabel(event.target.value)}><option value="">{t('选择标签')}</option>{tags.map(item=><option key={item}>{item}</option>)}</select>}</Field>}
      <div className="actions end"><Button disabled={busy} onClick={close}>{t('取消')}</Button><Button type="submit" level="primary" disabled={busy||value===''}>{t('应用')}</Button></div>
    </form>
  </Modal>;
}

export const summaryLabels={queued:'等待总结',running:'正在总结',ready:'总结就绪',failed:'总结待重试'};
