import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { readFileSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Store, id, now } from '../core/store.mjs';
import { validateBallot } from '../core/voting.mjs';

const fail = (status,message) => { throw Object.assign(new Error(message),{status}); };
const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

export function collaboration({ rootToken, store }) {
  if (typeof rootToken !== 'string' || rootToken.length < 24) throw new Error('请设置至少 24 字符的 COUNCIL_SYNC_OWNER_TOKEN');
  const owner = hash(rootToken);
  const getRoom = roomId => store.get('room', roomId) ?? { id:roomId, invitations:{}, revoked:[], lease:null, cursor:0, seen:{}, drafts:{}, blobs:{}, boxes:{}, remoteBallots:{} };
  function emit(room, type, value) {
    const event = { id:room.id + ':' + (++room.cursor), projectId:room.id, cursor:room.cursor, at:now(), type, ...value };
    store.put('sync-event',event);
    return event;
  }
  const requireWriter = role => { if (role === 'observer') fail(403,'观察者没有此权限'); };
  function route(room, action, role, user, data) {
    if (action === 'connect') return { room:room.id, role, cursor:room.cursor, lease:room.lease?.expires > Date.now() ? { runId:room.lease.runId, expires:room.lease.expires }:null };
    if (action === 'invite') {
      if (role !== 'owner' || !['observer','editor','voter'].includes(data.role)) fail(403,'仅所有者可以邀请成员');
      const secret = token();
      const key = hash(secret);
      room.invitations[key] = { role:data.role, inviteId:id(), expires:Date.now() + 7 * 86400_000 };
      emit(room,'member.invited',{ role:data.role, inviteId:room.invitations[key].inviteId });
      return { token:secret, ...room.invitations[key] };
    }
    if (action === 'revoke') {
      if (role !== 'owner') fail(403,'仅所有者可以撤销邀请');
      const entry = Object.entries(room.invitations).find(([, value]) => value.inviteId === data.inviteId);
      if (!entry) fail(404,'邀请不存在');
      delete room.invitations[entry[0]];
      emit(room,'member.revoked',{ inviteId:data.inviteId });
      return { revoked:true };
    }
    if (action === 'poll') {
      const cursor = Number(data.cursor) || 0;
      const events = store.list('sync-event', room.id).filter(event => event.cursor > cursor).sort((a,b) => a.cursor - b.cursor).slice(0,250);
      return { events, cursor:events.at(-1)?.cursor ?? cursor };
    }
    if (action === 'comment') {
      requireWriter(role);
      const text = String(data.text ?? '').trim().slice(0,4000);
      if (!text) fail(400,'请输入评论');
      return emit(room,'member.comment',{ author:user, role, text });
    }
    if (action === 'claim') {
      requireWriter(role);
      if (!/^[a-f0-9-]{36}$/.test(data.runId ?? '') || !/^[a-f0-9-]{36}$/.test(data.node ?? '')) fail(400,'运行编号或设备编号无效');
      const lease = room.lease;
      const same = lease?.runId === data.runId && lease.node === data.node && lease.user === user;
      if (lease?.expires > Date.now() && !same) fail(409,'另一设备正在主持本房间会议');
      const valid = same && lease.expires > Date.now();
      room.lease = { runId:data.runId, node:data.node, user, term:valid ? lease.term : (lease?.term ?? 0) + 1, expires:Date.now()+30000 };
      return { term:room.lease.term, expires:room.lease.expires };
    }
    if (['event','release'].includes(action)) {
      requireWriter(role);
      const lease = room.lease;
      if (!lease || lease.expires < Date.now() || data.runId !== lease.runId || data.node !== lease.node || data.term !== lease.term || user !== lease.user) fail(409,'工作节点租约已失效');
      if (action === 'release') { room.lease.expires=0; return { released:true }; }
      const event = data.event;
      if (!event || event.runId !== data.runId || !Number.isSafeInteger(event.seq) || event.seq < 1) fail(400,'事件格式不合法');
      const key = event.runId + ':' + event.seq;
      if (Object.hasOwn(room.seen,key)) return { cursor:room.seen[key] };
      room.boxes ??= {};
      if (event.type === 'vote.opened' && event.box?.voters?.some(voter => voter.id === 'human')) {
        room.boxes[event.box.id] = { ...event.box, runId:data.runId, closed:false };
      }
      if (event.type === 'vote.revealed' && Object.hasOwn(room.boxes,event.boxId)) room.boxes[event.boxId].closed = true;
      const saved = emit(room,'meeting.event',{ runId:event.runId, event });
      room.seen[key] = saved.cursor;
      return { cursor:saved.cursor };
    }
    if (action === 'ballot') {
      if (role !== 'owner' && role !== 'voter') fail(403,'该成员没有远程投票资格');
      const box = room.boxes && Object.hasOwn(room.boxes,data.boxId) ? room.boxes[data.boxId] : null;
      if (!box || box.closed || Date.now() > box.deadline) fail(409,'票箱已关闭或超时');
      room.remoteBallots ??= {};
      if (Object.hasOwn(room.remoteBallots,box.id)) fail(409,'该人工席位已提交选票');
      let ballot;
      try { ballot=validateBallot(box,'human',data.ballot); } catch(error) { fail(400,error.message); }
      room.remoteBallots[box.id]={ boxId:box.id,runId:box.runId,ballot };
      emit(room,'human.submitted',{ boxId:box.id, runId:box.runId });
      return { accepted:true };
    }
    if (action === 'ballots') {
      if (room.lease?.user !== user || room.lease?.runId !== data.runId || room.lease.expires < Date.now()) fail(403,'只有当前会话宿主能接收人工选票');
      return { ballots:Object.values(room.remoteBallots ?? {}).filter(entry=>entry.runId===data.runId && !room.boxes?.[entry.boxId]?.closed) };
    }
    if (action === 'draft') {
      requireWriter(role);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(data.id ?? '') || !Number.isSafeInteger(data.version) || data.version<0) fail(400,'草稿编号或版本不合法');
      const current = Object.hasOwn(room.drafts,data.id) ? room.drafts[data.id] : null;
      const conflict = (current?.version ?? 0) !== data.version;
      const key = conflict ? data.id + '-conflict-' + id().slice(0,8) : data.id;
      const next = { id:key, version:conflict ? 1 : data.version + 1, text:String(data.text ?? '').slice(0,20000), conflict, original:data.id };
      room.drafts[key] = next;
      return emit(room,'draft.saved',{ draft:next, author:user });
    }
    if (action === 'file.put') {
      requireWriter(role);
      const bytes = Buffer.from(String(data.base64 ?? ''),'base64');
      const key = hash(bytes);
      if (!bytes.length || bytes.length > 3_000_000 || data.hash !== key) fail(400,'共享文件大小或哈希不合法');
      if (!Object.hasOwn(room.blobs,key)) {
        store.original(room.id + ':' + key,bytes);
        room.blobs[key] = { name:String(data.name ?? '').slice(0,200), bytes:bytes.length };
        emit(room,'file.added',{ hash:key, ...room.blobs[key] });
      }
      return { hash:key, ...room.blobs[key] };
    }
    if (action === 'file.get') {
      if (!Object.hasOwn(room.blobs,data.hash)) fail(404,'该文件未共享');
      return { ...room.blobs[data.hash], base64:store.original(room.id + ':' + data.hash).toString('base64') };
    }
    fail(404,'不存在该协作操作');
  }
  return async (request,response) => {
    try {
      const match = /^\/rooms\/([a-zA-Z0-9_-]{1,64})\/([a-z.]{1,24})$/.exec(request.url || '');
      if (request.method !== 'POST' || !match) fail(404,'接口不存在');
      const matchToken = /^Bearer ([^\s]{24,256})$/.exec(request.headers.authorization ?? '');
      if (!matchToken) fail(401,'缺少成员令牌');
      const key = hash(matchToken[1]);
      const parts = [];
      let size=0;
      for await (const chunk of request) { size+=chunk.length; if (size>4_050_000) fail(413,'请求内容过大'); parts.push(chunk); }
      let data;
      try { data=JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { fail(400,'请求不含有效 JSON'); }
      if (!data || typeof data !== 'object') fail(400,'请求格式错误');
      const result = store.tx(() => {
        const room=getRoom(match[1]);
        const invitation=Object.hasOwn(room.invitations,key) && room.invitations[key];
        const role=key===owner ? 'owner' : invitation && invitation.expires>Date.now() ? invitation.role : null;
        if (!role) fail(403,'邀请无效或已过期');
        const value = route(room,match[2],role,key.slice(0,10),data);
        store.put('room',room);
        return value;
      });
      response.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(result));
    } catch (error) {
      if (!response.headersSent) response.writeHead(error.status ?? 500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify({ error:error.status ? error.message : '协作服务内部错误' }));
    }
  };
}

if (process.argv[1]?.endsWith('collaboration.mjs')) {
  const directory = process.env.COUNCIL_SYNC_DATA || '.local-data/sync';
  const key = Buffer.from(process.env.COUNCIL_SYNC_STORAGE_KEY ?? '', 'hex');
  if (key.length !== 32) throw new Error('COUNCIL_SYNC_STORAGE_KEY 必须是 64 位十六进制密钥');
  mkdirSync(directory,{ recursive:true });
  const store = new Store(join(directory,'collaboration.sqlite'),key);
  const listener = collaboration({ rootToken:process.env.COUNCIL_SYNC_OWNER_TOKEN,store });
  const host = process.env.COUNCIL_SYNC_HOST || '127.0.0.1';
  const port = Number(process.env.COUNCIL_SYNC_PORT || 18110);
  const tls = process.env.COUNCIL_SYNC_TLS_KEY && process.env.COUNCIL_SYNC_TLS_CERT;
  if (!tls && host !== '127.0.0.1') throw new Error('跨设备部署需要 TLS 证书和私钥');
  const server = tls ? https({key:readFileSync(process.env.COUNCIL_SYNC_TLS_KEY),cert:readFileSync(process.env.COUNCIL_SYNC_TLS_CERT)},listener) : http(listener);
  server.requestTimeout=20000;
  server.listen(port,host,() => console.log('Council Desk collaboration: ' + host + ':' + port));
}
