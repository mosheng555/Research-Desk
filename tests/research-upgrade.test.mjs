import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../core/store.mjs';
import { paperGraphData, researchKnowledge } from '../core/research-knowledge.mjs';
import { graphExploration, validateGraphExploration } from '../core/graph-exploration.mjs';
import { researchStudio } from '../core/research-studio.mjs';
import { ideaWorkbench } from '../core/idea-workbench.mjs';
import { researchLibrary } from '../core/literature.mjs';
import { researchWorkflow } from '../core/research-workflow.mjs';
import { Qwen } from '../core/provider.mjs';

test('手动任务在下一个空闲模型名额优先获得执行，已运行任务继续完成',async()=>{
  const model=new Qwen(()=>null);
  const releaseActive=await model.schedule();
  const order=[];
  const background=model.schedule(undefined,true).then(release=>{order.push('后台');release();});
  const manual=model.schedule().then(release=>{order.push('手动');release();});
  assert.deepEqual(order,[]);
  releaseActive();
  await Promise.all([background,manual]);
  assert.deepEqual(order,['手动','后台']);
});

test('图谱更新一篇文献时复用其它文献的关系和依据',()=>{
  const store=new Store(':memory:',randomBytes(32)),projectId='research';
  store.put('project',{id:projectId});
  for(const fileId of ['a','b']){
    store.put('file',{id:fileId,projectId,count:1});
    store.put('chunk',{id:fileId+':1',projectId,fileId,page:1,text:'Knowledge graph for curriculum design.',location:'第 1 页'});
  }
  const load=store.chunksForFile.bind(store), scanned=[];
  store.chunksForFile=(projectId,fileId)=>{scanned.push(fileId);return load(projectId,fileId);};
  const operations=researchKnowledge({store,withProject:id=>store.get('project',id)});
  const graph=()=>operations['research.graph']({projectId});
  try{
    const first=graph();
    assert.deepEqual(graph(),first);
    assert.equal(scanned.length,2);
    store.put('paperSummary',{id:'a',projectId,card:{overview:'新进展',topics:[{label:'自定义主题',ref:'a:1'}]}});
    const updated=graph();
    assert.equal(updated.overviews.a,'新进展');
    assert.deepEqual(updated.topics.find(topic=>topic.label==='自定义主题').fileIds,['a']);
    assert.equal(scanned.at(-1),'a');assert.equal(scanned.length,3);
  }finally{store.close();}
});

test('研究问题切换保留原摘录分组，分析验证逐字证据，简报保存后可追溯出处',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research',fileId='paper',chunkId='paper:1';
  const withProject=id=>store.get('project',id);
  const excerpt='The study\nkept train and test groups separate.';
  store.put('project',{id:projectId,title:'验证课题'});
  store.put('file',{id:fileId,projectId,name:'Read.pdf',count:1});
  store.put('chunk',{id:chunkId,projectId,fileId,text:excerpt,location:'第 2 页'});
  const qwen={chat:async()=>({text:JSON.stringify({
    overview:'本周精读了 GraphRAG 诱导的双知识结构图论文。主要发现：图结构可降低人工标注依赖；自动构建质量仍待核对。',
    papers:[{name:'Read.pdf',detail:'详细讲述：该文提出双层知识结构图构建方法，用图检索增强把结构化知识融入推荐过程。',quotes:[{quote:excerpt,location:'第 2 页'}]}],
    discussion:['双层图的自动构建对底层模型抽取质量的依赖程度如何？'],
    plan:['在 Dataset3 上跑最小对照实验，并记录停止条件。'],
  })})};
  const workflow=researchWorkflow({store,withProject,qwen,ready:()=>true,saveFile:(_name,data)=>data.toString()});
  const library=researchLibrary({store,withProject});
  const request=(op,payload={})=>(workflow[op]??library[op])({projectId,fileId,chunkId,...payload});
  try{
    request('research.evidence.collect',{quote:excerpt});
    const saved=request('research.library').evidence[0];
    assert.equal(saved.quote,excerpt);
    const draft=await request('research.brief.build',{papers:[fileId],evidence:[chunkId],ideas:[]});
    assert.match(draft.fields.overview,/GraphRAG/);
    assert.match(draft.fields.papers,/Read\.pdf/);
    assert.match(draft.fields.papers,/第 2 页/);
    assert.match(draft.fields.open,/抽取质量/);
    assert.match(draft.fields.plan,/Dataset3/);
    assert.equal(draft.sources[0].ref,chunkId);
    assert.deepEqual(draft.selection,{papers:[fileId],evidence:[chunkId],ideas:[]});
    request('research.brief.save',{draft:{...draft,selection:undefined}});
    assert.deepEqual(request('research.brief.options').draft.selection.papers,[fileId]);
    assert.throws(()=>request('research.brief.save',{draft}),/已更新/);
    assert.doesNotMatch(request('research.brief.export'),/原文依据/);
    assert.match(request('research.brief.export',{includeSources:true}),/Read\.pdf · 第 2 页/);
  }finally{store.close();}
});

test('查新区分题录与摘要，拒绝伪造引文并保留部分检索失败',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research',ideaId='idea';
  store.put('project',{id:projectId});
  store.put('researchIdea',{id:ideaId,projectId,title:'测试想法',hypothesis:'自动图谱改善学习路径',updatedAt:'2026-11-01'});
  const doi='10.1234/close';
  const remote={doi,title:'A similar paper',versions:[doi],abstract:'An exact abstract about learning paths.'};
  const discover=async()=>({candidates:[remote,{doi:'10.1234/title',versions:['10.1234/title'],title:'Title only'}]});
  const fetchImpl=async url=>url.pathname.endsWith('/references')?{ok:false,status:429}:{
    ok:true,json:async()=>({data:[{citingPaper:{title:'A later paper',externalIds:{DOI:'10.1234/later'}}}]})
  };
  const qwen={chat:async messages=>{
    const {papers}=JSON.parse(messages[1].content);
    assert.deepEqual(papers.map(paper=>paper.level),['摘要']);
    return {text:JSON.stringify({rows:[{index:0,kind:'高度重合',ref:'abstract',quote:'A fabricated quote not in the abstract.',work:'伪造判断'}]})};
  }};
  const tools=ideaWorkbench({store,qwen,withProject:key=>store.get('project',key),online:()=>true,ready:()=>true,
    notify:()=>{},openLink:()=>{},discover,fetchImpl});
  try{
    const result=await tools.paths['research.idea.check']({projectId,ideaId,query:'learning paths',seed:doi,external:true});
    assert.equal(result.rows.length,3);
    assert.deepEqual(result.rows.map(row=>row.level),['摘要','题录','题录']);
    assert.ok(result.rows.every(row=>row.kind==='待核对'&&!row.quote));
    assert.match(result.warnings[0],/429/);
    assert.ok(result.scope.some(value=>value.includes('后续引用')));
    assert.deepEqual(store.get('ideaWorkbench',ideaId).check,result);
  }finally{tools.stop();store.close();}
});

test('离线查新仅对确认的检索词和 DOI 授权一次',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research',ideaId='idea';
  store.put('project',{id:projectId});
  store.put('researchIdea',{id:ideaId,projectId,title:'测试想法',updatedAt:'2026-11-01'});
  let approved=false,requests=0,unavailable=false;
  const tools=ideaWorkbench({store,withProject:key=>store.get('project',key),ready:()=>true,
    notify:()=>{},approveExternal:async scope=>{
      assert.deepEqual(scope,{query:'learning paths',seed:'10.1234/seed'});
      return approved;
    },discover:async()=>{requests++;if(unavailable)throw new Error('Crossref unavailable');return {candidates:[]};},fetchImpl:async()=>({ok:true,json:async()=>({data:[]})})});
  const data={projectId,ideaId,query:'learning paths',seed:'https://doi.org/10.1234/SEED',external:true};
  const authorize=tools.paths['research.idea.check.authorize'];
  const check=tools.paths['research.idea.check'];
  try{
    assert.equal(await authorize(data),null);
    await assert.rejects(check(data),/重新勾选/);
    approved=true;
    const authorization=await authorize(data);
    await assert.rejects(check({...data,authorization,query:'another topic'}),/重新勾选/);
    await assert.rejects(check({...data,authorization,seed:'10.1234/different'}),/重新勾选/);
    assert.equal(requests,0);
    assert.equal((await check({...data,authorization})).scope.length,4);
    await assert.rejects(check({...data,authorization}),/重新勾选/);
    assert.equal((await check({...data,external:false,seed:''})).scope.length,1);
    assert.equal(requests,1);
    unavailable=true;
    const nextGrant=await authorize(data);
    const partial=await check({...data,authorization:nextGrant});
    assert.ok(partial.scope.some(item=>item.startsWith('课题库')));
    assert.match(partial.warnings[0],/Crossref unavailable/);
    assert.equal(requests,2);
  }finally{tools.stop();store.close();}
});

test('旧阅读卡也可从开篇原文找到共同主题，单篇方向保留独立节点',()=>{
  const files=[{id:'paths'},{id:'reasoning'},{id:'deleted',deleted:true}];
  const chunks=[
    {id:'paths:1',fileId:'paths',page:1,location:'第 1 页',text:'GraphRAG-induced dual knowledge structure graphs for personalized learning path recommendation'},
    {id:'reasoning:1',fileId:'reasoning',page:1,location:'第 1 页',text:'Knowledge Graphs are Implicit Reward Models: Path-Derived Signals Enable Compositional Reasoning'},
    {id:'deleted:1',fileId:'deleted',page:1,location:'第 1 页',text:'Knowledge graphs'},
  ];
  const summaries=new Map([['reasoning',{card:{overview:'研究关注奖励模型与组合推理。',topics:[
    {label:'Compositional Reasoning',ref:'reasoning:1'},
    {label:'无对应原文的主题',ref:'paths:1'},
  ]}}]]);
  const graph=paperGraphData(files,chunks,summaries,[]);
  const shared=graph.topics.find(topic=>topic.label==='知识图与知识结构');
  assert.deepEqual(shared.fileIds,['paths','reasoning']);
  assert.deepEqual(shared.links.map(link=>link.ref),['paths:1','reasoning:1']);
  assert.deepEqual(graph.topics.find(topic=>topic.label==='学习路径推荐').fileIds,['paths']);
  assert.equal(graph.topics.filter(topic=>topic.label==='组合推理').length,1);
  assert.equal(graph.topics.some(topic=>topic.label==='无对应原文的主题'),false);
});

test('跨主题探索要求跨论文逐字依据，保存的想法保留探索记录',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research';
  store.put('project',{id:projectId});
  const docs=[
    'Learning path recommendation ranks candidate courses with a graph structure.',
    'Reward models assign path-derived scores for compositional reasoning.',
  ];
  for(const [index,text] of docs.entries()){
    const fileId='file-'+index;
    store.put('file',{id:fileId,name:fileId,projectId,count:1});
    store.put('chunk',{id:fileId+':1',fileId,projectId,text,location:'第 1 页',page:1});
  }
  const qwen={chat:async messages=>{
    const input=JSON.parse(messages[1].content);
    const combine=messages[0].content.startsWith('根据两篇论文原文分析可结合的方法');
    if(!combine)assert.ok(input.labels[0].startsWith('论文 A')||input.labels[0].includes('学习路径推荐'));
    if(input.focus==='明确缺口')return {text:JSON.stringify({ideas:[],reason:'缺少候选路径使用的边类型。'})};
    const evidence=input.documents.map(paper=>({source:paper.excerpts[0].source,quote:paper.excerpts[0].text}));
    const item={title:'路径奖励迁移',basis:'两篇均能提供路径排序相关机制。',hypothesis:'路径奖励改善新课排序。',gap:'需确认是否已有跨课程实验。',
      experiment:'固定算法与数据划分，比较奖励开关。',criterion:'若 NDCG 无提升则放弃假设。',search:'reward model learning path cross course',evidence,
      factA:'论文 A 用图结构给候选课程排序。',factB:'论文 B 用路径派生信号训练奖励模型。',
      bridge:'把 B 的路径奖励接入 A 的排序步骤，应能改善新课排序。',firstStep:'固定算法与划分，比较奖励开关下的 NDCG。',
      additionalValue:'仅当候选课程跨课程分布时奖励可能额外有用。',strongestCounter:'先检查简单先修规则是否已足够。',
      recommendWhy:'双篇依据清楚且现成数据可初步检验。',
      interface:{aOutputs:'候选课程排序',bNeeds:'可评价的路径信号',missing:'排序结果到奖励输入的映射条件'}};
    if(combine){
      if(input.documents[0].selected)assert.deepEqual(input.documents.map(paper=>paper.selected),['知识图排序','路径奖励']);
      else assert.equal(input.comparisonContext,'实验任务不同');
      const handoff={inputs:'用第二篇的路径奖励给第一篇的候选课程评分。',assumptions:'路径节点和边的语义可映射。',conflicts:'相似边可能被当作先修边。'};
      const sources=input.focus==='错误原文'?[evidence[0],{...evidence[1],quote:'伪造的跨论文引文不可展示'}]:evidence;
      return {text:JSON.stringify({ideas:[{...item,handoff,evidence:sources}],reason:''})};
    }
    return {text:JSON.stringify({ideas:[item,{...item,evidence:[evidence[0],{...evidence[1],quote:'这一段是编造的英文原句'}]}]})};
  }};
  const withProject=id=>store.get('project',id);
  const runtime=graphExploration({store,withProject,qwen});
  const studio=researchStudio({store,withProject,qwen,notify:()=>{}});
  try{
    const params={projectId,mode:'transfer',topicIds:['学习路径推荐','奖励模型'],fileIds:['file-0','file-1']};
    await assert.rejects(runtime.paths['research.graph.explore']({...params,topicIds:['奖励模型']}),/对应连线/);
    const result=await runtime.paths['research.graph.explore'](params);
    assert.equal(result.ideas.length,1);
    assert.deepEqual(result.ideas[0].evidence.map(item=>item.quote),docs);
    assert.equal(runtime.paths['research.graph.explorations']({projectId})[0].id,result.id);
    const lookup=type=>({get:key=>store.get(type,key)});
    assert.doesNotThrow(()=>validateGraphExploration(result,lookup('file'),lookup('chunk')));
    const save=studio.paths['research.idea.save'];
    const data={projectId,...result.ideas[0],basis:result.ideas[0].bridge,hypothesis:result.ideas[0].bridge,status:'待探索',source:{type:'graph',id:result.id,suggestion:0}};
    assert.equal(save(data).id,save(data).id);
    assert.equal(save(data).source.id,result.id);
    store.put('paperComparison',{id:'saved',projectId,assessment:{text:'实验任务不同'},
      papers:params.fileIds.map(fileId=>({fileId,cells:{method:{refs:[fileId+':1']},dataset:{refs:[]}}}))});
    const combination={projectId,mode:'combine',fileIds:params.fileIds,comparisonId:'saved'};
    await assert.rejects(runtime.paths['research.graph.explore']({...combination,comparisonId:'wrong'}),/对比记录/);
    const connected=await runtime.paths['research.graph.explore'](combination);
    assert.equal(connected.comparisonId,'saved');
    assert.deepEqual(connected.ideas[0].evidence.map(item=>item.quote),docs);
    assert.match(connected.ideas[0].handoff.inputs,/候选课程评分/);
    assert.notEqual(runtime.paths['research.graph.explorations']({projectId})[0].id,connected.id);
    assert.equal(runtime.paths['research.combination.history']({projectId})[0].id,connected.id);
    const invalid=await runtime.paths['research.graph.explore']({...combination,focus:'错误原文'});
    assert.deepEqual(invalid.ideas,[]);
    assert.match(invalid.reason,/原文依据/);
    const missing=await runtime.paths['research.graph.explore']({...combination,focus:'明确缺口'});
    assert.equal(missing.reason,'缺少候选路径使用的边类型。');
    const selection=params.fileIds.map((fileId,index)=>({label:['知识图排序','路径奖励'][index],ref:fileId+':1',quote:docs[index]}));
    const exact={projectId,mode:'combine',fileIds:params.fileIds,selection};
    await assert.rejects(runtime.paths['research.graph.explore']({...exact,selection:[selection[1],selection[0]]}),/对应原文/);
    assert.deepEqual((await runtime.paths['research.graph.explore'](exact)).methodRefs,selection.map(item=>item.ref));
  }finally{runtime.stop();studio.stop();store.close();}
});

test('图谱分支按用途、方法和实验核对各级引句，保留仅提及的论文',async()=>{
  const store=new Store(':memory:',randomBytes(32)),projectId='research',fileId='paper';
  const method='We use reinforcement learning to rank candidate courses.';
  const experiment='Removing the path reward reduced NDCG from 0.53 to 0.48.';
  store.put('project',{id:projectId});
  store.put('file',{id:fileId,projectId,name:'Paths.pdf',count:2});
  store.put('chunk',{id:'paper:1',fileId,projectId,text:method,page:1,location:'第 1 页'});
  store.put('chunk',{id:'paper:2',fileId,projectId,text:experiment,page:6,location:'第 6 页 · 表 2'});
  const source={ref:'paper:1',quote:method};
  const parent={label:'路径排序',detail:'按课程路径排序。',source};
  const measure={label:'移除路径奖励',detail:'删除奖励并重新评估。',control:'无路径奖励',metric:'NDCG',result:'从 0.53 降至 0.48',
    source:{ref:'paper:2',quote:experiment}};
  let uses=[{...parent,methods:[{...parent,label:'路径奖励',experiments:[measure,{...measure,source:{...measure.source,quote:'A fabricated result from another paper.'}}]}]}];
  const runtime=graphExploration({store,withProject:key=>store.get('project',key),qwen:{chat:async messages=>{
    const {topic,excerpts}=JSON.parse(messages[1].content);
    assert.equal(topic,'强化学习');
    assert.ok(excerpts.some(item=>item.ref==='paper:2'));
    return {text:JSON.stringify({uses})};
  }}});
  const branch=()=>runtime.paths['research.graph.branch']({projectId,fileId,topicId:'强化学习'});
  try{
    const first=await branch();
    const [verified]=first.uses[0].methods[0].experiments;
    assert.equal(verified.location,'第 6 页 · 表 2');
    assert.equal(verified.result,'从 0.53 降至 0.48');
    assert.equal(first.uses[0].methods[0].experiments.length,1);
    uses=[];
    const mentioned=await branch();
    assert.deepEqual(mentioned.uses,[]);
    assert.equal(mentioned.fallback[0].relation,'开篇原文提及');
  }finally{runtime.stop();store.close();}
});

test('新文献线索可定位、可标记已读，主张关系保留原文和实验条件',()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research';
  store.put('project',{id:projectId});
  store.put('researchIdea',{id:'idea',projectId,title:'GraphRAG 课程迁移泛化表现',createdAt:'2025-01-01'});
  store.put('file',{id:'file',projectId,name:'GraphRAG transfer',createdAt:'2025-02-01'});
  store.put('chunk',{id:'file:1',projectId,fileId:'file',text:'The test set used a different course.'});
  store.put('paperSummary',{id:'file',projectId,status:'ready',card:{
    findings:[{text:'GraphRAG 在课程迁移场景评估了泛化表现',ref:'file:1'}],method:[],topics:[],
  }});
  const paths=researchKnowledge({store,withProject:id=>store.get('project',id)});
  const call=(name,data={})=>paths['research.'+name]({projectId,...data});
  try{
    assert.equal(call('knowledge').signals[0].ref,'file:1');
    const claim=call('claim.save',{title:'表现适用于其他课程'});
    assert.throws(()=>call('claim.save',{claimId:claim.id,relation:'限定条件',ref:'file:1'}),/适用条件/);
    call('claim.save',{claimId:claim.id,relation:'限定条件',ref:'file:1',condition:'测试课程不同'});
    assert.equal(call('knowledge').claims[0].links[0].condition,'测试课程不同');
    call('signal.dismiss',{ideaId:'idea',fileId:'file'});
    assert.deepEqual(call('knowledge').signals,[]);
    assert.equal(call('knowledge').claims[0].links.length,1);
  }finally{store.close();}
});
