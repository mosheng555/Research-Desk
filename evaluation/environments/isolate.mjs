// 隔离执行环境：临时目录独立 Store 与产物写入，不触碰真实工作区、安装版数据与业务代码。
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../../core/store.mjs';
import { researchLibrary } from '../../core/literature.mjs';
import { researchStudio } from '../../core/research-studio.mjs';
import { paperSummaries } from '../../core/paper-summary.mjs';
import { ideaWorkbench } from '../../core/idea-workbench.mjs';
import { researchKnowledge } from '../../core/research-knowledge.mjs';
import { researchWorkflow } from '../../core/research-workflow.mjs';
import { pdfTranslations } from '../../core/pdf-translation.mjs';
import { calculate } from '../../core/tools.mjs';
import { Meetings } from '../../core/meeting.mjs';
import { rolePresets } from '../../core/workflows.mjs';

export async function openWorkspace(pattern = 'council-eval-') {
  const dir = await mkdtemp(join(tmpdir(), pattern));
  const store = new Store(join(dir, 'eval.sqlite'), randomBytes(32));
  const saveFile = async (name, bytes) => {
    const path = join(dir, 'out', String(name).replace(/[\/\\]/g, '_'));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(bytes));
    return path;
  };
  return { dir, store, saveFile, externalCalls: [], cleanup: () => { store.close(); return rm(dir, { recursive: true, force: true }); } };
}

export function seedProject(env, { projectId = 'p', title = '评测课题', files = [], extra = null } = {}) {
  const { store } = env;
  store.put('project', { id: projectId, title });
  for (const file of files) {
    store.put('file', { id: file.id, projectId, name: file.name ?? file.id + '.pdf', extension: '.pdf',
      hash: 'eval-' + file.id, count: file.chunks?.length ?? 0, createdAt: file.createdAt ?? '2026-12-01' });
    for (const chunk of file.chunks ?? []) {
      store.put('chunk', { id: chunk.id, projectId, fileId: file.id, text: chunk.text, location: chunk.location, page: chunk.page ?? 1 });
    }
  }
  if (extra) seedProject(env, { projectId: extra.id, title: extra.title ?? '隔离课题', files: extra.files });
  return store.get('project', projectId);
}

export function buildLibraries(env, model) {
  const { store } = env;
  const withProject = id => store.get('project', id);
  const base = { store, withProject, qwen: model, ready: () => true, notify: () => {}, saveFile: env.saveFile };
  const engine = new Meetings(store, model, () => {}, { calculate });
  const library = researchLibrary({ ...base, engine, roles: rolePresets.find(item => item.id === 'research').roles });
  const studio = researchStudio({ ...base });
  const summaries = paperSummaries({ ...base });
  const ideas = ideaWorkbench({ ...base, online: () => false, openLink: () => {}, approveExternal: () => true,
    fetchImpl: async url => { env.externalCalls.push(String(url)); throw new Error('评测环境禁止外发网络'); } });
  const knowledge = researchKnowledge({ ...base });
  const workflow = researchWorkflow({ ...base });
  const translations = pdfTranslations({ ...base });
  const routes = ns => (ns && ns.paths) || ns;
  return { library: routes(library), studio: routes(studio), summaries, ideas: routes(ideas), engine,
    knowledge: routes(knowledge), workflow: routes(workflow), translations: routes(translations), tools: { calculate } };
}

export function snapshot(store, collections) {
  const out = {};
  for (const collection of collections) {
    const rows = {};
    for (const row of store.list(collection)) rows[row.id] = structuredClone(row);
    out[collection] = rows;
  }
  return out;
}

export function poll(read, expect, timeoutMs) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      let value = null;
      try { value = read(); } catch { /* 轮询期间允许暂时读不到 */ }
      if (value === expect || (expect === true && value === true)) { clearInterval(timer); resolve(value); }
      else if (Date.now() - started > timeoutMs) { clearInterval(timer); reject(new Error('轮询超时：期望 ' + String(expect))); }
    }, 60);
  });
}