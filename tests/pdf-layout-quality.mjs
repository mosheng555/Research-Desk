// Visual regression for a two-column page with a spanning figure.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Store } from '../core/store.mjs';
import { pdfTranslations } from '../core/pdf-translation.mjs';
import { documentWorker } from '../core/documents.mjs';

const [input,output]=process.argv.slice(2);
if(!input||!output)throw new Error('Usage: node tests/pdf-layout-quality.mjs <KnowLP PDF> <output folder>');
const store=new Store(':memory:',randomBytes(32));
const target={projectId:'quality-review',fileId:'knowlp',page:2};
const longText='这段译文用于验证正文完整保留在原页。'.repeat(18)+'末句完整保留。';
store.put('project',{id:target.projectId});
store.put('file',{id:target.fileId,projectId:target.projectId,extension:'.pdf'});
store.original(target.fileId,await readFile(input));
let calls=0;
let formulaCheck=false;
let retriedFormula=false;
const pdf=pdfTranslations({store,withProject:id=>store.get('project',id),qwen:{chat:async messages=>{
  calls++;
  const blocks=JSON.parse(messages.at(-1).content);
  if(formulaCheck){
    const state=blocks.find(block=>block.text.startsWith('a) State encoder:'));
    if(state){
      assert.ok(state.math.length>=5,'keep the original math tokens in the state encoder prose');
      if(state.issues){
        assert.ok(state.issues.some(issue=>issue.includes('保留公式')));
        assert.ok(state.issues.some(issue=>issue.includes('英文正文')));
        retriedFormula=true;
      }
    }
    assert.ok(blocks.every(block=>!block.text.includes('if t is the last learning stage')));
    return {text:JSON.stringify({blocks:blocks.map(block=>({id:block.id,text:
      block===state&&!block.issues?block.text.replace(block.math[0].token,''):
        '正文检查学习路径和先修关系。'+(block.math?.map(item=>item.token).join('，')??'')}))})};
  }
  if(blocks.some(block=>block.issues)){
    assert.ok(blocks.length&&blocks.every(block=>block.issues.length),'only flagged paragraphs should be retried');
    return {text:'{"blocks":[]}'};
  }
  const candidate=blocks.find(block=>block.kind==='body');
  const omitted=blocks.filter(block=>block.kind==='body').at(-1);
  return {text:JSON.stringify({blocks:blocks.filter(block=>block!==omitted).map(block=>({id:block.id,text:(
    block===candidate?longText:
    block.kind==='caption'?'图 1　对比传统方法和 KnowLP 推荐的学习路径。':
    block.kind==='heading'?'相关工作':'研究比较知识点之间的先修关系与相似关系，并评估推荐路径。')+
    (block.math?.map(item=>item.token).join('')??'')}))})};
}}});
try{
  await pdf.operations['research.pdf.translate'](target);
  const pdfKey='knowlp:2';
  const first=store.get('pdfTranslation',pdfKey);
  const longIndex=first.blocks.findIndex(block=>block.text===longText);
  assert.ok(longIndex>=0);
  assert.equal(first.pages,1);
  assert.ok(first.review.some(issue=>issue.kind==='missing'));
  assert.equal(first.review.some(issue=>issue.kind==='figure'),false);
  assert.ok(first.figures[0][2]-first.figures[0][0]>.65,'retain the spanning figure');
  assert.ok(first.blocks.some(block=>block.text.startsWith('图 1')));
  assert.ok(first.blocks.some(block=>block.region[2]<.55));
  assert.ok(first.blocks.some(block=>block.region[0]>.45));
  const translationCalls=calls;
  assert.ok(translationCalls>=2);
  const oldBlocks=first.blocks.map((block,index)=>index===longIndex?{...block,continued:true,edited:true}:block);
  store.put('pdfTranslation',{...first,version:5,blocks:oldBlocks});
  await pdf.operations['research.pdf.translate']({...target,revision:first.revision,reformat:true});
  const moved=store.get('pdfTranslation',pdfKey);
  assert.equal(moved.pages,1);
  assert.equal(moved.blocks[longIndex].text,longText);
  assert.equal(moved.blocks[longIndex].edited,true);
  assert.equal(calls,translationCalls);
  assert.deepEqual(first.figures,moved.figures);
  const {pages:[page]}=await documentWorker(['pdf-text-pages','1'],Buffer.from(moved.pdf,'base64'));
  await mkdir(output,{recursive:true});
  await writeFile(join(output,'translated.pdf'),Buffer.from(moved.pdf,'base64'));
  const renderedText=page.text.replace(/\s+/gu,'');
  assert.equal(renderedText.match(/这段译文/gu)?.length,18,'长段落的 18 句全部留在同一原文页');
  assert.ok(renderedText.includes('末句完整保留。'));
  assert.doesNotMatch(page.text,/见续页|译文续页/u);
  assert.deepEqual((await pdf.operations['research.pdf.info'](target)).review[0].issues,moved.review);
  console.log(JSON.stringify({figures:moved.figures.length,segments:moved.blocks.length,outputPages:moved.pages,
    before:first.review.length,remaining:moved.review.length,modelCalls:calls}));

  formulaCheck=true;
  await pdf.operations['research.pdf.translate']({...target,page:5});
  assert.equal(retriedFormula,true);
  const formulaPage=store.get('pdfTranslation','knowlp:5');
  const state=formulaPage.blocks.find(block=>block.source.startsWith('a) State encoder:'));
  assert.equal(state.missing,false);
  assert.ok(state.math.every(item=>state.text.includes(item.token)));
  const {pages:[formulaText]}=await documentWorker(['pdf-text-pages','1'],Buffer.from(formulaPage.pdf,'base64'));
  assert.doesNotMatch(formulaText.text,/⟦M\d+⟧|State encoder/u);
  assert.match(formulaText.text,/otherwise/u,'keep the original conditions inside the displayed formula');
}finally{pdf.stop();store.close();}
