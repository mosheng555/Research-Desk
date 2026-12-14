import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Store } from '../core/store.mjs';
import { discussionHistory, discussionThreads, researchLibrary, validateResearchRecord } from '../core/literature.mjs';
import { discussionText } from '../core/citations.mjs';
import { reportDocxBlocks, reportHtml, researchMarkdown } from '../core/reports.mjs';
import { Meetings } from '../core/meeting.mjs';
import { rolePresets } from '../core/workflows.mjs';
import { projectSearchRoutes } from '../core/research-search.mjs';
import { validateIdea } from '../core/research-studio.mjs';

test('整场讨论移除、恢复和永久删除保留论文与已保存想法的出处',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const withProject=id=>store.get('project',id);
  const qwen={};
  const engine=new Meetings(store,qwen,()=>{});
  const actions=researchLibrary({store,withProject,qwen,engine,roles:rolePresets.find(role=>role.id==='research').roles});
  const search=projectSearchRoutes({store,withProject})['research.projectSearch'];
  try{
    const projectId='research';
    store.put('project',{id:projectId,title:'实验课题'});
    const file=store.put('file',{id:'paper',projectId,name:'技术报告',count:1});
    const chunk=store.put('chunk',{id:'paper:1',fileId:file.id,projectId,text:'This experiment compares the original policy with a revised policy.',location:'第 1 页'});
    const input={projectId,fileIds:[file.id],question:'核对排序检验的结果'};
    const root=await actions['research.discuss']({...input,quick:true});
    store.put('run',{...store.get('run',root.id),status:'completed',report:'已核对排序检验。'});
    const next=await actions['research.discuss']({...input,parentId:root.id,question:'还需要什么对照'});
    const unrelated=await actions['research.discuss']({...input,quick:true});
    const idea=store.put('researchIdea',{id:'idea',projectId,title:'保留研究假设',basis:'有对照',hypothesis:'结果可以复现',experiment:'复跑对照组',criterion:'方向一致',
      status:'待探索',createdAt:root.createdAt,updatedAt:root.createdAt,source:{type:'discussion',id:root.id}});
    const manage=(action,threadIds=[root.id])=>actions['research.discussion.manage']({projectId,threadIds,action});
    assert.equal(discussionThreads(store.list('run',projectId)).find(thread=>thread.id===root.id).rounds,2);
    await manage('trash',[root.id,unrelated.id]);
    assert.ok(store.get('run',next.id).researchTrashedAt);
    assert.throws(()=>engine.resume(next.id),/回收站/);
    await assert.rejects(actions['research.discuss']({...input,restartId:root.id}),/不可用/);
    assert.equal((await search({projectId,query:'排序检验'})).discussion.total,0);
    await manage('restore');
    assert.equal(discussionHistory(store,store.get('run',next.id))[0].id,root.id);
    const restarted=await actions['research.discuss']({...input,restartId:root.id});
    assert.equal(discussionHistory(store,store.get('run',restarted.id)).length,0);
    await manage('trash');
    await manage('delete');
    assert.equal(store.get('run',next.id),null);
    assert.deepEqual(store.list('event',projectId).map(event=>event.runId).sort(),[restarted.id,unrelated.id].sort());
    const retained=store.get('researchIdea',idea.id);
    assert.deepEqual(retained.source,{type:'papers',fileIds:[file.id],refs:[chunk.id]});
    assert.doesNotThrow(()=>validateIdea(retained,null,null,null,new Map([[chunk.id,chunk]]),new Map([[file.id,file]])));
    assert.equal(store.get('chunk',chunk.id).text,chunk.text);
  }finally{store.close();}
});

test('删除文献清除原文、阅读卡、译稿、摘录与分块，保留其他文献',()=>{
  const store=new Store(':memory:',randomBytes(32));
  const withProject=id=>store.get('project',id);
  const engine=new Meetings(store,{},()=>{});
  const actions=researchLibrary({store,withProject,qwen:{},engine,roles:rolePresets.find(role=>role.id==='research').roles});
  try{
    const projectId='delete-case';
    store.put('project',{id:projectId,title:'删除课题'});
    for(const id of ['keep','drop']){
      store.put('file',{id,projectId,name:'论文 '+id,extension:'.pdf',count:2});
      store.original(id,Buffer.from('%PDF-1.7 fixture '+id));
      store.put('chunk',{id:id+':1',fileId:id,projectId,text:'fragment '+id,location:'第 1 页'});
      store.put('paper',{id,fileId:id,projectId,status:'在读',position:1});
      store.put('paperSummary',{id,projectId,status:'ready'});
      store.put('passage',{id:id+':1',fileId:id,projectId,quote:'fragment '+id,relation:'涉及'});
      store.put('pdfTranslation',{id:id+':1',fileId:id,projectId});
      store.put('pdfTranslationReview',{id:id+':1',fileId:id,projectId});
      store.put('pdfTranslationJob',{id,projectId});
    }
    assert.equal(actions['file.delete']({projectId,id:'drop'}),true);
    assert.ok(!store.get('chunk','drop:1'));
    assert.ok(!store.get('paper','drop'));
    assert.ok(!store.get('paperSummary','drop'));
    assert.ok(!store.get('passage','drop:1'));
    assert.ok(!store.get('pdfTranslation','drop:1'));
    assert.ok(!store.get('pdfTranslationReview','drop:1'));
    assert.ok(!store.get('pdfTranslationJob','drop'));
    assert.equal(store.original('drop'),null);
    const tomb=store.get('file','drop');
    assert.equal(tomb.deleted,true);
    assert.equal(tomb.count,0);
    assert.ok(store.original('keep'));
    assert.equal(store.get('chunk','keep:1').text,'fragment keep');
    assert.ok(store.get('pdfTranslationJob','keep'));
    assert.ok(store.get('paper','keep'));
    store.put('run',{id:'busy-run',projectId,fileIds:['keep'],status:'running'});
    engine.active.set('busy-run',{});
    try{assert.throws(()=>actions['file.delete']({projectId,id:'keep'}),/运行中会议/);}
    finally{engine.active.delete('busy-run');}
    assert.throws(()=>actions['file.delete']({projectId,id:'ghost'}),/材料不存在/);
  }finally{store.close();}
});

test('讨论报告导出保留阶段表、数值和正文',()=>{
  const run={title:'训练流程',task:'训练分几个阶段？',status:'completed',fileIds:[],report:[
    '训练分两个阶段。',
    '',
    '| 阶段 | 上下文（tokens） |',
    '| --- | ---: |',
    '| 基础训练 | 4096 [2] |',
    '| 长上下文训练 | 32768 |',
    '',
    '扩展窗口时再进行训练。',
  ].join('\n')};
  const markdown=researchMarkdown(run,[],[]);
  const html=reportHtml(markdown);
  assert.match(html,/<table>.*<tbody>.*<td style="text-align:right">4096<\/td>.*<\/table><p>扩展窗口时再进行训练。<\/p>/);
  const table=reportDocxBlocks(markdown).find(block=>block.type==='table');
  assert.deepEqual(table.rows[1][1],[{type:'text',text:'32768'}]);
  assert.doesNotMatch(markdown,/\[2\]/);
});

test('训练过程讨论按章节读取英文正文，保留阶段归属并执行文献范围限制',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  try {
    const project=store.put('project',{id:'topic',title:'训练'});
    const file=store.put('file',{id:'paper',projectId:project.id,name:'Technical report',count:10});
    const bodies=[
      'The initial corpus contains twenty billion tokens from documents and code. Each sample is deduplicated before the initial training pass.',
      'Our annotators verify worked solutions before the first supervised pass. The training samples pair each prompt with a validated reasoning trajectory.',
      'Correct mathematical answers receive an outcome reward. Generated programs are scored using the number of test cases they pass in a sandbox.',
      'A second supervised pass mixes general instruction following with examples of tool use and conversational question answering.',
      'The final policy learns from domain-specific evaluators. A trained reward model scores creative writing and a verifier checks structured responses.',
    ];
    const headings=['2\nPre-training','3.1.1\nReasoning-oriented SFT','3.1.2\nReasoning-oriented RL','3.2.1\nAll-Scenarios SFT','3.2.2\nAll-Scenarios RL'];
    for(const [i,body] of bodies.entries()){
      for(const [offset,text] of [headings[i],body].entries())store.put('chunk',{
        id:file.id+':'+(2*i+offset),projectId:project.id,fileId:file.id,text,page:i+2,location:'第 '+(i+2)+' 页',
      });
    }
    const engine=new Meetings(store,{},()=>{});
    const actions=researchLibrary({store,withProject:()=>project,qwen:{},engine,roles:rolePresets.find(r=>r.id==='research').roles});
    const run=await actions['research.discuss']({projectId:project.id,fileIds:[file.id],question:'这个模型是怎么训练出来的？请把具体过程描述一下'});
    const excerpts=await engine.context(run,run.roles[0],'训练');
    assert.deepEqual(excerpts.map(p=>p.text),bodies);
    assert.match(excerpts.at(-1).location,/3\.2\.2 All-Scenarios RL/);
    assert.deepEqual(await engine.context(run,{...run.roles[0],fileIds:[]},'训练'),[]);
    store.put('file',{...file,deleted:true});
    assert.deepEqual(await engine.context(run,run.roles[0],'训练'),[]);
  }finally{store.close();}
});

test('科研摘录绑定原文和课题；翻译合并并发并保留编辑；评审携带选中的文献',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  try {
    for (const id of ['a','b']) store.put('project',{id,title:id});
    const file=store.put('file',{id:'paper-a',name:'Paper A',count:3,projectId:'a'});
    const chunk=store.put('chunk',{id:'paper-a:1',fileId:file.id,text:'A comparison of two samples.',location:'p. 1',projectId:'a'});
    const data={projectId:'a',fileId:file.id,chunkId:chunk.id};
    let calls=0,finish;
    const qwen={chat:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}};
    const engine=new Meetings(store,qwen,()=>{});
    const actions=researchLibrary({store,withProject:id=>store.get('project',id),qwen,engine,roles:rolePresets.find(r=>r.id==='research').roles,saveFile:(_name,bytes)=>bytes.toString()});
    assert.throws(()=>actions['research.read']({...data,projectId:'b'}));
    assert.equal(actions['research.paper']({...data,position:2,status:'在读'}).position,2);
    const pending=[actions['research.translate'](data),actions['research.translate'](data)];
    const note={...data,quote:'two samples',note:'对照样本',topic:'方法',relation:'涉及'};
    const partial={...note,quote:'two sa',note:'草稿'};
    actions['research.draft'](partial);
    assert.equal(actions['research.read'](data).record.draft.note,'草稿');
    assert.deepEqual(actions['research.library'](data).evidence,[]);
    assert.throws(()=>actions['research.note']({...note,quote:'absent'}));
    actions['research.note'](note);
    assert.equal(actions['research.read'](data).record.draft,undefined);
    finish({text:'两组样本的比较。',finish:'stop'});
    await Promise.all(pending);
    assert.equal(await actions['research.translate'](data),'两组样本的比较。');
    assert.equal(calls,1);
    const evidence=actions['research.library'](data).evidence;
    assert.equal(evidence[0].note,'对照样本');
    assert.throws(()=>validateResearchRecord('passage',{...evidence[0],fileId:'other'},file,chunk));
    assert.match(actions['research.export'](data),/two samples/);
    const run=await actions['research.discuss']({...data,chunkIds:[chunk.id],question:'研究比较了什么？'});
    assert.equal(run.reviewSeed.pins[0].quote,note.quote);
    assert.ok(run.flow.nodes.some(n=>n.type==='discussion'));
    assert.ok((await engine.context(run,run.roles[0],'comparison')).some(c=>c.id===chunk.id&&c.text===note.quote));
    assert.deepEqual(actions['research.library']({projectId:'b'}).evidence,[]);
    await assert.rejects(actions['research.discuss']({projectId:'a',parentId:run.id,fileIds:[file.id],question:'继续'}),/尚未结束|还未结束/);
    const saved=store.get('run',run.id);
    saved.status='completed';
    saved.report='## 结论\n\n授权资料 [1] 至 [:14] 指的是两个样本。表 1 【2–4】确认了差异。\n\n## 参考文献\n第一项\n第二项';
    store.put('run',saved);
    const child=await actions['research.discuss']({projectId:'a',parentId:run.id,fileIds:[file.id],question:'可复现吗？'});
    assert.equal(child.reviewSeed.researchThreadId,run.id);
    assert.deepEqual(child.flow.nodes.map(node=>node.type),['report']);
    assert.doesNotMatch(child.task,/两个样本/);
    const history=discussionHistory(store,child);
    assert.match(history[0].answer,/两个样本/);
    assert.doesNotMatch(history[0].answer,/\[:14\]|参考文献|第二项/);
    assert.deepEqual(history.map(item=>item.question),['研究比较了什么？']);
    assert.match(researchMarkdown(child,[file],history),/第 2 轮/);
    await assert.rejects(actions['research.discuss']({projectId:'a',parentId:run.id,fileIds:[file.id],question:'分叉'}),/已有更新/);
    assert.equal(discussionText('表 1 [2] 可复现，置信区间 $[1,2]$ 保留。'),'表 1 可复现，置信区间 $[1,2]$ 保留。');

  }finally{store.close();}
});

test('文献整理保留阅读位置，跨课题或非法更新整批回滚',()=>{
  const store=new Store(':memory:',randomBytes(32));
  try {
    for(const id of ['a','b','c'])store.put('file',{id,count:3,projectId:id==='c'?'other':'p'});
    const actions=researchLibrary({store,withProject:()=>{}});
    const batch=(fileIds,action,value)=>actions['research.paper.batch']({projectId:'p',fileIds,action,value});
    actions['research.paper']({projectId:'p',fileId:'a',position:2});
    batch(['a','b'],'favorite',true);
    batch(['a','b'],'addTag','综述');
    batch(['a','a'],'addTag','综述');
    assert.throws(()=>batch(['a','c'],'status','已读'));
    assert.throws(()=>batch(['a'],'favorite','yes'));
    assert.throws(()=>batch(['a'],'addTag','  '));
    assert.throws(()=>batch(['a'],'addTag','x'.repeat(33)));
    assert.equal(store.get('paper','a').status,'在读');
    assert.deepEqual(store.get('paper','a').tags,['综述']);
    batch(['a','b'],'status','已读');
    batch(['a'],'removeTag','综述');
    assert.equal(store.get('paper','a').position,2);
    assert.equal(store.get('paper','a').favorite,true);
    assert.deepEqual(store.get('paper','a').tags,[]);
    assert.deepEqual(store.get('paper','b').tags,['综述']);
  }finally{store.close();}
});

test('阅读卡兼容数字字符串和方括号编号，拒绝缺失和歧义来源',async()=>{
  const {structureSummary}=await import('../core/paper-summary.mjs');
  const selected=[{number:3,chunk:{id:'file:3'},text:'verifiable sentence'}];
  const input={overview:'结果',question:[],method:[],limits:[],design:[],metrics:[],reproduce:[],followup:[],topics:[]};
  const card=source=>structureSummary(JSON.stringify({...input,findings:[{text:'result',source,quote:'verifiable sentence'}]}),selected);
  for(const value of [3,'3','[3]'])assert.equal(card(value).findings[0].ref,'file:3');
  for(const value of [0,'[9]','3,4',null,'3.0','3]'])assert.throws(()=>card(value),/缺少能定位/);
});

test('阅读卡来源编号错指时按引句和数值指标重定位，核不上则不挂来源',async()=>{
  const {structureSummary}=await import('../core/paper-summary.mjs');
  const fragment=(number,id,text)=>({number,chunk:{id,text},text});
  const selected=[
    fragment(1,'file:1','GraphRAG induced dual knowledge structure graphs for personalized learning path recommendation. Abstract text.'),
    fragment(7,'file:7','The ablation removes the S-agent module and accuracy drops to 0.2758 from 0.3589 on the benchmark.'),
    fragment(9,'file:9','The full model gets 93.49 and improves 12.3% over the baseline.'),
  ];
  const input={overview:'结果',question:[],method:[],limits:[],design:[],metrics:[],reproduce:[],followup:[],topics:[]};
  const card=findings=>structureSummary(JSON.stringify({...input,findings}),selected);
  const quoted=card([{text:'移除模块后准确率下降',source:1,quote:'removes the S-agent module'}]);
  assert.equal(quoted.findings[0].ref,'file:7');
  assert.equal(quoted.findings[0].quote,'removes the S-agent module');
  const metrics=card([{text:'准确率从 0.3589 降至 0.2758',source:1,quote:''}]);
  assert.equal(metrics.findings[0].ref,'file:7');
  const term=card([{text:'去除 S-agent 后性能下降',source:1,quote:''}]);
  assert.equal(term.findings[0].ref,'file:7');
  const mixed=card([
    {text:'达到 0.9999',source:1,quote:''},
    {text:'baseline 93.49',source:9,quote:''},
  ]);
  assert.equal(mixed.findings[0].ref,null);
  assert.equal(mixed.findings[1].ref,'file:9');
  const correct=card([{text:'baseline 93.49',source:9,quote:''}]);
  assert.equal(correct.findings[0].ref,'file:9');
  const year=card([{text:'proposed in 2024',source:1,quote:''}]);
  assert.equal(year.findings[0].ref,'file:1');
});
