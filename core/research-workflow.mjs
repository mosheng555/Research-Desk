import { randomUUID } from 'node:crypto';
import { retrieve } from './documents.mjs';
import { parseJson } from './provider.mjs';

const text=(value,limit)=>typeof value==='string'&&value.length<=limit;
const plain=value=>value.replace(/\s+/gu,' ').trim();
const softPlain=value=>String(value??'').split(/\r?\n/u).map(line=>line.replace(/\s+/gu,' ').trim()).filter(Boolean).join('\n');
const briefSchema={type:'object',required:['overview','papers','discussion','plan'],additionalProperties:false,
  properties:{overview:{type:'string'},
    papers:{type:'array',items:{type:'object',required:['name','detail','quotes'],additionalProperties:false,properties:{
      name:{type:'string'},detail:{type:'string'},
      quotes:{type:'array',items:{type:'object',required:['quote','location'],additionalProperties:false,properties:{quote:{type:'string'},location:{type:'string'}}}}}}},
    discussion:{type:'array',items:{type:'string'}},plan:{type:'array',items:{type:'string'}}}};
const sections={overview:'汇报概述',papers:'文献阅读',evidence:'证据与发现',open:'问题与讨论',plan:'下周计划'};
const legacySections={progress:'本周推进',conclusion:'已有证据支持的发现',open:'待核对的问题',next:'下一步实验'};
function migrateBrief(draft){
  if(!draft||draft.fields?.overview!==undefined)return draft;
  return {...draft,fields:{overview:'',papers:draft.fields.progress??'',evidence:draft.fields.conclusion??'',open:draft.fields.open??'',plan:draft.fields.next??''}};
}
const localDay=date=>Number.isFinite(date.getTime())?new Intl.DateTimeFormat('sv-SE').format(date):'';

export function validateResearchContext(project){
  const draft=project.researchBrief;
  if(draft!==undefined&&(!text(draft?.revision,80)||!text(draft.title,160)||
    !(Object.keys(sections).every(key=>text(draft.fields?.[key],8000))||
      Object.keys(legacySections).every(key=>text(draft.fields?.[key],8000)))||
    !Array.isArray(draft.sources)||draft.sources.length>24||draft.sources.some(source=>
      !text(source?.ref,120)||!text(source.name,400)||!text(source.location,360)||!text(source.quote,1600))))
    throw new Error('组会简报格式无效');
}

export function researchWorkflow({store,withProject,qwen,ready,saveFile,notify=()=>{}}){
  function project(id){
    const value=withProject(id);
    if(value.kind==='chat')throw new Error('请选择科研课题');
    return value;
  }
  function file(projectId,id){
    const value=store.get('file',id);
    if(value?.projectId!==projectId||value.deleted)throw new Error('所选论文不可用');
    return value;
  }
  function select(projectId,type,ids,max){
    if(!Array.isArray(ids)||ids.length>max||new Set(ids).size!==ids.length)throw new Error('请检查所选材料');
    return ids.map(id=>{
      const value=store.get(type,id);
      if(value?.projectId!==projectId||value.deleted)throw new Error('所选材料已移除，请刷新后重选');
      if(type==='passage'&&(!value.quote||store.get('file',value.fileId)?.deleted))throw new Error('该摘录已移除，请刷新后重选');
      return value;
    });
  }
  function weekStart(){
    const start=new Date();
    start.setDate(start.getDate()-(start.getDay()+6)%7);
    start.setHours(0,0,0,0);
    return start;
  }
  function selectionFromDraft(draft){
    const papers=new Set(),evidence=new Set();
    for(const source of draft.sources??[]){
      const chunk=store.get('chunk',source.ref);
      if(chunk){papers.add(chunk.fileId);continue;}
      if(store.get('passage',source.ref))evidence.add(source.ref);
    }
    return {papers:[...papers],evidence:[...evidence],ideas:[]};
  }
  return {
    'research.activity':({projectId})=>{
      project(projectId);
      const today=localDay(new Date());
      const activeIds=new Set(store.list('file',projectId).filter(item=>!item.deleted).map(item=>item.id));
      const impact=store.list('ideaImpact',projectId).filter(item=>activeIds.has(item.fileId)&&item.status==='ready'&&
        !item.read&&store.get('ideaWorkbench',item.ideaId)?.trackingSince&&
        store.get('researchIdea',item.ideaId)?.updatedAt===item.revision)
        .sort((a,b)=>b.at.localeCompare(a.at))[0];
      const failures=['paperSummary','pdfTranslationJob','researchJob'].flatMap(type=>store.list(type,projectId)
        .filter(entry=>entry.status==='failed'&&(type==='researchJob'||activeIds.has(entry.id)))
        .map(entry=>({type,id:entry.id,at:entry.updatedAt??''})))
        .sort((a,b)=>b.at.localeCompare(a.at));
      return {ideaId:impact?.ideaId,
        ideaTitle:impact?store.get('researchIdea',impact.ideaId)?.title:undefined,failures:failures.length};
    },
    'research.brief.options':({projectId})=>{
      const current=project(projectId),start=weekStart();
      const recent=row=>Boolean(row&&Date.parse(row)>=start.getTime());
      const files=store.list('file',projectId).filter(item=>!item.deleted);
      const names=new Map(files.map(item=>[item.id,item.name]));
      const draft=migrateBrief(current.researchBrief);
      return {start:localDay(start),draft:draft&&!draft.selection?{...draft,selection:selectionFromDraft(draft)}:draft,
        papers:files.map(item=>{
          const paper=store.get('paper',item.id);
          return {id:item.id,label:item.name,recent:recent(paper?.lastReadAt??item.createdAt)};
        }),
        evidence:store.list('passage',projectId).filter(item=>names.has(item.fileId)&&item.quote).map(item=>({
          id:item.id,label:names.get(item.fileId)+' · '+(store.get('chunk',item.id)?.location??'')+' · '+item.quote.slice(0,115),recent:recent(item.savedAt),
        })),
        ideas:store.list('researchIdea',projectId).map(item=>({id:item.id,label:item.title,recent:recent(item.updatedAt)})),
      };
    },
    'research.brief.build':async ({projectId,papers,evidence,ideas})=>{
      const current=project(projectId);
      const chosen=select(projectId,'file',papers,12);
      const excerpts=select(projectId,'passage',evidence,12);
      const hypotheses=select(projectId,'researchIdea',ideas,6);
      if(!chosen.length&&!excerpts.length&&!hypotheses.length)throw new Error('请至少选择一项组会材料');
      const sources=new Map();
      function source(ref,item,quote,location){
        if(ref&&quote)sources.set(ref,{ref,name:item.name.slice(0,400),quote:quote.slice(0,1600),location:location??''});
      }
      const points=items=>(items??[]).map(point=>point.text).filter(Boolean).join('；');
      const paperInputs=chosen.map(item=>{
        const card=store.get('paperSummary',item.id)?.card;
        const refs=new Set([...(card?.method??[]),...(card?.findings??[]),...(card?.limits??[]),...(card?.followup??[])]
          .map(point=>point.ref).filter(Boolean));
        const known=store.chunksForFile(projectId,item.id).filter(chunk=>chunk.text.trim()&&!chunk.location?.startsWith('人工说明'));
        const ranked=known.length?retrieve(known,'method results evaluation experimental results baseline limitations 方法 实验 结果 基线 局限',4):[];
        const picked=[...new Set([...known.filter(chunk=>refs.has(chunk.id)).slice(0,4),
          ...ranked.map(chunk=>chunk.id),...known.slice(0,2).map(chunk=>chunk.id)])]
          .map(chunkId=>known.find(chunk=>chunk.id===chunkId)).filter(Boolean).slice(0,6);
        return {item,card,rows:picked};
      });
      let model=null;
      if(ready()&&chosen.length){
        try{
          const digest=paperInputs.map(({item,rows},index)=>
            '论文 '+(index+1)+'：'+item.name+'\n'+rows.map((chunk,i)=>'['+(index+1)+'.'+(i+1)+']（'+(chunk.location??'')+'）'+plain(chunk.text).slice(0,1200)).join('\n')
          ).join('\n\n').slice(0,12000);
          const result=await qwen.chat([
            {role:'system',content:'你在帮助准备组会汇报。根据提供的编号原文片段，返回一个 JSON 对象，字段为：overview：两三段简体中文汇报概述（合计 250–450 字：本周工作、主要发现与证据、问题与下一步）；papers：与所提供论文顺序一致的数组，每项含 name（用给定的论文名）、detail（250–450 字的详细讲述，覆盖研究背景与问题、方法管线、实验设置与关键数字、结论、局限及与课题的关联，可用连贯段落，不要列表）、quotes（从该论文片段中逐字摘出的 2–3 句关键原句，每项 {quote,location}，location 用片段的位置，不得改写或编造原句）；discussion：2–4 条值得在组会提出的讨论问题数组；plan：1–3 条可执行的下一步计划数组。不要编造片段之外的内容。只返回 JSON 对象。'},
            {role:'user',content:digest},
          ],{maxTokens:2200,usageKind:'summary',schema:briefSchema,timeouts:{total:120000}});
          model=parseJson(result.text);
        }catch{model=null;}
      }
      const papersText=paperInputs.map(({item,card,rows},index)=>{
        const head='### '+item.name;
        const entry=model?.papers?.[index];
        const quotes=(entry?.quotes??[]).map(candidate=>{
          const quote=plain(candidate?.quote??'');
          const chunk=rows.find(chunk=>chunk.text.trim()&&quote.length>=12&&quote.length<=350&&plain(chunk.text).includes(quote));
          return chunk?{ref:chunk.id,quote,location:chunk.location??''}:null;
        }).filter(Boolean);
        for(const quote of quotes)source(quote.ref,item,quote.quote,quote.location);
        const finding=card?.findings?.find(point=>point.ref&&point.quote);
        const findingChunk=finding&&store.get('chunk',finding.ref);
        if(finding&&findingChunk?.fileId===item.id&&!quotes.some(quote=>quote.ref===finding.ref))
          source(finding.ref,item,finding.quote,findingChunk.location);
        const quick=[['研究问题',points(card?.question)],['方法与数据',points(card?.method)],
          ['主要发现',points(card?.findings)],['局限与待核问题',points(card?.limits)]].filter(([,value])=>value);
        const parts=[head];
        if(entry)parts.push(softPlain(entry.detail).slice(0,4000));
        if(quick.length)parts.push('卡片速览：\n'+quick.map(([label,value])=>'- **'+label+'**：'+value).join('\n'));
        if(quotes.length)parts.push('关键原句：\n'+quotes.map(quote=>'> '+quote.quote+(quote.location?'（'+quote.location+'）':'')).join('\n'));
        if(parts.length===1)parts.push('暂无阅读卡，可先生成阅读卡再汇报。');
        return parts.join('\n\n');
      }).join('\n\n');
      const evidenceText=excerpts.map(entry=>{
        const chunk=store.get('chunk',entry.id);
        if(chunk)source(entry.id,file(projectId,entry.fileId),entry.quote,chunk.location);
        return '> '+entry.quote+(chunk?.location?'（'+chunk.location+'）':'')+(entry.note?'\n 批注：'+entry.note:'');
      }).join('\n\n');
      const openText=[...(model?.discussion??[]),
        ...chosen.flatMap(item=>(store.get('paperSummary',item.id)?.card?.followup??[]).map(point=>point.text)),
        ...hypotheses.map(idea=>idea.hypothesis&&idea.title+' · '+idea.hypothesis)].filter(Boolean)
        .map(value=>'- '+value).join('\n');
      const planText=[...hypotheses.map(idea=>'- **'+idea.title+'**：'+[idea.verification?.firstTest||idea.experiment,
        idea.verification?.stop&&'停止条件 · '+idea.verification.stop].filter(Boolean).join('；')),
        ...(model?.plan??[]).map(value=>'-（建议）'+value)].filter(Boolean).join('\n');
      const overview=softPlain(model?.overview??'').slice(0,4000)||`本周选读 ${chosen.length} 篇论文，收录原文摘录 ${excerpts.length} 条，跟踪研究想法 ${hypotheses.length} 项。`;
      return {revision:current.researchBrief?.revision??'',title:current.title.slice(0,140)+' · 组会简报',sources:[...sources.values()],
        selection:{papers:chosen.map(item=>item.id),evidence:excerpts.map(entry=>entry.id),ideas:hypotheses.map(idea=>idea.id)},
        fields:{
          overview:overview.slice(0,8000),
          papers:(papersText||'本周未选择论文。').slice(0,8000),
          evidence:(evidenceText||'暂无原文摘录。').slice(0,8000),
          open:(openText||'暂无待核对的问题。').slice(0,8000),
          plan:(planText||'暂无计划。').slice(0,8000),
        }};
    },
    'research.brief.save':({projectId,draft})=>{
      const current=project(projectId);
      if(draft?.revision!==(current.researchBrief?.revision??''))throw new Error('简报已更新，请重新载入');
      validateResearchContext({researchBrief:draft});
      const saved={...draft,revision:randomUUID()};
      store.put('project',{...current,researchBrief:saved});
      return saved;
    },
    'research.brief.export':({projectId,includeSources=false})=>{
      const {researchBrief:saved}=project(projectId);
      if(!saved)throw new Error('请先保存简报');
      const draft=migrateBrief(saved);
      const body=['# '+draft.title,...Object.entries(sections).map(([key,label])=>'## '+label+'\n\n'+draft.fields[key])];
      if(includeSources&&draft.sources.length)body.push('## 原文依据\n\n'+draft.sources.map(source=>
        '- '+source.name+' · '+source.location+'\n  > '+plain(source.quote)).join('\n\n'));
      return saveFile('组会简报.md',Buffer.from(body.join('\n\n')));
    },
  };
}
