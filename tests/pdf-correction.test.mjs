import test from 'node:test';
import assert from 'node:assert/strict';
import {readTranslation,incompleteProse,mixedEnglish} from '../core/pdf-translation.mjs';

const input=[{id:9},{id:17},{id:26}];
const parse=blocks=>readTranslation({text:JSON.stringify({blocks})},input);
test('preserve unambiguous translations when a batch contains bad IDs',()=>{
  const result=parse([{id:3,text:'**内容**'}, {id:1,text:'前文**'}, {id:1,text:'前文'},
    {id:'2',text:'歧义一'},{id:2,text:'歧义二'},{id:2,text:'歧义一'},
    {id:null,text:'无关'},{id:4,text:'无关'}]);
  assert.deepEqual([...result],[[26,'**内容**'],[9,'前文']]);
  assert.deepEqual([...parse([{id:'3',text:'段三'}])],[[26,'段三']]);
});
test('reject shifted IDs, malformed and truncated batches for retry',()=>{
  assert.equal(readTranslation({text:JSON.stringify({blocks:[{id:0,text:'单段补译'}]})},[input[2]]).get(26),'单段补译');
  assert.equal(parse([0,1,2].map(id=>({id,text:'错误'}))).size,0);
  assert.equal(readTranslation({text:'{"blocks":['},input).size,0);
  assert.equal(readTranslation({finish:'length',text:'{"blocks":[{"id":1,"text":"截断"}]}'},input).size,0);
});
test('detect a missing quotation and sentence tail without flagging cross-page fragments',()=>{
  const source='This "bias-rejection" capability may be an emergent property of sophisticated model alignment and safety training.';
  assert.ok(incompleteProse(source,'这种'));
  assert.ok(incompleteProse(source,'这一特点表明，例如，'));
  assert.equal(incompleteProse(source,'这种「偏差拒斥」能力可能源于模型对齐和安全训练。'),false);
  assert.equal(incompleteProse(source.slice(0,-1),'这一特点表明，'),false);
});

test('catch short English fragments while allowing identifiers and project terms',()=>{
  assert.deepEqual(mixedEnglish('相应结果 shown in Fig. 4。'),['shown in Fig']);
  assert.deepEqual(mixedEnglish('其意图是 disregarding 这一框架。'),['disregarding']);
  assert.deepEqual(mixedEnglish('模型 GPT-4 和 AgentClinic 的表现（accuracy）见图 4。'),[]);
  assert.deepEqual(mixedEnglish('采用 customword 方法。',[{target:'customword'}]),[]);
});
