import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Store, backupEncode, backupDecode, id } from '../core/store.mjs';
import { Qwen, BASE_URL, MODEL, normalizeConnection, readSSE } from '../core/provider.mjs';
import { activeModelConfig, modelChannels, ollamaBaseUrl, publicModelChannels, resolveModelProfile, storedProfiles } from '../core/model-channels.mjs';
import { openBox, tally, validateBallot } from '../core/voting.mjs';
import { validateWorkflow, defaultFlow, dimensions, roles, rolePresets } from '../core/workflows.mjs';
import { Meetings, publicRun } from '../core/meeting.mjs';
import { reportHtml, reportCsv, reportMarkdown, reportDocxBlocks } from '../core/reports.mjs';
import { inlineParts, markdownBlocks, normalizeTex } from '../core/markdown.mjs';
import { chatPlan, parsePageRange, pdfPolicy, selectedPdfPages } from '../core/chat-planning.mjs';
import { updateFollowup } from '../core/followup.mjs';
import { validateClaimReview } from '../core/claim-review.mjs';
import { extractCitations, formatCitations } from '../core/citations.mjs';
import { cleanMeetingText, meetingOverview, replyCandidates } from '../core/meeting-presentation.mjs';
import { fetchPublicText, research } from '../core/research.mjs';
import { webpagePreview, webpageSource } from '../core/webpage.mjs';
import { retrieve } from '../core/documents.mjs';
import { OutboundActions } from '../core/outbound.mjs';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { applyWorkspaceFile, selectWorkspace, undoWorkspaceFile, workspaceProposal, workspaceSnapshot } from '../core/local-workspace.mjs';
import { lineChanges, selectedChangeText } from '../core/line-changes.mjs';

const candidates = [{id:'A',title:'甲'},{id:'B',title:'乙'},{id:'C',title:'丙'}];
const voters = Array.from({length:6},(_,i)=>({id:'v'+i,weight:i===0?3:1}));
const ballot = (i, choices=[]) => ({ voterId:'v'+i, abstain:!choices.length, reason:'测试理由', choices });

test('本地文件夹任务只生成待确认内容，拒绝越出目录、链接和过期改动',async t=>{
  const parent=await mkdtemp(join(tmpdir(),'council-workspace-'));
  const store=new Store(':memory:',randomBytes(32));
  try {
    const root=join(parent,'项目');
    await mkdir(root);
    const outside=join(parent,'outside.md');
    await writeFile(outside,'outside');
    const makeLink=promise=>promise.then(()=>true,error=>{
      if(!['EPERM','EACCES','ENOTSUP'].includes(error.code))throw error;
      t.diagnostic('当前测试环境未授权创建链接：'+error.code);
      return false;
    });
    const hasAlias=await makeLink(link(outside,join(root,'alias.md')));
    const hasJunction=await makeLink(symlink(parent,join(root,'linked'),'junction'));
    await writeFile(join(root,'README.md'),'\uFEFF# 开始\r\n已有需求\r\n');
    await writeFile(join(root,'.env'),'private');
    const scope=await selectWorkspace(root);
    const snapshot=await workspaceSnapshot(scope,'读取 README.md 并生成网页');
    assert.deepEqual(snapshot.files.map(file=>file.file),['README.md']);
    assert.ok(!snapshot.inventory.includes('.env'));
    const change=(file,operation='create')=>({file,operation,text:'新内容\n'});
    for (const file of ['../outside.md','C:/outside.md','folder\\other.md','NUL.md','.env']) {
      assert.throws(()=>workspaceProposal(snapshot,{summary:'完毕',files:[change(file)]}));
    }
    const content='<!doctype html><html><body>网页</body></html>';
    const project=store.put('project',{id:id(),kind:'chat',title:'文件夹测试'});
    const input=store.put('workspaceInput',{...snapshot,id:id(),projectId:project.id,bindingId:id()});
    const model={chat:async messages=>{
      assert.match(messages.at(-1).content,/已有需求/);
      return {text:JSON.stringify({summary:'已准备网页和说明',files:[{file:'index.html',operation:'create',text:content},change('README.md','replace')]})};
    }};
    let done;
    const settled=new Promise(resolve=>{done=resolve;});
    const engine=new Meetings(store,model,item=>{if(item.event?.type==='run.settled')done();});
    const run=engine.create(project,{chat:true,task:'读取 README.md 并生成网页',workspaceInputId:input.id});
    engine.resume(run.id);
    await settled;
    const result=engine.get(run.id);
    assert.equal(result.status,'completed',result.error);
    const [page,readme]=store.get('workspaceOutput',run.id).files;
    await assert.rejects(readFile(join(root,'index.html')), {code:'ENOENT'});
    await applyWorkspaceFile(scope,page);
    await applyWorkspaceFile(scope,page);
    assert.equal(await readFile(join(root,'index.html'),'utf8'),content);
    await undoWorkspaceFile(scope,page);
    await assert.rejects(readFile(join(root,'index.html')), {code:'ENOENT'});
    await applyWorkspaceFile(scope,readme);
    assert.equal(await readFile(join(root,'README.md'),'utf8'),'\uFEFF新内容\r\n');
    await undoWorkspaceFile(scope,readme);
    assert.equal(await readFile(join(root,'README.md'),'utf8'),'\uFEFF# 开始\r\n已有需求\r\n');
    await applyWorkspaceFile(scope,readme);
    await writeFile(join(root,'README.md'),'用户在外部重新编辑的内容');
    await assert.rejects(applyWorkspaceFile(scope,readme),/外部变更/);
    await assert.rejects(undoWorkspaceFile(scope,readme),/外部变更/);
    if(hasJunction)await assert.rejects(applyWorkspaceFile(scope,{...page,file:'linked/outside.md'}),/包含链接/);
    if(hasAlias)await assert.rejects(applyWorkspaceFile(scope,{...page,file:'alias.md'}),/普通 UTF-8/);
    assert.equal(await readFile(outside,'utf8'),'outside');
  } finally {
    store.close();
    await rm(parent,{recursive:true,force:true});
  }
});

test('行对比仅写入已选择的改动，保留未选改动和换行',()=>{
  const before='第一项\r\n保持内容\r\n第三项';
  const after='第一项修改\r\n保持内容\r\n第三项修改';
  const edits=lineChanges(before,after).filter(item=>item.id!==null);
  assert.equal(edits.length,2);
  assert.equal(selectedChangeText(before,after,[edits[0].id]),'第一项修改\r\n保持内容\r\n第三项');
  assert.equal(selectedChangeText(before,after,edits.map(edit=>edit.id)),after);
  assert.throws(()=>selectedChangeText(before,after,[999]),/找不到/);
});

test('追问只调用指定角色，并使用已固定证据而不启动联网',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  try{
    const project=store.put('project',{id:id(),kind:'chat',title:'定向追问'});
    const file=store.put('file',{id:id(),projectId:project.id,name:'证据.txt'});
    const chunkId=file.id+':1';
    store.put('chunk',{id:chunkId,projectId:project.id,fileId:file.id,text:'固定证据与其他内容',location:'第一行'});
    let done;
    const settled=new Promise(resolve=>{done=resolve;});
    const engine=new Meetings(store,{chat:async messages=>{
      assert.match(messages[0].content,/证据核验者/);
      assert.match(messages[1].content,/原发言/);
      assert.match(messages[1].content,/固定证据/);
      assert.doesNotMatch(messages[1].content,/其他内容/);
      return {text:'这里是依据。['+chunkId+']'};
    }},item=>{if(item.event?.type==='run.settled')done();},{research:async()=>assert.fail('联网应保持关闭')});
    const run=engine.create(project,{chat:true,task:'你依据什么？',focus:{role:roles[2],mode:'ask',chunkIds:[],fileIds:[],message:'先前发言'},evidencePins:[{chunkId,quote:'固定证据'}]});
    engine.resume(run.id);
    await settled;
    const result=engine.get(run.id);
    assert.equal(result.status,'completed',result.error);
    assert.equal(result.calls,1);
    assert.deepEqual(result.reportRefs,[chunkId]);
  }finally {store.close();}
});

test('联网仅使用公开 HTTPS，打开搜索结果正文并区分摘要',async()=>{
  await assert.rejects(fetchPublicText('https://127.0.0.1/'),/公开网页/);
  await assert.rejects(fetchPublicText('http://example.com/'),/HTTPS/);
  const result=await research({query:'评分器'},'https://example.com/search',undefined,async url=>{
    if(url.pathname==='/source')return {type:'text/html',text:'<title>来自正文的标题</title><main><p>这个评分器的权重计算来自正文。它的设计说明展示了评分规则、各项权重和计算合计。</p></main>'};
    if(url.pathname==='/redirected')throw new Error('网页拒绝访问');
    assert.equal(url.searchParams.get('q'),'评分器');
    assert.equal(url.searchParams.get('format'),'json');
    return {text:JSON.stringify({results:[{title:'评分器',url:'https://example.com/source',content:'搜索摘要'},
      {title:'第二来源',url:'https://example.com/redirected',content:'<strong>权重</strong><script>only executable text</script> 合计'}]})};
  });
  assert.equal(result[0].kind,'page');
  assert.match(result[0].text,/来自正文/);
  assert.deepEqual(result[1],{title:'第二来源',url:'https://example.com/redirected',text:'权重 合计',kind:'snippet'});
});

test('联网资料进入网页生成，网页产物与来源均按对话存档',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const project=store.put('project',{id:id(),kind:'chat',title:'网页测试'});
  let done;
  const settled=new Promise(resolve=>{done=resolve;});
  const content='<!doctype html><html><head><title>评分器</title></head><body><button>加分</button><script>void 0</script></body></html>';
  const model={chat:async messages=>{
    assert.match(messages.at(-1).content,/示例资料.*example\.com/);
    return {text:'```html\n'+content+'\n```'};
  }};
  let query;
  const engine=new Meetings(store,model,event=>{if(event.event?.type==='run.settled')done();},{
    research:async input=>{query=input;return [{title:'示例资料',url:'https://example.com/source',text:'测试来源'}];},
  });
  const run=engine.create(project,{chat:true,task:'做评分器',webInput:{query:'权重'},page:true});
  engine.resume(run.id);
  await settled;
  assert.deepEqual(query,{query:'权重'});
  const finished=engine.get(run.id);
  assert.equal(finished.status,'completed',finished.error);
  assert.equal(store.get('chunk',finished.webSources[0].chunkId).text,'测试来源');
  const artifact=store.list('artifact',project.id)[0];
  assert.equal(artifact.content,content);
  assert.match(webpagePreview(content),/connect-src 'none'[\s\S]*<button>加分/);
  assert.throws(()=>webpageSource('<html><body>半份文件'),/完整/);
  store.close();
});

test('问候、普通问题、论文分析和全文公式盘点使用不同流程及角色范围',()=>{
  const pdf=[{visionPages:14}];
  assert.equal(chatPlan('你好！',[]).direct,true);
  assert.equal(chatPlan('预算多少？',pdf).min,3);
  assert.equal(chatPlan('分析这篇论文',pdf).min,4);
  assert.equal(chatPlan('分析这篇论文',pdf).pdf.visualAll,false);
  assert.equal(chatPlan('该论文提到了哪些公式',pdf).min,5);
  assert.equal(chatPlan('该论文提到了哪些公式',pdf).pdf.visualAll,true);
  assert.deepEqual(chatPlan('第 6 页公式怎么来的？',pdf).pdf.pages,[6]);
});

test('简单改写走一次直接作答，手动模式覆盖自动判断',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const project={id:id(),title:'任务分流'};
  store.put('project',project);
  const calls=[];
  const engine=new Meetings(store,{async chat(messages){calls.push(messages);return {text:'我们明天见面。'};}},()=>{});
  const run=engine.create(project,{chat:true,task:'把这句话改成书面语：咱们明天见。'});
  assert.equal(run.chatMode,'quick');
  assert.deepEqual(run.flow.nodes.map(node=>node.type),['report']);
  engine.resume(run.id);
  await engine.active.get(run.id).settled;
  assert.equal(calls.length,1);
  assert.doesNotMatch(calls[0][0].content,/邀请对方提问/);
  assert.equal(engine.get(run.id).report,'我们明天见面。');
  assert.equal(chatPlan('比较两个方案，推荐一个',[]).mode,'review');
  assert.equal(chatPlan('审稿',[],false,{mode:'quick'}).mode,'quick');
  assert.equal(chatPlan('改写这句话',[],false,{mode:'review'}).mode,'review');
  store.close();
});

test('选页优先于全文关键词，禁用读图时保持文字范围',()=>{
  const paper={id:'paper',visionPages:270};
  const second={id:'other',visionPages:5};
  assert.deepEqual(parsePageRange('2， 4-6、5',270),[2,4,5,6]);
  assert.throws(()=>parsePageRange('275',270),/1–270/);
  assert.throws(()=>parsePageRange('6-4',270),/1–270/);
  const plan=chatPlan('列出全文公式', [paper,second],false,{ranges:{paper:'1,270',other:'2-4'},vision:'text'}).pdf;
  assert.deepEqual(selectedPdfPages(paper,plan),[1,270]);
  assert.deepEqual(selectedPdfPages(second,plan),[2,3,4]);
  assert.equal(plan.visualAll,false);
  assert.equal(plan.allowVision,false);
  const abstract=chatPlan('请列出摘要中有哪些公式，不用逐页读图',[paper]).pdf;
  assert.equal(abstract.visualAll,false);
});

test('同一轮的两个 PDF 分别遵守各自的页码与读图方式',()=>{
  const files=[{id:'summary',visionPages:12},{id:'figures',visionPages:20}];
  const {pdf}=chatPlan('按附件逐页读图',files,false,{ranges:{summary:'2-4',figures:'8'},visionByFile:{summary:'text',figures:'vision'}});
  assert.deepEqual(selectedPdfPages(files[0],pdf),[2,3,4]);
  assert.deepEqual(pdfPolicy(pdf,'summary'),{allowVision:false,visualAll:false});
  assert.deepEqual(selectedPdfPages(files[1],pdf),[8]);
  assert.deepEqual(pdfPolicy(pdf,'figures'),{allowVision:true,visualAll:true});
});

test('人工核验保留更正历史和原文，行动状态与决策进入导出',()=>{
  const run={id:id(),projectId:id(),status:'completed',title:'评审',task:'比较方案',report:'预算为 3 万元。',reportRefs:['source:1'],
    claimReview:[{claim:'预算为 3 万元',status:'insufficient',reason:'缺信息',sources:[]}],proposals:[],decisions:[],boxes:[],fileIds:[]};
  const info=()=>({id:id(),at:'2026-11-19T00:00:00Z',hasSource:ref=>ref==='source:1'});
  const change=(record,input)=>updateFollowup(run,record,input,info());
  assert.throws(()=>change(undefined,{kind:'claim',index:0,status:'corrected'}),/理由/);
  assert.throws(()=>change(undefined,{kind:'claim',index:0,status:'confirmed',ref:'outside:1'}),/不可用/);
  const initial=change(undefined,{kind:'claim',index:0,status:'pending',note:'缺税费说明'});
  let followup=change(initial,{kind:'claim',index:0,status:'corrected',note:'经核查，预算为 2 万元',ref:'source:1'});
  followup=change(followup,{kind:'decision',text:'按两万元上限试点'});
  assert.throws(()=>change(followup,{kind:'action',title:'询价',due:'2026-02-30'}),/日期/);
  followup=change(followup,{kind:'action',title:'完成两家比价',owner:'采购',due:'2026-11-25',criteria:'统一含税口径'});
  followup=change(followup,{kind:'toggle',actionId:followup.actions[0].id,done:true});
  assert.equal(initial.reviews.length,1);
  assert.equal(run.claimReview[0].status,'insufficient');
  const report=reportMarkdown({...run,followup});
  for(const text of ['待补证','需更正','依据 [source:1]','按两万元上限试点','已完成 · 完成两家比价','负责人 采购','统一含税口径'])assert.ok(report.includes(text),text);
});

test('结论核验保留可定位原文，降级无依据、错误摘录和二手摘要',()=>{
  const report='预算为三万元。试点时间为七天。上线后一定降低成本。';
  const evidence=[{id:'source',text:'预算为三万元，含税。'},{id:'summary',text:'试点时间为七天，含周末。',secondary:true}];
  const claim=(text,chunkId,quote)=>({claim:text,status:'supported',reason:'依据材料',sources:[{chunkId,quote}]});
  const checked=validateClaimReview({claims:[claim('预算为三万元','source','预算为三万元'),claim('试点时间为七天','summary','试点时间为七天'),claim('上线后一定降低成本','source','上线后一定降低成本')]},report,evidence);
  assert.deepEqual(checked.map(item=>item.status),['supported','insufficient','insufficient']);
  assert.deepEqual(checked[2].sources,[]);
  const mismatch=validateClaimReview({claims:[claim('预算是 30000 元','source','预算是 300000 元')]},'预算是 30000 元。',[{id:'source',text:'预算是 300000 元，含税。'}]);
  assert.equal(mismatch[0].status,'insufficient');
  assert.throws(()=>validateClaimReview({claims:[claim('报告中不存在的说法','source','预算为三万元')]},report,evidence),/逐字摘自/);
});

test('缓存中的非选中 PDF 页面不进入结论、核验或固定证据上下文',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const project={id:id(),title:'精确页码'};
  store.put('project',project);
  const fileId=id();
  const ref=page=>fileId+':'+page;
  store.put('file',{id:fileId,projectId:project.id,name:'试点报告.pdf',visionPages:2,count:2,pdfTextIndex:[{id:ref(1),readable:true},{id:ref(2),readable:true}]});
  for(const [page,text] of [[1,'试点预算是 30000 元。'],[2,'不可进入本轮的独家数字 88000']]) {
    store.put('chunk',{id:ref(page),projectId:project.id,fileId,page,pdfPage:true,location:'第 '+page+' 页',text});
  }
  const calls=[];
  const engine=new Meetings(store,{async chat(messages,{schema}){
    calls.push(messages.at(-1).content);
    if(schema?.properties.claims)return {text:JSON.stringify({claims:[{claim:'试点预算是 30000 元',status:'supported',reason:'原文写明金额。',sources:[{chunkId:ref(1),quote:'试点预算是 30000 元'}]}]})};
    return {text:`试点预算是 30000 元。[${ref(1)}]`};
  }},()=>{});
  const run=engine.create(project,{chat:true,chatMode:'quick',task:'只核查第一页预算',fileIds:[fileId],pdfRanges:{[fileId]:'1'},visionMode:'text',
    evidencePins:[{chunkId:ref(2)}],chatContext:'上一轮读过第 2 页，含有 88000'});
  assert.equal(run.visualPages,1);
  engine.resume(run.id);
  await engine.active.get(run.id).settled;
  const completed=engine.get(run.id);
  assert.equal(completed.status,'completed');
  assert.deepEqual(completed.pdfCoverage[0].included,[1]);
  assert.equal(completed.claimReview[0].status,'supported');
  assert.equal(calls.length,2);
  assert.ok(calls.every(prompt=>!prompt.includes('88000')));
  store.close();
});

test('合并和带前缀的来源编号统一验证，转义公式保留 LaTeX 结构',()=>{
  const first='3c362324-3927-4bf4-9167-7f4e9ff6dfdf:7';
  const second='935234d1-a11f-4c24-96d0-4f6371fe086f:8';
  const input=`[${first}, ${second}]。【证据${second}】。`;
  assert.deepEqual(extractCitations(input),[first,second]);
  assert.equal(formatCitations(input,[first,second]),'[1、2]。[2]。');
  assert.equal(formatCitations(input,[first]),'[1]〔引用待核验〕。〔引用待核验〕。');
  assert.equal(normalizeTex('&#xA0;L\\_{align}'),'L_{align}');
  assert.deepEqual(inlineParts('$v_k$'),[{type:'math',text:'v_k'}]);
  assert.deepEqual(markdownBlocks('$$\n\\frac{a}{b}\n$$'),[{type:'math',text:'\\frac{a}{b}'}]);
});

test('正文中的双美元公式、表格换行和换行或缺位的引用按安全规则显示',()=>{
  const first='6738f4ee-60fc-4cb3-9e47-ebc3d3a05a43:7';
  const wrapped=first.replace('4cb3-','4cb3-\n').replace(':7','： 7');
  const malformed=first.replace('6738f4ee','6738f4e');
  assert.deepEqual(extractCitations(`[${wrapped}] 和 ${malformed}`),[first,malformed]);
  assert.equal(formatCitations(`说明 [括号未闭合 [${wrapped}]；[${malformed}]`,[first]),'说明 [括号未闭合 [1]；〔引用待核验〕');
  const formula='PR(a)=(1-d)+d\\sum_{p\\in In(a)}\\frac{PR(p)}{C(p)}';
  assert.deepEqual(inlineParts('公式 $$'+formula+'$$ [1] 与 $C(p)$。'),[
    {type:'text',text:'公式 '},{type:'math',text:formula},{type:'text',text:' [1] 与 '},{type:'math',text:'C(p)'},{type:'text',text:'。'},
  ]);
  assert.equal(markdownBlocks('$$'+formula+'$$ [1]\n后续说明\n$$x^2$$').length,3);
  const table='| 字段 | 内容 |\n| --- | --- |\n| A | **事实<BR/>风险**&lt;br&gt;核对 `<br>` <br onclick="x()"> |';
  const parts=reportDocxBlocks(table)[0].rows[0][1];
  assert.equal(parts.filter(part=>part.type==='break').length,2);
  const html=reportHtml(table);
  assert.match(html,/<strong>事实<br>风险<\/strong><br>核对 <code>&lt;br&gt;<\/code>/);
  assert.doesNotMatch(html,/<br onclick/);
});

test('会议 Markdown 表格在界面和报告共用结构，保留对齐、转义和代码块', () => {
  const markdown = [
    '### 可执行建议','| 场景 | 建议行动 | 理由 |','| :--- | :---: | ---: |',
    '| **预算有限** | 先试点 \\| 再评估 | <script>文本</script> |',
    '| 缺项 | 等待 |','### 注意事项','实际费用以原文为准。',
    '```md','| 原样文本 | 保存 |','| --- | --- |','```',
    '场景 | 预算', '--- | ---:', '试点 | 10000',
  ].join('\r\n');
  const blocks=markdownBlocks(markdown);
  assert.deepEqual(blocks[1],{type:'table',header:['场景','建议行动','理由'],align:['left','center','right'],rows:[
    ['**预算有限**','先试点 | 再评估','<script>文本</script>'],['缺项','等待',''],
  ]});
  assert.equal(blocks.filter(block=>block.type==='table').length,2);
  assert.equal(blocks.find(block=>block.type==='code')?.text,'| 原样文本 | 保存 |\n| --- | --- |');
  assert.equal(markdownBlocks('| A | B |\n| --- |').every(block=>block.type==='line'),true);
  const html=reportHtml(markdown);
  assert.match(html,/<th style="text-align:center">建议行动<\/th>/);
  assert.match(html,/<strong>预算有限<\/strong>/);
  assert.match(html,/&lt;script&gt;文本&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>/);
  assert.deepEqual(reportDocxBlocks(markdown)[1].rows[0][0],[{type:'strong',text:'预算有限'}]);
});

test('多数决同时要求出席与冻结名单过半', () => {
  const box = openBox({ id:'box',candidates,voters });
  assert.equal(tally(box,[0,1,2,3].map(i=>ballot(i,['A']))).status,'no-decision');
  assert.equal(tally(box,[0,1,2,3,4].map(i=>ballot(i,i===4?[]:['A']))).winner,'A');
  const runoff = tally(box,[ballot(0,['A']),ballot(1,['A']),ballot(2,['A']),ballot(3,['B']),ballot(4,['C'])]);
  assert.equal(runoff.status,'runoff');
  assert.deepEqual(runoff.finalists,['A','B','C']);
  assert.throws(()=>tally(box,[ballot(0,['A']),ballot(0,['A'])]),/重复/);
  assert.throws(()=>validateBallot(box,'v0',ballot(0,['D'])),/非法/);
});

test('加权、评分、赞成票和即时决选按冻结数据计票', () => {
  const counts = choices => choices.map((vote,index)=>ballot(index,vote));
  const approval = openBox({ id:'A',candidates,voters,rule:'approval' });
  assert.equal(tally(approval,counts([['A','B'],['A'],['A','C'],['B'],['A']])).winner,'A');
  const weighted = openBox({ id:'B',candidates,voters,rule:'weighted' });
  assert.equal(tally(weighted,counts([['A'],['A'],['B'],['B'],['B']])).status,'runoff');
  assert.equal(tally(weighted,counts([['A'],['A'],['A'],['B'],['B']])).winner,'A');
  const ranked = openBox({ id:'C',candidates,voters,rule:'ranked' });
  const instant = tally(ranked,counts([['A'],['A'],['B'],['B'],['C','A'],[]]));
  assert.equal(instant.winner,'A');
  assert.equal(instant.rounds.length,2);
  const score = openBox({ id:'D',candidates,voters,rule:'score',dimensions });
  const scores = Object.fromEntries(candidates.map(c=>[c.id,Object.fromEntries(dimensions.map(d=>[d.id,c.id==='B'?5:2]))]));
  assert.equal(tally(score,voters.slice(0,5).map(voter=>({voterId:voter.id,abstain:false,reason:'评分依据',scores}))).winner,'B');
  assert.throws(()=>validateBallot(score,'v0',{abstain:false,reason:'缺项',scores:{A:{}}}),/覆盖/);
});

test('选举禁止自投，工作流拒绝无界环路和越过汇合', () => {
  const box = openBox({ id:'box',candidates:voters,voters,election:true });
  assert.throws(()=>validateBallot(box,'v0',ballot(0,['v0'])),/自投/);
  assert.doesNotThrow(()=>validateWorkflow(defaultFlow(true)));
  assert.throws(()=>validateWorkflow({start:'a',nodes:[{id:'a',type:'agent',next:'b'},{id:'b',type:'report',next:'a'}]}),/环路/);
  assert.throws(()=>validateWorkflow({start:'p',nodes:[{id:'p',type:'parallel',next:'h'},{id:'h',type:'human'}]}),/汇合/);
  assert.doesNotThrow(()=>validateWorkflow({start:'a',nodes:[{id:'a',type:'agent',next:'l'},{id:'l',type:'loop',limit:2,repeat:'a',next:'h'},{id:'h',type:'human'}]}));
});

test('配置地址与模型 ID 一致，启用角色和提示词固定在会议快照', async () => {
  assert.deepEqual(normalizeConnection({baseUrl:BASE_URL+'/',model:' '+MODEL+' '}),{baseUrl:BASE_URL,model:MODEL});
  assert.throws(()=>normalizeConnection({baseUrl:'http://example.test/v1'}),/HTTPS/);
  const configured={baseUrl:'https://example.test/v1',model:'custom-id'};
  const provider=new Qwen(()=> 'fixture',async(url,request)=>{
    assert.equal(url,configured.baseUrl+'/chat/completions');
    const body=JSON.parse(request.body);
    assert.equal(body.model,configured.model);
    assert.equal(body.chat_template_kwargs,undefined);
    return Response.json({choices:[{message:{content:'OK'}}]});
  },()=>1,()=>configured);
  assert.equal((await provider.chat([{role:'user',content:'测试'}])).text,'OK');
  const presets=new Set(rolePresets.map(preset=>preset.id));
  assert.equal(presets.size,8);
  for(const preset of rolePresets) {
    assert.ok(preset.roles.length>=3&&preset.roles.every(role=>role.instructions.length>35));
    assert.equal(new Set(preset.roles.map(role=>role.id)).size,preset.roles.length);
  }
  const store=new Store(':memory:',randomBytes(32));
  const project=store.put('project',{id:id(),title:'保存提示词'});
  const engine=new Meetings(store,provider,()=>{});
  const people=structuredClone(rolePresets.find(preset=>preset.id==='quick').roles);
  people[1].enabled=false;
  people[2].instructions='用户本场修改后的提示词';
  const run=engine.create(project,{task:'比较两案',roles:people,chairId:people[2].id});
  assert.equal(run.roles.length,2);
  assert.equal(run.chairId,people[2].id);
  assert.equal(run.roles[1].instructions,people[2].instructions);
  people[2].instructions='后续项目编辑';
  assert.equal(engine.get(run.id).roles[1].instructions,'用户本场修改后的提示词');
  configured.model='changed';
  assert.throws(()=>engine.resume(run.id),/快照/);
  store.close();
});

test('流式解析适应 UTF-8 分包，不披露推理字段', async () => {
  const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"你好","reasoning_content":"private"}}]}\r\n\r\ndata: [DONE]\n\n');
  const stream=new ReadableStream({ start(controller) { for(let index=0;index<bytes.length;index+=3)controller.enqueue(bytes.slice(index,index+3));controller.close(); } });
  const frames=[];
  assert.equal(await readSSE(stream,value=>frames.push(value)),true);
  assert.equal(frames[0].choices[0].delta.content,'你好');
  const model = new Qwen(()=> 'test', async (url, request)=>{
    assert.equal(url,BASE_URL+'/chat/completions');assert.equal(JSON.parse(request.body).model,MODEL);
    return new Response('data: '+JSON.stringify(frames[0])+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  });
  let observed='';
  await model.chat([{role:'user',content:'测试'}],{onDelta:chunk=>observed+=chunk});
  assert.equal(observed,'你好');
});

test('项目数据与备份经认证加密，中文搜索返回相关来源', () => {
  const storage = new Store(':memory:',randomBytes(32));
  const data = { id:'fixture',text:'隐私内容 123' };
  storage.put('test',data);
  assert.deepEqual(storage.get('test','fixture'),data);
  const ciphertext = storage.db.prepare('SELECT data FROM records').get().data;
  assert.equal(Buffer.from(ciphertext).includes(Buffer.from(data.text)),false);
  const encrypted = backupEncode(data,'test-password');
  assert.deepEqual(backupDecode(encrypted,'test-password'),data);
  assert.throws(()=>backupDecode(encrypted,'wrong-password'),/错误/);
  assert.equal(retrieve([{id:'x',text:'货物运输'},{id:'y',text:'方案预算约束和预计工期'}],'预算和工期')[0].id,'y');
  storage.close();
});

test('数据库迁移先保存加密快照，再保留项目内容升级', () => {
  mkdirSync('.local-data',{recursive:true});
  const directory=mkdtempSync(join('.local-data','migration-'));
  const path=join(directory,'test.sqlite');
  const key=randomBytes(32);
  const first=new Store(path,key);
  first.put('project',{id:'migration-demo',title:'迁移验收'});
  first.db.exec('DROP INDEX records_project_type; PRAGMA user_version=1');
  first.close();
  const upgraded=new Store(path,key);
  assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,2);
  assert.equal(upgraded.get('project','migration-demo').title,'迁移验收');
  upgraded.close();
  const backup=readdirSync(directory).find(name=>name.endsWith('.bak'));
  assert.ok(backup);
  const prior=new DatabaseSync(join(directory,backup),{readOnly:true});
  assert.equal(prior.prepare('PRAGMA user_version').get().user_version,1);
  assert.notEqual(String(prior.prepare('SELECT data FROM records').get().data),'迁移验收');
  prior.close();
  for(const name of readdirSync(directory))rmSync(join(directory,name));
  rmdirSync(directory);
});

test('整场会议密封选票，暂停与人工投票保存唯一结果，报告按确定性结果导出', async () => {
  const store=new Store(':memory:',randomBytes(32));
  const project=store.put('project',{id:id(),title:'验证'});
  const shown=[];
  const model={async chat(messages,options){
    await delay(3,undefined,{signal:options.signal});
    const request=messages[1].content;
    if(request.includes('独立分析'))assert.doesNotMatch(request,/hidden-independent/);
    const vote=options.schema?.properties?.abstain;
    if(vote){assert.doesNotMatch(request,/hidden-vote/);return {text:JSON.stringify({abstain:false,reason:'hidden-vote',choices:['P1']})};}
    if(options.schema)return {text:JSON.stringify({proposals:[{title:'试点',description:'做一周试点'},{title:'直接上线',description:'直接启动'}]})};
    return {text:request.includes('独立分析')?'hidden-independent':'公开报告内容'};
  }};
  const engine=new Meetings(store,model,event=>shown.push(event));
  const run=engine.create(project,{task:'决定方案',roles:roles.slice(0,4),rule:'majority',roundCount:1,humanVote:true,tokenLimit:300000});
  engine.resume(run.id);
  await delay(1);
  engine.control(run.id,'pause');
  for(let n=0;engine.active.has(run.id)&&n<100;n++)await delay(5);
  assert.equal(engine.get(run.id).status,'paused');
  engine.resume(run.id);
  for(let n=0;engine.active.has(run.id)&&n<200;n++)await delay(5);
  const waiting=engine.get(run.id);
  assert.equal(waiting.waiting,'human-vote');
  assert.equal(waiting.boxes[0].ballots.length,3);
  assert.equal(JSON.stringify(publicRun(waiting)).includes('hidden-vote'),false);
  assert.equal(JSON.stringify(shown).includes('hidden-vote'),false);
  engine.addVote(run.id,waiting.boxes[0].id,{abstain:true,reason:'人工弃权'});
  assert.throws(()=>engine.addVote(run.id,waiting.boxes[0].id,{abstain:true,reason:'不重复'}));
  engine.resume(run.id);
  for(let n=0;engine.active.has(run.id)&&n<200;n++)await delay(5);
  const completed=engine.get(run.id);
  assert.equal(completed.status,'completed');
  assert.equal(completed.decisions.at(-1).winner,'P1');
  assert.equal(completed.boxes[0].ballots.length,4);
  assert.match(reportMarkdown(completed),/通过方案：试点/);
  assert.match(reportCsv(completed),/hidden-vote/);
  assert.match(reportHtml('<script>unsafe</script>'),/&lt;script&gt;/);
  store.close();
});

test('结果摘要清除模型编写的计票及伪引用，并按真实票箱导出提交数与弃权数',()=>{
  const text='## 结论\n先补齐依据。[0]\n## 关键依据\n两种口径尚未统一。[框架定义-2-未知]\n## 下一步\n核对采购原表。\n7. 程序计票结果\n模型声称并入 P3 倾向。\n1. 本条仍属于伪计票。\n8. 少数意见\n应保留次要差异。\n引用说明：\n[0] 内部编号';
  const summary=meetingOverview(text);
  assert.equal(summary.conclusion,'先补齐依据。');
  assert.equal(summary.reasons,'两种口径尚未统一。');
  assert.equal(summary.next,'核对采购原表。');
  assert.doesNotMatch(summary.detail,/并入|伪计票|\[0\]|框架定义/);
  assert.match(summary.detail,/应保留次要差异/);
  const run={report:text,reportHasEvidence:false,title:'复核',task:'比较方案',proposals:[],decisions:[],fileIds:[],
    boxes:[{closed:true,rule:'majority',round:1,voters:[{id:'a'},{id:'b'}],candidates:[{id:'P1',title:'方案甲'}],
      ballots:[],result:{status:'no-decision',eligible:2,submitted:2,abstained:1,quorum:2,tallies:{P1:1},reason:'没有方案达到通过门槛'}}]};
  const report=reportMarkdown(run);
  assert.match(report,/有资格 2 人 · 已提交 2 份 · 弃权 1 份 · 出席门槛 2 份 · 通过需 2 票/);
  assert.match(report,/方案甲 · 1 票/);
  assert.doesNotMatch(report,/并入 P3/);
});

test('回复标记支持常见写法，原文编号与代码保持可读',()=>{
  const link='de9ab3f9-3c75-4f06-b632-f9bdf20cb4ed';
  const text=`**回应：${link}**\n本次会议未提供任何授权资料。\n具体差异见 [${link}:3]。\n示例 \`x[0]\`\n• `;
  assert.deepEqual(replyCandidates(text),[link]);
  assert.deepEqual(replyCandidates(`[回应:${link}]`),[link]);
  assert.equal(cleanMeetingText(text),`具体差异见 [${link}:3]。\n示例 \`x[0]\``);
});

test('协作租约过期阻止开始，主持人选举无法成立时可人工指派', async () => {
  const store=new Store(':memory:',randomBytes(32));
  const project=store.put('project',{id:id(),title:'协作边界'});
  let expires=0;
  let calls=0;
  const engine=new Meetings(store,{async chat(){calls++;return { text:'已生成',usage:{total_tokens:25} };}},()=>{},undefined,undefined,()=>expires);
  const meeting=engine.create(project,{task:'检查选举',roles:roles.slice(0,3),flow:{start:'elect',nodes:[{id:'elect',type:'election',next:'report'},{id:'report',type:'report',next:null}]}});
  assert.throws(()=>engine.resume(meeting.id),/租约/);
  expires=Date.now()+20000;
  engine.resume(meeting.id);
  for(let n=0;engine.active.has(meeting.id)&&n<100;n++)await delay(5);
  assert.equal(engine.get(meeting.id).waiting,'chair-choice');
  assert.equal(calls,0);
  assert.throws(()=>engine.assignChair(meeting.id,'unknown'),/角色/);
  engine.assignChair(meeting.id,roles[2].id);
  engine.resume(meeting.id);
  for(let n=0;engine.active.has(meeting.id)&&n<100;n++)await delay(5);
  const outcome=engine.get(meeting.id);
  assert.equal(outcome.chairId,roles[2].id);
  assert.equal(outcome.decisions[0].status,'no-decision');
  assert.equal(outcome.status,'completed');
  assert.equal(calls,1);
  store.close();
});

test('外部动作保留审核内容，成功和未知结果均不会自动重发', async () => {
  const store=new Store(':memory:',randomBytes(32));
  let sent=0;
  let fail=false;
  const actions=new OutboundActions(store,async(target,request)=>{
    sent++;
    assert.equal(target,'https://example.test/decision');
    assert.equal(JSON.parse(request.body).value,'试点');
    assert.ok(request.headers['Idempotency-Key']);
    if(fail)throw new Error('超时');
    return new Response(null,{status:204});
  });
  const prepare=()=>actions.prepare('https://example.test/decision','{"value":"试点"}');
  const cancelled=prepare();
  actions.cancel(cancelled.id);
  await assert.rejects(actions.send(cancelled.id),/已处理/);
  const send=prepare();
  assert.equal(sent,0);
  assert.equal((await actions.send(send.id)).status,'succeeded');
  await assert.rejects(actions.send(send.id),/已处理/);
  fail=true;
  const uncertain=prepare();
  assert.equal((await actions.send(uncertain.id)).status,'unknown');
  await assert.rejects(actions.send(uncertain.id),/已处理/);
  assert.equal(sent,2);
  store.close();
});
test('模型渠道沿用旧连接，保存各自地址与凭据，Ollama 只连接本机',()=>{
  const legacy={key:'old-key',modelConnection:{baseUrl:BASE_URL,model:MODEL}};
  assert.equal(activeModelConfig(legacy).provider,'custom');
  const cloud=resolveModelProfile(legacy,{provider:'openai',...modelChannels.openai,key:'cloud-key'});
  const settings={...legacy,key:cloud.key,modelConnection:cloud.config,modelProfiles:storedProfiles(legacy)};
  assert.equal(resolveModelProfile(settings,{provider:'custom',...modelChannels.custom}).key,'old-key');
  assert.throws(()=>resolveModelProfile(settings,{...cloud.config,baseUrl:'https://another.example/v1'}),/更换地址/);
  assert.throws(()=>resolveModelProfile(settings,{...cloud.config,provider:'deepseek'}),/密钥/);
  const local=resolveModelProfile(settings,{provider:'ollama',baseUrl:'http://localhost:11434',model:'test:latest'});
  assert.equal(local.config.baseUrl,'http://localhost:11434/v1');
  assert.equal(local.key,'');
  assert.throws(()=>ollamaBaseUrl('https://another.example/v1'),/指向本机/);
  const visible=publicModelChannels(settings);
  assert.equal(visible.length,5);
  assert.equal(visible.find(item=>item.id==='openai').keySet,true);
  assert.doesNotMatch(JSON.stringify(visible),/old-key|cloud-key/);
});

test('新渠道使用各自的文本和结构化输出格式，Ollama 不发送云端凭据',async()=>{
  const schema={type:'object',properties:{answer:{type:'string'}},required:['answer'],additionalProperties:false};
  for(const provider of ['openai','deepseek','qwen','ollama']){
    const config={...modelChannels[provider],provider,model:modelChannels[provider].model||'local:latest'};
    const key=provider==='ollama'?'':'fixture-key';
    const mock=async(url,request)=>{
      assert.equal(url,config.baseUrl+'/chat/completions');
      assert.equal(request.headers.Authorization,key?'Bearer '+key:undefined);
      const payload=JSON.parse(request.body);
      assert.equal(payload[provider==='openai'?'max_completion_tokens':'max_tokens'],2048);
      if(['deepseek','qwen'].includes(provider)){
        assert.deepEqual(payload.response_format,{type:'json_object'});
        assert.match(payload.messages[0].content,/JSON.*结构/u);
        assert.ok(payload.messages[0].content.includes(JSON.stringify(schema)));
      }else assert.deepEqual(payload.response_format.json_schema.schema,schema);
      assert.ok(!('chat_template_kwargs' in payload));
      return Response.json({choices:[{message:{content:'{"answer":"OK"}'},finish_reason:'stop'}]});
    };
    const client=new Qwen(()=>key,mock,()=>1,()=>config);
    assert.equal((await client.chat([{role:'user',content:'测试'}],{schema})).text,'{"answer":"OK"}');
  }
});
