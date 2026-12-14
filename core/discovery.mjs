const bounded=(value,max)=>typeof value==='string'&&value.length<=max;
const clean=(value,max)=>String(value??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const doiOf=value=>String(value??'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
const doiValid=value=>bounded(value,240)&&/^10\.\d{4,9}\/[\x21-\x7e]+$/.test(value);
const titleKey=value=>value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');

function metadata(raw,reason) {
  const doi=doiOf(raw?.DOI);
  const title=clean(raw?.title?.[0],360);
  if(!doiValid(doi)||!title)return null;
  const related=['is-preprint-of','has-preprint','is-version-of','has-version'].flatMap(key=>
    (raw.relation?.[key]??[]).filter(link=>link['id-type']==='doi').map(link=>doiOf(link.id)));
  const year=Number(raw.issued?.['date-parts']?.[0]?.[0])||0;
  return {doi,title,year,author:clean(raw.author?.[0]?.family,200),venue:clean(raw['container-title']?.[0],180),
    versions:[...new Set([doi,...related.filter(doiValid)])].slice(0,12),reason};
}

export async function discoverPapers(watch,fetchImpl=fetch,signal) {
  async function lookup(endpoint){
    const timeout=AbortSignal.timeout(15000);
    const response=await fetchImpl(endpoint,{
      headers:{'User-Agent':'CouncilDesk/1.20 (local research desktop)','Accept':'application/json'},
      redirect:'error',signal:signal?AbortSignal.any([timeout,signal]):timeout,
    });
    if(!response.ok)throw new Error('Crossref 返回 HTTP '+response.status);
    return (await response.json()).message;
  }
  const url=new URL('https://api.crossref.org/works');
  url.searchParams.set('query.bibliographic',watch.query);
  url.searchParams.set('rows','20');
  if(!watch.includeAbstracts)url.searchParams.set('select','DOI,title,author,issued,container-title,relation');
  if(watch.since)url.searchParams.set('filter','from-index-date:'+watch.since);
  const result=await lookup(url);
  const terms=[...new Set(watch.query.toLowerCase().match(/[a-z][a-z0-9-]{3,}|[\p{Script=Han}]{2,}/gu)??[])];
  const candidates=(result.items??[]).map(item=>{
    const title=clean(item?.title?.[0],360).toLowerCase();
    const matched=terms.filter(term=>title.includes(term)).slice(0,5);
    const entry=metadata(item,matched.length?'题名匹配 '+matched.join('、')+' · 检索式 '+watch.query:'Crossref 相关性检索 · '+watch.query);
    return entry&&watch.includeAbstracts?{...entry,abstract:clean(item.abstract,1600)}:entry;
  });
  let warning='';
  if(watch.seed){
    const seed=await lookup(new URL('https://api.crossref.org/works/'+encodeURIComponent(watch.seed))).catch(error=>{
      if(error.message!=='Crossref 返回 HTTP 404')throw error;
      warning='Crossref 未找到该种子 DOI，本次已保留关键词检索结果。';
      return null;
    });
    const refs=[...new Set((seed?.reference??[]).map(ref=>doiOf(ref.DOI)).filter(doiValid))].slice(0,4);
    for(const doi of refs){
      if(candidates.some(candidate=>candidate?.versions.includes(doi)))continue;
      try {
        const entry=await lookup(new URL('https://api.crossref.org/works/'+encodeURIComponent(doi)));
        candidates.push(metadata(entry,'种子论文参考文献 '+watch.seed));
      } catch(error){
        signal?.throwIfAborted();
        if(error.message!=='Crossref 返回 HTTP 404')throw error;
      }
    }
  }
  return {candidates:candidates.filter(Boolean),warning};
}

export function candidateMatch(previous,candidate) {
  if(previous.versions.some(doi=>candidate.versions.includes(doi)))return true;
  return Boolean(previous.author&&candidate.author&&titleKey(previous.title).length>=14&&
    titleKey(previous.title)===titleKey(candidate.title)&&titleKey(previous.author)===titleKey(candidate.author)&&
    previous.year&&candidate.year&&Math.abs(previous.year-candidate.year)<=2);
}