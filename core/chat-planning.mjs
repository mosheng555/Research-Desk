const broad = /全文|全篇|整[篇份本]|逐页|每[一]?页|不遗漏|查漏|all pages|entire (paper|document)|comprehensive/i;
const equations = /公式|方程|定理|equations?|formulas?/i;
const listing = /哪些|列[出举表]|罗列|盘点|找出|提取|总共|有几|汇总|enumerate|list|extract|all/i;
const greeting = /^(你好|您好|嗨|哈喽|晚上好|早上好|谢谢|多谢|hello|hi|hey|thanks)[\s!！。~～.]*$/i;
const textOnly = /(?:不用|不要|无需|不必|禁止|不)(?:再|做|用)?\s*(?:逐页)?(?:读图|看图|转图)|仅(?:看|读|用|使用)文字|text only|(?:do not|don.t|no)\s+(?:read|scan|use)?\s*(?:images|visual)/i;
const narrow = /(?:只|仅|单独)(?:看|读|核对|检查|分析|提取)?\s*(?:摘要|引言|结论)|(?:摘要|引言|结论)中|\babstract only\b/i;

export function parsePageRange(value, total) {
  if (value==null||value==='') return [];
  if (typeof value!=='string'||value.length>2000) throw new Error('页码范围格式无效');
  if (!value.trim()) return [];
  const pages = new Set();
  for (const item of value.trim().split(/\s*[,，、]\s*/)) {
    const match = /^(\d+)(?:\s*[-–—至]\s*(\d+))?$/.exec(item);
    const start = Number(match?.[1]);
    const end = Number(match?.[2] ?? start);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > total) {
      throw new Error(`请输入 1–${total} 内的页码或范围，例如 1,3-5`);
    }
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

export function chatPlan(task, files, forceVisual=false, options={}) {
  const pdfs=files.filter(file=>file.visionPages);
  const hasPdf=pdfs.length>0;
  const pages=[...new Set([...task.matchAll(/第\s*(\d+)\s*页|\bpage\s+(\d+)\b/gi)].map(match=>Number(match[1]??match[2])))].filter(page=>pdfs.some(file=>page>=1&&page<=file.visionPages));
  const ranges=Object.fromEntries(pdfs.flatMap(file=>{
    const raw=options.ranges?.[file.id];
    const selected=Array.isArray(raw)?parsePageRange(raw.join(','),file.visionPages):parsePageRange(raw,file.visionPages);
    return selected.length?[[file.id,selected]]:[];
  }));
  const limited=Boolean(pages.length||Object.keys(ranges).length||narrow.test(task));
  const visionByFile=Object.fromEntries(pdfs.flatMap(file=>{
    const value=options.visionByFile?.[file.id];
    return value==='text'||value==='vision'?[[file.id,value]]:[];
  }));
  const allowVision=options.vision==='text'?false:forceVisual||options.vision==='vision'||!textOnly.test(task);
  const formulaAudit=hasPdf&&equations.test(task)&&listing.test(task)&&!limited;
  const visualAll=hasPdf&&allowVision&&(forceVisual||options.vision==='vision'||!limited&&(broad.test(task)||formulaAudit));
  const pdf={visualAll,pages,ranges,formulaAudit,allowVision,visionByFile};
  const wholeImages=pdfs.filter(file=>pdfPolicy(pdf,file.id).visualAll);
  const full=wholeImages.length>0||hasPdf&&!limited&&/分析|解读|总结|概述|审阅|overview|summariz/i.test(task)&&/论文|文档|资料|这[篇份]|附件|paper|document|pdf/i.test(task);
  const targeted=hasPdf&&(pages.length>0||/图表|图[\s]*\d|表[\s]*\d|截图|figure|table|公式|equation/i.test(task));
  const hello=!files.length&&greeting.test(task);
  const complex=full||formulaAudit||/审稿|评审|复现|反方|质询|表决|投票|取舍|评估.{0,24}风险|决策|怎么选|如何选|哪(?:个|种)方案|(?:比较|对比).{0,80}(?:推荐|选择|选出|验证|优先)|(?:compare|trade.off).{0,80}(?:choose|recommend)|peer review/i.test(task);
  const mode=options.mode==='quick'||options.mode==='review'?options.mode:complex?'review':'quick';
  const reason=options.mode==='quick'||options.mode==='review'?'已手动选择模式':complex?'任务涉及综合审阅、方案选择或反方核查':'适合直接回答或定位资料';
  const longAudit=wholeImages.reduce((sum,file)=>sum+selectedPdfPages(file,pdf).length,0)>=12;
  const min=complex?(files.length>=2||longAudit||/全面评审|系统审查|跨文档|多文档/.test(task)?5:4):3;
  return {direct:mode==='quick',hello,mode,reason,min,max:complex?6:4,pdf:{...pdf,full,targeted}};
}

export function pdfPolicy(plan, fileId) {
  const mode=plan?.visionByFile?.[fileId];
  return {allowVision:mode?mode!=='text':plan?.allowVision!==false,visualAll:mode?mode==='vision':Boolean(plan?.visualAll)};
}

export function selectedPdfPages(file, plan) {
  return plan.ranges?.[file.id] ?? (plan.pages?.length ? plan.pages.filter(page=>page<=file.visionPages)
    : Array.from({length:file.visionPages},(_,index)=>index+1));
}
