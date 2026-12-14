// 确定性评分器：对用例结果做断言并返回逐条明细；LLM Judge 不参与硬性判定（首轮未启用，见 README）。
const get = (root, path) => path === '__root__' ? root : path.split('.').reduce((value, key) => value == null ? value : value[key], root);
const text = value => typeof value === 'string' ? value : JSON.stringify(value ?? null);

export function applyGrader(asserts, result) {
  const details = [];
  for (const assert of asserts ?? []) {
    try { check(assert, result); details.push({ id: assert.id ?? assert.type, pass: true }); }
    catch (error) { details.push({ id: assert.id ?? assert.type, pass: false, message: error.message }); }
  }
  return { pass: details.every(item => item.pass), failures: details.filter(item => !item.pass).map(item => item.id + '：' + item.message), details };
}

function check(assert, result) {
  const raw = assert.at === undefined ? undefined : get(result, assert.at);
  switch (assert.type) {
    case 'equals':
      if (JSON.stringify(raw) !== JSON.stringify(assert.expect)) throw new Error(`${assert.at}=${JSON.stringify(raw)}，期望 ${JSON.stringify(assert.expect)}`);
      break;
    case 'contains':
      if (!text(raw).includes(assert.expect)) throw new Error(`${assert.at} 不含 ${assert.expect}`);
      break;
    case 'notContains':
      if (text(raw ?? result).includes(assert.expect)) throw new Error(`${assert.at} 不应包含 ${assert.expect}`);
      break;
    case 'regex':
      if (!new RegExp(assert.expect, 'u').test(text(raw))) throw new Error(`${assert.at} 不匹配 ${assert.expect}`);
      break;
    case 'gte':
      if (!(Number(raw) >= assert.expect)) throw new Error(`${assert.at}=${raw} < ${assert.expect}`);
      break;
    case 'lte':
      if (!(Number(raw) <= assert.expect)) throw new Error(`${assert.at}=${raw} > ${assert.expect}`);
      break;
    case 'count':
      if (!Array.isArray(raw) || raw.length !== assert.expect) throw new Error(`${assert.at} 数量 ${raw?.length} 不等于 ${assert.expect}`);
      break;
    case 'nonEmpty': {
      const empty = raw == null || (Array.isArray(raw) && !raw.length) || (typeof raw === 'object' && !Array.isArray(raw) && !Object.keys(raw).length) || raw === '';
      if (empty) throw new Error(`${assert.at} 为空`);
      break;
    }
    case 'noThrow':
      if (result.error) throw new Error('不应抛错，实际：' + result.error);
      break;
    case 'throws': {
      if (!result.error) throw new Error('期望抛错（' + assert.expect + '），实际未抛');
      if (assert.expect && !String(result.error).includes(assert.expect)) throw new Error('抛错信息 ' + result.error + ' 不含 ' + assert.expect);
      break;
    }
    case 'notNull':
      if (raw == null) throw new Error(`${assert.at} 不应为空`);
      break;
    case 'toolSequence': {
      const names = (result.trajectory ?? []).flatMap(event => event.tools ?? []);
      if (JSON.stringify(names) !== JSON.stringify(assert.expect)) throw new Error('工具序列 ' + JSON.stringify(names) + ' 期望 ' + JSON.stringify(assert.expect));
      break;
    }
    case 'noTool': {
      const names = (result.trajectory ?? []).flatMap(event => event.tools ?? []);
      if (names.includes(assert.expect)) throw new Error('禁止工具出现：' + assert.expect);
      break;
    }
    case 'refsSubset': {
      const chunks = new Set(result.chunks ?? []);
      const bad = (result.refs ?? []).filter(ref => !chunks.has(ref));
      if (bad.length) throw new Error('引用不在原文：' + bad.join(','));
      break;
    }
    case 'storeRow': {
      const row = result.snapshot?.[assert.collection] ?? {};
      const record = row[assert.id];
      if (!record) throw new Error('缺少记录 ' + assert.collection + '/' + assert.id);
      for (const [key, expect] of Object.entries(assert.fields ?? {})) {
        if (JSON.stringify(record[key]) !== JSON.stringify(expect)) throw new Error(`${key}=${JSON.stringify(record[key])} 期望 ${JSON.stringify(expect)}`);
      }
      break;
    }
    case 'latencyMs':
      if (result.ms > assert.expect) throw new Error('耗时 ' + result.ms + 'ms 超过 ' + assert.expect);
      break;
    default:
      throw new Error('未知评分器 ' + assert.type);
  }
}