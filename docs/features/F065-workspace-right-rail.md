---
feature_ids: [superagentteam/F065]
related_features: [superagentteam/F037, superagentteam/F054, superagentteam/F055, superagentteam/F057, superagentteam/F058, superagentteam/F059]
title: "F065: Workspace 右侧栏 — Observability / Session chain / 文件统一入口"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：右侧栏弹出（弹出按钮），和 workspace 相关特性（Observability，Session chain，文件），在右侧栏展示，点击可进入相应页面"
---

# F065: Workspace 右侧栏

## Why

当前 Observability（modal dialog）、Sessions（modal dialog）、Workspace（内嵌
右侧面板）三个入口平铺在 thread 顶栏，各自独立，与 workspace 的层级关系不
清晰。operator 要求收拢为一个右侧栏：一个弹出按钮打开右侧栏，栏内展示三个
workspace 相关入口，点击进入对应内容。

## 用户结果

- thread 顶栏只保留一个右侧栏按钮；点击打开/收起右侧栏，`aria-expanded` 正确。
- 右侧栏顶部三个 tab：**文件 / Sessions / Observability**；默认文件。
- 文件：现有 `WorkspacePanel` 全部行为（文件树 + 预览 + 产物 + 轨迹）。
- Sessions：session chain（列表 / transcript / seal），原 modal 内容改为栏内展示。
- Observability：telemetry（health / traces / metrics / logs），原 modal 内容改为
  栏内展示。
- 390 移动端：右栏全屏覆盖（沿用 WorkspacePanel 现有移动端行为）。

## 范围

- web only：`AppShell` / `ThreadPage` / 新增 `RightRail` + 两个内容面板 +
  workspace store 扩展 + styles。
- 不改 daemon / API / 数据契约。

## 非目标

- 新增 telemetry / session / workspace 能力或改变数据语义。
- 右栏多开、拖拽、可停靠或用户自定义顺序。

## 验收标准

- [ ] AC-1：顶栏单按钮打开/关闭右栏，`aria-expanded`/`aria-label` 正确。
- [ ] AC-2：右栏三 tab 切换，文件默认；`role=tablist` 可键盘操作。
- [ ] AC-3：文件 tab 保留 `WorkspacePanel` 全部现有行为。
- [ ] AC-4：Sessions tab 提供 session chain / transcript / seal 全部现有行为。
- [ ] AC-5：Observability tab 提供 health / traces / metrics / logs 全部现有行为。
- [ ] AC-6：390 移动端全屏覆盖；Escape 关闭右栏。
- [ ] AC-7：e2e F054/F055 更新到新入口后全绿；F057/F058/F059 不改仍绿。

## AC-E2E（0021；新 feature 必填）

- B: `packages/superagentteam-web/e2e/tests/f054-sessions.spec.ts`、
  `f055-observability.spec.ts` 更新为「打开 Workspace → 切 tab」；
  `f057/f058/f059` 保持原入口断言。
- U: 新增 `packages/superagentteam-web/e2e/tests/f065-right-rail.spec.ts`：
  打开右栏 → 三 tab 切换 → 内容可见 → Escape 关闭。
- P: n/a — web-only UI，无 daemon/协议变更。

## Dependencies

- 无新依赖；复用 F054/F055/F057/F058/F059 已有 API 与组件。

## Risk

- modal → 栏内 panel 的 Escape/关闭语义变化：右栏统一 Escape 关闭，无
  backdrop；原 dialog 内容滚动容器需适配栏高。
- e2e 依赖旧按钮 label：仅 F054/F055 需更新；F057/F058/F059 用
  `打开 Workspace` + `aside[aria-label='Workspace']` 保持兼容。

## Open Questions

- 右栏是否随 thread 切换保持打开？v1：切换 thread 自动关闭，避免跨 thread
  内容错位；后续按 operator 反馈再调。

## 证据

- 实现：`components/layout/RightRail.tsx` + `RightRailButton.tsx`；`AppShell`
  顶栏三个入口收拢为单按钮；`ThreadPage` 渲染右栏；`WorkspacePanel` 复用为
  文件 section；`SessionChainDialog`/`ObservabilityDialog` 改为
  `SessionChainPanel`/`ObservabilityPanel`（无 backdrop），旧 Button 组件删除。
- 单测：web **185 passed / 38 files**（含新增 `right-rail.test.tsx` 3 条：
  默认文件 tab、三 section 切换、Escape 关闭）。
- E2E：全套 **14/14**（`e2e-browser` harness）；新增
  `f065-right-rail.spec.ts`；F054/F055 更新为「打开 Workspace → 切 tab」；
  F057/F058/F059 原入口断言不变仍绿。
- 视觉：`docs/design/F065/`（1440 三 section + 390 文件/Observability）；
  Observability 在 400px 栏内改为上下布局（trace list/detail 堆叠）。

## 设计稿（pencil）

- 导出稿：`docs/design/F065/exports/f065-design-files-1440.png`、
  `f065-design-sessions-1440.png`、`f065-design-observability-1440.png`、
  `f065-design-390.png`。设计要点：右栏 400px、顶部三 tab（文件 / Sessions /
  Observability）、文件 section 保留 Workspace 自身三 tab（文件/产物/轨迹）、
  Observability 在窄栏内上下堆叠、390 全屏覆盖。
- 源稿：pencil canvas `F065 · Workspace Right Rail · 1440` /
  `RightRail · Sessions` / `RightRail · Observability` /
  `F065 · Right Rail · 390`（pen.dev 云端文档；本地 `.pen` 需在 pen.dev
  Save As 到 `docs/design/F065/F065-right-rail.pen`）。

## 合入与部署

- PR #317 merged `f858baba9`（base `superagentteam-work`）；reviewed HEAD
  `0935761fb`；砚砚 approve（`1a444f42d` 的 approve 覆盖设计稿 docs delta）；
  CI 5/5（e2e-browser 1m3s 跑 14 条，build-check-test 3m2s）。
- runtime 3005/3014 重新构建 web dist 并重启到 `f858baba9`：health
  `runningRevision=f858baba9`、3005 200；实机确认右栏 `Workspace 侧栏` 三 tab
  切换（文件 / Sessions / Observability）与 Session chain 内容。
- 已知 nano：Escape 在 Sessions section 下由面板守卫（封存中不关栏），其余
  section 直接关栏；v2 统一语义。
