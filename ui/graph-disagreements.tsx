import { t } from './i18n';
import { useState } from 'react';
import { Button, Field, Pill, type Task } from './common';
import { api, type Material, type PaperComparison, type ResearchIdea } from './types';

const labels={opposite:'结论相反',conditions:'实验条件不同，暂不可直接比较',agreement:'结论一致',insufficient:'依据不足'};
type Result={comparison:PaperComparison;pairs:{left:number;right:number;kind:keyof typeof labels;reason:string;question:string}[]};
const dimensions=[['question','测了什么'],['method','方法'],['dataset','数据与实验条件'],['baseline','对照与基线'],['metrics','指标与结果']] as const;

export function GraphDisagreements({projectId,files,initialQuestion,task,ready,settings,showRef,openIdea}:{
  projectId:string;files:Material[];initialQuestion:string;task:Task;ready:boolean;settings:()=>void;showRef:(id:string)=>void;openIdea:(id:string)=>void;
}){
  const [question,setQuestion]=useState(initialQuestion.slice(0,240));
  const [selected,setSelected]=useState(()=>files.slice(0,4).map(file=>file.id));
  const [busy,setBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [result,setResult]=useState<Result|null>(null);
  function run(){
    if(!ready){settings();return;}
    setBusy(true);
    void task(async()=>setResult(await api<Result>('research.disagreements',{projectId,fileIds:selected,focus:question})))
      .finally(()=>setBusy(false));
  }
  function save(pair:Result['pairs'][number],comparison:PaperComparison){
    const [left,right]=[comparison.papers[pair.left],comparison.papers[pair.right]];
    setSaving(true);
    void task(async()=>{
      const idea=await api<ResearchIdea>('research.idea.save',{projectId,title:pair.question.slice(0,120),question:pair.question,
        basis:left.name+' / '+right.name+'\n'+pair.reason,hypothesis:pair.question,experiment:'',criterion:'',
        status:'待探索',source:{type:'comparison',id:comparison.id}});
      openIdea(idea.id);
    },t("待验证问题已保存")).finally(()=>setSaving(false));
  }
  return <section className="card graph-disagreements">
    <h2>{t("哪些结论有分歧")}</h2>
    <form onSubmit={event=>{event.preventDefault();run();}}>
      <Field name={t("要核对的问题")}><input value={question} maxLength={240} disabled={busy}
        onChange={event=>setQuestion(event.target.value)} placeholder={t("例如：自动建图能否替代人工标注？")}/></Field>
      <details><summary>参与核对的论文（已选 {selected.length} 篇）</summary>
        {files.map(file=><label className="research-check" key={file.id}><input type="checkbox" checked={selected.includes(file.id)}
          disabled={busy||!selected.includes(file.id)&&selected.length>=4} onChange={event=>
            setSelected(ids=>event.target.checked?[...ids,file.id]:ids.filter(id=>id!==file.id))}/>{file.name}</label>)}
      </details>
      <Button type="submit" level="primary" icon="spark" disabled={busy||!question.trim()||selected.length<2}>{busy?t("正在核对原文…"):t("核对论文结论")}</Button>
    </form>
    {result&&<div className="disagreement-results">
      <h3>{result.comparison.focus}</h3>
      <div className="disagreement-papers">{result.comparison.papers.map(paper=><article className="research-list-row" key={paper.fileId}>
        <h4>{paper.name}</h4>
        {dimensions.map(([key,label])=><div className="research-list-row" key={key}><strong>{t(label)}</strong>
          <p>{paper.cells[key].text||t("当前依据不足")}</p>
          {!!paper.cells[key].refs.length&&<details><summary>{t("查看原文依据")}</summary>
            <div className="actions">{paper.cells[key].refs.map(ref=><Button key={ref} onClick={()=>showRef(ref)}>
              {result.comparison.sources.find(source=>source.chunkId===ref)?.location||t("查看原文")}</Button>)}</div>
          </details>}
        </div>)}
      </article>)}</div>
      {result.pairs.map(pair=><article className="research-list-row" key={pair.left+':'+pair.right}>
        <h4>{result.comparison.papers[pair.left].name} · {result.comparison.papers[pair.right].name}</h4>
        <Pill tone={pair.kind==='opposite'||pair.kind==='conditions'?'warn':'neutral'}>{t(labels[pair.kind])}</Pill>
        <p>{pair.reason}</p>
        {pair.question&&<><p><strong>{t("待验证问题")}</strong>　{pair.question}</p>
          <Button disabled={saving} icon="plus" onClick={()=>save(pair,result.comparison)}>{t("保存为研究想法")}</Button></>}
      </article>)}
    </div>}
  </section>;
}
