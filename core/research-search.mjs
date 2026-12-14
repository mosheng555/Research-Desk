import { isResearchRun, researchQuestion } from './research-discussion.mjs';
import { discussionText } from './citations.mjs';
import { summarySections } from './paper-summary.mjs';
import { cosine, semanticQuery } from './documents.mjs';
import { BGE_VERSION, embeddingVersion } from './embedding.mjs';
import { normalizeSearchText as normalize, withProjectChunkIndex } from './project-chunk-index.mjs';

function queryForms(needle,glossary){
  const forms=new Map([[needle,'']]);
  for(const term of (glossary??[]).slice(0,80)){
    const source=normalize(term.source).toLowerCase(),target=normalize(term.target).toLowerCase();
    if(!source||!target)continue;
    for(const [left,right] of [[source,target],[target,source]]){
      const start=needle.indexOf(left);
      if(start<0||(/^[\x20-\x7e]+$/.test(left)&&
        (/[a-z0-9]/.test(needle[start-1]??'')||/[a-z0-9]/.test(needle[start+left.length]??''))))continue;
      const variant=needle.slice(0,start)+right+needle.slice(start+left.length);
      if(!forms.has(variant))forms.set(variant,normalize(term.source)+' ↔ '+normalize(term.target));
      if(forms.size===13)return forms;
    }
  }
  return forms;
}

export async function searchProject({store,withProject,embedQuery=semanticQuery,currentEmbeddingVersion=embeddingVersion},projectId,query,{hybrid=false}={}){
  const project=withProject(projectId);
  const needle=normalize(query).toLowerCase();
  if(!needle||needle.length>160)throw new Error('请输入 1–160 字的关键词');
  const forms=queryForms(needle,project?.researchGlossary);
  const getFiles=()=>new Map(store.list('file',projectId).filter(file=>!file.deleted).map(file=>[file.id,file]));
  return withProjectChunkIndex(store,projectId,getFiles,async(index,files)=>{
    let semanticStatus, semanticHits=[];
    if(hybrid){
      const version=currentEmbeddingVersion();
      const current=row=>row.embedding&&(row.embeddingVersion??BGE_VERSION)===version;
      if([...index.rows.values()].some(current)){
        const vector=await Promise.resolve().then(()=>embedQuery(query)).catch(()=>null);
        withProject(projectId);
        files=await index.refresh(store,getFiles,false);
        if(vector?.encoded&&vector.version===version&&currentEmbeddingVersion()===version){
          const target=Buffer.from(vector.encoded,'base64');
          semanticHits=[...index.rows.values()].filter(current).map(row=>({row,score:cosine(row.embedding,target)}))
            .filter(item=>item.score!==null&&item.score>=0.45).sort((a,b)=>b.score-a.score).slice(0,25);
          semanticStatus='ready';
        }
      }
      semanticStatus??='unavailable';
    }
    const exact=index.candidates(forms);
    withProject(projectId);
    return buildResults(store,projectId,files,forms,exact,semanticHits,semanticStatus);
  });
}

function buildResults(store,projectId,files,forms,exact,semanticHits,semanticStatus){
  const results={paper:[],card:[],evidence:[],discussion:[],idea:[]};
  function excerptOf(text,index,length){
    const from=Math.max(0,index-45),to=index+length+75;
    return (from?'…':'')+text.slice(from,to)+(to<text.length?'…':'');
  }
  function add(kind,{id,title,location,parts,chunkId,fileId}){
    const sources=parts.map(([field,priority])=>{
      const text=normalize(field);
      return {text,lower:text.toLowerCase(),priority};
    });
    for(const [term,alias] of forms){
      for(const {text,lower,priority} of sources){
        const index=lower.indexOf(term);
        if(index<0)continue;
        results[kind].push({kind,id,title,location,fileId,chunkId,matchedTerm:term,alias,score:priority+(alias?0:10),
          excerpt:excerptOf(text,index,term.length)});
        return;
      }
    }
  }
  for(const passage of store.list('passage',projectId)){
    const file=files.get(passage.fileId);
    if(!file||!passage.quote)continue;
    const chunk=store.get('chunk',passage.id);
    if(!chunk||chunk.fileId!==file.id)continue;
    add('evidence',{id:passage.id,title:file.name,location:chunk.location,chunkId:chunk.id,
      parts:[[passage.quote,5],[passage.note,4],[passage.translation,4],[passage.topic,3]]});
  }
  for(const run of store.list('run',projectId)){
    if(!isResearchRun(run)||run.researchTrashedAt)continue;
    add('discussion',{id:run.id,title:researchQuestion(run),location:run.createdAt,
      parts:[[discussionText(run.report??''),5],[researchQuestion(run),4],...(run.messages??[]).map(item=>[discussionText(item.text??''),2])]});
  }
  for(const idea of store.list('researchIdea',projectId)){
    add('idea',{id:idea.id,title:idea.title,location:idea.updatedAt,
      parts:[[idea.title,6],[idea.hypothesis,5],[idea.basis,4],[idea.question,4],[idea.experiment,3],[idea.criterion,3],
        ...['support','challenge','firstTest','stop'].map(key=>[idea.verification?.[key],3])]});
  }
  const papers=new Map(store.list('paper',projectId).map(paper=>[paper.fileId??paper.id,paper]));
  for(const file of files.values()){
    const note=papers.get(file.id);
    add('paper',{id:file.id,title:file.name,location:'文献题录',fileId:file.id,parts:[[file.name,6],[note?.citation,5],[note?.reason,4]]});
    const record=store.get('paperSummary',file.id);
    const summary=record?.previous??record,card=summary?.card;
    function cardHit(key,label,parts,chunkId){
      add('card',{id:file.id+'/'+key,title:file.name,location:label,fileId:file.id,chunkId,parts});
    }
    if(card){
      cardHit('overview','阅读卡 · 概览',[[card.overview,5]]);
      for(const [key,label] of Object.entries(summarySections)){
        for(const [i,point] of (card[key]??[]).entries()){
          cardHit(key+i,'阅读卡 · '+label,[[point.text,4],[point.quote,3]],point.ref);
        }
      }
      for(const [i,topic] of (card.topics??[]).entries())cardHit('topic'+i,'阅读卡 · 主题',[[topic.label,4]],topic.ref);
    }else if(summary){
      cardHit('summary','论文总结',[[summary.text??summary.legacy,4]]);
    }
  }
  const order=new Map([...files.keys()].map((id,position)=>[id,position]));
  exact.sort((a,b)=>order.get(a.row.fileId)-order.get(b.row.fileId)||a.row.ordinal-b.row.ordinal);
  const hits=new Set();
  for(const {row,term,alias,offset} of exact){
    hits.add(row.id);
    results.paper.push({kind:'paper',id:row.id,title:files.get(row.fileId).name,location:row.location,fileId:undefined,
      chunkId:row.id,matchedTerm:term,alias,score:alias?3:13,excerpt:excerptOf(row.text,offset,term.length)});
  }
  for(const {row,score} of semanticHits){
    if(hits.has(row.id))continue;
    results.paper.push({kind:'paper',id:row.id,title:files.get(row.fileId).name,location:row.location,fileId:row.fileId,
      chunkId:row.id,semantic:true,score,excerpt:excerptOf(row.text,0,105)});
  }
  const groups=Object.fromEntries(Object.entries(results).map(([kind,rows])=>[kind,
    {total:rows.length,rows:rows.sort((a,b)=>b.score-a.score).map(({score,...row})=>row)}]));
  if(semanticStatus)groups.paper.semanticStatus=semanticStatus;
  return groups;
}

// Only the active search is retained. Paging does not read or decrypt the library again.
export function projectSearchRoutes(deps){
  let generation=0,active;
  const pageSize=25;
  function page(group,offset,token){
    return {total:group.total,rows:group.rows.slice(offset,offset+pageSize),offset,token,
      ...(group.semanticStatus&&{semanticStatus:group.semanticStatus})};
  }
  return {
    'research.projectSearch.prepare':async({projectId})=>{
      deps.withProject(projectId);
      await withProjectChunkIndex(deps.store,projectId,
        ()=>new Map(deps.store.list('file',projectId).filter(file=>!file.deleted).map(file=>[file.id,file])),()=>{});
    },
    'research.projectSearch':async({projectId,query,hybrid=false})=>{
      const token=++generation;
      const groups=await searchProject(deps,projectId,query,{hybrid:hybrid===true});
      if(token===generation)active={projectId,groups,token};
      return Object.fromEntries(Object.entries(groups).map(([kind,group])=>[kind,page(group,0,token)]));
    },
    'research.projectSearch.page':({projectId,kind,offset,token})=>{
      deps.withProject(projectId);
      if(!active||active.projectId!==projectId||active.token!==token)throw new Error('搜索结果已更新，请重新搜索');
      if(!Object.hasOwn(active.groups,kind)||!Number.isSafeInteger(offset)||offset<0||offset>=active.groups[kind].total)
        throw new Error('搜索结果页无效');
      return page(active.groups[kind],offset,token);
    },
  };
}
