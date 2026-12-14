import { discussionText } from './citations.mjs';

export function isResearchRun(run) {
  const seed=run?.reviewSeed;
  return Boolean(run&&!run.chat&&(seed?.research===true||seed?.pins?.length&&!seed.runId&&run.flow?.start==='analysis'));
}

export function discussionHistory(store,run) {
  if(!isResearchRun(run))return [];
  const history=[];
  const seen=new Set([run.id]);
  let parentId=run.reviewSeed.researchParentId;
  while(parentId&&!seen.has(parentId)){
    seen.add(parentId);
    const parent=store.get('run',parentId);
    if(!isResearchRun(parent)||parent.projectId!==run.projectId)break;
    history.push(discussionRound(parent));
    parentId=parent.reviewSeed.researchParentId;
  }
  return history.reverse();
}

export const researchQuestion = run => run.reviewSeed?.researchQuestion??run.task.split('\n逐条引用所选证据')[0];

export const discussionRound = run => ({
  id:run.id,question:researchQuestion(run),answer:discussionText(run.report??''),
  status:run.status,fileIds:run.fileIds,refs:run.reportRefs??[],
});

export const researchThreadId = run => run.reviewSeed?.researchThreadId??run.id;

export function discussionThreads(runs) {
  const grouped=new Map();
  for(const run of runs.filter(isResearchRun).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))){
    const key=researchThreadId(run);
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key).push(run);
  }
  return [...grouped].map(([id,rounds])=>{
    const first=rounds.find(run=>run.id===id)??rounds[0];
    const latest=rounds.at(-1);
    return {id,runId:latest.id,title:researchQuestion(first),status:latest.status,
      updatedAt:latest.discussionUpdatedAt??latest.createdAt,trashedAt:latest.researchTrashedAt,
      rounds:rounds.length,fileIds:[...new Set(rounds.flatMap(run=>run.fileIds))],
      preview:discussionText(latest.report??'').split(/\r?\n/u).map(line=>line.trim())
        .find(line=>line&&!/^(?:#{1,6}\s|\|)/u.test(line))?.slice(0,160)??''};
  }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
