import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageChunks } from '../core/documents.mjs';

test('检索得分并列时的兜底片段按篇轮询覆盖，每篇取头中尾且受字数上限',()=>{
  const chunks=[];
  for(const fileId of ['a','b','c']){
    for(let i=1;i<=7;i++)chunks.push({id:fileId+':'+i,fileId,projectId:'p',location:'第 '+i+' 页',
      text:fileId+' section '+i+' body '.repeat(30)});
  }
  const ranked=coverageChunks(chunks,9,24000);
  assert.deepEqual([...new Set(ranked.map(chunk=>chunk.fileId))],['a','b','c'],'三篇论文都要进入候选');
  assert.equal(ranked.length,9);
  const pages=ranked.filter(chunk=>chunk.fileId==='a').map(chunk=>chunk.id.split(':').at(-1));
  assert.ok(pages.includes('1')&&pages.includes('7'),'每篇的首尾片段都要有覆盖');
  const capped=coverageChunks(chunks,24,1500);
  assert.ok(capped.reduce((sum,chunk)=>sum+chunk.text.length,0)<=1500,'字数上限生效');
});