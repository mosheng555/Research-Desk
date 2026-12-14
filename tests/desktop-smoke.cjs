const { app, BrowserWindow, dialog } = require('electron');
const { writeFileSync, mkdirSync, readFileSync, appendFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');

const output = join(__dirname,'..','.local-data','desktop-smoke');
mkdirSync(output,{recursive:true});
const log = value => appendFileSync(join(output,'smoke.log'),String(value)+'\n');
log('launch ' + process.pid + ' ' + JSON.stringify(process.versions));
process.env.COUNCIL_DATA_DIR = join(output,'profile-' + process.pid);
const fixture = join(output,'预算样例.txt');
writeFileSync(fixture,'总预算上限 3 万元。可以先投入 1 万元做 5 天试点。正式实施应保留回滚步骤。','utf8');
dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[fixture] });
dialog.showSaveDialog = async (_window, options) => ({ canceled:false,filePath:join(output,options.defaultPath) });
dialog.showErrorBox = (title,message) => log(title+' '+message);
const distribution = process.env.COUNCIL_SMOKE_DISTRIBUTION;
if (distribution) {
  const resources = resolve(distribution, 'resources');
  process.env.COUNCIL_PYTHON = join(resources, 'python-runtime', 'python.exe');
  process.env.COUNCIL_PYTHON_LIBS = join(resources, 'python-libs');
  process.env.COUNCIL_EMBEDDING_DIR = join(resources, 'embedding');
  require(join(resources, 'app.asar', 'desktop','main.cjs'));
} else require('../desktop/main.cjs');

const sleep = time => new Promise(resolve=>setTimeout(resolve,time));
async function waitForValue(action, description, iterations=100) {
  for (let n=0;n<iterations;n++) {
    const result=await action();
    if(result)return result;
    await sleep(150);
  }
  throw new Error('Timed out: ' + description);
}

async function smoke() {
  const window = await waitForValue(()=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().includes('index.html')),'ready window');
  log('window ' + window.webContents.getURL());
  window.webContents.on('console-message',(_event,detail)=>log(JSON.stringify(detail)));
  const run = js => window.webContents.executeJavaScript(js,true);
  await waitForValue(()=>run("Array.from(document.querySelectorAll('nav button')).find(b=>b.innerText.includes('返回对话'))?.click() ?? document.querySelector('.chat-compose textarea')?.offsetWidth"),'open chat');
  await waitForValue(()=>run("document.body.innerText.includes('今天想讨论什么？')"),'chat');
  const p = await run("window.council.call('project.create',{title:'桌面验收',description:'验证本地输入、会议和导出'})");
  assert.ok(p.id);
  await run("Array.from(document.querySelectorAll('.chat-sidebar-tools button')).find(e=>e.innerText.trim()==='设置').click()");
  await waitForValue(()=>run("document.body.innerText.includes('测试连接')"),'settings');
  const connection=await run("window.council.call('model.test')");
  assert.equal(connection.connected,true);
  const embedding=await run("window.council.call('embedding.test')");
  assert.equal(embedding.mode,'qwen');
  assert.equal(embedding.dimension,1024);
  log('embedding ' + JSON.stringify(embedding));
  const file=(await run(`window.council.call('file.add',{projectId:${JSON.stringify(p.id)}})`))[0];
  assert.ok(file.id,file.error);
  assert.equal(file.embeddedCount,file.count,file.warnings.join(' '));
  assert.match(file.embeddingVersion,/^qwen3-embedding/);
  const material=await run(`window.council.call('file.listChunks',{projectId:${JSON.stringify(p.id)},fileId:${JSON.stringify(file.id)},query:'这次项目最多可以花多少钱？'})`);
  assert.match(material[0].text,/预算/);
  const reindex=await run(`window.council.call('file.reindex',{projectId:${JSON.stringify(p.id)},id:${JSON.stringify(file.id)}})`);
  assert.equal(reindex.indexed,file.count);
  const meeting=await run(`window.council.call('boot').then(b=>window.council.call('run.create',{projectId:${JSON.stringify(p.id)},title:'桌面验收报告', task:'根据附加材料比较试点和直接上线，给出理由与行动，每段控制在 150 字。务必准确引用材料编号。',fileIds:[${JSON.stringify(file.id)}],roles:b.roles.slice(0,3),roundCount:1}))`);
  await run(`window.council.call('run.resume',{id:${JSON.stringify(meeting.id)}})`);
  const result=await waitForValue(async()=>{
    const data=await run(`window.council.call('run.detail',{id:${JSON.stringify(meeting.id)}})`);
    return ['completed','failed','waiting'].includes(data.run.status)?data:null;
  },'live meeting',1600);
  assert.equal(result.run.status,'completed',result.run.error);
  assert.ok(result.run.boxes[0].closed);
  for(const format of ['md','html','json','csv','docx','pdf']) {
    const path=await run(`window.council.call('run.export',{id:${JSON.stringify(meeting.id)},format:${JSON.stringify(format)}})`);
    assert.ok(readFileSync(path).length>30,format);
  }
  const example=await run(`window.council.call('project.export',{id:${JSON.stringify(p.id)},originals:true})`);
  const transfer=JSON.parse(readFileSync(example,'utf8'));
  assert.equal(transfer.records.run[0].status,'completed');
  assert.equal(transfer.originals[file.id],readFileSync(fixture).toString('base64'));
  const backup=await run(`window.council.call('project.backup',{projectId:${JSON.stringify(p.id)},password:'demo-verification-only'})`);
  assert.equal(readFileSync(backup).subarray(0,4).toString(),'CDK1');
  assert.equal(readFileSync(join(output,'桌面验收报告.pdf')).subarray(0,4).toString(),'%PDF');
  log(JSON.stringify({distribution:Boolean(distribution),window:true,connection:connection.connected,file:!!file.id,dimension:embedding.dimension,reindexed:reindex.indexed,meeting:result.run.status,calls:result.run.calls,vote:result.run.decisions.at(-1).status,exports:6}));
  app.quit();
}

app.whenReady().then(smoke).catch(error=>{log(error.stack);app.exit(1);});
