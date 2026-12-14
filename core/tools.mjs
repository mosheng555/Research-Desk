import { spawn } from 'node:child_process';

export function calculate({ operation, values }) {
  if (!Array.isArray(values) || !values.length || values.length > 10000 || values.some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e100)) throw new Error('请输入有效数字，最多 10,000 个');
  const total = values.reduce((sum, number) => sum + number, 0);
  const sorted = [...values].sort((a,b) => a-b);
  const mid = Math.floor(sorted.length / 2);
  const stats = { count:values.length, sum:total, average:total / values.length, min:sorted[0], max:sorted.at(-1), median:sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid])/2 };
  if (operation === 'stats') return stats;
  if (!Object.hasOwn(stats,operation)) throw new Error('未知计算方式');
  return { operation, result:stats[operation] };
}

export async function lookup(location, query, allowedHost = null) {
  const url = new URL(location);
  if (url.protocol !== 'https:' || url.username || url.password || (allowedHost && url.host !== allowedHost)) throw new Error('联网工具仅支持配置的 HTTPS 来源');
  if (query) url.searchParams.set('q',String(query).slice(0,500));
  const response = await fetch(url, { redirect:'error', signal:AbortSignal.timeout(20000), headers:{ Accept:'application/json, text/plain, text/html' } });
  if (!response.ok) throw new Error('联网来源返回 HTTP ' + response.status);
  const media = response.headers.get('content-type') ?? '';
  if (!/text\/|application\/(?:json|xhtml\+xml)/i.test(media)) throw new Error('联网内容不是可读取的文本');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let value = '';
  try {
    while (value.length < 100000) {
      const { done, value:bytes } = await reader.read();
      value += decoder.decode(bytes, { stream:!done });
      if (done) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (media.includes('html')) value = value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
  return { url:url.href, summary:value.trim().slice(0,14000), format:media };
}

export function executePython(code) {
  if (typeof code !== 'string' || !code.trim() || code.length > 24000) throw new Error('代码需为 1–24,000 字符');
  return new Promise((resolve,reject) => {
    const name = 'council-run-' + crypto.randomUUID();
    const args = ['run','--pull=never','--rm','--name',name,'--network','none','--read-only','--memory','192m','--cpus','0.5','--pids-limit','32','--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534','--log-driver','none','-i','python:3.12-slim','python','-I','-B','-'];
    const child = spawn('docker', args, { windowsHide:true, stdio:['pipe','pipe','pipe'] });
    let output = '';
    let expired = false;
    const stop = () => {
      if (expired) return;
      expired = true;
      spawn('docker',['rm','-f',name],{ windowsHide:true, stdio:'ignore' }).on('error',() => {});
      child.kill();
    };
    const timer = setTimeout(stop,15000);
    const read = bytes => { output += bytes.toString('utf8'); if (output.length > 65000) stop(); };
    child.stdout.on('data',read);
    child.stderr.on('data',read);
    child.stdin.on('error',() => {});
    child.on('error',() => { clearTimeout(timer); reject(new Error('Docker 隔离运行环境不可用')); });
    child.on('close',exitCode => { clearTimeout(timer); resolve({ exitCode, output:output.slice(0,65000), expired }); });
    child.stdin.end(code);
  });
}

export function validatePlugin(value) {
  if (!value || typeof value !== 'object' || !/^[a-z][a-z0-9.-]{1,60}$/.test(value.id ?? '') || !/^\d+\.\d+\.\d+$/.test(value.version ?? '') || typeof value.name !== 'string') throw new Error('插件清单缺少合法 ID、名称或版本');
  if (!['statistics','search'].includes(value.kind)) throw new Error('仅支持声明式统计和 HTTPS 搜索连接器');
  const output = { id:value.id, version:value.version, name:value.name.slice(0,100), kind:value.kind, enabled:false };
  if (value.kind === 'search') {
    const url = new URL(value.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('搜索插件需要 HTTPS 端点');
    output.endpoint = url.href;
  }
  return output;
}
