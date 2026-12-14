import { readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store, id, now } from '../core/store.mjs';
import { documentWorker } from '../core/documents.mjs';
import { Qwen } from '../core/provider.mjs';
import { researchStudio } from '../core/research-studio.mjs';

// PDF viewer page numbers. Each target was checked against the original paper.
const papers=[
  'AgentClinic a multimodal benchmark for tool-using clinical AI agents.pdf',
  'Meridian topology-aware graph-language alignment for acupuncture prescription generation.pdf',
];
const cases=[
  {focus:'AgentClinic-MedQA accuracy versus TopoAcu Table 2 Presc-F1 and ExpertScore，结果能否直接比较？',
    targets:[{page:4,pattern:/accuracy|11 models/i},{page:9,pattern:/Presc.F1|ExpertScore|five independent runs/i}]},
  {focus:'核对 AgentClinic MedQA 静态与交互式实验设计，以及 TopoAcu 的结构约束和训练策略消融',
    targets:[{page:8,pattern:/dynamically gather|relevant patient information/i},{page:12,pattern:/training.strategy ablation|SFT.Only|Hit@5/i}]},
  {focus:'两篇论文的实验条件和结果能否直接比较？',
    targets:[{page:4,pattern:/accuracy|11 models/i},{page:9,pattern:/Presc.F1|ExpertScore|five independent runs/i}]},
];
const live=process.argv.includes('--live');
if(live&&!process.env.COUNCIL_API_KEY)throw new Error('请为本机模型设置会话环境变量 COUNCIL_API_KEY');
const bundled=resolve('.cache','runtime','python-nuget','tools','python.exe');
try {
  await access(bundled);
  process.env.COUNCIL_PYTHON??=bundled;
  process.env.COUNCIL_PYTHON_LIBS??=resolve('.local-data','python');
}catch{ /* Use the configured Python on this machine. */ }

const store=new Store(':memory:',randomBytes(32));
const projectId=id();
store.put('project',{id:projectId,title:'文献对比质量评测'});
const files=[];
const chunks=[];
const empty=()=>({text:'',sources:[]});
function findTarget(excerpts,index,target){
  return excerpts.find(source=>chunks.some(chunk=>chunk.fileId===files[index]&&chunk.page===target.page&&
    chunk.text.startsWith(source.text)&&target.pattern.test(source.text)));
}

try{
  for(const name of papers){
    const result=await documentWorker(['extract','.pdf'],await readFile(name));
    const fileId=id();
    files.push(fileId);
    store.put('file',{id:fileId,projectId,name,count:result.chunks.length,createdAt:now()});
    for(const [index,chunk] of result.chunks.entries()){
      chunks.push(store.put('chunk',{...chunk,id:fileId+':'+(index+1),projectId,fileId}));
    }
  }
  const results=[];
  const backend=live?new Qwen(()=>process.env.COUNCIL_API_KEY):null;
  for(const sample of cases){
    const coverage={initial:0,after:0};
    const qwen={chat:async(messages,options)=>{
      const input=JSON.parse(messages[1].content);
      const found=input.papers.map((paper,index)=>findTarget(paper.excerpts,index,sample.targets[index]));
      coverage.after=found.filter(Boolean).length;
      if(!input.initial)coverage.initial=coverage.after;
      if(backend)return backend.chat(messages,options);
      const firstRefs=input.papers.map(paper=>paper.excerpts[0].source);
      const scored=input.papers.map((paper,index)=>({
        paper:paper.paper,question:{text:'任务定义',sources:[firstRefs[index]]},method:empty(),dataset:empty(),
        baseline:empty(),metrics:input.initial&&found[index]?{text:'命中人工标注的位置',sources:[found[index].source]}:empty(),limits:empty(),
      }));
      return {finish:'stop',text:JSON.stringify({papers:scored,assessment:{
        verdict:'comparable',text:'刻意提交证据不足的直接可比判断',sources:firstRefs,
      },ideas:[]})};
    }};
    const runtime=researchStudio({store,withProject:key=>store.get('project',key),qwen,notify:()=>{}});
    const comparison=await runtime.paths['research.compare']({projectId,fileIds:files,focus:sample.focus});
    const cited=comparison.papers.filter((paper,index)=>Object.values(paper.cells).some(cell=>cell.refs.some(key=>{
      const chunk=store.get('chunk',key);
      return chunk.page===sample.targets[index].page&&sample.targets[index].pattern.test(chunk.text);
    }))).length;
    results.push({focus:sample.focus,...coverage,targets:sample.targets.length,cited,added:comparison.supplementCount,
      verdict:comparison.assessment.verdict,directComparisonError:comparison.assessment.verdict==='comparable'});
  }
  const totals=results.reduce((sum,result)=>({
    initial:sum.initial+result.initial,after:sum.after+result.after,targets:sum.targets+result.targets,cited:sum.cited+result.cited,
    directComparisonErrors:sum.directComparisonErrors+Number(result.directComparisonError),
  }),{initial:0,after:0,targets:0,cited:0,directComparisonErrors:0});
  console.log(JSON.stringify({mode:live?'loopback-model':'retrieval-fixture',papers:papers.length,totals,results},null,2));
  if(totals.directComparisonErrors||(!live&&(totals.cited!==totals.targets||!results.some(result=>result.after>result.initial))))process.exitCode=1;
}finally{store.close();}
