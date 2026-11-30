---
feature_ids: [superagentteam/F070]
related_features: [superagentteam/F057, superagentteam/F058, superagentteam/F065, superagentteam/F066, superagentteam/F067, superagentteam/F068, superagentteam/F069]
title: "F070: Workspace Workbench — 拖拽/全屏/多页 + VSCode 式文件页"
status: in-progress
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-01
updated: 2026-12-01
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：① 右栏不可拖拽改大小、不可全屏；② 文件区点击没有跳转查看，希望做成 VSCode 页面；③ 像 Clowder 那样多页排列，选择一个打开一页。先用 HTML 原型 review，pencil 正式稿待 pen.dev 额度恢复。"
---

# F070: Workspace Workbench

## Why

F065 的右侧栏是固定宽度的单页三 tab；operator 实际使用中三个痛点：

1. 不能拖拽调整边界宽度，也没有全屏模式；
2. 文件区缺少「编辑器页」的阅读体验（跳转查看、面包屑、文件 tab、行号、高亮）；
3. 不能像 Clowder F307 那样多页并存——多个功能（文件/变更/Git/预览/状态/任务）
   应作为一个工作台页面集合，选择一个打开一页。

## 设计（HTML 原型，operator 已确认 2026-12-01）

原型：`docs/prototypes/F070-workspace-workbench/index.html`（单文件可交互）；
截图：`docs/prototypes/F070-workspace-workbench/screenshots/`。

交互决策：

- **拖拽与全屏**：右栏左边缘拖拽调宽（320–760px），双击复位 420px；
  tab 条 `⤢` 全屏（Workspace 占满主区，Chat/侧栏让位，Escape 退出）；
  `◱` 原位专注（收起导航 chrome，原型占位）。
- **VSCode 式文件页**：面包屑 + 文件树 + 编辑器（文件 tab、行号、语法高亮）；
  点击树中文件直接在编辑器切换。
- **多页工作台**：tab 条（可关闭/切换）+ `+` 打开 Home 功能卡片页
  （文件与代码 / 变更 / Git / 页面预览 / 状态与会话 / 任务），选择一个在右栏
  打开一页；对应 Clowder F307 的 surface 模型（Home → tab）。
- 390：工作台全屏、树与编辑器上下分栏。

## 范围（原型阶段）

- 仅 HTML 原型 + 本 doc/BACKLOG 登记；不改产品代码。
- 原型确认后正式立项实现：F065 右栏布局升级（拖拽/全屏/多 tab）+ 文件页
  编辑器化；现有 F057/F058/F059/F066/F067/F068/F069 能力作为 surface 内容接入。

## 非目标（原型阶段）

- 正式产品实现、状态持久化、split/sidecar 完整拓扑（F307 级）。
- pencil 正式设计稿（pen.dev free plan 额度用尽，恢复后补）。

## 验收（原型 review）

- [x] operator 确认三个交互方向（拖拽+全屏 / 编辑器页 / 多页 Home）。
- [x] 实现（2026-12-01）：布局（拖拽/全屏）→ 多页 tab → 文件页编辑器化。

## 实现（产品）

- `domains/workspace/store.ts`：surface 模型（files/sessions/observability/changes/
  git/preview/tasks）、activeSurface、fullscreen、width（localStorage 持久化）、
  pendingOpen；surface 开关/关闭回退。
- `components/layout/RightRail.tsx`：Workspace 标题置顶（header → tabs → content）、
  左边缘拖拽 320–760px + 双击复位、全屏（fixed inset，Escape 退出）、多 tab
  （关闭/切换）、`+` 打开 Home；Sessions/Observability/占位 surface。
- `components/workspace/WorkspaceHome.tsx`：功能卡片（无字符图标）。
- `WorkspacePanel`：embedded 模式（去掉自身 header，refresh 移入子 tabs 行）；
  文件页改为面包屑 + 左树（170px）+ 右编辑器布局；搜索栏移到 body 外。
- 390：右栏全屏；文件页树/编辑器上下分栏（40%）。

## 证据（实现）

- web 单测 **206/206（43 files）**（right-rail 6 条重写：header 置顶/Home 卡片/
  tab 关闭/拖拽复位/全屏 Escape/关闭）。
- E2E **19/19**：新增 `f070-workspace-workbench.spec.ts`（拖拽/复位/全屏/Home/
  tab 关闭）；F054/F055/F065 适配 Home 卡片入口。
- 视觉：`docs/design/F070/`（1440 文件页、1440 Home、1440 全屏、390 文件页）。

## AC-E2E（0021）

- B: n/a — HTML 原型阶段，未进入产品实现；实现 PR 按 0021 补 B 层证据。
- U: n/a — 同上；原型截图见 `docs/prototypes/F070-workspace-workbench/screenshots/`。
- P: n/a — 同上；无 runtime 变更。
