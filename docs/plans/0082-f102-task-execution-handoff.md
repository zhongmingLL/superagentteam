---
title: "F102 implementation plan — 执行绑定 + 任务交接（executionRef / ownerRevision / ordinary handoff）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F102
related_features: [superagentteam/F097, superagentteam/F098, superagentteam/F100, superagentteam/F095]
---

# F102 implementation plan

落地 `docs/features/F102-execution-handoff.md`：在 F097 的 TaskItem v2 上补执行绑定与同 thread 普通任务交接。
**migration 026 `task-execution-handoff`**（tasks 加 4 列 + 重建 `task_events` 拓宽 `handoff` kind）。

## 1. 开工决定

- **TaskExecutionRef（SAT 适配）**：`{ turnExecutionId, parentInvocationId, agentId, threadId, sourceMessageId }`；Clowder
  `invocationId/catId` → SAT `turnExecutionId/agentId`；仅 `kind=work` 使用。
- **绑定时机**：agent 创建自有 work 任务 / 认领（owner null → doing）/ owner 在 turn 内更新自有 work 任务（非 done）；
  未带执行坐标的 operator/REST 调用不绑定。
- **释放**：`TurnExecutionStore` 新增可选 `onTerminal` hook（`transitionTerminal` + `interruptRunningBefore` 同事务调用），
  runtime 接线到 `TaskStore.releaseExecutionByTurn`；`TaskService` 另用 `executionInfo` 查询兜底 stale 判定。
- **围栏**：active execution（turn running）阻止其他 turn 更新 / owner 变更 / handoff（409 `task_execution_active`）；
  `ownerChangedAt` 围栏拒绝在变更前启动的 turn（409 `task_assignment_changed`，交接消息 turn 例外）。
- **ownerRevision**：0 起步，仅 `ownerAgentId` 变化 +1 + `ownerChangedAt`；claim/reassign/release/handoff 共用；事件 detail 带 ownerRevision。
- **handoff**：adopt Clowder 消息内不可变请求语义，但单事务完成（无两步 prepare/apply、无 delegates/approvedAnchor/action lease）：
  `handoff_task` / `POST .../handoff` → CAS `expectedOwnerRevision` → owner/ownerRevision/ownerChangedAt/lastAppliedHandoffMessageRef/清 executionRef
  → `[任务交接]` 消息（`extra.taskRef`+`extra.taskHandoff`）+ `message_wake` + `handoff` 事件。
- **UI**：任务卡「执行中」chip + `交接` 内联表单（目标/备注/负责人版本）+ 历史「交接 → agent」；全局页「执行中」chip。

## 2. Work units

- **W1 shared**（`types/task.ts`、`types/message.ts`）：`TaskExecutionRef`、`TaskHandoffRecord`、TaskItem 四字段、`TaskEventKind += handoff`、
  `MessageExtra.taskHandoff`。
- **W2 migration 026 + store**（`migrations/026-task-execution-handoff.ts`、`migrations/index.ts`、`tasks/store.ts`）：
  tasks 4 列；重建 `task_events`（handoff kind，行+索引保留；down fail-closed）；store 读写/`releaseExecutionByTurn`。
- **W3 execution lifecycle**（`turns/store.ts`、`tasks/service.ts`、`app/a2a-runtime.ts`）：
  `TurnExecutionStore.onTerminal`；`TaskStore.releaseExecutionByTurn`；`TaskService.executionInfo` 查询；绑定/围栏/释放/ownerRevision 逻辑。
- **W4 handoff**（`tasks/service.ts`、`a2a/tools/{tool-service,control,tool-surface}.ts`、`api/routes/tasks.ts`、`tasks/index.ts`）：
  `handoff()` 单事务；A2A `superagentteam_handoff_task`；REST `POST .../handoff`；执行坐标（`callerParentInvocationId`）注入。
- **W5 Web**（`domains/tasks/{api,store,labels}.ts`、`components/tasks/TasksPane.tsx`、`app/TasksPage.tsx`）：
  handoff API/store；执行中 chip；交接内联表单；事件 summary；全局页 chip。
- **W6 文档 / 测试**：F102 spec、本 plan、BACKLOG、README、report；`f102-task-handoff.test.ts`（9 用例）；迁移/提示词既有测试更新；
  web unit + `f102-task-handoff.spec.ts`。

## 3. Verification

- 定向 daemon：`f102-task-handoff f101-pr-tracking f100-unified-await f099-issue-tracking f098-contract-task f097-taskitem-v2 f096-pr-tracking f095-task-* f018-db-migrations f094-prompt-assets f025-tool-schema f093-agent-roster f018-r5-a-tool-bridge`
- 全量 daemon（先 `build:offline`）
- web unit + `tsc -p tsconfig.json --noEmit`
- Playwright：`f102-task-handoff.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、`git diff --check`

## 4. Rollback

- migration 026 down：删除 tasks 4 列并重建 `task_events` 旧 CHECK；存在 `handoff` 事件时 fail-closed（需先处置事件，避免静默丢审计）。
- 回滚 = revert F102 commit；旧代码忽略新列（JSON 字段为 additive）。

## 5. Outcome

- 实现完成（W1–W6）；验证记录见 `docs/reports/2026-12-19-f102-task-handoff.md`。
- PR #550 merged `9627aea45`（reviewed exact HEAD `9118ff07f`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `b2c5cee4c` 与 PR head tree 一致）；post-merge push CI `50486845748` success；runtime 已部署 `9627aea45`（bootSequence 269，migration 026 `task-execution-handoff` applied，部署前备份 `f018.db.bak-f102-runtime-20261219T1223Z`）。
