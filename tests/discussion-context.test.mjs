import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Store } from '../core/store.mjs';
import { Meetings } from '../core/meeting.mjs';
import { researchLibrary } from '../core/literature.mjs';
import { rolePresets } from '../core/workflows.mjs';
import { discussionContextDetail, discussionTokens, prepareDiscussionContext } from '../core/discussion-context.mjs';

test('长对话连续压缩，缩小模型窗口后找回第 5 轮原话，并隔离取消选择的文献',async()=>{
  const store=new Store(':memory:',randomBytes(32));
  try{
    const project=store.put('project',{id:'p',title:'训练报告'});
    for(const file of ['paper','other']){
      store.put('file',{id:file,projectId:'p',name:file,count:1});
      store.put('chunk',{id:file+':1',projectId:'p',fileId:file,text:'Evidence for the annealing stage.',location:'第 3 页'});
    }
    let window=8192, fail=false, attempts=0, answerInput='';
    const qwen={getContextWindow:async()=>window,chat:async(messages,options)=>{
      assert.ok(messages.reduce((sum,message)=>sum+discussionTokens(message.content),0)+options.maxTokens<=window);
      const input=messages.at(-1).content;
      if(messages[0].content.startsWith('整理旧科研讨论')){
        attempts++;
        if(fail)throw new Error('摘要超时');
        const round=Number(input.match(/第 (\d+) 轮 · 原始问答/u)[1]);
        return {text:JSON.stringify({items:[{kind:'决定',round,text:'保留训练对照条件',refs:['invented','paper:1']}]}),finish:'stop'};
      }
      answerInput=input;
      return {text:'快速退火阶段。',finish:'stop'};
    }};
    const engine=new Meetings(store,qwen,()=>{},null,{version:()=>'',query:async()=>null});
    const actions=researchLibrary({store,withProject:()=>project,qwen,engine,roles:rolePresets.find(item=>item.id==='research').roles});
    const scope=new Set(['paper','other']);
    const save=(i)=>{
      const question=i===5?'我纠正第 2 轮：300B 只指快速退火阶段，替代了总训练量的说法。':'请分析阶段 '+i;
      return store.put('run',{id:'r'+i,projectId:'p',task:question,report:i===7?'这篇未选论文使用保密对照组。':
        '对照条件细节与推理过程。'.repeat(50),status:'completed',fileIds:[i===7?'other':'paper'],
        reportRefs:i===1?['paper:1']:[],reviewSeed:{research:true,researchQuestion:question,researchThreadId:'r1',
          researchParentId:i>1?'r'+(i-1):undefined}});
    };
    for(let i=1;i<=59;i++){
      const run=save(i);
      if(i===3||i%5===0)await prepareDiscussionContext({store,qwen,run,allowed:scope,budget:3200,window});
      if(i===3)assert.equal(attempts,0);
    }
    const last=store.get('run','r59');
    const before=discussionContextDetail(store,last);
    assert.ok(before.summaries.length>=3);
    assert.deepEqual(before.summaries[0].items[0].sources.map(source=>source.id),['paper:1']);
    actions['research.discussion.pin']({projectId:'p',runId:'r5',keep:true});
    assert.deepEqual(discussionContextDetail(store,last).pins,['r5']);

    window=4096;
    fail=true;
    const next=await actions['research.discuss']({projectId:'p',parentId:last.id,fileIds:['paper'],
      question:'第 5 轮我说的 300B 对应哪一步？'});
    engine.resume(next.id);
    while(engine.active.has(next.id))await wait(5);
    const done=engine.get(next.id);
    assert.equal(done.status,'completed',done.error);
    assert.ok(done.discussionRecall.rounds.includes(5));
    assert.match(answerInput,/300B 只指快速退火阶段，替代了总训练量的说法/u);
    assert.doesNotMatch(answerInput,/保密对照组/u);
    assert.deepEqual(discussionContextDetail(store,last).summaries,before.summaries);
    fail=false;
    const manual=await actions['research.discussion.compact']({projectId:'p',runId:done.id,fileIds:['paper']});
    assert.ok(manual.created>=0);
    const retained=discussionContextDetail(store,last);
    assert.equal(new Set(retained.summaries.map(item=>item.id)).size,retained.summaries.length);
    const manage=action=>actions['research.discussion.manage']({projectId:'p',threadIds:['r1'],action});
    await manage('trash');
    await assert.rejects(actions['research.discussion.compact']({projectId:'p',runId:done.id,fileIds:['paper']}),/找不到/u);
    await manage('restore');
    assert.deepEqual(discussionContextDetail(store,last),retained);
    await manage('trash');
    await manage('delete');
    assert.deepEqual(discussionContextDetail(store,last),{summaries:[],pins:[]});
    assert.ok(store.get('file','paper'));
  }finally{store.close();}
});
