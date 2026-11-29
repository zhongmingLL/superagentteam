---
feature_ids: [superagentteam/F069]
related_features: [superagentteam/F058, superagentteam/F067]
title: "F069: Workspace diff 可视化（side-by-side / unified）"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：P1 第四项 workspace diff 可视化（对比 Clowder F063 Phase 2.3）"
---

# F069: Workspace diff 可视化

## Why

产物里的 diff 目前是纯文本着色（`+`/`-` 行），没有行号、hunk 结构与并排对比。
Clowder F063 Phase 2.3 提供文件级 diff 查看。本 feature 补 workspace 内的
side-by-side / unified diff viewer。

## 用户结果

- 产物 tab 的 diff（code artifact）以 DiffViewer 展示：hunk 头、旧/新行号、
  增删着色；默认 side-by-side，可切 unified。
- 390 自动折叠为 unified；无横向滚动。
- 解析失败（非 unified diff）回退纯文本，不丢内容。

## 范围

- web：`lib/diff-parse.ts`（unified diff 解析 + split 配对）、
  `components/workspace/DiffViewer.tsx`、ArtifactsPane code 详情接入、CSS。
- 无 daemon/API 变更。

## 非目标

- 文件系统真实 diff（git diff API）；语法高亮内嵌（F068 独立）。
- 图片/二进制 diff；三方合并视图。

## 验收标准

- [x] AC-1：解析多 hunk，行号/增删上下文正确；CRLF 归一。
- [x] AC-2：默认 side-by-side（配对 -/+ 行，context 两侧同显）。
- [x] AC-3：可切 unified（双行号 + sign + 文本）。
- [x] AC-4：390 自动 unified；非 diff 文本回退。
- [x] AC-5：单测 + E2E 覆盖。

## AC-E2E（0021）

- B: n/a — web-only。
- U: `packages/superagentteam-web/e2e/tests/f069-diff-viewer.spec.ts`
  （F058 diff artifact → split 列 → 切 unified）。
- P: n/a — 无调度/写路径变更。

## 风险

- split 配对是「连续 del 块 vs 连续 add 块按索引对齐」，不是语义 diff；
  复杂改写可能错位（可接受，Clowder 同级）。
- 390 手动点击 Side-by-side 仍可切回（媒体查询只在视口变化时强制 unified）；
  v2 可在窄屏隐藏该切换。

## 证据

- 单测：`diff-parse.test.ts` 3 条（多 hunk/CRLF+空/配对）、`diff-viewer.test.tsx`
  2 条（split/unified、fallback）；artifacts-pane 断言更新为 DiffViewer。
- E2E：`f069-diff-viewer.spec.ts` + `f058-artifacts` 更新后通过（harness）。
- 视觉：`docs/design/F069/`（1440 split、1440 unified、390 unified）。

## 合入与部署

- PR #325 merged `6dde874aa`；reviewed HEAD `ad353a3ce`；砚砚 approve（解析/
  行号推进/split 配对/390 行为逐项过，无 P1/P2）；CI 5/5。
- runtime 3005/3014 重建 web 并重启到 `6dde874aa`，health
  `runningRevision=6dde874aa`、3005 200。
