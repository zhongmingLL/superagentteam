---
feature_ids: [superagentteam/F102]
related_features: [superagentteam/F097, superagentteam/F098, superagentteam/F095, superagentteam/F100]
topics: [task, execution-binding, handoff, ownership, wake, fence]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19「继续」— 按 docs/plans/0076-taskitem-v2-sequence.md 顺序做 F102（执行绑定 + 任务交接）。"
---

# F102: 执行绑定 + 任务交接 — TaskExecutionRef / ownerRevision / ordinary handoff

> **Status: implemented — PR #550 merged `9627aea45`（reviewed exact HEAD `9118ff07f`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `9627aea45`（bootSequence 269，migration 026 `task-execution-handoff` applied）。** — 依赖 F097（TaskItem v2 基础模型）、F098（契约任务）、F100（统一等待）；
> 系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/features/F097-taskitem-v2-model.md`、`docs/features/F098-contract-task.md`、
> `docs/features/F100-unified-await.md`、`docs/architecture/0005-thread-first-runtime.md`。

## Why

F097 把 Clowder `TaskItem` 的字段形状落进 SAT，但 F097 显式把执行绑定与交接留给后续：

- 任务只有 `ownerAgentId` + 全局 `revision`：没有**独立 owner 版本**，无法区分「负责人变更」与普通编辑，也无法给 stale turn 设围栏。
- 没有 **executionRef**：一个 turn 正在处理任务时，另一个同 owner 的 turn 或 operator 可以并发改 owner / 交接，任务被静默抢占；turn 结束后也没有「当前执行者」语义。
- 没有**任务交接**：`update_task ownerAgentId` 只改字段不唤醒新负责人；`post_message` 只是消息；没有 durable handoff 消息 + wake + 幂等锚点（`lastAppliedHandoffMessageRef`）。

## Goals

1. **执行绑定（executionRef）**：`kind=work` 任务由 owner agent 在当前 turn 创建、认领（`ownerAgentId=null` + `status=doing`）或更新时，绑定
   `TaskExecutionRef`（指向运行中的 SAT `TurnExecution`，不镜像运行时状态）；turn 进入终态时自动释放；stale 绑定在下一次变更时清除。
2. **负责人版本（ownerRevision / ownerChangedAt）**：`ownerRevision` 从 0 起，仅在 `ownerAgentId` 实际变化时 +1（认领 / 转派 / 释放 / 交接）；
   `ownerChangedAt` 记录最近一次负责人变更时间，用于围栏该时间之前启动的 turn。
3. **普通任务交接（handoff）**：`superagentteam_handoff_task` + REST `POST /api/threads/:id/tasks/:taskId/handoff`：
   `expectedOwnerRevision` CAS → 单事务内改 owner、`ownerRevision+1`、`ownerChangedAt`、`lastAppliedHandoffMessageRef=message:<id>`、
   清 `executionRef`、写 `[任务交接]` 线程消息（`extra.taskRef` + `extra.taskHandoff`）、`message_wake` 唤醒目标、`handoff` 任务事件。
4. **执行/交接围栏**：active execution 存在时，其他 turn 的 agent 更新、owner 变更、handoff 全部 409 `task_execution_active`；
   turn 启动时间 ≤ `ownerChangedAt` 且不是交接消息触发的 turn → 409 `task_assignment_changed`。
5. **Hub**：任务卡显示「执行中」chip、`交接` 表单（目标 agent / 备注 / 负责人版本 rN）、历史事件「交接 → <agent>」；
   全局 `/tasks` 显示「执行中」chip。

## Non-goals

- 不做跨 thread 派活 / `dispatchGate` / `detectedFeatureIds`（F103）。
- 不改 `post_message` / `cross_post_message` 的 action / lease 语义（F103 承接；F102 的 handoff 走同一条 message + queue 唤醒底座）。
- 不复制 Clowder 的 `TaskApprovedDelegate` / `approvedAnchor` / action-subject / `stopPrevious` provider 停止（SAT 无 delegates / action lease；
  SAT 的 turn 生命周期由 runtime 自己管理，`stopPrevious` 不在 v1）。
- 不做多 active execution 槽（v1 单槽，绑定当前 turn；turn 结束释放）。

## 数据模型（migration 026 `task-execution-handoff`）

```ts
// shared/types/task.ts
export interface TaskExecutionRef {
  turnExecutionId: string;      // SAT TurnExecution（Clowder invocationId 的适配）
  parentInvocationId: string;
  agentId: string;              // Clowder catId 的适配
  threadId: string;
  sourceMessageId: string | null;
}

export interface TaskHandoffRecord {  // MessageExtra.taskHandoff
  v: 1;
  taskId: string;
  fromAgentId: string | null;
  toAgentId: string;
  ownerRevision: number;
  messageRef: string;           // "message:<id>"
  at: number;
  note?: string;
}

interface TaskItem {
  ownerRevision?: number;                    // default 0; +1 only on owner change
  ownerChangedAt?: number;
  lastAppliedHandoffMessageRef?: string;
  executionRef?: TaskExecutionRef | null;
}
```

Migration 026：
- `tasks` ADD COLUMN `execution_ref_json` / `owner_revision`（default 0，CHECK ≥0）/ `owner_changed_at` / `last_applied_handoff_message_ref`；
- 重建 `task_events` 拓宽 `kind` CHECK 加入 `handoff`（SQLite 不能原地改 CHECK），保留全部事件行与索引；
- down：若存在 `handoff` 事件则 fail-closed；否则重建旧 CHECK 并 drop 列。

## 行为规则

### 执行绑定 / 释放

- **创建**：agent 创建 `kind=work` 任务且 `ownerAgentId === actor.agentId` → 绑定 `executionRef`（`sourceMessageId = triggerMessageId`）；
  未指定 owner（null）不绑定。
- **认领**：agent 在 `ownerAgentId=null` 的任务上 `status=doing`（未显式传 owner）→ owner=caller、`ownerRevision+1`、`ownerChangedAt=now`，并绑定 executionRef。
- **更新绑定**：owner agent 带该次 turn 的执行坐标更新自己的 `kind=work` 任务（非 done）→ 若当前无 active execution，绑定/刷新 executionRef；
  已是同一 turn → 保持；另一 running turn → 409 `task_execution_active`。
- **active 判定**：`executionInfo(turnExecutionId)`（runtime 注入 turns store 查询）；turn `status === "running"` 为 active；
  turn 终态/不存在为 stale（下一次变更清除 ref）。若未注入 `executionInfo`（纯单测直接构造 TaskService），保守视为 active。
- **释放**：`TurnExecutionStore.transitionTerminal` / `interruptRunningBefore` 在同一事务内通过 `onTerminal` hook 调用
  `TaskStore.releaseExecutionByTurn(turnExecutionId)` → 清空引用该 turn 的 `execution_ref_json`（不 bump revision/updatedAt）。
- **done**：任务进入 done（含 `close_contract`）时清空 `executionRef`。
- **围栏**：active execution 时：
  - 其他 agent / 同 owner 的另一 turn 更新 → 409 `task_execution_active`；operator 可改非 owner 字段，但不能改 owner / handoff；
  - 同一 execution 的更新允许；
  - 该时间之前启动的 turn（`startedAt <= ownerChangedAt` 且 `sourceMessageId !== 交接消息 id`）尝试绑定/更新 → 409 `task_assignment_changed`。

### 负责人版本

- `ownerRevision` 初始 0（存量行迁移后 0）；仅当 `ownerAgentId` 实际变化（认领 / 改派 / 释放 / handoff）时 +1，并写入 `ownerChangedAt=now`。
- `update_task ownerAgentId` 保留为记录型管理路径（不唤醒），但同样推进 `ownerRevision`/`ownerChangedAt` 并受 execution 围栏；
  `handoff_task` 是带消息 + 唤醒的交接路径。
- 任务事件 `claimed` / `reassigned` / `released` 的 detail 增加 `ownerRevision`。

### 交接（handoff）

- 输入：`{ taskId, toAgentId, expectedOwnerRevision, note? }`；仅 `kind=work`、非 done；owner agent 或 operator 可发起；目标必须是已注册且 enabled 的 agent，
  且不能等于当前 owner；`expectedOwnerRevision` 必须等于当前 `ownerRevision`（否则 409 `task_assignment_changed`）。
- active execution 存在 → 409 `task_execution_active`。
- 单事务效果：
  1. `ownerAgentId=toAgentId`、`ownerRevision+1`、`ownerChangedAt=now`、`lastAppliedHandoffMessageRef=message:<messageId>`、`executionRef=null`、revision+1；
  2. 任务事件 `handoff`（detail：from/to/ownerRevision/messageRef/note?）；
  3. 消息：`[任务交接] <title>` / 从→到 / taskId / ownerRevision / 背景 / 备注；`extra: { taskRef: { taskId }, taskHandoff }`；
  4. `message_wake` 队列项（target=toAgentId，execution a2aTriggerMessageId=messageId）；
  5. changeBus 发布 `tasks/messages/queue`。
- 目标 agent 被该交接消息唤醒后（`triggerMessageId === 交接 messageId`）的 turn 可绑定 executionRef（`sourceMessageId` = 交接消息 id）。
- 错误码：`task_not_owner`(403) / `task_closed`(409) / `task_execution_active`(409) / `task_assignment_changed`(409) / `invalid_input`(400)。

### UI

- 任务卡（TasksPane）：`执行中` chip（executionRef 存在时）；`交接` 按钮（work 且非 done）→ 内联表单（目标 agent 下拉排除当前 owner、
  备注、负责人版本 rN、确认交接）；历史事件「交接 → <agent>」。
- 全局 `/tasks`（TasksPage）：`执行中` chip（只读）。

## Acceptance Criteria

- [x] AC-1：migration 026 添加 execution_ref/owner_revision/owner_changed_at/last_applied_handoff_message_ref 并拓宽 task_events kind；存量行 ownerRevision=0；down/up 可回滚（有 handoff 事件时 down fail-closed）。
- [x] AC-2：agent 创建自有 work 任务绑定 executionRef；认领（owner→caller）推进 ownerRevision/ownerChangedAt 并绑定；未分配创建不绑定。
- [x] AC-3：active execution 围栏：其他 turn/其他 agent 更新、owner 变更、handoff 均 409 `task_execution_active`；同 turn 更新允许；operator 非 owner 字段允许；turn 终态自动释放并允许下一 turn 绑定。
- [x] AC-4：stale executionRef 在下一次变更时清除；`ownerChangedAt` 围栏拒绝在负责人变更前启动的 turn（`task_assignment_changed`），交接消息触发的 turn 例外。
- [x] AC-5：`handoff_task`（A2A）+ `POST .../handoff`（REST）单事务完成：owner+1、ownerRevision/ownerChangedAt、lastAppliedHandoffMessageRef、handoff message（extra.taskHandoff）、queue wake 目标、handoff 事件；CAS 冲突 409。
- [x] AC-6：权限与校验：非 owner agent 403、目标同 owner/disabled/不存在 400、done 409 task_closed、active execution 409、非 work 400。
- [x] AC-7：Hub 任务卡显示执行中 chip/交接表单/负责人版本/历史事件；全局页显示执行中 chip。
- [x] AC-8：daemon/web 测试 + e2e；文档与 BACKLOG 同步；既有 F095/F097/F099/F100/F101 行为不回归。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f102-task-handoff.test.ts`（9 用例：创建绑定、认领、fence/release、ownerRevision、handoff 消息+唤醒+事件、拒绝矩阵、目标 turn 绑定+stale fence、A2A surface、REST handoff）+ 既有 `f095`/`f097`/`f099`/`f100`/`f101`/`f018-db-migrations`/`f094`/`f018-r5-a-tool-bridge` 回归。
- U: delivered — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + `e2e/tests/f102-task-handoff.spec.ts`（执行中 chip、交接表单、owner 更新、全局 chip）。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖 F097（TaskItem v2）、F098（契约关闭路径）、F100（统一等待不变）。
- **迁移风险**：026 重建 `task_events`（保留行+索引）并 fail-closed down；已有迁移测试更新为 26。
- **执行围栏**：active execution 判断依赖 `TurnExecutionStore` 查询；runtime 接线；未接线的单测保守视为 active。
  turn 终态 hook 在 `TurnExecutionStore.transitionTerminal` / `interruptRunningBefore` 内与状态变更同事务执行。
- **handoff 幂等**：`expectedOwnerRevision` 严格 CAS（重复调用冲突而非重放）；`lastAppliedHandoffMessageRef` 记录已应用交接消息并用于绑定围栏。
- **回滚**：revert 提交 + migration 026 down（有 handoff 事件时需先处理事件，fail-closed 防止静默丢审计）。

## Implementation decisions（Open Questions 已定）

- **采用 Clowder ordinary handoff 的「消息内不可变请求」语义，但不复制两段式 prepare/apply**：SAT 的 `handoff_task` 在单事务内完成
  交接 message + owner 更新 + queue wake（无 legacy `handoffs` 表 / action lease 依赖）；`lastAppliedHandoffMessageRef` 作为已应用锚点与
  target turn 绑定校验（`sourceMessageId === 交接消息 id`）。
- **不采用 Clowder delegates / approvedAnchor / action-subject / stopPrevious**：SAT 无对应对象；跨 thread 与 action/lease 语义由 F103 承接。
- **执行绑定从「任意 owner 更新」而不仅 `status=doing`**：SAT 的 turn 可能只更新进度；owner 在其 turn 内更新自有 work 任务即绑定 executionRef，
  更贴合 SAT 多轮任务；未带执行坐标的内部调用（operator/REST）不绑定。
- **stale 处理双保险**：turn 终态 hook 主动清 ref；`executionInfo` 查询兜底（hook 漏掉也不会永久阻塞）。
- **`ownerRevision` 语义与 Clowder 对齐**：0 起步、仅 owner 变更 +1；`update_task` 记录型改派也推进版本；`handoff_task` 额外发消息唤醒。
- **UI 以任务卡内联表单为主**：不新增全局交接入口；全局页只读显示「执行中」。
