import { randomUUID } from 'node:crypto';

export class SyncClient {
  constructor(config, notify) { this.config=config; this.notify=notify; this.leases=new Map(); }
  has(runId) { return this.leases.has(runId); }
  async request(room, action, data) {
    const config = this.config();
    if (!config?.token) throw new Error('请先配置协作服务和成员令牌');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(room)) throw new Error('房间编号格式不正确');
    const response = await fetch(config.url + '/rooms/' + room + '/' + action, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{ Authorization:'Bearer ' + config.token, 'Content-Type':'application/json' }, body:JSON.stringify(data ?? {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '协作服务返回 HTTP ' + response.status);
    return result;
  }
  connect(room) { return this.request(room,'connect'); }
  invite(room, role) { return this.request(room,'invite',{ role }); }
  revoke(room, inviteId) { return this.request(room,'revoke',{ inviteId }); }
  comment(room, text) { return this.request(room,'comment',{ text }); }
  poll(room, cursor) { return this.request(room,'poll',{ cursor }); }
  editDraft(room, draft) { return this.request(room,'draft',draft); }
  upload(room, data) { return this.request(room,'file.put',data); }
  download(room, hash) { return this.request(room,'file.get',{ hash }); }
  ballot(room, boxId, ballot) { return this.request(room,'ballot',{ boxId,ballot }); }
  received(room, runId) { return this.request(room,'ballots',{ runId }); }
  async claim(room, run) {
    const existing=this.leases.get(run.id);
    if(existing && existing.expires>Date.now())throw new Error('该会议已共享');
    if(existing){clearInterval(existing.timer);this.leases.delete(run.id);}
    const node = randomUUID();
    const answer = await this.request(room,'claim',{ runId:run.id,node });
    const lease = { room, node, term:answer.term, expires:answer.expires, queue:Promise.resolve(), pending:[] };
    lease.timer = setInterval(() => {
      lease.queue = lease.queue.catch(() => {}).then(async () => {
        const renewal = await this.request(room,'claim',{ runId:run.id,node });
        lease.term = renewal.term;
        lease.expires = renewal.expires;
        this.notify({ leaseExpires:lease.expires,runId:run.id });
        await this.flush(run.id,lease);
        const data = await this.received(room,run.id).catch(()=>null);
        if (data?.ballots?.length) this.notify({ remoteBallots:data.ballots, runId });
      }).catch(error => this.notify({ syncError:error.message }));
    },8000);
    lease.timer.unref();
    this.leases.set(run.id,lease);
    return answer;
  }
  async flush(runId, lease) {
    while (lease.pending.length) {
      await this.request(lease.room,'event',{ runId,node:lease.node,term:lease.term,event:lease.pending[0] });
      lease.pending.shift();
    }
  }
  async publish(runId, event) {
    const lease = this.leases.get(runId);
    if (!lease) return;
    if (lease.pending.length >= 1000) throw new Error('协作事件队列已满，请先恢复连接');
    lease.pending.push(event);
    lease.queue = lease.queue.catch(() => {}).then(() => this.flush(runId,lease));
    return lease.queue;
  }
  async stop(runId) {
    const lease = this.leases.get(runId);
    if (!lease) return false;
    await lease.queue.catch(() => {});
    await this.request(lease.room,'release',{ runId,node:lease.node,term:lease.term });
    clearInterval(lease.timer);
    this.leases.delete(runId);
    return true;
  }
}
