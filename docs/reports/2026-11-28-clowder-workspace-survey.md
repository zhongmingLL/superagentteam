---
title: "调研：Clowder workspace 大特性 → SAT 可落地项"
doc_kind: report
status: active
created: 2026-11-28
updated: 2026-11-28
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source_decision: "operator 2026-11-28: 调研下 clowder workspace 大特性，看看哪些可以现在实现下"
---

# 调研：Clowder workspace 大特性 → SAT 可落地项

## 结论（先看这里）

SAT 目前**没有 Workspace 面板、文件 API、git API、browser preview、artifact
聚合或 terminal**；Clowder 的 workspace 栈对 SAT 基本是空地。可复用里最值得先做的是
**只读 Workspace Explorer**，它是后续 Navigator / Artifacts / Git / 编辑的共同底座。

按「现在可做 + 价值/依赖比」排序：

1. **F057 Workspace Explorer v1（只读）** — 文件树 + 代码/Markdown/图片查看 + 路径安全模型。
2. **F058 Workspace Navigator** — 猫主动打开/定位文件（HTTP + SSE + A2A tool + skill）。
3. **F061 Git Health（只读）** — status/log/show，作为 Explorer 的 Git tab。
4. **F060 Thread Artifacts** — 聚合本 thread 的 rich blocks/文件产物，点开复用 viewer。
5. **F059 Browser Preview v1** — 内嵌 localhost 预览；安全基线（preview gateway）比 iframe 直连多一层。

## Clowder 参考面

| Clowder feature | 能力 | SAT 现状 | 现在可做? |
|---|---|---|---|
| F063 Workspace Explorer | 文件树、文件查看（代码/md/图）、搜索、diff、context attachment、presentation lock | 无 | **是（P1，先做只读 slice）** |
| F131 Workspace Navigator | `POST /workspace/navigate` + socket + MCP/skill，猫主动打开文件 | 无（SAT 有 SSE + A2A tool 面） | **是（Explorer 之后，小）** |
| F082 Git Health | git log/status/show、stale branch/worktree、runtime drift | 无 | **是（Explorer 同面板 Git tab，小）** |
| F232 Thread Artifacts | thread/全局产物聚合、类型筛选、点开看内容、跳回原消息 | 无（rich blocks 已持久化） | **是（viewer 之后）** |
| F120 Embedded Browser | 内嵌 localhost 浏览器、端口发现、HMR、console、截图、多 tab | 无（但有 html_widget rich block） | **可做，但先定安全基线**：直接 iframe 快；preview gateway（独立 origin/WS 代理）才是 Clowder 终态 |
| F089 Hub Terminal | tmux + xterm 终端、agent 可观测/接管 | 无 | **否（later）**：PTY/tmux 基础设施 + 安全/接管，体量大 |
| F299 Invocation Trajectory | invocation 人形轨迹、三步确诊 | F055 已有 raw traces/metrics/logs；消息有 toolEvents | **later**：raw 面已有，人形 trajectory 是独立 UX 项目 |
| F307 Composable Workbench | 多 tab/working-set/split/restore | 无 | **否（later）**：至少 2 个面板后再做，避免过度设计 |
| F279 Workspace Listen Mode | Markdown 听读 + TTS 缓存 | 无 TTS | **否**：缺 TTS/音频基础设施 |
| F309 Workspace 编辑 | 带 CAS/audit 的文本/媒体修改 | 无 | **否（later）**：先只读；写路径需 baseSha/审计/session token |
| F315 Workspace Readability | 存量 workspace 页面 IA/可读性治理 | 无 workspace 页面 | **later**：等页面存在后再治理 |

## 为什么先做 F057（只读 Explorer）

- SAT thread 已有 `projectPath`（创建时校验为绝对目录，0009 §2.4），天然是 workspace root；
  v1 不引入 worktreeId 抽象，直接 `threadId + relative path`。
- `memory/redaction.ts` 已有 `DENIED_DIRS/NAMES/SUFFIXES`，`memory/sources/file.ts` 已有
  递归 walk，可直接复用为 workspace 安全遍历基础。
- F052 Markdown 渲染、F029 rich block 查看器（diff/media/audio/file/html_widget）可复用为
  文件查看器的一部分；F055 telemetry 可记录 workspace read/denied 审计。
- 解锁后续：Navigator（F058）需要面板；Artifacts（F060）需要 viewer；Git（F061）需要面板。

### F057 建议范围（read-only v1）

- API（GET only，session + thread owner）：
  - `GET /api/workspace/tree?threadId&path&depth`（深度上限 4/5，跳过 node_modules/.git/dist 等）
  - `GET /api/workspace/file?threadId&path`（文本 ≤1MB；返回 sha256/mime/truncated）
  - `GET /api/workspace/file/raw?threadId&path`（图片/音频 ≤10MB）
- 安全：root = `realpath(thread.projectPath)`；`resolve(root, path)` 后 realpath 必须仍在 root 内；
  symlink 跨根拒绝；denylist（.env/.git/secrets/*.pem/*.key…）；二进制拒绝文本接口；
  客户端不可传绝对路径；所有拒绝 typed 403/404 + 审计。
- UI：右侧 Workspace 面板（thread 级），文件树 + 查看器（md 渲染 / 代码行号 / 图片预览 /
  大文件/二进制状态）；1440/390；后续再加搜索、diff、Git tab。
- 非目标：写入、terminal、browser preview、artifact 聚合、global 搜索。

### 估算（相对）

| 项 | 体量 | 依赖 |
|---|---|---|
| F057 Explorer v1 | 1 个 feature（API + 面板 + 安全测试） | 无 |
| F058 Navigator | ~0.5 feature | F057 + SSE/A2A tool |
| F061 Git Health | ~0.5 feature | F057 面板 |
| F060 Thread Artifacts | ~1 feature | F057 viewer + 消息聚合 |
| F059 Browser Preview v1 | ~1 feature（direct iframe）/ ~2（gateway） | 安全基线决策 |

## 需要 operator 拍板的点

1. 先做 F057 read-only Explorer？（推荐）
2. Browser Preview 是否接受 v1 direct iframe + loopback allowlist（快、但非 Clowder 终态安全），
   还是直接按 preview gateway 做（慢、但正确）？

[宪宪/deepseek-flash🐾]
