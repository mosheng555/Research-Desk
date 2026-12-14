// Optional local integration test. Uses only generated documents and an isolated profile.
const {app,BrowserWindow,dialog}=require('electron');
const {mkdirSync,mkdtempSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');

const root=join(__dirname,'..','.cache','library-live');
mkdirSync(root,{recursive:true});
const profile=mkdtempSync(join(root,'run-'));
process.env.COUNCIL_DATA_DIR=profile;
const key=process.env.DESK_QA_KEY;
delete process.env.DESK_QA_KEY;
delete process.env.COUNCIL_API_KEY;
const baseUrl=process.env.DESK_QA_URL||'http://127.0.0.1:8000/v1';
const model=process.env.DESK_QA_MODEL||'local-model';
const log=(...args)=>console.log(...args);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,description,limit=30000){
  const end=Date.now()+limit;
  while(Date.now()<end){
    const result=await fn();
    if(result)return result;
    await wait(150);
  }
  throw Error('Timeout: '+description);
}
const pdf=join(profile,'Retrieval evaluation.pdf');
const note=join(profile,'Retrieval notes.txt');
writeFileSync(note,'Retrieval evaluation on 200 synthetic queries compared a keyword baseline and a dense index. Recall improved from 60 to 78 percent.');
function sample(){
  const lines=['Retrieval evaluation with a dense index','Abstract','We compare two retrieval methods on a collection of 200 synthetic queries.', 'Methods','We use a fixed set of documents. Both methods rank the same documents.', 'We compare keyword search with a dense index using recall at ten.', 'Results','Recall at ten improved from 60 percent to 78 percent with the dense index.', 'Limitations','The sample is small. We did not evaluate languages other than English.'];
  const stream='BT /F1 12 Tf 50 750 Td 24 TL '+lines.map(text=>'('+text+") Tj T*").join(' ')+' ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R] /Count 1 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
  let bytes='%PDF-1.4\n';
  const offsets=objects.map((object,i)=>{const offset=bytes.length;bytes+=i+1+' 0 obj\n'+object+'\nendobj\n';return offset;});
  const xref=bytes.length;
  return bytes+'xref\n0 6\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
}
writeFileSync(pdf,sample());
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[pdf,note]});
dialog.showErrorBox=(_,error)=>console.error(error);
app.on('browser-window-created',(_,win)=>{win.on('show',()=>win.hide());win.webContents.setBackgroundThrottling(false);});
require('../desktop/main.cjs');
async function run(){
  assert.ok(key,'Set DESK_QA_KEY for local testing');
  const win=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('index.html')),'desktop');
  const js=script=>win.webContents.executeJavaScript(script,true);
  const call=(name,data={})=>js('window.council.call('+JSON.stringify(name)+','+JSON.stringify(data)+')');
  await until(()=>js("!!document.querySelector('.lit-welcome')"),'welcome');
  await call('model.configure',{baseUrl,model,key,provider:'custom'});
  log('Connected',model);
  const project=await call('project.create',{title:'文献检索实验',description:'两种检索方法的召回率如何？'});
  const projectId=project.id;
  const items=await call('file.add',{projectId});
  assert.equal(items.length,2);
  for(const file of items)assert.ok(file.count>0,file.error);
  const fileId=items.find(file=>file.extension==='.pdf').id;
  log('Imported PDF and text',items.map(file=>file.count));
  const readCard=()=>until(async()=>{
    const item=await call('research.summary',{projectId,fileId});
    return item&&['ready','failed'].includes(item.status)&&item;
  },'reading card',360000);
  let summary=await readCard();
  if(summary.status==='failed'){
    log('Retrying failed summary',summary.error);
    await call('research.summary.request',{projectId,fileId});
    summary=await readCard();
  }
  log('Reading card',summary.status,summary.error||'',summary.card?.findings?.length);
  const ref=summary.card?.findings?.find(item=>item.ref)?.ref;
  if(ref)assert.equal((await call('file.reference',{projectId,chunkId:ref})).chunk.fileId,fileId);
  const graph=await call('research.graph',{projectId});
  log('Topics',graph.topics.length,'verified reference',!!ref);
  await call('research.pdf.translate',{projectId,fileId,page:1});
  const translated=await call('research.pdf.translated',{projectId,fileId,page:1});
  assert.ok(translated?.preview&&translated.blocks?.some(block=>/[\u4e00-\u9fff]/.test(block.translation||block.text||block.target||'')),'Expected translated PDF');
  log('Translated page',translated.blocks.length);
  assert.ok(summary.card&&ref,'Missing evidence');
  const ids=items.map(file=>file.id);
  await call('research.paper.batch',{projectId,fileIds:ids,action:'addTag',value:'测试'});
  await call('research.paper.batch',{projectId,fileIds:ids,action:'favorite',value:true});
  await win.loadFile(join(__dirname,'..','dist','index.html'));
  const visible=selector=>until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')?.offsetWidth'),selector);
  const click=async selector=>{await visible(selector);await js('document.querySelector('+JSON.stringify(selector)+').click()');};
  log('Testing UI after reload');
  await visible('.lit-paper em');
  assert.equal(await js("document.querySelectorAll('.favorite-paper[aria-pressed=true]').length"),2);
  await click('.lit-paper:has([data-pdf=true])');
  await click('#reading-section-findings .lit-inline-ref');
  await visible('dialog .quote');
  await click('dialog .modal-title button');
  await js("document.querySelector('.content').scrollTop=0");
  log('Verified source dialog');
  await click('.lit-paper-actions button');
  await visible('.pdf-pane:last-child img');
  await click('.focus-toggle');
  await until(()=>js("document.querySelector('.sidebar').offsetWidth===0"),'immersive');
  log('Verified immersive mode');
  const widths=await js("[...document.querySelectorAll('.pdf-pane')].map(el=>el.offsetWidth)");
  assert.ok(widths.every(w=>w>400));
  log('Local live check passed',widths);
  app.quit();
}
setTimeout(()=>{console.error('Timed out');app.exit(1);},600000).unref();
app.whenReady().then(run).catch(error=>{console.error(String(error.message).replaceAll(key||'never','***').slice(0,500));app.exit(1);});
