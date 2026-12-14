// Opt-in live regression with a local model, isolated from the desktop library.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Store } from '../core/store.mjs';
import { pdfTranslations } from '../core/pdf-translation.mjs';
import { Qwen } from '../core/provider.mjs';

if(!process.env.DESK_QA_KEY)throw new Error('Set DESK_QA_KEY for the local model');
process.env.COUNCIL_PYTHON??=resolve('.cache/runtime/python-nuget/tools/python.exe');
process.env.COUNCIL_PYTHON_LIBS??=resolve('.local-data/python');
const qwen=new Qwen(()=>process.env.DESK_QA_KEY,fetch,()=>1,()=>({
  baseUrl:process.env.DESK_QA_URL||'http://127.0.0.1:8000/v1',model:process.env.DESK_QA_MODEL||'local-model',provider:'custom'
}));
const store=new Store(':memory:',randomBytes(32));
const input=process.argv[2]||(await readdir('.')).find(name=>/^AgentClinic.*\.pdf$/iu.test(name));
const target={projectId:'qa',fileId:'paper'};
store.put('project',{id:'qa'});
store.put('file',{id:'paper',projectId:'qa',extension:'.pdf'});
store.original('paper',await readFile(input));
const pdf=pdfTranslations({store,withProject:id=>store.get('project',id),qwen});
const call=(method,data)=>pdf.operations['research.pdf.'+method]({...target,...data});
try{
  await mkdir('.cache/pdf-fix',{recursive:true});
  for(const page of [3,5]){
    await call('translate',{page});
    const {blocks,review,pdf}=store.get('pdfTranslation','paper:'+page);
    console.log(page,blocks.length,review.map(i=>[i.kind,i.index]));
    await writeFile('.cache/pdf-fix/'+page+'.pdf',Buffer.from(pdf,'base64'));
    await writeFile('.cache/pdf-fix/'+page+'.json',JSON.stringify(blocks,null,2));
    assert.ok(blocks.every(b=>b.region[2]-b.region[0]<.55||b.source==='ARTICLE IN PRESS'));
    assert.ok(blocks.every(b=>!b.missing&&!b.untranslated));
    assert.ok(review.every(issue=>!['small','overflow'].includes(issue.kind)));
    for(const block of blocks.filter(b=>b.source.includes('“')||b.source.includes('"bias-rejection"'))){
      assert.match(block.text,/[「“"]/);
      assert.match(block.text,/[。！？.」”"]$/);
    }
  }
  const {blocks,revision}=store.get('pdfTranslation','paper:3');
  const index=blocks.findIndex(b=>b.source.includes('We challenge'));
  assert.ok(index>=0&&blocks[index].source.includes('resulting dialogue'));
  const edit={page:3,index,revision};
  const draft=await call('suggest',edit);
  assert.match(draft.text,/AgentClinic/);
  assert.equal(store.get('pdfTranslation','paper:3').revision,revision);
  await call('edit',{...edit,text:draft.text});
  const changed=store.get('pdfTranslation','paper:3');
  assert.equal(changed.blocks[index].edited,true);
  assert.equal(changed.blocks[index].text,draft.text);
  assert.ok(changed.blocks.every((b,i)=>i===index||b.text===blocks[i].text));
  await assert.rejects(call('edit',{...edit,text:draft.text}),/版本已变化/);
  console.log('Single paragraph preview, save and stale revision protection passed.');
}finally{pdf.stop();store.close();}
