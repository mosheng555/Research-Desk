import { id, now } from './store.mjs';

const relations=['支持','反例','限定条件','待验证'];
const bounded=(value,max)=>typeof value==='string'&&value.length<=max;
const stopWords=new Set('that this these those with from their study method paper research results model dataset experiments the and for using across between test metrics analysis performance baseline proposed approach'.split(' '));

const graphConcepts=[
  ['知识图与知识结构',/knowledge[\s-]+(?:structure[\s-]+)?graphs?|知识图谱|知识结构图/iu],
  ['图检索增强生成',/\bGraphRAG\b|graph[\s-]+retrieval[\s-]+augmented[\s-]+generation|图检索增强生成/iu],
  ['学习路径推荐',/learning[\s-]+path[\s-]+recommendation|学习路径推荐/iu],
  ['强化学习',/reinforcement[\s-]+learning|knowledge[\s-]+grounded[\s-]+RL\b|强化学习/iu],
  ['奖励模型',/reward[\s-]+model(?:s|ing|ling)?\b|奖励模型/iu],
  ['组合推理',/compositional[\s-]+reasoning|组合推理/iu],
  ['图与语言模型对齐',/graph[\s-]+language[\s-]+(?:model[\s-]+)?alignment|图语言对齐/iu],
  ['检索增强生成',/\bretrieval[\s-]+augmented[\s-]+generation|检索增强生成/iu],
];
const graphTitle=label=>label.normalize('NFKC').trim().replace(/\s+/gu,' ');
const topicAliases=new Map([
  ['knowledge graph','知识图与知识结构'],['knowledge graphs','知识图与知识结构'],['知识图谱','知识图与知识结构'],
  ['knowledge structure graphs','知识图与知识结构'],['知识结构图','知识图与知识结构'],
  ['graphrag','图检索增强生成'],['learning path recommendation','学习路径推荐'],
  ['compositional reasoning','组合推理'],['reward models','奖励模型'],['reward model','奖励模型'],
  ['reinforcement learning','强化学习'],
]);

export function topicSearchTerms(label){
  return [label,...[...topicAliases].filter(([,name])=>name===label).map(([alias])=>alias)].join(' ');
}

export function paperGraphData(files,chunks,summaries,passages) {
  const active=files.filter(file=>!file.deleted);
  const activeIds=new Set(active.map(file=>file.id));
  const byId=new Map(chunks.filter(chunk=>activeIds.has(chunk.fileId)&&!chunk.location?.startsWith('人工说明')).map(chunk=>[chunk.id,chunk]));
  const openings=new Map();
  for(const chunk of byId.values()){
    if(chunk.page>3||!chunk.text.trim())continue;
    const opening=openings.get(chunk.fileId)??[];
    if(opening.length<36){opening.push(chunk);openings.set(chunk.fileId,opening);}
  }
  const groups=new Map();
  function add(label,fileId,ref,relation,quote){
    const normalized=graphTitle(label);
    const name=topicAliases.get(normalized.toLowerCase())??normalized;
    const chunk=byId.get(ref);
    if(!name||chunk?.fileId!==fileId)return;
    const key=name.toLowerCase();
    const group=groups.get(key)??{id:key,label:name,links:[]};
    if(!group.links.some(link=>link.fileId===fileId&&link.relation===relation&&
      (relation==='开篇原文提及'||link.ref===ref))){
      group.links.push({fileId,ref,relation,quote:quote||chunk.text.replace(/\s+/gu,' ').trim().slice(0,220),location:chunk.location});
    }
    groups.set(key,group);
  }
  for(const file of active){
    const summary=summaries.get(file.id);
    for(const topic of summary?.card?.topics??[])add(topic.label,file.id,topic.ref,'阅读卡主题','');
    const opening=openings.get(file.id)??[];
    for(const [label,pattern] of graphConcepts){
      const chunk=opening.find(item=>pattern.test(item.text));
      if(!chunk)continue;
      const plain=chunk.text.replace(/\s+/gu,' ').trim();
      const index=plain.search(pattern);
      const start=Math.max(0,index-58);
      add(label,file.id,chunk.id,'开篇原文提及',plain.slice(start,start+220));
    }
  }
  for(const passage of passages){
    if(passage.quote&&passage.topic)add(passage.topic,passage.fileId,passage.id,passage.relation,passage.quote);
  }
  const topics=[...groups.values()].map(topic=>({...topic,fileIds:[...new Set(topic.links.map(link=>link.fileId))]}));
  topics.sort((a,b)=>b.fileIds.length-a.fileIds.length||a.label.localeCompare(b.label,'zh-CN'));
  return {topics,overviews:Object.fromEntries(active.map(file=>[file.id,summaries.get(file.id)?.card?.overview??'']))};
}

export function terms(value) {
  const words=value.toLowerCase().match(/[a-z][a-z0-9-]{3,}|[\p{Script=Han}]+/gu)??[];
  return new Set(words.flatMap(word=>/[a-z]/.test(word)?(stopWords.has(word)?[]:[word]):
    Array.from({length:Math.max(0,word.length-2)},(_,index)=>word.slice(index,index+3))));
}

export function findIdeaSignals(ideas,files,summaries,dismissed) {
  const findings=files.filter(file=>!file.deleted).map(file=>{
    const card=summaries.get(file.id)?.card;
    return {file,points:card?[...card.findings,...card.method,...card.topics.map(topic=>({text:topic.label,ref:topic.ref}))]:[]};
  });
  return ideas.flatMap(idea=>{
    const query=terms([idea.title,idea.hypothesis,idea.experiment].join(' '));
    const matches=[];
    for(const {file,points} of findings){
      if(file.createdAt<=idea.createdAt||dismissed.has(idea.id+':'+file.id))continue;
      const title=terms(file.name);
      const ranked=points.flatMap(point=>{
        if(!point.ref)return [];
        const shared=[...terms(point.text)].filter(word=>query.has(word));
        const corroborating=[...title].find(word=>!shared.includes(word)&&query.has(word));
        return shared.length&&(shared.length>=2||corroborating)?
          [{ref:point.ref,text:point.text,terms:corroborating?[...shared,corroborating]:shared}]:[];
      }).sort((a,b)=>b.terms.length-a.terms.length);
      const best=ranked[0];
      if(best)matches.push({ideaId:idea.id,fileId:file.id,name:file.name,createdAt:file.createdAt,...best,terms:best.terms.slice(0,6)});
    }
    return matches.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,8);
  });
}

export function validateKnowledge(type,record,{files,chunks,ideas}) {
  if(type==='researchSignal'){
    if(record.id!==record.ideaId+':'+record.fileId||ideas.get(record.ideaId)?.projectId!==record.projectId||
        files.get(record.fileId)?.projectId!==record.projectId||!bounded(record.at,32))throw new Error('提醒记录归属无效');
    return;
  }
  if(!bounded(record.title,200)||!record.title.trim()||!bounded(record.createdAt,32)||!Array.isArray(record.links)||record.links.length>100||
     new Set(record.links.map(link=>link?.id)).size!==record.links.length)throw new Error('研究主张格式无效');
  for(const link of record.links){
    const file=files.get(link.fileId);
    const chunk=chunks.get(link.ref);
    if(!bounded(link.id,60)||!relations.includes(link.relation)||!bounded(link.condition,600)||!link.condition.trim()||
        !bounded(link.ref,120)||file?.projectId!==record.projectId||
        (file.deleted?!link.ref.startsWith(file.id+':'):chunk?.fileId!==file.id||chunk?.projectId!==record.projectId))
      throw new Error('主张关系缺少适用条件或同课题原文');
  }
}

export function researchKnowledge({store,withProject}) {
  const graphCache=new Map();
  const lookup=type=>({get:key=>key?store.get(type,key):null});
  const scope={files:lookup('file'),chunks:lookup('chunk'),ideas:lookup('researchIdea')};
  function project(projectId){
    const value=withProject(projectId);
    if(value.kind==='chat')throw new Error('请选择科研课题');
  }
  const paths={
    'research.graph':({projectId})=>{
      project(projectId);
      const cached=graphCache.get(projectId)??new Map();
      graphCache.delete(projectId);
      graphCache.set(projectId,cached);
      if(graphCache.size>6)graphCache.delete(graphCache.keys().next().value);
      const files=store.list('file',projectId).filter(file=>!file.deleted);
      const active=new Set(files.map(file=>file.id));
      for(const id of cached.keys())if(!active.has(id))cached.delete(id);
      const passages=new Map();
      for(const entry of store.list('passage',projectId)){
        if(!entry.quote||!entry.topic)continue;
        if(!passages.has(entry.fileId))passages.set(entry.fileId,[]);
        passages.get(entry.fileId).push(entry);
      }
      const topics=new Map();
      const overviews={};
      for(const file of files){
        const summary=store.get('paperSummary',file.id);
        const card=summary?.card??summary?.previous?.card;
        const entries=passages.get(file.id)??[];
        const revision=JSON.stringify([file.hash,file.count,file.parserVersion,card?.overview,card?.topics,
          entries.map(({id,topic,quote,relation})=>[id,topic,quote,relation])]);
        let entry=cached.get(file.id);
        if(entry?.revision!==revision){
          const data=paperGraphData([file],store.chunksForFile(projectId,file.id),new Map([[file.id,{card}]]),entries);
          entry={revision,data};cached.set(file.id,entry);
        }
        overviews[file.id]=entry.data.overviews[file.id];
        for(const topic of entry.data.topics){
          const existing=topics.get(topic.id);
          if(existing){existing.fileIds.push(file.id);existing.links.push(...topic.links);}
          else topics.set(topic.id,{...topic,fileIds:[file.id],links:[...topic.links]});
        }
      }
      return {overviews,topics:[...topics.values()].sort((a,b)=>b.fileIds.length-a.fileIds.length||a.label.localeCompare(b.label,'zh-CN'))};
    },
    'research.knowledge':({projectId})=>{
      project(projectId);
      const files=store.list('file',projectId);
      const summaries=new Map(store.list('paperSummary',projectId).filter(item=>item.status==='ready').map(item=>[item.id,item]));
      const signals=findIdeaSignals(store.list('researchIdea',projectId),files,summaries,new Set(store.keys('researchSignal',projectId)));
      return {claims:store.list('researchClaim',projectId),signals};
    },
    'research.signal.dismiss':({projectId,ideaId,fileId})=>{
      project(projectId);
      const record={id:ideaId+':'+fileId,projectId,ideaId,fileId,at:now()};
      validateKnowledge('researchSignal',record,scope);
      return store.put('researchSignal',record);
    },
    'research.claim.save':({projectId,claimId,title,relation,ref,condition})=>{
      project(projectId);
      if(!claimId&&typeof title==='string'){
        const existing=store.list('researchClaim',projectId).find(item=>item.title===title.trim());
        if(existing)return existing;
      }
      const record=claimId?store.get('researchClaim',claimId):{id:id(),projectId,title:typeof title==='string'?title.trim():'',createdAt:now(),links:[]};
      if(record?.projectId!==projectId)throw new Error('研究主张不存在');
      if(title!==undefined)record.title=typeof title==='string'?title.trim():'';
      if(ref){
        const chunk=scope.chunks.get(ref);
        if(chunk?.projectId!==projectId)throw new Error('请选择当前课题的原文');
        const link={id:id(),fileId:chunk.fileId,ref,relation,condition:typeof condition==='string'?condition.trim():''};
        const existing=record.links.findIndex(item=>item.ref===ref&&item.relation===relation);
        if(existing>=0)record.links[existing]=link;
        else record.links.push(link);
      }
      validateKnowledge('researchClaim',record,scope);
      return store.put('researchClaim',record);
    },
    'research.claim.unlink':({projectId,claimId,linkId})=>{
      project(projectId);
      const record=store.get('researchClaim',claimId);
      if(record?.projectId!==projectId)throw new Error('研究主张不存在');
      return store.put('researchClaim',{...record,links:record.links.filter(link=>link.id!==linkId)});
    },
  };
  return paths;
}
