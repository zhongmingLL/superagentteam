---
feature_ids: [superagentteam/F144]
related_features: [superagentteam/F111, superagentteam/F107, superagentteam/F058, superagentteam/F121, superagentteam/F089, superagentteam/F093]
topics: [sop, workspace, ui, observability]
doc_kind: spec
status: in-progress
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：在 workspace 增加 SOP 页面，展示当前 thread SOP 轨迹图，先设计下，我需要 review → 看设计稿后「可以」。"
---

# F144: Workspace SOP 页面 — 当前 thread 的 SOP 轨迹图

> 设计稿：`docs/design/F144/sop-page-design.md` + `sop-page-mockup.html` + 2 张设计截图
> （真实数据：SuperFinaceTeam thread）；e2e 实现截图：`docs/design/F144/f144-sop-page-1440.png`。

## Why

- SOP trace（F111）现在只在「轨迹」面板以**逐轮** SOP 审计块呈现（每条 invocation 的 scope/role/stage/哈希）；
  要看一个 thread 的 SOP **整体走到哪、哪些 gate 签了、谁在哪些 stage 做了什么**，需要逐轮翻。
- `superagentteam_get_workflow_sop`（F107）能给 agent 读 workflow board，但 Hub 复用了它的读模型，
  一直没有一个面向 operator 的 SOP 页面。
- operator 要求：在 Workspace 增加 SOP 页面，展示当前 thread 的 SOP 轨迹图。

## What

1. **daemon 共享投影 + 只读 API**
   - 抽 `domains/sop-platform/workflow-sop-view.ts`：`buildWorkflowSopView({ thread, recentMessages, gateHistory, now })`
     供 A2A 工具 `superagentteam_get_workflow_sop` 与新的 web 路由共用（工具行为不变）。
   - `WorkflowSopView` 增量字段：`sop.roleAssignments`（role→agent）、`latestGates[].evidenceRefs`、
     `gateCounts`（全量 gate 决策计数，来自 `messages.listSopGates(threadId, 500)`）。
   - 新路由 `GET /api/threads/:threadId/workflow-sop`（owner-only：403 / 404；非 GET 不处理）。
   - 编译后的 SOP 定义（`gen:sop-definitions`）增 `stageLabels` / `roleLabels` / `gateStages`。
2. **web Workspace SOP 页面**
   - 新 surface `sop`（RightRail label「SOP」）+ Workspace Home 卡片「SOP」。
   - `SopPane`：
     - 绑定 header：`development@0.16.0` · status · revision · 刷新；角色指派 chips；当前 stage / baton / 关联 feature；
     - **SOP 轨迹图**：6 stage 纵向路径（当前/已过/未到）+ 每 stage 的 gate（最新决策 approved / changes_requested /
       blocked / 待签）+ 该 stage 的轮次聚合（role ×N）+ 签核历史计数；
     - **角色流转**：最近 20 轮（role 色点 / stageHint / 耗时 / tools / errors）→ 点轮次
       `openTrajectory(threadId, { invocationId })` 切「轨迹」并 focus；角色汇总 + degraded / truncated / 版本；
     - **健康**：4 项 checks、规则评估（F121 advisory：pass/violation/unknown + violations）、最近 review verdict。
   - 交互：点 gate → 展开详情（signer / exactRevision / evidenceRefs）+「查看签核消息」→ `?message=<id>`；
     stage 可折叠；刷新。
   - 状态：base-only → 空态；API 失败 → alert；加载中。
3. Tests + docs（本 feature doc、设计稿、BACKLOG、docs/README）。

## Acceptance Criteria

- [ ] AC-1：`GET /api/threads/:threadId/workflow-sop` 返回 `WorkflowSopView`（含 `roleAssignments` / `evidenceRefs` /
      `gateCounts`）；owner-only（403/404）；非 GET 不处理；与 `superagentteam_get_workflow_sop` 共用
      `buildWorkflowSopView`（现网工具契约不破坏；f107 测试仍绿）。
- [ ] AC-2：Workspace 新 surface「SOP」+ Workspace Home 卡片；`SopPane` 渲染绑定 header、6 stage 轨迹图（gate 决策 +
      stage 轮次 + 签核历史）、角色流转（最近 20 轮 + 汇总 + degraded/truncated）、健康（checks / 规则评估 / review）。
- [ ] AC-3：点轮次 → 切「轨迹」surface 并 focus 该 invocation；点 gate → 详情 + 查看签核消息；base-only 空态；
      API 失败 alert。
- [ ] AC-4：daemon `f144-workflow-sop-route.test.ts`、web `f144-sop-pane.test.tsx`、e2e `f144-sop-page.spec.ts`
      全绿；`npm run check` + `build:offline` 绿；非作者 exact-HEAD review。
- [ ] AC-5：部署后真实页面复验（生产 runtime 的 Workspace → SOP：真实 thread 的 stage/gate/轮次）+ 截图。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f144-workflow-sop-route.test.ts`
- U: `packages/superagentteam-web/test/f144-sop-pane.test.tsx`
- P: `packages/superagentteam-web/e2e/tests/f144-sop-page.spec.ts`

## Dependencies

- F111（SopTurnTrace / trajectory sopTrace）、F107（workflow board 读模型 / 4 项 checks / feature join）、
  F058/F059（thread-trajectory API）、F121（ruleEvaluation）、F089/F093（SOP binding / bulletin）。

## Risk

- 行为面：只读投影 + 新页面；不改绑定/签核/调度逻辑。
- 数据面：无 migration；只读 `messages` / `f018.db`。
- 安全面：路由按 `thread.createdBy === session.userId` 授权（同 trajectory 路由）；不返回他人 thread。
- 不可逆：无。

## Open Questions

- 无（设计 review 已确认：stage 按定义顺序；stageHint 如实展示；v1 latestGates 取最近 200 消息 + 全量 gateCounts；
  当前 stage 以 bulletin 为准）。
