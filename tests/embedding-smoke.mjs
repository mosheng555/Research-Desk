import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { configureEmbedding, closeEmbedding } from '../core/embedding.mjs';
import { indexChunks, semanticQuery, retrieve } from '../core/documents.mjs';

try {
  configureEmbedding({mode:'qwen',path:process.argv[2],python:process.argv[3] || 'python'});
  const start=performance.now();
  const chunks=[{id:'budget',text:'此采购计划的支出不得高于三万元。'},{id:'flower',text:'桂花香气浓郁，秋季开花。'}];
  assert.equal(await indexChunks(chunks,[],{strict:true}),2);
  const indexMs=performance.now()-start;
  const query=await semanticQuery('这次项目最多可以花多少钱？');
  assert.ok(query?.encoded);
  assert.equal(Buffer.from(query.encoded,'base64').length/4,1024);
  const rank=retrieve(chunks,'这次项目最多可以花多少钱？',2,3000,query);
  assert.equal(rank[0].id,'budget');
  const k=performance.now();
  await semanticQuery('供应商费用没有写清楚');
  console.log(JSON.stringify({dimension:1024,ranking:rank.map(item=>item.id),indexMs:Math.round(indexMs),warmQueryMs:Math.round(performance.now()-k),version:query.version}));
} finally { closeEmbedding(); }
