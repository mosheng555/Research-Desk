// 线索去重与相似度：首版只标「可能相似」保留两条供比较；
// 仅当待验证假设与实验（改变的变量、对照实验）完全一致时才合并为一条。
import { terms } from './research-knowledge.mjs';

const norm = value => String(value ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

export function compareClues(a, b) {
  if (!a || !b) return null;
  if (norm(a.bridge) === norm(b.bridge) && norm(a.experiment) === norm(b.experiment)) return 'same';
  const left = terms([a.bridge, a.firstStep, a.experiment].join(' '));
  const right = terms([b.bridge, b.firstStep, b.experiment].join(' '));
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const union = new Set([...left, ...right]).size;
  return union && shared / union >= 0.6 ? 'similar' : null;
}

// 返回与 ideas 对齐的标记数组：被合并者记 null，存活者记 {mergedFrom?, similar?}。
export function annotateClueMarks(ideas) {
  const rep = new Map();
  const mergedFrom = new Map();
  ideas.forEach((idea, index) => {
    for (const [root] of rep) {
      if (compareClues(ideas[root], idea) === 'same') {
        rep.set(index, root);
        mergedFrom.set(root, [...(mergedFrom.get(root) ?? []), idea.title]);
        return;
      }
    }
    rep.set(index, index);
  });
  const roots = [...new Set(rep.values())];
  const similar = new Set();
  for (let i = 0; i < roots.length; i += 1) {
    for (let j = i + 1; j < roots.length; j += 1) {
      if (compareClues(ideas[roots[i]], ideas[roots[j]]) === 'similar') {
        similar.add(roots[i]);
        similar.add(roots[j]);
      }
    }
  }
  return ideas.map((idea, index) => {
    if (rep.get(index) !== index) return null;
    return {
      ...(mergedFrom.get(index) ? { mergedFrom: mergedFrom.get(index) } : {}),
      ...(similar.has(index) ? { similar: true } : {}),
    };
  });
}

export function applyClueMarks(ideas) {
  const marks = annotateClueMarks(ideas);
  return ideas.flatMap((idea, index) => (marks[index] ? [{ ...idea, ...marks[index] }] : []));
}