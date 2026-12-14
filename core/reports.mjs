import { discussionText } from './citations.mjs';
import { researchQuestion } from './research-discussion.mjs';
import { inlineParts, markdownBlocks } from './markdown.mjs';
import { claimStatuses } from './claim-review.mjs';
import { reviewLabels } from './followup.mjs';
import { meetingOverview, programDecision } from './meeting-presentation.mjs';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, letter => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[letter]);

export function reportMarkdown(run, files = [], chunks = []) {
  const vote=programDecision(run);
  const overview=run.report&&(!run.chat||!run.direct)?meetingOverview(run.report):null;
  const report=overview?.detail??run.report;
  const human = run.proposals.find(proposal => proposal.id === run.humanDecision?.candidateId);
  const refs = new Set([...(run.reportRefs ?? []), ...run.proposals.flatMap(proposal => proposal.evidence ?? []), ...(run.claimReview??[]).flatMap(claim=>claim.sources.map(source=>source.chunkId)),...(run.comparison?.refs??[])]);
  const followup=run.followup;
  for(const entry of followup?.reviews??[])if(entry.ref)refs.add(entry.ref);
  const sources = chunks.filter(chunk => refs.has(chunk.id)).map(chunk => '- [' + chunk.id + '] ' + (files.find(file => file.id === chunk.fileId)?.name ?? '材料') + ' · ' + chunk.location + '\n  ' + chunk.text.slice(0,420));
  const sections = [
    '# ' + run.title,
    ...(overview?.conclusion&&overview.conclusion!==report?['## 主持人建议\n\n'+overview.conclusion,
      ...(overview.reasons?['## 关键依据\n\n'+overview.reasons]:[]),...(overview.next?['## 下一步\n\n'+overview.next]:[])]:[]),
    ...(overview&&run.reportHasEvidence===false?['资料状态 · 外部依据待补充']:[]),
    ...(vote?['## 程序计票结果\n\n'+[vote.label,vote.rule,vote.round&&`第 ${vote.round} 轮`,vote.eligible!=null&&`有资格 ${vote.eligible} 人`,
      vote.submitted!=null&&`已提交 ${vote.submitted} 份`,vote.abstained!=null&&`弃权 ${vote.abstained} 份`,vote.quorum!=null&&`出席门槛 ${vote.quorum} 份`,
      vote.threshold!=null&&`通过需 ${vote.threshold} 票`,vote.reason].filter(Boolean).join(' · ')+
      (vote.tallies.length?'\n\n'+vote.tallies.map(item=>`- ${item.title} · ${item.value} ${vote.unit}`).join('\n'):'')]:[]),
    '## 会议任务\n\n' + run.task,
    ...(human ? ['## 人工决定\n\n' + human.title + '\n\n' + run.humanDecision.reason] : []),
    ...(report ? ['## 分析报告\n\n' + report] : []),
    ...(run.claimReview?.length ? ['## 关键主张核验（模型初核）\n\n'+run.claimReview.map(claim=>
      `- ${claimStatuses[claim.status]} · ${claim.claim}\n  ${claim.reason}`+claim.sources.map(source=>`\n  [${source.chunkId}] ${source.quote}`).join('')).join('\n\n')] : []),
    ...(run.claimReviewError ? ['## 关键主张核验\n\n本轮未能完成模型初核。'] : []),
    ...(run.claimOrigin ? [`## 复核来源\n\n议题 ${run.claimOrigin.runId} · 第 ${run.claimOrigin.index+1} 条主张`] : []),
    ...(followup?.reviews.length ? ['## 人工核验记录\n\n'+followup.reviews.map(entry=>
      `- ${reviewLabels[entry.status]??entry.status} · ${entry.claim} · ${entry.at}`+(entry.note?`\n  ${entry.note}`:'')+(entry.ref?`\n  依据 [${entry.ref}]`:'')).join('\n\n')] : []),
    ...(followup?.decisions.length ? ['## 确认的决定\n\n'+followup.decisions.map(entry=>`- ${entry.at} · ${entry.text}`).join('\n')] : []),
    ...(followup?.actions.length ? ['## 行动清单\n\n'+followup.actions.map(entry=>
      `- ${entry.done?'已完成':'待完成'} · ${entry.title}`+[entry.owner&&`负责人 ${entry.owner}`,entry.due&&`截止 ${entry.due}`,entry.criteria&&`验收条件 ${entry.criteria}`].filter(Boolean).map(value=>' · '+value).join('')).join('\n')] : []),
    ...(run.comparison ? ['## 决策版本对照（模型整理）\n\n'+[run.branchChange,'原版 · '+run.comparison.before,'新版 · '+run.comparison.after,run.comparison.explanation,
      run.comparison.refs.map(id=>'['+id+']').join(' ')].filter(Boolean).join('\n\n')] : []),
    '## 冻结候选方案\n\n' + run.proposals.map(item => '### ' + item.id + ' · ' + item.title + '\n\n' + item.description + '\n\n约束：' + item.constraints + '\n\n风险：' + item.risks).join('\n\n'),
    '## 选票与异议\n\n' + run.boxes.filter(box => box.closed).map(box => '### ' + (box.election ? '选举' : '方案表决') + ' · ' + box.rule + ' · 第 ' + box.round + ' 轮\n\n' + box.ballots.map(ballot => '- ' + (box.voters.find(voter => voter.id === ballot.voterId)?.name ?? ballot.voterId) + ' · ' + (ballot.abstain ? '弃权' : ballot.choices?.join(' / ') ?? JSON.stringify(ballot.scores)) + ' · ' + ballot.reason).join('\n')).join('\n\n'),
    '## 材料与引用\n\n' + files.filter(file => run.fileIds.includes(file.id)).map(file => '- ' + file.name + ' · ' + file.count + ' 个片段' + (file.warnings.length ? ' · ' + file.warnings.join('；') : '')).join('\n') + '\n\n' + sources.join('\n'),
    '## 模型与用量\n\n' + run.model + ' · ' + run.calls + ' 次调用 · ' + run.tokens + ' token（' + run.estimatedCalls + ' 次使用估算）',
  ];
  return sections.join('\n\n') + '\n';
}

export function researchMarkdown(run,files,history) {
  const rounds=[...history,{question:researchQuestion(run),answer:discussionText(run.report??''),status:run.status}];
  return ['# 文献讨论', ...rounds.flatMap((round,index)=>[
    '## 第 '+(index+1)+' 轮',round.question,round.answer||(round.status==='cancelled'?'本轮已停止。':'本轮尚未生成答复。'),
  ]), '## 本轮文献',...files.filter(file=>run.fileIds.includes(file.id)).map(file=>'- '+file.name)].join('\n\n')+'\n';
}

export function reportHtml(markdown) {
  const inline = text => inlineParts(text).map(part => {
    const content=escapeHtml(part.text);
    if(part.type==='break')return '<br>';
    if(part.type==='strong')return '<strong>'+inline(part.text)+'</strong>';
    return part.type==='text'?content:part.type==='math'?'$'+content+'$':'<'+part.type+'>'+content+'</'+part.type+'>';
  }).join('');
  const blocks = markdownBlocks(markdown).map(block => {
    if(block.type==='table'){
      const row=(cells,tag)=>'<tr>'+cells.map((cell,column)=>'<'+tag+' style="text-align:'+block.align[column]+'">'+inline(cell)+'</'+tag+'>').join('')+'</tr>';
      return '<table><thead>'+row(block.header,'th')+'</thead><tbody>'+block.rows.map(cells=>row(cells,'td')).join('')+'</tbody></table>';
    }
    if(block.type==='code')return '<pre><code>'+escapeHtml(block.text)+'</code></pre>';
    if(block.type==='math')return '<pre>$$'+escapeHtml(block.text)+'$$</pre>';
    const heading = /^(#{1,6})\s+(.*)$/.exec(block.text);
    if (heading) return '<h' + heading[1].length + '>' + inline(heading[2]) + '</h' + heading[1].length + '>';
    return block.text ? '<p>' + inline(block.text) + '</p>' : '';
  });
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>@page{margin:18mm}body{font:14px/1.65 "Microsoft YaHei",sans-serif;color:#152b27;margin:30px auto;max-width:800px;padding:0 20px}h1,h2,h3{break-after:avoid;color:#064435}h2{border-bottom:1px solid #ddd;padding-bottom:4px}p,pre{margin:0 0 8px;white-space:pre-wrap;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;margin:8px 0 14px}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #aabdb5;padding:5px 8px;vertical-align:top;overflow-wrap:anywhere}th{background:#eaf3ed}*{box-sizing:border-box}</style></head><body>' + blocks.join('') + '</body></html>';
}

export function reportDocxBlocks(markdown) {
  const cellParts=text=>inlineParts(text).flatMap(part=>part.type==='strong'
    ? cellParts(part.text).map(child=>child.type==='text'||child.type==='strong'?{...child,type:'strong'}:{...child,bold:true})
    : [part]);
  return markdownBlocks(markdown).map(block=>block.type==='table'
    ? {...block, header:block.header.map(cellParts), rows:block.rows.map(row=>row.map(cellParts))}
    : block);
}

export function reportCsv(run) {
  const cell = value => {
    const text = String(value ?? '');
    return '"' + (/^[=+\-@\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
  };
  const rows = [['票箱','规则','轮次','选民','弃权','选项或评分','理由']];
  for (const box of run.boxes.filter(item => item.closed)) for (const ballot of box.ballots) rows.push([box.election ? '选举' : '表决',box.rule,box.round,box.voters.find(v => v.id === ballot.voterId)?.name,ballot.abstain,ballot.choices?.join('/') ?? JSON.stringify(ballot.scores ?? {}),ballot.reason]);
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
