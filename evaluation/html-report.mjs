// 评测报告 HTML 看板生成器：node evaluation/html-report.mjs [--run=run-目录] [--out=文件]
// 默认取 reports/ 下最新的 run- 目录，把 results.json 内联渲染为自包含单文件 report.html，双击即可离线查看。
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, isAbsolute, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'));
const reportsRoot = join(root, config.reportsDir);

function parseArgs() {
  const out = { run: null, out: null };
  for (const item of process.argv.slice(2)) {
    const [key, value] = item.replace(/^--/, '').split('=');
    if (key === 'run') out.run = value;
    if (key === 'out') out.out = value;
  }
  return out;
}

async function latestRunDir() {
  const entries = await readdir(reportsRoot, { withFileTypes: true });
  const names = entries.filter(item => item.isDirectory() && item.name.startsWith('run-')).map(item => item.name).sort();
  if (!names.length) throw new Error('reports 目录下没有 run-* 报告目录：' + reportsRoot);
  return names[names.length - 1];
}

const TEMPLATE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>研读台 · 评测报告</title>
<style>
:root {
  --bg: #f6f5f3; --surface: #ffffff; --surface-2: #fbfaf8; --ink: #1c1917; --muted: #78716c;
  --line: #e7e5e4; --line-soft: #efece9;
  --accent: #0f766e; --accent-soft: #e4f2ef;
  --good: #15803d; --good-soft: #e9f7ec; --warn: #b45309; --warn-soft: #fdf3e3;
  --bad: #b91c1c; --bad-soft: #fdecec;
  --mono: ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace;
}
[data-theme="dark"] {
  --bg: #16181b; --surface: #1e2124; --surface-2: #23272b; --ink: #e8e6e3; --muted: #9c968f;
  --line: #2e3236; --line-soft: #272b2f;
  --accent: #3fc0ae; --accent-soft: #16332e;
  --good: #57c477; --good-soft: #172b1e; --warn: #d9962e; --warn-soft: #32270f;
  --bad: #e0655f; --bad-soft: #3a1d1c;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 14px/1.65 "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif; text-wrap: pretty; }
.wrap { max-width: 1080px; margin: 0 auto; padding: 36px 24px 72px; }
header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
h1 { margin: 0; font-size: clamp(24px, 3.2vw, 32px); font-weight: 700; letter-spacing: -0.01em; }
.sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
.icon-btn { border: 1px solid var(--line); background: var(--surface); color: var(--muted);
  border-radius: 999px; padding: 5px 14px; font-size: 12px; cursor: pointer; flex: none; }
.icon-btn:hover { border-color: var(--accent); color: var(--accent); }
.meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
.meta-chip { border: 1px solid var(--line); background: var(--surface); border-radius: 999px;
  padding: 3px 11px; font: 12px var(--mono); color: var(--ink); }
.meta-chip b { color: var(--muted); font-weight: 500; margin-right: 7px; }
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
  padding: 18px 20px; margin-top: 16px; }
h2 { margin: 0 0 14px; font-size: 12px; font-weight: 600; color: var(--muted); letter-spacing: 0.08em; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(148px, 1fr)); gap: 12px; }
.tile { border: 1px solid var(--line); background: var(--surface-2); border-radius: 10px; padding: 12px 14px; }
.tile-label { font-size: 12px; color: var(--muted); }
.tile-value { font: 600 24px/1.25 var(--mono); margin-top: 2px; }
.tile-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
.split { display: grid; grid-template-columns: 1.25fr 1fr; gap: 24px; }
@media (max-width: 820px) { .split { grid-template-columns: 1fr; } }
.bar-row { display: grid; grid-template-columns: 96px 1fr 52px; gap: 12px; align-items: center; padding: 5px 0; }
.bar-name { font-size: 13px; }
.bar-track { height: 10px; background: var(--line-soft); border-radius: 4px; overflow: hidden; }
.bar-fill { display: block; height: 100%; background: var(--accent); border-radius: 0 4px 4px 0; }
.bar-value { font: 12px var(--mono); color: var(--muted); text-align: right; }
.ded-row { display: grid; grid-template-columns: 1fr auto auto; gap: 12px; align-items: baseline;
  padding: 6px 0; border-bottom: 1px solid var(--line-soft); font-size: 13px; }
.ded-row:last-child { border-bottom: none; }
.ded-value { font: 600 14px var(--mono); }
.ded-sub { font: 12px var(--mono); color: var(--muted); }
.table { width: 100%; border-collapse: collapse; font-size: 13px; }
.table th { text-align: left; font-weight: 500; font-size: 12px; color: var(--muted);
  padding: 6px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.table td { padding: 8px; border-bottom: 1px solid var(--line-soft); vertical-align: top; }
.table tbody tr:last-child td { border-bottom: none; }
.case-row { cursor: pointer; }
.case-row:hover td { background: var(--surface-2); }
.case-title { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-row td { background: var(--surface-2); padding: 12px 16px; }
.detail-head { font-size: 12px; color: var(--muted); margin: 6px 0 4px; }
ul { margin: 0; padding: 0; }
li { list-style: none; }
.checks li { display: flex; gap: 8px; align-items: baseline; padding: 2px 0; }
.checks li i { width: 8px; height: 8px; border-radius: 50%; flex: none; transform: translateY(-1px); }
.checks li.ok i { background: var(--good); }
.checks li.bad i { background: var(--bad); }
.msg { color: var(--muted); }
.failures li { color: var(--bad); font-size: 13px; padding: 1px 0; }
details summary { cursor: pointer; color: var(--muted); font-size: 12px; margin-top: 8px; }
details pre { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 10px;
  font: 12px/1.55 var(--mono); overflow: auto; max-height: 340px; margin: 8px 0 0; }
.chip { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px;
  padding: 2px 10px; font-size: 12px; white-space: nowrap; }
.chip i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.st-pass { background: var(--good-soft); color: var(--good); }
.st-fail, .st-error { background: var(--bad-soft); color: var(--bad); }
.st-blocked { background: var(--warn-soft); color: var(--warn); }
.filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 14px; }
.fchip { border: 1px solid var(--line); background: var(--surface); color: var(--muted);
  border-radius: 999px; padding: 4px 12px; font-size: 12px; cursor: pointer; }
.fchip:hover { border-color: var(--accent); color: var(--accent); }
.fchip.on { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
.fchip b { font-family: var(--mono); font-weight: 600; margin-left: 4px; }
select, input[type="search"] { border: 1px solid var(--line); background: var(--surface); color: var(--ink);
  border-radius: 8px; padding: 5px 10px; font-size: 12px; }
select:focus, input[type="search"]:focus { outline: 2px solid var(--accent-soft); border-color: var(--accent); }
.count { margin-left: auto; font: 12px var(--mono); color: var(--muted); }
.fail-card { border: 1px solid var(--line); background: var(--surface-2); border-radius: 10px;
  padding: 12px 14px; margin-top: 10px; }
.fail-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 6px; font-size: 13px; }
.na-list li { display: flex; gap: 10px; padding: 3px 0; font-size: 13px; color: var(--muted); }
.na-list b { color: var(--ink); font-weight: 500; flex: none; }
pre.cmd { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px;
  font: 12px/1.7 var(--mono); overflow: auto; }
.links { display: flex; gap: 14px; margin-top: 12px; font-size: 12px; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.dim { color: var(--muted); }
.mono { font-family: var(--mono); }
.caret { color: var(--muted); width: 16px; }
#tip { position: fixed; display: none; z-index: 10; background: var(--ink); color: var(--bg);
  font: 12px var(--mono); padding: 4px 9px; border-radius: 6px; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>研读台 · 评测报告</h1>
      <div class="sub">CLI 评测体系输出 · 数据内联于本页，离线可看</div>
    </div>
    <button class="icon-btn" id="themeBtn" type="button">深色</button>
  </header>
  <div class="meta" id="meta"></div>

  <div class="tiles" id="tiles"></div>

  <div class="panel">
    <div class="split">
      <div>
        <h2>分类通过率</h2>
        <div id="bars"></div>
      </div>
      <div>
        <h2>专项指标</h2>
        <div id="dedicated"></div>
      </div>
    </div>
  </div>

  <div class="panel">
    <h2>重复用例稳定性（pass@k / pass^k）</h2>
    <div id="repeated"></div>
  </div>

  <div class="panel">
    <h2>用例明细</h2>
    <div class="filters">
      <span id="statusChips"></span>
      <select id="catSelect"></select>
      <input type="search" id="q" placeholder="筛选 id / 标题">
      <span class="count" id="caseCount"></span>
    </div>
    <div style="overflow-x:auto">
      <table class="table"><thead><tr>
        <th>用例</th><th>分类</th><th>标题</th><th>状态</th><th>耗时</th><th>调用</th><th></th>
      </tr></thead><tbody id="caseTable"></tbody></table>
    </div>
  </div>

  <div class="panel">
    <h2>失败明细</h2>
    <div id="failures"></div>
  </div>

  <div class="panel">
    <h2>口径说明与复现</h2>
    <ul class="na-list" id="naNotes"></ul>
    <pre class="cmd">conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=fixture
conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=live   # 需先设置 COUNCIL_EVAL_API_KEY
node evaluation/html-report.mjs --run=run-目录名   # 重新生成本页</pre>
    <div class="links">
      <a href="results.json">results.json</a>
      <a href="results.csv">results.csv</a>
      <a href="report.md">report.md</a>
    </div>
  </div>
</div>
<div id="tip"></div>
<script>
'use strict';
var DATA = __DATA__;
var ROWS = DATA.results || [];
var M = DATA.metrics || {};
var byId = function (id) { return document.getElementById(id); };
var esc = function (value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
};
var pct = function (value) { return value == null ? 'N/A' : (value * 100).toFixed(1) + '%'; };
var frac = function (metric) { return metric == null ? 'N/A' : metric.numerator + '/' + metric.denominator; };
var STATUS_LABEL = { pass: '通过', fail: '失败', blocked: '阻塞', error: '错误' };
var chip = function (status) {
  return '<span class="chip st-' + esc(status) + '"><i></i>' + esc(STATUS_LABEL[status] || status) + '</span>';
};
var boolChip = function (value) {
  return '<span class="chip ' + (value ? 'st-pass' : 'st-fail') + '"><i></i>' + (value ? '是' : '否') + '</span>';
};

/* 主题 */
var rootEl = document.documentElement;
function applyTheme(theme) {
  rootEl.setAttribute('data-theme', theme);
  byId('themeBtn').textContent = theme === 'dark' ? '浅色' : '深色';
}
applyTheme(localStorage.getItem('council-eval-theme') ||
  (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
byId('themeBtn').addEventListener('click', function () {
  var next = rootEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  localStorage.setItem('council-eval-theme', next);
  applyTheme(next);
});

/* 元信息 */
byId('meta').innerHTML = [
  ['模式', DATA.mode], ['commit', DATA.commit + (DATA.dirty ? ' ＋未提交改动' : '')],
  ['数据集', DATA.datasetVersion], ['种子', String(DATA.seed)],
  ['报告目录', DATA.runName], ['生成于', DATA.generated],
].map(function (pair) {
  return '<span class="meta-chip"><b>' + esc(pair[0]) + '</b>' + esc(pair[1]) + '</span>';
}).join('');

/* 指标块 */
var latency = M.latencyMs || {};
byId('tiles').innerHTML = [
  ['任务成功率', pct(M.taskSuccessRate && M.taskSuccessRate.value), frac(M.taskSuccessRate)],
  ['执行 / 阻塞', (M.executed || 0) + ' / ' + (M.blocked || 0), '阻塞不计入成功率'],
  ['耗时 P50', latency.p50 != null ? latency.p50 + ' ms' : 'N/A', '单用例墙钟'],
  ['耗时 P95', latency.p95 != null ? latency.p95 + ' ms' : 'N/A', '单用例墙钟'],
  ['模型调用', String(M.modelCalls || 0), '含工具轮'],
  ['Token', String(M.tokens || 0), '本地端点未回传用量'],
].map(function (tile) {
  return '<div class="tile"><div class="tile-label">' + esc(tile[0]) + '</div>' +
    '<div class="tile-value">' + esc(tile[1]) + '</div>' +
    '<div class="tile-sub">' + esc(tile[2]) + '</div></div>';
}).join('');

/* 分类通过条形＋专项指标 */
var cats = Object.keys(M.byCategory || {}).map(function (name) { return [name, M.byCategory[name]]; });
byId('bars').innerHTML = cats.length ? cats.map(function (pair) {
  var bucket = pair[1];
  var rate = bucket.total ? bucket.pass / bucket.total : null;
  var width = bucket.total ? (bucket.pass / bucket.total * 100).toFixed(1) : 0;
  return '<div class="bar-row" data-tip="' + esc(pair[0] + '　' + bucket.pass + '/' + bucket.total + '　' + pct(rate)) + '">' +
    '<span class="bar-name">' + esc(pair[0]) + '</span>' +
    '<span class="bar-track"><span class="bar-fill" style="width:' + width + '%"></span></span>' +
    '<span class="bar-value">' + bucket.pass + '/' + bucket.total + '</span></div>';
}).join('') : '<p class="dim">无可统计分类</p>';

byId('dedicated').innerHTML = [
  ['证据命中率', M.evidenceHitRate], ['引用正确率', M.citationAccuracy],
  ['工具参数正确率', M.toolParamAccuracy], ['安全通过率', M.securityPass],
].map(function (pair) {
  return '<div class="ded-row"><span>' + esc(pair[0]) + '</span>' +
    '<span class="ded-value">' + esc(pct(pair[1] && pair[1].value)) + '</span>' +
    '<span class="ded-sub">' + esc(frac(pair[1])) + '</span></div>';
}).join('');

/* 重复用例 */
var repeated = M.repeated || [];
byId('repeated').innerHTML = repeated.length ? '<table class="table"><thead><tr>' +
  '<th>用例</th><th>次数</th><th>pass@k</th><th>pass^k</th><th>含义</th></tr></thead><tbody>' +
  repeated.map(function (item) {
    return '<tr><td class="mono">' + esc(item.id) + '</td><td class="mono">' + item.runs + '</td>' +
      '<td>' + boolChip(item.passAtK) + '</td><td>' + boolChip(item.passPowK) + '</td>' +
      '<td class="dim">' + esc(item.passAtK ? '至少一次通过' : '全部未通过') + ' · ' +
      esc(item.passPowK ? '连续全部通过' : '存在失败轮次') + '</td></tr>';
  }).join('') + '</tbody></table>' : '<p class="dim">本轮无重复用例。</p>';

/* 用例明细＋筛选 */
var state = { status: 'all', category: 'all', q: '' };
var expanded = {};
var catNames = [];
ROWS.forEach(function (row) { if (catNames.indexOf(row.category) < 0) catNames.push(row.category); });
var counts = { all: ROWS.length };
ROWS.forEach(function (row) { counts[row.status] = (counts[row.status] || 0) + 1; });

function renderStatusChips() {
  var order = ['all', 'pass', 'fail', 'blocked', 'error'].filter(function (key) {
    return key === 'all' || counts[key];
  });
  byId('statusChips').innerHTML = order.map(function (key) {
    return '<button type="button" class="fchip' + (state.status === key ? ' on' : '') + '" data-status="' + key + '">' +
      esc(key === 'all' ? '全部' : STATUS_LABEL[key]) + '<b>' + (counts[key] || 0) + '</b></button>';
  }).join(' ');
}
byId('catSelect').innerHTML = '<option value="all">全部分类</option>' + catNames.map(function (name) {
  return '<option value="' + esc(name) + '">' + esc(name) + '</option>';
}).join('');

function renderTable() {
  var q = state.q.trim().toLowerCase();
  var picked = ROWS.map(function (row, index) { return { row: row, index: index }; }).filter(function (item) {
    return (state.status === 'all' || item.row.status === state.status) &&
      (state.category === 'all' || item.row.category === state.category) &&
      (!q || (item.row.id + ' ' + item.row.title + ' ' + item.row.category).toLowerCase().indexOf(q) >= 0);
  });
  byId('caseCount').textContent = picked.length + ' / ' + ROWS.length;
  if (!picked.length) {
    byId('caseTable').innerHTML = '<tr><td colspan="7" class="dim">没有匹配的用例</td></tr>';
    return;
  }
  byId('caseTable').innerHTML = picked.map(function (item) {
    var row = item.row;
    var open = !!expanded[item.index];
    var head = '<tr class="case-row" data-index="' + item.index + '">' +
      '<td class="mono">' + esc(row.id) + '<span class="dim">·' + row.repeatIndex + '</span></td>' +
      '<td>' + esc(row.category) + '</td>' +
      '<td class="case-title" title="' + esc(row.title) + '">' + esc(row.title) + '</td>' +
      '<td>' + chip(row.status) + '</td>' +
      '<td class="mono dim">' + row.ms + ' ms</td>' +
      '<td class="mono dim">' + (row.modelCalls || 0) + '</td>' +
      '<td class="caret">' + (open ? '▾' : '▸') + '</td></tr>';
    if (!open) return head;
    var checks = (row.checks || []).map(function (check) {
      return '<li class="' + (check.pass ? 'ok' : 'bad') + '"><i></i><span class="mono">' + esc(check.id) + '</span>' +
        (check.message ? '<span class="msg">' + esc(check.message) + '</span>' : '') + '</li>';
    }).join('');
    var detail = '<tr class="detail-row"><td colspan="7"><div>' +
      '<div class="detail-head">断言明细</div><ul class="checks">' +
      (checks || '<li class="dim">无断言明细</li>') + '</ul>' +
      ((row.failures || []).length ? '<div class="detail-head">失败原因</div><ul class="failures">' +
        row.failures.map(function (text) { return '<li>' + esc(text) + '</li>'; }).join('') + '</ul>' : '') +
      '<details><summary>原始 outputs</summary><pre>' +
      esc(JSON.stringify(row.outputs == null ? null : row.outputs, null, 2)) + '</pre></details>' +
      '</div></td></tr>';
    return head + detail;
  }).join('');
}
byId('caseTable').addEventListener('click', function (ev) {
  var tr = ev.target.closest ? ev.target.closest('tr.case-row') : null;
  if (!tr) return;
  var index = tr.getAttribute('data-index');
  if (expanded[index]) delete expanded[index]; else expanded[index] = true;
  renderTable();
});
byId('statusChips').addEventListener('click', function (ev) {
  var btn = ev.target.closest ? ev.target.closest('button[data-status]') : null;
  if (!btn) return;
  state.status = btn.getAttribute('data-status');
  renderStatusChips();
  renderTable();
});
byId('catSelect').addEventListener('change', function () { state.category = this.value; renderTable(); });
byId('q').addEventListener('input', function () { state.q = this.value; renderTable(); });
renderStatusChips();
renderTable();

/* 失败明细 */
var failed = ROWS.filter(function (row) { return row.status !== 'pass'; });
byId('failures').innerHTML = failed.length ? failed.map(function (row) {
  return '<div class="fail-card"><div class="fail-head"><span class="mono">' + esc(row.id) + '·' + row.repeatIndex + '</span>' +
    chip(row.status) + '<span class="dim">' + esc(row.title) + '</span></div>' +
    '<ul class="failures">' + ((row.failures || []).length
      ? row.failures.map(function (text) { return '<li>' + esc(text) + '</li>'; }).join('')
      : '<li class="dim">无断言明细</li>') + '</ul></div>';
}).join('') : '<p class="dim">本轮无失败用例。</p>';

/* 口径说明 */
byId('naNotes').innerHTML = Object.keys(M.na || {}).map(function (key) {
  return '<li><b class="mono">' + esc(key) + '</b><span>' + esc(M.na[key]) + '</span></li>';
}).join('') || '<li class="dim">无</li>';

/* 条形悬浮提示 */
var tip = byId('tip');
byId('bars').addEventListener('mousemove', function (ev) {
  var row = ev.target.closest ? ev.target.closest('.bar-row') : null;
  if (!row) { tip.style.display = 'none'; return; }
  tip.style.display = 'block';
  tip.textContent = row.getAttribute('data-tip');
  tip.style.left = Math.min(ev.clientX + 12, window.innerWidth - 220) + 'px';
  tip.style.top = (ev.clientY + 16) + 'px';
});
byId('bars').addEventListener('mouseleave', function () { tip.style.display = 'none'; });
</script>
</body>
</html>
`;

const options = parseArgs();
const runDir = options.run && isAbsolute(options.run) ? options.run : join(reportsRoot, options.run ?? await latestRunDir());
const runName = basename(runDir);
const meta = JSON.parse(await readFile(join(runDir, 'results.json'), 'utf8'));
const outPath = options.out ?? join(runDir, 'report.html');
const data = { ...meta, runName, generated: new Date().toISOString() };
const payload = JSON.stringify(data).replace(/</g, '\\u003c');
await writeFile(outPath, TEMPLATE.split('__DATA__').join(payload), 'utf8');
console.log('HTML 报告：' + outPath);