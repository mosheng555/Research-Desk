export const claimStatuses = {
  supported:'原文支持', inferred:'模型推断', conflicting:'材料冲突', insufficient:'证据不足',
};

export const claimReviewSchema = {
  type:'object', required:['claims'], additionalProperties:false,
  properties:{claims:{type:'array',maxItems:8,items:{
    type:'object',required:['claim','status','reason','sources'],additionalProperties:false,
    properties:{claim:{type:'string'},status:{type:'string',enum:Object.keys(claimStatuses)},reason:{type:'string'},
      sources:{type:'array',maxItems:3,items:{type:'object',required:['chunkId','quote'],additionalProperties:false,
        properties:{chunkId:{type:'string'},quote:{type:'string'}}}},
    },
  }}},
};

const normalize = text => text.normalize('NFKC').replace(/\s+/gu,' ').trim();
const numbers = text => (text.replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/gu,'').match(/\d+(?:\.\d+)?\s*%?/gu)??[]).map(value=>value.replace(/\s+/gu,''));

export function validateClaimReview(value, report, evidence) {
  if(!Array.isArray(value?.claims)||value.claims.length>8)throw new Error('请返回 0–8 条关键主张');
  const byId = new Map(evidence.map(source=>[source.id,{text:normalize(source.text),secondary:source.secondary}]));
  const conclusion = normalize(report);
  const claims = new Map();
  for(const entry of value.claims) {
    if(typeof entry?.claim!=='string'||typeof entry.reason!=='string'||!Object.hasOwn(claimStatuses,entry.status)||!Array.isArray(entry.sources)) {
      throw new Error('每条主张需要原句、状态、理由和引用列表');
    }
    const claim = normalize(entry.claim);
    if(!claim||claim.length>450||!conclusion.includes(claim))continue;
    let status=entry.status;
    let reason=entry.reason.trim().slice(0,500);
    const sources=entry.sources.slice(0,3).flatMap(source=>{
      const quote=typeof source?.quote==='string'?normalize(source.quote):'';
      return quote.length>=4&&quote.length<=500&&byId.get(source.chunkId)?.text.includes(quote)?[{chunkId:source.chunkId,quote}]:[];
    });
    const count=new Set(sources.filter(source=>!byId.get(source.chunkId)?.secondary).map(source=>source.chunkId)).size;
    if((status==='supported'&&!count)||(status==='conflicting'&&count<2)) {
      status='insufficient';
      reason='未能在本轮提供的原文中定位到足以复核的摘录。';
    }else if(status==='supported'){
      const quotedNumbers=new Set(sources.flatMap(source=>byId.get(source.chunkId)?.secondary?[]:numbers(source.quote)));
      if(numbers(claim).some(number=>!quotedNumbers.has(number))) {
        status='insufficient';
        reason='摘录里没有与主张一致的数字写法。请对照原文核对换算、单位与口径。';
      }
    }
    claims.set(claim,{claim,status,reason,sources});
  }
  if(value.claims.length&&!claims.size)throw new Error('主张需逐字摘自结论正文');
  return [...claims.values()];
}
