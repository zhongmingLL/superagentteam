---
feature_ids: [superagentteam/F104]
related_features: [superagentteam/F103, superagentteam/F102, superagentteam/F097, superagentteam/F095]
topics: [task, action-lease, custody, safe-wait, generation, dispatch]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-20
updated: 2026-12-22
source_decision: "operator 2026-12-20「按照你的建议调整实施」— F104 任务执行租约（同一主题同时只允许一个执行者；super agent 超级前台的球权账本基础）。"
---

# F104: 任务执行租约 — Action Lease（safe_wait / generation / replace / holder 执行绑定）

> **Status: implemented — PR #554 merged `4134a882f`（reviewed exact HEAD `724a70264`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `4134a882f`（bootSequence 273，migration 028 `task-action-lease` applied）。** — 依赖 F097（TaskItem v2）、F102（executionRef / ownerRevision / handoff）、
> F103（dispatch / dispatchGate）；实施计划：`docs/plans/0084-f104-action-lease.md`。
> **F104.2（2026-12-20，operator「F104.2」）：已合入 —— PR #558 merged `98d1a537c`；runtime 已部署 `98d1a537c`（bootSequence 277，migration 029 applied）；见文末 §F104.2。**
>
> **参考**：Clowder `ActionSuccessorLease`（`domains/ball-custody/action-successor-*`）——只复用契约语义与核心字段形状，
> 不搬 Redis/Lua 存储、standing/freshness/approval/recovery 子系统与 Ball Custody 8 态投影状态机。

## Why

F103 已让 `dispatch` 记录「派给了谁」，但没有「**同一主题同时只允许一个执行者**」的凭证：
两只猫从不同 thread 对同一 task 派活 → 两个 target 都被唤醒、重复动手；改派后旧 holder 的 turn 仍可能写任务；
超级前台（super agent）无法可靠回答「这颗球现在在谁手里、在等什么、下一步归谁」。

Clowder 用 `ActionSuccessorLease` 解决：identity `(subjectRef, actionFamily, successorSlot)` 唯一 active lease，
`generation` 版本、`safe_wait` 冲突、`replace` 改派、`terminalPredicate=task_done` 收口；SAT 在 SQLite + 单进程上
采用同一语义的轻量版。

## Goals

1. **唯一 active lease**：同 `(task:<id>, implement, implementer)` 同时只允许一条 `active` lease（DB 唯一部分索引）。
2. **dispatch 获取租约**：`post_message` / `cross_post_message` 的 `dispatch`（`action=implement`）在消息事务内
   acquire lease；已存在 active lease → **`safe_wait`**（返回现有 lease，不创建消息/不唤醒）；`dispatch.replace:{expectedGeneration}`
   显式改派（旧 lease `completed(replaced)` + 新 lease `generation+1` + 新派发消息 + 唤醒）；generation 不匹配 → `stale_generation`。
3. **holder 执行权**：active lease holder 获得被租任务的受限写权（status/why/title/进度/绑定 `executionRef`）——
   非 owner 的跨 thread holder 也能推进并标 `done`；不能改 owner（generic update 拒绝，改 owner 走 `handoff_task`）、不能删任务、不能关合同（关闭走 owner/operator）。
   owner/operator 原有权限保留；非 holder 非 owner 的 agent 更新 → 403 `lease_holder_mismatch`；被替换/已完成的旧 holder → 409 `lease_stale`。
4. **handoff 联动**：`handoff_task` 若存在 active lease，同事务把 lease 切到新 owner（`generation+1`，旧 holder stale）+ `lease_replaced` 事件；
   无 active lease 时行为不变（F102）。
5. **终止条件（v1 `task_done`）**：任务转 `done`（update / closeContract）同事务把 active lease 置 `completed`（outcome `task_done`）
   + `lease_completed` 事件；lease 与任务状态一致。
6. **可见性**：`TaskView.custody` 投影 + Hub 任务卡/全局页 custody chip + `task_events`（`lease_acquired`/`lease_replaced`/`lease_completed`）历史摘要。

## Non-goals

- 不搬 Clowder 的 `coordination` 代际、`proposedAction`/Approval Hub 审批（`assign_work`）、`parallel` 模式、`localReviewVerdict`。
- 不搬 Clowder 的 `standing`/`delegate`/`humanReassignmentEvidence`/`freshness` 校验体系；SAT v1 用任务 owner/operator 校验 + 简化的 holder 规则。
- 不搬 Ball Custody 8 态投影状态机（`new/active/blocked/parked/dead/void/zombie/resolved`）；只借「事件 + 投影」思想（`task_events` + `TaskView.custody`）。
- 不做 `pr_merged` / `ci_passed` / `test_passed` / `durable_verdict` 终止谓词（Clowder 当前可执行注册表也只有 `implement + task_done`）。
- 不做 `review`/`investigate` 的 lease（Clowder 直接可执行 action 只有 `implement`）；这两个 F103 action 保持消息元数据语义。
- 不做 return / release（v1 用 `replace` 改派闭环；F104.2 再补 holder 退回/释放）。
- 不做全局 Custody 页与 `list_custody` 工具（F104.2；v1 通过 `TaskView.custody` + `list_tasks` 可见）。

## 数据模型（migration 028 `task-action-lease`）

```ts
// shared/types/task.ts
export type ActionLeaseStatus = "active" | "completed" | "cancelled";
export type ActionLeaseOutcomeKind = "task_done" | "replaced" | "returned" | "cancelled";

export interface ActionLeaseOutcome {
  kind: ActionLeaseOutcomeKind;
  at: number;
  byAgentId?: string;
  replacedByLeaseId?: string;
  note?: string;
}

export interface ActionLease {
  leaseId: string;
  subjectRef: string;          // "task:<taskId>"
  actionFamily: "implement";
  successorSlot: "implementer";
  generation: number;          // 1, 2, 3…
  status: ActionLeaseStatus;
  holderAgentId: string;
  holderThreadId: string;
  dispatchMessageId: string;
  dispatchThreadId: string;
  terminalPredicate: { kind: "task_done" };
  outcome?: ActionLeaseOutcome;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface TaskCustodyView {
  leaseId: string;
  generation: number;
  status: ActionLeaseStatus;
  holderAgentId: string;
  holderThreadId: string;
  dispatchMessageId: string;
  dispatchThreadId: string;
  terminalPredicate: { kind: "task_done" };
  outcome?: ActionLeaseOutcome;
  updatedAt: number;
}

// TaskView 增：custody?: TaskCustodyView | null
// TaskEventKind 增：lease_acquired / lease_replaced / lease_completed
```

Migration 028：
- `action_leases` 表（STRICT）：`lease_id PK, subject_ref, action_family, successor_slot, generation>=1, status, holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id, terminal_predicate_json(object), outcome_json(object|null), created_at, updated_at, completed_at`；
- 唯一部分索引 `action_leases_active_identity ON action_leases(subject_ref, action_family, successor_slot) WHERE status='active'`；索引 `action_leases_subject(subject_ref, generation)`；
- 重建 `task_events` 拓宽 kind CHECK 加 `lease_acquired` / `lease_replaced` / `lease_completed`（保留行+索引；down 有 lease_* 事件时 fail-closed）。

## 行为规则

### dispatch 租约获取（`action=implement`）

- 输入：`post_message` / `cross_post_message` 的 `dispatch: { taskId, action?, replace?: { expectedGeneration } }`。
- 校验（沿用 F103 `validateTaskDispatch`）：任务在当前 thread、`kind=work`、非 done、owner/未分配、无其他 active execution；恰好 1 个 agent target。
- 无 active lease → 创建 `generation = (latest generation ?? 0) + 1`、`status=active`、holder=target、dispatch=messageId；`lease_acquired` 事件；消息 `extra.taskDispatch` 增 `leaseId`/`generation`；返回 `taskDispatch.lease`。
- 有 active lease：
  - 无 `replace` → **`safe_wait`**：返回 `{ outcome: "safe_wait", lease }`，**不创建消息、不入队、不唤醒、不改 gate**（同 holder 也 safe_wait；同 `piExtToolCallId` 重放走原 replay 路径）；
  - 有 `replace.expectedGeneration`：仅 owner/operator；`expectedGeneration !== active.generation` → `stale_generation`；匹配 → 旧 lease `completed`（outcome `replaced`、`replacedByLeaseId`）+ 新 lease `generation+1`、holder=新 target + `lease_replaced` 事件；正常派发消息 + 唤醒。
- `action=review|investigate`：保持 F103 消息元数据语义（不建 lease、不 safe_wait）。
- 同事务：lease insert/complete + 消息 + 队列 + F103 `recordCrossThreadDispatch`（cross_post 解 gate）+ tool-call claim。

### holder 写权 + executionRef

- active lease 存在时：
  - **holder**（`holderAgentId` 匹配，且 `execution.threadId === holderThreadId`）可 `update_task`：status / why / title / relatedFeatureId / wait / 进度；不能改 owner（→ 409 `task_lease_active`）、不能删除（→ 409 `task_lease_active`）。
  - **owner/operator** 保留写权；但 active lease 期间 owner 的更新**不绑定 executionRef**（执行权归 holder）。
  - 其他 agent → 403 `lease_holder_mismatch`。
  - 最后一次 lease 已非 active 且 actor 是其旧 holder → 409 `lease_stale`（除非 actor 是 owner/operator）。
- holder 在 turn 内更新任务时绑定 `executionRef`（沿用 F102：turn terminal 自动释放、active execution 围栏、ownerChangedAt fence）。
- 派发/改派清空任务现有 `executionRef`（球的执行权转移）。
- 未分配任务被 holder 认领（`status=doing` 无显式 owner）→ 允许 owner 设为 holder（`ownerRevision+1`）。

### 终止 + handoff

- 任务转 `done`（`update_task` / `closeContract`）→ 同事务 active lease → `completed`（outcome `task_done`）+ `lease_completed` 事件。
- `handoff_task` 且 active lease：同事务 owner 变更 + lease `completed(replaced)` + 新 lease `generation+1` holder=新 owner + `lease_replaced` 事件；无 active lease 时保持 F102 行为。

### UI

- 任务卡（TasksPane）：custody chip —— active `持球：B · gen 1`、completed todo `已收口：task_done`、replaced `已改派 → D · gen 2`；
  tooltip 显示 leaseId/dispatchMessageId。
- 全局 `/tasks`（TasksPage）：同样只读 custody chip。
- 历史时间线：`lease_acquired` / `lease_replaced` / `lease_completed` 摘要。

## Acceptance Criteria

- [x] AC-1：migration 028 建 `action_leases`（CHECK + 唯一 active 索引）+ 重建 `task_events` 含 3 个 lease kind；down/up 可回滚（有 lease_* 事件时 down fail-closed）。
- [x] AC-2：`dispatch`（implement）无 active lease 时创建 gen 1 lease + `lease_acquired` 事件；消息含 leaseId/generation；`TaskView.custody` 显示。
- [x] AC-3：已有 active lease 时新 dispatch → `safe_wait`（返回现有 lease、无消息/无唤醒/无 gate 变更）；同 holder 也 safe_wait；`dispatch.replace` CAS 成功改派（gen+1、`lease_replaced`）或 `stale_generation`。
- [x] AC-4：holder 可更新被租任务并绑定 executionRef（跨 thread）；非 holder 非 owner → `lease_holder_mismatch`；旧 holder → `lease_stale`；active lease 时 generic owner 变更 / delete → `task_lease_active`；owner 编辑不抢 executionRef。
- [x] AC-5：任务 done（update / closeContract）同事务完成 lease（`lease_completed`）；`handoff_task` 有 active lease 时转移 holder + gen+1（`lease_replaced`）。
- [x] AC-6：review/investigate dispatch 不建 lease；F103 dispatchGate 行为不回归。
- [x] AC-7：Hub 任务卡 + 全局页 custody chip + 历史 lease 事件摘要；daemon/web 测试 + e2e；既有 F095–F103 回归绿。
- [x] AC-8：A2A schema / guideline / L0 golden 更新（`dispatch.replace`、lease/safe_wait 说明）。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f104-action-lease.test.ts`（9 用例：acquire、safe_wait、replace/stale、holder 写权/executionRef、handoff、closeContract、review 无 lease、migration 028、A2A surface）+ 既有 F095–F103 / 迁移测试更新为 28。
- U: delivered — web unit（`tasks-pane.test.tsx` / `tasks-page.test.tsx`）+ `e2e/tests/f104-action-lease.spec.ts`。
- P: n/a — 不新增外部 provider 写入。

## Implementation decisions（operator 2026-12-20 已拍板）

- **holder 写权**：给持有 active lease 的 holder 受限写权，**实现为 executionRef 绑定**（对齐 Clowder 用 executionRef 授权跨 thread 目标的写法）；owner/operator 原有权限保留。
- **handoff 联动**：保留 SAT 统一模型——handoff 有 active lease 时同事务 gen+1 切到新 owner（Clowder 是两条互斥路径，无现成答案，此处为 SAT 适配）。
- **terminal predicate**：v1 只 `task_done`（与 Clowder 当前可执行注册表一致）。
- **actionFamily**：只 `implement` 建 lease（Clowder 直接可执行仅 implement+implementer）；review/investigate 保持消息元数据。
- **重复/重派**：Clowder 语义——同 dispatchId replay（tool-call 路径），不同 dispatchId（含同 holder）→ `safe_wait`；改派走 `dispatch.replace`。
- **事件载体**：`task_events` 新 kind（复用历史时间线/API）+ `action_leases` 当前/历史行；不建第二套事件表；全局 Custody 页留 F104.2。
- **replace 权限**：owner/operator（Clowder 的 issuer/standing/delegate 规则在 SAT 无对应体系，简化并在 spec 记录）。

---

## F104.2: holder return/release + 全局 Custody 页 + `list_custody`

> **Status: implemented — PR #558 merged `98d1a537c`（reviewed exact HEAD `2b6196958` + test-only `383139673`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `98d1a537c`（bootSequence 277，migration 029 `task-action-lease-return` applied）。** — F104 的第二个增量；实施计划
> `docs/plans/0086-f104.2-lease-return-custody.md`。

### Why

F104 只给了 owner/operator 的 `replace` 改派闭环：holder 接不动或不应由自己继续时
不能把球退回，也不能显式放手；operator / 超级前台也只能逐个 thread 看
`TaskView.custody`，没有「所有 open 球」的全局台面回答三问：
**谁持球 / 在等什么 / 下一步归谁**。

### What

1. **migration 029 `task-action-lease-return`**：
   - `action_leases` 加 `predecessor_agent_id` / `predecessor_thread_id`：dispatch /
     replace 记录派活者（caller），handoff 记录上一棒 owner；旧行从 dispatch 消息回填。
   - 索引 `action_leases_status_updated(status, updated_at)` 服务全局 custody 列表。
   - 重建 `task_events` 加 `lease_returned` / `lease_released`；down 有这两类事件时 fail-closed。
2. **return / release**（`TaskService.returnLease` / `releaseLease`）：
   - 权限：当前 active holder（thread 校验）或 operator；`expectedGeneration` CAS；
     他人 active execution 时 `task_execution_active`（本人 turn 允许）。
   - return 目标解析：`predecessor`（≠ 当前 holder、存在且 enabled）→ `task.ownerAgentId`
     → 上一代 holder → 无目标（unassigned）。
   - 有目标：旧 lease `completed(returned, returnedTo*)` + 新 lease `generation+1` active
     （holder=目标、predecessor=退回者）+ `[任务退回]` 消息 + wake 目标 + `lease_returned`。
   - 无目标：旧 lease `completed(returned)`、无新 lease（任务回到未持球）。
   - release：active lease → `cancelled` + outcome `cancelled` + `lease_released`；
     不建消息、不唤醒。
   - 两者都清除 `task.executionRef`（同事务）。
3. **A2A 工具**：`superagentteam_return_task`、`superagentteam_release_task`、
   `superagentteam_list_custody`（跨 thread、用户范围、默认 active；entry = `{ lease, task }`）。
4. **REST**：`GET /api/global-custody?status=active|closed|all&holderAgentId=&limit=`。
5. **Hub 全局 Custody 页** `/custody`：按「主体 / 持球 / 等待 / gen / 最近变化 / 下一步」列，
   active / closed / all + holder 筛选；点击跳回原 thread 任务面板；只读。
6. **P3 顺带修**：`update_task` tool description / guideline 限定 active lease 下的
   claim（仅 holder / owner）；同步 L0 `assets/l0/a2a.md` + f094 golden；同步 F105
   `superagentteam-task` skill/refs。

### Non-goals

- 不在 Hub 做 return/release/replace 操作按钮（操作归 agent 工具；operator 表单后续）。
- 不做 coordination / approval / parallel / 超时自动回收（nudge 已有）。
- 不改变 F104 的 dispatch safe_wait / replace / handoff / task_done 语义。

### Acceptance Criteria

- [x] AC-1：migration 029 建 predecessor 两列 + custody 索引 + `lease_returned` /
  `lease_released` 事件；up/down 可回滚（有对应事件时 down fail-closed）；旧 lease 回填不破坏。
- [x] AC-2：holder/operator `return` 按 predecessor → owner → 上一代 holder → unassigned
  解析目标；有目标生成 gen+1 active lease + `[任务退回]` 消息 + wake + `lease_returned`；
  无目标仅 completed(returned)；`expectedGeneration` 不符 → `lease_stale`；非 holder →
  `lease_holder_mismatch`；他人 active execution → `task_execution_active`。
- [x] AC-3：holder/operator `release` → lease `cancelled` + outcome `cancelled` +
  `lease_released`；无消息/唤醒；下一次 dispatch 正常取 gen+1。
- [x] AC-4：`superagentteam_list_custody` 与 `GET /api/global-custody` 支持
  active/closed/all + holderAgentId + limit；用户域（同 global-tasks）；返回 `{ entries, total }`。
- [x] AC-5：Hub `/custody` 页 + NavRail 入口：主体 / 持球 / 等待 / gen / 最近变化 / 下一步 +
  筛选 + 跳回 thread 任务面板 + 空状态；web unit + Playwright。
- [x] AC-6：`update_task` description/guideline/L0 golden 更新；F105 task skill/refs 同步
  return/release/list_custody；F104 回归（safe_wait/replace/handoff/done）绿。

### AC-E2E

- B: planned — `packages/superagentteam-daemon/test/f104.2-lease-return-custody.test.ts` +
  `f104-action-lease.test.ts` / `f018-db-migrations.test.ts` / `f018-r5-a-tool-bridge.test.ts` /
  `f094-prompt-assets.test.ts` 更新。
- U: planned — `packages/superagentteam-web/test/custody-page.test.tsx` +
  `packages/superagentteam-web/e2e/tests/f104.2-custody-page.spec.ts`。
- P: n/a — 不新增外部 provider 调用。

### Design decisions

1. **predecessor = 派活者**：dispatch / replace 的 caller；handoff 的上一棒 owner（actor）。
   return 默认退回派活者（超级前台可收回球）；持久化在 lease 上，不依赖消息仍存在。
2. **return 有目标 → 新 lease gen+1**：保持「同 task 同时只有 1 active」，新 holder 立刻有写权；
   无目标 → completed(returned) 无 active（unassigned）。
3. **release → status=`cancelled`**：明确「没有收口，只是放手」；与 completed 区分。
4. **`list_custody` 用户域**：同 `/api/global-tasks`（`threads.created_by = user`、未删除）；
   默认只返回 active。
5. **全局页只读**：操作走 agent 工具；operator 表单按钮留后续。

### Mobile drawer nav entry bugfix（2026-12-22）

- operator 反馈手机端找不到球权（Custody）页面：`/custody` 只加在桌面 NavRail，
  移动端 `ThreadSidebar` 抽屉导航缺少入口；同一处 Tasks 仍是 F027 的禁用占位（见 F095）。
- 修复：移动抽屉导航新增 `<Link to="/custody">`（active 由 pathname 派生），与 F095 一起
  将 7 个入口顺序对齐桌面 NavRail（Threads / Schedule / Needs Me / Tasks / Custody /
  Memory / Settings）；点击后调用 `onClose` 收起抽屉。
- 防回归与验证：`thread-sidebar.test.tsx` 覆盖 Custody link/active/onClose + 桌面/移动
  href 顺序 parity；`f104.2-custody-page.spec.ts` 新增 390px Playwright（抽屉横滑 → Custody
  → `/custody`）并留存 `docs/design/F104/f104-mobile-drawer-custody-390.png`；web 73 files /
  430 tests、定向 E2E 4 specs / 11 tests 全绿。
- 合入：PR #602 merged `c1fdfc792be5e729c1f261122e91e118cf4f00a7`（2026-12-22；砚砚
  review approve 无 P1/P2）；PR CI 7/7 run `50978611706` success；post-merge push CI
  `50979328167` success；runtime 部署 `c1fdfc792`（bootSequence 308，health ready，web 200，
  `--check-write` ok；备份 `f018.db.bak-f095-f104-runtime-20261222T0516Z`，integrity ok）。
