import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const retainedProfile=process.env.COUNCIL_QA_PROFILE;
let profile=retainedProfile;
const {version}=JSON.parse(readFileSync('package.json'));
const executable=process.env.COUNCIL_QA_EXE??resolve('.cache','windows-build','win-unpacked','Council Desk.exe');
const pdf=resolve('AgentClinic a multimodal benchmark for tool-using clinical AI agents.pdf');
const secondPdf=resolve('Meridian topology-aware graph-language alignment for acupuncture prescription generation.pdf');
const until=async(fn,label,timeout=12000)=>{
  const end=Date.now()+timeout;
  while(Date.now()<end){
    const result=await fn();
    if(result)return result;
    await wait(110);
  }
  throw new Error('等待超时：'+label);
};

function translationFixture(){
  const pages=['Fixture page one with reproducible comparison text.','Fixture page two with reproducible comparison text.'];
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((text,index)=>{
      const stream='BT /F1 12 Tf 50 750 Td ('+text+') Tj ET';
      return ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(5+2*index)+' 0 R >>',
        '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
    }),
  ];
  let pdf='%PDF-1.4\n';
  const offsets=objects.map((object,i)=>{const offset=pdf.length;pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n';return offset;});
  const xref=pdf.length;
  return pdf+'xref\n0 '+(offsets.length+1)+'\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size '+(offsets.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
}

async function launch(){
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const child=spawn(executable,['--disable-gpu','--remote-debugging-port='+port],{windowsHide:true,stdio:'ignore',env:{...process.env,COUNCIL_DATA_DIR:profile}});
  const exited=once(child,'exit');
  let webSocket;
  try{
    const page=await until(async()=>{
      if(child.exitCode!==null)throw new Error('打包版提前退出 '+child.exitCode);
      const pages=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(800)}).then(r=>r.json()).catch(()=>[]);
      return pages.find(p=>p.url.endsWith('index.html'));
    },'调试页面');
    webSocket=new WebSocket(page.webSocketDebuggerUrl);
    await once(webSocket,'open');
    const replies=new Map();
    let serial=0;
    webSocket.addEventListener('close',()=>{
      for(const pending of replies.values()){clearTimeout(pending.timer);pending.reject(new Error('测试窗口已关闭'));}
      replies.clear();
    });
    webSocket.addEventListener('message',event=>{
      const result=JSON.parse(event.data);
      const pending=replies.get(result.id);
      if(!pending)return;
      replies.delete(result.id);
      clearTimeout(pending.timer);
      const problem=result.error?.message??result.result?.exceptionDetails?.exception?.description;
      if(problem)pending.reject(new Error(problem));
      else pending.resolve(result.result);
    });
    const send=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++serial;
      const timer=setTimeout(()=>{replies.delete(id);reject(new Error('调试调用超时 '+method+' '+(params.expression?.split('(')[0]??'')));},60000);
      replies.set(id,{resolve,reject,timer});
      webSocket.send(JSON.stringify({id,method,params}));
    });
    const js=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
    const call=(name,data={})=>js('window.council.call('+JSON.stringify(name)+','+JSON.stringify(data)+')');
    const click=async label=>{
      if(process.argv.includes('--library'))console.log('Checking',label);
      const found=await js(`(()=>{const button=[...(document.querySelector('dialog[open]')??document).querySelectorAll('button')].find(b=>b.offsetWidth && (b.innerText.trim()===${JSON.stringify(label)}||b.getAttribute('aria-label')===${JSON.stringify(label)}));if(!button)return false;button.click();return true;})()`);
      assert.ok(found,"找不到按钮 "+label);
    };
    const change=(selector,value)=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
    const close=async()=>{
      if(webSocket.readyState===WebSocket.OPEN)webSocket.send(JSON.stringify({id:++serial,method:'Browser.close'}));
      await Promise.race([exited,wait(3000)]);
      webSocket.close();
      if(child.exitCode===null){child.kill();await exited;}
    };
    await until(()=>js("Boolean(document.querySelector('.research-shell'))"),'科研首页');
    return {send,js,call,click,change,close};
  }catch(error){webSocket?.close();if(child.exitCode===null){child.kill();await exited;}throw error;}
}

let summaryCalls=0;
let discussionCalls=0;
let pageTranslationCalls=0;
let comparisonCalls=0;
let supplementCalls=0;
let secondTranslationAttempts=0;
let localProbe=false;
const mockModel=createHttpServer(async (request,response)=>{
  response.setHeader('Content-Type','application/json');
  if(request.url==='/api/tags'){
    assert.equal(request.headers.authorization,undefined);
    response.end(JSON.stringify({models:[{name:'fixture-local:latest',size:1073741824,details:{parameter_size:'1B',quantization_level:'Q4_K_M'}}]}));
    return;
  }
  if(request.url==='/v1/models'){
    response.end(JSON.stringify({data:[{id:'fixture-model'},{id:'fixture-local:latest'}]}));
    return;
  }
  if(request.url!=='/v1/chat/completions'){response.writeHead(404).end();return;}
  let body='';
  for await(const chunk of request)body+=chunk;
  const {model,messages,response_format}=JSON.parse(body);
  if(model==='fixture-local:latest'){assert.equal(request.headers.authorization,undefined);localProbe=true;}
  const system=messages[0].content;
  const summary=system.includes('科研文献阅读助手');
  const pdfTranslation=system.includes('将给定的英文学术论文段落')||system.includes('将英文学术论文段落');
  const translation=system.includes('待译内容')||pdfTranslation;
  const comparison=system.includes('科研文献对比助手');
  const combination=system.startsWith('根据两篇论文原文分析');
  const disagreement=system.startsWith('核对每对论文');
  const exploration=system.startsWith('根据所选图谱主题');
  const novelty=system.startsWith('按候选逐篇');
  const experiment=system.startsWith('按用户给定条件设计');
  const impact=system.startsWith('有 premise 时判断新论文');
  const figure=system.includes('科研图表阅读助手');
  const focusReview=system.startsWith('用简体中文判断所给论文');
  if(summary)summaryCalls++;
  const probe=system==='请只回复 OK。';
  const quote=summary?(messages[1].content.match(/\[1\][^\n]*\n([^\n]+)/)?.[1]??'').trim().slice(0,40):'';
  const grounded=summary?[...messages[1].content.matchAll(/^\[(\d+)\][^\n]*\n([^\n]+)/gm)]
    .find(match=>match[2].trim().length>=30):null;
  const anchored=grounded?{source:Number(grounded[1]),quote:grounded[2].trim().slice(0,42)}:{source:1,quote};
  const card={overview:'这是自动论文总结的验收文本 [103]。',question:[{text:'验收研究问题',source:1,quote}],
    method:[{text:'**选择基线方法**，输入 $D_c$，输出 $\\phi(D_c)$ [64][68]。',...anchored}],findings:[{text:'报告了对照结果',...anchored}],limits:[],
    design:[{text:'固定数据划分再比较',...anchored}],metrics:[],reproduce:[],followup:[],topics:[{label:'自动生成主题',source:1}]};
  let content=summary?JSON.stringify(card):translation?'# 方法与结果\n\n这是一份由 XeLaTeX 排版的中文验收译文。准确率提高 12.5% 。\n\n公式：\\(x=\\frac{a}{b}\\)。':response_format?'{"claims":[]}':probe?'OK':'## 结论\n\n授权资料 [1] 至 [:14] 表明两组可比较。表 1 [2] 给出了样本量。';
  if(system.startsWith('逐条核对阅读卡结论')){
    const {excerpts}=JSON.parse(messages[1].content);
    const entry=excerpts.find(item=>item.text.length>=25);
    content=JSON.stringify({verdict:'部分支持',finding:'确定了对照范围。',dataset:'实验使用指定数据集。',baseline:'原文对照',
      metric:'',statistics:'',sources:[{ref:entry.ref,quote:entry.text.slice(0,40)}]});
  }
  if(system.startsWith('找出这个研究想法最薄弱')){
    const {papers}=JSON.parse(messages[1].content);
    content=JSON.stringify({premise:'两种方法能使用相同输入。',why:'输入不一致会改变对照。',test:'固定输入后各复跑一次。',criterion:'比较方向变化就调整前提。',
      papers:papers.map(paper=>{
        const entry=paper.excerpts.find(item=>item.text.length>=25);
        return {fileId:paper.fileId,status:'仅验证相关条件',comment:'只给出了单一条件。',sources:[{ref:entry.ref,quote:entry.text.slice(0,40)}]};
      })});
  }
  if(pdfTranslation){
    const blocks=JSON.parse(messages.at(-1).content);
    if(blocks.some(block=>block.text.includes('Fixture page two'))&&++secondTranslationAttempts===1)
      await Promise.race([once(response,'close'),wait(20000,undefined,{ref:false})]);
    pageTranslationCalls++;
    content=JSON.stringify({blocks:blocks.map(({id,text})=>({id,text:'中文验收。'+text+' 公式：\\(x=\\frac{a}{b}\\)。'}))});
    if(process.argv.includes('--pdf-repair')){
      const results=blocks.map(({id,text})=>({id,text:'这是验收译文。'+(text.match(/⟦M\d+⟧/gu)??[]).join('')}));
      if(pageTranslationCalls===1)results.push({id:results[0].id,text:'冲突的编号。'});
      content=JSON.stringify({blocks:results});
    }
  }
  if(comparison){
    comparisonCalls++;
    const {papers,initial,focus}=JSON.parse(messages[1].content);
    const first=papers[0].excerpts[0].source;
    const second=papers[1].excerpts[0].source;
    const empty={text:'',sources:[]};
    content=JSON.stringify({
      papers:papers.map(({paper,excerpts})=>({paper,question:{text:'研究问题 [1]',sources:[excerpts[0].source]},
        method:{text:'验收方法 '+paper,sources:[excerpts[0].source]},
        dataset:focus==='两个实验能直接比较吗？'?{text:'不同实验设置 '+paper,sources:[excerpts[0].source]}:empty,
        baseline:empty,metrics:empty,
        limits:{text:'来源填错的内容',sources:[paper===1?second:first]}})),
      assessment:{verdict:'conditional',text:'需统一实验条件。',sources:[first,second]},
      ideas:[{title:'统一数据划分后重新对照',basis:'两篇论文的实验设置有差异。',hypothesis:'统一设置后差异仍然存在。',experiment:'固定数据划分与训练预算。',criterion:'两次独立复现得到相同方向。',sources:[first,second]}],
    });
    if(initial&&++supplementCalls===1)await wait(5500);
    else await wait(700);
  }
  if(disagreement){
    content=JSON.stringify({pairs:[{left:1,right:2,kind:'conditions',reason:'两篇论文使用不同的数据与实验设置。',
      question:'固定数据与实验设置后，能否复现差异？'}]});
  }
  if(exploration){
    const input=JSON.parse(messages[1].content);
    assert.equal(input.labels.length,2);
    assert.equal(input.documents.length,2);
    const evidence=input.documents.map(paper=>{
      const excerpt=paper.excerpts.find(item=>item.text.length>=20);
      return {source:excerpt.source,quote:excerpt.text.slice(0,56).trim()};
    });
    const handoff=system.includes('具体做法对接');
    if(handoff)assert.ok(input.documents.every(document=>document.selected));
    content=JSON.stringify({ideas:[{
      title:handoff?'具体做法对接验收':'图谱探索验收假设',basis:'两条主题连接提供可以对照的研究线索。',gap:'需要查明是否有同条件复现。',
      hypothesis:'跨场景验证时仍能保持改善。',experiment:'保持实验设置一致，只改变所比较的组件。',
      criterion:'若指标没有提升，则放弃假设。',search:'cross domain ablation replication',evidence,
      ...(handoff?{handoff:{inputs:'输入使用固定的数据划分。',assumptions:'两种方法可使用同一接口。',conflicts:'评估任务需要先核对。'}}:{}),
    }]});
  }
  if(focusReview){
    const {excerpts}=JSON.parse(messages[1].content);
    content=JSON.stringify({source:1,quote:excerpts[0].original.slice(0,60).trim(),finding:'这一观察有助于核对基线。',
      open:'跨场景证据仍待核对。'});
  }
  if(system.startsWith('从一篇论文提取与指定主题')){
    const {paper,excerpts}=JSON.parse(messages[1].content);
    const excerpt=excerpts.find(item=>item.text.length>=24);
    const source={ref:excerpt.ref,quote:excerpt.text.slice(0,50).trim()};
    const label=paper.includes('AgentClinic')?'验收做法甲':'验收做法乙';
    const node={label,detail:'从原文中提取已使用的做法。',source};
    content=JSON.stringify({uses:[{...node,label:'具体用途验收',methods:[{...node,experiments:[
      {...node,label:'对照实验验收',control:'保持样本一致',metric:'准确率',result:'报告对照结果'},
    ]}]}]});
  }
  if(combination){
    const {documents,comparisonContext}=JSON.parse(messages[1].content);
    assert.equal(documents.length,2);
    if(documents[0].selected)assert.deepEqual(documents.map(item=>item.selected),['验收做法甲','验收做法乙']);
    else assert.ok(comparisonContext);
    const evidence=documents.map(paper=>{
      const excerpt=paper.excerpts.find(item=>item.text.length>=20);
      return {source:excerpt.source,quote:excerpt.text.slice(0,56).trim()};
    });
    content=JSON.stringify({reason:'',ideas:[{
      title:'双篇结合验收方案',basis:'两篇都展示了具体的方法输入。',hypothesis:'加入路径评分能提升配对排序。',
      gap:'需要确认输入接口是否匹配。',experiment:'固定数据，用现有候选样本核对排序。',criterion:'若排序无改善则停止。',
      search:'path reward method transfer',handoff:{inputs:'把第二篇的评分信号接入第一篇候选排序。',assumptions:'两种方法的节点类型可对齐。',conflicts:'不合法的边可能产生高分。'},evidence,
    }]});
  }
  if(novelty){
    const {papers}=JSON.parse(messages[1].content);
    content=JSON.stringify({rows:papers.slice(0,1).map(paper=>{
      const source=paper.sources.find(item=>item.text.length>=18);
      return source?{index:paper.index,kind:'部分重合',work:'核对跨场景试验',overlap:'使用类似的对照',gap:'需要核对数据划分',ref:source.ref,quote:source.text.slice(0,45).trim()}:null;
    }).filter(Boolean)});
  }
  if(experiment)content=JSON.stringify({steps:'1. 固定测试集\n2. 对照两种评分',metric:'统计配对一致率',thresholdBasis:'用先导样本估计基线波动'});
  if(impact){
    const {excerpts}=JSON.parse(messages[1].content);
    const source=excerpts.find(item=>item.text.length>=18);
    content=JSON.stringify({kind:'可补作对照',text:'该论文提供了一个可补充的对照场景。',ref:source.ref,quote:source.text.slice(0,45).trim()});
  }
  if(system.startsWith('你是文献讨论')&&messages[1].content.includes('用中文直接解答当前一问')){
    assert.doesNotMatch(messages[1].content,/用三个 Markdown 二级标题/);
    content+='\n\n## 具体步骤\n\n先匹配样本来源，再核对每组样本量。';
    if(messages[1].content.includes('根据用户指定的格式和原文信息决定是否插表')){
      assert.match(messages[1].content,/单个结论或缺少可比信息时，用短段落或项目列表/);
      if(messages[1].content.startsWith('任务：比较所选论文')){
        content='## 结论\n\n授权资料 [1] 至 [:14] 表明两组可比较。\n\n'+
          '| 方法 | 数据划分 | 准确率（%） |\n| --- | --- | ---: |\n| 基线 | 相同测试集 | 87.5 [2] |\n| 改进 | 相同测试集 | 91.3 |\n\n'+
          '## 具体步骤\n\n先匹配样本来源，再核对每组样本量。';
      }
    }
  }
  if(figure){
    assert.match(messages[1].content[1].image_url.url,/^data:image\/png;base64,iVBOR/);
    content='框选区域中的对照结果需核对表头及单位。';
  }
  let tokens;
  if(summary)tokens={total_tokens:123,prompt_tokens:100,completion_tokens:23};
  else if(translation)tokens={prompt_tokens:20,completion_tokens:10};
  else if(comparison||combination)tokens={total_tokens:51};
  else if(exploration)tokens={total_tokens:54};
  else if(probe)tokens={total_tokens:4};
  else if(++discussionCalls>1)tokens={total_tokens:8};
  response.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:tokens}));
});
mockModel.listen(0,'127.0.0.1');
await once(mockModel,'listening');
let app;
try{
  if(!retainedProfile){
    mkdirSync('.cache',{recursive:true});
    const cache=realpathSync('.cache');
    if(dirname(cache)!==realpathSync('.'))throw new Error('验收缓存目录必须位于项目中');
    profile=mkdtempSync(join(cache,'packaged-qa-'));
  }
  app=await launch();
  assert.equal(await app.js("document.title"),'研读台 · Research Desk');
  assert.equal(await app.js("document.querySelector('.brand strong').textContent"),'研读台');
  const shell=await app.js(`(() => {
    const title=document.querySelector('.research-shell > .topbar');
    const side=document.querySelector('.research-shell > .sidebar');
    const overlay=navigator.windowControlsOverlay;
    const region=element=>getComputedStyle(element).getPropertyValue('-webkit-app-region');
    const actions=title.querySelector('.research-top-actions');
    return {color:getComputedStyle(side).backgroundColor, top:title.offsetTop, sideTop:side.offsetTop,
      titleHeight:title.offsetHeight, titleRegion:region(title), actionsRegion:region(actions),
      overlay:overlay?.visible, safeRight:overlay?.getTitlebarAreaRect().right,
      actionsRight:actions.getBoundingClientRect().right};
  })()`);
  assert.equal(shell.color,'rgb(22, 62, 54)');
  assert.equal(shell.top,0);
  assert.equal(shell.sideTop,shell.titleHeight);
  assert.equal(shell.titleRegion,'drag');
  assert.equal(shell.actionsRegion,'no-drag');
  assert.equal(await app.js("document.querySelectorAll('.window-controls button').length"),3);
  assert.ok(await app.js("document.querySelector('.window-controls').getBoundingClientRect().right<=innerWidth"));
  assert.deepEqual(await app.js("[...document.querySelectorAll('.sidebar nav button')].map(b=>b.innerText.trim())"),
    ['文献库','中英对照','知识图谱','文献讨论','文献对比','研究想法','科研任务']);
  const fresh=(await app.call('boot')).connection;
  assert.equal(fresh.keySet,false);
  assert.equal(fresh.model,'');
  assert.equal(fresh.baseUrl,'');
  assert.equal(fresh.embedding.mode,'bge');
  assert.equal(fresh.embedding.condaPrefix,'');
  assert.equal(fresh.embedding.path,'');
  assert.ok(fresh.channels.every(channel=>!channel.configured&&!channel.keySet));
  await app.click('快速上手');
  await until(()=>app.js("!!document.querySelector('.help-steps')"),'新手帮助');
  await app.click('关闭');
  await app.click('建立研究课题');
  await app.change('dialog input','论文阅读验收');
  await app.change('dialog textarea','统一基线后结果是否可比较？');
  await app.click('创建课题');
  await until(()=>app.js("Boolean(document.querySelector('.lit-shelf'))"),'文献库');
  const id=await app.js("document.querySelector('#active-research').value");
  assert.match(await app.js("document.querySelector('.library-heading p').innerText"),/统一基线/);
  const target=await app.js("(()=>{const r=document.querySelector('.lit-shelf').getBoundingClientRect();return {x:r.x+40,y:r.y+90};})()");
  const libraryCheck=process.argv.includes('--library')&&!process.argv.includes('--real-pdf');
  const fixture=libraryCheck?join(profile,'AgentClinic-sample.pdf'):pdf;
  if(libraryCheck)writeFileSync(fixture,translationFixture());
  const drag={...target,data:{items:[],files:[fixture],dragOperationsMask:1}};
  await app.send('Input.dispatchDragEvent',{type:'dragEnter',...drag});
  await app.send('Input.dispatchDragEvent',{type:'dragOver',...drag});
  await app.send('Input.dispatchDragEvent',{type:'drop',...drag});
  await until(()=>app.js("document.body.innerText.includes('正在提取文献原文')"),'导入反馈');
  await app.click('设置');
  await until(async()=> (await app.call('project.detail',{id})).files.length>0,'切页期间导入完成',120000);
  await app.click('文献库');
  await until(()=>app.js("Boolean(document.querySelector('.lit-paper'))"),'返回后文献可见');
  const screenshot=await app.send('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(profile,'文献库.png'),Buffer.from(screenshot.data,'base64'));
  await app.js("document.querySelector('.lit-paper').click()");
  await until(()=>app.js("Boolean(document.querySelector('.lit-summary'))"),'首次打开 PDF');
  await app.click('知识图谱');
  await app.click('文献关系');
  await until(()=>app.js("document.querySelector('.graph-network')?.innerText.includes('AgentClinic')"),'总结前已显示文献节点');
  await app.click('文献库');
  await until(()=>app.js("document.querySelector('.lit-summary').innerText.includes('配置模型后')"),'未配置模型时保留待总结任务');
  const baseUrl='http://127.0.0.1:'+mockModel.address().port+'/v1';
  await app.call('model.configure',{baseUrl,model:'fixture-model',key:'fixture-test-key'});
  await until(()=>app.js("document.querySelector('.lit-summary').innerText.includes('这是自动论文总结的验收文本')"),'配置模型后自动总结');
  await until(()=>app.js("document.querySelectorAll('#reading-section-method .katex').length===2"),'阅读卡公式');
  assert.equal(await app.js("document.querySelector('#reading-section-method strong')?.innerText"),'选择基线方法');
  assert.doesNotMatch(await app.js("document.querySelector('.lit-summary').innerText"),/\*\*|\$|\[\d+\]/);
  writeFileSync(join(profile,'阅读卡.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await app.click('原文 1');
  await until(()=>app.js("Boolean(document.querySelector('dialog .quote'))"),'总结引用回到原文');
  await app.click('关闭');
  const afterSummary=await app.call('usage.today');
  assert.equal(afterSummary.total,127);
  assert.equal(afterSummary.byKind.summary,123);
  assert.equal(afterSummary.byKind.other,4);
  assert.equal(summaryCalls,1);
  await app.click('知识图谱');
  await until(()=>app.js("document.querySelector('.graph-network')?.innerText.includes('自动生成主题')"),'阅读卡主题自动进入图谱');
  await app.click('文献库');
  await app.click('中英对照');
  await until(()=>app.js("Boolean(document.querySelector('.pdf-pane img')?.naturalWidth)"),'原文 PDF 载入');
  if(process.argv.includes('--library')){
    if(process.argv.includes('--pdf-repair')){
      // Reload the UI after configuring the fixture model through IPC.
      await app.close();
      app=await launch();
      await until(()=>app.js("document.body.innerText.includes('模型已配置')"),'读取模型配置');
      await app.click('中英对照');
      await until(()=>app.js("document.querySelector('.pdf-jump select')?.options.length===18"),'原文页数');
      await app.change('.pdf-jump select','3');
      await until(()=>app.js("document.querySelector('.pdf-pane img')?.alt.endsWith('第 3 页')"),'原文第三页');
      await app.click('翻译并编译本页');
      const target={projectId:id,fileId:(await app.call('project.detail',{id})).files[0].id,page:3};
      const load=()=>app.call('research.pdf.translated',target);
      await until(()=>app.js("!!document.querySelector('.pdf-pane:last-child .pdf-segment-hotspot:not(:disabled)')"),'生成对照',80000);
      const before=await load();
      assert.equal(before.blocks.length,12);
      assert.ok(before.blocks.every(block=>!block.missing));
      const index=before.blocks.findIndex(b=>b.source.includes('We challenge'));
      assert.ok(index>=0);
      await app.js("document.querySelectorAll('.pdf-pane:last-child .pdf-segment-hotspot')["+index+"].click()");
      await until(()=>app.js("!!document.querySelector('dialog textarea')"),'段落修订');
      await app.click('AI 重译这一段');
      await until(()=>app.js("!!document.querySelector('.pdf-edit-tools .ghost')"),'草稿');
      assert.equal((await load()).revision,before.revision);
      await app.change('dialog textarea','已校对的段落。');
      await app.click('保存并编译本页');
      await until(()=>app.js("!document.querySelector('dialog[open]')"),'保存单段译文',50000);
      const after=await load();
      assert.equal(after.blocks[index].text,'已校对的段落。');
      assert.ok(after.blocks.every((block,i)=>index===i||block.text===before.blocks[i].text));
      console.log('Packaged page 3 correction passed',after.blocks.length);
    }
    await app.click('沉浸阅读');
    await until(()=>app.js("document.querySelector('.sidebar').offsetWidth===0"),'沉浸模式');
    await app.js("document.querySelector('.pdf-divider').focus()");
    await app.send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
    await until(()=>app.js("document.querySelector('.pdf-divider').getAttribute('aria-valuenow')==='45'"),'调整栏宽');
    await app.click('退出沉浸');
    await app.click('文献库');
    await app.click('返回文献列表');
    await app.js("document.querySelector('.favorite-paper').click()");
    await app.click('多选');
    await app.click('全选筛选结果');
    await app.click('批量整理');
    await app.change('.organize-form input','待读');
    await app.click('应用');
    await until(()=>app.js("document.querySelector('.lit-paper em')?.textContent==='待读'"),'保存标签');
    await app.close();
    app=await launch();
    await until(()=>app.js("!!document.querySelector('.favorite-paper[aria-pressed=true]')&&document.querySelector('.lit-paper em')?.textContent==='待读'"),'重启保留收藏和标签');
    await app.click('科研任务');
    await until(()=>app.js("!!document.querySelector('.research-list-row')"),'科研任务');
    console.log('Packaged library checks passed',version);
  }else{
  await app.click('下一页');
  await until(()=>app.js("document.querySelector('.pdf-pane img')?.alt.endsWith('第 2 页')"),'原文第二页');
  const ordered=await app.js("(()=>{const [original,translation]=document.querySelectorAll('.pdf-panes>section');return original.getBoundingClientRect().left<translation.getBoundingClientRect().left;})()");
  assert.equal(ordered,true);
  await app.click('新建课题');
  await app.change('dialog input','论文阅读验收');
  assert.equal(await app.js("document.querySelector('#project-name-error')?.innerText"),'已有同名课题。可以在名称中写明研究对象或问题。');
  assert.equal(await app.js("document.querySelector('dialog button[type=submit]').disabled"),true);
  await app.click('取消');
  const duplicate=await app.call('project.create',{title:'论文阅读验收'});
  await app.close();
  app=await launch();
  const pickProject=id=>app.js(`(() => {
    document.querySelector('#active-research').click();
    const menu=document.querySelector('#research-project-menu');
    if(!menu.matches(':popover-open'))return false;
    const item=[...menu.querySelectorAll('button')].find(button=>button.value===${JSON.stringify(id)});
    item?.click();
    return Boolean(item);
  })()`);
  await until(()=>app.js(`[...document.querySelectorAll('#research-project-menu button')].some(button=>button.value===${JSON.stringify(duplicate.id)})`),'加载旧版同名课题');
  assert.ok(await pickProject(duplicate.id));
  await until(()=>app.js(`document.querySelector('#active-research').value!==${JSON.stringify(id)}&&document.querySelector('.lit-hero h1')?.textContent==='论文阅读验收'`),'打开同名的第二个课题');
  const duplicateId=await app.js("document.querySelector('#active-research').value");
  assert.match(await app.js(`[...document.querySelectorAll('#research-project-menu button')].find(button=>button.value===${JSON.stringify(id)}).querySelector('small').textContent`),/^研究问题 · 统一基线/);
  assert.equal(await app.js("document.querySelector('#research-project-menu button[aria-current=true] small').textContent"),'未导入文献');
  assert.equal(await app.js("document.querySelector('#active-research span').textContent"),'论文阅读验收');
  assert.equal(await app.js("document.querySelector('#active-research span').textContent"),'论文阅读验收');
  assert.equal((await app.call('project.detail',{id:duplicateId})).files.length,0);
  await app.click('重命名当前课题');
  await app.change('dialog input','另一课题');
  await app.click('保存名称');
  await until(()=>app.js("document.querySelector('.lit-hero h1')?.textContent==='另一课题'"),'更新当前课题名称');
  assert.equal(await app.js("document.querySelector('#active-research span').textContent"),'另一课题');
  assert.equal((await app.call('project.detail',{id})).project.title,'论文阅读验收');
  await app.click('重命名当前课题');
  await app.change('dialog input','论文阅读验收');
  assert.equal(await app.js("document.querySelector('dialog button[type=submit]').disabled"),true);
  await app.click('取消');
  assert.ok(await pickProject(id));
  await app.close();
  app=await launch();
  await until(()=>app.js("document.querySelector('.lit-summary').innerText.includes('这是自动论文总结的验收文本')"),'重开后保留总结');
  await app.click('中英对照');
  assert.equal((await app.call('usage.today')).total,127);
  await until(()=>app.js("document.querySelector('.pdf-jump select')?.value==='2'"),'重启恢复 PDF 页码');
  await app.click('翻译并编译本页');
  await until(()=>app.js("Boolean(document.querySelectorAll('.pdf-pane')[1].querySelector('img')?.naturalWidth)"),'XeLaTeX 译文 PDF 载入',80000);
  const pdfTopDifference=()=>app.js("(() => {const tops=[...document.querySelectorAll('.pdf-pane .pdf-region-page img')].map(image=>image.getBoundingClientRect().top);return tops.length===2?Math.abs(tops[0]-tops[1]):null;})()");
  assert.equal(await pdfTopDifference(),0);
  await app.change('select[aria-label="两栏缩放"]','150');
  await until(()=>app.js("[...document.querySelectorAll('.pdf-page-scroll')].every(pane=>pane.scrollHeight>pane.clientHeight+20)"),'放大后两栏均可滚动');
  const panePositions=()=>app.js("[...document.querySelectorAll('.pdf-page-scroll')].map(pane=>pane.scrollTop)");
  await app.js("(()=>{const pane=document.querySelectorAll('.pdf-page-scroll')[0]; pane.scrollTop=90; pane.dispatchEvent(new Event('scroll'));})()");
  assert.ok((await panePositions())[0]>0,'放大后原文滚动条可以移动');
  await until(()=>panePositions().then(([,translation])=>translation>0),'原文带动译文滚动');
  assert.ok((await pdfTopDifference())<=1);
  await app.js("(()=>{const pane=document.querySelectorAll('.pdf-page-scroll')[1]; pane.scrollTop=0; pane.dispatchEvent(new Event('scroll'));})()");
  await until(()=>pdfTopDifference().then(value=>value===0),'译文带动原文返回页首');
  await app.change('select[aria-label="两栏缩放"]','100');
  await app.click('放大查看');
  await until(()=>app.js("Boolean(document.querySelector('dialog .pdf-reading-sheet img')?.naturalWidth)"),'放大查看默认显示原页版式');
  await app.js("[...document.querySelectorAll('dialog button')].find(button=>button.textContent.trim()==='舒适阅读').click()");
  await until(()=>app.js("document.querySelector('dialog[open] .pdf-reading-text')!==null"),'打开统一字号的译文阅读');
  assert.equal(await app.js("getComputedStyle(document.querySelector('.pdf-reading-text')).fontSize"),'16px');
  await app.js("[...document.querySelectorAll('dialog button')].find(button=>button.textContent.trim()==='原页版式').click()");
  await until(()=>app.js("Boolean(document.querySelector('dialog .pdf-reading-sheet img')?.naturalWidth)"),'展开图表版式');
  await app.change('dialog select[aria-label="译文预览缩放"]','150');
  assert.equal(await app.js("document.querySelector('dialog .pdf-reading-sheet').style.width"),'150%');
  await app.click('关闭');
  assert.equal(await app.js("document.querySelectorAll('.pdf-pane')[1].querySelector('.pill')?.textContent"),'点击段落可修订');
  const pdfInfo=await app.call('research.pdf.info',{projectId:id,fileId:(await app.call('project.detail',{id})).files[0].id});
  assert.deepEqual(pdfInfo.completed,[2]);
  assert.equal(pageTranslationCalls,1);
  await app.click('重新翻译并编译');
  await until(()=>app.js("Array.from(document.querySelectorAll('.pdf-pane button')).some(b=>b.textContent.trim()==='重新翻译并编译'&&!b.disabled)"),'重新编译后更新 PDF',80000);
  assert.equal(pageTranslationCalls,2);
  const mainPaper=(await app.call('project.detail',{id})).files[0];
  const translatedPage=()=>app.call('research.pdf.translated',{projectId:id,fileId:mainPaper.id,page:2});
  const beforeEdit=await translatedPage();
  assert.ok(beforeEdit.blocks.length>1);
  await app.js("document.querySelector('.pdf-pane .pdf-segment-hotspot').click()");
  assert.equal(await app.js("document.querySelectorAll('.pdf-segment-hotspot[aria-pressed=true]').length"),2);
  await until(()=>app.js("Array.from(document.querySelectorAll('.pdf-region-hint button')).some(b=>b.textContent.trim()==='修订这一段'&&!b.disabled)"),'新版译稿段落可修订');
  assert.equal(await pdfTopDifference(),0);
  await app.click('修订这一段');
  await app.change('dialog textarea','这是局部修订后的中文。');
  await app.click('保存并编译本页');
  await until(async()=>{
    const error=await app.js("document.querySelector('.toast[role=alert]')?.innerText");
    if(error)throw new Error(error);
    return (await translatedPage()).blocks[0].edited;
  },'局部修订成功',80000);
  const afterEdit=await translatedPage();
  assert.equal(afterEdit.blocks[0].text,'这是局部修订后的中文。');
  assert.deepEqual(afterEdit.blocks.slice(1),beforeEdit.blocks.slice(1));
  assert.equal(pageTranslationCalls,2);
  await until(()=>app.js("!document.querySelector('dialog[open]')"),'修订对话框已关闭');
  await app.click('上一页');
  await until(()=>app.js("document.querySelector('.pdf-pane img')?.alt.endsWith('第 1 页')&&document.querySelector('.pdf-pane img').complete"),'缓存原文第一页');
  const flipStart=performance.now();
  await app.click('下一页');
  const flipReady=()=>app.js("(()=>{const image=document.querySelector('.pdf-pane img');return Boolean(image?.alt.endsWith('第 2 页')&&image.complete&&image.naturalWidth);})()");
  let flipped=await flipReady();
  while(!flipped&&performance.now()-flipStart<2000){await wait(5);flipped=await flipReady();}
  assert.ok(flipped,'缓存页未能恢复');
  const cachedFlipMs=Math.round(performance.now()-flipStart);
  assert.ok(cachedFlipMs<150,'缓存页翻页耗时 '+cachedFlipMs+'ms');
  await app.js("document.querySelector('.lit-excerpt-panel').open=true");
  writeFileSync(join(profile,'中英对照.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await until(()=>app.js("document.querySelector('.research-usage').innerText.includes('187')"),'顶部实时用量');
  await app.js("document.querySelector('.research-usage').click()");
  await until(()=>app.js("document.querySelector('dialog')?.innerText.includes('双语翻译')"),'打开用量明细');
  assert.deepEqual((await app.call('usage.today')).byKind,{summary:123,translation:60,discussion:0,comparison:0,other:4});
  assert.equal(summaryCalls,1);
  await app.click('关闭');
  await app.click('文献库');
  await app.click('返回文献列表');
  const bounds=await app.js("(()=>{const r=document.querySelector('.lit-shelf').getBoundingClientRect();return {x:r.x+40,y:r.y+90};})()");
  const nextDrag={...bounds,data:{items:[],files:[secondPdf],dragOperationsMask:1}};
  for(const type of ['dragEnter','dragOver','drop'])await app.send('Input.dispatchDragEvent',{type,...nextDrag});
  await until(async()=>(await app.call('project.detail',{id})).files.length===2,'导入第二篇 PDF');
  await app.click('文献讨论');
  await until(()=>app.js("document.querySelectorAll('.lit-checklist input').length===2"),'讨论同时列出历史和新文献');
  await app.js("document.querySelectorAll('.lit-checklist input').forEach(e=>e.click())");
  await app.click('方法与结果');
  await app.click('开始文献讨论');
  await until(async()=>{
    const {runs}=await app.call('project.detail',{id});
    return runs.some(run=>run.status==='completed');
  },'文献讨论完成',25000);
  const finalUsage=await app.call('usage.today');
  assert.ok(discussionCalls>1);
  assert.equal(finalUsage.byKind.discussion,(discussionCalls-1)*8);
  assert.equal(finalUsage.unreported,1);
  assert.equal(summaryCalls,2);
  assert.equal(finalUsage.total,187+123+finalUsage.byKind.discussion);
  const {runs}=await app.call('project.detail',{id});
  const {run}=await app.call('run.detail',{id:runs.find(item=>item.status==='completed').id});
  assert.equal(run.fileIds.length,2);
  await until(()=>app.js("Boolean(document.querySelector('.research-followup textarea'))"),'显示追问入口');
  assert.match(await app.js("document.querySelector('.meeting-overview').innerText"),/两组可比较/);
  assert.match(await app.js("document.querySelector('.meeting-overview .research-answer').innerText"),/先匹配样本来源/);
  assert.deepEqual(await app.js("Array.from(document.querySelectorAll('.research-answer tbody tr'),row=>row.cells[2].innerText)"),['87.5','91.3']);
  await app.click('打开报告');
  assert.equal(await app.js("document.querySelectorAll('.report-body .research-answer tbody tr').length"),2);
  await app.click('返回讨论');
  assert.doesNotMatch(await app.js("document.querySelector('.meeting-overview').innerText"),/\[(?:\d+|:\d+)\]|原文 1/);
  const started=discussionCalls;
  await app.change('.research-followup textarea','请说明还需要做什么对照。');
  await app.click('发送追问');
  await until(()=>app.js("document.querySelector('.research-rounds')?.innerText.includes('第 1 轮') && Boolean(document.querySelector('.research-followup textarea'))"),'完成第一条追问');
  assert.equal(discussionCalls,started+1);
  assert.equal(await app.js("document.querySelectorAll('.research-answer table').length"),0);
  await app.change('.research-followup textarea','再具体解释样本量。');
  await app.click('发送追问');
  await until(()=>app.js("document.querySelector('.research-rounds')?.innerText.includes('第 2 轮') && Boolean(document.querySelector('.research-followup textarea'))"),'完成第二条追问');
  assert.equal(discussionCalls,started+2);
  await app.click('重新细读并回答');
  await until(()=>app.js("document.querySelector('.research-rounds')?.innerText.includes('第 3 轮') && Boolean(document.querySelector('.research-followup textarea'))"),'重新细读原问题并保留历次回答');
  assert.equal(discussionCalls,started+3);
  writeFileSync(join(profile,'连续讨论.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await app.click('打开报告');
  assert.doesNotMatch(await app.js("document.querySelector('.report-body').innerText"),/\[(?:\d+|:\d+)\]|原文 1/);
  await app.click('返回讨论');
  await app.click('记为研究想法');
  await until(()=>app.js("document.querySelector('.idea-editor input')?.value.includes('样本量')"),'讨论生成有来源的想法草稿');
  await app.click('保存想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('查看原讨论')"),'可回到原讨论');
  await app.click('查看原讨论');
  await app.click('全部文献讨论');
  assert.equal(await app.js("document.querySelectorAll('.research-discussions .file-button').length"),1);
  assert.match(await app.js("document.querySelector('.discussion-history-row').innerText"),/4 轮/);
  await app.click('移到回收站');
  await until(()=>app.js("document.querySelector('.discussion-history-feedback')?.innerText.includes('撤销')"),'整场讨论移入回收站');
  assert.equal((await app.call('project.detail',{id})).runs.length,0);
  await app.click('撤销');
  await until(()=>app.js("Boolean(document.querySelector('.discussion-history .file-button'))"),'撤销后恢复整场讨论');
  await app.js("document.querySelector('.discussion-history .file-button').click()");
  await until(()=>app.js("Boolean(document.querySelector('.research-rounds details'))"),'恢复后历史轮次可打开');
  await app.js("document.querySelector('.research-rounds details').open=true");
  await app.click('从这一轮重新讨论');
  assert.match(await app.js("document.querySelector('.lit-discuss-start textarea').value"),/比较所选论文/);
  await app.click('开始文献讨论');
  await until(async()=> (await app.call('project.detail',{id})).discussions.filter(thread=>thread.status==='completed').length===2,'从原轮次创建独立讨论');
  await app.click('全部文献讨论');
  await app.click('管理');
  await app.js("document.querySelectorAll('.discussion-history-row input').forEach(input=>input.click())");
  await app.click('移除所选 2 场');
  await until(()=>app.js("document.querySelector('.discussion-history-feedback')?.innerText.includes('2 场')"),'批量移除成功');
  await app.click('回收站（2）');
  await app.click('管理');
  await app.js("document.querySelectorAll('.discussion-history-row input').forEach(input=>input.click())");
  await app.click('彻底删除所选');
  await app.js("Array.from(document.querySelectorAll('dialog button')).find(button=>button.innerText.trim()==='彻底删除').click()");
  await until(()=>app.js("document.querySelector('.discussion-history')?.innerText.includes('回收站为空')"),'永久删除后回收站为空');
  const retainedIdeas=(await app.call('research.studio',{projectId:id})).ideas;
  assert.equal(retainedIdeas.find(idea=>idea.title.includes('样本量')).source.refs.length,2);

  await app.click('文献对比');
  await until(()=>app.js("document.querySelectorAll('.compare-start .lit-checklist input').length===2"),'侧栏直接打开文献选择');
  await app.click('文献库');
  await app.click('多选');
  await app.js("document.querySelectorAll('.paper-picker input').forEach(input=>input.click())");
  await app.click('对比 2–4 篇');
  assert.equal(await app.js("document.querySelectorAll('.compare-start .lit-checklist input:checked').length"),2);
  await app.change('.compare-start input[maxlength="240"]','关注实验条件');
  await app.click('生成对比表');
  await until(()=>supplementCalls===1,'补查请求已发出');
  await app.click('科研任务');
  await until(()=>app.js("document.body.innerText.includes('定向补查')"),'任务页显示补查进度');
  await app.click('暂停对比');
  await until(async()=> (await app.call('research.tasks',{projectId:id})).comparisons[0]?.status==='paused','对比已暂停');
  await app.close();
  app=await launch();
  await app.click('科研任务');
  await until(()=>app.js("document.body.innerText.includes('定向补查')"),'重启后显示补查检查点');
  await app.click('继续任务');
  await app.click('继续');
  await app.click('研究想法');
  await until(async()=> (await app.call('research.studio',{projectId:id})).comparisons.length===1,'切页期间对比完成');
  await app.click('文献库');
  await app.click('对比记录');
  await until(()=>app.js("document.querySelector('.comparison-table')?.innerText.includes('验收方法 2')"),'显示对比矩阵');
  assert.equal(comparisonCalls,3);
  assert.equal(supplementCalls,2);
  assert.equal((await app.call('usage.today')).byKind.comparison,102);
  assert.match(await app.js("document.querySelector('.comparison-assessment').innerText"),/定向补查新增/);
  assert.doesNotMatch(await app.js("document.querySelector('.comparison-table').innerText"),/\[1\]|来源填错的内容/);
  assert.match(await app.js("document.querySelector('.comparison-table').innerText"),/当前片段资料不足/);
  await app.js("document.querySelector('.comparison-table details').open=true;document.querySelector('.comparison-table .lit-link').click()");
  await until(()=>app.js("Boolean(document.querySelector('dialog .quote'))"),'从对比表跳到原文');
  await app.click('关闭');
  const sourceScroll=await app.js("(()=>{const content=document.querySelector('.content');content.scrollTop=210;return content.scrollTop;})()");
  await app.click('预览 PDF 页');
  await until(()=>app.js("Boolean(document.querySelector('dialog .preview img')?.naturalWidth)"),'对比可直接加载 PDF 页');
  await app.click('返回对比矩阵');
  assert.equal(await app.js("document.querySelector('.content').scrollTop"),sourceScroll);
  assert.equal(await app.js("document.querySelector('.comparison-table details').open"),true);
  writeFileSync(join(profile,'文献对比.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await app.click('保存为研究想法');
  await app.change('.idea-editor input','实验条件一致后重新比较');
  await app.change('.idea-editor select','验证中');
  await app.click('保存想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('实验条件一致后重新比较')"),'对比想法保存成功');
  await app.close();
  app=await launch();
  await app.click('研究想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('验证中')"),'重启后恢复想法和状态');
  await app.click('编辑');
  await app.change('.idea-editor select','已复盘');
  await app.click('保存想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('已复盘')"),'保存后再次编辑');
  await app.click('查看原对比');
  await until(()=>app.js("Boolean(document.querySelector('.comparison-assessment'))"),'重启后回到所链接的对比历史');
  await app.click('分析结合点');
  await until(()=>app.js("document.querySelector('.combination-result')?.innerText.includes('双篇结合验收方案')"),'历史对比就地生成论文结合方案');
  assert.equal(comparisonCalls,3);
  await app.js("document.querySelector('.combination-result details summary').click()");
  assert.equal(await app.js("document.querySelectorAll('.combination-result .graph-idea-evidence').length"),2);
  await app.click('继续追问');
  assert.match(await app.js("document.querySelector('.lit-discuss-start textarea').value"),/双篇结合验收方案/);
  assert.equal(await app.js("document.querySelectorAll('.lit-discuss-start input:checked').length"),2);
  await app.click('文献对比');
  await until(()=>app.js("Boolean(document.querySelector('.combination-result'))"),'结合方案可离页后回看');
  await app.js("Array.from(document.querySelectorAll('.combination-result button')).find(button=>button.innerText.trim()==='保存为研究想法').click()");
  await app.click('保存想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('双篇结合验收方案')"),'结合方案可保存为研究想法');
  await app.click('知识图谱');
  await until(()=>app.js("Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()==='只看共同主题'&&!b.disabled)"),'共同主题可用');
  await app.click('只看共同主题');
  await until(()=>app.js("document.querySelector('.graph-inspector')?.innerText.includes('共同主题 · 2 篇')"),'共同主题连接两篇文献');
  assert.equal(await app.js("document.querySelectorAll('.graph-inspector article').length"),2);
  assert.ok(await app.js("(()=>{const canvas=document.querySelector('.graph-network canvas');return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((value,index)=>index%4===3&&value>0)})()"));
  writeFileSync(join(profile,'知识图谱.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await app.click('展开主题分支');
  const branchPaper=(await app.call('project.detail',{id})).files.find(file=>file.name.includes('Meridian'));
  for(const [paper,method] of [[mainPaper,'验收做法甲'],[branchPaper,'验收做法乙']]){
    await app.click('展开 '+paper.name.replace(/\.pdf$/iu,''));
    await until(()=>app.js("document.querySelector('.graph-branch-tree')?.innerText.includes('具体用途验收')"),'加载论文的图谱分支');
    await app.click('展开 具体用途验收');
    await app.click('展开 '+method);
    await app.js("Array.from(document.querySelectorAll('.graph-branch-label')).find(node=>node.lastElementChild.textContent==='对照实验验收').click()");
    assert.match(await app.js("document.querySelector('.graph-branch-inspector').innerText"),/评价指标\s+准确率/u);
    await app.js(`Array.from(document.querySelectorAll('.graph-branch-label')).find(node=>node.lastElementChild.textContent===${JSON.stringify(method)}).click()`);
    await app.click('选用这个方法');
  }
  await app.click('分析这两个方法能否结合');
  await until(()=>app.js("document.querySelector('.graph-picked .combination-result')?.innerText.includes('待验证想法')"),'对接选中的两项具体做法');
  await app.click('移除 验收做法甲');
  await app.click('移除 验收做法乙');
  await app.click('收起主题分支');
  await app.click('探索创新线索');
  const extraTopic=await app.js("document.querySelector('.graph-explore-fields select option:nth-child(2)')?.value");
  assert.ok(extraTopic);
  await app.change('.graph-explore-fields select',extraTopic);
  await app.change('.graph-explore-fields > label select','gap');
  await app.change('.graph-explorer textarea','核对跨场景实验缺口');
  await app.click('生成可检验的想法');
  await until(()=>app.js("document.querySelector('.graph-explore-results')?.innerText.includes('图谱探索验收假设')"),'组合主题生成探索结果');
  assert.equal(await app.js("document.querySelectorAll('.graph-topic-chips button').length"),2);
  await app.js("document.querySelector('.graph-explore-results details summary').click()");
  assert.equal(await app.js("document.querySelectorAll('.graph-idea-evidence').length"),2);
  await app.click('保存为研究想法');
  await until(()=>app.js("document.querySelector('.graph-explore-results')?.innerText.includes('打开研究想法')"),'保存探索想法');
  await app.click('打开研究想法');
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('图谱探索验收假设')"),'研究想法显示图谱来源');
  await app.js("Array.from(Array.from(document.querySelectorAll('.idea-card')).find(card=>card.querySelector('h2')?.innerText==='图谱探索验收假设').querySelectorAll('summary')).find(summary=>summary.textContent==='分析记录与原文').click()");
  await until(()=>app.js("document.querySelector('.idea-grid')?.innerText.includes('cross domain ablation replication')"),'从想法回看查新词与原文');
  const savedIdeas=(await app.call('research.studio',{projectId:id})).ideas;
  const trackedIdea=savedIdeas.find(idea=>idea.title==='图谱探索验收假设');
  assert.ok(trackedIdea);
  const cardButton=label=>app.js(`(()=>{
    const card=Array.from(document.querySelectorAll('.idea-card')).find(item=>item.querySelector('h2')?.textContent==='图谱探索验收假设');
    Array.from(card.querySelectorAll('button')).find(button=>button.textContent.trim()===${JSON.stringify(label)}).click();
  })()`);
  await until(async()=>((await app.call('research.idea.tools',{projectId:id})).sources[trackedIdea.id]?.length===2),'图谱想法保留来源文件');
  await cardButton('检查最薄弱的一步');
  assert.equal(await app.js("document.querySelectorAll('.weakness-papers input:checked').length"),2);
  await app.click('开始检查');
  await until(()=>app.js("document.querySelector('dialog .novelty-results')?.textContent.includes('两种方法能使用相同输入。')"),'前提检查显示原文与验证条件');
  await app.click('关闭');
  await cardButton('查查有没有人做过');
  assert.equal(await app.js("document.querySelector('dialog input[type=checkbox]').disabled"),false);
  assert.equal(await app.js("document.querySelector('dialog input').value"),'cross domain ablation replication');
  await app.change('dialog input','AgentClinic benchmark');
  await app.click('开始查新');
  await until(()=>app.js("document.querySelector('.novelty-results')?.innerText.includes('部分重合')"),'查新返回原文和差异');
  assert.ok((await app.call('research.idea.tools',{projectId:id})).settings.find(row=>row.id===trackedIdea.id).check.rows.some(row=>row.ref&&row.quote));
  await app.click('关闭');
  await cardButton('按我的条件改方案');
  await app.js(`Array.from(document.querySelectorAll('dialog textarea')).slice(0,3).forEach((element,index)=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,['小规模样本','人工基线','比较两种评分'][index]);
    element.dispatchEvent(new Event('input',{bubbles:true}));
  })`);
  await app.click('起草实验步骤和指标');
  await until(()=>app.js("Array.from(document.querySelectorAll('dialog textarea')).some(element=>element.value.includes('配对一致率'))"),'根据条件起草方案');
  assert.equal(await app.js("document.querySelectorAll('dialog textarea')[5].value"),'');
  await app.click('保存实验方案');
  await until(()=>app.js("!document.querySelector('dialog[open]')"),'保存实验方案后关闭');
  await cardButton('持续跟踪新文献');
  await until(async()=>Boolean((await app.call('research.idea.tools',{projectId:id})).settings.find(row=>row.id===trackedIdea.id).trackingSince),'开启新论文跟踪');
  await app.click('知识图谱');
  await until(()=>app.js("Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()==='只看共同主题'&&!b.disabled)"),'返回图谱加载完成');
  await app.click('只看共同主题');
  await app.click('对比相关论文');
  await until(()=>app.js("document.querySelectorAll('.compare-start .lit-checklist input:checked').length===2"),'从共同主题进入两篇论文对比');
  await app.click('知识图谱');
  await app.js("document.querySelector('.graph-claims > summary').click()");
  await app.change('.research-inline-form input','跨数据集仍有提升');
  await app.click('添加主张');
  await until(()=>app.js("document.querySelector('.research-workspace').innerText.includes('跨数据集仍有提升')"),'新建主张');
  await app.click('关联原文');
  const ref=await app.js("document.querySelector('.research-list-row form select option:nth-child(2)')?.value");
  assert.ok(ref);
  await app.change('.research-list-row form select',ref);
  await app.change('.research-list-row form input','需要相同数据划分');
  await app.click('保存证据关系');
  await until(()=>app.js("document.querySelector('.claim-evidence')?.innerText.includes('需要相同数据划分')"),'主张关联实验条件与原文');
  await app.js("document.querySelector('.claim-evidence .lit-link').click()");
  await until(()=>app.js("Boolean(document.querySelector('dialog .quote'))"),'主张原文可定位');
  await app.click('关闭');

  const batchFile=join(profile,'翻译恢复测试.pdf');
  writeFileSync(batchFile,translationFixture());
  await app.click('文献库');
  const listBounds=await app.js("(()=>{const r=document.querySelector('.lit-shelf').getBoundingClientRect();return {x:r.x+40,y:r.y+90};})()");
  const batchDrag={...listBounds,data:{items:[],files:[batchFile],dragOperationsMask:1}};
  for(const type of ['dragEnter','dragOver','drop'])await app.send('Input.dispatchDragEvent',{type,...batchDrag});
  await until(()=>app.js("Array.from(document.querySelectorAll('.lit-paper')).some(item=>item.innerText.includes('翻译恢复测试'))"),'导入翻译测试文档',120000);
  await app.js("Array.from(document.querySelectorAll('.lit-paper')).find(item=>item.innerText.includes('翻译恢复测试')).click()");
  await app.click('打开中英对照');
  await until(()=>app.js("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='翻译整篇并编译'&&!b.disabled)"),'整篇翻译入口');
  await until(()=>app.js("Boolean(document.querySelector('.pdf-region-page img')?.complete)"),'原文 PDF 已显示');
  await app.click('框选图表');
  const corners=await app.js(`(()=>{
    const target=document.querySelector('.pdf-region-page');
    target.scrollIntoView({block:'start'});
    const rect=target.getBoundingClientRect();
    return {x:rect.left+rect.width*.04,y:rect.top+rect.height*.05,dx:rect.width*.7,dy:rect.height*.12};
  })()`);
  await app.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:corners.x,y:corners.y});
  await app.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:corners.x+corners.dx,y:corners.y+corners.dy});
  await app.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:corners.x+corners.dx,y:corners.y+corners.dy});
  await until(()=>app.js("Boolean(document.querySelector('.figure-question img')?.complete)"),'从原文框选并渲染真实图像');
  await app.change('.figure-question form textarea','表中的对照是什么？');
  await app.click('问这张图表');
  await until(()=>app.js("document.querySelector('.figure-answer')?.innerText.includes('核对表头及单位')"),'视觉模型收到框选图像');
  await app.click('关闭');
  await app.click('中英对照');
  await app.click('翻译整篇并编译');
  await until(()=>secondTranslationAttempts===1,'后台翻译已进入第二页',80000);
  await app.js(`(()=>{
    const picker=document.querySelector('.pdf-jump select');
    const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;
    for(const page of ['2','1','2']){
      set.call(picker,page);picker.dispatchEvent(new Event('change',{bubbles:true}));
    }
  })()`);
  await until(()=>app.js("document.querySelector('.pdf-pane img')?.alt.endsWith('第 2 页')"),'后台翻译中连翻定位到最后一页');
  await app.click('科研任务');
  await until(()=>secondTranslationAttempts===1,'整篇翻译从第一页进行到第二页',80000);
  await app.click('暂停翻译');
  await until(async()=> (await app.call('research.tasks',{projectId:id})).translations[0]?.status==='paused','翻译已暂停');
  await app.close();
  app=await launch();
  await app.click('科研任务');
  await until(()=>app.js("document.body.innerText.includes('已译 1 / 2 页')"),'重启后恢复已译第一页');
  await app.click('继续翻译');
  await until(async()=> (await app.call('research.tasks',{projectId:id})).translations[0]?.translated===2,'从第二页续跑完成',80000);
  assert.equal(secondTranslationAttempts,2);
  await app.click('研究想法');
  await until(()=>app.js("document.querySelector('.idea-workbench')&&document.body.innerText.includes('提供了一个可补充的对照场景')"),'新论文反馈在重启后可回看',80000);
  const tools=(await app.call('research.idea.tools',{projectId:id})).settings.find(row=>row.id===trackedIdea.id);
  assert.match(tools.plan.steps,/固定测试集\n2\. 对照/);
  assert.ok(tools.check.rows.length);
  await app.click('知识图谱');
  await app.click('探索创新线索');
  await until(()=>app.js("document.querySelector('.graph-explore-results')?.innerText.includes('图谱探索验收假设')"),'重启后恢复探索历史');
  const researchFiles=(await app.call('project.detail',{id})).files;
  const otherPaper=researchFiles.find(file=>file.name.includes('Meridian'));
  const method=(await app.call('research.graph.methods',{projectId:id,fileId:mainPaper.id,kind:'method'}))[0];
  const design=(await app.call('research.graph.methods',{projectId:id,fileId:otherPaper.id,kind:'design'}))[0];
  const handoff=await app.call('research.graph.explore',{projectId:id,mode:'handoff',fileIds:[mainPaper.id,otherPaper.id],
    selection:[method,design],focus:'统一基线后结果是否可比较？'});
  assert.equal(handoff.ideas[0].evidence.length,2);
  assert.match(handoff.ideas[0].handoff.conflicts,/评估任务/);
  await app.click('文献库');
  await until(()=>app.js("Boolean(document.querySelector('.focused-reading'))"),'阅读卡显示当前问题');
  await app.click('按问题分析');
  await until(()=>app.js("document.querySelector('.focused-reading')?.innerText.includes('跨场景证据仍待核对')"),'阅读卡分析给出原文与待核查问题');
  await app.click('核实这条结论');
  await until(()=>app.js("document.querySelector('.finding-review-result')?.innerText.includes('确定了对照范围')"),'阅读卡结论显示核实结果');
  await app.click('查看 PDF 原文');
  await until(()=>app.js("Boolean(document.querySelector('dialog .preview img'))"),'核实依据定位原始 PDF');
  await app.click('关闭');
  await app.click('返回文献列表');
  await app.click('本周组会简报');
  await until(()=>app.js("Boolean(document.querySelector('.brief-pick input'))"),'组会简报可选择已阅读论文');
  await app.js("document.querySelector('.brief-pick input').click()");
  await app.click('生成简报草稿');
  await until(()=>app.js("document.querySelector('dialog textarea')?.value.includes('统一基线')"),'简报含课题问题');
  await app.click('保存简报');
  await until(async()=>Boolean((await app.call('research.brief.options',{projectId:id})).draft),'保存可编辑简报');
  await app.click('关闭');
  await app.click('搜索课题');
  await app.change('dialog input','AgentClinic');
  await app.click('搜索');
  await until(()=>app.js("document.querySelector('.project-search-results')?.innerText.includes('AgentClinic')"),'课题搜索显示原文和题录');
  await app.js("Array.from(document.querySelectorAll('[data-kind=paper] .project-search-hit')).find(button=>!button.innerText.includes('文献题录')).click()");
  await until(()=>app.js("Boolean(document.querySelector('dialog .preview img'))"),'从课题搜索定位 PDF 原页');
  await app.js("document.querySelector('dialog .preview').closest('dialog').querySelector('[aria-label=关闭]').click()");
  assert.ok(await app.js("document.querySelector('dialog[open] .project-search-results mark')?.textContent.toLowerCase()==='agentclinic'"));
  await app.click('关闭');
  await app.js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))");
  await until(()=>app.js("document.querySelector('dialog[open] input')?.value==='AgentClinic'"),'快捷键重新打开时保留上次关键词');
  await app.call('research.glossary.save',{projectId:id,term:{source:'AgentClinic',target:'智能诊疗基准'}});
  await app.change('dialog input','智能诊疗基准');
  await app.click('搜索');
  await until(()=>app.js("document.querySelector('.project-search-results')?.textContent.includes('通过课题术语匹配')"),'中文课题术语匹配英文原文');
  await app.click('关闭');
  await app.click('知识图谱');
  await app.click('只看共同主题');
  await app.click('哪些结论有分歧');
  await app.change('.graph-disagreements input','两个实验能直接比较吗？');
  await app.click('核对论文结论');
  await until(()=>app.js("document.querySelector('.disagreement-results')?.innerText.includes('实验条件不同，暂不可直接比较')"),'图谱显示可核对的实验条件分歧',90000);
  await app.js("Array.from(document.querySelectorAll('.disagreement-results button')).find(button=>button.textContent.trim()==='保存为研究想法').click()");
  await until(()=>app.js("Array.from(document.querySelectorAll('[id^=research-idea-]')).some(card=>card.offsetWidth>0&&card.querySelector('h2')?.textContent==='固定数据与实验设置后，能否复现差异？')"),'从图谱保存待验证问题');
  await app.click('设置');
  await until(()=>app.js("document.querySelector('.storage-totals')?.innerText.includes('其中已编辑译稿')"),'存储统计展示原件与编辑后的译稿');
  const usageBefore=await app.call('research.storage');
  assert.ok(usageBefore.originals.count>=2&&usageBefore.edited.count>=1);
  if(await app.js("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='清理可重建预览'&&!b.disabled)")){
    await app.click('清理可重建预览');await app.click('清理预览');
    await until(()=>app.js("document.querySelector('.research-storage [role=status]')?.textContent.includes('已清理')"),'确认并清理可重建预览');
    const usageAfter=await app.call('research.storage');
    assert.deepEqual(usageAfter.edited,usageBefore.edited);
    assert.deepEqual(usageAfter.originals,usageBefore.originals);
  }
  await app.click('新建课题');
  await app.change('dialog input','批量导入进度验收');
  await app.click('创建课题');
  await until(()=>app.js("document.querySelector('.lit-hero h1')?.textContent==='批量导入进度验收'"),'打开批量导入课题');
  await app.js(`(()=>{
    let completed=false;
    window.__qaImportSteps=[];
    const stop=window.council.subscribe(event=>{
      if(completed)return;
      if(event.importedFile)window.__qaImportSteps.push(event.importedFile.name);
      if(event.importProgress)window.__qaImportSteps.push(event.importProgress.done+'/'+event.importProgress.total);
      if(event.importProgress===null){completed=true;stop();}
    });
  })()`);
  const shelf=await app.js("(()=>{const r=document.querySelector('.lit-shelf').getBoundingClientRect();return {x:r.x+40,y:r.y+90};})()");
  const multiDrag={...shelf,data:{items:[],files:[batchFile,pdf],dragOperationsMask:1}};
  for(const type of ['dragEnter','dragOver','drop'])await app.send('Input.dispatchDragEvent',{type,...multiDrag});
  await until(()=>app.js("window.__qaImportSteps.length===4"),'批量导入逐篇报告进度',120000);
  assert.deepEqual(await app.js("window.__qaImportSteps"),['0/2','翻译恢复测试.pdf','1/2',pdf.split(/[\\/]/).at(-1)]);

  await app.click('设置');
  await until(()=>app.js("Array.from(document.querySelectorAll('.model-channel img')).filter(image=>image.naturalWidth>0).length===4"),'四个官方渠道图标随应用加载');
  await app.click('Ollama');
  await until(()=>app.js("Boolean(document.querySelector('.ollama-hardware'))"),'选中 Ollama 自动读取本机配置',18000);
  assert.match(await app.js("document.querySelector('.ollama-hardware').innerText"),/处理器[\s\S]*内存[\s\S]*显卡/u);
  const settingsBounds=()=>app.js("Array.from(document.querySelectorAll('.settings-connection-grid > .card')).map(card => card.getBoundingClientRect().toJSON())");
  await app.send('Emulation.setDeviceMetricsOverride',{width:1400,height:900,deviceScaleFactor:1,mobile:false});
  const [modelCard,displayCard]=await settingsBounds();
  assert.ok(modelCard.left<displayCard.left&&Math.abs(modelCard.top-displayCard.top)<1&&Math.abs(modelCard.bottom-displayCard.bottom)<1);
  writeFileSync(join(profile,'模型渠道.png'),Buffer.from((await app.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await app.send('Emulation.setDeviceMetricsOverride',{width:1080,height:900,deviceScaleFactor:1,mobile:false});
  const [narrowModel,narrowDisplay]=await settingsBounds();
  assert.ok(Math.abs(narrowModel.left-narrowDisplay.left)<1&&narrowDisplay.top>narrowModel.bottom);
  await app.send('Emulation.clearDeviceMetricsOverride');
  await app.change('.model-connection input',baseUrl);
  await app.click('重新检测');
  await until(()=>app.js("document.querySelector('.ollama-status')?.innerText.includes('1 个已安装模型')"),'本地 Ollama 模型列表',18000);
  assert.match(await app.js("document.querySelector('.ollama-check select').selectedOptions[0].textContent"),/fixture-local:latest.*Q4_K_M/u);
  assert.equal(await app.js("Boolean(document.querySelector('.model-connection input[type=password]'))"),false);
  await app.click('测试并启用');
  await until(()=>app.js("document.querySelector('.model-channel-status')?.innerText.includes('Ollama · fixture-local:latest')"),'无密钥启用 Ollama');
  assert.ok(localProbe);
  const modelBoot=(await app.call('boot')).connection;
  assert.equal(modelBoot.keySet,true);
  assert.equal(modelBoot.channels.find(item=>item.id==='ollama').keySet,false);
  assert.equal(modelBoot.channels.find(item=>item.id==='custom').keySet,true);
  assert.doesNotMatch(JSON.stringify(modelBoot),/fixture-test-key/u);
  await app.click('自定义');
  await app.click('获取模型列表');
  await until(()=>app.js("Boolean(document.querySelector('.model-connection datalist option[value=fixture-model]'))"),'切回后可沿用自定义渠道密钥');
  await app.click('测试并启用');
  await until(()=>app.js("document.querySelector('.model-channel-status')?.innerText.includes('自定义 · fixture-model')"),'切回旧自定义连接');

  console.log(JSON.stringify({version,importAcrossViews:true,restoredProject:true,restoredReader:true,restoredDraft:true,evidenceGraph:true,automaticSummary:true,followups:2,comparisonAcrossViews:true,resumedSupplement:true,resumedTranslation:true,restoredIdeas:true,claimAnchors:true,focusReview:true,localPdfEdit:true,methodHandoff:true,groupBrief:true,cachedFlipMs,comparisonReturn:true,batchPageNavigation:true,perFileImport:true,projectSearch:true,disagreementToIdea:true,storageReport:true,tokens:(await app.call('usage.today')).total,unreported:finalUsage.unreported,screenshot:retainedProfile?join(profile,'文献对比.png'):undefined}));
  }
}finally{
  try{
    await app?.close();
  }finally{
    await new Promise(resolve=>mockModel.close(resolve));
    if(!retainedProfile&&profile)rmSync(profile,{recursive:true,force:true,maxRetries:3});
  }
}
