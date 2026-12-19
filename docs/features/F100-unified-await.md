---
feature_ids: [superagentteam/F100]
related_features: [superagentteam/F097, superagentteam/F095, superagentteam/F096, superagentteam/F089]
topics: [task, wait, await, unified-wait, watcher, predicate]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19：SAT 复用统一等待契约（F280 形状）；F100 落 TaskAwaitState 行为（多谓词/baseline/outcome）。"
---

# F100: 统一等待契约升级 — TaskAwaitState 行为

> **Status: implemented — PR #546 merged `bc5746b57`（reviewed exact HEAD `514408b68`，砚砚 approve 无 P2/P3，CI 7/7；merge tree `02c44dbc` 与 PR head tree 一致）；runtime 已部署 `bc5746b57`（bootSequence 265，无新 migration）。** — 依赖 F097（`TaskAwaitState` 形状 + migration 025）；
> 若加 issue 等待谓词则依赖 F099。系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/features/F097-taskitem-v2-model.md`、`docs/features/F095-task-board.md`、
> `docs/features/F096-pr-ci-tracking.md`、`docs/architecture/0005-thread-first-runtime.md`。

## Why

- F095.12 的 `wait` 只支持**一个**条件（`condition.source=github_pr|deployment_revision`），没有 baseline 快照、
  没有多谓词 any-of、没有一次性 outcome 记录；`TaskWaitService` 只是逐 tick 判真假，无法表达「相对注册时的变化」，
  也没有可审计的结果。
- Clowder F280 的统一等待契约（`UnifiedAwaitStateV1`：`subjectRef` / `baseline` / `continuation.when[]` / `then` /
  `expiresAt` / `autoRenew` + 一次性 `outcome`/`delivery`）已证明可行；SAT 已在 F097 采纳其形状
  （去掉 ownerFence/lease）。
- F100 把 **行为** 落下来：多谓词 any-of、baseline、一次命中/过期/取消的 outcome 与投递状态、换代/替换。

## F097/F100 边界

- **F097（已实现）**：`TaskAwaitState` 形状 + migration 025 + **形状迁移的单谓词消费适配**（`store` / `service` / `wait.ts` /
  web `labels.ts` 的 `when[0]` 读取与展示，行为等价、不回归）。
- **F100（本 spec）**：多谓词 any-of、注册时 baseline 冻结、generation 换代/替换、outcome-delivery 完整语义、
  等待 chip 增强。F100 不重做 F097 已完成的字段形状与基础消费适配。

## Goals

1. `update_task` 的 `wait` 入参升级：`{ when: TaskAwaitPredicate[], expiresAt?: number }`（any-of），`wait: null` 取消；
   兼容旧单条件入参（内部归一为 `when:[...]`，标记 deprecated）。
2. 谓词 v1：`github_pr`（`pr` + `expect: merged|closed|ci_success|review_approved`）、
   `deployment_revision`（`revision` 4-64 hex）。（`issue` 等待谓词为可选后续，F099 落地后再评估。）
3. 注册时冻结 **baseline**（`TaskAwaitBaseline`）：GitHub PR 的 head/CI/mergeable/reviewDecision（取自 PR 快照或一次 fetch；
   fetch 失败则注册 fail-closed）；`deployment_revision` 取当前 `runningRevision` 与 `capturedAt`。
4. 匹配与终态：任意谓词命中 → `satisfied`；`expiresAt` 到 → `expired`；`wait:null` / 任务 done → `cancelled`；
   每次终态写一次性 `outcome`（`outcomeId` / `generation` / `reason` / `matched?` / `at` / `delivery` / `detail?`），
   唤醒 owner 一次（system 消息 + `message_wake`；无 owner 只更新）。
5. 换代：同一任务再次设置 `wait` → `generation+1`，旧 active 等待作废（`cancelled`, detail=`replaced`）；每任务仅一个 active wait。
6. 统一 watcher：`TaskWatcherService` 单循环驱动 `track`（PR 跟踪）+ `await`（work wait），共享每 tick PR 抓取缓存；
   多谓词逐条求值（any-of）；per-task 错误隔离；不修改 task `status` / `revision` / `updatedAt`。

## Non-goals

- 不做 `hold_ball` / scheduler 等待（F087/F086 保持独立）；
- 不做 `deploymentWait` / `pluginWait` 域专属槽（SAT 用统一 `wait`）；
- 不做 `http_probe` 探针（后续作为新谓词再加）；
- 不做每任务多个并发 wait（v1 单槽、替换即换代）；
- 不做 tracking 任务的 wait（`kind=work` 才允许；tracking 自带持续跟踪）；
- 不做跨任务/跨 thread 组合等待。

## 模型（F097 已定义）

```ts
type TaskAwaitPredicate =
  | { kind: "github_pr"; pr: string; expect: "merged" | "closed" | "ci_success" | "review_approved" }
  | { kind: "deployment_revision"; revision: string };

interface TaskAwaitState {
  v: 1;
  generation: number;
  subjectRef: string;                 // 任务 id 本身（"task:<uuid>"）
  baseline: TaskAwaitBaseline;        // 注册时冻结的观测快照
  continuation: { when: TaskAwaitPredicate[]; then: "wake_owner" };
  expiresAt?: number;
  autoRenew: false;
  createdAt: number;
  status: "active" | "satisfied" | "expired" | "cancelled";
  lastCheckedAt?: number;
  lastError?: string;
  outcome?: TaskAwaitOutcome;         // 一次性结果
}

interface TaskAwaitOutcome {
  v: 1;
  outcomeId: string;
  generation: number;
  reason: "matched" | "expired" | "cancelled";
  matched?: TaskAwaitPredicate;
  at: number;
  delivery: "pending" | "delivered" | "suppressed" | "not_needed";
  detail?: string;
}
```

## 行为规则

### 设置 / 替换 / 取消

- 仅 `kind="work"` 允许 `wait`；每任务最多一个 active wait。
- 入参：`wait: { when: TaskAwaitPredicate[], expiresAt?: number } | null`。
  - `when` 非空（1..8 条，去重）；每条谓词按类型校验（PR 引用合法、revision 4-64 hex）；
  - `expiresAt` 必须是未来时间；
  - 旧单条件 `{ source, pr?, expect?, revision? }` 兼容：归一为 `when:[{ kind: source, ... }]`（deprecated）。
- 注册时：`generation = previous.generation + 1`（首次为 1）；抓取/计算 baseline；
  `status="active"`、`outcome=undefined`、`createdAt=now`；写事件 `wait_set`。
- 如果已有 active wait 且再设置：旧 wait 先写 `status="cancelled"`、`outcome.reason="cancelled"`（detail=`replaced`），
  再用新一代安装（同一原子写 / CAS）。
- `wait: null`：active → `cancelled`，写 `outcome`（`reason:"cancelled"`, `delivery:"not_needed"`）；已终态不变（或幂等）。
- 任务 `done`：active wait 自动 `cancelled`（detail=`task_done`）；已有行为保留。

### 匹配（any-of）

- `github_pr` 谓词（沿用 F095.12 语义）：
  - `merged` → `state === "merged"`
  - `closed` → `state === "closed"`
  - `ci_success` → `ciStatus === "success"`
  - `review_approved` → `reviewDecision === "approved"`
- `deployment_revision` 谓词：`runningRevision` 与 `revision` 相等或短/全 sha 前缀匹配（沿用 F095.12）。
- 一次 tick 内对 `when[]` 逐条求值，任意命中 → `matched = 该谓词`；全部不命中继续等。
- baseline 用途：记录注册时的观测值；唤醒 detail 里可展示「注册时 → 现在」的变化（v1 至少记录 baseline 与当前值）。
- 抓取失败：记录 `lastError`，不判失败、不唤醒；成功清空。

### 终态与唤醒

- 命中 → `status="satisfied"`；`outcome = {v:1, outcomeId, generation, reason:"matched", matched, at, delivery:"pending", detail}`；
  - owner 存在且 enabled → 写 `[任务等待] 等待条件已满足` system 消息（带 `extra.taskRef` + `extra.taskWait` + 证据）+
    `message_wake` 队列项 → 投递接受后 `delivery="delivered"`（失败保持 pending/记录错误，下一 tick 重试或等待下轮）；
  - 无 owner / owner 禁用 / thread 删除 → 只更新 wait 状态与 outcome（`delivery="not_needed"`）。
- 过期 → `status="expired"`；`outcome.reason="expired"`；唤醒 owner（`[任务等待·超时]`，沿用现有行为）。
- 不修改 task `status` / `revision` / `updatedAt`（保持 F095.12 不变量）。

### Watcher

- `TaskWatcherService`：单循环（默认 60s）同时跑 `prTracking.pollOnce(now, cache)` 与 `taskWait.pollOnce(now, cache)`；
  共享 per-tick `PrFetchCache`；重入守卫；`finally` 保证 await 仍执行。
- `TaskWaitService.pollOnce`：只扫 `kind="work"`、`wait.status="active"`；逐任务隔离错误（`lastError`）；有界扫描。
- 多谓词：同一 tick 对 shared PR cache 去重 fetch。

### 事件与 UI

- 事件沿用 F095.13：`wait_set` / `wait_cancelled` / `wait_satisfied` / `wait_expired`（detail 增加 `generation` / `matched` / `outcomeId`）。
- UI（TasksPane / 全局页）等待 chip：
  - 等待中：`等待：PR #9 合并 / 部署 rev abc123…`（多谓词用「或」连接）；显示 `expiresAt`、上次检查、错误提示；
  - 已满足/超时/取消：展示 `outcome` 摘要；提供「取消等待」（`wait: null` + `expectedRevision`）。

## Acceptance Criteria

- [x] AC-1：`update_task wait` 接受 `{ when: [...], expiresAt? }`；空 when/非法谓词/过期时间/非 work 任务/多 active → 400/409；旧单条件入参兼容归一。
- [x] AC-2：注册时冻结 baseline（PR 快照/一次 fetch；deployment 当前 runningRevision）；fetch 失败注册 fail-closed。
- [x] AC-3：任意谓词命中 → `satisfied` + 一次性 `outcome`；`expiresAt` → `expired`；`wait:null`/done → `cancelled`；generation 递增、旧 wait 被替换为取消。
- [x] AC-4：命中/超时唤醒 owner 一次（system 消息 + queue）；无 owner 只更新；不改 task status/revision/updatedAt；错误隔离。
- [x] AC-5：`TaskWatcherService` 单循环 + 共享 PR 缓存 + 多谓词 any-of；无重复 fetch 回归。
- [x] AC-6：UI 等待 chip 支持多谓词/outcome/取消；任务卡/全局页显示一致。
- [x] AC-7：事件记录完整（wait_set/cancelled/satisfied/expired 带 generation/matched）；旧 F095.12 测试迁移并全绿。
- [x] AC-8：daemon/web 测试 + e2e；文档与 BACKLOG 同步。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f100-unified-await.test.ts`（11 用例：when/baseline/outcome/generation/replace/cancel/expiry/watcher/错误隔离/REST baseline）+ 既有 `f095-task-wait` / `f095-task-board` / `f096-pr-tracking` 回归。
- U: delivered — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + `e2e/tests/f100-unified-await.spec.ts`（多谓词 chip、outcome、取消）。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖 F097（`TaskAwaitState` 形状 + migration 025）；可选 F099（issue 谓词后续）。
- 风险：baseline 未取到导致「注册即命中」→ 注册时强制取 baseline（失败 fail-closed）；多谓词评估导致多次 fetch →
  共享 cache + 去重；替换等待的并发写 → CAS + generation；唤醒重复 → outcome/delivery 幂等。
- 兼容：旧 `wait_json` 已由 migration 025 迁成 `TaskAwaitState`；F100 按新形状读写；旧输入归一保留一个版本。

## Implementation decisions（Open Questions 已定）

- **输入形态**：首选 `{ when: TaskAwaitPredicate[], expiresAt? }`（1..8 条，规范化后去重；同 PR 不同 `expect` 不去重）；
  `when` 与旧 `source` 字段混用 → 400。旧单条件 `{ source, pr?, expect?, revision? }` 兼容归一为 `when:[...]`（deprecated）。
- **baseline 冻结时机**：在运行时边界（A2A `updateTask` 带 wait 时 + REST `PATCH .../tasks/:id`）调用
  `TaskWaitService.captureBaseline`，先把 baseline 算好再进入同步 `TaskService.update`；观测失败注册 fail-closed
  （`wait_baseline_failed` 502，wait 不落库）。PR 谓词按去重后的不同 PR 各 fetch 一次；deployment 谓词读当前
  `runningRevision`。`TaskAwaitBaseline` 增 `prs`（按 `owner/repo#N` 的每 PR 快照），顶层字段保留首个 PR（向后兼容）。
  纯内部直接调用 `TaskService.update(..., { wait })`（无边界 baseline）回退 `{capturedAt}`，仅供测试/内部路径。
- **wait:null 语义**：active → `cancelled` + 一次性 outcome（`reason:"cancelled"`, `detail:"manual"`, `delivery:"not_needed"`）；
  已终态不变（幂等）；没有任何 wait → no-op。任务 done → `cancelled`（`detail:"task_done"`）。
- **换代**：再次设置 wait → `generation = previous.generation + 1`（无论 previous 终态），新 active wait 原子覆盖；
  旧 active wait 以 `wait_cancelled` 事件记录（`reason:"replaced"`，带旧 generation/outcomeId）。
- **any-of 求值**：每 tick 逐条求值，任意命中即 `satisfied`（`outcome.matched` 记录命中谓词）；同一任务内单条谓词求值失败
  不阻止其他谓词命中；全部未命中且有失败 → 记 `lastError`；成功后清空 `lastError`。`expiresAt` 先于谓词判定：
  到期未观测到命中 → `expired`（不再求值）。
- **delivery**：owner 存在且 enabled / thread 未删 → `updateWait` + system 消息 + `message_wake` 在同一事务内提交，
  成功落 `delivery:"delivered"`；事务失败整笔回滚（wait 保持 active），下一 tick 重试，不落 `pending` 中间态。
  无 owner / owner 禁用 / thread 删除 → 仅更新 wait（`delivery:"not_needed"`），不写消息/queue。
- **不改任务状态**：等待满足/过期/取消均不修改 task `status` / `revision` / `updatedAt`（沿用 F095.12 不变量）。
- **事件 detail**：`wait_set` 带 `predicates` + `condition`（兼容）+ `generation`（+ `expiresAt`）；
  `wait_cancelled` 带 `reason`（`replaced`/`done`/`manual`）+ `generation` + `outcomeId`；
  `wait_satisfied` 带 `matched` + `predicates` + `generation` + `outcomeId`；
  `wait_expired` 带 `predicates` + `generation` + `outcomeId`。
- **UI**：多谓词用「或」连接；`satisfied` 优先展示 `outcome.matched`；终态在等待 chip 下方展示 outcome 摘要
  （满足条件 / 等待超时 / 取消原因），任务卡与全局页一致；取消按钮仅 active 显示。
- **Open Questions 取舍**：`delivery` 类型保留 `pending/suppressed`，v1 只写 `delivered`/`not_needed`（原子事务，无需重试态）；
  tracking 任务仍不可挂 wait（v1 单槽 work only）；`expiresAt` 超时保留 owner 唤醒（沿用 F095.12）。
- **watcher**：沿用 F095.12/F099 单循环（PR track + Issue track + wait）；PR track 与 wait 共享 per-tick `PrFetchCache`，
  多谓词/多任务同 PR 每 tick 只 fetch 一次。
