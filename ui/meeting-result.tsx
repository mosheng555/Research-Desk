import { t } from './i18n';
import { discussionText, formatCitations } from '../core/citations.mjs';
import { meetingOverview, programDecision } from '../core/meeting-presentation.mjs';
import { Button, Plain } from './common';
import type { Detail } from './types';

export function DecisionLedger({run}:{run:Detail['run']}) {
  const vote=programDecision(run);
  if(!vote)return null;
  return <section className="result-ledger" aria-label="程序表决">
    <div className="row"><h3>程序表决</h3><strong>{vote.label}</strong></div>
    <p className="muted">{[vote.rule,vote.round&&`第 ${vote.round} 轮`,vote.eligible!==undefined&&`有资格 ${vote.eligible} 人`,
      vote.submitted!==undefined&&`已提交 ${vote.submitted} 份`,vote.abstained!==undefined&&`弃权 ${vote.abstained} 份`,
      vote.quorum!==undefined&&`出席门槛 ${vote.quorum} 份`,vote.threshold!==null&&`通过需 ${vote.threshold} 票`].filter(Boolean).join(' · ')}</p>
    {vote.tallies.length>0&&<ul>{vote.tallies.map(item=><li key={item.title}><span>{item.title}</span><strong>{item.value} {vote.unit}</strong></li>)}</ul>}
    {vote.reason&&<p>{vote.reason}</p>}
  </section>;
}

export function MeetingResult({run,showRef,details=true,research=false}:{research?:boolean;run:Detail['run'];showRef:(id:string)=>void;details?:boolean}) {
  if(!run.report)return null;
  if(research)return <article className="research-answer"><Plain value={discussionText(run.report)}/></article>;
  const {conclusion,reasons,next,detail}=meetingOverview(run.report);
  const evidence=run.reportHasEvidence??(Boolean(run.reportRefs?.length)||run.fileIds.length>0||Boolean(run.webSources?.length));
  const format=(value:string)=>formatCitations(value,run.reportRefs);
  return <div className="result-layout">
    <section className="result-recommendation"><div className="row"><h3>主持人建议</h3>{!evidence&&<span className="result-evidence-gap">外部依据待补充</span>}</div>
      <Plain value={format(conclusion||'请展开报告查看完整分析。')}/></section>
    {(reasons||next)&&<div className="result-steps">
      {reasons&&<section><h3>{t("关键依据")}</h3><Plain value={format(reasons)}/></section>}
      {next&&<section><h3>{t("下一步")}</h3><Plain value={format(next)}/></section>}
    </div>}
    <DecisionLedger run={run}/>
    {run.reportRefs?.length?<div className="actions refs">{run.reportRefs.map((ref,index)=><Button key={ref} icon="link" onClick={()=>showRef(ref)}>{t("原文")+' '}{index+1}</Button>)}</div>:null}
    {details&&detail&&detail!==conclusion&&<details className="result-report-details"><summary>{t("查看完整分析")}</summary><Plain value={format(detail)}/></details>}
  </div>;
}
