import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { searchProject, projectSearchRoutes } from '../core/research-search.mjs';
import { researchLibrary } from '../core/literature.mjs';
import { researchStorage } from '../core/research-storage.mjs';
import { Store } from '../core/store.mjs';
import { paperSummaries } from '../core/paper-summary.mjs';
import { ideaWorkbench } from '../core/idea-workbench.mjs';

test('中英术语搜索双向命中，原词排在术语扩展之前',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  try{
    store.put('project',{id:'p',researchGlossary:[{source:'prerequisite relation',target:'先修关系'}]});
    store.put('file',{id:'f',name:'Test paper',projectId:'p'});
    store.put('chunk',{id:'f:1',fileId:'f',projectId:'p',text:'A prerequisite relation model',location:'第 1 页'});
    store.put('chunk',{id:'f:2',fileId:'f',projectId:'p',text:'先修关系模型',location:'第 2 页'});
    const search=query=>searchProject({store,withProject:id=>store.get('project',id)},'p',query);
    const chinese=(await search('先修关系')).paper.rows;
    assert.deepEqual(chinese.map(row=>row.chunkId),['f:2','f:1']);
    assert.equal(chinese[1].alias,'prerequisite relation ↔ 先修关系');
    assert.deepEqual((await search('prerequisite relation')).paper.rows.map(row=>row.chunkId),['f:1','f:2']);
  }finally{store.close();}
});

test('全文索引只更新被修改的论文并感知其他数据库连接的写入',async()=>{
  const folder=await mkdtemp(join(await realpath(tmpdir()),'research-search-index-'));
  const path=join(folder,'project.sqlite'),key=randomBytes(32);
  const store=new Store(path,key),writer=new Store(path,key);
  const projectId='p';
  try{
    store.put('project',{id:projectId});
    for(const id of ['a','b']){
      store.put('file',{id,projectId,name:id});
      store.put('chunk',{id:id+':1',fileId:id,projectId,text:'Ｆ１ 先修关系 ratio \'a\'',location:'第 2 页'});
    }
    const scanned=[];
    const load=store.chunksForFile.bind(store);
    store.chunksForFile=(...args)=>{scanned.push(args[1]);return load(...args);};
    const search=query=>searchProject({store,withProject:id=>store.get('project',id)},projectId,query);
    assert.deepEqual((await search("ratio 'a'")).paper.rows.map(row=>row.chunkId),['a:1','b:1']);
    assert.deepEqual(scanned.splice(0),['a','b']);
    assert.equal((await search('F1')).paper.total,2);
    assert.equal((await search('先修')).paper.total,2);
    assert.deepEqual(scanned,[]);
    writer.put('chunk',{...writer.get('chunk','a:1'),text:'新内容支持限定条件',location:'第 4 页'});
    assert.equal((await search('限定条件')).paper.rows[0].location,'第 4 页');
    assert.deepEqual(scanned.splice(0),['a']);
    assert.deepEqual((await search('先修关系')).paper.rows.map(row=>row.chunkId),['b:1']);
    writer.put('file',{...writer.get('file','b'),deleted:true});
    assert.equal((await search('F1')).paper.total,0);
    writer.put('file',{...writer.get('file','b'),deleted:false});
    assert.equal((await search('F1')).paper.rows[0].chunkId,'b:1');
    writer.eraseProject(projectId);
    writer.put('project',{id:projectId});
    writer.put('file',{id:'b',projectId,name:'恢复后的文献'});
    writer.put('chunk',{id:'b:1',fileId:'b',projectId,text:'恢复后的新正文',location:'第 7 页'});
    assert.equal((await search('F1')).paper.total,0);
    assert.equal((await search('新正文')).paper.rows[0].location,'第 7 页');
  }finally{writer.close();store.close();await rm(folder,{recursive:true,force:true});}
});

test('混合检索保留精确命中，只用本课题同版本向量补充可定位的正文',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const encode=values=>{
    const vector=Buffer.alloc(values.length*4);
    values.forEach((value,i)=>vector.writeFloatLE(value,i*4));
    return vector.toString('base64');
  };
  const version='test-vector-version';
  const target={version,encoded:encode([1,0])};
  let calls=0;
  const routes=projectSearchRoutes({store,withProject:id=>store.get('project',id),currentEmbeddingVersion:()=>version,
    embedQuery:async()=>{calls++;return target;}});
  try{
    for(const id of ['p','q'])store.put('project',{id});
    for(const [id,projectId,text,vector,embeddingVersion,extras] of [
      ['a','p','路径顺序',encode([0,1]),version,{}],
      ['b','p','The model scores an incorrect ordering.',target.encoded,version,{}],
      ['c','p','Old vector.',target.encoded,'old-version',{}],
      ['d','q','Private evidence from another project.',target.encoded,version,{}],
      ['e','p','Unverified image extraction.',target.encoded,version,{vision:true}],
    ]){
      store.put('file',{id,projectId,name:id});
      store.put('chunk',{id:id+':1',fileId:id,projectId,text,embedding:vector,embeddingVersion,location:'第 3 页',...extras});
    }
    const search=hybrid=>routes['research.projectSearch']({projectId:'p',query:'路径顺序',hybrid});
    assert.deepEqual((await search(false)).paper.rows.map(row=>row.chunkId),['a:1']);
    assert.equal(calls,0);
    const mixed=(await search(true)).paper;
    assert.equal(mixed.semanticStatus,'ready');
    assert.deepEqual(mixed.rows.map(row=>row.chunkId),['a:1','b:1']);
    assert.equal(mixed.rows[1].semantic,true);
    assert.equal(mixed.rows[1].location,'第 3 页');
    assert.equal(store.get('chunk',mixed.rows[1].chunkId).text,mixed.rows[1].excerpt);
    target.version='old-version';
    const fallback=(await search(true)).paper;
    assert.equal(fallback.semanticStatus,'unavailable');
    assert.deepEqual(fallback.rows.map(row=>row.chunkId),['a:1']);
  }finally{store.close();}
});

test('阅读卡核实拒绝伪造引文，前提检查保存分篇依据并跟踪后续论文',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='p',original='This experiment fixes the input and compares the two paths.';
  store.put('project',{id:projectId});
  function paper(id,createdAt){
    store.put('file',{id,projectId,extension:'.pdf',name:id,createdAt});
    store.put('chunk',{id:id+':1',fileId:id,projectId,text:original,location:'第 2 页 · 表 1 · 行 1',page:2});
    store.put('paperSummary',{id,projectId,status:'ready',updatedAt:createdAt,card:{topics:[],findings:[{text:'固定输入后比较路径',ref:id+':1'}]},refs:[id+':1']});
  }
  paper('a','2020-01-01');paper('b','2020-01-01');
  store.put('researchIdea',{id:'idea',projectId,title:'路径对照',hypothesis:'路径使用同一输入',updatedAt:'2020-01-01'});
  let quote='A fabricated quote.';
  let notifyImpact;
  const savedImpact=new Promise(resolve=>{notifyImpact=resolve;});
  const deps={store,withProject:id=>store.get('project',id),ready:()=>true,notify:()=>{
    if(store.get('ideaImpact','idea:c')?.status==='ready')notifyImpact();
  },qwen:{chat:async messages=>{
    const input=JSON.parse(messages[1].content);
    let payload;
    if(input.claim)payload={verdict:'部分支持',finding:'仅比较两条路径',dataset:'',baseline:'',metric:'',statistics:'',
      sources:[{ref:'a:1',quote}]};
    else if(input.papers)payload={premise:'两条路径使用同一输入',why:'输入差异会混淆结果',test:'控制输入比较路径',criterion:'路径比较方向变化',
      papers:input.papers.map(row=>({fileId:row.fileId,status:'仅验证相关条件',comment:'实验固定输入',
        sources:[{ref:row.excerpts[0].ref,quote:original}]}))};
    else{
      assert.equal(input.premise,'两条路径使用同一输入');
      payload={kind:'支持',text:'该实验固定输入。',ref:'c:1',quote:original};
    }
    return {text:JSON.stringify(payload)};
  }}};
  const summary=paperSummaries(deps),ideas=ideaWorkbench(deps);
  const payload={projectId,ideaId:'idea'};
  try{
    await assert.rejects(summary.reviewFinding({projectId,fileId:'a',index:0}),/引文与原文不符/);
    assert.equal(store.get('paperSummary','a').findingReviews,undefined);
    quote=original;
    const verified=await summary.reviewFinding({projectId,fileId:'a',index:0});
    assert.deepEqual(store.get('paperSummary','a').findingReviews,[verified]);
    const weakness=await ideas.paths['research.idea.weakness']({...payload,fileIds:['a','b']});
    assert.deepEqual(weakness.papers.map(row=>row.sources[0].ref),['a:1','b:1']);
    await ideas.paths['research.idea.track']({...payload,enabled:true});
    paper('c','2099-01-01');ideas.start(projectId);
    await Promise.race([savedImpact,new Promise((_,reject)=>setTimeout(()=>reject(new Error('等待前提反馈超时')),1000).unref())]);
    ideas.paths['research.idea.impact.review']({...payload,fileId:'c'});
    assert.ok(ideas.paths['research.idea.tools']({projectId}).impacts.some(row=>row.read&&row.weaknessAt===weakness.at));
  }finally{summary.stop();ideas.stop();store.close();}
});

test('AI 准备验证优先使用已关联的正文，保留现有实验方案',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  let calls=0;
  const original='This evaluation holds the dataset constant for both paths.';
  const projectId='p',ideaId='idea';
  const tools=ideaWorkbench({store,withProject:id=>store.get('project',id),ready:()=>true,notify:()=>{},qwen:{chat:async messages=>{
    calls++;
    const input=JSON.parse(messages[1].content);
    assert.deepEqual(input.papers.map(paper=>paper.fileId),['linked']);
    return {text:JSON.stringify({premise:'两条路径使用同一个数据集',why:'换数据集会影响结果',test:'固定数据集只改变路径',criterion:'两条路径的差异能在同一数据集上复现',
      papers:[{fileId:'linked',status:'仅验证相关条件',comment:'数据集保持一致',sources:[{ref:'linked:1',quote:original}]}]})};
  }}});
  try{
    store.put('project',{id:projectId});
    for(const [id,owner,deleted] of [['linked',projectId,false],['other',projectId,false],['deleted',projectId,true],['foreign','another',false]]){
      store.put('file',{id,projectId:owner,name:id,count:1,deleted});
      store.put('chunk',{id:id+':1',fileId:id,projectId:owner,location:'第 2 页',text:original});
    }
    store.put('researchIdea',{id:ideaId,projectId,title:'路径比较',updatedAt:'2026-01-01',source:{type:'papers',fileIds:['linked','deleted','foreign']}});
    const plan={data:'已有数据',control:'现有基线',focus:'原有重点',steps:'原有步骤',metric:'原有指标',threshold:'原有标准',thresholdBasis:'先导实验',result:'手工记录',decision:'继续'};
    await tools.paths['research.idea.plan.save']({ideaId,projectId,plan});
    const prepare=tools.paths['research.idea.verification.prepare'];
    const result=await prepare({ideaId,projectId});
    assert.equal(calls,1);
    assert.equal(result.papers[0].sources[0].ref,'linked:1');
    assert.equal(result.test,'固定数据集只改变路径');
    assert.deepEqual(store.get('ideaWorkbench',ideaId).plan,plan);
    store.put('file',{...store.get('file','linked'),deleted:true});
    store.put('file',{...store.get('file','other'),deleted:true});
    await assert.rejects(async()=>prepare({ideaId,projectId}),/导入含可读原文/);
    assert.equal(calls,1);
  }finally{tools.stop();store.close();}
});

test('长论文可翻到最后一个命中，阅读卡能回到原文，翻页复用同一次课题搜索',async()=>{
  const store=new Store(':memory:',randomBytes(32)),projectId='p';
  const deps={store,withProject:()=>{}};
  try{
    store.put('file',{id:'f',projectId,name:'Long paper',count:83});
    for(let i=1;i<=83;i++)store.put('chunk',{id:'f:'+i,fileId:'f',projectId,text:'baseline '+i,location:'第 '+i+' 页'});
    store.put('paperSummary',{id:'f',projectId,card:{overview:'复现实验',findings:[{text:'最强基线',ref:'f:83'}]}});
    const routes=projectSearchRoutes(deps);
    const run=query=>routes['research.projectSearch']({projectId,query});
    const paper=(await run('BASELINE')).paper;
    assert.equal(paper.total,83);
    assert.equal(paper.rows.length,25);
    const last={projectId,kind:'paper',offset:75,token:paper.token};
    store.remove('chunk','f:82');
    assert.deepEqual(routes['research.projectSearch.page'](last).rows.map(row=>row.chunkId),Array.from({length:8},(_,i)=>'f:'+(76+i)));
    assert.throws(()=>routes['research.projectSearch.page']({...last,projectId:'q'}));
    const card=(await run('基线')).card;
    assert.equal(card.rows[0].chunkId,'f:83');
    assert.match(card.rows[0].location,/主要发现/);
    assert.throws(()=>routes['research.projectSearch.page'](last));
    const matches=researchLibrary(deps)['research.search']({projectId,fileId:'f',query:'baseline'});
    assert.equal(matches.length,82);
    assert.equal(matches.at(-1).position,83);
  }finally{store.close();}
});

test('课题搜索保留原文、讨论轮次和想法入口，缓存清理保留文献与译稿',async()=>{
  const temporary=await realpath(tmpdir());
  const folder=await mkdtemp(join(temporary,'council-storage-qa-'));
  const store=new Store(join(folder,'test.sqlite'),randomBytes(32)),projectId='p';
  store.put('project',{id:projectId,title:'测试课题'});
  for(const [id,owner] of [['paper',projectId],['other','q']]){
    store.put('file',{id,projectId:owner,name:'测试 '+id+'.pdf',extension:'.pdf',hash:'same-fixture'});
    store.original(id,Buffer.from('%PDF-1.7'));
    store.put('chunk',{id:id+':1',projectId:owner,fileId:id,location:'第 2 页',page:2,text:'一种先修关系推断方法'});
  }
  store.put('passage',{id:'paper:1',projectId,fileId:'paper',quote:'先修关系'});
  store.put('researchIdea',{id:'idea',projectId,title:'评估先修关系'});
  store.put('run',{id:'run',projectId,title:'讨论',task:'先修关系',report:'结论讨论先修关系',reviewSeed:{research:true}});
  store.put('pdfTranslation',{id:'paper:2',projectId,blocks:[{edited:true}]});
  store.cachePdfPage(projectId,'paper',2,Buffer.alloc(25_000,2));
  const paths=researchStorage({store,previewMemory:()=>2,clearPreviews:()=>{},reveal:()=>{}});
  try{
    const hits=await searchProject({store,withProject:id=>store.get('project',id)},projectId,'先修关系');
    assert.deepEqual(hits.paper.rows.map(row=>row.chunkId),['paper:1']);
    assert.equal(hits.evidence.rows[0].location,'第 2 页');
    assert.equal(hits.discussion.rows[0].id,'run');
    assert.equal(hits.idea.rows[0].id,'idea');
    const storage=await paths['research.storage']();
    assert.equal(storage.duplicates[0].length,2);
    assert.equal(storage.edited.count,1);
    assert.equal(storage.cache.count,1);
    assert.equal((await paths['research.storage.clear']()).count,1);
    assert.ok(store.original('paper'));
    assert.ok(store.get('pdfTranslation','paper:2'));
    assert.ok(store.get('passage','paper:1'));
    assert.equal((await paths['research.storage']()).cache.count,0);
  }finally{
    store.close();
    if(dirname(folder)===temporary)await rm(folder,{recursive:true,force:true});
  }
});
