import { sourceLocation, t } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, date, rules, statuses, type Ballot, type Box, type Detail, type Material, type Run, type Chunk } from './types';
import { avatarIndex, RoleAvatar } from './role-avatar';
import { Button, Empty, Field, Modal, PageTitle, Pill, Plain, type Task } from './common';
import { Icon } from './icons';
import { ClaimReviewPanel } from './chat-review';
import { DecisionActions } from './run-followup';
import { cleanMeetingText, replyCandidates } from '../core/meeting-presentation.mjs';
import { discussionText, formatCitations } from '../core/citations.mjs';
import { MeetingResult } from './meeting-result';

type Live = Record<string,{text:string;roleName:string}>;
export type Reference = (key:string) => void;
const labelFor = (run:Run,value:string) => run.roles.find(role=>role.id===value)?.name || value;

export function Voting({run, task, refresh, showRef}:{run:Run;task:Task;refresh:()=>void;showRef:Reference}) {
  const [vote,setVote]=useState<Box|null>(null);
  const [candidate,setCandidate]=useState('');
  const [reason,setReason]=useState('');
  const [chair,setChair]=useState('');
  const decided=run.decisions.filter(item=>!item.election).at(-1);
  const winner=run.proposals.find(item=>item.id===decided?.winner);
  return <>
    <PageTitle title="选举与表决" subtitle="冻结候选名单，密封提交，按规则计票。"/>
    {run.proposals.length>0&&<section className="card"><h2>候选方案</h2><div className="proposal-grid">{run.proposals.map(proposal=><article key={proposal.id} className="proposal"><Pill tone={winner?.id===proposal.id?'positive':'neutral'}>{proposal.id}{winner?.id===proposal.id?' · 通过':''}</Pill><h3>{proposal.title}</h3><p>{proposal.description}</p><small>约束　{proposal.constraints||'—'}</small><small>风险　{proposal.risks||'—'}</small>{proposal.evidence.map(ref=><Button key={ref} icon="link" onClick={()=>showRef(ref)}>证据 {ref.split(':').at(-1)}</Button>)}</article>)}</div></section>}
    {!run.boxes.length && <Empty icon="vote" title="尚未开启票箱" description="会议到达选举或表决节点后将在这里显示结果。"/>}
    {run.waiting==='chair-choice'&&<section className="card"><h2>指定主持人</h2><p>{run.error}</p><div className="form-row"><select aria-label="选择主持人" value={chair||run.chairId} onChange={event=>setChair(event.target.value)}>{run.roles.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}</select><Button level="primary" onClick={()=>void task(async()=>{await api('run.chair',{id:run.id,roleId:chair||run.chairId});await api('run.resume',{id:run.id});refresh();},'主持人已指定')}>确认并继续</Button></div></section>}
    {run.boxes.map(box=><section className="card" key={box.id}>
      <div className="row"><div><h2>{box.election?'主持人选举':'候选方案表决'} <span className="muted">{t("第")+' '}{box.round}{' '+t("轮")}</span></h2><p>{rules[box.rule]} · {box.voters.length} 位选民 · 至少 {box.quorum} 份有效提交</p></div><Pill tone={box.closed?'positive':'warn'}>{box.closed?'已揭票':'密封收集'}</Pill></div>
      {!box.closed?<div className="row"><span className="muted">已提交 {box.submitted ?? 0} / {box.voters.length} · 截止 {date(new Date(box.deadline).toISOString())}</span>{run.waiting==='human-vote'&&(box.deadline>Date.now()?<Button level="primary" icon="vote" onClick={()=>setVote(box)}>提交我的选票</Button>:<Button level="primary" icon="play" onClick={()=>void task(async()=>{await api('run.resume',{id:run.id});refresh();})}>已截止，继续计票</Button>)}</div>:<>
        <div className="tally">{Object.entries(box.result?.tallies??{}).map(([id,score])=><div className="row" key={id}><span>{box.candidates.find(item=>item.id===id)?.title??id}</span><strong>{box.rule==='score'?score.toFixed(3):score}</strong></div>)}</div>
        {box.result?.reason&&<p className="warning">{box.result.reason}</p>}
        <details><summary>查看选票与理由（{box.ballots?.length ?? 0}）</summary>
          {box.ballots?.map(ballot=><div className="data-row" key={ballot.voterId}><strong>{box.voters.find(item=>item.id===ballot.voterId)?.name}</strong><div><strong>{ballot.abstain?'弃权':ballot.choices?.join(' → ')??'评分票'}</strong><p>{ballot.reason}</p>{ballot.scores&&<pre>{JSON.stringify(ballot.scores,null,2)}</pre>}</div></div>)}
        </details>
      </>}
    </section>)}
    {run.status==='completed' && run.proposals.length>0 && <section className="card"><h2>人工决定</h2>{run.humanDecision&&<p>{run.humanDecision.candidateId} · {run.humanDecision.reason}</p>}<div className="form-row"><select aria-label="人工决定候选" value={candidate} onChange={event=>setCandidate(event.target.value)}><option value="">选择方案</option>{run.proposals.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select><input placeholder="记录我们最终为何这样决定" value={reason} onChange={event=>setReason(event.target.value)}/><Button icon="check" disabled={!candidate||!reason.trim()} onClick={()=>void task(async()=>{await api('run.decision',{id:run.id,candidate,reason});refresh();},'已记录人工决定')}>{t("保存决定")}</Button></div></section>}
    {vote&&<VoteDialog box={vote} close={()=>setVote(null)} save={value=>void task(async()=>{await api('run.ballot',{id:run.id,boxId:vote.id,ballot:value});setVote(null);await api('run.resume',{id:run.id});refresh();},'人工选票已提交')}/>}
  </>;
}

export function VoteDialog({box,save,close}:{box:Box;save:(vote:Ballot)=>void;close:()=>void}) {
  const [choices,setChoices]=useState<string[]>([]);
  const [scores,setScores]=useState<Record<string,Record<string,number>>>(()=>Object.fromEntries(box.candidates.map(item=>[item.id,Object.fromEntries(box.dimensions.map(dimension=>[dimension.id,3]))])));
  const [reason,setReason]=useState('');
  const [abstain,setAbstain]=useState(false);
  return <Modal title="提交密封选票" close={close}>
    <label className="check"><input type="checkbox" checked={abstain} onChange={event=>setAbstain(event.target.checked)}/>本轮弃权</label>
    {!abstain&&box.candidates.map(c=><div className="data-row" key={c.id}><strong>{c.title}{box.rule==='ranked'&&choices.includes(c.id)?' · '+(choices.indexOf(c.id)+1):''}</strong>{box.rule==='score'?<div className="form-row">{box.dimensions.map(d=><Field key={d.id} name={d.name}><input type="number" min="0" max="5" value={scores[c.id][d.id]} onChange={event=>setScores({...scores,[c.id]:{...scores[c.id],[d.id]:Math.max(0,Math.min(5,Number(event.target.value)))}})}/></Field>)}</div>:<input aria-label={c.title} type={['majority','weighted'].includes(box.rule)?'radio':'checkbox'} checked={choices.includes(c.id)} onChange={()=>setChoices(['majority','weighted'].includes(box.rule)?[c.id]:choices.includes(c.id)?choices.filter(item=>item!==c.id):[...choices,c.id])}/>}</div>)}
    <Field name="公开理由"><textarea value={reason} onChange={event=>setReason(event.target.value)}/></Field>
    <div className="actions end"><Button onClick={close}>{t("返回")}</Button><Button level="primary" icon="lock" disabled={!reason.trim()||(!abstain&&box.rule!=='score'&&!choices.length)} onClick={()=>save({abstain,reason,choices,scores})}>密封提交</Button></div>
  </Modal>;
}

export function Discussion({detail, materials, task, live, refresh, showRef, go, research=false}:{research?:boolean;detail:Detail;materials:Material[];task:Task;live:Live;refresh:()=>void;showRef:Reference;go:(page:string)=>void}) {
  const run=detail.run;
  const formatOpinion=(text:string,refs:string[])=>research?discussionText(text):formatCitations(text,refs);
  const seat=(id:string|null|undefined)=>avatarIndex(run.roles,run.chairId,id);
  const [view,setView]=useState('overview');
  const [filter,setFilter]=useState('');
  const [target,setTarget]=useState('');
  const [text,setText]=useState('');
  const [side,setSide]=useState('阶段');
  const [stop,setStop]=useState(false);
  const [budget,setBudget]=useState<Run['budget']|null>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const follow=useRef(true);
  const messages=run.messages.filter(message=>!filter||[message.roleName,message.text,message.phase].some(value=>value.includes(filter)));
  const stages=new Map<string,typeof messages>();
  for(const message of messages){const key=message.phase+(message.round?' · 第 '+message.round+' 轮':'');if(!stages.has(key))stages.set(key,[]);stages.get(key)?.push(message);}
  const liveEntries=(research?[]:Object.entries(live)).filter(([id])=>!run.messages.some(message=>message.id===id));
  const busy=run.status==='running'||run.status==='pausing';
  const canResume=!['running','pausing','cancelled','completed'].includes(run.status)&&run.waiting!=='human-vote';
  useEffect(()=>{if(follow.current&&scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[detail.events.length,live]);
  useEffect(()=>{if(run.status==='completed')setView('overview');},[run.status]);
  const last=detail.events.filter(event=>event.type==='agent.started').at(-1);
  const decision=run.decisions.filter(item=>!item.election).at(-1);
  const branch=()=>void task(async()=>{const next=await api<Run>('run.branch',{id:run.id});go('history');refresh();return next;},'已创建会议分支');
  const start=(allowance?:Run['budget'])=>void task(async()=>{await api('run.resume',{id:run.id,budget:allowance});setBudget(null);refresh();});
  function jumpTo(id:string) {
    follow.current=false;setFilter('');
    requestAnimationFrame(()=>{const item=document.getElementById('opinion-'+id);const stage=item?.closest('details');if(stage)stage.open=true;item?.scrollIntoView({block:'center',behavior:'smooth'});item?.focus({preventScroll:true});});
  }
  return <div className="discussion">
    <PageTitle title={research?(detail.researchQuestion??run.title):run.title} subtitle={(research&&run.status==='completed'?t("本轮已完成"):run.phase)+' · '+run.model}>
      <Pill tone={busy||run.status==='completed'?'positive':run.status==='failed'?'negative':'neutral'}><i className="dot"/>{t(statuses[run.status]??run.status)}</Pill>
      {canResume&&<Button icon="play" level="primary" onClick={()=>start()}>{run.calls?t("继续"):research?t("开始讨论"):'开始会议'}</Button>}
      {run.status==='running'&&<Button icon="pause" onClick={()=>void task(async()=>{await api('run.pause',{id:run.id});refresh();})}>{t("暂停")}</Button>}
      {!['completed','cancelled'].includes(run.status)&&<Button icon="stop" onClick={()=>setStop(true)}>{t("停止")}</Button>}
      {!research&&['completed','cancelled'].includes(run.status)&&<Button icon="branch" onClick={branch}>创建分支</Button>}
      {run.report&&<Button icon="report" level="primary" onClick={()=>go('reports')}>{t("打开报告")}</Button>}
    </PageTitle>
    {run.status==='waiting'&&<div className="notice row"><span>{run.error}</span>{run.waiting==='human-vote'?<Button icon="vote" onClick={()=>go('voting')}>打开票箱</Button>:run.waiting==='chair-choice'?<Button icon="roles" onClick={()=>go('voting')}>选择主持人</Button>:run.waiting==='sync-lease'?<Button icon="sync" onClick={()=>go('sync')}>打开协作</Button>:run.waiting==='budget'?<Button onClick={()=>setBudget(run.budget)}>{t("调整限额")}</Button>:null}</div>}
    {run.status==='failed'&&<div className="notice">{run.error}</div>}
    {view==='overview'?<section className="card meeting-overview">
      <div className="row"><h2>{run.report?(research?t("讨论结论"):'会议结果'):(research?t("讨论进度"):'会议进度')}</h2><Button icon="forum" onClick={()=>setView('timeline')}>{t("查看讨论过程")}</Button></div>
      {run.report?<MeetingResult run={run} showRef={showRef} details={false} research={research}/>:<>
        <p role="status"><strong>{run.phase}</strong>{busy&&last?.roleId?' · '+labelFor(run,last.roleId):''}</p>
        {detail.events.some(event=>event.type==='stage.saved')&&<ul className="meeting-milestones">{detail.events.filter(event=>event.type==='stage.saved').slice(-4).map(event=>
          <li key={event.id}><Icon name="check"/>{detail.events.filter(item=>item.type==='stage.changed'&&item.step===event.step&&item.seq<event.seq).at(-1)?.summary??event.summary}</li>)}</ul>}
      </>}
    </section>:<>
    <div className="metric-strip"><span><Icon name="workflow"/>{run.phase}</span><span><Icon name="terminal"/>{run.calls} / {run.budget.calls}{' '+t("次调用")}</span><span><Icon name="spark"/>{run.tokens.toLocaleString()} token{run.estimatedCalls>0?' '+t("· 含估算"):''}</span><span><Icon name="clock"/>{Math.round(run.elapsedMs/1000)}{' '+t("秒")}</span></div>
    <div className="discussion-grid">
      <aside className="card discussion-roster"><div className="row"><h2>{t("参会角色")}</h2><span className="count">{run.roles.length}</span></div>{run.roles.map(role=><div className="roster-person" key={role.id}><RoleAvatar name={role.name} index={seat(role.id)}/><div><strong>{role.name}</strong><small>{busy&&last?.roleId===role.id?t("本轮已调度"):research?t("文献评阅"):role.voter?t("有投票资格"):'议程与核验'}</small></div></div>)}<hr/><h2>{research?t("讨论文献"):'会议材料'}</h2>{materials.filter(file=>run.fileIds.includes(file.id)).map(file=><div className="material-line" key={file.id}><Icon name="file"/><span>{file.name}</span></div>)}{run.fileIds.length===0&&<p className="muted">{t("未附加材料")}</p>}</aside>
      <section className="card discussion-center"><div className="tabbar"><button onClick={()=>setView('overview')}>{t("返回概览")}</button><button className={view==='timeline'?'current':''} onClick={()=>setView('timeline')}>{t("讨论记录")}</button>{!research&&<button className={view==='graph'?'current':''} onClick={()=>setView('graph')}>{t("关系图")}</button>}<button className={view==='changes'?'current':''} onClick={()=>setView('changes')}>{t("观点变化")}</button><button className={view==='log'?'current':''} onClick={()=>setView('log')}>{t("运行日志")}</button></div>
        {view==='timeline'&&<div className="discussion-search"><Icon name="search"/><input value={filter} placeholder={t("搜索发言和阶段")} onChange={event=>setFilter(event.target.value)}/></div>}
        <div className="discussion-scroll" ref={scroll} onScroll={event=>{const e=event.currentTarget;follow.current=e.scrollHeight-e.clientHeight-e.scrollTop<100;}}>
          {view==='timeline'&&<>
            {!messages.length&&!liveEntries.length&&<Empty icon={busy?'lock':'forum'} title={busy?t("正在收集发言"):'会议尚无发言'} description={busy?'独立意见和选票将在规定阶段统一公开。':t("开始后，公开发言和证据会出现在这里。")}/>}
            {[...stages].map(([label,entries])=><details className="discussion-stage" key={label} open={Boolean(filter)||busy&&entries[0].phase===run.phase}>
              <summary>{t(label)} <span className="muted">· {entries.length}{' '+t("条")}</span></summary>
              {entries.map(message=>{
                const links=message.replyTo?[message.replyTo]:replyCandidates(message.text);
                const replied=run.messages.slice(0,run.messages.indexOf(message)).find(item=>links.includes(item.id));
                const unfinished=message.truncated||/^\s*(?:[•*-]|\d+[.、])\s*$/u.test(message.text.trim().split('\n').at(-1)??'');
                return <article className="message" key={message.id} id={'opinion-'+message.id} tabIndex={-1}>
                  <div className="message-head"><RoleAvatar name={message.roleName} index={seat(message.roleId)}/><div><strong>{message.roleName}</strong></div><time>{date(message.at)}</time></div>
                  {message.interrupted?<Pill tone="warn">中断的部分输出</Pill>:unfinished&&<Pill tone="warn">发言未完</Pill>}
                  {replied&&<div className="actions refs"><Button icon="link" onClick={()=>jumpTo(replied.id)}>回应 {replied.roleName} · {replied.phase}</Button></div>}
                  {!replied&&links.length>0&&<small className="muted">未定位到原发言</small>}
                  <Plain value={formatOpinion(cleanMeetingText(message.text,{report:/结论|报告/u.test(message.phase)}),message.refs)}/>
                  {!research&&!!message.unverified&&<Pill tone="warn">{message.unverified} 个引用无法核验</Pill>}
                  {!research&&message.refs.length>0&&<div className="actions refs">{message.refs.map((ref,index)=><Button key={ref} icon="link" onClick={()=>showRef(ref)}>{t("原文")+' '}{index+1}</Button>)}</div>}
                </article>;
              })}
            </details>)}
            {liveEntries.map(([id,value])=><article className="message live-message" key={id}><div className="message-head"><RoleAvatar name={value.roleName} index={seat(detail.events.find(event=>event.turnId===id)?.roleId)}/><div><strong>{value.roleName}</strong><small>正在发言…</small></div></div><Plain value={value.text}/></article>)}
            {run.notes.map(note=><div className="user-note" key={note.id}><strong>{t("用户补充")}{note.target?' · '+labelFor(run,note.target):''}</strong><p>{note.text}</p></div>)}
          </>}
          {view==='graph'&&<Graph run={run} showRef={showRef}/>}
          {view==='changes'&&run.roles.map(role=>{const entries=run.messages.filter(message=>message.roleId===role.id&&!message.anonymous&&!message.interrupted); return entries.length>1?<details key={role.id} className="change"><summary>{role.name} · {entries.length} 份公开意见</summary>{entries.map(entry=><div key={entry.id} className="data-row"><strong>{entry.phase}</strong><Plain value={formatOpinion(cleanMeetingText(entry.text,{report:/结论|报告/u.test(entry.phase)}),entry.refs)}/></div>)}</details>:null;})}
          {view==='log'&&detail.events.slice().reverse().map(event=><div key={event.id} className="log-row"><time>{date(event.at)}</time><code>{event.type}</code><span>{event.summary}</span></div>)}
        </div>
        <form className="meeting-compose" onSubmit={event=>{event.preventDefault();void task(async()=>{await api('run.note',{id:run.id,text,target});setText('');refresh();},t("补充已保存"));}}><textarea value={text} onChange={event=>setText(event.target.value)} placeholder={t("补充约束、提出问题，或向某个角色发言…")} aria-label="会议发言"/><div className="row"><select value={target} aria-label={t("发言对象")} onChange={event=>setTarget(event.target.value)}><option value="">{t("发送给所有角色")}</option>{run.roles.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}</select><Button type="submit" level="primary" icon="arrow" disabled={!text.trim()||['completed','cancelled'].includes(run.status)}>{t("发送")}</Button></div></form>
      </section>
      <aside className="card discussion-side"><div className="tabbar">{(research?['阶段']:['阶段','证据','决议']).map(tab=><button className={side===tab?'current':''} key={tab} onClick={()=>setSide(tab)}>{tab}</button>)}</div>
        {side==='阶段'&&run.flow.nodes.map((node,index)=><div className={'step '+(run.step===node.id?'active':'')} key={node.id}><span>{run.step===node.id?<Icon name="play"/>:detail.events.some(event=>event.type==='stage.saved'&&event.step===node.id)?<Icon name="check"/>:index+1}</span><strong>{node.label||detail.events.find(event=>event.step===node.id&&event.type==='stage.changed')?.summary||({brief:'任务简报',analysis:'独立意见',discussion:'交叉质询',evidence:'证据复核',proposals:'方案冻结',election:'主持人选举',voting:'方案表决',report:'生成报告'} as Record<string,string>)[node.type]||node.type}</strong></div>)}
        {side==='证据'&&[...new Set(run.messages.flatMap(message=>message.refs))].map((ref,index)=><Button key={ref} icon="link" onClick={()=>showRef(ref)}>查看引用 {index+1}</Button>)}
        {side==='决议'&&<div className="side-body"><h3>{decision?.winner?'通过 '+decision.winner:decision?'未形成决议':'尚未表决'}</h3><p>{decision?.reason||''}</p><Button icon="vote" onClick={()=>go('voting')}>查看票箱</Button><Button icon="report" onClick={()=>go('reports')}>{t("打开报告")}</Button></div>}
      </aside>
    </div>
    </>}
    {stop&&<Modal title={research?t("停止文献讨论"):'停止本场会议'} close={()=>setStop(false)}><p>{research?t("已完成的发言会保存在讨论记录中。"):'已完成的发言和选票会保留。你可以从检查点创建分支。'}</p><div className="actions end"><Button onClick={()=>setStop(false)}>{t("继续会议")}</Button><Button level="danger" onClick={()=>void task(async()=>{await api('run.cancel',{id:run.id});setStop(false);refresh();},'已停止会议')}>{t("停止")}</Button></div></Modal>}
    {budget&&<Modal title="调整会议限额" close={()=>setBudget(null)}>{(['calls','tokens','minutes'] as const).map((key,index)=><Field key={key} name={['请求次数','Token 上限','时间（分钟）'][index]}><input type="number" value={budget[key]} onChange={event=>setBudget({...budget,[key]:Number(event.target.value)})}/></Field>)}<Button level="primary" icon="play" onClick={()=>start(budget)}>更新并继续</Button></Modal>}
  </div>;
}

function Graph({run,showRef}:{run:Run;showRef:Reference}) {
  const entries=useMemo(()=>run.roles.map(role=>({role,refs:[...new Set(run.messages.filter(message=>message.roleId===role.id&&!message.anonymous).flatMap(message=>message.refs))]})),[run]);
  const refs=[...new Set(entries.flatMap(item=>item.refs))].slice(0,14);
  if(!refs.length)return <Empty title="尚无可连线的材料引用" icon="workflow" description="角色引用文件后，会显示发言与来源之间的关系。"/>;
  const height=Math.max(entries.length,refs.length)*45+32;
  return <svg className="reference-graph" viewBox={'0 0 580 '+height} role="img" aria-label="角色与材料引用关系">
    {entries.flatMap(({role,refs:ids},i)=>ids.filter(ref=>refs.includes(ref)).map(ref=><path key={role.id+ref} d={'M136 '+(32+i*45)+' C260 '+(32+i*45)+', 325 '+(32+refs.indexOf(ref)*45)+', 444 '+(32+refs.indexOf(ref)*45)} stroke="currentColor" strokeOpacity=".28" fill="none"/>))}
    {entries.map(({role},i)=><g key={role.id}><rect x="8" y={17+i*45} width="128" height="30" rx="7" className="graph-node"/><text x="19" y={36+i*45}>{role.name}</text></g>)}
    {refs.map((ref,i)=><g key={ref} onClick={()=>showRef(ref)} onKeyDown={event=>{if(event.key==='Enter')showRef(ref);}} role="button" tabIndex={0}><rect x="444" y={17+i*45} width="128" height="30" rx="7" className="graph-node"/><text x="455" y={36+i*45}>来源 {i+1}</text></g>)}
  </svg>;
}

export function Reports({detail,task,showRef,refresh,research=false}:{research?:boolean;detail:Detail;task:Task;showRef:Reference;refresh:()=>void}) {
  const run=detail.run;
  return <><PageTitle title={research?t("讨论报告"):'决策报告'} subtitle={research?(detail.researchQuestion??run.title):run.title}><select aria-label={t("导出文件格式")} defaultValue="md" onChange={event=>event.currentTarget.dataset.format=event.target.value} id="report-format">{(research?['md','pdf','docx','html']:['md','pdf','docx','html','json','csv']).map(format=><option key={format} value={format}>{format.toUpperCase()}</option>)}</select><Button icon="download" level="primary" onClick={()=>void task(()=>api('run.export',{id:run.id,format:(document.getElementById('report-format') as HTMLSelectElement).value}))}>{t("导出报告")}</Button></PageTitle>
    {!run.report&&<Empty icon="report" title={t("正式报告尚未生成")} description={research?t("本轮完成后可导出讨论。"):'现在可以导出已有材料与确定性表决记录。'}/>}
    {run.report&&<div className="card report-body"><MeetingResult run={run} showRef={showRef} research={research}/>
      {!research&&<><ClaimReviewPanel run={run} showRef={showRef} edit={{task,refresh}}/>{run.status==='completed'&&<DecisionActions run={run} task={task} refresh={refresh}/>}</>}</div>}
    {detail.artifacts.map(artifact=><details className="card" key={artifact.id}><summary>{artifact.name}</summary><Plain value={research?discussionText(artifact.content):artifact.content}/></details>)}
  </>;
}

const terminal=/[。！？!?；;.]$/;
export function SourceDialog({source, close, preview, openWeb}:{source:{chunk:Chunk;file:Material;prev?:Chunk;next?:Chunk};close:()=>void;preview:()=>void;openWeb:()=>void}) {
  const flow=(text:string)=>text.split(/\n\s*\n/).map(block=>block.replace(/\s*\n\s*/g,' ').trim()).filter(Boolean);
  const prev=source.prev&&!terminal.test(source.prev.text.trim().slice(-1))?source.prev:undefined;
  const next=source.next&&!terminal.test(source.chunk.text.trim().slice(-1))?source.next:undefined;
  return <Modal title={t("查看原文引用")} close={close}><Pill>{source.file.name} · {sourceLocation(source.chunk.location)}</Pill>
    {prev&&<div className="quote source-context"><small>{t("前文 ·")+' '}{sourceLocation(prev.location)}</small>{flow(prev.text).map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>}
    <div className="quote source-quote">{flow(source.chunk.text).map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>
    {next&&<div className="quote source-context"><small>{t("后文 ·")+' '}{sourceLocation(next.location)}</small>{flow(next.text).map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>}
    {source.chunk.confidence!==undefined&&<p>{t("OCR 置信度")+' '}{Math.round(source.chunk.confidence*100)}%</p>}<div className="actions end">{(source.chunk.mediaIndex||['.pdf','.jpg','.jpeg','.png','.webp','.tif','.tiff','.bmp'].includes(source.file.extension))&&<Button icon="eye" onClick={preview}>{t("预览原图或页面")}</Button>}{source.file.sourceUrl&&<Button icon="link" onClick={openWeb}>{t("打开网页来源")}</Button>}<Button onClick={close}>{t("关闭")}</Button></div></Modal>;
}
