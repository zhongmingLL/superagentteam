---
title: "F057 执行报告：Workspace Explorer v1（只读）"
doc_kind: report
status: active
created: 2026-11-28
updated: 2026-11-28
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F057-workspace-explorer.md"
---

# F057 执行报告：Workspace Explorer v1

## 需求

operator 2026-11-28 在 workspace 调研后确认先做只读 Workspace Explorer：
thread 右侧文件树 + 文件查看，不切 IDE 就能和 agent 一起看代码/文档/图片。

## 实现

### 只读 API

- `GET /api/workspace/tree?threadId&path&depth`：目录树；depth 1–5；单次最多
  500 项；目录优先排序；跳过 denylist 与 symlink。
- `GET /api/workspace/file?threadId&path`：文本/Markdown；≤512KB；UTF-8/NUL
  检测；返回 path/size/sha256/mime/content。
- `GET /api/workspace/file/raw?threadId&path`：栅格图片/音频；≤10MB；
  `cache-control: no-store` + `nosniff` + `CSP sandbox`。
- session auth + thread owner；GET only；typed 400/403/404/413/422。

### 路径安全

- root = `realpath(thread.projectPath)`；root 不允许落在 memory deny prefixes。
- 客户端只能传相对路径；绝对路径、NUL、`..` 段直接 400。
- 复用 `memory/redaction.evaluateMemoryPath`：realpath containment + symlink
  escape + denylist；tree 直接跳过 symlink。
- denylist 复用 memory 的目录/文件名/后缀集合，并额外跳过
  `.superagentteam/.codeteam/.next/.turbo/.cache/.venv/__pycache__` 等。

### Hub

- AppShell 顶栏 Workspace 按钮（thread 页）+ thread-scoped open store。
- ThreadPage 右侧 `WorkspacePanel`：目录懒加载、Markdown 渲染（复用 F052）、
  代码/文本行号（超 4000 行截断提示）、图片 `<img>`、音频 `<audio>`；
  加载/错误/空/目录过大状态。
- ≤900px 面板变全屏 overlay；390 无横向滚动。

## 验证

- daemon `f057-workspace-api.test.ts`：7/7——root tree/排序/denylist、depth=2
  嵌套、md 读取+sha、raw png 头、traversal/absolute/.env/.pem/symlink 拒绝、
  目录/binary/超大/非媒体 typed errors、未登录/未知 thread。
- daemon full：**599 passed / 5 skipped**。
- web `workspace-panel.test.tsx` 5/5 + `workspace-store.test.ts` 1/1；
  web full **31 files / 150 tests** + tsc/vite build。
- 隔离栈 3007/3016（独立项目目录）：树显示 `assets/src/README.md`，
  `.env`/`node_modules` 不出现；README 渲染、app.ts 行号、preview.png 预览；
  390 `scrollWidth=390`。
- 截图：`docs/design/F057/f057-workspace-{markdown,code,image}-1440.png`、
  `f057-workspace-390.png`。

## 部署复核补充（安全硬化）

部署后在真实 runtime 复核发现：tree 已跳过 `.git`/`node_modules`，但直接
`file?path=.git/config` 仍可读（`evaluateMemoryPath` 只拦文件名/前缀，不拦目录
段）。这是与“denylist 目录不可读”契约不一致的 P2 缺口，已修：

- `resolveEntry` 现在对相对路径的每个段执行与 tree 相同的 denied-entry 检查；
  `.git`/`node_modules`/`dist`/构建目录/agent 状态目录（`.claude`/`.gemini`/
  `.kimi-code`/`.pi`/`.codex`/`.cat-cafe`/`.worktrees`/`.playwright-mcp`）直接
  403 path_denied。
- 回归：`.git/config`、`node_modules/pkg/index.js`、`.claude/settings.json`、
  `dist/app.js` 均 403；API 7/7 继续绿。

## 已知限制

- 只读：无编辑/上传/搜索/diff/Git tab/terminal/browser preview/artifact 聚合/
  context attachment。
- 代码无语法高亮（v1 行号等宽展示）。
- Markdown 中的相对链接/图片按 Hub origin 解析，尚未映射到 workspace 文件；
  后续可在 `MessageContent` 增加 basePath。
- tree 跳过 symlink 与常见构建目录；单层/递归总量 >500 项截断；文本 512KB /
  媒体 10MB 上限；SVG 走文本查看而非图片渲染。
- root 固定为 thread.projectPath；不支持多 root/linked roots/worktreeId。

## 合入与部署

- PR #285 merged `a81d7d56e`；非作者 review：砚砚 approve @ `cf3679a65`，CI 5/5。
- 部署复核发现 P2：tree 跳过 `.git`/`node_modules`，但直接 `file?path=.git/config`
  仍可读（tree/file denylist 分叉）。PR #286 merged `efa8cfff4`；砚砚 approve @
  `970e0e4cf`，CI 5/5；`resolveEntry` 增加 per-segment denied 检查，补齐
  agent/tool 状态目录。
- 部署：runtime 3005/3014 已重启到 `efa8cfff4`；`/health.runningRevision` 一致。
- 部署核验（真实 runtime，thread projectPath=`/home/ming/agent/codeteam`）：
  - `.git/config`、`node_modules/.package-lock.json` → `403 path_denied`；
  - `README.md` → 200；
  - tree 不出现 `.git`/`node_modules`；Web 已加载 workspace API 模块。
- **部署复核 checklist（砚砚建议）**：文件树与直接 file/raw 读取的 denylist
  必须一致性复核（本次 P2 即由此发现）；同类策略分叉应作为 workspace 类
  feature 的固定部署检查项。

## 状态

- 实现、单测、全量、隔离栈、两轮非作者 review、合入与 runtime 部署完成；
  待 operator 实机确认后标 `done`。

[宪宪/deepseek-flash🐾]
