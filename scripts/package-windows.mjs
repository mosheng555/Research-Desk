import { copyFile, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { Arch, build, Platform } from 'electron-builder';

const args=process.argv.slice(2);
if(args.some(arg=>arg!=='--keep-build'))throw new Error('Windows 打包只接受 --keep-build 选项');
const keepBuild=args.includes('--keep-build');
const destination=resolve('release','研读台 Setup.exe');
const temporary=destination+'.'+randomUUID()+'.tmp';
await mkdir(dirname(destination),{recursive:true});
await mkdir('.cache',{recursive:true});
const cache=await realpath('.cache');
if(dirname(cache)!==await realpath('.'))throw new Error('打包缓存目录必须位于项目中');
const staging=keepBuild?undefined:await mkdtemp(join(cache,'windows-package-'));

try {
  const artifacts=await build({
    targets:Platform.WINDOWS.createTarget(['nsis'],Arch.x64),
    publish:'never',
    ...(staging&&{config:{directories:{output:staging}}}),
  });
  const installers=artifacts.filter(path=>path.toLowerCase().endsWith('.exe'));
  if(installers.length!==1)throw new Error('Windows 构建应恰好生成一个安装程序');
  await copyFile(installers[0],temporary);
  await rename(temporary,destination);
} finally {
  try {
    await rm(temporary,{force:true});
  } finally {
    if(staging)await rm(staging,{recursive:true,force:true,maxRetries:3});
  }
}
console.log('安装包已生成：'+destination);
