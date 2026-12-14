const { app, BrowserWindow, dialog } = require('electron');
const { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');

const output = resolve('.local-data', 'chat-smoke');
const profile = join(output, 'profile-' + process.pid);
mkdirSync(profile, { recursive: true });
const log = text => appendFileSync(join(output, 'smoke.log'), process.pid + ' ' + text + '\n');
process.env.COUNCIL_DATA_DIR = profile;
const fixture = join(output, '会议材料.pdf');
const longFixture = join(output, '14 页验收论文.pdf');
let selectedAttachment=fixture;
const resources = resolve(process.env.COUNCIL_SMOKE_DISTRIBUTION || '.cache/windows-build/win-unpacked', 'resources');
process.env.COUNCIL_PYTHON = join(resources, 'python-runtime', 'python.exe');
process.env.COUNCIL_PYTHON_LIBS = join(resources, 'python-libs');
process.env.COUNCIL_EMBEDDING_DIR = join(resources, 'embedding');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedAttachment] });
dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: join(profile, options.defaultPath) });
dialog.showErrorBox = (title, message) => log(title + ' ' + message);

const fixtureScript = String.raw`
import sys
import fitz
from PIL import Image, ImageDraw, ImageFont
image = Image.new('RGB', (1000, 450), 'white')
font = ImageFont.truetype(r'C:\Windows\Fonts\msyh.ttc', 55)
draw = ImageDraw.Draw(image)
draw.text((65, 100), '本次会议预算：三万元', font=font, fill='black')
draw.text((65, 240), '先试点，再评估', font=font, fill='black')
image.save(sys.argv[1], 'PDF')
with fitz.open(sys.argv[1]) as doc:
    assert len(doc) == 1 and not doc[0].get_text().strip()
with fitz.open() as doc:
    for index in range(1, 15):
        page = doc.new_page()
        page.insert_text((50, 80), f'Page {index}. Readable article text about experimental design and evidence.')
        if index == 14:
            page.insert_text((50, 124), 'Equation (8): J(A,B)=size(intersection)/size(union)')
    doc.save(sys.argv[2])
`;
const seed = spawnSync(process.env.COUNCIL_PYTHON, ['-c', fixtureScript, fixture, longFixture], {
  encoding: 'utf8', env: { ...process.env, PYTHONPATH: process.env.COUNCIL_PYTHON_LIBS }
});
assert.equal(seed.status, 0, seed.stderr);
log('created image-only PDF');
require(process.env.COUNCIL_SMOKE_SOURCE === '1'
  ? '../desktop/main.cjs'
  : join(resources, 'app.asar', 'desktop', 'main.cjs'));

const sleep = time => new Promise(resolve => setTimeout(resolve, time));
const model = 'local-model';
const mockKey = 'test-fixture-key';
const mock = process.env.COUNCIL_SMOKE_MOCK === '1';
const sampleTable = [
  '| 场景 | 建议行动 | 理由 |',
  '| :--- | :---: | ---: |',
  '| **预算紧张** | 先试点，再评估<br>复核后扩展 | 保留回退空间 |',
  '| 进度紧迫 | 直接上线 | 缩短准备时间 |',
].join('\n');
const wideTable = [
  '| '+Array.from({length:12},(_,index)=>'指标 '+(index+1)).join(' | ')+' |',
  '| '+Array(12).fill('---').join(' | ')+' |',
  '| '+Array(12).fill('待核对').join(' | ')+' |',
].join('\n');

async function serveModel() {
  const requests = [];
  let holdVision=false;
  let visionCalls=0;
  const server = createServer(async (req,res)=>{
    try {
      assert.equal(req.headers.authorization,'Bearer '+mockKey);
      if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:model}]}));
      let body='';
      for await(const part of req)body+=part;
      const request=JSON.parse(body);
      const content=request.messages.at(-1).content;
      const schema=request.response_format?.json_schema.schema.properties;
      const hit=typeof content==='string'?content.match(/\[[0-9a-f-]{36}:\d+\]/u)?.[0]:'';
      const reply=typeof content==='string'?[...content.matchAll(/\[回应:[0-9a-f-]{36}\]/gu)].at(-1)?.[0]:'';
      let answer;
      if(Array.isArray(content)){
        visionCalls++;
        assert.match(content[1].image_url.url,/^data:image\/jpeg;base64,/u);
        if(holdVision){
          holdVision=false;
          await once(res,'close');
          return;
        }
        answer=content[0].text.includes('第 14 页')?'公式 (8) J(A,B)=|A∩B|/|A∪B|。':'原文为「本次会议预算：三万元」和「先试点，再评估」。';
      } else if(schema?.files&&schema?.summary) {
        assert.match(content,/项目目标是展示本地成果/);
        answer=JSON.stringify({summary:'根据说明生成网页。',files:[{file:'index.html',operation:'create',
          text:'<!doctype html><html><head><title>本地成果</title></head><body><h1>本地成果</h1><button onclick="this.textContent=\'已点击\'">测试</button></body></html>'}]});
      } else if(content.includes('交付可直接预览的网页')) {
        const revised=content.includes('当前网页源码')&&content.includes('id="score"');
        answer='<!doctype html><html lang="zh-CN"><head><title>评分器</title><style>body{font:20px system-ui;padding:30px}</style></head><body><h1>'+
          (revised?'第二版评分器':'方案评分器')+'</h1><button id="add">加分</button><output id="score">0</output>'+
          '<script>let score=0;document.querySelector("#add").onclick=()=>{document.querySelector("#score").textContent=++score;};</script></body></html>';
      } else if(schema?.roles) {
        answer=JSON.stringify({reason:'根据本题预算与方案安排相关人员。',needsVote:content.includes('权衡风险和成本'),roles:[
          {name:'主持人',instructions:'汇总观点和投票结果，核对引用后用简短中文给出结论。'},
          {name:'资料核查员',instructions:'查看 PDF 原页和费用文字，区分用户给定数字和需要补充的证据。'},
          {name:'方案顾问',instructions:'比较成本和试点可逆性，根据预算给出自己的推荐理由。'},
          {name:'公式核查员',instructions:'逐页对照抽取的公式与算法符号，并报告来源和无法确认的部分。'},
          {name:'复现分析师',instructions:'明确实现所需要的参数和复现该方案的资料缺口。'},
        ].slice(0,schema.roles.minItems)});
      } else if(schema?.claims) {
        const claim=content.includes('预算是三万元。')&&hit?{claim:'预算是三万元',status:'supported',reason:'核对预算口径',sources:[{chunkId:hit.slice(1,-1),quote:'本次会议预算：三万元'}]}:null;
        answer=JSON.stringify({claims:claim?[claim]:[]});
      } else if(schema?.before&&schema?.after) {
        answer=JSON.stringify({before:'按原材料判断',after:'按新条件判断',explanation:'已经移除原材料，需要重新核实依据。',refs:[]});
      } else if(schema?.proposals) {
        answer=JSON.stringify({proposals:[
          {title:'先试点',description:'先用一万元试点',constraints:'预算上限',risks:'进度可能较慢',evidence:[]},
          {title:'全量上线',description:'直接投入三万元',constraints:'预算上限',risks:'回退成本',evidence:[]}
        ]});
      } else if(schema?.abstain) {
        answer=JSON.stringify({abstain:false,choices:['P1'],reason:'试点可控制支出并保留回退余地。'});
      } else if(content.includes('待核查的原发言')) {
        assert.match(content,/用户在追问|独立核查/);
        answer='这条发言需要核对原文。'+(hit??'');
      } else if(content.includes('先给结论')) {
        const ids=[...new Set([...content.matchAll(/\[([0-9a-f-]{36}:\d+)\]/gu)].map(match=>match[1]))].slice(0,2);
        const wrapped=ids[0]?.replace('-','-\n');
        answer='预算是三万元。'+(ids.length?'[证据'+ids.join('，')+']':'')+
          '\n\n公式 $$PR(a)=(1-d)+d\\sum_{p\\in In(a)}\\frac{PR(p)}{C(p)}$$ '+(wrapped?'['+wrapped+']':'')+' 可用于核对。'+
          ' [6738f4e-60fc-4cb3-9e47-ebc3d3a05a43:7]\n\n**&#xA0;$L\\_{align}$** 和 $K = \\{k_1, k_n\\}$。'+
          '\n\n$$\\frac{|A\\cap B|}{|A\\cup B|}$$\n\n### 可执行建议\n'+sampleTable+'\n\n### 对比指标\n'+wideTable+'\n\n后续以原文为准。';
      } else if(content.includes('像在群聊中')) {
        requests.push(content);
        assert.ok(reply,'cross discussion receives preceding opinions');
        answer=reply+'同意前面的成本判断，我补充一点：可以先试点并设置验收条件。\n\n'+sampleTable;
      } else if(content.includes('独立分析')) {
        assert.equal(reply,undefined,'independent opinions stay independent');
        answer='材料写着预算三万元。建议先明确方案的成本和退出条件。'+(hit??'');
      } else answer='OK';
      if(!request.stream)return res.end(JSON.stringify({choices:[{message:{content:answer},finish_reason:'stop'}]}));
      res.writeHead(200,{'content-type':'text/event-stream'});
      const first=answer.slice(0,Math.ceil(answer.length/2));
      for(const part of [first,answer.slice(first.length)]){
        res.write('data: '+JSON.stringify({choices:[{delta:{content:part}}]})+'\n\n');
        await sleep(300);
      }
      res.end('data: '+JSON.stringify({choices:[{finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    } catch(error) {
      log(error.stack);
      if(!res.headersSent)res.statusCode=500;
      res.end('{}');
    }
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  app.once('before-quit',()=>server.close());
  return {baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',requests,holdNextVision:()=>{holdVision=true;},visionCalls:()=>visionCalls};
}

async function waitFor(check, description, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(250);
  }
  throw new Error('Timed out: ' + description);
}

async function smoke() {
  const window = await waitFor(() => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('index.html')), 'window');
  const run = async code => {
    try {return await window.webContents.executeJavaScript(code,true);}
    catch(error){throw new Error(`${error.message}\nRenderer step: ${code.slice(0,300)}`,{cause:error});}
  };
  const button = label => `Array.from(document.querySelectorAll('button')).find(el => el.offsetWidth && el.textContent.trim() === ${JSON.stringify(label)})`;
  const click = label => run(`${button(label)}.click()`);
  const input=(selector,value)=>run(`(() => {
    const field=document.querySelector(${JSON.stringify(selector)});
    const proto=Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(proto,'value').set.call(field,${JSON.stringify(value)});
    field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
  })()`);
  const fixtureModel=mock?await serveModel():null;
  async function publicWebSmoke() {
    await click('新对话');
    await click('联网查资料');
    await run(`(() => {
      const url=document.querySelector('input[aria-label="搜索关键词或网址"]');
      const question=document.querySelector('.chat-compose textarea');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(url,'https://example.com/');
      url.dispatchEvent(new Event('input',{bubbles:true}));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(question,'请读取指定网页，告诉我它的标题。');
      question.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await waitFor(()=>run(`Boolean(${button('发送')} && !${button('发送')}.disabled)`),'web question ready');
    await click('发送');
    await waitFor(async()=>{
      const error=await run("document.querySelector('.toast.error,.chat-web-error')?.innerText");
      if(error)throw new Error(error);
      return run("Boolean(document.querySelector('.chat-web-sources'))");
    },'public website sources in chat',45000);
    await run("document.querySelector('.chat-web-sources summary').click()");
    await click('Example Domain');
    await waitFor(()=>run("document.querySelector('.chat-evidence')?.innerText.includes('https://example.com/')"),'source excerpt opens');
    await run("document.querySelector('button[aria-label=关闭原文]').click()");
    log('public HTTPS fetched through the desktop conversation and source excerpt opened');
  }
  async function ask(question, chatId, index) {
    await run(`(() => {
      const input = document.querySelector('.chat-compose textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(question)});
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
    await waitFor(() => run(`Boolean(${button('发送')} && !${button('发送')}.disabled)`), 'send ready');
    await click('发送');
    const meeting = await waitFor(() => run(`window.council.call('chat.detail', {id:${JSON.stringify(chatId)}}).then(d=>d.runs[${index}])`), 'meeting created');
    let previousStage = '';
    let sawStreaming = false;
    const result = await waitFor(async () => {
      if (!sawStreaming) sawStreaming = await run("Boolean(document.querySelector('.chat-turn:last-child .is-writing .chat-bubble .prose')?.textContent.trim())");
      const data = await run(`window.council.call('run.detail', {id:${JSON.stringify(meeting.id)}})`);
      const stage = data.run.phase + ' (' + data.run.calls + ')';
      if (stage !== previousStage) {
        log(stage);
        previousStage = stage;
      }
      return ['completed', 'failed', 'waiting'].includes(data.run.status) ? data : false;
    }, 'live PDF discussion', 240_000);
    assert.equal(result.run.status, 'completed', result.run.error);
    assert.ok(result.events.some(event => event.type === 'pdf.coverage'));
    assert.ok(result.run.roles.length >= 3 && result.run.roles.length <= 6);
    assert.ok(result.run.roles.every(role => role.instructions.length > 15));
    assert.doesNotMatch(JSON.stringify(result), /data:image\//);
    assert.ok(sawStreaming, 'A role must stream visible text before the conclusion');
    assert.ok(result.events.some(event => event.type === 'agent.started' && event.phase === '交叉讨论' && event.streaming));
    return result;
  }
  await waitFor(() => run("document.body.innerText.includes('返回对话')"), 'research home');
  await click('返回对话');
  await waitFor(() => run("document.body.innerText.includes('今天想讨论什么？')"), 'default chat');
  assert.equal(await run("document.querySelector('.chat-sidebar').innerText.includes('高级工作区')"),false);
  assert.equal(await run(`${button('联网查资料')}.getAttribute('aria-pressed')`),'false');
  await click('联网查资料');
  assert.ok(await run("Boolean(document.querySelector('.chat-web-query input'))"));
  await click('联网查资料');
  assert.equal(await run("Boolean(document.querySelector('.chat-web-query input'))"),false);
  if(fixtureModel){
    await click('查看示例');
    await waitFor(()=>run("document.querySelector('dialog')?.innerText.includes('原文') && document.querySelector('dialog')?.innerText.includes('表决')"),'example before configuring the model');
    await click('返回对话');
    await click('任务模板');
    await click('读论文');
    await click('插入读论文模板');
    await waitFor(()=>run("document.querySelector('.chat-compose textarea').value.includes('方法')"),'reading template filled in');
    await click('任务模板');
    await input('dialog input[maxlength="60"]','论文方法模板');
    await click('保存为我的模板');
    await waitFor(()=>run(`Boolean(${button('论文方法模板')})`),'personal template saved');
    await run("document.querySelector('dialog button[aria-label=关闭]').click()");
    await click('发送');
    await run("document.querySelector('dialog details summary').click()");
    await input('dialog input[placeholder="输入密钥"]',mockKey);
    await input('dialog input[value^="http"]',fixtureModel.baseUrl);
    await click('测试连接并自动保存');
    await waitFor(() => run("document.querySelector('.chat-model')?.innerText.includes('local-model')"), 'configured fixture model');
    assert.ok(await run("document.querySelector('.chat-compose textarea').value.includes('方法')"));
    await input('.chat-compose textarea','');
    log('keyless example, personal template and inline connection preserve the draft');
  }
  if(process.env.COUNCIL_SMOKE_WORKSPACE_ONLY==='1'){
    const folder=join(profile,'测试项目');
    mkdirSync(folder);
    writeFileSync(join(folder,'README.md'),'项目目标是展示本地成果');
    selectedAttachment=folder;
    await click('本地文件夹');
    await waitFor(()=>run("document.querySelector('.chat-folder')?.innerText.includes('测试项目')"),'folder bound');
    const [thread]=await run("window.council.call('chat.list')");
    await run(`(() => {
      const input=document.querySelector('.chat-compose textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'根据 README.md 生成 index.html');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await waitFor(()=>run(`Boolean(${button('发送')} && !${button('发送')}.disabled)`),'workspace send ready');
    await click('发送');
    await waitFor(()=>run(`Boolean(${button('查看改动')})`),'proposed file displayed');
    assert.equal(existsSync(join(folder,'index.html')),false);
    await click('预览网页');
    const preview=await waitFor(()=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().startsWith('data:text/html')),'workspace preview');
    assert.equal(await preview.webContents.executeJavaScript("document.querySelector('button').click(); document.querySelector('button').textContent"),'已点击');
    preview.destroy();
    await click('查看改动');
    await waitFor(()=>run(`Boolean(${button('写入文件')})`),'review opened');
    await click('写入文件');
    await waitFor(()=>run("document.querySelector('.chat-work-file')?.textContent.includes('已写入')"),'workspace change applied');
    assert.match(readFileSync(join(folder,'index.html'),'utf8'),/本地成果/);
    await click('查看改动');
    await click('撤销这次写入');
    await waitFor(()=>run("document.querySelector('.chat-work-file')?.textContent.includes('待新建')"),'workspace change undone');
    assert.equal(existsSync(join(folder,'index.html')),false);
    await click('查看改动');
    await click('写入文件');
    await waitFor(()=>run("document.querySelector('.chat-work-file')?.textContent.includes('已写入')"),'workspace change reapplied');
    const reloaded=once(window.webContents,'did-finish-load');
    window.webContents.reload();
    await reloaded;
    await waitFor(()=>run(`Boolean(${button('根据 README.md 生成 index.html')})`),'workspace chat reloaded');
    await click('根据 README.md 生成 index.html');
    await waitFor(()=>run("document.querySelector('.chat-folder')?.innerText.includes('测试项目')"),'folder binding persisted');
    await click('解绑');
    await waitFor(()=>run(`Boolean(${button('本地文件夹')})`),'folder detached');
    assert.equal((await run(`window.council.call('chat.detail',{id:${JSON.stringify(thread.id)}})`)).workspace,null);
    assert.match(readFileSync(join(folder,'index.html'),'utf8'),/本地成果/);
    log('local workspace passed: attach, request, preview, review, write, persist, detach');
    app.quit();
    return;
  }
  if(process.env.COUNCIL_SMOKE_WEB_ONLY==='1'){
    await publicWebSmoke();
    app.quit();
    return;
  }
  await click('上传资料');
  await waitFor(() => run("document.querySelector('.chat-compose .chat-files')?.innerText.includes('会议材料.pdf · 全部 1 页')"), 'PDF attachment');
  const [thread] = await run("window.council.call('chat.list')");
  const detail = await run(`window.council.call('chat.detail', {id:${JSON.stringify(thread.id)}})`);
  assert.equal(detail.files[0].visionPages, 1);
  assert.equal(detail.files[0].count, 0);
  log('default chat loaded and PDF attached without text extraction');
  await run(`(() => {
    const mode=document.querySelector('select[aria-label="讨论模式"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(mode,'review');
    mode.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const result = await ask('会议材料里写的预算金额是多少？请简短回答并引用原页。', thread.id, 0);
  assert.equal(result.run.chatNeedVote, false);
  assert.equal(result.events.find(event=>event.type==='visual.started').cached,false,'first PDF read must render the page');
  assert.match(result.run.report, /三万|3\s*万|30[ ,，]?000/);
  assert.ok(result.run.reportRefs.length, result.run.report);
  await waitFor(() => run(`Boolean(${button('原文 1')})`), 'conclusion citation');
  await waitFor(()=>run("document.querySelector('.chat-process')?.hidden"),'completed discussion defaults to collapsed');
  assert.ok(await run("document.querySelector('.chat-answer').compareDocumentPosition(document.querySelector('.chat-group'))&Node.DOCUMENT_POSITION_FOLLOWING"));
  assert.ok(await run("document.querySelectorAll('.chat-roster details').length >= 3 && Boolean(document.querySelector('.chat-opinion .chat-bubble'))"));
  await run("document.querySelector('.chat-roster > summary').click()");
  assert.ok(await run("document.querySelector('.chat-roster').open"));
  await run("document.querySelector('.chat-roster > summary').click()");
  await run("document.querySelector('.chat-process-toggle').click()");
  await run("document.querySelector('.chat-process-toggle').click()");
  assert.ok(await run("document.querySelector('.chat-process').hidden"));
  await run("document.querySelector('.chat-process-toggle').click()");
  await waitFor(() => run(`new Promise(resolve=>{
    const portrait=document.querySelector('.chat-opinion .role-avatar-portrait');
    if(!portrait)return resolve(false);
    const source=getComputedStyle(portrait).backgroundImage.slice(5,-2);
    const image=new Image();
    image.onload=()=>resolve(image.naturalWidth>1000);
    image.onerror=()=>resolve(false);
    image.src=source;
  })`), 'loaded portrait');
  assert.ok(result.run.messages.some(message => message.phase === '交叉讨论' && message.replyTo), 'cross discussion should cite an actual preceding message');
  assert.ok(await run("Boolean(document.querySelector('.chat-reply')?.textContent.includes('回应'))"));
  if(fixtureModel){
    await run("document.querySelector('.chat-answer .result-report-details summary').click()");
    const math=await run(`(() => {
      const answer=document.querySelector('.chat-answer .result-report-details');
      return {math:answer.querySelectorAll('.katex').length,wrap:Boolean(answer.querySelector('td br')),
        raw:answer.innerText.includes('$$')||/&#xA0;|6738f4e-|<br>/.test(answer.innerText),unknown:answer.innerText.includes('引用待核验')};
    })()`);
    assert.deepEqual(math,{math:4,wrap:true,raw:false,unknown:true},'full analysis preserves mathematical and source formatting');
    const tables=await run(`(() => {
      const [regular,wide]=document.querySelectorAll('.chat-answer .result-report-details .prose-table');
      return {structure:regular?.querySelectorAll('thead th').length===3 &&
        regular?.querySelector('tbody strong').textContent==='预算紧张' &&
        regular?.querySelector('th:nth-child(2)').style.textAlign==='center',
        scroll:wide?.scrollWidth>wide.clientWidth && getComputedStyle(wide).overflowX==='auto',
        opinion:document.querySelector('.chat-opinion table')?.rows.length};
    })()`);
    assert.deepEqual(tables,{structure:true,scroll:true,opinion:3},'wide tables scroll inside the report');
  }
  try { writeFileSync(join(profile,'group-chat.png'),(await window.webContents.capturePage()).toPNG()); }
  catch (error) { log('capture unavailable: '+error.message); }
  await click('原文 1');
  await waitFor(() => run("document.querySelector('.chat-evidence')?.innerText.includes('第 1 页')"), 'page citation');
  await waitFor(() => run("document.querySelector('.chat-evidence img')?.naturalWidth > 0"), 'rendered PDF page');
  await click('固定证据');
  await waitFor(()=>run("document.querySelector('.chat-pins button')?.innerText.includes('会议材料.pdf')"),'pinned PDF evidence');
  try{writeFileSync(join(output,'evidence-panel-'+process.pid+'.png'),(await window.webContents.capturePage()).toPNG());}
  catch(error){log('capture unavailable: '+error.message);}
  await run("document.querySelector('button[aria-label=关闭原文]').click()");
  assert.equal(result.events.some(event=>event.type.startsWith('web.')),false);
  log(JSON.stringify({ phase: 'question passed', calls: result.run.calls, roles: result.run.roles.map(role => role.name), report: result.run.report }));
  const decision = await ask('沿用这一预算，比较 A（先试点，最高花一万元）和 B（直接全量上线，花三万元）。请分别权衡风险和成本，组织角色表决并推荐其中一个。', thread.id, 1);
  assert.deepEqual(decision.run.fileIds, result.run.fileIds);
  assert.ok(decision.events.some(event=>event.type==='visual.reused')&&!decision.events.some(event=>event.type==='visual.started'),'follow-up must reuse page notes without a new image inference');
  assert.equal(decision.run.chatNeedVote, true);
  assert.ok(decision.run.boxes.some(box => box.closed && box.ballots.length));
  await waitFor(() => run("document.querySelectorAll('.chat-process').length === 2 && document.querySelectorAll('.chat-turn')[1].querySelector('.chat-vote')?.textContent.includes('表决 · 第')"), 'displayed vote');
  await waitFor(()=>run("document.querySelectorAll('.chat-turn')[1]?.querySelector('.result-ledger')?.innerText.includes('已提交')"),'summary shows authoritative tally');
  assert.equal(readdirSync(profile, { recursive: true }).filter(file => /\.(jpe?g|png)$/i.test(file) && file!=='group-chat.png').length, 0);
  if(fixtureModel){
    assert.ok(fixtureModel.requests[1]?.includes('同意前面的成本判断'),'Later roles see the previous cross-discussion reply');
    const exports=[];
    for(const format of ['docx','pdf'])exports.push(await run(`window.council.call('run.export',${JSON.stringify({id:result.run.id,format})})`));
    const verify = spawnSync(process.env.COUNCIL_PYTHON, ['-c', String.raw`
import sys
import fitz
from docx import Document
tables = Document(sys.argv[1]).tables
assert len(tables) == 2 and len(tables[0].rows) == 3 and len(tables[1].columns) == 12
assert tables[0].cell(1,0).text == '预算紧张' and tables[0].cell(1,0).paragraphs[0].runs[0].bold
assert tables[0].cell(1,1).text == '先试点，再评估\n复核后扩展'
with fitz.open(sys.argv[2]) as pdf:
    assert any('建议行动' in page.get_text() and len(page.get_drawings()) >= 8 for page in pdf)
`, ...exports], {encoding:'utf8',env:{...process.env,PYTHONPATH:process.env.COUNCIL_PYTHON_LIBS}});
    assert.equal(verify.status,0,verify.stderr);
    const sample=await run("window.council.call('project.sample')");
    const reloaded=once(window.webContents,'did-finish-load');
    window.webContents.reload();
    await reloaded;
    await waitFor(()=>run("Boolean(document.querySelector('.chat-history button'))"),'saved chat history');
    await run("document.querySelector('.chat-history button').click()");
    await waitFor(()=>run("document.querySelectorAll('.chat-answer table').length===4"),'stored reports render as tables');
    await click('设置');
    await waitFor(()=>run(`Boolean(${button('打开旧版项目与会议')})`),'legacy data entry in settings');
    await click('打开旧版项目与会议');
    await waitFor(()=>run("Boolean(document.querySelector('.home-projects .project-link'))"),'saved project list');
    assert.ok(await run("!document.querySelector('.legacy-menu').open && !document.querySelector('.hero')"));
    await run("document.querySelector('.home-projects .project-link').click()");
    await waitFor(()=>run("Boolean(document.querySelector('.home-grid .file-button'))"),'existing project meetings');
    await run("document.querySelector('.home-grid .file-button').click()");
    await waitFor(()=>run("document.querySelector('.discussion')?.innerText.includes('试点方案讨论与表决')"),'existing meeting opens');
    await waitFor(()=>run("document.querySelector('.meeting-overview')?.innerText.includes('主持人建议') && document.querySelector('.result-ledger')?.innerText.includes('出席门槛')"),'formal meeting shows result by default');
    await click('查看讨论过程');
    assert.ok(await run("document.querySelector('.discussion-stage') && !document.querySelector('.discussion-stage').open"));
    await click('返回概览');
    assert.equal((await run(`window.council.call('run.detail',{id:${JSON.stringify(sample.runId)}})`)).run.status,'completed');
    log('table display, saved chat history, PDF and Word export, and legacy navigation passed');
    await click('返回对话');
    await click('新对话');
    await click('上传资料');
    await waitFor(()=>run("document.querySelector('.chat-compose .chat-files')?.innerText.includes('会议材料.pdf')"),'second chat PDF attached');
    const [other, first]=await run("window.council.call('chat.list')");
    assert.equal(first.id,thread.id);
    const more=title=>run(`Array.from(document.querySelectorAll('.chat-row-more')).find(button=>button.getAttribute('aria-label')===${JSON.stringify(title+'的操作')}).click()`);
    await more(first.title);
    await click('置顶');
    await waitFor(()=>run(`document.querySelector('.chat-row-link')?.title===${JSON.stringify('已置顶 · '+first.title)}`),'older conversation moved to top');
    const refreshed=once(window.webContents,'did-finish-load');
    window.webContents.reload();
    await refreshed;
    await waitFor(()=>run(`document.querySelector('.chat-row-link')?.title===${JSON.stringify('已置顶 · '+first.title)}`),'pin persisted across reload');
    await more(first.title);
    await click('取消置顶');
    await waitFor(()=>run(`document.querySelector('.chat-row-link')?.title===${JSON.stringify(other.title)}`),'unpin restored recent order');
    const otherDetail=await run(`window.council.call('chat.detail',{id:${JSON.stringify(other.id)}})`);
    fixtureModel.holdNextVision();
    const active=await run(`window.council.call('chat.ask',${JSON.stringify({id:other.id,question:'用于测试运行中删除',fileIds:[otherDetail.files[0].id]})})`);
    const db=new DatabaseSync(join(profile,'council.sqlite'),{readOnly:true});
    try{
      const cached=project=>db.prepare('SELECT data FROM pdf_page_cache WHERE project=?').all(project);
      await waitFor(()=>cached(other.id).length===1,'in-flight chat has its own rendered page');
      assert.equal((await run(`window.council.call('run.detail',{id:${JSON.stringify(active.run.id)}})`)).run.status,'running');
      const firstCache=cached(first.id);
      assert.equal(firstCache.length,1);
      assert.ok(!Buffer.from(firstCache[0].data).subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])),'cached JPEG must be encrypted');
      const activeTitle=(await run("window.council.call('chat.list')")).find(item=>item.id===other.id).title;
      const activeReload=once(window.webContents,'did-finish-load');
      window.webContents.reload();
      await activeReload;
      await waitFor(()=>run(`Array.from(document.querySelectorAll('.chat-row-more')).some(button=>button.getAttribute('aria-label')===${JSON.stringify(activeTitle+'的操作')})`),'active chat in history');
      await click(activeTitle);
      await waitFor(()=>run(`Boolean(${button('暂停')} && ${button('结束本轮')})`),'active discussion is open');
      await more(activeTitle);
      await click('删除');
      await click('取消');
      assert.equal(cached(other.id).length,1);
      await more(activeTitle);
      await click('删除');
      await click('删除对话');
      await waitFor(()=>run("document.querySelectorAll('.chat-row').length===1 && document.body.innerText.includes('今天想讨论什么？')"),'active chat removed from history');
      assert.equal(cached(other.id).length,0);
      assert.equal(db.prepare('SELECT count(*) AS n FROM records WHERE project=? OR id=?').get(other.id,other.id).n,0);
      assert.equal(db.prepare('SELECT count(*) AS n FROM originals WHERE id=?').get(otherDetail.files[0].id).n,0);
      assert.equal(cached(first.id).length,1);
      assert.ok(existsSync(fixture),'upload source must still exist');
      await assert.rejects(run(`window.council.call('run.detail',{id:${JSON.stringify(active.run.id)}})`),/找不到会议/);
    }finally{db.close();}
    log('PDF cache reuse, persistent pin, cancellation and scoped removal passed');
    selectedAttachment=longFixture;
    await click('上传资料');
    await waitFor(()=>run("document.querySelector('.chat-compose .chat-files')?.innerText.includes('14 页验收论文.pdf')"),'attach searchable 14-page PDF');
    const [longChat]=await run("window.council.call('chat.list')");
    const before=fixtureModel.visionCalls();
    const overview=await ask('分析这篇论文',longChat.id,0);
    assert.equal(fixtureModel.visionCalls(),before,'searchable PDF overview must not send page images');
    assert.ok(overview.run.roles.length>=4);
    assert.deepEqual(overview.run.pdfCoverage[0].included,Array.from({length:14},(_,index)=>index+1));
    const audit=await ask('列出全文有哪些公式',longChat.id,1);
    assert.equal(fixtureModel.visionCalls()-before,14);
    assert.deepEqual(audit.run.pdfCoverage[0].vision,Array.from({length:14},(_,index)=>index+1));
    assert.ok(audit.run.pdfCoverage[0].included.includes(14));
    const followup=await ask('请复核全文公式清单',longChat.id,2);
    assert.equal(fixtureModel.visionCalls()-before,14,'second formula audit needs no new vision call');
    assert.equal(followup.run.pdfCoverage[0].included.length,14);
    log('14-page PDF: 0 image calls for text overview, 14 for the first audit, 0 additional calls on follow-up');

    const [pdf]=(await run(`window.council.call('chat.detail',{id:${JSON.stringify(longChat.id)}})`)).files;
    const textChunk=pdf.pdfTextIndex[0].id;
    const locations=await run(`window.council.call('chat.evidence.locate',${JSON.stringify({id:longChat.id,chunkId:textChunk,quote:'Readable article text'})})`);
    assert.ok(locations.length);
    await run("document.querySelector('.chat-process-toggle').click()");
    for(const [index,action] of ['追问','反方挑战'].entries()){
      await click(action);
      await run(`(() => {
        const input=document.querySelector('.chat-compose textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'你依据什么？');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await waitFor(()=>run(`Boolean(${button('发送')} && !${button('发送')}.disabled)`),'focused send ready');
      await click('发送');
      const focused=await waitFor(async()=>{
        const thread=await run(`window.council.call('chat.detail',{id:${JSON.stringify(longChat.id)}})`);
        const current=thread.runs[3+index];
        return current&&['completed','failed'].includes(current.status)?run(`window.council.call('run.detail',{id:${JSON.stringify(current.id)}})`):false;
      },'focused reply');
      assert.equal(focused.run.status,'completed',focused.run.error);
      assert.equal(focused.run.calls,1);
      assert.equal(focused.run.focusSource.mode,index?'challenge':'ask');
      assert.equal(focused.events.some(event=>event.type.startsWith('web.')),false);
    }
    log('PDF highlight and one-call role followups passed');

    await click('新对话');
    await click('做网页');
    await click('方案评分器');
    assert.match(await run("document.querySelector('.chat-compose textarea').value"),/方案评分器/);
    await click('发送');
    await waitFor(()=>run(`Boolean(${button('预览网页')})`),'webpage generated');
    const [pageThread]=await run("window.council.call('chat.list')");
    const firstTurn=(await run(`window.council.call('chat.detail',{id:${JSON.stringify(pageThread.id)}})`)).runs[0];
    const firstPage=(await run(`window.council.call('run.detail',{id:${JSON.stringify(firstTurn.id)}})`)).artifacts[0];
    assert.equal(firstPage.kind,'html');
    await click('预览网页');
    const preview=await waitFor(()=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().startsWith('data:text/html')),'preview window');
    const observed=await preview.webContents.executeJavaScript(`(() => {
      document.querySelector('#add').click();
      return [document.querySelector('#score').textContent,typeof window.council,typeof window.process,typeof window.RTCPeerConnection];
    })()`);
    assert.deepEqual(observed,['1','undefined','undefined','undefined']);
    const navigation=preview.webContents.getURL();
    const network=await preview.webContents.executeJavaScript("fetch('https://example.com/preview-check').then(()=>false,()=>true)");
    assert.equal(network,true);
    await preview.webContents.executeJavaScript("setTimeout(()=>{location.href='https://example.com/preview-check';},0)");
    await sleep(300);
    assert.equal(preview.webContents.getURL(),navigation);
    preview.destroy();
    const savedPage=await run(`window.council.call('webpage.export',${JSON.stringify({id:firstPage.id,projectId:pageThread.id})})`);
    assert.match(readFileSync(savedPage,'utf8'),/方案评分器/);
    assert.ok(await run("Boolean(document.querySelector('.chat-page-result pre')?.textContent.includes('id=\"score\"'))"));
    await click('修改此版本');
    await run(`(() => {
      const input=document.querySelector('.chat-compose textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'标题改成第二版评分器，保留加分功能');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await waitFor(()=>run(`Boolean(${button('发送')} && !${button('发送')}.disabled)`),'revision ready');
    await click('发送');
    await waitFor(()=>run("document.querySelectorAll('.chat-page-result').length===2"),'revised HTML displayed');
    assert.match(await run("document.querySelector('.chat-turn:last-child .chat-page-result pre').textContent"),/第二版评分器/);
    assert.match(await run("document.querySelector('.chat-turn:first-child .chat-page-result pre').textContent"),/方案评分器/);
    log('webpage generated, interactive preview isolated, exported, and revised using the preceding HTML');

    const call=(operation,data={})=>run(`window.council.call(${JSON.stringify(operation)},${JSON.stringify(data)})`);
    const completed=async id=>{
      const value=await waitFor(async()=>{
        const detail=await call('run.detail',{id});
        return ['completed','failed','waiting'].includes(detail.run.status)?detail.run:null;
      },'wait for '+id,30000);
      assert.equal(value.status,'completed',value.error);
      return value;
    };
    await click('新对话');
    selectedAttachment=longFixture;
    await click('上传资料');
    await waitFor(()=>run("document.querySelector('.chat-compose .chat-files')?.innerText.includes('14 页验收论文.pdf')"),'attach PDF for explicit range');
    const [filteredChat]=await call('chat.list');
    await click('选择已有资料 · 1');
    await input('input[placeholder="按问题自动选择"]','2');
    await input('select[aria-label="PDF 读图方式"]','text');
    await click('完成');
    await input('.chat-compose textarea','核对当前选定页面的材料，简短说明。');
    await waitFor(()=>run("document.querySelector('.chat-compose-hint')?.innerText.includes('处理 1 页')"),'explicit page estimate');
    await click('发送');
    const scoped=(await waitFor(async()=>{const detail=await call('chat.detail',{id:filteredChat.id});return detail.runs[0];},'scoped run')).id;
    const scopedResult=await completed(scoped);
    assert.deepEqual(scopedResult.pdfCoverage[0].requested,[2]);
    assert.deepEqual(scopedResult.pdfCoverage[0].included,[2]);
    assert.equal(scopedResult.chatMode,'quick');
    assert.equal(scopedResult.claimReview[0].status,'insufficient');
    const scopedFile=(await call('chat.detail',{id:filteredChat.id})).files[0];
    assert.equal(scopedFile.pdfTextIndex.filter(Boolean).length,1,'the text worker must only index the chosen page');
    await waitFor(()=>run("document.querySelector('.chat-attachment-scope')?.textContent.includes('第 2 页 · 只读文字')"),'followup scope inherited');
    await waitFor(()=>run("Boolean(document.querySelector('.claim-review > summary'))"),'scoped claim review rendered');
    await run("document.querySelector('.claim-review > summary').click()");
    await click('记录人工核验');
    await input('dialog select','corrected');
    await input('dialog textarea','第 2 页没有预算金额，原结论需要更正。');
    await run("const options=document.querySelectorAll('dialog select'); options[1].selectedIndex=1;options[1].dispatchEvent(new Event('change',{bubbles:true}));");
    await click('保存核验');
    await waitFor(()=>run("document.querySelector('.claim-review').innerText.includes('需更正')"),'human correction visible');
    await click('确认决定');
    await input('dialog textarea','暂不确认预算，先索取正式报价。');
    await click('保存决定');
    await click('添加行动项');
    await input('dialog input[maxlength="300"]','向两家供应商询价');
    await input('dialog input[maxlength="100"]','采购');
    await input('dialog input[type=date]','2026-11-25');
    await input('dialog textarea','统一含税口径');
    await click('保存行动项');
    await waitFor(()=>run("Boolean(document.querySelector('.action-entry input[type=checkbox]'))"),'action item visible');
    await run("document.querySelector('.action-entry input[type=checkbox]').click()");
    await waitFor(async()=>(await call('run.detail',{id:scoped})).run.followup.actions[0].done,'action item persisted');
    const audited=readFileSync(await call('run.export',{id:scoped,format:'md'}),'utf8');
    for(const text of ['## 人工核验记录','第 2 页没有预算金额','依据 [','## 确认的决定','已完成 · 向两家供应商询价','负责人 采购','统一含税口径'])assert.ok(audited.includes(text),text);

    await waitFor(()=>run(`Boolean(${button('创建对照版本')})`),'branch entry point');
    await click('创建对照版本');
    await input('dialog textarea','本轮移除已附材料，只列需要补取的证据。');
    await run("document.querySelector('dialog input[type=checkbox]').click()");
    await click('运行对照版本');
    const branchTurn=await waitFor(async()=>{const detail=await call('chat.detail',{id:filteredChat.id});return detail.runs[1];},'branch saved');
    const branchResult=await completed(branchTurn.id);
    assert.deepEqual(branchResult.fileIds,[]);
    assert.equal(branchResult.createdFrom.runId,scoped);
    await waitFor(()=>run(`Boolean(${button('与原版本对照')})`),'comparison entry point');
    await click('与原版本对照');
    await waitFor(()=>run("document.querySelector('dialog')?.innerText.includes('已经移除原材料')"),'comparison shows changed recommendation and basis');
    await run('document.querySelector(\'dialog[open] button[aria-label="关闭"]\').click()');

    await run(`Array.from(document.getElementById(${JSON.stringify('chat-turn-'+scoped)}).querySelectorAll('.chat-exports button')).find(button=>button.textContent.trim()==='转为正式评审').click()`);
    await waitFor(()=>run("document.querySelector('dialog .candidate-options') && !document.querySelector('dialog .meeting-advanced').open"),'short review form seeded from chat');
    await click('添加候选');
    await input('dialog .candidate-editor:nth-of-type(1) input','先试点');
    await click('添加候选');
    await input('dialog .candidate-editor:nth-of-type(2) input','直接上线');
    await click('创建会议');
    const meeting=await waitFor(async()=>{const detail=await call('chat.detail',{id:filteredChat.id});return detail.reviews[0];},'formal review linked');
    const formal=(await call('run.detail',{id:meeting.id})).run;
    assert.equal(formal.createdFrom.runId,scoped);
    assert.deepEqual(formal.fileIds,[scopedFile.id]);
    assert.deepEqual(formal.candidateOptions.map(item=>item.title),['先试点','直接上线']);
    await click('返回对话');
    await click('项目与评审');
    await waitFor(()=>run("document.querySelector('.chat-review-index')?.innerText.includes('正式评审')"),'promoted review directly accessible in project list');
    await click('返回对话');
    await click('补资料后复核');
    await click('发送');
    const verification=await waitFor(async()=>{const detail=await call('chat.detail',{id:filteredChat.id});return detail.runs[2];},'targeted claim recheck');
    const rechecked=await completed(verification.id);
    assert.deepEqual(rechecked.claimOrigin,{runId:scoped,index:0});
    assert.deepEqual(rechecked.pdfCoverage[0].requested,[2]);
    assert.deepEqual(rechecked.pdfCoverage[0].vision,[]);
    await input('.chat-compose textarea','待续：中文草稿');
    await waitFor(async()=>(await call('chat.detail',{id:filteredChat.id})).draft==='待续：中文草稿','draft persisted');
    await click('新对话');
    const renamed=await call('chat.edit',{id:filteredChat.id,title:'正式评审回归素材'});
    assert.equal(renamed.title,'正式评审回归素材');
    await input('input[type=search]','当前选定页面');
    await waitFor(()=>run("document.querySelector('.chat-row-link')?.innerText.includes('正式评审回归素材')"),'full text search matches the question instead of title');
    await run("document.querySelector('.chat-row-link').click()");
    await waitFor(()=>run("document.querySelector('.chat-compose textarea')?.value==='待续：中文草稿'"),'draft restored on switch');
    await call('chat.edit',{id:filteredChat.id,archived:true});
    assert.ok(!(await call('chat.list')).some(item=>item.id===filteredChat.id));
    assert.ok((await call('chat.list',{archived:true})).some(item=>item.id===filteredChat.id));
    log('inherited PDF scope, focused recheck, human audit export, action items, short formal review, search, archive and drafts passed');

    if(process.env.COUNCIL_SMOKE_PUBLIC_WEB==='1')await publicWebSmoke();
  }
  log(JSON.stringify({ status: 'passed', mock, calls: decision.run.calls, roles: decision.run.roles.map(role => role.name), vote: decision.run.boxes.at(-1).result.status }));
  app.quit();
}

app.whenReady().then(smoke).catch(error => { log(error.stack); app.exit(1); });
