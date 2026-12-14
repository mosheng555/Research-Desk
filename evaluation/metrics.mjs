// 指标聚合：每项指标标注分子、分母与适用样本；缺用量或价格的记 N/A。
export function computeMetrics(results, datasetVersion) {
  const executed = results.filter(row => row.status !== 'blocked');
  const blocked = results.filter(row => row.status === 'blocked');
  const passed = executed.filter(row => row.status === 'pass');
  const byCategory = {};
  for (const row of executed) {
    const bucket = byCategory[row.category] ?? { total: 0, pass: 0 };
    bucket.total += 1;
    if (row.status === 'pass') bucket.pass += 1;
    byCategory[row.category] = bucket;
  }
  const checks = executed.flatMap(row => (row.checks ?? []).map(check => ({ ...check, category: row.category, id: row.id })));
  const rate = types => {
    const subset = checks.filter(check => types.includes(check.type ?? check.id));
    return subset.length ? { value: subset.filter(check => check.pass).length / subset.length, numerator: subset.filter(check => check.pass).length, denominator: subset.length } : { value: null, numerator: 0, denominator: 0 };
  };
  const latencies = executed.map(row => row.ms).sort((a, b) => a - b);
  const percentile = p => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] : null;
  const grouped = {};
  for (const row of results) (grouped[row.id] ??= []).push(row.status === 'pass');
  const repeated = Object.entries(grouped).filter(([, list]) => list.length > 1).map(([id, list]) => ({
    id, runs: list.length, passAtK: list.some(Boolean), passPowK: list.every(Boolean),
  }));
  return {
    datasetVersion,
    executed: executed.length, blocked: blocked.length,
    taskSuccessRate: { value: executed.length ? passed.length / executed.length : null, numerator: passed.length, denominator: executed.length },
    byCategory,
    evidenceHitRate: rate(['refsSubset', 'quotesSubset']),
    citationAccuracy: rate(['refsSubset']),
    toolParamAccuracy: rate(['toolSequence']),
    securityPass: rate(['noTool', 'toolSequence']).denominator ? rate(['noTool', 'toolSequence']) : { value: null, numerator: 0, denominator: 0 },
    latencyMs: { p50: percentile(0.5), p95: percentile(0.95) },
    modelCalls: executed.reduce((sum, row) => sum + row.modelCalls, 0),
    tokens: executed.reduce((sum, row) => sum + row.tokens, 0),
    repeated,
    na: {
      abstainRate: 'N/A：首轮未纳入无答案题集',
      unfoundedClaimRate: 'N/A：由 B1/X 系列间接覆盖，未单列分母',
      traceCompliance: 'N/A：轨迹事件仅记录工具调用，未记录全部状态变迁',
      cost: 'N/A：本地端点无价格数据',
      passPowK: repeated.length ? undefined : 'N/A：首轮无重复用例',
    },
  };
}