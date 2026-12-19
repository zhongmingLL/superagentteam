---
feature_ids: [superagentteam/F100]
related_features: [superagentteam/F097, superagentteam/F095, superagentteam/F096, superagentteam/F089]
topics: [task, wait, await, unified-wait, watcher, predicate]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19：SAT 复用统一等待契约（F280 形状）；F100 落 TaskAwaitState 行为（多谓词/baseline/outcome）。"
---

# F100: 统一等待契约升级 — TaskAwaitState 行为

> **Status: spec（设计阶段，未实现）** — 依赖 F097（`TaskAwaitState` 形状 + migration 025）；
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

- [ ] AC-1：`update_task wait` 接受 `{ when: [...], expiresAt? }`；空 when/非法谓词/过期时间/非 work 任务/多 active → 400/409；旧单条件入参兼容归一。
- [ ] AC-2：注册时冻结 baseline（PR 快照/一次 fetch；deployment 当前 runningRevision）；fetch 失败注册 fail-closed。
- [ ] AC-3：任意谓词命中 → `satisfied` + 一次性 `outcome`；`expiresAt` → `expired`；`wait:null`/done → `cancelled`；generation 递增、旧 wait 被替换为取消。
- [ ] AC-4：命中/超时唤醒 owner 一次（system 消息 + queue）；无 owner 只更新；不改 task status/revision/updatedAt；错误隔离。
- [ ] AC-5：`TaskWatcherService` 单循环 + 共享 PR 缓存 + 多谓词 any-of；无重复 fetch 回归。
- [ ] AC-6：UI 等待 chip 支持多谓词/outcome/取消；任务卡/全局页显示一致。
- [ ] AC-7：事件记录完整（wait_set/cancelled/satisfied/expired 带 generation/matched）；旧 F095.12 测试迁移并全绿。
- [ ] AC-8：daemon/web 测试 + e2e；文档与 BACKLOG 同步。

## AC-E2E

- B: planned — `packages/superagentteam-daemon/test/f100-unified-await.test.ts`（when/baseline/outcome/generation/replace/cancel/expiry/watcher/错误隔离）+ 既有 `f095-task-wait` / `f095-task-board` / `f096-pr-tracking` 回归。
- U: planned — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + e2e（多谓词 chip、outcome、取消）。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖 F097（`TaskAwaitState` 形状 + migration 025）；可选 F099（issue 谓词后续）。
- 风险：baseline 未取到导致「注册即命中」→ 注册时强制取 baseline（失败 fail-closed）；多谓词评估导致多次 fetch →
  共享 cache + 去重；替换等待的并发写 → CAS + generation；唤醒重复 → outcome/delivery 幂等。
- 兼容：旧 `wait_json` 已由 migration 025 迁成 `TaskAwaitState`；F100 按新形状读写；旧输入归一保留一个版本。

## Open Questions

- `delivery` 是否需要更细的回执状态（SAT v1 简化为 pending/delivered/not_needed/suppressed）。
- 是否允许 tracking 任务也挂 `wait`（v1 否，保留扩展）。
- `expiresAt` 到期的唤醒是否保留（沿用 F095.12：超时唤醒 owner）。
