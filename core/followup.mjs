export const reviewLabels={confirmed:'已确认',corrected:'需更正',pending:'待补证'};

const field=(value,limit)=>typeof value==='string'?value.trim().slice(0,limit):'';

export function updateFollowup(run, previous, input, {id,at,hasSource}) {
  if(run.status!=='completed'||!run.report)throw new Error('请在结论生成后记录人工跟进');
  const next=structuredClone(previous??{id:run.id,runId:run.id,projectId:run.projectId,reviews:[],actions:[],decisions:[]});
  if(input.kind==='claim'){
    const claim=run.claimReview?.[input.index];
    if(!Number.isSafeInteger(input.index)||!claim||!Object.hasOwn(reviewLabels,input.status))throw new Error('请选择要核验的主张和状态');
    const note=field(input.note,2000);
    if(input.status==='corrected'&&!note)throw new Error('请填写更正内容或理由');
    const ref=field(input.ref,100);
    const offered=[...(run.reportRefs??[]),...claim.sources.map(source=>source.chunkId)];
    if(ref&&(!offered.includes(ref)||!hasSource(ref)))throw new Error('所选依据已不可用');
    next.reviews.push({id,at,index:input.index,claim:claim.claim,status:input.status,note,ref});
  }else if(input.kind==='decision'){
    const text=field(input.text,3000);
    if(!text)throw new Error('请输入确认的决定');
    next.decisions.push({id,at,text});
  }else if(input.kind==='action'){
    const existing=next.actions.find(item=>item.id===input.actionId);
    if(input.actionId&&!existing)throw new Error('找不到该行动项');
    const title=field(input.title,300);
    const owner=field(input.owner,100);
    const due=field(input.due,10);
    const criteria=field(input.criteria,1500);
    const date=new Date(due+'T00:00:00Z');
    if(!title||due&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||Number.isNaN(+date)||date.toISOString().slice(0,10)!==due))throw new Error('请输入行动内容和有效日期');
    const values={title,owner,due,criteria,updatedAt:at};
    if(existing)Object.assign(existing,values);
    else next.actions.push({id,done:false,...values});
  }else if(input.kind==='toggle'||input.kind==='remove'){
    const item=next.actions.find(action=>action.id===input.actionId);
    if(!item)throw new Error('找不到该行动项');
    if(input.kind==='remove')next.actions=next.actions.filter(action=>action!==item);
    else {item.done=input.done===true;item.updatedAt=at;}
  }else throw new Error('无法识别的跟进操作');
  return next;
}
