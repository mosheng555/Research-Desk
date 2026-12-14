# 知识图谱改版设计：发现创新线索首页

状态：设计评审稿（2026-12-10）。对应用户提案「三步走」。
范围：知识图谱页（`ui/paper-graph.tsx` 及其子组件）与 `core/graph-exploration.mjs` 等核心路由；
模型提示词只扩展图谱探索现有 system prompt 的字段要求，不触碰其他业务 Prompt。
约束：保留现有主题图、方法分支、实验对比、主张校验、阅读卡与评测目录。

## 0. 现状盘点（代码锚点）

| 能力 | 位置 | 现状 |
| --- | --- | --- |
| 图谱与共同主题 | `core/research-knowledge.mjs` `paperGraphData` / `research.graph` | 按 revision 缓存；连线带 quote+location |
| 线索生成 | `core/graph-exploration.mjs` `research.graph.explore` | 五种 mode；记录持久化于 `graphExploration` 集合；引文逐字校验（15–240 字符、≥2 篇）已存在 |
| 线索 UI | `ui/graph-explorer.tsx` `GraphExplorer` | 藏在「探索创新线索」按钮后（`ui/paper-graph.tsx:92`、`:151`），非首页 |
| 图谱页宿主 | `ui/paper-graph.tsx` `PaperGraph` | 文献关系卡＋inspector＋GraphBranches＋GraphDisagreements |
| 主题分支 / 分歧 | `core/graph-branch.mjs`；`ui/graph-branches.tsx`；`ui/graph-disagreements.tsx` | 分支按需调用模型并内存去重 |
| 想法保存 / 查新 / 跟踪 | `core/idea-workbench.mjs`：`research.idea.save` / `check`(+`authorize`) / `track` / `impact.review` | 查新与实验跟踪已有路由雏形 |
| 新论文信号 | `core/research-knowledge.mjs` `findIdeaSignals` + `researchSignal` | 按词项重叠匹配，可 dismiss |
| 单篇方法/实验条目 | `research.graph.methods`（method/design 点带 ref） | 阅读卡条目可定位原文 |

结论：提案第三步的「查新、实验跟踪」已有路由雏形；第二步四项检查目前只被
`basis`/`handoff`/`gap`/`criterion` 部分覆盖；真正缺的是**首页信息架构、缓存直读、
字段级原文回查、去重与优先级**。

## 1. 目标信息架构

页面级三入口（`PaperGraph` 顶部 tab）：**发现创新线索｜看懂单篇方法｜我在验证的问题**。

- 默认规则：`activeFiles.length === 1` → 方法页；`>= 2` → 线索页。
- **线索首页**：论文对选择器（默认按导入顺序前 2 篇，可改）→
  有缓存记录直接展示＋〔重新生成〕；无缓存为空态＋〔生成线索〕（提案：首次点击生成，重开直读）。
- 候选卡首屏四字段＋三按钮（见 §3）；次级字段（gap、完整实验步、检索词、interface、strongestCounter）折叠。
- **方法页**（单篇）：阅读卡方法流程（`research.graph.methods` method 点按序＋查看原文）＋
  待核对实验（design 点列表）＋主题分支入口；同名概念辨析放分支抽屉。
- **验证页**：`researchIdea`（status 待探索/验证中）列表＋P2 的 `clueDecision` 回顾。
- 现有「文献关系」图整体移入线索首页，作为「核对依据」子区——提案要求点线索能用图核对依据，图不删除。

## 2. 数据模型

`graphExploration` 记录 schema v2（新字段对旧记录可选，以 `schema:'clues-2'` 区分）：

| 字段 | 用途 | 校验 |
| --- | --- | --- |
| `factA` / `factB` / `bridge` | A 已做 / B 已做 / 由此提出的假设（拆开 `basis`） | 三者非空 |
| `firstStep` | 最便宜的一次验证 | ≤300，非空 |
| `additionalValue` | 新方法可能在哪些样本上额外有用 | ≤400，非空（缺失降级不拒绝） |
| `strongestCounter` | 最强质疑 / 更简单基线 | ≤400，非空 |
| `interface{aOutputs,bNeeds,missing}` | 两法接口缺口 | transfer/combine 模式必填 |
| `recommendWhy` | 一句话推荐原因 | ≤160，非空 |
| `reason` | 零线索时说明缺什么 | `ideas:[]` 时必填（全模式，现仅 combine 有） |
| `evidence[i].introOnly` | 仅开篇/引言提及标记 | 校验器写入：`chunk.page<=3` 或 location 命中 `/introduction\|引言\|序言/i` |

新增集合（P2/P3）：`clueDecision{clueRef,action:'verify'|'later'|'exclude',reason,at}`；
查新记录加 `clueRef`＋`scope`；实验跟踪扩展 `research.idea.track`（样本/基线/改变变量/结果，失败也留）。

缓存直读路由：`research.clues.latest{projectId,fileIds}` →
返回 `fileIds` 集合相同且各篇 `hash+count` 未变的最新记录；论文集变化即失效。

## 3. 生成与质量门

Prompt 增补（仅 `research.graph.explore` 的 system prompt）：factA/factB 分开写「A 已做/B 已做」，
bridge 写「连接为何有价值」；firstStep 给 cheapest 单步验证；strongestCounter 给最强质疑；
additionalValue 写额外有用样本；recommendWhy 一句话；无线索返回 `ideas:[]` 并给 reason 说明缺哪项输入/证据/评估条件。

确定性门（`validateGraphExploration` v2 ＋ 新 `core/clue-quality.mjs`）：

1. **原文支持哪一步**：三字段非空；evidence 仍须逐字匹配＋≥2 篇；introOnly 由校验器按 chunk 元数据写入（启发式，见 §8）。
2. **接得上吗**：transfer/combine 的 interface 三字段非空（handoff 沿用 inputs/assumptions/conflicts）。
3. **更简单解释**：strongestCounter 非空；additionalValue 缺失 → 评分降级到「其他候选」折叠区，不拒绝。
4. **值得单列吗**：`clue-quality.mjs` 用 `terms()` 重叠度 ≥0.6 且 fileIds 相同 → 合并，保留高分者，
   被并者记入 `mergedFrom`；score = 三字段齐＋evidence 非 introOnly 数＋additionalValue＋interface 齐；
   降序排序，尾部折叠并给一句原因。

零线索：全模式允许 `ideas:[]`＋reason；UI Empty 直接显示 reason，模型未给时回退确定性模板。

## 4. 原文回查与图谱交互

- 〔看两篇依据〕：A/B 并排抽屉（factA+quoteA ／ factB+quoteB ／ bridge），各带 location、
  introOnly 徽章、〔查看原文〕（复用 `showRef`）。
- 〔查类似工作〕：新路由 `research.idea.check.fromClue{projectId,recordId,index}`，
  复用 `check` 内部（noveltyQuery＋本地行＋联网沿用现有授权）；查新记录加 `clueRef`；
  「本次未找到相近工作」只作为该轮记录结论。
- 〔加入验证〕：`research.idea.save`（status 待探索、source graph）＋P2 写 `clueDecision`。
- 图谱：topic inspector 增〔路径〕→ 两篇定义对照（links 自带 quote+location）＋〔查消融〕
  （新路由 `research.graph.ablationCheck`：对两篇 chunks `retrieve` 消融词项，确定性、不调模型）；
  连线回查原文复用 inspector 链接的〔查看原文〕。

## 5. 缓存与成本

- `explore` 已有 `running` 互斥；首页打开先查 `clues.latest`，只在〔重新生成〕或论文集变化时调模型。
- 缓存 key = sorted(fileIds) ＋ 每篇 `hash+count`；与 `research.graph` 的 revision 机制同构。

## 6. 分期与验收

- **P1（首交付）**：首页 IA＋clues.latest 直读＋卡片四字段＋质量门四检＋回查抽屉＋ablationCheck＋check.fromClue。
  验收（提案原文三条）：一屏读懂值得试的问题；分别点回两篇支撑原文；判断手头数据够不够做第一步。
- **P2**：clueDecision 三去向（加入验证/稍后再看/排除并记原因）＋验证页列表＋两周后回顾视图。
- **P3**：查新 scope 与每轮结论留痕；track 字段扩展；新论文提醒（`findIdeaSignals` 扩展到线索假设，
  只提示「改变了哪条判断」，点开并排新旧依据，由用户决定是否更新想法状态）。
- 评测补例（P1 后）：E5 schema 门拒绝缺字段记录；E6 零线索 reason；E7 合并确定性；
  L5 live 线索生成过质量门；缓存用例（MockModel 零调用命中直读）。

## 7. 改动清单与提交计划

`core/graph-exploration.mjs`（schema/校验/新路由）、`core/clue-quality.mjs`（新）、
`core/research-knowledge.mjs`（导出 `terms`）、`core/idea-workbench.mjs`（check.fromClue）、
`ui/paper-graph.tsx`（三入口＋默认规则）、`ui/graph-explorer.tsx`（卡片与抽屉）、`ui/literature.css`、
`tests/` 扩 `research-upgrade.test.mjs`。每步独立 `change:` 提交；评测目录与其余业务 Prompt 不动。

## 7.5 评审修订（2026-12-10 用户反馈，已落入 P1 实现）

1. **背景提及保守化**：页码只用于定位；仅当 location 命中引言/摘要/背景/相关工作关键词，或片段开头是章节标题时才标「背景提及」，判断不清不标（`isBackgroundMention`）。
2. **依据绑定到各自原句**：factA/factB 分别绑定论文 A/B 的逐字引文与位置并排展示，跨论文推断单列为「待验证假设」（bridge）；校验器强制 evidence 覆盖两篇。
3. **缓存区分请求条件**：`research.clues.latest` 按论文对（含顺序）直读恢复；研究重点/探索方向变化时按钮变为「按新条件生成」，旧结果保留可查看。
4. **不自动合并**：词项重叠 ≥0.6 只标「可能相似」保留两条；仅当待验证假设与实验（变量+对照）完全一致才合并并记 mergedFrom（`core/clue-quality.mjs`）。
5. **「我在验证的问题」复用研究想法工作台**：加入验证走现有 `research.idea.save`（带两篇原文、实验设计、停止条件），验证页经 `research.ideas.graph` 列出并可跳回工作台同一条记录。

## 7.6 第二轮修订（2026-12-10 维护复核，已实现）

- 复核确认三个风险并修复：① 首页各方向共用偏「方法接口」检索词 → 改为分方向取证词（gap 查实验条件/基线/消融/局限，transfer 查组件/输入输出/前提，dispute 查任务/数据/指标/对照）；② prompt 仍写旧字段而 schema/校验用新字段 → prompt 与 schema v3 对齐；③ 辅助字段为空整条淘汰 → 核心字段（title/factA/factB/bridge/firstStep/experiment/criterion）必填，辅助字段（gap/search/additionalValue/strongestCounter/recommendWhy）缺失只隐藏。
- 先取证后生成：片段编号稳定分配，模型用 evidence 编号绑定 factA/factB 的原句，UI 从真实片段回填论文与位置；编号须属于当前课题与论文。
- 淘汰记录入记录（dropped/coverage/repaired/sourceRev）；零线索区分「正文不可用／取证后仍缺关键条件／模型输出未通过校验」，旧 clues-2 记录标「旧记录无法判定」。
- 单次针对性补救：缺哪篇依据只补检哪篇；字段或编号有误只修复该候选；最多一次，保留已通过候选。模型异常/超时算执行失败，不落记录。
- 历史恢复按「论文对＋顺序＋方向＋重点＋已选方法」精确匹配；旧条件结果仅供对照；原文更新提示过期；重开不自动调模型。
- 研究主张与证据面板从线索首页移入「我在验证的问题」；加入验证直达同一条想法记录；两篇原文标「想法来源」，不自动计入支持/反例/限定证据。
- 修复真实模型下 `item.evidence` 缺失导致的崩溃（预览中用户触发过）。

## 8. 已定与待确认

已定：默认论文对＝导入顺序前 2 篇；introOnly＝page<=3 或 location 关键词（启发式，UI 标「仅开篇提及」）；
缺 additionalValue 降级不拒绝；旧记录兼容渲染（缺字段显示「—」或隐藏）。
待确认（不阻塞 P1 开工）：「我在验证的问题」页直接复用 idea-workbench 列表组件，还是独立新页。

## 7.7 第三轮修订（2026-12-11 用户反馈，已实现）

1. **方法页宽度修复**：`.research-stage-list div` 后代选择器同时命中 `Plain` 渲染的内层 `div.prose`，
   把正文压进 10rem 窄列；改为直接子选择器，方法页改用独立 `.method-step` 步骤卡
   （编号圆标＋全宽正文＋位置/查看原文行），正文随卡片宽度自适应。
2. **阅读卡 method 增密**：`method` 上限 2→4 条（`design` 2→3，`capOf` 统一 schema/裁剪/校验三处），
   prompt 要求按执行顺序写 2–4 步技术路线，每步平实语言覆盖「做什么／输入输出／为什么需要」，约 100–160 字。
3. **方法页首屏概览＋就地重生**：顶部展示阅读卡 `overview` 先回答「本文在做什么」；
   「重新生成阅读卡」按钮移入方法页，生成后轮询状态并就地刷新。
4. **原文引用弹窗适配**：`dialog` 基宽 665px 过窄且 `.quote` 的 `pre-wrap` 保留 PDF 抽取硬换行；
   引用弹窗加宽到 980px/92vw，原文按段落重排（单换行折成空格、空行分段），文件名 pill 允许换行。
5. **阅读卡截断改句边界**：180 字硬切经常切在句中；改 `cut()` 在句号/问号等句末截断并补「…」，
   上限放宽 overview 260／method 320／design·findings 260（`maxOf` 同步 schema 校验）。
6. **模型讲述增密（第二轮）**：用户反馈「让模型多说点，不要截断」；method 每步 200–400 字并要求说透
   与上下步衔接，上限放宽 overview 400／method 640／design·findings 400／其余 260，
   maxTokens 4800→8000、总超时 120s→240s；`cut()` 仅作句边界兜底。
7. **引用片段补上下文**：片段边界会跨句截断（引用开头是半个词）；`file.reference` 附带 prev/next
   相邻片段，弹窗在边界跨句时以浅色虚线块显示前文/后文。