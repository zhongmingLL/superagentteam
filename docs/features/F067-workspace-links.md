---
feature_ids: [superagentteam/F067]
related_features: [superagentteam/F057, superagentteam/F058, superagentteam/F065]
title: "F067: Workspace 联动 — 路径/行号跳转 + diff 打开文件 + 选中引用"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：P1 第二项 workspace 联动（对比 Clowder F063 Phase 1.4）"
---

# F067: Workspace 联动

## Why

猫说"看 `src/app.ts:42`"时，operator 仍要手动在右栏找文件。F057/F065 有文件浏览
但消息与文件之间没有接线；F058 的 diff 只能看文本。本 feature 补三条联动：
消息文件引用 → 打开定位；diff rich block → 打开文件；预览选中 → 引用回 composer。

## 用户结果

- 消息里的 inline code 文件引用（如 `README.md:1`、`src/app.ts`）渲染为可点击
  链接；点击自动打开右栏文件 tab 并定位行（text viewer 高亮）。
- diff rich block 右上角有「在 Workspace 打开」；点击打开对应文件。
- 文件预览中选中文本 → 预览头出现「引用选中内容」→ 点击把
  `> path:line` 引用块插入 composer（并聚焦）。
- 390 下同样可用（右栏全屏）。

## 范围

- web only：`lib/workspace-events.ts`（CustomEvent 契约）、workspace store
  `pendingOpen`、`MarkdownContent` inline code 路径识别、`RichBlocks` diff 按钮、
  `WorkspacePanel` 消费 pendingOpen + 选中引用、`Composer` 监听引用事件。
- 复用 F057 文件 API，无 daemon 契约变更。

## 非目标

- 普通正文（非 inline code）的路径识别；多 worktree 解析；跨仓库绝对路径。
- 语法高亮/diff 视图（F068/F069）。

## 验收标准

- [x] AC-1：inline code 文件引用渲染为按钮；点击打开右栏并定位行。
- [x] AC-2：diff block 提供「在 Workspace 打开」。
- [x] AC-3：预览选中文本可引用到 composer（`> path:line` + 引用块）。
- [x] AC-4：绝对路径仅当位于当前 thread projectPath 内时归一化为相对路径。
- [x] AC-5：路径不存在/不可读时 viewer 显示 typed 错误，不静默。
- [x] AC-6：390 可用；单测 + E2E 覆盖。

## AC-E2E（0021）

- B: n/a — web-only，无 daemon/协议变更。
- U: `packages/superagentteam-web/e2e/tests/f067-workspace-links.spec.ts`（消息
  inline ref → 右栏打开 README 并渲染 heading）。
- P: n/a — 无调度/写路径变更。

## 依赖

- F057 文件 API；F058 diff rich block；F065 右栏。

## 风险

- inline code 误识别：保守正则（必须带扩展名、无空格、非 URL）；普通正文不识别。
- 跨仓库绝对路径：仅 projectPath 前缀可归一化，其余忽略（诚实不打开）。
- 引用格式为纯文本（非结构化 attachment）；v2 可升级为 context attachment。
- inline code 误识别：IP（`192.168.1.1`）与版本串（`v1.2`）会命中文件引用正则
  变成死链（点击 404）；v2 改为「扩展名白名单 + 必须含子目录段」策略。
- CJK 前缀引用（`你好README.md`）不识别（与 mention 正则同类假阴性，无害）。

## 证据

- 单测：`workspace-events` 2 条；`markdown-content` 路径按钮；`composer` quote
  插入；`workspace-panel` pendingOpen；`rich-blocks-diff` 按钮事件。
- E2E：`f067-workspace-links.spec.ts` 通过（隔离 harness 3007/3016）。
- 视觉：`docs/design/F067/`（1440 引用插入、1440 diff 按钮、390 inline 打开）。

## 合入与部署

- PR #321 merged `8aaf32494`；reviewed HEAD `1f11af54e`；砚砚 approve（F060
  memo 不变量保持、路径 fail-closed、引用一致）；CI 5/5。
- 评审 P3 已修：`close()` 同时清 `pendingOpen`（跨 thread 不残留）。
- runtime 3005/3014 重新构建 web 并重启到 `8aaf32494`，health
  `runningRevision=8aaf32494`、3005 200。
