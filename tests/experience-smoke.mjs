import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { join,resolve } from 'node:path';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const key=process.env.COUNCIL_QA_KEY;
const uiOnly=process.env.COUNCIL_QA_UI_ONLY==='1';
assert.ok(key,'COUNCIL_QA_KEY is required');
const executable=resolve('.cache','windows-build','win-unpacked','Council Desk.exe');
const profile=resolve('.local-data','experience-'+process.pid);
mkdirSync(profile,{recursive:true});

async function until(action,label,seconds=12) {
  const end=Date.now()+seconds*1000;
  while(Date.now()<end) {
    try {const result=await action();if(result)return result;} catch(error) {if(error.code!=='ECONNREFUSED' && Date.now()>=end)throw error;}
    await wait(140);
  }
  throw new Error('Timed out: '+label);
}

async function start() {
  const socket=createServer();
  socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const {COUNCIL_API_KEY,COUNCIL_QA_KEY,...env}=process.env;
  const child=spawn(executable,['--disable-gpu','--remote-debugging-port='+port],{windowsHide:true,stdio:'ignore',env:{...env,COUNCIL_DATA_DIR:profile}});
  const exited=once(child,'exit');
  let cdp;
  try {
    const view=await until(async()=>{
      const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(900)});
      return (await response.json()).find(page=>page.url.endsWith('index.html'));
    },'application window');
    cdp=new WebSocket(view.webSocketDebuggerUrl);
    await once(cdp,'open');
  } catch(error) {child.kill();throw error;}
  let next=0;
  const pending=new Map();
  cdp.addEventListener('message',value=>{
    const response=JSON.parse(value.data);
    const item=pending.get(response.id);
    if(!item)return;
    clearTimeout(item.timer);pending.delete(response.id);
    if(response.error||response.result?.exceptionDetails)item.reject(new Error(response.result?.exceptionDetails?.exception?.description??response.error?.message??'renderer exception'));
    else item.resolve(response.result);
  });
  function command(method,params={}) {
    return new Promise((resolve,reject)=>{
      const id=++next;
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timed out: '+method));},50000);
      pending.set(id,{resolve,reject,timer});
      cdp.send(JSON.stringify({id,method,params}));
    });
  }
  const evaluate=async expression=>(await command('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression})).result.value;
  const call=(action,data={})=>evaluate('window.council.call('+JSON.stringify(action)+','+JSON.stringify(data)+')');
  const nav=label=>evaluate('Array.from(document.querySelectorAll("nav button")).find(b=>b.innerText.trim()==='+JSON.stringify(label)+').click()');
  const has=text=>evaluate('document.body.innerText.includes('+JSON.stringify(text)+')');
  const click=label=>evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.offsetWidth&&b.innerText.trim()==='+JSON.stringify(label)+').click()');
  const change=(selector,value)=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});const type=el instanceof HTMLSelectElement?HTMLSelectElement:el instanceof HTMLTextAreaElement?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(type===HTMLSelectElement?'change':'input',{bubbles:true}));})()`);
  const screenshot=async label=>{try {const data=await command('Page.captureScreenshot',{format:'png'}); writeFileSync(join(profile,label+'.png'),Buffer.from(data.data,'base64'));} catch { /* Some hosts disable window capture. */ }};
  const close=async()=>{try {if(cdp.readyState===WebSocket.OPEN){cdp.send(JSON.stringify({id:++next,method:'Browser.close'}));await Promise.race([exited,wait(3500)]);}} finally {cdp.close();if(child.exitCode===null){child.kill();await exited;}}};
  await until(()=>has('返回对话'),'research ready');
  await nav('返回对话');
  await until(()=>has('今天想讨论什么？'),'chat ready');
  return {evaluate,call,nav,has,click,change,screenshot,close};
}

let app=await start();
try {
  const first=await app.call('boot');
  assert.equal(first.connection.keySet,false);
  assert.equal(first.connection.embedding.runtime,'conda');
  const envs=await app.call('embedding.conda');
  assert.ok(envs.some(env=>env.prefix===first.connection.embedding.condaPrefix));
  assert.equal(first.rolePresets.length,8);
  await app.click('设置');
  await until(()=>app.has('测试连接并自动保存'),'model settings');
  await app.evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'F1'}))");
  await until(()=>app.has('设置怎么用'),'context help');
  await app.click('返回当前页');
  await app.change('input[type=password][placeholder="输入密钥"]',key);
  await app.click('测试连接并自动保存');
  await until(()=>app.has('连接成功，已自动保存'),'first config persisted',45);
  await assert.rejects(app.call('model.configure',{model:'THIS-MODEL-DOES-NOT-EXIST'}),/没有找到模型/);
  await app.click('测试并保存检索配置');
  await until(()=>app.has('1024 维'),'Conda embedding',90);
  await app.screenshot('Conda-settings');
  const saved=await app.call('boot');
  assert.equal(saved.connection.keySet,true);
  assert.equal(saved.connection.model,'local-model');

  await app.nav('使用指南');
  await until(()=>app.has('功能说明'),'guide');
  await app.screenshot('Guide');
  const sample=await app.call('project.sample');
  const example=await app.call('run.detail',{id:sample.runId});
  assert.equal(example.run.status,'completed');
  assert.ok(example.run.boxes[0].ballots.length);
  await app.nav('设置');
  await app.click('打开旧版项目与会议');
  await until(()=>app.has('试点决策示例'),'built-in project');
  await app.evaluate("document.querySelector('.home-projects .project-link').click()");
  await until(()=>app.has('试点方案讨论与表决'),'built-in meeting');
  await app.click('新建会议');
  await until(()=>app.has('本场角色与提示词'),'meeting roster');
  assert.equal(await app.evaluate("getComputedStyle(document.querySelector('.meeting-footer')).position"),'sticky');
  await app.change('.role-setup select','research');
  await until(()=>app.has('5 位参会'),'preset applied');
  await app.evaluate('document.querySelector(\'input[aria-label="启用 统计与可复现性审查者"]\').click()');
  await until(()=>app.has('4 位参会'),'role count changed');
  const note='验收自定义提示词：先列事实，引用并说明待核实数字。';
  await app.evaluate('document.querySelector(".meeting-role details").open=true');
  await app.change('.meeting-role textarea',note);
  await app.change('dialog textarea[required]','新建会议自定义角色验收');
  await app.change('dialog input[type=number][max="8"]','1');
  await app.screenshot('Role-presets');
  await app.click('创建会议');
  await until(()=>app.has('新建会议自定义角色验收'),'meeting saved');
  const project=await app.call('project.detail',{id:sample.projectId});
  const meeting=project.runs.find(run=>run.title==='新建会议自定义角色验收');
  assert.ok(meeting);
  const run=(await app.call('run.detail',{id:meeting.id})).run;
  assert.equal(run.roles.length,4);
  assert.equal(run.roles[0].instructions,note);
  assert.equal(run.roundCount,1);
  if(!uiOnly){
    await app.call('run.resume',{id:meeting.id});
    await until(async()=>{
      const current=(await app.call('run.detail',{id:meeting.id})).run;
      if(['failed','waiting','cancelled'].includes(current.status))return current;
      return current.status==='completed'?current:null;
    },'live customized meeting',260).then(current=>assert.equal(current.status,'completed',current.error));
  }
  console.log(JSON.stringify({firstApiSaved:true,conda:saved.connection.embedding.condaPrefix,presets:first.rolePresets.length,activeRoles:run.roles.length,liveMeeting:!uiOnly,guide:true,sample:true}));
  await app.close();app=await start();
  const restored=await app.call('boot');
  assert.equal(restored.connection.keySet,true);
  assert.equal(restored.connection.embedding.condaPrefix,saved.connection.embedding.condaPrefix);
  assert.equal((await app.call('model.test')).connected,true);
  console.log('Persisted API and selected Conda settings after restart');
} finally {await app?.close();}
