---
feature_ids: [superagentteam/F139]
related_features: [superagentteam/F137, superagentteam/F113]
topics: [workspace, right-rail, changes, git, fix]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：SuperFinaceTeam 开发 · 三期 thread 的 Workspace 变更 / Git 仍显示「Workspace API 不可用」。"
---

# F139: fix — RightRail 变更/Git 面板未接 workspaceApi（ThreadPage 漏传 prop）

> **Status: implemented — PR #667 merged `950091b93`（reviewed exact HEAD `c5b8d36871`，砚砚
> approve，P1/P2 零）；PR CI run `53103538559` 7/7 绿、post-merge CI run `53103894846` success；
> runtime 部署 `950091b93`（boot 366，health ready / check-write ok）；真实页面实测
> 三期 thread：变更「工作区干净，没有未提交的变更。」、Git 分支 `main` + 最近提交 30 条
> （F020 提交可见），「Workspace API 不可用」消失。**

## Why

- operator 截图（SuperFinaceTeam 开发 · 三期 thread）：Workspace 的「变更」「Git」面板显示
  **「Workspace API 不可用」**（Git 显示「最近提交 (0)」）；「产物」显示「还没有当前会话产物」。
- 根因：F137 把 `ChangesPane` / `GitPane` 接进 `RightRail`，但 `RightRail` 的 `workspaceApi`
  是可选 prop，而 `ThreadPage` 渲染 `<RightRail>` 时只传了 `trajectoryApi`，**没有传
  `workspaceApi`**。`ChangesPane` / `GitPane` 在 `api` 为空时直接报「Workspace API 不可用」
  （与兄弟面板不一致：WorkspacePanel / ArtifactsPane / TrajectoryPane / SessionChainPanel /
  ObservabilityPanel 都默认回落各自真实 api）。
- 为什么 F137 没发现：组件测试（`workspace-git-panes.test.tsx`）是**显式传 api** 渲染面板、
  `right-rail.test.tsx` 也显式传 `workspaceApi`；真实入口验证只打了 `/api/workspace/*` API
  （curl），没有走 `ThreadPage → RightRail → ChangesPane/GitPane` 的 Web 接线。
- 说明：「产物」空是真实数据（三期 thread 0 rich block / 0 `pr_tracking` 任务），
  `/api/thread-artifacts` 200 → `artifacts: []`，不是本 fix 目标。

## What

1. `ThreadPage.tsx`：`<RightRail ... workspaceApi={workspaceApi}>` 显式接线。
2. `ChangesPane` / `GitPane`：`api = workspaceApi` 默认值（与兄弟面板一致）；保留请求失败
   的错误展示，移除「api 缺失 → Workspace API 不可用」分支。
3. 回归测试：`ThreadPage → RightRail → ChangesPane/GitPane` 真实接线（spy 真实 `workspaceApi`），
   以及面板无 prop 时默认回落真实 api。

## Acceptance Criteria

- [x] AC-1：ThreadPage 打开的 RightRail「变更」面调用 `workspaceApi.diff`，不再出现
      「Workspace API 不可用」；空变更显示「工作区干净，没有未提交的变更。」。
- [x] AC-2：ThreadPage 打开的 RightRail「Git」面调用 `workspaceApi.gitStatus/gitLog`
      （mock commit 可见），不再出现「Workspace API 不可用」。
- [x] AC-3：`ChangesPane` / `GitPane` 未传 `api` 时回落真实 `workspaceApi`（与兄弟面板一致）；
      显式传 mock 时仍用 mock（既有 `workspace-git-panes` 测试绿）。
- [x] AC-4：web / daemon 测试 + `npm run check` + `build:offline` 绿；非作者 review；
      runtime 部署后真实页面实测（变更 / Git 显示真实数据）。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — web 回归测试覆盖（无 daemon 变更）。
- U: `packages/superagentteam-web/test/f139-rightrail-workspace-wiring.test.tsx`
- P: n/a — 部署后用运行中的页面实测（另记为验证证据）。

## Dependencies

- F137（ChangesPane / GitPane / RightRail 接入）
- F113（workspaceApi）

## Risk

- 行为面：Web 面板接线修复；RED 回归测试覆盖 `ThreadPage` 真实渲染路径。
- 数据面：无。
- 安全面：无。
- 契约面：无（只改 Web 组件默认值/接线）。
- 不可逆：无。

## Open Questions

- 无（operator 已报障，根因明确，直接修）。

## 实现与验证（本地）

- 代码：`packages/superagentteam-web/src/app/ThreadPage.tsx`（`<RightRail workspaceApi={workspaceApi}>`）、
  `ChangesPane.tsx` / `GitPane.tsx`（`api = workspaceApi` 默认值，移除 api 缺失错误分支）。
- TDD：`f139-rightrail-workspace-wiring.test.tsx` RED（3 failed）→ GREEN 3/3；
  `workspace-git-panes` + `right-rail` + `f139` = 3 files / 14 tests passed。
- web 全量：460 passed；`npm run build:offline` exit 0；`npm run check` exit 0
  （biome 触碰的 6 个无关文件已恢复，PR 聚焦 3 src + 1 test + docs）。

## 合入与部署

- PR #667 merged `950091b9336a9e1a20d5063efe449fd9631dcd72`（reviewed exact HEAD
  `c5b8d36871f267535553e3af757a8f75ac4f65d6`，砚砚 approve，P1/P2 零，2 条 P3 放行）。
- PR CI run `53103538559` 7/7 全绿（中途 verify 的 E2E trigger guard 因 PR body 缺
  `E2E-U:` 声明失败一次 → 补声明后 close+reopen 触发新 run → 全绿）；post-merge CI run
  `53103894846` success。
- runtime 部署 `950091b93`（boot 366，health ready / check-write ok）；Playwright 真实打开
  `thread:dfa01d143120999138f72da01f244b73`（三期）→ 打开 Workspace → 变更面
  「工作区干净，没有未提交的变更。」；Git 面分支 `main`、工作区干净、最近提交 30 条
  （`8f49f57` F020 truth sync 等）→ 无「Workspace API 不可用」；截图 `f139-live-git-pane.png`。
