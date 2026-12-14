const gap='[\\s\\u200b\\u200c\\u200d\\u2060\\ufeff]*';
const hyphen='[-‐‑]';
const candidateId=new RegExp('[0-9a-f]{6,10}(?:'+hyphen+gap+'[0-9a-f]{4}){3}'+hyphen+gap+'[0-9a-f]{10,14}'+gap+'[:：]'+gap+'\\d+(?![a-z0-9])','gi');
const evidenceGroup=/\[([^[\]【】]{1,1600})\]|【([^[\]【】]{1,1600})】/g;
const canonical=id=>id.toLowerCase().replace(/[\s\u200b\u200c\u200d\u2060\ufeff]/g,'').replace(/[‐‑]/g,'-').replace('：',':');

function idsInGroup(body) {
  const ids=[...body.matchAll(candidateId)].map(match=>canonical(match[0]));
  const remaining=body.replace(candidateId,'').replace(/证据|引用|资料|原文|source|evidence/gi,'').replace(/[\s,，、;；:：]+/g,'');
  return remaining?[]:ids;
}

export function extractCitations(text) {
  return [...new Set([...text.matchAll(candidateId)].map(match=>canonical(match[0])))];
}

export function formatCitations(text,refs=[],streaming=false) {
  const indexes=new Map(refs.map((id,index)=>[canonical(id),index+1]));
  const format=ids=>{
    const numbers=[...new Set(ids.map(id=>indexes.get(id)).filter(Boolean))];
    return (numbers.length?'['+numbers.join('、')+']':'')+(ids.some(id=>!indexes.has(id))?(streaming?'〔核对引用中〕':'〔引用待核验〕'):'');
  };
  return text.replace(/\[回应[:：]\s*[0-9a-f-]{36}\]/gi,'')
    .replace(evidenceGroup,(original,square,wide)=>{
      const ids=idsInGroup(square??wide);
      return ids.length?format(ids):original.replace(candidateId,id=>format([canonical(id)]));
    }).replace(candidateId,id=>format([canonical(id)]));
}

const discussionNumber = '[\\[【〔]\\s*[:：]?\\s*[0-9０-９]+(?:\\s*[,，、;；至到–—-]\\s*[:：]?\\s*[0-9０-９]+)*\\s*[\\]】〕]';
const discussionRange = new RegExp(discussionNumber+'(?:[ \\t]*(?:至|到|~|～|–|—|-|、|,|，)?[ \\t]*'+discussionNumber+')*','gu');

export function discussionText(text) {
  const protectedText=/(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|(?<!\$)\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/gu;
  return String(text??'').split(protectedText).map((part,index)=>index%2?part:part
    .replace(/^[ \t]*#{1,6}[ \t]+(?:参考文献|引用说明|资料引用|References)[ \t]*\r?\n[\s\S]*?(?=^#{1,6}[ \t]|(?![\s\S]))/gim,'')
    .replace(/\[回应[:：]\s*[0-9a-f-]{36}\]/gi,'')
    .replace(evidenceGroup,(original,square,wide)=>idsInGroup(square??wide).length?'':original)
    .replace(candidateId,'')
    .replace(discussionRange,'')
    .replace(/[〔【\[]\s*(?:引用待核验|核对引用中)\s*[〕】\]]/gu,'')
    .replace(/(?:授权资料|本次授权资料)/gu,'所选文献')
    .replace(/[ \t]+(?=[，。；：、！？])/gu,'')
    .replace(/[ \t]{2,}/g,' ')).join('').trim();
}
