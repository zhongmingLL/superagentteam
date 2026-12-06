---
title: "F086 Scheduled Trigger Engine v1 实施计划"
doc_kind: plan
status: in-progress
created: 2026-12-07
updated: 2026-12-07
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "F086"
source: "docs/features/F086-scheduled-trigger-engine.md"
---

# F086 Scheduled Trigger Engine v1 实施计划

> 契约以 `docs/features/F086-scheduled-trigger-engine.md` 为准。F087 hold_ball 是 consumer，
> 不在本计划实现。

## 目标

```text
register trigger
  → timer tick / claim due
  → handler(message_wake)
  → message + invocation_queue (same tx)
  → run ledger delivered
  → crash/restart recovery
```

不引入第二队列、不引入任务板、不引入 hold 语义。

## 实施顺序

### S1 — once + store + timer + delivery

| 单元 | 落点 | 验证 |
|---|---|---|
| shared types | `shared/src/types/schedule.ts` + index | typecheck |
| migration 013 | `infrastructure/db/migrations/013-scheduled-triggers.ts` | migration test |
| store | `domains/scheduler/store.ts` | register/get/list/claim/complete/cancel |
| service/tick | `domains/scheduler/service.ts` | once fire exactly-once |
| message_wake handler | `domains/scheduler/handlers/message-wake.ts` | message+queue 同事务 |
| runtime wiring | `app/a2a-runtime.ts`、`app/daemon-a2a.ts` | daemon start/close |

### S2 — cron + admission

| 单元 | 落点 | 验证 |
|---|---|---|
| cron parser | `domains/scheduler/cron.ts` | 5-field next fire |
| cron claim/reschedule | `store.ts` + `service.ts` | 每 slot 一次 |
| admission | `service.ts` | pause/cancel/overlap/lease/busy defer |
| recovery | `store.ts` + `service.ts` | expired claim/missed once |

### S3 — API + hardening

| 单元 | 落点 | 验证 |
|---|---|---|
| operator API | `api/routes/scheduler.ts` + `api/browser.ts` | list/status/pause/cancel |
| E2E | `test/f086-scheduler-wake-e2e.test.ts` | real queue + mock provider |

## 关键契约

1. `invocation_queue` 是唯一 pending-wake 账本；scheduler 只写 trigger/run。
2. `runId = schedule-run:<triggerId>:<slotKey>`；重复执行复用同一 run。
3. `messageId = msg:sched:<runId>`；queue `sourceRecordId = messageId`。
4. `message_wake` handler 必须在 `runInTransaction` 内同时写 message + queue + run。
5. `claimDue` 必须 `BEGIN IMMEDIATE`；claim owner/lease 防重复。
6. once 触发后 terminal；cron 每次 fire 后计算 next slot。
7. pause/cancel 后已 claim run 不投递；cancel 需要 CAS。
8. v1 只允许 system/operator 注册；没有 agent cron tool。

## 测试

- `f086-scheduler-store.test.ts`
- `f086-scheduler-cron.test.ts`
- `f086-scheduler-service.test.ts`
- `f086-scheduler-delivery.test.ts`
- `f086-scheduler-api.test.ts`
- `f086-scheduler-wake-e2e.test.ts`

## 验证命令

```bash
NODE_ENV=development npx vitest --run packages/superagentteam-daemon/test/f086-scheduler-*.test.ts
NODE_ENV=development npx tsc --noEmit -p packages/superagentteam-daemon/tsconfig.build.json
NODE_ENV=development npx tsc --noEmit -p tsconfig.json
NODE_ENV=development npx biome check <touched files>
```

## 明确不做

- 毛线球、hold、managed command、event source、web scheduler UI。
- 跨 daemon 分布式调度。
- agent 直接注册 cron 的工具。
- 第二 queue/message/task store。

[宪宪/deepseek-flash🐾]
