import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';

const isWindows = process.platform === 'win32';
const pathKey = value => isWindows ? value.toLowerCase() : value;
const registeredFile = () => join(homedir(),'.conda','environments.txt');

export function condaPython(prefix) {
  if (typeof prefix !== 'string' || !isAbsolute(prefix) || !existsSync(join(prefix,'conda-meta','history'))) return null;
  const python = join(prefix,...(isWindows?['python.exe']:['bin','python']));
  return existsSync(python) ? python : null;
}

export function condaEnvironments() {
  const inherited=process.env.Path??process.env.PATH??'';
  const homes=[process.env.USERPROFILE,process.env.LOCALAPPDATA,homedir()].filter(Boolean);
  const rootCandidates=[process.env.CONDA_PREFIX,process.env.CONDA_ROOT,
    ...[process.env.CONDA_EXE,process.env._CONDA_EXE].filter(Boolean).flatMap(path=>[dirname(path),dirname(dirname(path))]),
    ...homes.flatMap(home=>['anaconda3','miniconda3','miniforge3','mambaforge'].map(name=>join(home,name))),
    ...inherited.split(delimiter).filter(Boolean).flatMap(path=>[path,dirname(path),dirname(dirname(path))])].filter(Boolean);
  let registered=[];
  try { registered=readFileSync(registeredFile(),'utf8').split(/\r?\n/); } catch { /* Some machines do not register environments. */ }
  const entries=new Map();
  function add(source,base=false) {
    if(!source || !isAbsolute(source) || !condaPython(source))return;
    let prefix;
    try { prefix=realpathSync(source); } catch { return; }
    const key=pathKey(prefix);
    if(!entries.has(key)||base)entries.set(key,{prefix,name:base?'base':basename(prefix),python:condaPython(prefix)});
  }
  for(const prefix of rootCandidates) {
    if(!condaPython(prefix))continue;
    const isBase=['condabin','pkgs'].some(dir=>existsSync(join(prefix,dir)));
    add(prefix,isBase);
    const envs=join(prefix,'envs');
    let children=[];
    try { children=readdirSync(envs,{withFileTypes:true}); } catch { /* The Conda installation can omit envs. */ }
    for(const directory of children)if(directory.isDirectory()||directory.isSymbolicLink())add(join(envs,directory.name));
  }
  for(const prefix of registered)add(prefix.trim());
  return [...entries.values()].sort((a,b)=>Number(b.name==='base')-Number(a.name==='base')||a.name.localeCompare(b.name));
}

export function condaEnvironment(prefix, inherited) {
  if(!condaPython(prefix))throw new Error('请选择带有 Python 的 Conda 环境目录');
  const root=resolve(prefix);
  const previous=inherited.CONDA_PREFIX&&resolve(inherited.CONDA_PREFIX);
  const oldPath=inherited.Path??inherited.PATH??'';
  const existing=oldPath.split(delimiter).filter(value=>{
    if(!value)return false;
    const normalized=pathKey(resolve(value));
    return !previous || normalized!==pathKey(previous) && !normalized.startsWith(pathKey(previous+sep));
  });
  const envPaths=(isWindows?[root,join(root,'Library','mingw-w64','bin'),join(root,'Library','usr','bin'),join(root,'Library','bin'),join(root,'Scripts'),join(root,'bin')]:[join(root,'bin')]).filter(existsSync);
  const result={...inherited};
  delete result.Path;
  delete result.PATH;
  return {...result,PATH:[...new Set([...envPaths,...existing])].join(delimiter),CONDA_PREFIX:root,CONDA_DEFAULT_ENV:basename(root)};
}
