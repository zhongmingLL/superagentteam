# F086 Scheduled operator create API + Hub UI

Status: implemented (P1 API #439 + P2 Hub UI)
Mock: `scheduled-operator-ui.html` · list `scheduled-list-1440.png` / `-390.png` · create `scheduled-create-1440.png` / `-390.png`

## Goal

Make the F086 scheduler usable day to day: an operator can create, inspect, pause/resume, and delete recurring or one-off message-wake tasks from the Hub.

This is **not** an agent tool. Agents still use `hold_ball` for bounded self-wakes. Operator scheduled tasks are durable triggers that post a system message into a thread and wake the target agent.

## Scope

In scope:

- create `once` and `cron` triggers with `message_wake` only;
- target thread + enabled agent + message content;
- preview next fire slots before saving;
- list / pause / resume / delete; run history;
- owner scoping and CSRF on mutations.

Out of scope for v1:

- agent-facing cron tools / `hold_wake` creation;
- edit in place (delete + recreate; edit later preserves run history);
- cross-daemon scheduling, task templates, webhook/event sources;
- arbitrary handler kinds or payloads.

## API

### Create

`POST /api/scheduler/triggers` (CSRF required)

```json
{
  "kind": "cron",
  "expression": "0 9 * * *",
  "timezone": "Asia/Shanghai",
  "threadId": "thread:...",
  "targetAgentId": "a2a-agent-a",
  "content": "每日站会：请汇总昨天的进展和今天的计划。",
  "idempotencyKey": "operator-input-id"
}
```

`once` uses `fireAt` (epoch ms) instead of `expression`/`timezone`.

Server sets:

- `handlerKind: "message_wake"`;
- `payload: { threadId, targetAgentId, content, source: "operator" }`;
- `owner: { kind: "operator", userId }`;
- `triggerId: sched:op:<sha256(userId + ":" + idempotencyKey).slice(0, 32)>`.

Response `201 { trigger }`; replay with the same key returns the existing trigger (`200`), different payload under the same key returns `409`.

### Preview

`POST /api/scheduler/preview` (read-only, no CSRF)

```json
{ "kind": "cron", "expression": "0 9 * * *", "timezone": "Asia/Shanghai", "count": 3 }
```

Returns `{ "next": [epochMs, ...] }` or a typed validation error. The Hub must not reimplement cron parsing; the daemon owns `parseCronExpression` / `nextCronFire`.

### Existing management

- `GET /api/scheduler/triggers` (list, filter status)
- `GET /api/scheduler/triggers/:id` (trigger + latest runs)
- `POST /api/scheduler/triggers/:id/pause|resume`
- `DELETE /api/scheduler/triggers/:id`
- `GET /api/scheduler/runs?triggerId=...`

### Validation

- thread exists, not deleted, belongs to `session.userId`;
- agent exists, enabled, account available;
- content trimmed, 1–4000 chars;
- once: `now + 5s <= fireAt <= now + 1 year`;
- cron: valid 5-field expression, valid IANA timezone, next fire exists;
- max 50 active operator triggers per user (typed 429);
- reject client-supplied `handlerKind`, owner, triggerId, status;
- no agent/session credential can call create.

## Hub UI

Route `/scheduled`, new nav item **Schedule** (clock icon) above Tasks/Memory.

### List

- header: “Schedule”, subcopy distinguishing it from hold; primary “新建定时任务”
- filters: 全部 / 启用 / 已暂停（已取消/失败保留在“全部”）
- row: content first line as title, thread · agent · human schedule (`每天 09:00 · Asia/Shanghai`), next fire relative + absolute, status pill
- actions: pause/resume, delete (confirm), open run history
- empty state with CTA

### Create dialog

- target: thread select + enabled agent select (participants first)
- content: textarea + counter; explicit hint that it posts a system message and wakes the agent
- schedule segmented control: 一次 / 每天 / 每周 / 自定义
  - once: date + time in local timezone
  - daily: time
  - weekly: weekday + time
  - custom: 5-field cron + IANA timezone
- preview: next 3 fire times from `/api/scheduler/preview`, plus message preview
- footer: “每天 09:00 会唤醒 @agent · 可在列表中暂停或删除”
- mobile: full-width sheet, sticky footer

### Run history

Drawer from a row: trigger definition + latest 20 runs (time, status, error, delivery message/queue entry). This is the operator’s debugging surface.

## Safety / UX

- Operator-only; no new agent authority.
- `message_wake` only; no `hold_wake` or arbitrary handler.
- CSRF on create/pause/resume/delete; owner scoping on read and write.
- High-frequency warning: if the next 3 runs are within 10 minutes, show “这会持续唤醒 agent” before create.
- Delete = cancel; paused triggers keep their definition and can resume.
- Scheduling is thread-scoped; a schedule cannot target a thread the operator does not own.

## Implementation split

1. **P1 API**: shared create/preview types, route validation, deterministic idempotency, tests (once/cron, owner, invalid cron/tz, disabled agent, limit, replay/conflict, pause/resume/delete).
2. **P2 Hub**: `/scheduled` page, create dialog, list actions, run drawer, store + component tests.
3. **P3 acceptance**: Playwright create → list → pause/resume → delete at 1440/390; one integration test that a created trigger fires through `message_wake` into the queue.

## Implemented evidence

- API: `POST /api/scheduler/triggers`, `POST /api/scheduler/preview`, owner filter; see F086 §7.3.
- Hub: `/scheduled` page is a standalone surface (nav rail only, no thread sidebar/topbar),
  create dialog, preview, pause/resume/delete, run drawer; see F086 §7.4.
- Mobile: the nav rail is hidden; the landing page keeps its original topbar and the
  drawer carries Schedule. There is no extra page-level Threads / Schedule / Settings nav.
- Tests: `f086-scheduler-api.test.ts`, `scheduler-store.test.ts`, `scheduled-page.test.tsx`,
  Playwright `f086-scheduled.spec.ts` (create/preview/pause, 1440/390).
- Real screenshots: `scheduled-page-1440.png`, `scheduled-dialog-1440.png`, `scheduled-page-390.png`,
  `scheduled-dialog-390.png`, `scheduled-mobile-landing-390.png`.

## Open decisions for review

1. Global `Schedule` page first (recommended) vs a thread-level shortcut first?
2. Keep v1 to `message_wake` only (recommended) and leave `hold_wake`/agent cron out?
3. Presets + custom cron (recommended) vs raw cron only?
4. Deterministic trigger-id idempotency without a migration (recommended) vs add an `idempotency_key` column?
5. Delete + recreate for edits in v1 (recommended) vs implement PATCH now?
