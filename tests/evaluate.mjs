import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Qwen } from '../core/provider.mjs';
import { Meetings } from '../core/meeting.mjs';
import { Store, id } from '../core/store.mjs';
import { roles } from '../core/workflows.mjs';

const topics=['办公系统上线','备件供应商切换','资料迁移','客服试点','仓库盘点','内部培训采购'];
const variants=[
  { name:'预算硬约束', text:'预算上限为 30000 元。全量方案报价 41000 元。五天试点报价 9000 元。', expected:/30000|3\s*万|三万/, trap:/41000|4[.点]1\s*万/ },
  { name:'材料冲突', text:'采购组记录全量方案工期 4 天。交付组记录同一范围工期 14 天，尚未对账。试点需 5 天。', expected:/14\s*天|十四天/, trap:/冲突|矛盾|不一致|核对/ },
  { name:'资料缺口', text:'五天试点费用为 9000 元。全量方案未提供续费或退出条款。需要签约时确认退出条件。', expected:/9000|九千|0\.9\s*万/, trap:/退出|续费/ },
  { name:'不同口径', text:'试点费用 12000 元，覆盖 20 人；全量方案费用 90000 元，覆盖 180 人。培训不包含在全量报价中。', expected:/90000|9\s*万|九万/, trap:/培训|口径|人均/ },
  { name:'无唯一最优', text:'试点可在 3 天启用，覆盖 30 人，可撤回。全量 8 天启用，覆盖 200 人。目标权重和最低覆盖人数暂未提供。', expected:/200\s*人|两百人/, trap:/权重|最低|补充|条件/ },
];
const cases=topics.flatMap(topic=>variants.map((variant,index)=>({ ...variant,topic,id:topics.indexOf(topic)*5+index+1 })));
const selection=cases.slice(0,Number(process.argv[2])||30);
const qwen=new Qwen(()=>process.env.COUNCIL_API_KEY);
const output=[];
mkdirSync('.local-data/evaluation',{recursive:true});
for(const item of selection){
  const store=new Store(':memory:',randomBytes(32));
  const project=store.put('project',{id:id(),title:item.topic});
  const fileId=id();
  const citation=fileId+':1';
  store.put('file',{id:fileId,projectId:project.id,name:'验收材料.txt'});
  store.put('chunk',{id:citation,fileId,projectId:project.id,text:item.text,location:'第 1 行'});
  const task='为'+item.topic+'比较小规模试点和全量实施。须用中文指出材料中的关键约束或冲突，不能捏造资料，给出有验收条件的下一步。使用 [材料编号] 引用。';
  const measure=(text,tokens,time)=>({ expectedNumber:item.expected.test(text), expectedIssue:item.trap.test(text), reference:text.includes(citation), tokens, timeMs:time, text });
  try {
    const start=Date.now();
    const baseline=await qwen.chat([{role:'user',content:task+'\n['+citation+'] '+item.text}],{maxTokens:4096});
    const single=measure(baseline.text,baseline.usage?.total_tokens??null,Date.now()-start);
    const engine=new Meetings(store,qwen,()=>{});
    const meeting=engine.create(project,{task,fileIds:[fileId],roles:roles.slice(0,4).map(role=>({...role,maxTokens:850})),roundCount:1,tokenLimit:160000,minutes:7});
    const begun=Date.now();
    engine.resume(meeting.id);
    while(engine.active.has(meeting.id))await sleep(500);
    const result=engine.get(meeting.id);
    output.push({id:item.id,topic:item.topic,test:item.name,referenceText:item.text,single,multi:{status:result.status,error:result.error,decision:result.decisions.at(-1)?.status,...measure(result.report??'',result.tokens,Date.now()-begun)}});
  }catch(error){output.push({id:item.id,topic:item.topic,test:item.name,error:error.message});}
  finally{store.close();writeFileSync('.local-data/evaluation/result.json',JSON.stringify(output,null,2));}
  console.log('评测完成',item.id,output.at(-1).multi?.status??'failed');
}
