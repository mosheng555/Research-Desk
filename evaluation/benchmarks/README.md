# 公开 Benchmark 适配判断（首轮）

| Benchmark | 匹配模块 | 适配方式 | 结论 |
| --- | --- | --- | --- |
| QASPER | 文献讨论＋证据定位（research.discuss、片段检索） | 官方段落映射为 chunk 种子，输出证据 ref 映射回官方 paragraph id；复用 Answer F1 / Evidence F1 | **适配骨架已建（qasper-adapter.mjs），首轮未运行**：官方数据需从 GitHub/HF 下载，当前离线环境无副本；下载后按 README 的 SHA-256 校验即可跑 |
| BEIR / SciFact | research.search 全文检索 | 官方 qrels 作 ground truth，论文级聚合分 | 未运行：语料（msmarco/pubmed 级）远超本地课题规模，成本与收益不匹配；改为课题内检索用例（E2/E4） |
| BFCL | 会议工具链 find_evidence / calculate | 原生函数调用兼容性需独立客户端 | 未运行：研读台工具由角色权限与内部状态断言测量（D2/X3），与 BFCL 的独立函数调用口径不同；两类成绩分开报告 |
| LongMemEval | 讨论历史回查与压缩 | 需按其协议灌入历史会话 | 未运行：讨论接口不暴露任意历史灌入；压缩行为以 D4 单元用例覆盖 |
| GAIA / τ²-bench / SWE-bench / WebArena / AgentDojo | 无对应能力 | — | 不适用：研读台无浏览器自主操作、代码执行沙箱对外接口；安全回归以 X 系列（权限、隔离、注入、外发拦截）承担 |

所有标识为"未运行"的候选，原因均为环境或口径限制，已记录在上表。首轮实际运行成绩仅来自 `datasets/cases.json` 的自有用例（fixture 确定性＋live 抽样）。