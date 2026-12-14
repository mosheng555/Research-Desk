const idPattern='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const replyPattern=new RegExp(`\\[回应[:：]\\s*(${idPattern})\\]|^[ \\t]*(?:\\*\\*)?(?:回应|回复)[:：][ \\t]*(?:\\*\\*)?(${idPattern})(?:\\*\\*)?[ \\t]*$`,'gmi');
const headings=/^(?:\s*#{1,6}\s*|\s*\d+[.、．]\s*)(.*?)\s*[:：]?\s*$/u;
const reportHeadings=/^(?:会议目标|目标与|资料覆盖|事实、|方案比较|证据与|推荐|少数意见|风险与|下一步|附录|结论$|关键依据$)/u;

export function replyCandidates(text) {
  return [...text.matchAll(replyPattern)].map(match=>(match[1]??match[2]).toLowerCase());
}

export function cleanMeetingText(text,{report=false}={}) {
  const result=[];
  let skip=null;
  let fenced=false;
  for(const line of String(text??'').replace(replyPattern,'').split(/\r?\n/u)) {
    if(/^\s*```/u.test(line)){fenced=!fenced;if(!skip)result.push(line);continue;}
    if(fenced){if(!skip)result.push(line);continue;}
    const title=line.match(headings)?.[1]?.replace(/\*\*/g,'').trim();
    if(title&&report) {
      if(/^(?:程序计票结果|正式计票结果|表决结果|引用说明|参考文献)$/u.test(title))skip=true;
      else if(/^\s*#/u.test(line)||reportHeadings.test(title))skip=false;
    }
    if(report&&/^\s*(?:\*\*)?(?:程序计票结果|正式计票结果|引用说明)\s*[:：](?:\*\*)?\s*$/u.test(line)){skip=true;continue;}
    if(skip||/^\s*(?:[-*•]|\d+[.、．])\s*$/u.test(line))continue;
    if(/^\s*(?:[-*•]\s*)?(?:\*\*)?(?:本次讨论|本次会议|本轮|本场(?:会议)?)(?:没有|未提供|未附|没有提供)(?:任何)?(?:可引用的|可授权的)?(?:外部|授权)?(?:资料片段|资料|文献|证据)(?:[（(][^）)]*[）)])?[。.!！]?\s*(?:\[[^\]\r\n]+\])?\s*$/u.test(line))continue;
    result.push(line.split(/(`[^`]*`)/u).map((part,index)=>index%2?part:part
      .replace(/\[(?:框架定义|会议简报|任务简报)[^\]\r\n]*\]/gu,'')
      .replace(new RegExp(`\\[${idPattern}\\]`,'gi'),'')
      .replace(/(?<=[。！？；、，\s])\[\d{1,3}\](?!\s*\()/gu,'')).join(''));
  }
  return result.join('\n').replace(/\n{3,}/gu,'\n\n').trim();
}

export function meetingOverview(text) {
  const clean=cleanMeetingText(text,{report:true});
  const sections=new Map();
  let current='';
  for(const line of clean.split('\n')) {
    const title=line.match(headings)?.[1]?.replace(/\*\*/g,'').trim();
    // Numbered steps in a section are body text unless they name a report section.
    if(title&&(/^\s*#/u.test(line)||reportHeadings.test(title))){current=title;sections.set(current,[]);}
    else {if(!sections.has(current))sections.set(current,[]);sections.get(current).push(line);}
  }
  const pick=pattern=>[...sections].find(([title])=>pattern.test(title))?.[1].join('\n').trim()??'';
  const compact=(body,max)=>{
    const lines=body.split('\n').map(line=>line.trim()).filter(line=>line&&!/^\||^(?:主持人建议|推荐逻辑|下一步行动)\s*[:：]?$/u.test(line));
    const value=lines.slice(0,3).join('\n');
    if(value.length<=max)return value;
    const boundary=Math.max(value.lastIndexOf('。',max),value.lastIndexOf('\n',max));
    return boundary>max/3?value.slice(0,boundary+1).trim():value.slice(0,max).trim()+'…';
  };
  return {conclusion:compact(pick(/^(?:结论|推荐结论|推荐适用条件与结论|会议结论)$/u)||pick(/^$/u)||clean,340),
    reasons:compact(pick(/^(?:关键依据|依据|证据与逻辑核验)$/u),360),
    next:compact(pick(/^下一步/u),340),detail:clean};
}

export const voteRuleNames={majority:'绝对多数',approval:'赞成票',score:'维度评分',ranked:'排序投票',weighted:'加权多数'};

export function programDecision(run) {
  const box=run.boxes.filter(item=>item.closed&&!item.election).at(-1);
  const decision=run.decisions.filter(item=>!item.election).at(-1);
  if(!box&&!decision)return null;
  const result=box?.result??decision;
  const candidates=box?.candidates??run.proposals;
  const winner=candidates.find(item=>item.id===result?.winner)?.title??result?.winner;
  const rule=box?.rule??run.rule;
  const counts=result?.tallies;
  const voters=box?.voters??[];
  const threshold=rule==='majority'&&voters.length?Math.floor(voters.length/2)+1:null;
  return {label:winner?'通过方案：'+winner:'未形成决议',rule:voteRuleNames[rule]??rule,round:box?.round,
    eligible:result?.eligible??box?.voters.length,submitted:result?.submitted??box?.ballots?.length??box?.submitted,
    abstained:result?.abstained??box?.ballots?.filter(ballot=>ballot.abstain).length,quorum:result?.quorum??box?.quorum,threshold,
    reason:result?.reason??'',tallies:counts?candidates.map(item=>({title:item.title,value:counts[item.id]??0})):[],
    unit:rule==='score'?'分':rule==='weighted'?'权重':'票'};
}
