---
feature_ids: [F086]
related_features: [F018, F075, F087]
topics: [scheduler, scheduled-trigger, timer, cron, delivery, recovery]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-07
updated: 2026-12-07
source_decision: "operator 2026-12-06: 先做通用 scheduler 打基础，再做 hold_ball；F086=scheduler, F087=hold_ball"
---

# F086: Scheduled Trigger Engine v1（通用 scheduler 基础）

> **Runtime/A2A feature mandatory pre-read（强制）**：实现前先读
> `docs/architecture/0005-thread-first-runtime.md`、`docs/architecture/0007-a2a-runtime-chain.md`、
> `docs/architecture/0013-idempotency-key-map.md`、`docs/architecture/0016-turn-terminal-and-settlement-design.md`。
> 本 feature 只做 trigger/fire/delivery/recovery；不拥有毛线球、hold、managed command 或 event source 语义。
>
> 代码基线：`origin/superagentteam-work` @ `359942ab2`。

## 0. 结论先行

1. **Scheduler 是 durable trigger engine，不是 cron daemon。** 它回答“何时触发什么 handler”，
   并保证 fire 的持久化、去重、恢复和投递边界。
2. **两种 trigger：`once` 与 `cron`。** once 是 hold/延迟任务基础；cron 是周期任务基础；
   两者共用 claim/run/recovery。
3. **v1 只有一个 handler：`message_wake`。** 它把一次触发变成一条 system message +
   一条 `message_wake` queue entry，在同一个 SQLite 事务内完成。
4. **`invocation_queue` 仍是唯一 pending-wake 账本。** Scheduler 只写 trigger/run；
   不建第二队列，不拥有 message/agent execution 真相。
5. **系统/operator 才能注册 trigger。** operator 可通过 operator-only HTTP API
   （session+CSRF、仅 `message_wake`、配额限制）注册；agent 不可注册；hold 等领域服务
   通过内部 `SchedulerService.register` 注册。
6. **不拥有毛线球 `TaskItem`。** 毛线球是工作项，scheduler 是触发器；两者可互相引用，
   不共享状态机或存储。
7. **v1 只做 operator API，不做 web UI。** list/pause/resume/cancel/run history 足够验证基础。

## 1. 目标与非目标

### 目标

- 持久化 once/cron trigger；daemon 重启后自动 re-arm。
- 同一 trigger 的同一 fire slot 最多投递一次；crash 后可恢复。
- fire admission：enabled/pause、overlap/lease、cancel、busy defer、max defers。
- fire ledger：trigger、slot、状态、时间、结果、错误。
- handler registry；v1 `message_wake` 走 message+queue 原子投递。
- operator 可读的 list/status/pause/cancel API。

### 非目标

- 毛线球 `TaskItem` / task board。
- hold 的 arm/status/cancel/quota/单槽/UI（F087）。
- managed command runner / process supervision（F087 Phase 2）。
- GitHub/CI/webhook event source。
- 复杂 cron/timezone UI、模板市场、跨 daemon 分布式调度。

## 2. 对象模型

```ts
type ScheduledTriggerKind = "once" | "cron";
type ScheduledTriggerStatus =
  | "active" | "paused" | "firing" | "completed" | "cancelled" | "failed";

interface ScheduledTrigger {
  triggerId: string;
  kind: ScheduledTriggerKind;
  trigger: { fireAt: number } | { expression: string; timezone: string };
  handlerKind: "message_wake" | "hold_wake";
  payload:
    | { threadId: string; targetAgentId: string; content: string; source?: string }
    | { holdId: string };
  owner: { kind: "system"; service: string } | { kind: "operator"; userId: string };
  status: ScheduledTriggerStatus;
  enabled: boolean;
  nextFireAt: number | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  lastFiredAt: number | null;
}

type ScheduledRunStatus = "running" | "delivered" | "skipped" | "failed" | "cancelled";

interface ScheduledRun {
  runId: string;              // schedule-run:<triggerId>:<slotKey>
  triggerId: string;
  slotKey: string;            // once:<fireAt> | cron:<nextFireAt>
  status: ScheduledRunStatus;
  attempt: number;
  claimOwner: string | null;
  claimExpiresAt: number | null;
  startedAt: number;
  endedAt: number | null;
  outcome: string | null;
  error: string | null;
  deliveryMessageId: string | null;
  deliveryQueueEntryId: string | null;
}
```

## 3. 持久化（migration 013）

```sql
CREATE TABLE scheduled_triggers (
  trigger_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('once', 'cron')),
  trigger_json TEXT NOT NULL CHECK (json_valid(trigger_json) AND json_type(trigger_json) = 'object'),
  handler_kind TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  owner_json TEXT NOT NULL CHECK (json_valid(owner_json) AND json_type(owner_json) = 'object'),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'firing', 'completed', 'cancelled', 'failed')),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_fire_at INTEGER,
  fire_policy_json TEXT
    CHECK (fire_policy_json IS NULL OR
      (json_valid(fire_policy_json) AND json_type(fire_policy_json) = 'object')),
  defer_count INTEGER NOT NULL DEFAULT 0 CHECK (defer_count >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_fired_at INTEGER
) STRICT;

CREATE INDEX scheduled_triggers_due
  ON scheduled_triggers(status, enabled, next_fire_at);

CREATE TABLE scheduled_runs (
  run_id TEXT PRIMARY KEY,
  trigger_id TEXT NOT NULL,
  slot_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'delivered', 'skipped', 'failed', 'cancelled')),
  attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  claim_owner TEXT,
  claim_expires_at INTEGER,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  outcome TEXT,
  error TEXT,
  delivery_message_id TEXT,
  delivery_queue_entry_id TEXT,
  FOREIGN KEY (trigger_id) REFERENCES scheduled_triggers(trigger_id) ON DELETE RESTRICT,
  UNIQUE (trigger_id, slot_key)
) STRICT;

CREATE INDEX scheduled_runs_trigger ON scheduled_runs(trigger_id, started_at DESC);
CREATE INDEX scheduled_runs_claim ON scheduled_runs(status, claim_expires_at);
```

## 4. Fire 语义

### Claim

`SchedulerStore.claimDue(now, owner, limit)` 在 `BEGIN IMMEDIATE` 内：

1. 选 `status='active' AND enabled=1 AND next_fire_at <= now`；
2. 计算 `slotKey`（once: fireAt；cron: nextFireAt）；
3. 插入 run `status='running'` + claim owner/lease；唯一键冲突则跳过；
4. once → `status='firing'`, `next_fire_at=NULL`；cron → `next_fire_at = nextCronFire(expression, tz, now+1)`；
5. 返回 claimed runs + trigger snapshots。

### Execute / delivery

`SchedulerService.tick(now)` claim 后逐 run 执行：

1. 校验 trigger 仍 active/enabled；pause/cancel 后不投递；
2. 调 handler；
3. 成功 → run `delivered`/`skipped`；失败 → `failed`；once trigger 失败即 failed；cron 记录失败后继续下个 slot。

`MessageWakeHandler` 的 delivery 是**单个事务**；run settlement 是幂等、可恢复的第二阶段：

1. 先查 `queue_admissions(threadId, sourceRecordId, attempt=1)`；命中即返回 delivered
   （crash 后 QueueProcessor 可能已删除 live queue row，receipt 仍是持久证据）；
2. 事务内复查 run 仍 `running`、claim 未过期、trigger 仍 active/firing + enabled；
   cancel/pause 后不投递；
3. 校验 thread 未 soft-delete、target agent enabled；
4. `messageId = msg:sched:<runId>`；追加 system message + `invocation_queue.enqueue`
   （message + queue 原子；没有第二队列）；
5. commit；service 再走 `completeRun` 幂等结算。重复执行同一 run 由 receipt/message
   命中返回 delivered，不重复投递。

即：**delivery 原子 + settlement 幂等恢复**，不是 message+queue+run 同一事务。

### Admission

- pause：`status='paused'`, `enabled=0`；已 claim run 不投递。
- resume：重算 `next_fire_at`；once 已过按 missed 规则。
- cancel：`status='cancelled'`；running run 标 cancelled；CAS `revision`。
- busy defer（可选）：`firePolicy.deferWhileThreadBusy` + `isThreadBusy(threadId)`；
  busy 时 re-arm，`maxDefers` 后 force fire；成功 reset deferCount。

## 5. Recovery

1. expired running runs（`claim_expires_at < now`）：已有 delivery ids → delivered；
   否则同一 runId 重试；超过 maxAttempts → failed。
2. missed once：fireAt < now；`missedWindowMs` 内立即 fire（带 lateness），超窗 → failed/skipped。
   `defer_count > 0` 的 trigger 不按 missed 过期，交给 `maxDefers` force-fire。
3. cron：`next_fire_at` 为空/落后 → 重算 next slot；不补跑所有历史 slot，只 fire 当前 due。
4. paused/cancelled/completed 不恢复。

## 6. API（v1 operator/system only）

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/scheduler/triggers?status=` | list |
| GET | `/api/scheduler/triggers/:id` | trigger + recent runs |
| POST | `/api/scheduler/triggers/:id/pause` | pause |
| POST | `/api/scheduler/triggers/:id/resume` | resume |
| DELETE | `/api/scheduler/triggers/:id` | cancel |
| GET | `/api/scheduler/runs?triggerId=&status=` | run history |

鉴权：session user 必须是 trigger owner 或 operator；v1 单 user。
内部注册走 `SchedulerService.register`；operator 通过 operator-only HTTP API 注册
`message_wake`（session+CSRF、仅 `message_wake`、配额限制），不公开任意 handler/cron 控制面。

## 7. 分期与 AC

### S1 — once + store + timer + delivery
migration + types + store（register/get/list/claim/complete/cancel）+ service tick +
message_wake handler + runtime wiring + once tests。

### S2 — cron + admission
5-field cron parser + timezone + cron schedule/claim + pause/cancel/overlap/lease/busy defer +
missed-slot merge + tests。

### S3 — API + hardening
operator API + expired claim recovery + max attempts + telemetry + E2E。

### AC

- [x] AC-1: once 到点恰好一次 message + message_wake；重复 tick 不重复。
- [x] AC-2: daemon restart 后 active once/cron 自动 re-arm；expired claim 可恢复。
- [x] AC-3: pause/cancel 后不再 fire；已 claim run 不投递。
- [x] AC-4: cron 计算下一 slot；missed slot 合并；DST 有明确测试/限制（2026-12-07 acceptance close）。
- [x] AC-5: busy defer/max defers 生效；force fire 可观察。
- [x] AC-6: delivery 事务失败时 run 不标 delivered；可重试（failure injection + transient retry + permanent failure）。
- [x] AC-7: scheduler 不创建第二 queue；投递只走 message + invocation_queue。
- [x] AC-8: operator API list/pause/cancel；无 agent cron 入口。
- [x] AC-9: migration up/down + 单测/集成/E2E 通过（fullstack wake E2E）。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented: `packages/superagentteam-daemon/test/f086-scheduler.test.ts`
- U: n/a — scheduler v1 只提供 operator API，无用户可见 UI
- P: implemented: `packages/superagentteam-daemon/test/f086-scheduler-wake-e2e.test.ts`（真实 daemon + queue + pi worker + mock provider）

## 7.1 Current progress（2026-12-07）

- **Merged**: PR #427 merged into `superagentteam-work` at `f3ec041d` (reviewed head
  `769a3c131`, non-author review approve, CI 7/7). `main=landed:f3ec041d`;
  runtime activation is not claimed.
- S1/S2/S3 核心已实现：shared types、migration 013、SchedulerStore、
  SchedulerService（once/cron、claim/lease、pause/resume/cancel、busy defer、
  startup recovery）、MessageWakeHandler（message + invocation_queue 原子投递）、
  runtime start/stop、operator API。
- 定向验证：`f086-scheduler.test.ts` 11/11（含 crash-window receipt replay、
  cancel-vs-delivery、慢 defer、hold_wake registration）；`f086-scheduler-api.test.ts` 1/1；
  `f018-db-migrations.test.ts` 11/11；`f047-schema-parity.test.ts` 1/1；
  daemon/threads/A2A 定向回归 51/51。
- 未完成：真实 worker fullstack wake E2E（当前工位缺少 `packages/coding-agent/dist/cli.js`，
  fullstack 用例超时）；cron missed-slot/DST 边界测试；delivery 事务失败注入测试；
  operator 全局 pause；web scheduler UI。
- 全量 daemon 测试：649 passed / 51 failed；失败集中在 fullstack E2E 超时；
  schema parity 已修复并单测通过。不作为 full green 声明。
  **此历史快照已被 §7.2 取代**：完整 workspace build 后全量 daemon 套件 746 passed /
  5 skipped / 0 failed（2026-12-07）。

### 7.2 Acceptance close（2026-12-07）

- AC-4 closed: cron `claimDue` now bases the next slot on `max(nextFireAt, now)`, so a
  long downtime fires once and skips missed slots instead of catch-up on every tick.
  Tests cover missed-slot merge, DST spring-forward, DST fall-back two-instant slots,
  and invalid timezone rejection.
- AC-6 closed: failure injection aborts the queue admission transaction; the run stays
  running with no delivered message, then recovery retries and delivers exactly once.
  Permanent thread-unavailable failure marks the run/trigger failed without retry.
- AC-9 closed: migration 013 up/down remains covered; fullstack wake E2E drives a real
  daemon + real `invocation_queue` + real pi worker + mock provider and verifies run
  `delivered`, `message_wake` consumed, and the worker replying to the wake content.
- Verification: scheduler 15/15, scheduler API 1/1, fullstack wake E2E 1/1, affected F087
  scheduler-consumer tests 66/66; full daemon suite **746 passed / 5 skipped / 0 failed**
  (117 files passed, 4 skipped) on 2026-12-07. CI is the merge gate.

### 7.3 Operator create API（post-done 2026-12-07）

- `POST /api/scheduler/triggers`：operator-only create，强制 `handler_kind=message_wake`；
  只接受 once/cron、thread/agent/content/idempotencyKey，owner 取 session 用户。
- `POST /api/scheduler/preview`：返回未来 3 次触发，Hub 不重复实现 cron parser。
- 幂等：`sched:op:<sha256(userId:idempotencyKey)>`；同 key 同 payload 返回已有 trigger，
  不同 payload 409。每用户最多 50 个 active operator trigger。
- 校验：thread 属于 owner、agent enabled/有 account、once ≥ now+5s、cron/timezone 合法。
- 测试：`f086-scheduler-api.test.ts` 覆盖 create once/cron、replay/conflict、preview、
  past fireAt、missing thread、missing agent，3/3；定向 scheduler 18/18。
### 7.4 Operator Hub UI（post-done 2026-12-07）

- `/scheduled` is a standalone page displayed as **Schedule**: it hides the thread sidebar/topbar and keeps only
  the left nav rail, so it does not look like a thread page with “choose a thread”.
  Operator list with status tabs, next fire, pause/resume, delete confirmation, and
  run-history drawer.
- Create dialog: thread/agent/content, once/daily/weekly/custom cron, live preview of the
  next 3 fires, message preview; sends the P1 create request with one idempotency key.
- Listing uses `?owner=operator` so system/hold_wake triggers never appear.
- Mobile drawer keeps the original compact icon row: four icons visible at a time,
  Schedule included, horizontal touch scroll reveals the remaining entries.
- The landing page keeps its original topbar; the extra mobile Threads / Schedule /
  Settings page nav was removed. Mobile Schedule access is via the drawer.
- Verification: web full suite 313/313; Playwright `f086-scheduled.spec.ts` covers create,
  preview, pause, drawer entry, restored landing, 1440/390; screenshots in `docs/design/F086/`.
- E2E evidence for the restored landing: `docs/design/F086/scheduled-mobile-landing-390.png`;
  drawer entry and scroll: `mobile-drawer-nav-390.png`, `mobile-drawer-nav-scrolled-390.png`.
- `GET /api/scheduler/preview` is the only cron math path; the Hub never recomputes slots.
- Preview rows render in the selected IANA timezone (not the browser timezone); daily/weekly
  modes expose the timezone field too, so the entered schedule and preview agree.

## 8. 风险

| 风险 | 级别 | 缓解 |
|---|---|---|
| scheduler 变成第二队列/Task | P1 | trigger/run 只做触发与台账；delivery 只走 message+queue |
| 重复 fire / 重启丢 fire | P1 | deterministic runId + claim/lease + startup recovery |
| cron/DST 计算错误 | P1 | parser 单测 + DST 明确限制；不支持 expression typed reject |
| agent 注册 cron 变后门 | P1 | v1 只允许 system/operator；operator API 仅 message_wake，domain service 内部注册 |
| busy defer 无限延迟 | P2 | maxDefers + force fire + run ledger |
| 范围滑向毛线球/hold/command | P1 | 明确非目标；F087（hold）/ F095（tasks）另立；F095 仅以 `message_wake.taskId` 可选链接，不合并实体 |

## 9. 实施落点

| 面 | 落点 |
|---|---|
| shared types | `packages/superagentteam-shared/src/types/schedule.ts` + index export |
| migration | `packages/superagentteam-daemon/src/infrastructure/db/migrations/013-scheduled-triggers.ts` |
| domain | `packages/superagentteam-daemon/src/domains/scheduler/{types,store,service,cron,handlers/message-wake}.ts` |
| runtime | `app/a2a-runtime.ts` + `app/daemon-a2a.ts` start/stop/tick |
| API | `api/routes/scheduler.ts` + `api/browser.ts` |
| tests | daemon unit/integration + E2E |

[宪宪/deepseek-flash🐾]
