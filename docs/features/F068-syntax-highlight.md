---
feature_ids: [superagentteam/F068]
related_features: [superagentteam/F057, superagentteam/F065]
title: "F068: Workspace 代码语法高亮"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：P1 第三项 workspace 语法高亮（对比 Clowder F063 文件预览）"
---

# F068: Workspace 语法高亮

## Why

F057 的代码预览是纯文本 + 行号；读代码时缺少结构提示。Clowder F063 的
workspace 代码查看带语法高亮。本 feature 为常用语言补 token 高亮。

## 用户结果

- 代码/文本预览按扩展名自动识别语言并高亮（ts/tsx/js/jsx/json/css/html/xml/
  py/go/rs/sh/md/yaml/sql）。
- 行号、长文件截断、行定位高亮（F066/F067）语义不变。
- 深浅主题各有 token 配色。

## 范围

- web：`lib/syntax-highlight.ts`（highlight.js core + 12 语言按需注册）、
  WorkspacePanel text viewer 逐行高亮、global.css token 配色。
- 依赖：`highlight.js@10.7.3`（与根内已有版本一致，精确 pin）。
- 无 daemon/API 变更。

## 非目标

- Markdown 代码块高亮（消息渲染路径，独立评估）。
- 行级 diff 高亮（F069）；语言服务器/语义高亮。

## 验收标准

- [x] AC-1：常用扩展名映射到语言；未知扩展名走纯文本。
- [x] AC-2：高亮输出为转义后的 hljs span（无 XSS；`<img onerror>` 测试）。
- [x] AC-3：空行可渲染；高亮失败回退纯文本。
- [x] AC-4：行号/截断/行定位不变；390/深色可用。
- [x] AC-5：单测 + E2E 覆盖。

## AC-E2E（0021）

- B: n/a — web-only。
- U: `packages/superagentteam-web/e2e/tests/f068-syntax-highlight.spec.ts`
  （打开 app.ts → `.hljs-keyword` 可见且为 `export`）。
- P: n/a — 无调度/写路径变更。

## 风险

- 逐行高亮会丢失跨行上下文（多行注释/模板字符串按行处理），视觉可接受；
  记录为 v2（整块高亮 + 行号列）。
- 性能：单文件最多高亮前 1500 行（`MAX_HIGHLIGHT_LINES`），其余纯文本；
  4000 行渲染上限不变。
- 依赖新增：复用根内 highlight.js 10.7.3 精确版本，lockfile 更新。

## 证据

- 单测：`syntax-highlight.test.ts` 4 条（映射/高亮/空行/XSS 转义）；
  workspace-panel 代码渲染断言更新为高亮感知。
- E2E：`f068-syntax-highlight.spec.ts` 通过（隔离 harness 3007/3016）。
- 视觉：`docs/design/F068/`（1440 浅色、1440 深色、390）。

## 合入与部署

- PR #323 merged `a162d8f3c`；reviewed HEAD `8512d2f1b`；砚砚 approve（XSS 安全链
  完整、10.7.3 复用取舍接受、逐行高亮性能有界）；CI 5/5。
- runtime 3005/3014 重建 web 并重启到 `a162d8f3c`，health
  `runningRevision=a162d8f3c`、3005 200。
