// 报告输出：JSON（全量单次记录）、CSV（单行摘要）、Markdown（人读汇总）。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeReports(outDir, meta) {
  await writeFile(join(outDir, 'results.json'), JSON.stringify(meta, null, 2), 'utf8');
  const header = ['id', 'category', 'mode', 'repeatIndex', 'status', 'ms', 'modelCalls', 'tokens', 'failures'];
  const csv = [header.join(',')].concat(meta.results.map(row =>
    [row.id, row.category, row.mode, row.repeatIndex, row.status, row.ms, row.modelCalls, row.tokens,
      JSON.stringify(row.failures).replace(/,/g, ';')].join(','))).join('\n');
  await writeFile(join(outDir, 'results.csv'), csv, 'utf8');

  const lines = ['# 研读台评测报告', '',
    `- Git Commit：${meta.commit}${meta.dirty ? '（工作区有未提交改动）' : ''}`,
    `- 模式：${meta.mode}　数据集版本：${meta.datasetVersion}　随机种子：${meta.seed}`,
    `- 执行 ${meta.metrics.executed} 条，阻塞 ${meta.metrics.blocked} 条`,
    '', '## 任务成功率', '',
    `- 总体：${pct(meta.metrics.taskSuccessRate)}（${meta.metrics.taskSuccessRate.numerator}/${meta.metrics.taskSuccessRate.denominator}）`,
    ...Object.entries(meta.metrics.byCategory).map(([name, bucket]) => `- ${name}：${bucket.pass}/${bucket.total}`),
    '', '## 专项指标', '',
    `- 证据命中率：${pct(meta.metrics.evidenceHitRate)}`,
    `- 引用正确率：${pct(meta.metrics.citationAccuracy)}`,
    `- 工具参数正确率：${pct(meta.metrics.toolParamAccuracy)}`,
    `- 耗时 P50/P95：${meta.metrics.latencyMs.p50 ?? 'N/A'} / ${meta.metrics.latencyMs.p95 ?? 'N/A'} ms`,
    `- 模型调用次数：${meta.metrics.modelCalls}　Token：${meta.metrics.tokens}`,
    ...meta.metrics.repeated.map(item => `- 重复用例 ${item.id}：pass@k=${item.passAtK ? 1 : 0}，pass^k=${item.passPowK ? 1 : 0}（${item.runs} 次）`),
    '', '## 未执行 / 阻塞', '',
    ...(meta.results.filter(row => row.status === 'blocked').map(row => `- ${row.id}：${row.failures.join(' ')}`)),
    ...(meta.results.filter(row => row.status === 'blocked').length ? [] : ['- 无']),
    '', '## 失败明细', '',
    ...(meta.results.filter(row => row.status !== 'pass').map(row => `- **${row.id}**（${row.status}）：${row.failures.join(' | ') || '无断言明细'}`)),
    ...(meta.results.filter(row => row.status !== 'pass').length ? [] : ['- 无']),
    '', '## 复现命令', '',
    '```powershell',
    'conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=fixture',
    'conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=live   # 需先设置 $env:COUNCIL_EVAL_API_KEY',
    '```',
  ];
  await writeFile(join(outDir, 'report.md'), lines.join('\n'), 'utf8');
}

const pct = value => value.value == null ? 'N/A' : (value.value * 100).toFixed(1) + '%（' + value.numerator + '/' + value.denominator + '）';