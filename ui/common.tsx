import { t } from './i18n';
import { lazy, Suspense, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './icons';
import { decodeMathEntities, inlineParts, markdownBlocks, summaryMarkup } from '../core/markdown.mjs';

const TypesetFormula=lazy(()=>import('./formula'));

export type Task = <T,>(work:()=>Promise<T>, message?:string)=>Promise<T|undefined>;

export function Button({ icon, level = 'normal', children, ...props }:ButtonHTMLAttributes<HTMLButtonElement>&{icon?:string;level?:'normal'|'primary'|'ghost'|'danger'}) {
  return <button type="button" {...props} className={'button '+level+(props.className ? ' '+props.className : '')}>{icon && <Icon name={icon}/>} {children}</button>;
}
export function Empty({ icon = 'folder', title, description, children }:{icon?:string;title:string;description?:string;children?:ReactNode}) {
  return <div className="empty"><span className="empty-icon"><Icon name={icon}/></span><strong>{title}</strong>{description && <p>{description}</p>}{children}</div>;
}
export function Modal({title, children, close}:{title:string;children:ReactNode;close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{ const dialog=ref.current; if (dialog && !dialog.open) dialog.showModal(); },[]);
  return <dialog ref={ref} onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget) close();}}>
    <div className="modal-inner"><div className="modal-title"><h2>{title}</h2><Button icon="x" level="ghost" onClick={close} aria-label={t("关闭")}/></div>{children}</div>
  </dialog>;
}
export function Field({name, children, hint}:{name:string;children:ReactNode;hint?:string}) {
  return <label className="field"><span>{name}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function PageTitle({title, subtitle, children}:{title:string;subtitle?:string;children?:ReactNode}) {
  return <div className="page-title"><div><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div><div className="actions">{children}</div></div>;
}
export function Pill({children, tone = 'neutral'}:{children:ReactNode;tone?:'neutral'|'positive'|'warn'|'negative'}) { return <span className={'pill '+tone}>{children}</span>; }
function Formula(props:{text:string;block?:boolean}) {
  return <Suspense fallback={<span className="formula-pending" aria-busy="true">…</span>}>
    <TypesetFormula {...props}/>
  </Suspense>;
}
function inline(text:string,summary=false):ReactNode[] {
  return inlineParts(text).map((part,index)=>{
    if(part.type==='strong')return <strong key={index}>{inline(part.text,summary)}</strong>;
    if(part.type==='code')return <code key={index}>{part.text}</code>;
    if(part.type==='math')return <Formula key={index} text={part.text}/>;
    if(part.type==='break')return <br key={index}/>;
    const decoded=decodeMathEntities(part.text);
    if(!summary||!decoded.includes('*'))return decoded;
    // Never strip the star from names such as A* or multiplication in formulas.
    return decoded.replace(/\*{2,}/gu,'').split(/(?<![\w*])\*([^*\n]+?)\*(?![\w*])/gu)
      .map((piece,i)=>i%2?<em key={i}>{piece}</em>:piece);
  });
}

export function SummaryInline({value}:{value:string}){
  return <>{inline(summaryMarkup(value),true)}</>;
}

export function Plain({value}:{value:string}) {
  return <div className="prose">{markdownBlocks(value).map((block,index)=>{
    if(block.type==='table')return <div key={index} className="prose-table" tabIndex={0} role="region" aria-label={t("表格")}>
      <table>
        <thead><tr>{block.header.map((cell,column)=><th scope="col" key={column} style={{textAlign:block.align[column]}}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{block.rows.map((row,rowIndex)=><tr key={rowIndex}>{row.map((cell,column)=><td key={column} style={{textAlign:block.align[column]}}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table>
    </div>;
    if(block.type==='code')return <pre key={index}><code>{block.text}</code></pre>;
    if(block.type==='math')return <Formula key={index} text={block.text} block/>;
    const heading=/^ {0,3}#{1,6}\s+(.*)$/u.exec(block.text);
    if(heading)return <h3 key={index}>{inline(heading[1])}</h3>;
    const bullet=/^\s*[-*+]\s+(.*)$/u.exec(block.text);
    if(bullet)return <div className="prose-list" key={index}>•　{inline(bullet[1])}</div>;
    return block.text?<div className="prose-line" key={index}>{inline(block.text)}</div>:null;
  })}</div>;
}
