---
feature_ids: [superagentteam/F057]
related_features: [superagentteam/F018, superagentteam/F052, superagentteam/F055]
title: "F057: Workspace Explorer v1 — read-only 文件树与查看器"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-28
updated: 2026-11-28
architecture_cell: "hub-action-surface"
map_delta: "update required"
source_decision: "operator 2026-11-28: Clowder workspace 调研后确认先做只读 Workspace Explorer（'可以'）"
---

# F057: Workspace Explorer v1

> Runtime/A2A 强制预读：0005-thread-first-runtime、0009-thread-model（§2.4
> projectPath）、0019-a2a-runtime-chain-as-built、`docs/reuse/hub-action-surface.md`、
> `docs/reports/2026-11-28-clowder-workspace-survey.md`。
> 本 feature 只做只读查看，不新增写路径、不引入 worktree 抽象。

## Why

operator 和 agent 在同一个 repo 里协作，但 SAT Hub 目前只有聊天：agent 说
“看 `src/foo.ts:42`” 或改完文件，operator 仍要切 IDE 才能看到内容。Clowder
F063 的 Workspace Explorer 证明“在对话旁边直接浏览/预览文件”是共创的必要面。

SAT 的天然 root 是 `thread.projectPath`（创建时已校验为绝对目录，0009 §2.4）；
v1 直接 `threadId + relative path`，不引入 Clowder 的 worktreeId 抽象。

## 用户结果

- operator 在 thread 右侧打开 Workspace，看到该 thread 项目目录树；展开目录、
  点击文件即可查看内容，不用切 IDE。
- Markdown 渲染、代码/文本带行号、图片/音频直接预览；大文件、二进制、敏感文件
  有明确状态，不静默失败。
- 任何路径都不能逃出 thread.projectPath；`.env`/`.git`/密钥文件默认不可读。

## 验收标准

- [x] AC-1：Thread 顶栏 Workspace 开关可打开/关闭右侧面板；根目录来自
      `thread.projectPath`；目录懒加载、目录优先排序、敏感目录/文件跳过。
- [x] AC-2：文件查看按类型分流：Markdown 渲染（复用 F052）、代码/文本带行号
      （超长截断提示）、图片 `<img>`、音频 `<audio>`；二进制/过大/缺失有 typed
      状态文案。
- [x] AC-3：安全边界：root 为 realpath(projectPath)；客户端只能传相对路径；
      traversal / 绝对路径 / 符号链接逃逸 / denylist 目录段全部拒绝；文本
      ≤512KB、媒体 ≤10MB；只读 GET，无写接口。
- [x] AC-4：session auth + thread owner；跨 thread/不存在路径返回 typed 403/404；
      响应不泄露 root 以外的路径。
- [x] AC-5：1440 与 390 可用，无横向滚动；窄屏面板为全屏 overlay，可关闭。
- [x] AC-6：daemon API/安全测试、web 组件测试、隔离栈截图；daemon full + web
      typecheck/tests/build 绿。

## 范围

### F057.1 只读文件 API

- `GET /api/workspace/tree?threadId&path&depth`：懒加载目录树；depth 1–5；
  单层最多 500 项，超出 truncated；跳过 denylist 目录/文件与 symlink。
- `GET /api/workspace/file?threadId&path`：文本/Markdown 内容 + sha256 + size +
  mime；>512KB → 413；NUL/非 UTF-8 → 422 binary_file。
- `GET /api/workspace/file/raw?threadId&path`：图片/音频（mime 白名单）≤10MB；
  返回原始字节。
- 错误：400 invalid_input、403 forbidden/path_denied、404 thread_not_found/
  workspace_root_missing/path_not_found、413 file_too_large、422 binary_file/
  not_a_file/media_unsupported。

### F057.2 路径安全

- 复用 `memory/redaction` 的 `evaluateMemoryPath`（realpath containment /
  denylist / symlink escape）与 denied 目录/文件名集合。
- 新增 workspace 专用 helper：拒绝绝对路径、拒绝 `..` 段、root 空路径特判、
  tree 条目跳过 symlink。
- 直接 `file` 读取同样拒绝 denied 目录段（`.git`/`node_modules`/`dist`/构建
  目录/agent 状态目录），与 tree 的跳过规则一致。
- 所有拒绝都 typed；F055 span `superagentteam.workspace.read`（只记入口类型/
  条目数，不写文件路径内容）。

### F057.3 Hub 面板

- AppShell 顶栏加 Workspace 按钮（仅 thread 页），状态用 thread-scoped store；
  ThreadPage 右侧渲染 `WorkspacePanel`。
- 面板：header（Workspace + root basename + refresh + close）、tree、viewer；
  文件夹展开缓存、文件选中加载、错误/加载态。
- CSS：桌面右栏 360–420px，main column 自适应；≤900px 全屏 overlay；
  390 无横向滚动。

### F057.4 验证与证据

- daemon：路径 helper 单测 + API 路由测试（tree/file/raw、traversal、absolute、
  symlink、denylist、too_large、binary、owner/missing）。
- web：WorkspacePanel 测试（tree 展开、md/code/image、错误、关闭）。
- 隔离栈 3007/3016 + 真实项目目录；1440/390 截图存 `docs/design/F057/`。

## 非目标

- 写入/编辑、文件上传、搜索、diff、Git tab、terminal、browser preview、
  artifact 聚合、context attachments、presentation lock。
- worktreeId / 多 root / linked roots。
- 语法高亮（v1 代码用行号等宽展示；高亮作为后续 polish）。

## 风险

- **路径逃逸**：绝对路径/`..`/symlink/denylist 多层拒绝；root 全程 realpath；
  只读 GET 降低破坏面。
- **大文件/二进制拖垮 Hub**：服务端 512KB/10MB 上限 + 前端渲染行数上限。
- **敏感文件误读**：denylist 覆盖 .env/.git/secrets/密钥；显式 403。
- **多 thread 串扰**：root 每次从 thread.projectPath 解析，不缓存跨 thread。

## 证据

- 报告：`docs/reports/2026-11-28-f057-workspace-explorer.md`
- daemon API 7/7；daemon full **599 passed / 5 skipped**
- web 6/6（panel+store）；**31 files / 150 tests** + tsc/vite build
- 隔离栈 3007/3016：markdown/code/image 查看、denylist 生效、390
  `scrollWidth=390`；截图 `docs/design/F057/`
- 合入与部署：PR #285 merged `a81d7d56e`（review `cf3679a65`）+ 安全 fix
  PR #286 merged `efa8cfff4`（review `970e0e4cf`）；runtime 3005/3014 已部署
  `efa8cfff4`；`.git/config`/node_modules 直读 403、README 200。
- 部署复核项：tree 与 file/raw 的 denylist 一致性（本次部署自查抓到并修复）。
- F064b 真实浏览器回归：`packages/superagentteam-web/e2e/tests/f057-workspace.spec.ts`
  （tree/markdown/code/image/denylist + 大文件 typed error）。

[宪宪/deepseek-flash🐾]
