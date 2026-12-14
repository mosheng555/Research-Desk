import { arch, availableParallelism, cpus, freemem, platform, totalmem } from 'node:os';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ollamaBaseUrl } from './model-channels.mjs';

const run=promisify(execFile);
const driverOptions={windowsHide:true,timeout:5500,maxBuffer:128000,encoding:'utf8'};

async function localGpus(readGpuInfo){
  const [nvidia,windows,chromium]=await Promise.allSettled([
    run('nvidia-smi',['--query-gpu=name,memory.total','--format=csv,noheader,nounits'],driverOptions),
    platform()==='win32'?run(join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"],driverOptions):undefined,
    Promise.resolve().then(()=>readGpuInfo?.()),
  ]);
  const dedicated=nvidia.status==='fulfilled'?nvidia.value.stdout.trim().split(/\r?\n/u).flatMap(line=>{
    const match=line.match(/^(.*),\s*(\d+)\s*$/u);
    return match?[{name:match[1].trim(),vram:Number(match[2])*1024**2}]:[];
  }):[];
  const controllers=windows.status==='fulfilled'?(windows.value?.stdout.trim().split(/\r?\n/u).map(name=>name.trim()).filter(Boolean)??[]):[];
  const devices=chromium.status==='fulfilled'?chromium.value?.gpuDevice??[]:[];
  const names=controllers.length?controllers:devices.map(device=>device.deviceString)
    .filter(name=>typeof name==='string'&&name.trim()&&!/swiftshader|basic render driver/iu.test(name));
  // WMI AdapterRAM is 32-bit and can misreport recent cards. Keep unknown VRAM empty.
  const all=[...dedicated];
  for(const name of names){
    if(!all.some(item=>item.name.toLowerCase()===name.toLowerCase()))all.push({name,vram:null});
  }
  return all;
}

async function ollamaExecutableFound(){
  if(platform()!=='win32')return false;
  if(process.env.LOCALAPPDATA&&await access(join(process.env.LOCALAPPDATA,'Programs','Ollama','ollama.exe')).then(()=>true,()=>false))return true;
  return run(join(process.env.SystemRoot??'C:\\Windows','System32','where.exe'),['ollama.exe'],driverOptions).then(()=>true,()=>false);
}

export async function ollamaSnapshot(baseUrl,{fetcher=fetch,readGpuInfo}={}){
  const endpoint=ollamaBaseUrl(baseUrl);
  const [gpus,executable,service]=await Promise.all([
    localGpus(readGpuInfo),ollamaExecutableFound(),
    (async()=>{
      const response=await fetcher(new URL('/api/tags',endpoint),{redirect:'error',signal:AbortSignal.timeout(3500)});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const {models}=await response.json();
      if(!Array.isArray(models))throw new Error('模型列表格式无效');
      return models.slice(0,250).flatMap(entry=>{
        const name=entry?.name??entry?.model;
        if(typeof name!=='string'||!name.trim()||name.length>180)return [];
        return [{name,size:Number.isSafeInteger(entry.size)&&entry.size>=0?entry.size:null,
          parameterSize:typeof entry.details?.parameter_size==='string'?entry.details.parameter_size.slice(0,40):'',
          quantization:typeof entry.details?.quantization_level==='string'?entry.details.quantization_level.slice(0,32):''}];
      });
    })().then(models=>({reachable:true,models}),()=>({reachable:false,models:[]})),
  ]);
  return {baseUrl:endpoint,...service,executable,hardware:{
    cpu:cpus()[0]?.model.trim()??'',logicalCores:availableParallelism(),arch:arch(),
    ram:totalmem(),freeRam:freemem(),gpus,
  }};
}
