import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discussionPassages } from '../core/discussion-reading.mjs';

// 模拟 PDF 抽取的片段形态：编号章节标题单独成短片段，正文段落跟随其后。
function paper(){
  const body=[];
  body.push({id:'f:1',fileId:'f',projectId:'p',page:1,location:'第 1 页',
    text:'BianCang A Traditional Chinese Medicine Large Language Model. Abstract. This opening page introduces the case presentation and the framework overview with enough words to stay substantive.'});
  for(let section=1;section<=6;section++){
    body.push({id:'f:'+(body.length+1),fileId:'f',projectId:'p',page:1+section*2,location:'第 '+(1+section*2)+' 页',text:section+'. Section Heading'});
    body.push({id:'f:'+(body.length+1),fileId:'f',projectId:'p',page:2+section*2,location:'第 '+(2+section*2)+' 页',
      text:'The section body describes the pipeline and the experiments with concrete conditions, baselines and metrics that matter for comparison across papers in this benchmark set.'});
  }
  return body;
}

test('问题与原文无共同词项且无向量时，片段选取回退全文覆盖而不是钉在第一页',()=>{
  const body=paper();
  const passages=discussionPassages(body,'这两个论文有什么区别',8000,undefined);
  assert.ok(passages.length>=3);
  assert.ok(passages.some(item=>item.page>=7),'选取应覆盖论文中后段章节，而不是只取开头');
  for(const passage of passages){
    const chunk=body.find(item=>item.id===passage.id);
    assert.ok(chunk&&chunk.text.includes(passage.text));
  }
});