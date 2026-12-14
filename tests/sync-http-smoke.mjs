import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { Store, id } from '../core/store.mjs';
import { SyncClient } from '../core/sync-client.mjs';
import { collaboration } from '../services/collaboration.mjs';

const ownerToken=randomBytes(32).toString('base64url');
const store=new Store(':memory:',randomBytes(32));
const server=createServer(collaboration({rootToken:ownerToken,store}));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const room='independent-test';
const root=new SyncClient(()=>({url,token:ownerToken}),()=>{});
const runId=id();
try {
  const invitation=await root.invite(room,'observer');
  const guest=new SyncClient(()=>({url,token:invitation.token}),()=>{});
  assert.equal((await guest.connect(room)).role,'observer');
  await root.claim(room,{id:runId});
  await root.publish(runId,{seq:1,runId,type:'stage.changed',summary:'受控测试事件'});
  const snapshot=await guest.poll(room,0);
  assert.equal(snapshot.events.at(-1).event.summary,'受控测试事件');
  assert.equal((await guest.poll(room,snapshot.cursor)).events.length,0);
  await assert.rejects(guest.comment(room,'观察者评论探测'),/没有此权限/);
  await root.stop(runId);
  assert.equal((await root.connect(room)).lease,null);
  console.log('HTTP host and independent observer passed');
} finally {
  if(root.has(runId))await root.stop(runId).catch(()=>{});
  await new Promise(resolve=>server.close(resolve));
  store.close();
}
