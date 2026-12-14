import { retrieve } from './documents.mjs';

const training=/训练|微调|预训|后训|强化学习|\b(?:train(?:ing|ed)|pre[- ]?training|fine[- ]?tuning|sft|rlhf|grpo)\b/iu;
const trainingTopics=[
  /pre[- ]?train|预训练/iu,
  /anneal|long[- ]context|context extension|退火|长上下文/iu,
  /supervised fine[- ]?tuning|\bSFT\b|监督微调/iu,
  /reinforcement learning|\b(?:RL|GRPO|PPO|DPO)\b|强化学习/iu,
];
const trainingTerms='pre-training corpus tokens annealing learning rate context window post-training supervised fine-tuning SFT reinforcement learning RL reward optimization';
const methods=/方法|流程|原理|如何实现|怎么实现|工作机制|算法|复现/iu;
const experiments=/实验|消融|指标|基线|结果|准确率/iu;
export function researchAnswerInstruction(question){
  const general='用中文直接解答当前一问，按问题决定篇幅和结构。先用一句话回答，然后把原文支持的细节讲清楚。论文内容优先于前面角色的发言。区分已有证据、你的解释和本次摘录没有覆盖的细节。不要用章节标题充当方法说明，也不要把本轮未检索到写成论文未披露。只在用户要求或确有必要时给行动建议。';
  if(training.test(question))return general+' 按论文实际顺序解释训练。若同时涉及预训练和后训练，分别说明。对每个有依据的阶段写清输入数据、具体做法或优化信号、得到什么以及怎样进入下一阶段。解释术语在本文中起的作用，保留真实数量和单位，不用通行做法填补超参数。';
  if(methods.test(question))return general+' 沿输入、关键操作、输出解释方法，说明这些步骤为什么能衔接。';
  if(experiments.test(question))return general+' 把每个结果与对应数据、指标、对照和适用条件放在一起。';
  return general;
}

export const researchAnswerPresentation=[
  '先给一句直接回答。根据用户指定的格式和原文信息决定是否插表。',
  '有多个阶段、实验组或研究可用相同的字段并排阅读时，把最有用的表放在开头回答之后。只有一句解释、单个结论或缺少可比信息时，用短段落或项目列表。避免为单条信息造表。',
  '训练过程可按原文顺序列出阶段、做法、关键配置或奖励信号；多篇论文可按研究或方法列出设置、发现和可比条件；实验对照可列出数据集、指标（保留单位）、对照和结果。按问题取舍列，列名要具体。不同数据或不同口径的结果不要混在一起排名。',
  '直接用 Markdown 管道表格，表格前后留空行，表头下写分隔行，每个数据行独占一行。不要包在代码块中。优先 3–5 列，单元格写短语或短句，必要的公式用行内 LaTeX。有依据才填，当前材料未给出的格写「当前材料未见」。',
  '表格只承担速览和横向对照，正文接着讲原因、步骤之间如何衔接，以及会改变解读的条件。不要逐行重复表格，也不要把详细方法全塞进表格。',
].join('\n');

// PDF extraction often stores a numbered section heading and its paragraphs as separate chunks.
function sectionTitle(text){
  const heading=text.trim().replace(/^(\d+(?:\.\d+)*\.?)\s*\r?\n\s*/u,'$1 ');
  const line=heading.split(/\r?\n/u,1)[0].trim();
  if(line.length>140||/\.{3,}|…{2,}/u.test(line))return '';
  if(/^(?:\d+(?:\.\d+)*\.?\s+[^\d]|\d+(?:\.\d+)+\s*[A-Za-z\p{Script=Han}])/u.test(line))return line;
  return /\S\s+\S|\p{Script=Han}{3}/u.test(line)&&text.length<110&&trainingTopics.some(topic=>topic.test(line))&&!/[。.!?;；]$/u.test(line)?line:'';
}
export function discussionPassages(chunks,question,perPaper=10000,semantic){
  const body=chunks.filter(chunk=>chunk.text?.trim()&&!chunk.vision&&!chunk.location?.startsWith('人工说明'));
  const headings=body.map(chunk=>sectionTitle(chunk.text));
  const isTraining=training.test(question);
  const query=question+' '+(isTraining?trainingTerms:methods.test(question)?'method architecture algorithm implementation pipeline':experiments.test(question)?'experiment results baseline dataset metrics ablation':'');
  const groups=[];
  const sections=new Map();
  if(isTraining){
    for(let i=0;i<body.length;i++){
      if(!headings[i]||/benchmark|evaluation|performance|related work|评测|评估|相关工作/iu.test(headings[i])||!trainingTopics.some(topic=>topic.test(headings[i])))continue;
      const nearby=[];
      for(let j=i;j<body.length&&j<=i+12;j++){
        if(j>i&&headings[j])break;
        if(body[j].text.trim().length>=85&&!/^(?:in this section,? we (?:will )?(?:introduce|describe)|the methodologies .*are (?:described|outlined|detailed|as follows))/iu.test(body[j].text)){
          nearby.push(body[j]);
          sections.set(body[j].id,headings[i]);
        }
      }
      if(nearby.length)groups.push(nearby);
    }
  }
  const ranked=retrieve(body,query,20,32000,semantic);
  // 问题与原文无共同词项且没有可用向量时（中文问题对英文论文），检索得分全并列，稳定排序保持文档原序，
  // 排序退化为「取开头」，整场讨论会被钉在第一页。检出这种并列并回退到全文覆盖。
  const degenerate=ranked.length>3&&ranked.every((chunk,index)=>chunk.id===body[index].id);
  const spread=[];
  if(degenerate){
    const substantive=chunk=>chunk.text.trim().length>=200&&!chunk.vision;
    const sectionStarts=body.map((chunk,index)=>headings[index]?index:-1).filter(index=>index>=0);
    const pick=index=>{
      const chunk=body.slice(index,index+4).find(substantive);
      if(chunk&&!spread.includes(chunk))spread.push(chunk);
    };
    pick(0);
    for(const position of [.3,.55,.8])if(sectionStarts.length)pick(sectionStarts[Math.min(sectionStarts.length-1,Math.floor(position*sectionStarts.length))]);
    for(const position of [.3,.6,.9]){const chunk=body[Math.floor(position*(body.length-1))];if(substantive(chunk))spread.push(chunk);}
  }
  // Interleave substantive paragraphs from different stages before adding extra detail.
  const candidates=[...groups.map(group=>group[0]),...spread,...ranked.slice(0,4)];
  for(let offset=1;groups.some(group=>group.length>offset);offset++){
    for(const group of groups)if(group[offset])candidates.push(group[offset]);
  }
  candidates.push(...ranked);
  const found=new Map();
  const byId=new Map(body.map((chunk,i)=>[chunk.id,i]));
  let remaining=perPaper;
  for(const hit of candidates){
    const index=byId.get(hit.id);
    const next=body[index+1];
    const chunk=headings[index]&&hit.text.length<120&&next&&!headings[index+1]?next:body[index];
    if(found.has(chunk.id)||remaining<100)continue;
    const text=chunk.text.slice(0,Math.min(1400,remaining));
    found.set(chunk.id,{...chunk,text,section:sections.get(chunk.id)});remaining-=text.length;
  }
  return [...found.values()].sort((a,b)=>byId.get(a.id)-byId.get(b.id));
}
