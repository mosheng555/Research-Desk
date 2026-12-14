const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, screen, session, shell } = require('electron');
const { readFile, writeFile, stat } = require('node:fs/promises');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const root = join(__dirname, '..');
let window;
let store;
let settings;
let closeEmbedding;
let meetingClient;
let stopSummaries;
let stopPdfTranslations;
let stopResearchStudio;
let stopGraphExploration;
let stopIdeaWorkbench;
let stopFigureEvidence;
let webpageWindow;
let edition;
exports.configureEdition = options => { edition=options; };
const desktopText = (chinese, english) => settings?.language==='en'?english:chinese;
const options = { width:1480, height:960, minWidth:1000, minHeight:680, backgroundColor:'#f4f5f0', autoHideMenuBar:true, icon:join(root,'resources','icon.ico') };

if (process.env.COUNCIL_DATA_DIR) app.setPath('userData', process.env.COUNCIL_DATA_DIR);
app.setName('Council Desk');
const devServer=!app.isPackaged&&process.env.COUNCIL_DEV_SERVER?new URL(process.env.COUNCIL_DEV_SERVER):null;
if(devServer&&(devServer.protocol!=='http:'||devServer.hostname!=='127.0.0.1'||!devServer.port||devServer.href!==devServer.origin+'/'))
  throw new Error('开发预览需要本机 Vite 服务地址');
if(devServer&&process.send)process.on('message',message=>{
  if(message==='research-desk-dev-quit')app.quit();
});

function showWindow() {
  // 不用原生 titleBarOverlay：原生绘制的控制区不跟网页主题和模态遮罩走，会在顶栏右上留一块色差空白。
  // 窗口控制改由网页自绘（.window-controls），随页面一起变暗、配色跟顶栏一致。
  const titleBar=process.platform==='win32'?{titleBarStyle:'hidden'}:{};
  let placement={};
  if(devServer){
    const area=screen.getPrimaryDisplay().workArea;
    const width=Math.max(options.minWidth,Math.min(options.width,Math.round(area.width*.55)));
    const height=Math.min(options.height,area.height);
    placement={width,height,x:area.x+Math.max(0,area.width-width),y:area.y+Math.max(0,Math.round((area.height-height)/2))};
  }
  window = new BrowserWindow({ ...options, ...placement, ...titleBar, ...(edition&&{title:'研读台 · '+edition.name}), webPreferences:{ preload:join(__dirname,'preload.cjs'), contextIsolation:true, sandbox:true, nodeIntegration:false } });
  window.webContents.setWindowOpenHandler(() => ({ action:'deny' }));
  const guardNavigation=(event,url)=>{
    if(!devServer||!(url??event.url??'').startsWith(devServer.origin+'/'))event.preventDefault();
  };
  window.webContents.on('will-navigate',guardNavigation);
  window.webContents.on('will-redirect',guardNavigation);
  if(devServer||edition)window.on('page-title-updated',event=>{
    event.preventDefault();
    window.setTitle(edition?desktopText('研读台','Research Desk')+' · '+edition.name:desktopText('研读台 · 开发预览','Research Desk · Development Preview'));
  });
  if(devServer)window.loadURL(devServer.href);
  else window.loadFile(join(root, 'dist','index.html'));
  window.on('closed', () => { window = undefined; });
}

async function boot() {
  session.defaultSession.setPermissionRequestHandler((_content, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const [storage, model, workflow, meetings, docs, reports, tools, sync, embedding, meetingProcess, outbound, conda, web, pages, localWorkspace, changes, planning, followup, usage, summaryModule, pdfTranslationModule, studioModule, knowledgeModule, explorationModule, ideaModule, figureModule, channels, ollama, discussionContext] = await Promise.all([
    import('../core/store.mjs'), import('../core/provider.mjs'), import('../core/workflows.mjs'), import('../core/meeting.mjs'),
    import('../core/documents.mjs'), import('../core/reports.mjs'), import('../core/tools.mjs'), import('../core/sync-client.mjs'), import('../core/embedding.mjs'),
    import('../core/meeting-client.mjs'),
    import('../core/outbound.mjs'),
    import('../core/conda.mjs'),
    import('../core/research.mjs'), import('../core/webpage.mjs'), import('../core/local-workspace.mjs'), import('../core/line-changes.mjs'),
    import('../core/chat-planning.mjs'), import('../core/followup.mjs'), import('../core/model-usage.mjs'), import('../core/paper-summary.mjs'), import('../core/pdf-translation.mjs'),
    import('../core/research-studio.mjs'),
    import('../core/research-knowledge.mjs'),
    import('../core/graph-exploration.mjs'),
    import('../core/idea-workbench.mjs'),import('../core/figure-evidence.mjs'),
    import('../core/model-channels.mjs'),import('../core/ollama-local.mjs'),import('../core/discussion-context.mjs'),
  ]);
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密存储不可用');
  if (app.isPackaged) {
    process.env.COUNCIL_PYTHON_LIBS = join(process.resourcesPath,'python-libs');
    process.env.COUNCIL_PYTHON = join(process.resourcesPath,'python-runtime','python.exe');
    process.env.COUNCIL_EMBEDDING_DIR = join(process.resourcesPath,'embedding');
  }
  else {
    if (!process.env.COUNCIL_PYTHON_LIBS) process.env.COUNCIL_PYTHON_LIBS = join(root,'.local-data','python');
    const bundled = join(root,'.cache','runtime','python-nuget','tools','python.exe');
    if (!process.env.COUNCIL_PYTHON && require('node:fs').existsSync(bundled)) process.env.COUNCIL_PYTHON = bundled;
    if (!process.env.COUNCIL_EMBEDDING_DIR && require('node:fs').existsSync(join(root,'.local-data','embedding','model_int8.onnx'))) process.env.COUNCIL_EMBEDDING_DIR = join(root,'.local-data','embedding');
  }
  store = storage.openStore(app.getPath('userData'), value => safeStorage.encryptString(value), value => safeStorage.decryptString(value));
  const external = new outbound.OutboundActions(store);
  settings = store.get('settings','settings') ?? { id:'settings', theme:'light' };
  closeEmbedding=embedding.closeEmbedding;
  let embeddingWarning='';
  const savedEmbedding=settings.embedding??{mode:'bge'};
  try { embedding.configureEmbedding(savedEmbedding); }
  catch(error) { embeddingWarning=error.message;embedding.configureEmbedding({mode:'bge'}); }
  const modelConfig=()=>channels.activeModelConfig(settings);
  const modelKey=()=>modelConfig().provider==='ollama'?'':settings.key;
  const modelReady=()=>Boolean(modelKey()||modelConfig().provider==='ollama'&&settings.modelConnection);
  if (!app.isPackaged && process.env.COUNCIL_API_KEY && !settings.key&&modelConfig().provider!=='ollama') {
    settings.key = process.env.COUNCIL_API_KEY;
    store.put('settings',settings);
  }
  delete process.env.COUNCIL_API_KEY;
  let configurationAttempt=0;
  let embeddingConfiguring=false;
  const send = value => { if (window && !window.isDestroyed()) window.webContents.send('council:event',value); };
  const recordUsage=(kind,value)=>{
    usage.recordUsage(store,kind,value);
    send({usageChanged:true});
  };
  const qwen=new model.Qwen(modelKey,fetch,()=>settings.concurrent??1,modelConfig,recordUsage);
  const client = new sync.SyncClient(() => settings.collaboration, async value => {
    if (value.leaseExpires) { engine.setLease(value.runId,value.leaseExpires); return; }
    if (value.remoteBallots) {
      for (const remote of value.remoteBallots) {
        const meeting = engine.get(remote.runId);
        if (engine.active.has(remote.runId) || meeting.waiting !== 'human-vote') continue;
        try { await engine.addVote(remote.runId,remote.boxId,remote.ballot);await engine.resume(remote.runId); }
        catch (error) { send({ syncError:error.message }); }
      }
      return;
    }
    send(value);
  });
  const engine = meetingClient = new meetingProcess.MeetingClient(store,()=>({key:modelKey(),concurrent:settings.concurrent??1,modelConnection:modelConfig(),embeddingVersion:embedding.embeddingVersion(),searchUrl:settings.searchUrl}),value => {
    if(value.workerError){send({syncError:'会议工作进程已中断：'+value.workerError});return;}
    send(value);
    if (value.event && client.has(value.runId)) client.publish(value.runId,value.event).catch(error => send({ syncError:error.message }));
  },docs.semanticQuery);
  const withProject = projectId => {
    const project = store.get('project',projectId);
    if (!project || project.deleted) throw new Error('项目不存在或在回收站中');
    return project;
  };
  const ideaTools=ideaModule.ideaWorkbench({store,withProject,qwen,ready:modelReady,orchestrate:edition?.orchestrate,
    approveExternal:async({query,seed})=>{
      const result=await dialog.showMessageBox(window,{type:'question',title:desktopText('本次联网查新','Online prior-work search'),
        message:desktopText('允许本次使用以下检索词查询外部文献？','Allow this search to send the following terms to external catalogs?'),
        detail:desktopText('Crossref 检索词','Crossref search terms')+'\n'+query+(seed?'\n\n'+desktopText('Semantic Scholar 种子 DOI','Semantic Scholar seed DOI')+'\n'+seed:''),
        buttons:[desktopText('取消','Cancel'),desktopText('允许本次联网','Allow this search')],defaultId:0,cancelId:0,noLink:true});
      return result.response===1;
    },
    notify:projectId=>send({ideaProjectId:projectId}),openLink:url=>shell.openExternal(url)});
  stopIdeaWorkbench=ideaTools.stop;
  const summaries=summaryModule.paperSummaries({
    store,qwen,withProject,ready:modelReady,notify:(projectId,status,summary)=>{
      send({summaryProjectId:projectId,summary});
      if(status==='ready')ideaTools.start(projectId);
    },
  });
  stopSummaries=summaries.stop;
  const studio=studioModule.researchStudio({store,withProject,qwen,orchestrate:edition?.orchestrate,notify:projectId=>send({studioProjectId:projectId})});
  stopResearchStudio=studio.stop;
  const knowledge=knowledgeModule.researchKnowledge({store,withProject});
  const exploration=explorationModule.graphExploration({store,withProject,qwen});
  stopGraphExploration=exploration.stop;
  const connection = () => ({ keySet:modelReady(), ...modelConfig(), ...(!settings.modelConnection&&!settings.key&&{baseUrl:'',model:''}), channels:channels.publicModelChannels(settings),
    theme:settings.theme, language:settings.language==='en'?'en':'zh-CN', concurrent:settings.concurrent ?? 1, searchUrl:settings.searchUrl ?? '',
    collaboration:settings.collaboration ? { url:settings.collaboration.url, configured:true } : null,
    embedding:{...embedding.embeddingSettings(),version:embedding.embeddingVersion(),warning:embeddingWarning} });
  const extensions = [{ name:'会议材料', extensions:docs.formats }];
  const chatDeleting=new Set();
  const chatAttaching=new Set();
  const chatSubmitting=new Set();
  const applyingWorkspace=new Set();
  function checkChatWritable(projectId) {
    if(chatDeleting.has(projectId))throw new Error('正在删除此对话');
  }
  let indexJobs=Promise.resolve();
  function enqueueIndex(projectId,fileId) {
    indexJobs=indexJobs.then(()=>docs.reindexFile(store,projectId,fileId,{strict:false})).catch(()=>{});
  }
  async function ingestSelected(projectId, selected, imagePdf=false, background=false) {
    withProject(projectId);
    checkChatWritable(projectId);
    const results=[];
    const scheduleIndex=background?fileId=>enqueueIndex(projectId,fileId):null;
    for(const path of selected){
      if(background)send({importProjectId:projectId,importProgress:{name:require('node:path').basename(path),done:results.length,total:selected.length}});
      try {
        const file=await docs.ingest(store,projectId,path,imagePdf,scheduleIndex);
        if(background)send({importProjectId:projectId,importedFile:file});
        if (background) summaries.enqueue(file);
        results.push(file);
      }
      catch(error){ results.push({name:require('node:path').basename(path),error:error.message}); }
    }
    if(background)send({importProjectId:projectId,importProgress:null});
    return results;
  }
  function getChat(chatId) {
    const project=withProject(chatId);
    if(project.kind!=='chat')throw new Error('找不到该对话');
    return project;
  }
  function ensureChat(chatId,question='') {
    if(chatId){checkChatWritable(chatId);return getChat(chatId);}
    const timestamp=storage.now();
    return store.put('project',{id:storage.id(),kind:'chat',title:question.trim().replace(/\s+/g,' ').slice(0,42)||'新对话',description:'',tags:'',createdAt:timestamp,updatedAt:timestamp,archived:false,deleted:false});
  }
  function checkWorkspaceIdle(chatId) {
    checkChatWritable(chatId);
    if(chatSubmitting.has(chatId)||applyingWorkspace.has(chatId)||chatRuns(chatId).some(run=>engine.active.has(run.id)))throw new Error('请先等此对话中的任务结束');
  }
  const chatRuns=chatId=>store.list('run',chatId).filter(run=>run.chat).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  const chatSummary=(run,files=[])=>({id:run.id,title:run.title,task:run.task,status:run.status,phase:run.phase,createdAt:run.createdAt,fileIds:run.fileIds,createdFrom:run.createdFrom,chatMode:run.chatMode,page:Object.hasOwn(run,'pageBaseId'),workspace:Boolean(run.workspaceInputId),
    pdfSettings:Object.fromEntries(files.filter(file=>file.visionPages&&run.fileIds.includes(file.id)).map(file=>{
      const plan=run.pdfPlan;
      const pages=plan?.ranges?.[file.id]??plan?.pages?.filter(page=>page<=file.visionPages)??[];
      const policy=planning.pdfPolicy(plan,file.id);
      return [file.id,{pages,vision:policy.visualAll?'vision':policy.allowVision?'auto':'text'}];
    }))});
  const readSample=async()=>JSON.parse(await readFile(join(root,'resources','sample-project.council.json'),'utf8'));
  const withFollowup=run=>({...run,followup:store.get('followup',run.id)});
  function completedChatRun(chatId, runId) {
    const run=store.get('run',runId);
    if(run?.projectId!==chatId||!run.chat||run.status!=='completed'||!run.report||run.workspaceInputId||Object.hasOwn(run,'pageBaseId')) {
      throw new Error('请选择此对话中已完成的分析');
    }
    return run;
  }
  function reviewSeed(chat,runId) {
    const run=completedChatRun(chat.id,runId);
    const pins=(chat.evidencePins??[]).filter(pin=>store.get('chunk',pin.chunkId)?.projectId===chat.id);
    const fileIds=[...new Set([...run.fileIds,...(run.webSources??[]).map(source=>source.id),
      ...[...(run.reportRefs??[]),...pins.map(pin=>pin.chunkId)].map(id=>store.get('chunk',id)?.fileId).filter(Boolean)])];
    const human=store.get('followup',run.id)?.reviews??[];
    const claims=(run.claimReview??[]).flatMap((claim,index)=>{
      const review=human.findLast(item=>item.index===index);
      if(review?.status==='confirmed')return [];
      if(review)return [claim.claim+(review.note?' · 人工记录 '+review.note:'')];
      return ['conflicting','insufficient'].includes(claim.status)?[claim.claim]:[];
    });
    return {runId:run.id,title:run.title,task:run.task,roles:run.roles,chairId:run.chairId,fileIds,pins,pdfPlan:run.pdfPlan,
      candidates:run.proposals.map(({title,description})=>({title,description})),
      claims};
  }
  async function chatAttach(chatId,selected) {
    if(!selected.length)return null;
    const chat=ensureChat(chatId);
    if(chatAttaching.has(chat.id))throw new Error('此对话正在添加附件');
    chatAttaching.add(chat.id);
    try {return {chatId:chat.id,files:await ingestSelected(chat.id,selected,true)};}
    finally {chatAttaching.delete(chat.id);}
  }
  const literature = await import('../core/literature.mjs');
  const researchFlow=await import('../core/research-workflow.mjs');
  const entities = ['paper','passage','paperSummary','pdfTranslation','pdfTranslationJob','paperComparison','researchIdea','researchJob',
    'researchWatch','researchCandidate','researchClaim','researchSignal',explorationModule.graphExplorationType,...ideaModule.ideaWorkbenchTypes,
    figureModule.figureEvidenceType,'project','file','chunk','pdfNote','run','event','checkpoint',
    'artifact','roles','flow','plugin','memory','audit','followup'];
  const bundle = (projectId, originals) => ({
    version:1, records:Object.fromEntries(entities.map(type => [type, (type === 'project' ? store.list(type).filter(item => !projectId || item.id === projectId) : store.list(type,projectId))
      .filter(item => !projectId || !item.projectId || item.projectId === projectId)])),
    originals:originals ? Object.fromEntries(store.list('file',projectId).filter(file => !file.deleted).map(file => [file.id,store.original(file.id)?.toString('base64')]).filter(([,value]) => value)) : {},
  });
  function restore(value) {
    if (value?.version !== 1 || !Array.isArray(value.records?.project) || !value.originals || typeof value.originals !== 'object') throw new Error('无法识别项目或备份格式');
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
    const projects = new Set(value.records.project.map(record => record.id));
    if (projects.size !== value.records.project.length || [...projects].some(key => !uuid.test(key))) throw new Error('项目编号无效');
    for (const key of projects) if (store.get('project',key)) throw new Error('已存在同编号项目，请在空工作区恢复或先保留现有项目再移除它');
    const knownFiles = new Map((value.records.file ?? []).map(file => [file.id,file]));
    const knownChunks = new Map((value.records.chunk ?? []).map(chunk=>[chunk.id,chunk]));
    const knownRuns = new Map((value.records.run ?? []).map(run => [run.id,run]));
    const knownComparisons = new Map((value.records.paperComparison ?? []).map(comparison => [comparison.id,comparison]));
    const knownIdeas = new Map((value.records.researchIdea ?? []).map(idea=>[idea.id,idea]));
    const knownExplorations = new Map((value.records[explorationModule.graphExplorationType] ?? []).map(record=>[record.id,record]));
    for (const type of entities) for (const record of value.records[type] ?? []) {
      if (!record || typeof record.id !== 'string' || (type !== 'project' && record.projectId && !projects.has(record.projectId))) throw new Error('项目记录缺少合法作用域');
      if(type==='project'&&record.researchGlossary!==undefined&&!pdfTranslationModule.validGlossary(record.researchGlossary))
        throw new Error('课题术语表格式有误');
      if(type==='project')researchFlow.validateResearchContext(record);
      if ((type==='passage' || type==='paper') && !projects.has(record.projectId)) throw new Error('科研记录缺少课题');
      if (type==='passage' || type==='paper') literature.validateResearchRecord(type,record,knownFiles.get(record.fileId),knownChunks.get(record.id));
      if (type==='pdfTranslation') {
        if (!projects.has(record.projectId)) throw new Error('译文 PDF 缺少课题');
        pdfTranslationModule.validatePdfTranslation(record,knownFiles.get(record.fileId));
      }
      if (type==='paperSummary') {
        if (!projects.has(record.projectId)) throw new Error('论文总结缺少课题');
        summaryModule.validateSummary(record,knownFiles.get(record.id),knownChunks);
      }
      if (type==='paperComparison' || type==='researchIdea') {
        if (!uuid.test(record.id)||!projects.has(record.projectId)) throw new Error('科研记录缺少合法编号或课题');
        if (type==='paperComparison') studioModule.validateComparison(record,knownFiles,knownChunks);
        else studioModule.validateIdea(record,knownComparisons,knownRuns,knownExplorations,knownChunks,knownFiles);
      }
      if(type===explorationModule.graphExplorationType){
        if(!uuid.test(record.id)||!projects.has(record.projectId))throw new Error('图谱探索缺少合法编号或课题');
        explorationModule.validateGraphExploration(record,knownFiles,knownChunks);
        if(record.comparisonId){
          const comparison=knownComparisons.get(record.comparisonId);
          if(comparison?.projectId!==record.projectId||record.fileIds.some(id=>!comparison.papers.some(paper=>paper.fileId===id)))
            throw new Error('结合分析的对比记录不匹配');
        }
      }
      if(ideaModule.ideaWorkbenchTypes.includes(type)){
        if(!projects.has(record.projectId))throw new Error('研究想法工具记录缺少课题');
        ideaModule.validateIdeaWorkbench(type,record,{files:knownFiles,chunks:knownChunks,ideas:knownIdeas});
      }
      if(type===figureModule.figureEvidenceType){
        if(!projects.has(record.projectId)||!uuid.test(record.id))throw new Error('图表证据缺少编号或课题');
        figureModule.validateFigureEvidence(record,knownFiles.get(record.fileId));
      }
      if(['researchJob','researchClaim','researchSignal','pdfTranslationJob'].includes(type)){
        if(!projects.has(record.projectId)||(type!=='researchSignal'&&!uuid.test(record.id)))throw new Error('科研记录缺少合法编号或课题');
        if(type==='researchJob')studioModule.validateComparisonJob(record,knownFiles,knownChunks);
        else if(type==='pdfTranslationJob')pdfTranslationModule.validateTranslationJob(record,knownFiles.get(record.id));
        else knowledgeModule.validateKnowledge(type,record,{files:knownFiles,chunks:knownChunks,ideas:knownIdeas});
      }
      if (type === 'file' && !uuid.test(record.id)) throw new Error('文件编号格式无效');
      if (type === 'run' && (!uuid.test(record.id) || typeof record.model !== 'string' || !Array.isArray(record.messages) || !Array.isArray(record.boxes))) throw new Error('会议记录无效');
      if (type === 'run') { model.normalizeConnection({model:record.model,baseUrl:record.apiBaseUrl});workflow.validateWorkflow(record.flow); }
      if (type === 'chunk' && knownFiles.get(record.fileId)?.projectId !== record.projectId) throw new Error('材料片段的项目归属不匹配');
      if (['checkpoint','event','artifact'].includes(type) && knownRuns.get(record.runId)?.projectId !== record.projectId) throw new Error('会议记录的项目归属不匹配');
      if (type==='followup' && (record.id!==record.runId||!record.projectId||knownRuns.get(record.runId)?.projectId!==record.projectId||
        ![record.reviews,record.actions,record.decisions].every(list=>Array.isArray(list)&&list.every(item=>item&&typeof item==='object'))))throw new Error('跟进记录无效');
      if (store.get(type,record.id)) throw new Error('包内数据与现有记录冲突：' + type);
    }
    store.tx(() => {
      for (const type of entities) for (const record of value.records[type] ?? []) {
        if (type === 'run' && ['running','pausing'].includes(record.status)) record.status = 'paused';
        if (['researchJob','pdfTranslationJob'].includes(type)&&record.status==='running') record.status='paused';
        if(type==='paperSummary' && ['queued','running'].includes(record.status)) {
          store.put(type,{...record,status:'failed',error:'恢复的任务可手动重新生成'});
        } else if(type==='pdfTranslation')pdfTranslationModule.savePdfTranslation(store,record);
        else store.put(type,record);
      }
      for (const [key,base64] of Object.entries(value.originals)) {
        if (!knownFiles.has(key) || typeof base64 !== 'string' || base64.length > 135_000_000) throw new Error('备份含非法原文件');
        const bytes = Buffer.from(base64,'base64');
        if (createHash('sha256').update(bytes).digest('hex') !== knownFiles.get(key).hash) throw new Error('备份原文件校验失败');
        store.original(key,bytes);
      }
    });
    return projects.size;
  }
  async function saveFile(name, buffer) {
    const result = await dialog.showSaveDialog(window,{defaultPath:name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,150)});
    if (result.canceled) return null;
    await writeFile(result.filePath,buffer);
    return result.filePath;
  }
  let previewSession;
  function getPreviewSession() {
    if(previewSession)return previewSession;
    previewSession=session.fromPartition('webpage-preview',{cache:false});
    previewSession.setPermissionRequestHandler((_contents,_permission,done)=>done(false));
    previewSession.setPermissionCheckHandler(()=>false);
    previewSession.webRequest.onBeforeRequest((details,done)=>done({cancel:!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}));
    previewSession.on('will-download',event=>event.preventDefault());
    return previewSession;
  }
  function webpageArtifact(data) {
    const item=store.get('artifact',data.id);
    if(!item||item.kind!=='html'||item.projectId!==data.projectId)throw new Error('找不到网页产物');
    getChat(item.projectId);
    checkChatWritable(item.projectId);
    return item;
  }
  async function openWebpage(projectId,content) {
    if(webpageWindow)webpageWindow.window.destroy();
    const preview=new BrowserWindow({parent:window,width:1060,height:760,minWidth:380,minHeight:360,title:'网页预览 · 研读台',autoHideMenuBar:true,
      webPreferences:{session:getPreviewSession(),contextIsolation:true,sandbox:true,nodeIntegration:false,webviewTag:false}});
    webpageWindow={window:preview,projectId};
    preview.on('closed',()=>{if(webpageWindow?.window===preview)webpageWindow=null;});
    preview.on('page-title-updated',event=>event.preventDefault());
    preview.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    for(const event of ['will-frame-navigate','will-redirect'])preview.webContents.on(event,detail=>detail.preventDefault());
    try{
      await preview.loadURL('data:text/html;charset=utf-8;base64,'+Buffer.from(pages.webpagePreview(content)).toString('base64'));
      return true;
    }catch(error){
      if(!preview.isDestroyed())preview.destroy();
      throw error;
    }
  }
  function workspaceResult(data) {
    const output=store.get('workspaceOutput',data.id);
    if(!output||store.get('run',output.id)?.status!=='completed')throw new Error('找不到已完成的本地任务');
    getChat(output.projectId);
    checkChatWritable(output.projectId);
    return output;
  }
  async function updateWorkspaceFile(data,undo) {
    const output=workspaceResult(data);
    checkWorkspaceIdle(output.projectId);
    const binding=store.get('workspaceBinding',output.projectId);
    if(binding?.bindingId!==output.bindingId)throw new Error('此改动对应的文件夹已解绑或更换，请重新发送要求');
    const item=output.files.find(item=>item.file===data.file);
    if(!item)throw new Error('找不到该文件改动');
    if(Boolean(item.applied)!==undo)return true;
    if(applyingWorkspace.size)throw new Error('请等待另一项文件写入结束');
    applyingWorkspace.add(output.projectId);
    try {
      if (undo) {
        await localWorkspace.undoWorkspaceFile(binding.root,item);
        delete item.written;
      } else {
        const text=changes.selectedChangeText(item.before,item.text,data.selected);
        await localWorkspace.applyWorkspaceFile(binding.root,{...item,text});
        item.written=text;
      }
      item.applied=!undo;
      store.put('workspaceOutput',output);
      return true;
    } finally { applyingWorkspace.delete(output.projectId); }
  }
  async function pick(extensions) {
    const result = await dialog.showOpenDialog(window,{ properties:['openFile'], filters:[{name:desktopText('研读台文件','Research Desk files'),extensions}] });
    if (result.canceled || !result.filePaths.length) return null;
    const selected = result.filePaths[0];
    if ((await stat(selected)).size > 300_000_000) throw new Error('导入包超过 300 MB');
    return readFile(selected);
  }
  const pdfTranslation=pdfTranslationModule.pdfTranslations({store,withProject,qwen,saveFile,
    notify:(projectId,translation)=>send({translationProjectId:projectId,translation})});
  stopPdfTranslations=pdfTranslation.stop;
  const figures=figureModule.figureEvidence({store,withProject,qwen,ready:modelReady,
    notify:projectId=>send({figureProjectId:projectId}),originalPage:pdfTranslation.operations['research.pdf.original']});
  stopFigureEvidence=figures.stop;
  const [{projectSearchRoutes},{researchStorage}]=await Promise.all([
    import('../core/research-search.mjs'),import('../core/research-storage.mjs'),
  ]);
  async function checkCatalog(client,provider){
    const status=await client.models().catch(error=>{
      if(provider==='qwen'&&[404,405].includes(error.status))return {connected:false,models:[],contextWindow:null};
      throw error;
    });
    if(!status.connected&&['custom','ollama'].includes(provider))
      throw new Error('该服务中没有找到模型 '+client.configuration().model);
    return status;
  }
  async function probeModel(client,provider){
    const result=await client.chat([{role:'user',content:'请只回复 OK。'}],
      {maxTokens:provider==='custom'?120:1024,timeouts:{total:provider==='ollama'?120000:30000}});
    if(typeof result.text!=='string'||!result.text.trim())throw new Error('模型未返回文本，请检查模型 ID 和接口');
    return result;
  }

  const paths = {
    ...pdfTranslation.operations,
    ...researchStorage({store,previewMemory:pdfTranslation.previewMemory,clearPreviews:pdfTranslation.clearPreviews,
      reveal:path=>shell.showItemInFolder(path)}),
    ...projectSearchRoutes({store,withProject}),
    ...figures.paths,
    ...ideaTools.paths,
    'usage.today': () => usage.todayUsage(store),
    'research.summary': data => summaries.get(data),
    'research.summary.finding.review': data => summaries.reviewFinding(data),
    'research.summary.request': data => summaries.request(data),
    'research.summary.export': data => {
      const summary=summaries.get(data);
      if(summary?.status!=='ready')throw new Error('请先生成论文阅读卡');
      const file=store.get('file',data.fileId);
      const sources=summary.refs.map(id=>{
        const chunk=store.get('chunk',id);
        return '- 片段 '+id.split(':').at(-1)+' · '+(chunk?.location??'原文位置')+(chunk?.text?'：'+chunk.text.replace(/\s+/g,' ').slice(0,220):'');
      });
      const body=summary.card?summaryModule.summaryText(summary.card):summary.text;
      const text='# '+file.name+'\n\n'+body+'\n\n## 原文定位\n'+sources.join('\n');
      return saveFile(file.name.replace(/\.pdf$/i,'').slice(0,90)+'-阅读卡.md',Buffer.from(text));
    },
    ...literature.researchLibrary({store,withProject,qwen,engine,roles:workflow.rolePresets.find(item=>item.id==='research').roles,saveFile}),
    ...studio.paths,
    ...researchFlow.researchWorkflow({store,withProject,qwen,ready:modelReady,saveFile,
      notify:(projectId,focusReview)=>send({focusProjectId:projectId,focusReview})}),
    ...knowledge,
    ...exploration.paths,
    'research.tasks':({projectId})=>{
      withProject(projectId);
      const counts=new Map();
      for(const key of store.keys('pdfTranslation',projectId)){
        const fileId=key.slice(0,key.lastIndexOf(':'));
        counts.set(fileId,(counts.get(fileId)??0)+1);
      }
      const translations=store.list('pdfTranslationJob',projectId).map(job=>({...job,translated:counts.get(job.id)??0}));
      return {translations,comparisons:studio.paths['research.studio']({projectId}).jobs,summaries:summaries.list(projectId)};
    },
    boot: () => {
      const projects=store.list('project');
      const groups=Map.groupBy(projects.filter(project=>!project.kind&&!project.archived&&!project.deleted),
        project=>project.title.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase());
      const projectFiles=Object.fromEntries([...groups.values()].filter(group=>group.length>1).flatMap(group=>group.map(({id})=>{
        const files=store.list('file',id).filter(file=>!file.deleted);
        return [id,{count:files.length,names:files.slice(0,8).map(file=>file.name)}];
      })));
      return {connection:connection(),projects,projectFiles,edition:edition?.name,roles:workflow.roles,rolePresets:workflow.rolePresets,
        dimensions:workflow.dimensions,nodeTypes:workflow.nodeTypes,modes:workflow.modes};
    },
    'chat.list': (data={}) => {
      const query=String(data.query??'').trim().slice(0,200).toLocaleLowerCase();
      const index=text=>String(text??'').toLocaleLowerCase().indexOf(query);
      return store.list('project').filter(item=>item.kind==='chat'&&!item.deleted&&Boolean(item.archived)===(data.archived===true))
        .sort((a,b)=>(b.pinnedAt??'').localeCompare(a.pinnedAt??'')||b.updatedAt.localeCompare(a.updatedAt))
        .flatMap(({id,title,updatedAt,pinnedAt,archived})=>{
          const row={id,title,updatedAt,pinned:Boolean(pinnedAt),archived};
          if(!query||index(title)>=0)return [row];
          for(const run of chatRuns(id).reverse()) {
            const match=[run.task,run.report,...run.messages.filter(message=>!message.anonymous&&!message.interrupted).map(message=>message.text)].find(value=>index(value)>=0);
            if(match) {
              const at=index(match);
              return [{...row,matchRunId:run.id,excerpt:match.slice(Math.max(0,at-24),at+query.length+45).replace(/\s+/gu,' ')}];
            }
          }
          const file=store.list('file',id).find(file=>!file.deleted&&index(file.name)>=0);
          return file?[{...row,excerpt:file.name}]:[];
        });
    },
    'chat.detail': data => {
      const chat=getChat(data.id);
      const notes=store.list('pdfNote',chat.id);
      const files=store.list('file',chat.id).filter(file=>!file.deleted&&!file.sourceUrl).map(file=>({
        ...file,...(file.visionPages?{pdfReadable:file.pdfTextIndex?.map(item=>item?.readable??null)??[],
          pdfNotes:notes.filter(note=>note.id.startsWith(file.id+':')).map(note=>Number(note.id.slice(file.id.length+1)))}:{}),
      }));
      return {id:chat.id,title:chat.title,draft:chat.chatDraft??'',archived:chat.archived,runs:chatRuns(chat.id).map(run=>chatSummary(run,files)),files,
        reviews:store.list('run',chat.id).filter(run=>run.reviewSeed).map(run=>({id:run.id,title:run.title,sourceId:run.reviewSeed.runId})),
        workspace:store.get('workspaceBinding',chat.id)?.root??null,pins:chat.evidencePins??[]};
    },
    'chat.draft': data => {
      const chat=getChat(data.id);
      checkChatWritable(chat.id);
      const draft=String(data.draft??'').slice(0,7000);
      if((chat.chatDraft??'')!==draft)store.put('project',{...chat,chatDraft:draft});
      return true;
    },
    'chat.edit': data => {
      const chat=getChat(data.id);
      checkChatWritable(chat.id);
      const title=data.title===undefined?chat.title:String(data.title).replace(/\s+/gu,' ').trim().slice(0,100);
      if(!title)throw new Error('请输入对话名称');
      return store.put('project',{...chat,title,archived:data.archived===undefined?chat.archived:data.archived===true,
        ...(data.title===undefined?{}:{customTitle:true}),updatedAt:storage.now()});
    },
    'chat.review.prepare': data => reviewSeed(getChat(data.id),data.runId),
    'review.index': () => {
      const chats=new Map(store.list('project').filter(project=>project.kind==='chat'&&!project.deleted).map(project=>[project.id,project.title]));
      return store.list('run').filter(run=>run.reviewSeed&&chats.has(run.projectId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
        .map(run=>({id:run.id,projectId:run.projectId,chatTitle:chats.get(run.projectId),title:run.title,status:run.status}));
    },
    'chat.templates': () => store.get('personal','chatTemplates')?.items??[],
    'chat.template.save': data => {
      const current=store.get('personal','chatTemplates')?.items??[];
      const name=String(data.name??'').trim().slice(0,60);
      const prompt=String(data.prompt??'').trim().slice(0,7000);
      if(!name||!prompt)throw new Error('请填写模板名称和内容');
      if(current.length>=30&&!current.some(item=>item.name===name))throw new Error('最多保存 30 个自定义模板');
      const items=[...current.filter(item=>item.name!==name),{name,prompt}];
      store.put('personal',{id:'chatTemplates',items});
      return items;
    },
    'chat.template.remove': data => {
      const items=(store.get('personal','chatTemplates')?.items??[]).filter(item=>item.name!==data.name);
      store.put('personal',{id:'chatTemplates',items});
      return items;
    },
    'chat.evidence.pin': data => {
      const chat=getChat(data.id);
      checkChatWritable(chat.id);
      const {chunk,file}=paths['file.reference']({projectId:chat.id,chunkId:data.chunkId});
      if(!file||file.deleted)throw new Error('原文已删除');
      const pins=(chat.evidencePins??[]).filter(pin=>pin.chunkId!==chunk.id);
      if(data.remove!==true){
        if(pins.length>=8)throw new Error('最多固定 8 条证据，请先取消一条');
        const quote=String(data.quote??'').trim().slice(0,900)||chunk.text.slice(0,900);
        if(!chunk.text.includes(quote))throw new Error('请选择原文摘录中的文字');
        pins.push({chunkId:chunk.id,name:file.name,location:chunk.location,quote});
      }
      store.put('project',{...chat,evidencePins:pins});
      return pins;
    },
    'chat.evidence.locate': data => {
      getChat(data.id);
      const {chunk,file}=paths['file.reference']({projectId:data.id,chunkId:data.chunkId});
      if(file?.extension!=='.pdf'||!chunk.page||file.deleted)return [];
      const bytes=store.original(file.id);
      if(!bytes)return [];
      const chosen=String(data.quote??'').trim().slice(0,900);
      const quote=chosen&&chunk.text.includes(chosen)?chosen:chunk.text.slice(0,2400);
      return docs.documentWorker(['pdf-quote',String(chunk.page),Buffer.from(quote).toString('base64')],bytes).then(result=>result.boxes);
    },
    'chat.pin': data => {
      checkChatWritable(data.id);
      const chat=getChat(data.id);
      store.put('project',{...chat,pinnedAt:data.pinned===true?(chat.pinnedAt??storage.now()):null});
      return true;
    },
    'chat.delete': async data => {
      checkChatWritable(data.id);
      const chat=getChat(data.id);
      if(chatAttaching.has(chat.id)||chatSubmitting.has(chat.id)||applyingWorkspace.has(chat.id))throw new Error('正在保存附件、问题或本地文件，请稍后删除');
      chatDeleting.add(chat.id);
      try {
        const running=store.list('run',chat.id).filter(run=>engine.active.has(run.id));
        await Promise.all(running.map(run=>engine.cancelAndWait(run.id)));
        if(webpageWindow?.projectId===chat.id)webpageWindow.window.destroy();
        store.eraseProject(chat.id);
        return true;
      }finally {chatDeleting.delete(chat.id);}
    },
    'chat.attach': async data => {
      const selected=await dialog.showOpenDialog(window,{properties:['openFile','multiSelections'],filters:extensions});
      return selected.canceled?null:chatAttach(data.id,selected.filePaths.slice(0,30));
    },
    'chat.workspace.choose': async data => {
      const selected=await dialog.showOpenDialog(window,{title:'选择本地项目文件夹',properties:['openDirectory']});
      if(selected.canceled||!selected.filePaths.length)return null;
      const folder=await localWorkspace.selectWorkspace(selected.filePaths[0]);
      const chat=ensureChat(data.id);
      checkWorkspaceIdle(chat.id);
      const previous=store.get('workspaceBinding',chat.id);
      if(previous?.root!==folder)store.put('workspaceBinding',{id:chat.id,projectId:chat.id,bindingId:storage.id(),root:folder});
      return {chatId:chat.id};
    },
    'chat.workspace.detach': data => {
      const chat=getChat(data.id);
      checkWorkspaceIdle(chat.id);
      store.remove('workspaceBinding',chat.id);
      return true;
    },
    'chat.workspace.apply': data => updateWorkspaceFile(data,false),
    'chat.workspace.undo': data => updateWorkspaceFile(data,true),
    'chat.workspace.preview': async data => {
      const output=workspaceResult(data);
      const file=output.files.find(item=>item.file===data.file&&/\.html$/i.test(item.file));
      if(!file)throw new Error('只支持预览生成的 HTML');
      return openWebpage(output.projectId,file.text);
    },
    'chat.ask': async data => {
      if(!modelReady())throw new Error('请先在设置里连接模型。');
      if(embeddingConfiguring)throw new Error('请等待向量检索测试完成');
      const parent=data.parentRunId?completedChatRun(getChat(data.id).id,data.parentRunId):null;
      const branchChange=String(data.branchChange??'').trim();
      if(parent&&(!branchChange||branchChange.length>3000))throw new Error('请输入 1–3000 字的条件变化');
      const claimRun=data.claimFocus?completedChatRun(getChat(data.id).id,data.claimFocus.runId):null;
      const index=data.claimFocus?.index;
      const claim=Number.isSafeInteger(index)&&claimRun?.claimReview?.[index];
      if(data.claimFocus&&(!claim||parent||data.focus||data.page===true||data.workspace===true))throw new Error('请选择本对话中可复核的关键主张');
      const rawQuestion=String(data.question??'').trim();
      const question=parent?parent.task.slice(0,3600)+'\n\n本次条件变化（优先于旧条件）：\n'+branchChange:claim?
        '仅复核这条主张：'+claim.claim+'\n给出新材料支持或反驳之处，说明仍需补充什么。\n'+rawQuestion.slice(0,6200):rawQuestion;
      if(!question||!parent&&question.length>7000)throw new Error('请输入 1–7000 字的问题');
      if(parent&&(data.focus||data.page===true||data.workspace===true))throw new Error('对照版本只支持重新分析议题');
      const binding=data.workspace===true?store.get('workspaceBinding',data.id||''):null;
      if(data.workspace===true&&!binding)throw new Error('请先选择本地文件夹');
      if(binding&&(data.online===true||data.page===true))throw new Error('本地文件夹任务请从文件夹模式发送');
      if(binding&&!['localhost','127.0.0.1','[::1]'].includes(new URL(modelConfig().baseUrl).hostname))throw new Error('处理本地文件夹需要本机模型 API');
      let webInput;
      if(data.online===true){
        const explicit=String(data.webTerm??'').trim();
        const link=(explicit?/^https?:\/\/\S+$/i.exec(explicit)?.[0]:/https?:\/\/[^\s，。；！？]+/i.exec(question)?.[0])?.replace(/[)\]，。；！？]+$/u,'');
        webInput=link?{url:web.httpsSource(link).href}:{query:(explicit||question).slice(0,500)};
      }
      const chat=ensureChat(data.id,question);
      const previous=chatRuns(chat.id);
      if(chatAttaching.has(chat.id)||chatSubmitting.has(chat.id)||applyingWorkspace.has(chat.id)||previous.some(run=>engine.active.has(run.id)))throw new Error('本对话正在保存文件或讨论，请稍后再发');
      chatSubmitting.add(chat.id);
      try {
        let focus;
        const explicitSelection=data.materialSelectionExplicit===true&&Array.isArray(data.fileIds)?new Set(data.fileIds):null;
        const evidencePins=parent||claim?[]:(chat.evidencePins??[]).filter(pin=>!explicitSelection||explicitSelection.has(store.get('chunk',pin.chunkId)?.fileId));
        if (data.focus) {
          if(binding||data.page===true)throw new Error('请从追问模式发送');
          const source=previous.find(run=>run.id===data.focus.runId&&run.status==='completed');
          const opinion=source?.messages.find(message=>message.id===data.focus.messageId&&!message.anonymous&&!message.interrupted);
          const original=source?.roles.find(role=>role.id===opinion?.roleId);
          if (!opinion||!original||!['ask','challenge'].includes(data.focus.mode))throw new Error('找不到可追问的角色发言');
          const challenge=data.focus.mode==='challenge';
          const critic=workflow.roles.find(role=>role.id==='risk');
          focus={mode:data.focus.mode,roleName:opinion.roleName,messageId:opinion.id,role:challenge?{...critic,id:'challenge-review',name:'反方审查员'}:original,
            message:opinion.roleName+'：'+opinion.text.slice(0,5000),
            chunkIds:(source.chunkIds??[]).slice(0,500),fileIds:source.fileIds};
          for (const chunkId of (opinion.refs??[]).slice(0,8)) {
            if((!explicitSelection||explicitSelection.has(store.get('chunk',chunkId)?.fileId))&&!evidencePins.some(pin=>pin.chunkId===chunkId))evidencePins.push({chunkId});
          }
        }
        let workspaceInputId;
        if(binding){
          const input=await localWorkspace.workspaceSnapshot(binding.root,question);
          workspaceInputId=storage.id();
          store.put('workspaceInput',{...input,id:workspaceInputId,projectId:chat.id,bindingId:binding.bindingId});
        }
        const chatContext=parent||claim||explicitSelection?'':previous.filter(run=>run.status==='completed'&&run.report).slice(-3).map(run=>'问：'+run.task.slice(0,450)+'\n结论：'+run.report.slice(0,1000)).join('\n\n');
        const artifacts=data.page===true?store.list('artifact',chat.id).filter(item=>item.kind==='html'):[];
        const discussion=data.pageFromRun?previous.find(run=>run.id===data.pageFromRun&&run.status==='completed'&&run.report):null;
        if(data.pageFromRun&&!discussion)throw new Error('找不到用于生成网页的讨论结论');
        const revision=data.pageBaseId?artifacts.find(item=>item.id===data.pageBaseId):
          data.page===true&&data.revise!==false&&!discussion?artifacts.sort((a,b)=>b.at.localeCompare(a.at))[0]:null;
        if(data.pageBaseId&&!revision)throw new Error('找不到要修改的网页版本');
        const materialIds=Array.isArray(data.fileIds)?data.fileIds:[...(parent?.fileIds??[]),...(parent?.webSources??[]).map(source=>source.id)];
        const followupFiles=explicitSelection?[]:focus?.fileIds??discussion?.fileIds??[];
        const run=await engine.create(chat,{chat:true,chatContext,task:question,roundCount:1,forceVisual:data.forceVisual===true,
          chatMode:claim?'quick':data.chatMode??parent?.chatMode,visionMode:data.visionMode??parent?.visionMode,
          visionByFile:data.visionByFile??parent?.pdfPlan?.visionByFile,
          ...(claim?{claimOrigin:{runId:claimRun.id,index}}:{}),
          pdfRanges:data.pdfRanges??parent?.pdfPlan?.ranges,
          ...(parent?{title:parent.title.slice(0,70)+' · 对照版本',branchChange,
            retainedWeb:parent.webSources?.filter(source=>materialIds.includes(source.id)),createdFrom:{runId:parent.id,checkpointId:null}}:{}),
          fileIds:[...new Set([...followupFiles,...materialIds])],webInput,page:data.page===true,pageBaseId:revision?.id,pageBrief:discussion?.report?.slice(0,12000),workspaceInputId,focus,evidencePins});
        const current=getChat(chat.id);
        store.put('project',{...current,title:previous.length||current.customTitle?current.title:question.replace(/\s+/g,' ').slice(0,42),updatedAt:storage.now()});
        try {await engine.resume(run.id);return {chatId:chat.id,run:chatSummary(engine.get(run.id))};}
        catch(error){return {chatId:chat.id,run:chatSummary(run),error:error.message};}
      } finally {chatSubmitting.delete(chat.id);}
    },
    'webpage.preview': data => {
      const item=webpageArtifact(data);
      return openWebpage(item.projectId,item.content);
    },
    'webpage.export': data => saveFile('研读台网页.html',webpageArtifact(data).content),
    'webpage.copy': data => {clipboard.writeText(webpageArtifact(data).content);return true;},
    'settings.language': ({language}) => {
      if (language!=='en'&&language!=='zh-CN') throw new Error('Unsupported interface language');
      const next={...settings,language};
      store.put('settings',next);
      settings=next;
      return connection();
    },
    'settings.save': data => {
      settings = { ...settings, theme:data.theme === 'dark' ? 'dark' : 'light' };
      if ([1,2,3,4].includes(data.concurrent)) settings.concurrent = data.concurrent;
      if (data.searchUrl !== undefined) {
        if (data.searchUrl && new URL(data.searchUrl).protocol !== 'https:') throw new Error('搜索连接器必须使用 HTTPS');
        settings.searchUrl = String(data.searchUrl).slice(0,500);
      }
      if (data.collaboration) {
        const url = new URL(data.collaboration.url);
        if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('协作服务需使用 HTTPS，或在本机使用 HTTP');
        settings.collaboration = { url:url.origin, token:String(data.collaboration.token).slice(0,256) };
      }
      store.put('settings',settings);
      engine.settingsChanged();
      return connection();
    },
    'embedding.choose': async data => {
      const result=await dialog.showOpenDialog(window,data.kind==='python'?{properties:['openFile'],filters:[{name:'Python',extensions:['exe']}]}:{properties:['openDirectory']});
      return result.canceled ? null : result.filePaths[0];
    },
    'embedding.conda': () => conda.condaEnvironments(),
    'embedding.configure': async data => {
      if(engine.active.size||embeddingConfiguring)throw new Error('请等待检索测试完成，或暂停正在运行的会议');
      embeddingConfiguring=true;
      const previous=embedding.embeddingSettings();
      const started=Date.now();
      try {
        const next=embedding.configureEmbedding(data);
        const vector=(await docs.embeddingVectors(['采购的预算上限是多少？'],true))[0];
        const dimension=Buffer.from(vector,'base64').length/4;
        if(!dimension)throw new Error('检索模型未返回向量');
        settings={...settings,embedding:next};
        store.put('settings',settings);
        embeddingWarning='';
        engine.settingsChanged();
        return {connection:connection(),dimension,ms:Date.now()-started};
      } catch(error) { embedding.configureEmbedding(previous);throw error; }
      finally { embeddingConfiguring=false; }
    },
    'embedding.test': async () => {
      const started=Date.now();
      const vector=(await docs.embeddingVectors(['采购的预算上限是多少？'],true))[0];
      const dimension=Buffer.from(vector,'base64').length/4;
      return {dimension,ms:Date.now()-started,mode:embedding.embeddingSettings().mode};
    },
    'model.ollama.detect': ({baseUrl}={})=>ollama.ollamaSnapshot(baseUrl,{readGpuInfo:()=>app.getGPUInfo('basic')}),
    'model.catalog': async data=>{
      const {config,key}=channels.resolveModelProfile(settings,data,{catalog:true});
      return new model.Qwen(()=>key,fetch,()=>1,()=>config).models();
    },
    'model.test': async () => {
      const {provider}=modelConfig();
      const status=await checkCatalog(qwen,provider);
      const result=await probeModel(qwen,provider);
      return { ...status,connected:true,sample:result.text,usage:result.usage };
    },
    'model.configure': async data => {
      if(engine.active.size||chatSubmitting.size)throw new Error('请等待任务准备完成或暂停正在运行的会议后修改 API 配置');
      const attempt=++configurationAttempt;
      const {config,key}=channels.resolveModelProfile(settings,data);
      const probe=new model.Qwen(()=>key,fetch,()=>1,()=>config,recordUsage);
      const status=await checkCatalog(probe,config.provider);
      await probeModel(probe,config.provider);
      if(attempt!==configurationAttempt||engine.active.size||chatSubmitting.size)throw new Error('配置已更新或会议已开始，请重新测试后保存');
      settings={...settings,key,modelConnection:config,modelProfiles:{...channels.storedProfiles(settings),[config.provider]:{...config,key}}};
      store.put('settings',settings);
      engine.settingsChanged();
      summaries.kick();
      ideaTools.resume();
      return {connection:connection(),contextWindow:config.contextWindow??status.contextWindow};
    },
    'project.create': data => {
      const title = String(data.title ?? '').trim().slice(0,100);
      if (!title) throw new Error('请输入项目名称');
      return store.put('project',{ id:storage.id(), title, description:String(data.description ?? '').slice(0,5000), tags:String(data.tags ?? '').slice(0,200), updatedAt:storage.now(), createdAt:storage.now(), archived:false, deleted:false });
    },
    'project.edit': data => {
      const project = store.get('project',data.id);
      if (!project) throw new Error('项目不存在');
      for (const key of ['archived','deleted']) if (typeof data[key] === 'boolean') project[key] = data[key];
      for (const [key,length] of [['title',100],['description',5000],['tags',200]]) if (typeof data[key] === 'string' && (key !== 'title' || data[key].trim())) project[key] = data[key].trim().slice(0,length);
      project.updatedAt = storage.now();
      return store.put('project',project);
    },
    'project.purge': data => {
      const project = store.get('project',data.id);
      if (!project?.deleted || data.confirm !== project.title) throw new Error('请在回收站输入完整项目名以删除');
      if (store.list('run',project.id).some(run => engine.active.has(run.id))) throw new Error('请先停止运行中的会议');
      for (const run of store.list('run',project.id)) if (store.get('syncBinding',run.id)) throw new Error('请先结束待删除项目的会议共享');
      store.eraseProject(project.id);
      return true;
    },
    'project.copy': data => {
      const source = withProject(data.id);
      const project = paths['project.create']({ ...source, title:source.title + ' · 副本' });
      try {
        store.tx(() => {
          Object.assign(project,{...(source.researchGlossary?{researchGlossary:source.researchGlossary}:{})});
          store.put('project',project);
          for (const file of store.list('file',source.id).filter(file => !file.deleted)) {
            const nextId = storage.id();
            const original = store.original(file.id);
            store.put('file',{ ...file, id:nextId, projectId:project.id });
            if (original) store.original(nextId,original);
            for(const key of store.keys('pdfTranslation',source.id).filter(key=>key.startsWith(file.id+':'))){
              const translated=store.get('pdfTranslation',key);
              pdfTranslationModule.savePdfTranslation(store,{...translated,id:nextId+':'+translated.page,fileId:nextId,projectId:project.id});
            }
            const summary=store.get('paperSummary',file.id);
            if(summary?.status==='ready'){
              const remap=ref=>ref?.replace(file.id,nextId)??null;
              const card=summary.card&&Object.fromEntries(Object.entries(summary.card).map(([key,value])=>
                [key,Array.isArray(value)?value.map(item=>({...item,ref:remap(item.ref)})):value]));
              const findingReviews=summary.findingReviews?.map(review=>review&&({...review,
                sources:review.sources.map(item=>({...item,ref:remap(item.ref)}))}));
              store.put('paperSummary',{...summary,card,findingReviews,id:nextId,projectId:project.id,refs:summary.refs.map(remap)});
            }
            for (const type of ['paper','passage']) for (const item of store.list(type,source.id).filter(item=>item.fileId===file.id)) {
              const copied={...item,id:item.id.replace(file.id,nextId),fileId:nextId,projectId:project.id};
              store.put(type,copied);
            }
            for (const chunk of store.list('chunk',source.id).filter(item => item.fileId === file.id)) store.put('chunk',{ ...chunk, fileId:nextId, projectId:project.id, id:chunk.id.replace(file.id,nextId) });
          }
        });
      } catch (error) { store.remove('project',project.id); throw error; }
      return project;
    },
    'project.detail': data => {
      const project = withProject(data.id);
      const runs=store.list('run',data.id).filter(run=>project.kind!=='chat'||!run.chat);
      return { project, summaries:summaries.list(data.id), files:store.list('file',data.id), discussions:literature.discussionThreads(runs),
        runs:runs.filter(run=>!run.researchTrashedAt).map(run => ({ id:run.id, title:run.title, status:run.status, error:run.error, phase:run.phase, createdAt:run.createdAt, createdFrom:run.createdFrom, research:literature.isResearchRun(run),researchThreadId:run.reviewSeed?.researchThreadId })),
        roles:store.list('roles',data.id).at(-1), flows:store.list('flow',data.id), memories:store.list('memory',data.id), embeddingVersion:embedding.embeddingVersion() };
    },
    'project.export': data => {
      const project = withProject(data.id);
      if(store.list('run',project.id).some(run=>Object.keys(run.pending??{}).length||run.boxes.some(box=>!box.closed&&box.ballots.length)))throw new Error('项目仍有密封提交。揭示完成后可导出项目包，也可先创建加密备份。');
      return saveFile(project.title + '.council.json',JSON.stringify(bundle(data.id,data.originals === true)));
    },
    'project.backup': data => saveFile('研读台备份.cdk',storage.backupEncode(bundle(data.projectId || undefined,true),data.password)),
    'project.import': async data => {
      const input = await pick(data.backup ? ['cdk'] : ['json']);
      if (!input) return null;
      return { count:restore(data.backup ? storage.backupDecode(input,data.password) : JSON.parse(input.toString('utf8'))) };
    },
    'project.sample': async () => {
      const sample=await readSample();
      const project=sample.records.project[0];
      const existing=store.get('project',project.id);
      if(existing?.deleted)throw new Error('示例项目在回收站中，请先恢复');
      if(!existing)restore(sample);
      return {projectId:project.id,runId:sample.records.run[0]?.id};
    },
    'sample.preview': async () => {
      const {records}=await readSample();
      const run=records.run[0];
      return {title:run.title,task:run.task,report:run.report,refs:run.reportRefs,
        sources:records.chunk.filter(chunk=>run.reportRefs?.includes(chunk.id)),boxes:meetings.publicRun(run).boxes.filter(box=>box.closed)};
    },
    'memory.save': data => {
      const project = withProject(data.projectId);
      const value = String(data.text ?? '').trim().slice(0,3000);
      if (!value) throw new Error('请输入记忆内容');
      return store.put('memory',{ id:storage.id(), projectId:project.id, text:value, at:storage.now(), confirmed:true });
    },
    'memory.delete': data => { withProject(data.projectId); if (store.get('memory',data.id)?.projectId === data.projectId) store.remove('memory',data.id); return true; },
    'roles.save': data => {
      withProject(data.projectId);
      if (!Array.isArray(data.roles) || data.roles.length < 1 || data.roles.length > 16) throw new Error('角色模板需包含 1–16 个角色');
      return store.put('roles',{ id:storage.id(), projectId:data.projectId, roles:data.roles, chairId:data.roles.some(role=>role.id===data.chairId&&role.enabled)?data.chairId:undefined, at:storage.now() });
    },
    'flow.save': data => {
      withProject(data.projectId);
      const value = workflow.validateWorkflow(data.flow);
      return store.put('flow',{ id:storage.id(), projectId:data.projectId, name:String(data.name || '自定义工作流').slice(0,120), flow:value, at:storage.now() });
    },
    'file.add': async data => {
      withProject(data.projectId);
      const selected = await dialog.showOpenDialog(window,{ properties:['openFile','multiSelections'], filters:extensions.map(filter=>({...filter,name:desktopText(filter.name,'Paper files')})) });
      return ingestSelected(data.projectId,selected.filePaths,false,true);
    },
    'file.listChunks': async data => {
      withProject(data.projectId);
      const items = store.list('chunk',data.projectId).filter(chunk => !data.fileId || chunk.fileId === data.fileId);
      const query=String(data.query??'');
      const version=embedding.embeddingVersion();
      const vector=query && items.some(item=>item.embedding && item.embeddingVersion===version) ? await docs.semanticQuery(query) : null;
      return (query ? docs.retrieve(items,query,25,23000,vector) : items.slice(0,Math.min(300,Number(data.limit) || 120))).map(({embedding,...item})=>item);
    },
    'file.reference': data => {
      withProject(data.projectId);
      const chunk = store.get('chunk',data.chunkId);
      if (!chunk || chunk.projectId !== data.projectId) throw new Error('引用不存在或原始材料已删除');
      const { embedding, ...source }=chunk;
      const ordered=store.chunksForFile(chunk.projectId,chunk.fileId).filter(item=>!item.vision&&item.text.trim())
        .sort((a,b)=>Number(a.id.split(':').at(-1))-Number(b.id.split(':').at(-1)));
      const position=ordered.findIndex(item=>item.id===chunk.id);
      const strip=item=>{if(!item)return undefined;const {embedding,...rest}=item;return rest;};
      return { chunk:source, file:store.get('file',chunk.fileId),
        prev:position>0?strip(ordered[position-1]):undefined,
        next:position>=0&&position<ordered.length-1?strip(ordered[position+1]):undefined };
    },
    'file.openWebSource': data => {
      getChat(data.projectId);
      const file=store.get('file',data.id);
      if(!file?.sourceUrl||file.projectId!==data.projectId)throw new Error('网页来源不存在');
      return shell.openExternal(web.httpsSource(file.sourceUrl).href);
    },
    'file.preview': async data => {
      withProject(data.projectId);
      checkChatWritable(data.projectId);
      const file = store.get('file',data.id);
      if (!file || file.projectId !== data.projectId || file.deleted) throw new Error('材料不可用');
      if (file.visionPages) return engine.previewPdf(data.projectId,file.id,Number(data.page)||1);
      if(file.extension==='.pdf')return pdfTranslation.operations['research.pdf.original']({projectId:data.projectId,fileId:file.id,page:Number(data.page)||1});
      const original = store.original(file.id);
      if (!original) throw new Error('此项目包未包含原文件');
      if (Number.isSafeInteger(data.mediaIndex) && ['.docx','.pptx'].includes(file.extension)) return docs.documentWorker(['media',file.extension,String(data.mediaIndex)],original);
      return docs.documentWorker(['extract',file.extension,String(Number(data.page) || 1)],original);
    },
    'file.quote.locate': async data => {
      withProject(data.projectId);
      const chunk = store.get('chunk',data.chunkId);
      if (!chunk || chunk.projectId !== data.projectId || !chunk.page) return [];
      const file = store.get('file',chunk.fileId);
      if (!file || file.deleted || file.extension !== '.pdf') return [];
      const quote = String(data.quote ?? '').trim().slice(0,900);
      if (!quote) return [];
      const bytes = store.original(file.id);
      if (!bytes) return [];
      const result = await docs.documentWorker(['pdf-quote',String(chunk.page),Buffer.from(quote).toString('base64')],bytes);
      return Array.isArray(result?.boxes) ? result.boxes : [];
    },
    'file.vision': async data => {
      withProject(data.projectId);
      const file = store.get('file',data.id);
      if (!file || file.projectId !== data.projectId || file.deleted) throw new Error('材料不可用');
      const original = store.original(file.id);
      if (!original) throw new Error('此项目包未包含原文件');
      const view = await docs.documentWorker(['extract',file.extension,String(Number(data.page) || 1)],original);
      if (!view.preview) throw new Error('该文件没有可供视觉输入的图像');
      const result = await qwen.chat([{ role:'user', content:[{ type:'text',text:'请根据图像描述可见的对象、图表或空间关系。无法识别时明确说明。' }, { type:'image_url', image_url:{ url:'data:' + view.mime + ';base64,' + view.preview } }] }],{ maxTokens:1500, timeouts:{ total:120000 } });
      if (!result.text) throw new Error('指定模型没有返回视觉描述');
      return result.text;
    },
    'file.annotate': data => {
      withProject(data.projectId);
      const file = store.get('file',data.id);
      if (!file || file.projectId !== data.projectId || file.deleted) throw new Error('材料不可用');
      const note = String(data.text ?? '').trim().slice(0,5000);
      if (!note) throw new Error('请输入人工材料说明');
      store.tx(() => {
        file.count++;
        store.put('chunk',{ id:file.id + ':' + file.count, projectId:data.projectId, fileId:file.id, text:note, location:'人工说明 · 第 ' + file.count + ' 片' });
        store.put('file',file);
      });
      return file;
    },
    'file.reindex': data => {
      withProject(data.projectId);
      return docs.reindexFile(store,data.projectId,data.id);
    },
    'run.create': data => {
      const project = withProject(data.projectId);
      checkChatWritable(project.id);
      const {reviewSourceId,reviewSeed:ignoredSeed,chat:ignoredChat,...options}=data;
      if(reviewSourceId){
        const seed=reviewSeed(getChat(project.id),reviewSourceId);
        const source=completedChatRun(project.id,reviewSourceId);
        const available=new Set(store.list('file',project.id).filter(file=>!file.deleted).map(file=>file.id));
        const selected=new Set((Array.isArray(options.fileIds)?options.fileIds:seed.fileIds).filter(id=>available.has(id)));
        const baselineIds=[...new Set([...source.fileIds,...(source.webSources??[]).map(item=>item.id),
          ...(source.reportRefs??[]).map(id=>store.get('chunk',id)?.fileId).filter(Boolean)])];
        const baseline=baselineIds.every(id=>selected.has(id))?source.report.slice(0,8500):'';
        const proposedFlow=options.flow??workflow.defaultFlow(options.election);
        const terminal=proposedFlow.nodes?.find(node=>node.type==='report'&&!node.next);
        const flow=terminal&&!proposedFlow.nodes.some(node=>node.id==='review-conclusion')?{...proposedFlow,nodes:[
          ...proposedFlow.nodes.map(node=>node===terminal?{...node,next:'review-conclusion'}:node),
          {id:'review-conclusion',type:'verify',next:null,x:terminal.x+170,y:terminal.y},
        ]}:proposedFlow;
        Object.assign(options,{flow,fileIds:[...selected],reviewSeed:{runId:seed.runId,baseline,baselineIds,pins:seed.pins,
          claims:baseline?seed.claims:[],pdfPlan:seed.pdfPlan??{pages:[],ranges:{},allowVision:true}},createdFrom:{runId:seed.runId,checkpointId:null}});
      }
      if (!options.useMemory) return engine.create(project,options);
      const memories = store.list('memory',project.id).map(record => record.text).join('\n');
      return engine.create(project,{ ...options, task:String(options.task ?? '') + '\n\n用户确认的项目记忆：\n' + memories });
    },
    'run.detail': data => {
      const run = engine.get(data.id);
      if(run.researchTrashedAt)throw new Error('请先从回收站恢复这场讨论');
      const events = store.list('event',run.projectId).filter(event => event.runId === data.id).sort((a,b) => a.seq-b.seq);
      const checkpoints = store.list('checkpoint',run.projectId).filter(item => item.runId === run.id).map(({ snapshot, ...item }) => item);
      const artifacts = store.list('artifact',run.projectId).filter(item => item.runId === run.id);
      const workspace=run.status==='completed'?store.get('workspaceOutput',run.id):null;
      const binding=workspace?store.get('workspaceBinding',run.projectId):null;
      const workspaceFiles=workspace?.files.map(({file,before,text,applied,written})=>({file,before,text,applied:Boolean(applied),written,canApply:binding?.bindingId===workspace.bindingId}));
      return { run:meetings.publicRun(withFollowup(run)), events, checkpoints, artifacts, workspaceFiles, researchHistory:literature.discussionHistory(store,run),
        ...(literature.isResearchRun(run)?{researchQuestion:literature.researchQuestion(run),
          discussionContext:discussionContext.discussionContextDetail(store,run)}:{}) };
    },
    'run.resume': data => {
      if(embeddingConfiguring)throw new Error('请等待向量检索测试完成再开始会议');
      const run=engine.get(data.id);
      checkChatWritable(run.projectId);
      if(run.chat&&chatRuns(run.projectId).some(other=>other.id!==run.id&&engine.active.has(other.id)))throw new Error('此对话还有正在运行的任务');
      return engine.resume(data.id,data.budget);
    },
    'run.pause': data => engine.control(data.id,'pause'),
    'run.cancel': data => engine.control(data.id,'cancel'),
    'run.note': data => engine.note(data.id,data.text,data.target),
    'run.decision': data => engine.decide(data.id,data.candidate,data.reason),
    'run.followup.save': data => {
      const run=engine.get(data.id);
      withProject(run.projectId);
      checkChatWritable(run.projectId);
      const hasSource=ref=>{
        const chunk=store.get('chunk',ref);
        const file=chunk&&store.get('file',chunk.fileId);
        return file?.projectId===run.projectId&&!file.deleted&&chunk.projectId===run.projectId;
      };
      const result=followup.updateFollowup(run,store.get('followup',run.id),data,{id:storage.id(),at:storage.now(),hasSource});
      store.put('followup',result);
      send({runId:run.id,event:{id:result.id+':followup',type:'followup.saved',summary:'人工跟进已更新',at:storage.now()}});
      return result;
    },
    'run.chair': data => engine.assignChair(data.id,data.roleId),
    'run.ballot': data => engine.addVote(data.id,data.boxId,data.ballot),
    'run.branch': data => {checkChatWritable(engine.get(data.id).projectId);return engine.branch(data.id,data);},
    'run.export': async data => {
      const run = withFollowup(engine.get(data.id));
      if(run.researchTrashedAt)throw new Error('请先从回收站恢复这场讨论');
      const files = store.list('file',run.projectId);
      const chunks = store.list('chunk',run.projectId);
      const research=literature.isResearchRun(run);
      const format = data.format;
      if(research&&!['md','html','docx','pdf'].includes(format))throw new Error('文献讨论支持 Markdown、HTML、Word 和 PDF');
      const markdown=research?reports.researchMarkdown(run,files,literature.discussionHistory(store,run)):reports.reportMarkdown(run,files,chunks);
      let content;
      if (format === 'md') content = markdown;
      else if (format === 'html') content = reports.reportHtml(markdown);
      else if (format === 'json') content = JSON.stringify(meetings.publicRun(run),null,2);
      else if (format === 'csv') content = reports.reportCsv(run);
      else if (format === 'docx') content = Buffer.from((await docs.documentWorker(['docx'],Buffer.from(JSON.stringify({ blocks:reports.reportDocxBlocks(markdown) })))).base64,'base64');
      else if (format === 'pdf') {
        const printer = new BrowserWindow({ show:false, webPreferences:{ javascript:false, sandbox:true } });
        try {
          await printer.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(reports.reportHtml(markdown)));
          content = await printer.webContents.printToPDF({ pageSize:'A4', printBackground:true });
        } finally { printer.destroy(); }
      } else throw new Error('未知报告格式');
      return saveFile(run.title + '.' + format,content);
    },
    'tool.calculate': data => tools.calculate(data),
    'tool.lookup': data => {
      const endpoint = data.url || settings.searchUrl;
      if (!endpoint) throw new Error('请配置 HTTPS 搜索连接器');
      return tools.lookup(endpoint,data.query);
    },
    'tool.python': data => {
      if (data.confirm !== true) throw new Error('请先审核本次代码');
      return tools.executePython(data.code);
    },
    'external.list': () => external.list(),
    'external.prepare': data => external.prepare(data.target,data.payload),
    'external.cancel': data => external.cancel(data.id),
    'external.send': async data => {
      const action=store.get('externalAction',data.id);
      if(action?.status!=='prepared')throw new Error('此动作已处理或不存在');
      const approval=await dialog.showMessageBox(window,{type:'question',title:'确认外部发送',message:'将审阅的 JSON 发送到以下接收端？',detail:action.target+'\n操作编号 '+action.id,buttons:['取消','确认发送'],defaultId:0,cancelId:0,noLink:true});
      return approval.response===1 ? external.send(action.id) : action;
    },
    'plugin.list': () => store.list('plugin'),
    'plugin.catalog': async data => {
      const source = await tools.lookup(data.url);
      const list = JSON.parse(source.summary);
      if (!Array.isArray(list) || list.length > 100) throw new Error('目录必须返回 1–100 项 JSON 插件清单');
      return list.map(tools.validatePlugin);
    },
    'plugin.install': async data => {
      const content = data.manifest ? Buffer.from(JSON.stringify(data.manifest)) : await pick(['json']);
      if (!content) return null;
      if (content.length > 50000) throw new Error('插件清单过大');
      const value = tools.validatePlugin(JSON.parse(content.toString('utf8')));
      const hash = createHash('sha256').update(content).digest('hex');
      if (data.expectedHash && hash !== data.expectedHash) throw new Error('插件 SHA-256 与预期不符');
      const previous = store.get('plugin',value.id);
      if (previous?.version === value.version) throw new Error('此版本已经安装');
      return store.put('plugin',{ ...value, hash, previous:previous ? { ...previous, previous:undefined } : null });
    },
    'plugin.action': data => {
      const plugin = store.get('plugin',data.id);
      if (!plugin) throw new Error('插件不存在');
      if (data.action === 'uninstall') store.remove('plugin',plugin.id);
      else if (data.action === 'rollback' && plugin.previous) store.put('plugin',plugin.previous);
      else if (data.action === 'toggle') store.put('plugin',{ ...plugin, enabled:!plugin.enabled });
      else throw new Error('无可用的插件操作');
      return store.list('plugin');
    },
    'plugin.run': data => {
      const plugin = store.get('plugin',data.id);
      if (!plugin?.enabled) throw new Error('请先启用插件');
      if (plugin.kind === 'statistics') return tools.calculate({ operation:'stats', values:data.values });
      return tools.lookup(plugin.endpoint,data.query,new URL(plugin.endpoint).host);
    },
    'sync.connect': data => client.connect(data.room),
    'sync.invite': data => client.invite(data.room,data.role),
    'sync.revoke': data => client.revoke(data.room,data.inviteId),
    'sync.claim': async data => {
      const run = engine.get(data.runId);
      if(engine.active.has(run.id))throw new Error('请先暂停会议再共享');
      const previous=store.get('syncBinding',run.id);
      if(previous && previous.room!==data.room)throw new Error('请先结束原房间共享');
      const result = await client.claim(data.room,run);
      store.put('syncBinding',{id:run.id,projectId:run.projectId,room:data.room});
      engine.setLease(run.id,result.expires);
      const history = store.list('event',run.projectId).filter(event => event.runId === run.id).sort((a,b) => a.seq-b.seq);
      for (const event of history) await client.publish(run.id,event);
      return result;
    },
    'sync.comment': data => client.comment(data.room,data.text),
    'sync.poll': data => client.poll(data.room,data.cursor),
    'sync.draft': data => client.editDraft(data.room,{ id:data.id,version:data.version,text:data.text }),
    'sync.upload': data => {
      const project = withProject(data.projectId);
      const file = store.get('file',data.fileId);
      if (!file || file.projectId !== project.id || file.deleted) throw new Error('材料不可用');
      const bytes = store.original(file.id);
      if (!bytes || bytes.length > 3_000_000) throw new Error('共享文件限制 3 MB，或原始文件缺失');
      return client.upload(data.room,{ hash:file.hash,name:file.name,base64:bytes.toString('base64') });
    },
    'sync.download': async data => {
      const file=await client.download(data.room,data.hash);
      const bytes=Buffer.from(file.base64,'base64');
      if (createHash('sha256').update(bytes).digest('hex')!==data.hash) throw new Error('共享文件校验失败');
      return saveFile(file.name,bytes);
    },
    'sync.ballot': data => client.ballot(data.room,data.boxId,data.ballot),
    'sync.stop': async data => {
      if(engine.active.has(data.runId))throw new Error('请先暂停会议再结束共享');
      const binding=store.get('syncBinding',data.runId);
      if(!binding)return false;
      if(client.has(data.runId))await client.stop(data.runId);
      else {
        const room=await client.connect(binding.room);
        if(room.lease?.runId===data.runId)throw new Error('另一主持设备仍在使用该会议，请等待租约结束');
      }
      store.remove('syncBinding',data.runId);
      engine.setLease(data.runId,null);
      return true;
    },
    'diagnostic.export': async () => {
      const diagnostics = store.list('run').map(run => ({ id:run.id, model:run.model, status:run.status, phase:run.phase, calls:run.calls, tokens:run.tokens, estimatedCalls:run.estimatedCalls, elapsedMs:run.elapsedMs }));
      return saveFile('研读台诊断.json',JSON.stringify({ app:app.getVersion(), platform:process.platform, diagnostics },null,2));
    },
  };
  ipcMain.handle('council:request',async (event, name, data) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('调用来源不可用');
    if (!Object.hasOwn(paths,name) || !data || typeof data !== 'object' || JSON.stringify(data).length > 750000) throw new Error('不支持的请求');
    return paths[name](data);
  });
  ipcMain.handle('council:drop-files',(event,projectId,selected)=>{
    if(!window||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw new Error('调用来源不可用');
    if(!Array.isArray(selected)||selected.length>30||selected.some(path=>typeof path!=='string'||path.length>8192))throw new Error('拖入的文件无效');
    return ingestSelected(projectId,selected,false,true);
  });
  ipcMain.handle('window:control',(_event,action)=>{
    if(!window)return;
    if(action==='minimize')window.minimize();
    else if(action==='maximize'){if(window.isMaximized())window.unmaximize();else window.maximize();}
    else if(action==='close')window.close();
  });
  ipcMain.handle('council:chat-drop-files',(event,chatId,selected)=>{
    if(!window||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw new Error('调用来源不可用');
    if(!Array.isArray(selected)||selected.length>30||selected.some(path=>typeof path!=='string'||path.length>8192))throw new Error('拖入的文件无效');
    return chatAttach(chatId,selected);
  });
  showWindow();
  summaries.kick();
  ideaTools.resume();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.whenReady().then(boot).catch(error => { dialog.showErrorBox('研读台启动失败',error.message); app.exit(1); });
  app.on('window-all-closed',() => app.quit());
  app.on('will-quit',() => { stopSummaries?.();stopPdfTranslations?.();stopResearchStudio?.();stopGraphExploration?.();stopIdeaWorkbench?.();stopFigureEvidence?.();meetingClient?.close();closeEmbedding?.();store?.close(); });
}
