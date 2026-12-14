# 研读台开发与验证

[返回项目首页](../README.md) · [使用指南](guide.md)

## 构建和验证

Windows x64，Node.js 24 或更新版本。构建准备需使用 64 位 Python 3.11 与 PowerShell。Windows 打包后的桌面程序已携带 Python、OCR 和离线向量检索资源。

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts/prepare-resources.ps1
npm run check
npm run package:win
```

若 Hugging Face 官方地址不可达，`prepare-resources.ps1` 可以用 `-EmbeddingBase` 接收同一提交的镜像地址。脚本核对固定的 SHA-256，再使用下载结果。

在项目目录运行 `npm run dev` 会在屏幕右侧打开「研读台 · 开发预览」。保存界面代码后窗口会热更新，保存桌面主进程、核心模块或 Python 代码后窗口会自动重启。开发预览使用 `.local-data/development` 下的独立课题和设置，首次用到模型时可在预览窗口配置连接。关闭预览窗口或在启动终端按 Ctrl+C，可以结束这次预览。

## 界面与安装包测试

`npm run test:ui` 构建前端并在隐藏的 Electron 窗口中检查文献库。测试使用模拟数据，覆盖首次进入、空课题、中文浅色界面和英文深色长列表，并将截图保存到 `.cache/ui-smoke/`。真实文献解析和模型调用需要单独验收。

打包版文献库验收可运行 `node tests/packaged-launch.mjs --library`。加上 `--real-pdf` 可改用项目中的 AgentClinic 文件，模型仍由本机模拟。可通过环境变量 `COUNCIL_QA_EXE` 指定解包后的应用程序路径。若要测试本地模型，先构建前端，在临时环境中设置 `DESK_QA_URL`、`DESK_QA_KEY` 和 `DESK_QA_MODEL`，再运行 `npx --no-install electron tests/local-library-live.cjs`。该测试连接本机 8000 端口，在 `.cache/library-live` 生成独立测试配置，仅导入合成 PDF 和文本，测试后可清理该次生成的临时目录。

`npm run check` 运行类型检查、自动测试和前端构建。确认满意后运行 `npm run package:win`，正式安装包生成在 `release`。常规打包结束时会清理中间文件。需要桌面验收时，执行 `npm run package:win -- --keep-build`，在 `.cache/windows-build` 保留验收文件，然后运行 `node tests/packaged-launch.mjs`。该测试用独立工作区验证 PDF 导入、切页、切课题、重启续读、批注草稿和图谱原文定位。`tests/document-formats.mjs` 单独验证文件解析与 OCR。

## 真实文献与模型测试

`npm run evaluate:research` 用项目目录内两份真实论文和人工标注的目标页，比较首轮和补查后命中的证据，并检查证据不足时的可比性判断。默认用可复现的模型夹具验证检索。配置本机模型和临时密钥后，可加 `-- --live` 评估模型的实际输出。

完整打包验收和科研评估都从项目根目录读取以下本地样例。换电脑时请从有权使用的副本恢复，文件名需与脚本一致。

- `AgentClinic a multimodal benchmark for tool-using clinical AI agents.pdf`
- `Meridian topology-aware graph-language alignment for acupuncture prescription generation.pdf`

使用本机 Qwen 测试双栏翻译时，可设置临时环境变量 `DESK_QA_URL`、`DESK_QA_MODEL` 和 `DESK_QA_KEY` 并执行 `node tests/pdf-agentclinic.mjs`。测试在内存数据库中翻译 AgentClinic 第 3、5 页并校验单段重译、保存与版本冲突，预览文件写入 `.cache/pdf-fix`。

有可用的模型服务后，可以在临时终端设置环境变量 `COUNCIL_API_KEY`，再运行 `node tests/live-model.mjs` 或 `node tests/evaluate.mjs 30`。运行前核对脚本中的模型地址与要发送的材料。请勿将密钥写进代码或提交到 Git。

## 版本管理

稳定版本使用对应的 Git 标签，例如 `v1.27.0`。标签指向该版源码、锁文件和构建脚本。发布前更新 [CHANGELOG.md](../CHANGELOG.md)，运行检查、打包和验收，通过后提交并打标签。旧版本可从标签检出，再按本页步骤构建。

安装包、依赖和缓存由构建流程生成，验收 PDF 与模型设置保存在本机。课题数据通过应用备份。

每次升级发布验收通过后，清理上一版及更早版本留下的可重建打包缓存、解包目录、临时安装包和验收副本。发布目录只保留当前正式安装包，旧版本通过 Git 标签追溯。默认打包和桌面验收在结束时自动清理各自的临时目录。

用户每次安装或覆盖升级后，安装器自动删除应用在本机生成的安装包缓存副本。课题、导入文献、译稿、历史讨论和用户配置仍保留在用户数据目录。

## 旧版数据恢复

数据从 v1 升到 v2 前，工作区会生成 `council.sqlite.before-v2-*.bak` 加密快照。若需手动回退，先关闭应用并备份现有工作区，将该快照和同目录的 `vault.key` 复制到单独的工作区中，最后将快照命名为 `council.sqlite`，使用对应旧版程序打开。不要把旧版程序直接指向正在使用的 v2 工作区。

## 资源和目录

- `desktop` 和 `ui` 是 Electron 桌面进程与 React 界面。
- `core` 实现模型适配、会议、持久化、表决、检索与报告。
- `resources/worker.py` 是 Python 文档工作进程。安装包包含 RapidOCR 的中文模型，以及 BAAI `bge-small-zh-v1.5` 的 Xenova INT8 ONNX 版。会议角色使用「模型连接」中启用的渠道，向量检索有独立设置。
- `resources/qwen_embedding.py` 是用户提供的 Qwen3 Embedding 模型的常驻离线工作进程，源码没有附带用户的模型权重。
- `services/collaboration.mjs` 是独立的协作服务。
- 模型渠道图标分别来自各服务的官方素材，标志归各自权利人所有。[OpenAI](https://openai.com/brand/) [DeepSeek](https://github.com/deepseek-ai/awesome-deepseek-integration/tree/main/docs/_logo%20svg) [千问](https://qwen.ai/favicon.ico) [Ollama](https://github.com/ollama/ollama/blob/main/docs/ollama-logo.svg)
- [版本历史](../CHANGELOG.md) 记录各版本的功能差异及早期评测摘要。
