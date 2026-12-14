import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Store } from '../core/store.mjs';
import { graphExploration, validateGraphExploration, isBackgroundMention } from '../core/graph-exploration.mjs';
import { compareClues, annotateClueMarks, applyClueMarks } from '../core/clue-quality.mjs';

test('线索去重：假设与实验完全一致才合并，接近只标可能相似',()=>{
  const base={title:'候选一',bridge:'把路径奖励接入排序步骤。',firstStep:'固定划分比较开关。',experiment:'固定算法与数据划分，比较奖励开关。'};
  const reworded={title:'候选二',bridge:'把路径奖励接入到排序步骤。',firstStep:base.firstStep,experiment:base.experiment};
  const other={title:'候选三',bridge:'检查先修规则覆盖不到的情况。',firstStep:'构造违规顺序样本。',experiment:'比较规则与奖励的识别率。'};
  assert.equal(compareClues(base,base),'same');
  assert.equal(compareClues(base,reworded),'similar');
  assert.equal(compareClues(base,other),null);
  assert.deepEqual(annotateClueMarks([base,{...base}]),[{mergedFrom:['候选一']},null]);
  const marks=annotateClueMarks([base,reworded,other]);
  assert.deepEqual(marks[0],{similar:true});
  assert.deepEqual(marks[1],{similar:true});
  assert.deepEqual(marks[2],{});
  assert.equal(applyClueMarks([base,{...base},other]).length,2);
});

test('背景提及只按可确认的位置或片段开头判定，判断不清不标',()=>{
  assert.equal(isBackgroundMention('第 2 页','Knowledge graphs are implicit reward models for paths.'),false);
  assert.equal(isBackgroundMention('第 6 页 · 表 2','Removing the path reward reduced NDCG from 0.53 to 0.48.'),false);
  assert.equal(isBackgroundMention('第 2 页 · 引言','We study learning path recommendation.'),true);
  assert.equal(isBackgroundMention('第 1 页','1. Introduction\nWe study learning paths.'),true);
  assert.equal(isBackgroundMention('第 3 页','Abstract: we propose KnowLP for link prediction.'),true);
});

test('首页生成走线索 schema：缺首屏字段淘汰、零线索带原因、缓存按论文对直读',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  const projectId='research';
  store.put('project',{id:projectId});
  store.put('file',{id:'file-0',projectId,name:'paths.pdf',count:2});
  store.put('file',{id:'file-1',projectId,name:'rewards.pdf',count:1});
  store.put('chunk',{id:'file-0:1',fileId:'file-0',projectId,text:'Learning path recommendation ranks candidate courses with a graph structure.',location:'第 1 页',page:1});
  store.put('chunk',{id:'file-0:2',fileId:'file-0',projectId,text:'Learning path recommendation ranks candidate courses with a graph structure. The ablation study removing the concept graph drops AUROC by 0.08.',location:'第 6 页 · 表 2',page:6});
  store.put('chunk',{id:'file-1:1',fileId:'file-1',projectId,text:'Introduction\nReward models assign path-derived scores for compositional reasoning.',location:'第 1 页',page:1});
  let calls=0;
  const full={title:'路径奖励迁移',factA:'论文 A 用图结构给候选课程排序。',factB:'论文 B 用路径派生信号训练奖励模型。',
    bridge:'把路径奖励接入排序步骤，应能改善新课排序。',firstStep:'固定算法与划分，比较奖励开关下的 NDCG。',
    experiment:'固定算法与数据划分，比较奖励开关。',criterion:'若 NDCG 无提升则放弃假设。',gap:'需确认是否已有跨课程实验。',
    search:'reward model learning path cross course',additionalValue:'仅当候选课程跨课程分布时额外有用。',
    strongestCounter:'先检查简单先修规则是否已足够。',recommendWhy:'双篇依据清楚且现成数据可初步检验。',
    interface:{aOutputs:'候选课程排序',bNeeds:'可评价的路径信号',missing:'排序结果到奖励输入的映射条件'}};
  const qwen={chat:async messages=>{
    calls+=1;
    if(calls===1)return {text:JSON.stringify({ideas:[{...full,factA:''}],reason:''})};
    return {text:JSON.stringify({ideas:[{...full,evidence:[
      {source:1,quote:'Learning path recommendation ranks candidate courses'},
      {source:3,quote:'Reward models assign path-derived scores'}]}],reason:''})};
  }};
  const runtime=graphExploration({store,withProject:id=>store.get('project',id),qwen});
  const lookup=type=>({get:key=>store.get(type,key)});
  try{
    const params={projectId,topicIds:[],fileIds:['file-0','file-1'],mode:'transfer',focus:'',home:true};
    const result=await runtime.paths['research.graph.explore'](params);
    assert.equal(calls,2);
    assert.equal(result.schema,'clues-3');
    assert.equal(result.repaired,true);
    assert.equal(result.ideas.length,1);
    assert.match(result.dropped[0].why,/缺核心字段/);
    assert.equal(result.ideas[0].evidence.find(source=>source.fileId==='file-1').background,true);
    assert.equal(result.ideas[0].evidence.find(source=>source.fileId==='file-0').background,false);
    assert.doesNotThrow(()=>validateGraphExploration(result,lookup('file'),lookup('chunk')));
    const latest=await runtime.paths['research.clues.latest']({projectId,fileIds:['file-0','file-1'],mode:'transfer',focus:''});
    assert.equal(latest.record.id,result.id);
    assert.equal(latest.total,1);
    const reversed=await runtime.paths['research.clues.latest']({projectId,fileIds:['file-1','file-0'],mode:'transfer',focus:''});
    assert.equal(reversed.record,null);
    assert.equal(reversed.total,0);
    const callsBefore=calls;
    const ablation=await runtime.paths['research.graph.ablationCheck']({projectId,fileIds:['file-0','file-1']});
    assert.equal(calls,callsBefore);
    assert.ok(ablation.rows[0].hits.some(hit=>hit.ref==='file-0:2'));
    assert.equal(ablation.rows[1].hits.some(hit=>/ablation|消融/i.test(hit.quote)),false);
  }finally{runtime.stop();store.close();}
});