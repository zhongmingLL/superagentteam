---
feature_ids: [superagentteam/F103]
related_features: [superagentteam/F097, superagentteam/F102, superagentteam/F095, superagentteam/F089]
topics: [task, dispatch-gate, cross-thread, dispatch, feature-scope]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19「继续」— 按 docs/plans/0076-taskitem-v2-sequence.md 顺序做 F103（跨 thread 派活 + dispatchGate）。"
---

# F103: 跨 thread 派活 + dispatchGate — `detectedFeatureIds` / `dispatchGate` / task-linked dispatch

> **Status: implemented — PR #552 merged `4483a4bf9`（reviewed exact HEAD `94afdc2e4`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `4483a4bf9`（bootSequence 271，migration 027 `task-dispatch-gate` applied）。** — 依赖 F097（TaskItem v2）、F102（执行绑定 + 交接）；
> 系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`；实施计划：`docs/plans/0083-f103-cross-thread-dispatch.md`。
>
> **Mandatory pre-read：** `docs/features/F097-taskitem-v2-model.md`、`docs/features/F102-execution-handoff.md`、
> `docs/architecture/0005-thread-first-runtime.md`、`docs/architecture/0007-a2a-runtime-chain.md`。

## Why

F102 把「同 thread 任务交接」补齐了，但跨 thread 的发现仍然会卡在本地 TODO：

- 猫在 thread A 的本地任务里记下另一个 feature（例如 F073）的 bug，却没有任何机制提醒它**投递到归口 thread**；
  信息滞留本地，归口 thread 永远不知道。
- 跨 thread 的「派活」目前只有普通 `cross_post_message`：可以带一条消息 + 唤醒目标 agent，但**没有任务上下文**，
  也没有把「已派发」记回源任务，后续无法审计「这件事到底有没有派给归口」。
- Clowder F193 Phase E 的 `detectedFeatureIds` + `dispatchGate` 把隐性跳过变成显性决策；SAT 的 TaskItem v1/v2
  一直明确把这两个字段留到 F103（`docs/plans/0076-taskitem-v2-sequence.md` 第 7 项）。

## Goals

1. **feature 自动检测（`detectedFeatureIds`）**：创建 work 任务时自动从 `title + why` 抽取 `Fxxx`（大小写不敏感；
   SAT 规范化为 3 位补零，如 `F97` → `F097`），去重排序后入库；`relatedFeatureId` 也参与外部 feature 集合。
2. **dispatchGate（Clowder F193-E1 语义）**：任务引用了**当前 feature 范围之外**的 F 号时，必须显式选择：
   - `dispatched`：已跨 thread 投递/派活（带 `dispatchedThreadId` + `dispatchedMessageId`，**server 校验真实跨 thread 消息**）；
   - `not_dispatched`：明确不投递（必须写 `reason`）；
   - 省略时由 agent 创建的任务落 `missing` + `suggestedAction`，A2A 结果附 `dispatchGateWarning` 提醒；
     之后用 `update_task dispatchGate` 解法。`create_task` 支持可选 `currentFeatureId` 用于判定「是否外部」。
3. **跨 thread 派活（task-linked dispatch）**：`superagentteam_cross_post_message` / `superagentteam_post_message`
   支持可选 `dispatch: { taskId, action? }`：
   - 校验源任务（当前 thread 的 `kind=work`、非 done、owner/未分配、无其他 active execution）且必须恰好 1 个 target agent；
   - 生成 `[任务派发]` 自足消息（带 `extra.taskRef` + `extra.taskDispatch`）并照常入队唤醒目标；
   - `cross_post_message` 的 dispatch 在**同一事务**内把源任务的 `dispatchGate` 置为 `dispatched`（`source: "cross_post"`）
     并记 `dispatch_gate` 审计事件；`post_message`（同 thread）只发 task-linked 派发消息，不改 gate。
4. **server 侧证据校验（SAT 强化）**：`dispatchGate.status="dispatched"` 不由调用方自报即信——
   校验 `dispatchedMessageId` 真实存在于 `dispatchedThreadId`、是 caller（或 operator）从当前 thread cross-post 的消息
   （`extra.crossPost.sourceThreadId === task.threadId`）、非 `task.threadId`、且若该消息是 task dispatch 则 `taskId` 必须一致；
   伪造证据 400 `dispatch_evidence_invalid`。
5. **Hub 可见**：任务卡 + 全局 `/tasks` 显示 dispatch gate chip（待派发 / 已派发 / 未派发）；任务历史显示 `dispatch_gate` 事件。

## Non-goals

- **不引入独立 action lease / custody / coordination generation 表**：SAT 单用户、任务为 tracking record；
  同一工具调用的幂等已由 `piExtToolCallId` claim 覆盖，任务 `dispatchGate` 是派发状态的单一真相源（见 Implementation decisions）。
- 不做跨 thread 任务搬迁/共享（任务仍 thread-scoped；目标 thread 的 agent 自行决定是否在本地建任务跟踪）。
- 不做 feature → owning thread 的自动解析（SAT 无 feat_index 服务）；`suggestedAction` 只给 featureId 与理由。
- 不改 F102 同 thread 交接语义（`handoff_task` 仍是唯一改 owner 的路径）；同 thread `post_message + dispatch` 不改 owner。
- 不做 `probe` / `resolveMode` / `deploymentWait` / `pluginWait` / `sourceSummaryId`（未排期）。

## 数据模型（migration 027 `task-dispatch-gate`）

```ts
// shared/types/task.ts（或 dispatch.ts）
export type DispatchGateStatus = "missing" | "dispatched" | "not_dispatched";

export interface SuggestedCrossPostAction {
  type: "cross_post";
  featureId?: string;
  reason?: string;
  source: "dispatch_gate";
}

export interface DispatchGateState {
  status: DispatchGateStatus;
  dispatchedThreadId?: string;
  dispatchedMessageId?: string;
  reason?: string;
  suggestedAction?: SuggestedCrossPostAction;
  decidedAt?: number;
}

export type TaskDispatchAction = "implement" | "review" | "investigate";

export interface TaskDispatchRecord {   // MessageExtra.taskDispatch
  v: 1;
  taskId: string;
  action: TaskDispatchAction;
  sourceThreadId: string;
  requestedByAgentId: string;
  messageRef: string;                   // "message:<id>"
  at: number;
}

interface TaskItem {
  detectedFeatureIds?: string[];        // F103: auto-extracted from title + why
  dispatchGate?: DispatchGateState;     // F103: present when external F-IDs detected
}
```

Migration 027 `task-dispatch-gate`：
- `tasks` ADD COLUMN `detected_feature_ids_json`（JSON array CHECK）/ `dispatch_gate_json`（JSON object CHECK）；
- 重建 `task_events` 拓宽 `kind` CHECK 含 `dispatch_gate`（保留全部事件行与索引）；
- down：存在 `dispatch_gate` 事件时 fail-closed；否则重建旧 CHECK 并 drop 两列。

## 行为规则

### feature 检测与 gate 计算

- **抽取**（shared `extractFeatureIds`）：`/\b[Ff](\d{2,4})\b/g`；数字 < 1000 补足 3 位（`F97` → `F097`、`F1` 不匹配、`F103` 保持、`F1234` 保持）；
  去重、字典序排序。`relatedFeatureId` 参与比较时按同一规则规范化。
- **创建（`kind=work`，普通 + 契约）**：
  - `detectedFeatureIds = extractFeatureIds(title + " " + why)`（非空才落库）；
  - `allFeatureIds = unique([canonical(relatedFeatureId), ...detectedFeatureIds])`；
  - `externalFeatureIds = allFeatureIds.filter(id => id !== canonical(currentFeatureId))`；`currentFeatureId` 省略 → 全部视为外部；
  - 外部非空时：显式 `dispatchGate` → 校验/验真后落库（`decidedAt=now`）；否则若为 agent 创建 → 落 `missing` + `suggestedAction`；
    operator/REST 创建不自动落 `missing`（可显式传 `dispatchGate`）。
- **创建响应**：A2A `superagentteam_create_task` 在 `dispatchGate.status === "missing"` 时返回 `dispatchGateWarning`（含解法提示）。
- **更新（`superagentteam_update_task` / REST PATCH）**：接受 `dispatchGate` patch（`dispatched` 需两个 id；`not_dispatched` 需 reason）；
  `missing` 不允许由调用方写入。`dispatched` 必须通过证据校验（见 Goals #4）。发生变更记 `dispatch_gate` 事件。
- **`track_pr` / `track_issue` / `close_contract` 等路径不自动计算 gate**；`detectedFeatureIds` 仍可落库（信息性）。

### 跨 thread 派活（`dispatch` 参数）

输入：`post_message` / `cross_post_message` 增可选 `dispatch: { taskId, action?: "implement"|"review"|"investigate" }`（默认 `implement`）。

- **校验**（在消息 admission 之前；错误码沿用 TaskError）：
  - `taskId` 必填；源任务必须属于 caller 当前 thread（否则 `task_not_found`）；`kind=work`（否则 400）；非 done（409 `task_closed`）；
  - caller 是该任务 owner，或任务未分配（否则 403 `task_not_owner`）；
  - 若有 active execution 且不是 caller 本 turn → 409 `task_execution_active`；
  - 必须恰好 1 个 target agent（`cross_post_message` 本就 ≤1；`post_message` dispatch 要求 1 个 target）。
- **消息**：正文前缀 `[任务派发] <title>` + 任务 id / 来源 thread / 动作 / 发起 agent / why 摘要，再接调用方 `bodyMd`；
  `extra.taskRef = { taskId }`、`extra.taskDispatch = TaskDispatchRecord`；`cross_post_message` 同时保留 `extra.crossPost`。
- **cross_post + dispatch**：同一事务内把源任务 `dispatchGate` 置为 `{ status:"dispatched", dispatchedThreadId, dispatchedMessageId, decidedAt }`
  （无 gate 时也记事件），追加 `dispatch_gate` 事件（detail: from/to/dispatchedThreadId/dispatchedMessageId/source:"cross_post"），
  `changeBus` 同时通知源 thread 的 tasks；响应附 `taskDispatch`。
- **post_message + dispatch**：同 thread 派发消息 + 唤醒目标；不改 `ownerRevision` / `dispatchGate`（改 owner 用 `handoff_task`）。
- **幂等**：`computeA2AToolIntentHash` 纳入 `dispatch`；相同 `piExtToolCallId` 重放返回同一消息与 `taskDispatch`。

### UI

- 任务卡（TasksPane）：`dispatchGate` chip —— `missing` →「待派发」（title 显示 suggestedAction 原因）、`dispatched` →「已派发 → <thread>」、
  `not_dispatched` →「未派发」（title 显示 reason）；历史事件 `dispatch_gate` 摘要（`派发门禁 → 已派发 / 未派发`）。
- 全局 `/tasks`（TasksPage）：同样的只读 dispatch gate chip。

## Acceptance Criteria

- [x] AC-1：migration 027 添加 `detected_feature_ids_json` / `dispatch_gate_json` 并拓宽 `task_events` kind 含 `dispatch_gate`；down/up 可回滚（有 `dispatch_gate` 事件时 down fail-closed）。
- [x] AC-2：`extractFeatureIds` 规范化（大小写、补零、去重排序）；work 任务创建落 `detectedFeatureIds`；外部 F-ID + 无决定时 agent 创建落 `dispatchGate.status="missing"` + `suggestedAction`，A2A 响应带 `dispatchGateWarning`。
- [x] AC-3：`currentFeatureId` 排除当前 feature；`dispatchGate` 显式 `dispatched`/`not_dispatched` 在 create/update 生效且校验字段（缺 id/reason 拒绝）。
- [x] AC-4：`dispatched` 证据 server 校验（真实跨 thread 消息、来源 thread 一致、caller 自报不可伪造、taskDispatch.taskId 一致）；伪造 → 400 `dispatch_evidence_invalid`。
- [x] AC-5：`cross_post_message` / `post_message` 支持 `dispatch`：校验源任务/owner/active execution/单 target；生成 `[任务派发]` 消息 + `extra.taskRef` + `extra.taskDispatch` + 唤醒目标；cross_post 同事务把源任务 gate 置 `dispatched` + `dispatch_gate` 事件；post_message 不改 gate；幂等重放一致。
- [x] AC-6：Hub 任务卡 + 全局页显示 dispatch gate chip；历史事件显示 `dispatch_gate`。
- [x] AC-7：daemon/web 测试 + e2e；文档与 BACKLOG 同步；既有 F095/F097/F098/F099/F100/F101/F102 行为不回归。
- [x] AC-8：A2A tool schema / guideline / L0 golden 更新（`currentFeatureId`、`dispatchGate`、`dispatch`）。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f103-dispatch-gate.test.ts`（15 用例：检测、create gate、证据校验、update patch、cross-post dispatch、幂等、拒绝矩阵、post_message dispatch、migration 027、A2A surface）+ 既有 F095–F102 回归 + 迁移测试更新为 27。
- U: delivered — web unit（`tasks-pane.test.tsx` / `tasks-page.test.tsx`）+ `e2e/tests/f103-dispatch-gate.spec.ts`。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖 F097（TaskItem v2）、F102（executionRef / ownerRevision 围栏）。
- **迁移风险**：027 重建 `task_events`（保留行+索引）并 fail-closed down；迁移测试版本更新为 27。
- **证据校验**：`dispatched` 依赖 `MessageStore` 查询（TaskService 已注入 messages）；无 messages 依赖的纯单测按 fail-closed 拒绝。
- **no lease**：v1 用任务 `dispatchGate` + `piExtToolCallId` 幂等作为派发真相源，不新增 action lease 表；若出现多猫争抢同一 subject 的实证再立项。
- **回滚**：revert 提交 + migration 027 down（有 `dispatch_gate` 事件时需先处置事件，fail-closed 防止静默丢审计）。

## Implementation decisions（Open Questions 已定）

- **Clowder F193-E1 dispatch gate 语义对齐**：`detectedFeatureIds` + `dispatchGate`（missing/dispatched/not_dispatched + suggestedAction + decidedAt）；
  agent 创建任务漏决定时仍创建但落 `missing` + warning；`update_task` 可解 gate。
- **SAT 强化：server 验证 dispatched 证据**：Clowder 信任调用方给的 `dispatchedThreadId`/`dispatchedMessageId`；SAT 额外校验消息真实存在、
  来自当前 thread 的跨 thread 投递、由 caller 发出（operator patch 为例外）、taskDispatch.taskId 一致，避免伪造「已派发」。
- **`currentFeatureId` 不自动从 relatedFeatureId 推导**：否则「在 thread A 建一条关于外部 feature B 的任务」恰好失去 gate；
  与 Clowder 一致，由创建者显式传当前 scope；省略 = 所有检测到的 F-ID 视为外部。
- **跨 thread 派活 = task-linked message + 唤醒 + 源任务 gate 记录**：不搬任务、不建跨 thread 任务副本、不改 owner；
  目标 thread agent 自行决定是否在本地建任务跟踪。
- **不引入 action lease 表**：对齐 Clowder `action` 的「主题 + 目标 + 动作 + 终止语义」精神，但 SAT 的幂等由工具调用 claim 承担，
  任务 `dispatchGate` 是派发状态单一真相源；F102 已明确不复制 Clowder delegates/approvedAnchor/action-subject。
- **`post_message` dispatch 同 thread 不改 owner**：owner 变更仍只有 `handoff_task`（F102 CAS 路径）；同 thread 派发仅发 task-linked 消息 + 唤醒。
