---
title: "F125 实施计划 — SAT Mission Hub（项目/工作流总览看板）"
status: done
created: 2026-12-27
updated: 2026-12-27
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F125
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F106, superagentteam/F107, superagentteam/F110, superagentteam/F123]
---

# F125 实施计划 — SAT Mission Hub（项目/工作流总览看板）

来源：operator 2026-12-26「记个任务 把 mission hub 也实现下」、2026-12-27「先实现 SAT
Mission Hub」。目标与范围见 `docs/features/F125-mission-hub.md`。

Architecture cell: `hub-action-surface`（只读 Hub 投影；不新建表 / 不碰 legacy task-first）
Map delta: none（复用 threads / tasks / approvals / mentions / feature index 读模型）
Why: SAT 缺一个跨项目 / 跨 thread 的只读总览；Clowder Mission Hub 的 BacklogItem 数据面在
SAT 已冻结，因此按 thread-first 真相做只读投影。

## 关键契约

- `GET /api/mission-hub`（owner session）：`MissionHubView` =
  `summary` / `attention` / `projects` / `truncated` / `generatedAt`。
- 根集合：`ThreadStore.listWithReadState({createdBy: userId, limit: 100})`；
  `TaskService.listGlobal`（open / blocked 计数 + blocked Top 10）；
  `ApprovalService.listNeedsMe`（open Top 10）+ `approvals.summary` + `mentions.summary`；
  `readFeatureIndex(projectPath, {limit: 50})`；不读取其他用户 thread 内容。
- 项目分组：按 `thread.projectPath`；最多 20 个，按 `lastActiveAt` 降序。
- feature 关联：仅 `bulletin.featureId`（normalize 后）精确关联；linked feature 即使不在 top 50
  也按 `readFeatureIndex({featureId})` 补读；不按标题猜。
- workflow thread 投影字段：stage / batonHolder / nextSkill / checks（materialize）/ featureId /
  lastActiveAt / unreadCount；无 binding 的 thread 只进 recentThreads。
- `MissionHubView` additive 到 shared types；无 migration / 新表 / 写路由。

## 工作单元

### W1 — shared DTO + daemon 读模型
- 新增 `packages/superagentteam-shared/src/types/mission-hub.ts` + `types/index.ts` 导出：
  `MissionHubView` / `MissionHubSummary` / `MissionHubProject` / `MissionHubFeature` /
  `MissionHubWorkflowThread` / `MissionHubThreadSummary` / `MissionHubApprovalItem` /
  `MissionHubTaskItem`。
- 新增 `packages/superagentteam-daemon/src/domains/mission-hub/overview.ts`：
  `buildMissionHubView(deps, userId)`（deps = threads / tasks / approvals / mentions / clock / limits）。
- 新增 `packages/superagentteam-daemon/src/domains/mission-hub/features.ts`：
  `readProjectFeatures`（feature index 读取、linked feature 回填、状态分桶、featureError 降级）。
- 新增 `packages/superagentteam-daemon/src/api/routes/mission-hub.ts`：
  `GET /api/mission-hub` → owner session → `buildMissionHubView`；注册到 `api/browser.ts`。
- 验证：`packages/superagentteam-daemon/test/f125-mission-hub.test.ts`（RED → GREEN）：
  owner 隔离 / 项目分组与排序 / feature join + linked feature 补读 / featureError 降级 /
  attention 与 summary / bounds + truncated / 空数据 / 无 active binding。

### W2 — Web Mission Hub 页面
- `packages/superagentteam-web/src/domains/mission-hub/{api,store}.ts`（或沿用 MemoryPage 的
  api + store 结构）。
- `packages/superagentteam-web/src/app/MissionHubPage.tsx` +
  `components/mission-hub/*`（summary strip / attention / project tabs / feature list /
  workflow list），遵守现有 `st-*` 样式与 token；1440 / 390 / 浅色 / 深色。
- `App.tsx` 路由 `/mission-hub`；`AppShell` standalone；`NavRail` + `ThreadSidebar` 入口；
  `Icon` 增加 `mission` 图标。
- 验证：`packages/superagentteam-web/test/mission-hub-page.test.tsx`（loading / full / 空 /
  featureError / 项目切换 / feature 展开 / attention 空态）；web 全量 + typecheck。

### W3 — 文档与收口
- 更新 `docs/reuse/hub-action-surface.md`（Mission Hub 只读投影落点）与 `docs/reuse/REUSE-MATRIX.md`
  备注；BACKLOG F125 / docs README；feature doc 实现记录 / 验证 / closeout。
- 验证：daemon targeted/full、`npm run test:scripts`、`npm run check`、`build:offline`、doc checks；
  真机 `GET /api/mission-hub` 200 + `/mission-hub` 页面（1440/390、浅/深）截图；非作者 review；
  merge → post-merge CI → runtime deploy → closeout。

## 状态

- W1 / W2：完成（daemon 5 tests、web 5 tests、web 全量 435、daemon 全量 1199、`npm run check`、
  `build:offline`、隔离 demo 栈真机 1440/390/深色）。
- W3：完成 — 砚砚 exact-HEAD approve（`b3c87a395e22d`），PR #624 merged
  `95c470226c8c`；PR CI `52050773048` + post-merge CI `52051199035` 7/7 绿；runtime 部署
  `95c470226c`（bootSequence 322，health / check-write / live `/api/mission-hub` 200 + live
  `/mission-hub` DOM 验证）；F125 feature doc / plan / BACKLOG / docs README / reuse card /
  closeout 已更新；F125 工位已释放。
