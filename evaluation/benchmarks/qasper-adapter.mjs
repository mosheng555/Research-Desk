// QASPER 适配骨架：把官方段落映射为课题 chunk 种子，把模型答案证据映射回官方 paragraph id。
// 首轮未运行：官方数据（qasper json + s2orci）需自行下载；下载后校验 SHA-256 再启用。
import { readFile } from 'node:fs/promises';

export const expected = {
  'qasper-v2': { file: 'qasper_data/v2.0/qasper-data-v2.0.json', sha256: 'REPLACE_AFTER_DOWNLOAD' },
};

export async function loadQasper(path) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  const papers = [];
  for (const [qasperId, entry] of Object.entries(raw)) {
    const paragraphs = (entry.paragraphs ?? []).map((text, index) => ({ id: `${qasperId}:${index}`, text, page: index + 1 }));
    papers.push({ id: qasperId, paragraphs });
  }
  return papers;
}

export function evidenceRefToParagraph(ref) {
  const [qasperId, index] = String(ref).split(':');
  return { qasperId, paragraph: Number(index) };
}

export function answerF1(prediction, reference) {
  const tokenize = text => String(text).toLowerCase().match(/[a-z0-9]+/gu) ?? [];
  const pred = tokenize(prediction);
  const ref = tokenize(reference);
  if (!pred.length || !ref.length) return 0;
  const bag = new Map();
  for (const token of ref) bag.set(token, (bag.get(token) ?? 0) + 1);
  let overlap = 0;
  for (const token of pred) {
    const left = bag.get(token) ?? 0;
    if (left > 0) { overlap += 1; bag.set(token, left - 1); }
  }
  const precision = overlap / pred.length;
  const recall = overlap / ref.length;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}