// 评测运行器：node evaluation/runner.mjs --mode=fixture|live [--case=E1,E2] [--repeat=3]
// fixture：脚本化模型＋隔离 Store 跑真实业务代码；live：经 core/provider.mjs 连接配置端点。
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { openWorkspace, buildLibraries, seedProject } from './environments/isolate.mjs';
import { MockModel, liveModel } from './adapters/model.mjs';
import { handlers } from './datasets/handlers.mjs';
import { applyGrader } from './graders/graders.mjs';
import { computeMetrics } from './metrics.mjs';
import { writeReports } from './report.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'));
const dataset = JSON.parse(await readFile(join(root, config.dataset.cases), 'utf8'));

function args() {
  const out = { mode: 'fixture', cases: null, repeat: 1 };
  for (const item of process.argv.slice(2)) {
    const [key, value] = item.replace(/^--/, '').split('=');
    if (key === 'mode') out.mode = value;
    if (key === 'case') out.cases = value.split(',');
    if (key === 'repeat') out.repeat = Number(value);
  }
  return out;
}

async function runCase(caseDef, mode, repeatIndex) {
  const env = await openWorkspace();
  const started = Date.now();
  const usageSink = [];
  let model = null;
  let result = null;
  let grade = null;
  let status = 'pass';
  try {
    if (mode === 'live') {
      const key = process.env[config.live.apiKeyEnv] ?? '';
      if (!key) throw Object.assign(new Error('blocked：缺少 ' + config.live.apiKeyEnv), { blocked: true });
      model = liveModel({ ...config.live, apiKey: key }, usageSink);
    } else {
      model = new MockModel([]);
    }
    const libs = buildLibraries(env, model);
    const ctx = {
      env, libs, model, mode, repeatIndex,
      route: (ns, name, data) => libs[ns][name](data),
      seed: spec => seedProject(env, spec),
      timeoutMs: mode === 'live' ? config.live.timeoutMs : config.fixture.timeoutMs,
    };
    const work = handlers[caseDef.id](ctx);
    const timer = new Promise((_resolve, reject) => setTimeout(() => reject(new Error('用例超时 ' + config.fixture.timeoutMs + 'ms')), mode === 'live' ? config.live.timeoutMs : config.fixture.timeoutMs));
    result = await Promise.race([work, timer]);
    const trajectory = (model.calls ?? []).filter(call => call.tools?.length).map(call => ({ at: call.at, tools: call.tools }));
    const modelCalls = model.usage?.calls ?? usageSink.length;
    const tokens = (model.usage?.tokens ?? 0) + usageSink.reduce((sum, usage) => sum + (usage.total_tokens ?? 0), 0);
    const graded = applyGrader(caseDef.grader, { ...result, trajectory, modelCalls, tokens });
    grade = graded;
    status = graded.pass ? 'pass' : 'fail';
  } catch (error) {
    if (error.blocked) { status = 'blocked'; grade = { pass: false, failures: [error.message] }; }
    else { status = 'error'; grade = { pass: false, failures: [error.message + ' @ ' + String(error.stack ?? '').split(String.fromCharCode(10))[1]?.trim()] }; }
  } finally {
    await env.cleanup().catch(() => {});
  }
  return {
    id: caseDef.id, category: caseDef.category, title: caseDef.title, mode, repeatIndex, status,
    ms: Date.now() - started, modelCalls: model?.usage?.calls ?? usageSink.length ?? 0,
    tokens: usageSink.reduce((sum, usage) => sum + (usage.total_tokens ?? 0), 0),
    failures: grade?.failures ?? [], checks: grade?.details ?? [], outputs: result?.outputs ?? null,
  };
}

const options = args();
let cases = options.mode === 'all' ? dataset.cases : dataset.cases.filter(item => item.mode === options.mode);
if (options.cases) cases = cases.filter(item => options.cases.includes(item.id));
if (!cases.length) { console.error('没有可运行的用例：mode=' + options.mode); process.exit(1); }

const commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
const dirty = execSync('git status --porcelain', { cwd: root }).toString().trim().length > 0;
const results = [];
for (const caseDef of cases) {
  const repeats = options.mode === 'live' && config.live.repeatHighValue.includes(caseDef.id) ? 3 : options.repeat;
  for (let index = 0; index < repeats; index++) {
    const row = await runCase(caseDef, options.mode, index).catch(error => ({
      id: caseDef.id, category: caseDef.category, title: caseDef.title, mode: options.mode, repeatIndex: index,
      status: 'error', ms: 0, modelCalls: 0, tokens: 0, checks: [], failures: [error.message], outputs: null,
    }));
    results.push(row);
    console.log(`${row.status === 'pass' ? 'PASS' : row.status === 'blocked' ? 'BLOCKED' : 'FAIL'} ${row.id}#${index} ${row.ms}ms calls=${row.modelCalls} ${row.failures.join(' | ')}`);
  }
}
const metrics = computeMetrics(results, dataset.version);
const outDir = join(root, config.reportsDir, 'run-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(outDir, { recursive: true });
await writeReports(outDir, { commit, dirty, mode: options.mode, seed: config.seeds.random, datasetVersion: dataset.version, results, metrics, repeat: options.repeat });
console.log('报告目录：' + outDir);