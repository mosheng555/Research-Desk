import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Store } from '../core/store.mjs';
import { graphExploration, validateGraphExploration } from '../core/graph-exploration.mjs';

const docs=[
  'Learning path recommendation ranks candidate courses with a graph structure.',
  'Reward models assign path-derived scores for compositional reasoning.',
];
const idea=(over={})=>({title:'候选',factA:'A 用图结构排序候选课程。',factB:'B 用路径信号训练奖励。',
  bridge:'A 的排序能否复用 B 的路径奖励？',firstStep:'固定划分比较开关。',experiment:'固定算法与划分，比较奖励开关。',
  criterion:'若 NDCG 无提升则放弃。',gap:'',search:'',additionalValue:'',strongestCounter:'',recommendWhy:'',
  evidence:[{source:1,quote:docs[0]},{source:2,quote:docs[1]}],...over});

function setup(qwen,{blankSecond=false,embedQuery,currentEmbeddingVersion}={}){
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research';
  store.put('project',{id:projectId});
  docs.forEach((text,index)=>{
    const fileId='file-'+index;
    store.put('file',{id:fileId,projectId,name:fileId,count:index===1&&blankSecond?0:1});
    if(!(index===1&&blankSecond))store.put('chunk',{id:fileId+':1',fileId,projectId,text,location:'第 1 页',page:1});
  });
  const runtime=graphExploration({store,withProject:id=>store.get('project',id),qwen,embedQuery,currentEmbeddingVersion});
  return {store,projectId,runtime};
}
const lookup=store=>type=>({get:key=>store.get(type,key)});

test('辅助字段缺失只隐藏不淘汰；研究重点留空按方向取证',async()=>{
  let seenFocus=null;
  const {store,projectId,runtime}=setup({chat:async messages=>{
    const input=JSON.parse(messages[1].content);
    seenFocus=input.focus;
    return {text:JSON.stringify({ideas:[idea()],reason:''})};
  }});
  try{
    const record=await runtime.paths['research.graph.explore']({projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true});
    assert.equal(seenFocus,'');
    assert.equal(record.schema,'clues-3');
    assert.equal(record.ideas.length,1);
    assert.equal(record.ideas[0].recommendWhy,'');
    const L=lookup(store);
    assert.doesNotThrow(()=>validateGraphExploration(record,L('file'),L('chunk')));
  }finally{runtime.stop();store.close();}
});

test('自动探索为两篇论文同时收集方法、数据、评测和局限，一次生成实际切入点',async()=>{
  const sections=[
    'The architecture includes a scoring component and an explicit graph encoder.',
    'The training dataset contains several hundred sequences from two cohorts.',
    'The ablation uses a fixed baseline and the same measurement protocol.',
    'The limitations include sensitivity to missing observations in a new domain.',
  ];
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async(messages,{schema})=>{
    calls+=1;
    assert.match(messages[0].content,/自动探索/u);
    assert.ok(schema.properties.ideas.items.properties.angle);
    const input=JSON.parse(messages[1].content);
    assert.equal(input.focus,'');
    for(const paper of input.documents){
      assert.ok(paper.excerpts.length<=9);
      for(const section of sections)assert.ok(paper.excerpts.some(({text})=>text.includes(section)));
    }
    const evidence=input.documents.map(paper=>{
      const excerpt=paper.excerpts.find(({text})=>text.includes(sections[2]));
      return {source:excerpt.source,quote:excerpt.text};
    });
    return {text:JSON.stringify({ideas:[idea({evidence,angle:'对照设计'})],reason:''})};
  }});
  try{
    for(const fileId of ['file-0','file-1']){
      for(let index=2;index<=14;index++)store.put('chunk',{id:fileId+':'+index,fileId,projectId,
        text:'Introductory text describes the setting in general terms without concrete findings.',
        location:'第 '+index+' 页',page:index});
      for(const [index,section] of sections.entries())store.put('chunk',{id:fileId+':'+(15+index),fileId,projectId,
        text:section,location:'第 '+(15+index)+' 页',page:15+index});
    }
    const record=await runtime.paths['research.graph.explore']({projectId,fileIds:['file-0','file-1'],mode:'auto',home:true});
    assert.equal(calls,1);
    assert.equal(record.ideas[0].angle,'对照设计');
    assert.equal(record.ideas[0].evidence.length,2);
  }finally{runtime.stop();store.close();}
});

test('自定义问题优先查自己的检索词，空问题不会调用模型',async()=>{
  const text='The annotation budget is measured as researcher time per annotated example.';
  const focus='How does annotation budget change as the task scales?';
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async messages=>{
    calls+=1;
    assert.match(messages[0].content,/自定义问题/u);
    const input=JSON.parse(messages[1].content);
    assert.equal(input.focus,focus);
    const evidence=input.documents.map(paper=>{
      assert.equal(paper.excerpts[0].text,text);
      return {source:paper.excerpts[0].source,quote:paper.excerpts[0].text};
    });
    return {text:JSON.stringify({ideas:[idea({evidence})],reason:''})};
  }});
  try{
    const params={projectId,fileIds:['file-0','file-1'],mode:'custom',home:true};
    await assert.rejects(runtime.paths['research.graph.explore']({...params,focus:'  '}),/请输入想探索的研究问题/u);
    assert.equal(calls,0);
    for(const fileId of params.fileIds)store.put('chunk',{id:fileId+':2',fileId,projectId,text,location:'第 2 页',page:2});
    const record=await runtime.paths['research.graph.explore']({...params,focus:' '+focus+' '});
    assert.equal(record.focus,focus);
    assert.equal(calls,1);
    assert.equal(record.ideas.length,1);
  }finally{runtime.stop();store.close();}
});

test('图谱自定义问题用本地向量补查两篇选中文献中的跨语言证据',async()=>{
  const version='local-vector',buffer=Buffer.alloc(8);
  buffer.writeFloatLE(1);
  const encoded=buffer.toString('base64');
  const clue='Disordered paths received lower rewards when prerequisite edges were enforced.';
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async messages=>{
    const input=JSON.parse(messages[1].content);
    assert.equal(input.documents.length,2);
    assert.ok(input.documents.every(doc=>doc.excerpts[0].text===clue));
    return {text:JSON.stringify({ideas:[],reason:'仍需检验对照组的评价方法。'})};
  }},{currentEmbeddingVersion:()=>version,embedQuery:async()=>{
    calls++;
    return {version,encoded};
  }});
  try{
    const fileIds=['file-0','file-1'];
    for(const fileId of fileIds){
      for(let i=2;i<16;i++)store.put('chunk',{id:fileId+':'+i,fileId,projectId,text:docs[0],location:'第 '+i+' 页'});
      store.put('chunk',{id:fileId+':16',fileId,projectId,text:clue,location:'第 16 页',embedding:encoded,embeddingVersion:version});
    }
    await runtime.paths['research.graph.explore']({projectId,fileIds,mode:'custom',focus:'先修顺序颠倒时的奖励是否下降？',home:true});
    assert.equal(calls,1);
  }finally{runtime.stop();store.close();}
});

test('同篇引文、无效编号或伪造引文都不构成合格双篇候选，且只补救一次',async()=>{
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async messages=>{
    calls+=1;
    const input=JSON.parse(messages[1].content);
    const base=input.documents.map(paper=>({source:paper.excerpts[0].source,quote:paper.excerpts[0].text}));
    return {text:JSON.stringify({ideas:[
      idea({evidence:[base[0],{...base[1],quote:docs[0]}]}),
      idea({evidence:[base[0],base[0]]}),
      idea({evidence:[{source:9,quote:docs[0]},base[1]]}),
    ],reason:''})};
  }});
  try{
    const record=await runtime.paths['research.graph.explore']({projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true});
    assert.equal(calls,2);
    assert.equal(record.repaired,true);
    assert.deepEqual(record.ideas,[]);
    assert.equal(record.dropped.length,6);
    assert.ok(record.dropped.every(entry=>entry.why==='依据未覆盖两篇论文'));
    assert.ok(record.dropped.some(entry=>entry.missingFiles?.includes('file-1')));
    const lookupMap=lookup(store);
    assert.throws(()=>validateGraphExploration({...record,ideas:[idea()]},lookupMap('file'),lookupMap('chunk')),/未覆盖两篇论文|引文与原文不匹配/u);
  }finally{runtime.stop();store.close();}
});

test('缺论文 B 依据触发一次补救并保留已通过候选',async()=>{
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async messages=>{
    calls+=1;
    if(calls===1)return {text:JSON.stringify({ideas:[idea(),idea({evidence:[{source:1,quote:docs[0]}],title:'缺 B 依据'})],reason:''})};
    const input=JSON.parse(messages[1].content);
    assert.equal(input.documents.length,2);
    assert.deepEqual(input.documents[0].excerpts.map(excerpt=>excerpt.source),[1]);
    assert.equal(input.documents[1].excerpts[0].source,2);
    assert.ok(input.documents[1].excerpts.some(excerpt=>excerpt.source>2));
    assert.equal(input.failedCandidates[0].evidence[0].quote,docs[0]);
    assert.match(input.problem,/file-1/u);
    return {text:JSON.stringify({ideas:[idea({bridge:'冷启动课程能否直接复用路径奖励排序？',experiment:'仅替换排序信号为路径奖励，其余固定。'})],reason:''})};
  }});
  try{
    store.put('paperSummary',{id:'file-1',projectId,card:{design:[{text:'原文中的评估设计',ref:'file-1:1'}]}});
    for(let index=2;index<=14;index++)store.put('chunk',{id:'file-1:'+index,fileId:'file-1',projectId,
      text:`Extra experiment ${index} evaluates an independent baseline using paired examples.`,location:'第 '+index+' 页',page:index});
    const record=await runtime.paths['research.graph.explore']({projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true});
    assert.equal(calls,2);
    assert.equal(record.repaired,true);
    assert.equal(record.ideas.length,2);
  }finally{runtime.stop();store.close();}
});

test('补救请求超时仍保存已通过的线索',async()=>{
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async()=>{
    if(++calls===2)throw new Error('补救连接超时');
    return {text:JSON.stringify({ideas:[idea(),idea({firstStep:''})],reason:''})};
  }});
  try{
    const record=await runtime.paths['research.graph.explore']({projectId,fileIds:['file-0','file-1'],mode:'gap',home:true});
    assert.equal(calls,2);
    assert.equal(record.repairFailed,true);
    assert.equal(record.ideas.length,1);
    assert.equal(store.get('graphExploration',record.id).ideas[0].title,'候选');
  }finally{runtime.stop();store.close();}
});

test('结构化协议覆盖引文，截断后可按原证据重试一次',async()=>{
  let calls=0;
  const {store,projectId,runtime}=setup({chat:async(messages,{schema})=>{
    assert.deepEqual(schema.required,Object.keys(schema.properties));
    const candidate=schema.properties.ideas.items;
    assert.deepEqual(candidate.required,Object.keys(candidate.properties));
    assert.ok(candidate.required.includes('evidence'));
    if(++calls===1)return {text:'{"ideas":[',finish:'length'};
    const input=JSON.parse(messages[1].content);
    assert.match(input.problem,/未完整返回/u);
    assert.deepEqual(input.documents.map(doc=>doc.excerpts[0].text),docs);
    return {text:JSON.stringify({ideas:[idea()],reason:''})};
  }});
  try{
    const record=await runtime.paths['research.graph.explore']({projectId,fileIds:['file-0','file-1'],mode:'gap',home:true});
    assert.equal(calls,2);
    assert.equal(record.ideas.length,1);
  }finally{runtime.stop();store.close();}
});

test('正文不可用不调模型，模型异常算执行失败',async()=>{
  let calls=0;
  const blank=setup({chat:async()=>{calls+=1;return {text:JSON.stringify({ideas:[],reason:'x'})};}},{blankSecond:true});
  try{
    const record=await blank.runtime.paths['research.graph.explore']({projectId:blank.projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true});
    assert.equal(record.kind,'unavailable');
    assert.equal(calls,0);
    assert.deepEqual(record.ideas,[]);
    assert.match(record.reason,/file-1/);
    const L=lookup(blank.store);
    assert.doesNotThrow(()=>validateGraphExploration(record,L('file'),L('chunk')));
  }finally{blank.runtime.stop();blank.store.close();}
  const broken=setup({chat:async()=>{calls+=1;throw new Error('连接超时');}});
  try{
    await assert.rejects(broken.runtime.paths['research.graph.explore']({projectId:broken.projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true}),/连接超时/);
  }finally{broken.runtime.stop();broken.store.close();}
});

test('历史恢复区分同条件、旧条件与交换论文对',async()=>{
  const {store,projectId,runtime}=setup({chat:async()=>({text:JSON.stringify({ideas:[idea()],reason:''})})});
  try{
    const record=await runtime.paths['research.graph.explore']({projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'gap',focus:'',home:true});
    const exact=await runtime.paths['research.clues.latest']({projectId,fileIds:['file-0','file-1'],mode:'gap',focus:''});
    assert.equal(exact.record.id,record.id);
    const changed=await runtime.paths['research.clues.latest']({projectId,fileIds:['file-0','file-1'],mode:'gap',focus:'别的重点'});
    assert.equal(changed.record,null);
    assert.equal(changed.latest.id,record.id);
    const swapped=await runtime.paths['research.clues.latest']({projectId,fileIds:['file-1','file-0'],mode:'gap',focus:''});
    assert.equal(swapped.record,null);
    assert.equal(swapped.latest,null);
  }finally{runtime.stop();store.close();}
});

test('同一原文片段中的两个方法不会命中同一对接记录',async()=>{
  const {store,projectId,runtime}=setup({chat:async()=>({text:JSON.stringify({ideas:[idea({
    handoff:{inputs:'课程序列',assumptions:'节点可对齐',conflicts:'顺序的语义不同'},
  })],reason:''})})});
  try{
    store.put('paperSummary',{id:'file-0',projectId,card:{method:[
      {text:'方法一',ref:'file-0:1'},{text:'方法二',ref:'file-0:1'},
    ]}});
    store.put('paperSummary',{id:'file-1',projectId,card:{design:[{text:'实验一',ref:'file-1:1'}]}});
    const fileIds=['file-0','file-1'];
    const [first,second]=runtime.paths['research.graph.methods']({projectId,fileId:fileIds[0],kind:'method'});
    const [design]=runtime.paths['research.graph.methods']({projectId,fileId:fileIds[1],kind:'design'});
    const request={projectId,fileIds,mode:'handoff',focus:'核对输入',home:true};
    const record=await runtime.paths['research.graph.explore']({...request,selection:[first,design]});
    const latest=points=>runtime.paths['research.clues.latest']({...request,methodPoints:points}).record;
    assert.equal(latest([first,design]).id,record.id);
    assert.equal(latest([second,design]),null);
  }finally{runtime.stop();store.close();}
});
