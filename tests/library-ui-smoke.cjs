// Run with Electron after npm run build. This file doubles as a sandboxed mock preload.
const {app,BrowserWindow,contextBridge}=require('electron');
if (process.type==='renderer') {
  const params=new URLSearchParams(location.search);
  const mode=params.get('mode');
  const en=params.has('en');
  const project={id:mode,title:en?'Multimodal reasoning in clinical practice':'多模态模型与临床推理',description:en?'How can we evaluate the reliability of evidence in clinical reasoning?':'如何评估多模态模型在复杂临床场景中的推理能力与证据可靠性？',updatedAt:'2026'};
  const names=['AgentClinic — A multimodal benchmark for tool-using clinical AI agents.pdf','Towards Generalist Biomedical AI','多模态大模型在临床辅助决策中的应用与挑战','A foundation model for generalizable disease detection from retinal images','Visual Med-Alpaca: A Parameter-Efficient Biomedical LLM with Visual Capabilities','Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks','实验设计与数据集笔记.txt'];
  const files=Array.from({length:mode==='empty'?0:mode==='large'?125:names.length},(_,i)=>{
    const name=names[i]||'Long collection '+i;
    const extension=name.endsWith('txt')?'.txt':'.pdf';
    return {id:String(i),name:name.endsWith(extension)?name:name+extension,count:i*17+48,extension};
  });
  const summaries=files.filter(file=>file.extension==='.pdf').map(({id},i)=>({id,status:['ready','ready','running','queued','failed','ready'][i%6]}));
  const papers=files.map(({id},i)=>({id,position:1,status:['在读','已读','待阅读','待复核'][i%4],citation:['Schmidgall et al.  ·  2024','Moor et al.  ·  Nature, 2023','','Zhou et al.  ·  Nature, 2023'][i%4]}));
  if(files.length)localStorage.setItem('research.reader:'+mode+':recent','0');
  const responses={
    boot:{connection:{keySet:true,language:en?'en':'zh-CN',theme:params.has('dark')?'dark':'light'},projects:mode==='welcome'?[]:[project],projectFiles:{}},
    'project.detail':{project,files,summaries,runs:[],discussions:[]},
    'research.library':{papers,evidence:[]},'research.activity':{failures:0},'usage.today':{total:12640}
  };
  const preview={mime:'image/png',preview:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='};
  let draft='',legacy=true;
  const listeners=new Set();
  async function call(method,data){
    if(method==='research.paper.batch')return papers.filter(item=>data.fileIds.includes(item.id)).map(item=>{
      if(data.action==='addTag')item.tags=[data.value];
      return item;
    });
    if(method==='research.graph')return {topics:['共享主题','论文主题'].map((label,i)=>{
      const fileIds=i?['2']:['0','1'];
      return {id:String(i),label,fileIds,links:fileIds.map(fileId=>({fileId,quote:'sample',relation:i?'涉及':'阅读卡主题',ref:fileId+':1'}))};
    }),overviews:{}};
    if(method==='research.tasks')return {summaries,comparisons:[],translations:[{id:'1',status:'paused',translated:3,pages:6,skipped:[]}]};
    if(method==='research.summary.request'){summaries.find(item=>item.id===data.fileId).status='queued';return true;}
    if(method==='research.pdf.info')return {pages:1,completed:[1],job:legacy?{status:'failed',error:'模型返回的译文段落无法与原文对应',next:1,skipped:[]}:null};
    if(method==='research.pdf.original')return preview;
    if(method==='research.pdf.translated')return {...preview,pages:1,revision:'v1',legacy,blocks:[
      {source:'We challenge how large language and vision models should be evaluated.',text:draft,missing:!draft,edited:!!draft,region:[.1,.2,.48,.5]}]};
    if(method==='research.pdf.suggest')return {text:'新译文',fidelity:false};
    if(method==='research.pdf.edit'||method==='research.pdf.translate'){
      legacy=false;
      if(data.text==='测试失败')throw new Error('请按原顺序保留段落中的公式标记');
      draft=data.text||'';
      for(const callback of listeners)callback({translationProjectId:data.projectId,translation:{fileId:data.fileId,changedPage:1}});
      return true;
    }
    if(method==='research.paper'){
      const paper=papers.find(item=>item.id===data.fileId);
      if(data.opened&&paper.status==='待阅读')paper.status='在读';
      return Object.assign(paper,data);
    }
    if(method==='research.read')return {text:'Excerpt '+data.chunkId,location:'Text'};
    if(method==='research.summary')return {status:'ready',card:{
  "overview": "**KnowLP** 将知识图谱与强化学习结合，在第一个数据集的 20 步任务中，准确率达到 0.2758（最高基线为 0.2358）[103]。",
  "question": [
    {
      "text": "如何在不需要人工标注先修关系的情况下，自动构建知识概念结构图，改进个性化学习路径推荐？ [17]",
      "ref": "0:17"
    }
  ],
  "method": [
    {
      "text": "**知识概念结构图生成（EDU-GraphRAG）**：从教育数据集 $D_c$ 中提取知识概念，先通过图索引函数 $\\phi$ 对知识概念进行编码，生成结构化图索引 $\\phi(D_c)$ [60]。然后把编码后的数据与查询 $Q$ 一起输入大语言模型，分析概念及其关系 [56]。通过 TextGrad 迭代优化生成结果，直到收敛或达到最大步数 $T$ [64][68]。最终输出知识结构图 $\\mathcal{G}$。",
      "ref": "0:64"
    },
    {
      "text": "\\*\\*知识追踪（Knowledge Tracing）\\*\\*：根据学习者的历史记录序列 $H$ 动态追踪知识掌握水平的变化 [87]。输入练习 $e$ 和回答，输出学习者在各知识概念上的状态向量 $h_{t-1}$。论文还设定了阈值 $\\tau = 0.001$ [127]。",
      "ref": "0:87"
    },
    {
      "text": "**双智能体强化学习（DLRL）**：根据知识状态 $h_{t-1}$ 和学习目标 $G$ 选择下一个知识概念 [91]。路径构建时，用 A* 算法规划最短路径以缩小搜索空间 [119]。",
      "ref": "0:72"
    }
  ],
  "topics": [
    {
      "label": "GraphRAG",
      "ref": "0:64"
    },
    {
      "label": "学习路径推荐",
      "ref": "0:17"
    },
    {
      "label": "知识追踪",
      "ref": "0:87"
    }
  ],
  "findings": [
    {
      "text": "在三个数据集上，KnowLP 的准确率均高于对照方法 [103]。",
      "ref": "0:103"
    }
  ],
  "limits": []
},sourceCount:142,totalCount:142};
    if(method==='file.delete')return true;
    if(!(method in responses))throw new Error('Unexpected request '+method);
    return responses[method];
  }
  contextBridge.exposeInMainWorld('council',{call,subscribe:cb=>{listeners.add(cb);return ()=>listeners.delete(cb);}});
} else {
  const {join}=require('node:path');
  const fs=require('node:fs');
  const assert=require('node:assert/strict');

  const output=join(__dirname,'..','.cache','ui-smoke');
  fs.mkdirSync(output,{recursive:true});
  app.setPath('userData',join(output,'profile'));
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,frame:false,webPreferences:{preload:__filename,partition:'ui-smoke',backgroundThrottling:false}});
    const wc=win.webContents;
    const errors=[];
    wc.on('console-message',event=>{if(event.level==='error')errors.push(event.message.slice(0,180));});
    wc.on('preload-error',(_,p,error)=>console.log(error));
    const run=js=>wc.executeJavaScript(js);
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function until(condition){
      for(let i=0;i<100;i++){
        if(await run(condition))return;
        await sleep(50);
      }
      throw new Error('Timed out waiting for '+condition+' — '+await run('document.body.innerText.slice(-250)'));
    }
    async function capture(name){
      await sleep(800);
      await wc.capturePage();
      await sleep(700);
      fs.writeFileSync(join(output,name+'.png'),(await wc.capturePage()).toPNG());
    }
    const change=(selector,value)=>run(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
    })()`);
    const click=selector=>run("document.querySelector("+JSON.stringify(selector)+").click()");
    for(const [mode,width,height,query] of [['library',1366,820,{}],['empty',1100,720,{}],['welcome',1280,800,{}],['large',1000,680,{en:'1',dark:'1'}]]){
      win.setContentSize(width,height);
      await win.loadFile(join(__dirname,'..','dist','index.html'),{query:{mode,...query}});
      await until("Boolean(document.querySelector('.lit-hero'))");
      await run('document.fonts.ready.then(()=>true)');
      assert.ok(await run("['.content','.sidebar','.topbar'].every(s=>{const el=document.querySelector(s);return el.scrollWidth<=el.clientWidth})"));
      let shot;
      for(let attempt=0;attempt<6;attempt++){
        await sleep(350);
        try{shot=await wc.capturePage();break;}
        catch(error){if(attempt===5)throw error;}
      }
      fs.writeFileSync(join(output,mode+'.png'),shot.toPNG());
      if(mode==='library'){
        await click('#active-research');
        await click('#research-project-menu button[aria-current=true]');
        await until("document.querySelectorAll('.lit-paper').length===7");
        await click('.reading-filters button:nth-child(2)');
        await until("document.querySelectorAll('.lit-paper').length===2");
        await run(`{
          const input=document.querySelector('.shelf-search input');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no hits');
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }`);
        await until("!!document.querySelector('.lit-shelf .empty button')");
        await click('.lit-shelf .empty button');
        await until("document.querySelectorAll('.lit-paper').length===7");
        await click('.shelf-actions button:last-child');
        await click('.paper-picker input');
        await click('.lit-paper-row:nth-last-child(2) input');
        await until("!!document.querySelector('.paper-selection .primary:enabled')");
        await click('.paper-selection button:nth-of-type(3)');
        await until("!!document.querySelector('.organize-form input')");
        await change('.organize-form input','核心');
        await click('.organize-form button[type=submit]');
        await until("document.querySelectorAll('.lit-paper em').length===2");
        await click('.favorite-paper');
        await click('.shelf-actions button:first-of-type');
        await click('.organize-filters button');
        await until("document.querySelectorAll('.lit-paper').length===1");
        await click('.organize-filters button');
        await change('.organize-filters select','核心');
        await until("document.querySelectorAll('.lit-paper').length===2");
        await change('.organize-filters select:last-of-type','title');
        await click('.organize-filters button:last-child');
        await until("document.querySelectorAll('.lit-paper').length===7");
        await click('.lit-paper-row:last-child .lit-paper');
        await until("document.body.innerText.includes('Excerpt 6:1')");
        assert.equal(await run("document.querySelector('.lit-reader-head select').value"),'在读');
        await click('.text-reader button:last-child');
        await until("document.body.innerText.includes('Excerpt 6:2')");
        await click('.lit-reader-head button');
        await click('.today-activity button');
        await until("document.body.innerText.includes('Excerpt 6:2')");
        await click('nav .nav-group button:nth-of-type(2)');
        await until("document.querySelectorAll('.lit-translation-select option').length===7");
        assert.ok(await run("!document.querySelector('.lit-translation-select').innerText.includes('.txt')"));
        await click('nav .nav-group button');
        await until("!!document.querySelector('.text-reader')");
        await click('.lit-reader-head button');
        await click('.lit-paper');
        await until("document.querySelectorAll('#reading-section-method .katex').length===12");
        assert.equal(await run("document.querySelectorAll('#reading-section-method strong').length"),3);
        const rendered=await run("document.querySelector('.lit-summary').innerText");
        assert.doesNotMatch(rendered,/\*\*|\$|\[\d+\]|\\phi|\\tau/);
        assert.ok(rendered.includes('A*')&&rendered.includes('原文 64'));
        assert.equal(await run("document.querySelectorAll('.lit-summary .formula-fallback').length"),0);
        await run("document.querySelector('.lit-abstract').scrollIntoView({block:'start'})");
        await run("document.querySelector('.toast button')?.click()");
        await capture('reading-format');
        await run('document.fonts.ready.then(()=>true)');
        await click('.rail-toggle');
        await until("!document.querySelector('.sidebar').offsetWidth");
        await click('.rail-toggle');
        await click('.lit-paper-actions button');
        await until("!!document.querySelector('.pdf-divider')");
        await until("document.body.innerText.includes('有些段落没能对上原文')");
        await until("!!document.querySelector('.pdf-repair button.primary')");
        await click('.pdf-repair button.primary');
        const right='.pdf-pane:last-child .pdf-segment-hotspot';
        await until("!!document.querySelector('.needs-translation')");
        await click(right);
        await until("!!document.querySelector('dialog textarea')");
        await click('.pdf-edit-tools button');
        await until("document.querySelector('dialog textarea').value==='新译文'");
        await click('.pdf-edit-tools button.ghost');
        await until("document.querySelector('dialog textarea').value===''");
        await change('dialog textarea','测试失败');
        await click('dialog button.primary');
        await until("!!document.querySelector('dialog [role=alert]')");
        assert.equal(await run("document.querySelector('dialog textarea').value"),'测试失败');
        await change('dialog textarea','手动修正');
        await click('dialog button.primary');
        await until("!document.querySelector('dialog[open],.needs-translation')");
        await click(right);
        await until("document.querySelector('dialog textarea')?.value==='手动修正'");
        await click('dialog .modal-title button');
        await click('.focus-toggle');
        await until("!document.querySelector('.sidebar').offsetWidth");
        await run("document.querySelector('.pdf-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
        await until("document.querySelector('.pdf-divider').getAttribute('aria-valuenow')==='55'");
        await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await until("document.querySelector('.sidebar').offsetWidth>0");
        await click('.nav-group button:nth-of-type(3)');
        await until("document.querySelectorAll('.graph-topic-node').length===2");
        await capture('graph');
        await change('.graph-tabs select','涉及');
        await until("document.querySelectorAll('.graph-topic-node').length===1");
        await change('.graph-tabs select','');
        await click('.graph-workbench .graph-tabs button:nth-of-type(3)');
        await until("document.querySelectorAll('.graph-topic-node').length===1");
        await click('.nav-group:last-child button:last-child');
        await until("!!document.querySelector('.research-workspace progress')");
        await capture('tasks');
        await click('.task-filters button:nth-child(3)');
        await until("document.querySelectorAll('.research-list-row').length===2");
        await click('.research-list-row .actions button');
        await until("document.querySelectorAll('.research-list-row').length===1");
      }else if(mode==='large'){
        assert.ok(await run("document.querySelectorAll('.lit-paper').length<40"));
        await run("document.querySelector('.content').scrollTop=100000");
        await until("document.body.innerText.includes('Long collection 124')");
      }else if(mode==='empty'){
        await until("!!document.querySelector('.library-drop')");
      }else {
        await click('.lit-welcome button');
        await until("!!document.querySelector('dialog[open] input')");
      }
      assert.deepEqual(errors,[]);
      console.log('Passed',mode,width,height);
    }
    app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
