# 研读台评测体系（第一轮）

从命令行重复运行的评测入口。只替换模型、外部服务与受控故障；Store、检索、校验、简报、讨论、图谱全部调用仓库内真实业务代码。

## 运行

```powershell
# 离线（脚本化模型＋隔离 Store，默认）
conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=fixture

# 指定用例、重复次数
conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=fixture --case=E1,E2 --repeat=3

# 真实模型（端点与模型在 config.json；密钥只从环境变量读取）
$env:COUNCIL_EVAL_API_KEY = '<key>'
conda run -n ds --no-capture-output node evaluation/runner.mjs --mode=live
```

报告写入 `evaluation/reports/run-<时间戳>/`：`results.json`（全量单次记录＋指标）、`results.csv`、`report.md`。

## 三种运行模式

- **fixture**：MockModel 脚本化响应＋临时目录独立 Store；验证取证、工具轨迹、错误处理、权限与最终状态。确定性断言。
- **live**：经 `core/provider.mjs` 的 Qwen 连接 `config.json.live`（默认 `http://127.0.0.1:8000/v1`、`local-model`）。密钥缺失时记 blocked 并保留证据，不中断其余离线用例。`config.live.repeatHighValue` 内的用例自动跑 3 次，报告 pass@k 与 pass^k。
- **desktop**：首轮仅做隔离验证（临时 COUNCIL_DATA_DIR 式工作区、重启续读由 `tests/packaged-launch.mjs` 承担）；未在本轮实现完整 UI 端到端，报告中单独记录。

## 目录

- `adapters/model.mjs`：MockModel（记录调用与工具响应）与 liveModel（Qwen 包装）。
- `environments/isolate.mjs`：临时工作区、种子数据、工厂装配、轮询工具。
- `datasets/cases.json`：用例定义（ID、类别、入口、评分断言）；`datasets/handlers.mjs` 为每条用例的真实执行逻辑。
- `graders/graders.mjs`：确定性断言（equals/contains/regex/count/refsSubset/toolSequence/storeRow 等）。
- `metrics.mjs` / `report.mjs`：指标聚合与 JSON/CSV/Markdown 输出。
- `benchmarks/`：公开 Benchmark 适配判断与 QASPER 适配骨架（首轮未运行，原因见其 README）。

## 第一轮覆盖与缺口

覆盖：阅读卡数字与引用校验、文内检索页码映射、跨课题隔离、对比入口校验、共同主题识别、主张关联校验、简报引用逐字校验与空态、讨论落库与工具调用、上下文压缩、无效 JSON、外部查新隔离、注入不扩权；live 四条覆盖阅读卡、讨论、简报、前提检查。

已知缺口（后续轮次）：无答案题与似是而非邻页题集；对比定向补查命中；长讨论多次压缩的离线路径；PDF 翻译坐标级检查（需 XeLaTeX 与逐页渲染断言，成本高）；暂停/续跑路由级用例；pass@k 仅 live 重复用例；LLM Judge 未启用（评分全部为确定性断言）。