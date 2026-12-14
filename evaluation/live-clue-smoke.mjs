// 真实模型线索生成冒烟：evaluation/live-clue-smoke.mjs
// 用隔离临时数据跑一次「发现创新线索」生成，验证提示词→schema→校验→补救链路对真实模型可用。
// 冒烟不作验收；验收以开发预览中真实论文为准。密钥只从环境变量读取，不输出。
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store } from '../core/store.mjs';
import { graphExploration, validateGraphExploration } from '../core/graph-exploration.mjs';
import { liveModel } from './adapters/model.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'));
const key = process.env[config.live.apiKeyEnv] ?? '';
if (!key) { console.log('阻塞：缺少环境变量 ' + config.live.apiKeyEnv); process.exit(2); }
const model = liveModel({ ...config.live, apiKey: key }, []);
const dir = await mkdtemp(join(tmpdir(), 'council-smoke-'));
const store = new Store(join(dir, 'smoke.sqlite'), randomBytes(32));
store.put('project', { id: 'smoke' });
const docs = [
  'We introduce KnowLP, which combines concept graphs with reinforcement learning for link prediction. Our ablation study removes the concept graph component to measure its contribution.',
  'Knowledge graphs can act as implicit reward models for reasoning paths. We evaluate on two datasets and report AUROC against several baselines.',
];
docs.forEach((text, index) => {
  const fileId = 'smoke-' + index;
  store.put('file', { id: fileId, projectId: 'smoke', name: fileId, count: 1 });
  store.put('chunk', { id: fileId + ':1', fileId, projectId: 'smoke', text, location: '第 1 页', page: 1 });
});
const runtime = graphExploration({ store, withProject: id => store.get('project', id), qwen: model });
try {
  const record = await runtime.paths['research.graph.explore']({ projectId: 'smoke', topicIds: [], fileIds: ['smoke-0', 'smoke-1'], mode: 'gap', focus: '', home: true });
  const lookup = type => ({ get: key => store.get(type, key) });
  validateGraphExploration(record, lookup('file'), lookup('chunk'));
  console.log(JSON.stringify({
    mode: record.mode, schema: record.schema, repaired: record.repaired,
    coverage: record.coverage,
    ideas: record.ideas.map(idea => ({
      title: idea.title, factA: idea.factA, factB: idea.factB, bridge: idea.bridge,
      firstStep: idea.firstStep, criterion: idea.criterion,
      evidence: idea.evidence.map(entry => ({ fileId: entry.fileId, location: entry.location, background: entry.background, quote: entry.quote.slice(0, 48) })),
    })),
    reason: record.reason, dropped: record.dropped,
  }, null, 2));
} catch (error) {
  console.log('执行失败：' + error.message);
  console.log(String(error.stack ?? '').split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
} finally {
  runtime.stop();
  store.close();
  await rm(dir, { recursive: true, force: true });
}