import test from 'node:test';
import assert from 'node:assert/strict';
import {inlineParts,summaryMarkup} from '../core/markdown.mjs';
import {structureSummary,summaryText} from '../core/paper-summary.mjs';
import katex from 'katex';

test('reading cards format headings, mathematical symbols and repeated citations',()=>{
  const text='\\*\\*知识概念结构图生成（EDU-GraphRAG）\\*\\*：用 $D_c$ 与 $\\phi(D_c)$ [60] 输入 $Q$ [56]，迭代 $T$ [64][68]。';
  const clean=summaryMarkup(text);
  assert.equal(clean,'**知识概念结构图生成（EDU-GraphRAG）**：用 $D_c$ 与 $\\phi(D_c)$ 输入 $Q$，迭代 $T$。');
  assert.equal(summaryMarkup(clean),clean);
  const parts=inlineParts(clean);
  assert.equal(parts[0].type,'strong');
  assert.deepEqual(parts.filter(p=>p.type==='math').map(p=>p.text),['D_c','\\phi(D_c)','Q','T']);
  assert.equal(summaryMarkup('结果 [103]。观察 [1, 2–4]【56】〔7〕［８］[] [片段 12]。'),'结果。观察。');
});

test('recover double escapes and JSON control characters only inside math',()=>{
  const clean=summaryMarkup('阈值 $\tau = 0.001$ [127]，$\\\\phi$、$\\\\mathcal{G}$，状态 $h_{t-1}$、$\frac{a}{b}$。');
  const expressions=inlineParts(clean).filter(p=>p.type==='math').map(p=>p.text);
  assert.deepEqual(expressions,['\\tau = 0.001','\\phi','\\mathcal{G}','h_{t-1}','\\frac{a}{b}']);
  for(const formula of expressions)assert.match(katex.renderToString(formula),/class="katex"/);
});

test('leave math, code, model names, array indexing and intervals alone',()=>{
  const source='用 A* 搜索，下标 x[3]，区间 [1, 10]，$f[2] = a*b$，\x60arr[4]\x60，\\(a[5]\\) 和 [0,1]。';
  assert.equal(summaryMarkup(source),source);
});

test('clean generated citations before resolving evidence, preserving literal source quotes and ref',()=>{
  const selected=[{number:1,chunk:{id:'doc:1',text:'original [103] data'}},{number:2,chunk:{id:'doc:2',text:'103 results'}}];
  const card=structureSummary(JSON.stringify({overview:'结果 [103]。',question:[],limits:[],metrics:[],reproduce:[],design:[],followup:[],
    topics:[{label:'图谱[1]',source:1}],method:[{text:'方法 [103]。',quote:'original [103] data',source:'[1]'}],
    findings:[{text:'对照 [103]。',source:1,quote:''}]}),selected);
  assert.equal(card.overview,'结果。');
  assert.equal(card.topics[0].label,'图谱');
  assert.deepEqual(card.method[0],{text:'方法。',quote:'original [103] data',ref:'doc:1'});
  assert.equal(card.findings[0].ref,'doc:1');
  const exported=summaryText({...card,overview:'旧版结果 [103]。'});
  assert.doesNotMatch(exported,/\[\d+\]|\[片段/);
  assert.match(exported,/原文片段 1/);
});
