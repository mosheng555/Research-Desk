import { retrieve } from './documents.mjs';

export const plainSource=value=>String(value??'').replace(/\s+/gu,' ').trim();
export const reviewText=(value,max)=>typeof value==='string'&&value.trim().length<=max?value.trim():'';
export const sourceSchema={type:'object',required:['ref','quote'],additionalProperties:false,properties:{
  ref:{type:'string'},quote:{type:'string'},
}};

export function reviewExcerpts(chunks,query,anchors=[],results=false){
  const readable=chunks.filter(chunk=>!chunk.vision&&!chunk.location?.startsWith('人工说明')&&chunk.text.trim());
  const tables=results?readable.filter(chunk=>chunk.location?.includes(' · 表 ')):[];
  const tableRows=retrieve(tables,query,4,6500);
  const tableHeaders=[...new Set(tableRows.map(row=>row.location.split(' · 行 ')[0]))].flatMap(name=>
    tables.filter(row=>row.location.startsWith(name+' · 行 ')).slice(0,2));
  const ranked=[
    ...readable.filter(chunk=>anchors.includes(chunk.id)),
    ...retrieve(readable,query,7,14500),
    ...tableRows,
    ...tableHeaders,
    ...(results?retrieve(readable,'results baseline accuracy performance table ablation significance dataset 实验 结果 基线',5,9200):[]),
  ];
  return [...new Map(ranked.map(chunk=>[chunk.id,chunk])).values()].map(chunk=>({
    ref:chunk.id,location:chunk.location,text:plainSource(chunk.text).slice(0,1550),
  }));
}

export function matchedSources(value,excerpts,max=4){
  if(!Array.isArray(value)||value.length>max)throw new Error('原文依据格式有误，请重试');
  const known=new Map(excerpts.map(item=>[item.ref,item]));
  return value.map(item=>{
    const {ref,quote}=item??{};
    const exact=plainSource(quote);
    if(typeof ref!=='string'||typeof quote!=='string'||exact.length<12||exact.length>480||!known.get(ref)?.text.includes(exact))
      throw new Error('模型返回的引文与原文不符，请重试');
    return {ref,quote:exact};
  });
}

export function validReviewSources(sources,chunks,fileId,projectId,max=4,deleted=false){
  return Array.isArray(sources)&&sources.length<=max&&sources.every(source=>{
    const chunk=chunks.get(source?.ref);
    return typeof source?.ref==='string'&&source.ref.length<=120&&source.ref.startsWith(fileId+':')&&
      typeof source.quote==='string'&&source.quote.length>=12&&source.quote.length<=480&&
      ((deleted&&!chunk)||(chunk?.fileId===fileId&&chunk.projectId===projectId&&plainSource(chunk.text).includes(source.quote)));
  });
}
