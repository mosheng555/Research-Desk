import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import electron from 'electron';
import { createServer } from 'vite';

const root=fileURLToPath(new URL('../',import.meta.url));
const port=Number(process.env.COUNCIL_DEV_PORT??5173);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('开发预览端口须在 1024–65535 之间');
const url='http://127.0.0.1:'+port;
const profile=resolve(root,process.env.COUNCIL_DATA_DIR??'.local-data/development');
await mkdir(profile,{recursive:true});
const nonce=randomBytes(18).toString('base64');
const server=await createServer({
  root,
  html:{cspNonce:nonce},
  plugins:[react(),{
    name:'research-desk-dev-csp',
    transformIndexHtml(html){
      return html.replace("script-src 'self';","script-src 'self' 'nonce-"+nonce+"';")
        .replace("connect-src 'none';","connect-src 'self' ws://127.0.0.1:"+port+";");
    },
  }],
  server:{
    host:'127.0.0.1',port,strictPort:true,cors:false,
    watch:{ignored:['**/.cache/**','**/.local-data/**','**/release/**','**/__pycache__/**']},
    fs:{deny:[
      '.env','.env.*','*.{crt,pem,key}','**/.git/**','**/.cache/**','**/.local-data/**',
      '**/release/**','**/.codex/**','**/.agents/**','**/*.{pdf,sqlite,cdk,council.json}',
      '**/qwen-connection.json','**/Qwen接口探测记录-*.md',
    ]},
  },
});

let child;
let timer;
let restarting=false;
let stopping=false;

function stopDesktop(instance){
  if(!instance)return;
  const timeout=setTimeout(()=>instance.kill(),4000).unref();
  instance.once('exit',()=>clearTimeout(timeout));
  if(instance.connected)instance.send('research-desk-dev-quit',error=>{if(error)instance.kill();});
  else instance.kill();
}

async function stop(){
  if(stopping)return;
  stopping=true;
  clearTimeout(timer);
  stopDesktop(child);
  await server.close();
}

function openDesktop(){
  const env={...process.env,COUNCIL_DEV_SERVER:url,COUNCIL_DATA_DIR:profile};
  delete env.ELECTRON_RUN_AS_NODE;
  child=spawn(electron,[...process.argv.slice(2),'.'],{cwd:root,env,stdio:['inherit','inherit','inherit','ipc']});
  child.once('error',error=>{
    console.error('无法启动研读台预览：'+error.message);
    process.exitCode=1;
    void stop();
  });
  child.once('exit',code=>{
    child=undefined;
    if(stopping)return;
    if(restarting){
      restarting=false;
      openDesktop();
    }else if(code===0){
      void stop();
    }else{
      console.error('研读台预览已退出。保存后台代码后会重新启动。');
    }
  });
}

try{
  await server.listen();
}catch(error){
  await server.close();
  throw error;
}
const backend=new Set(['desktop','core','resources']);
server.watcher.on('all',(event,file)=>{
  if(stopping||!['add','change','unlink'].includes(event))return;
  const [folder]=relative(root,resolve(root,file)).split(sep);
  if(!backend.has(folder)||!/\.(?:cjs|mjs|js|py)$/i.test(file))return;
  clearTimeout(timer);
  timer=setTimeout(()=>{
    if(restarting||stopping)return;
    console.log('后台代码已变更，正在重启开发预览…');
    if(child){restarting=true;stopDesktop(child);}
    else openDesktop();
  },180);
});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void stop());
if(process.platform==='win32')process.once('SIGBREAK',()=>void stop());
console.log('研读台开发预览 '+url);
openDesktop();
