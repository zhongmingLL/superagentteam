---
title: "F087 Hold Ball 实施计划"
doc_kind: plan
status: done
created: 2026-12-07
updated: 2026-12-07
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "F087"
source: "docs/features/F087-hold-ball.md"
depends_on: F086
---

# F087 Hold Ball 实施计划

> 依赖 F086 `ScheduledTriggerEngine` 契约冻结/合并。F087 不拥有 timer loop、cron、
> trigger ledger；只拥有 hold 语义、状态、取消、配额、工具面和 UI。
>
> **2026-12-07：H1 implemented.** F086 merged at `f3ec041d`; F087 baseline
> `f80b8ac8`. H1 store/service/wake + runtime handler + ingress auto-retire landed.
> H1 merged at `e6592d5b`; H2 merged at `24730a4d`; H3 operator API + HoldCard at
> `682d4e86`; H4 managed command at `1e23e020`. Fullstack command E2E landed in
> `f087-hold-command-e2e.test.ts`; H5 event is optional.

## 目标

```text
superagentteam_hold_ball (timer)
  → HoldService.arm (holds + quota + single-slot)
  → F086 once trigger (handler hold_wake)
  → HoldService.wake
  → system message + invocation_queue(message_wake)
  → same agent re-invoked
```

## 实施顺序

### H1 — hold store + timer wake

| 单元 | 落点 | 验证 |
|---|---|---|
| shared types | `shared/src/types/hold.ts` | typecheck |
| migration 014 | `holds` + `hold_events` + scheduler_trigger_id | migration test |
| HoldStore | register/get/list/cancel/supersede/quota/single-slot | store tests |
| HoldService.arm | timer validation + scheduler trigger + waiting message | service tests |
| HoldService.wake | hold status + message + queue 同事务 | wake tests |
| cancel/auto-retire | cancel scheduler trigger + terminal message | tests |

### H2 — tool/control surface

| 单元 | 落点 | 验证 |
|---|---|---|
| hold tool specs | `a2a/tools/tool-surface.ts`（hold 安全面） | schema test |
| control switch | `a2a/tools/control.ts` | allowlist/auth test |
| arm handler | `HoldService.arm` from credential principal | integration |
| get_hold_status | own thread/agent; command tail 后续 | handler test |

### H3 — operator API + HoldCard

| 单元 | 落点 | 验证 |
|---|---|---|
| API | `api/routes/holds.ts` list/status/cancel | API test |
| system messages | waiting/wake/terminal `extra.hold` | message test |
| HoldCard | `web/components/hold/HoldCard.tsx` | browser E2E 1440/390 |

### H4 — managed command

| 单元 | 落点 | 验证 |
|---|---|---|
| hold_commands | migration 015 / store | command state test |
| runner | argv/env/cwd/timeout/output | unit + integration |
| fallback deadline | F086 once trigger | restart test |
| cancel/lost | no false success | negative tests |

> H4 keeps `holds.wake_at NOT NULL`: command holds store `deadline_at` in `wake_at` as the
> fallback deadline, and `HoldService.wake` skips the timer-only early-wake guard for
> `mode='command'`. This avoids a risky SQLite table rebuild while preserving fallback timing.
> 2026-12-07: H4 merged at `1e23e020`; fullstack command E2E merged at `4493ace0`
> (`f087-hold-command-e2e.test.ts`). F087 done; H5 event deferred until a real source adapter
> exists.

### H5 — event（可选）

`HoldEventSource` adapter + first real source + exact signal retirement。

## 关键契约

1. `holds` 是 hold 状态真相；`hold_events` 只审计。
2. 单槽：partial unique `(thread_id, agent_id) WHERE status='active'`；二次 arm 在同一事务 supersede。
3. 配额：默认 3 次 timer/event / 滚动 1h / `(thread, agent)`；command 不计入。
4. wake：`msg:hold:<holdId>:wake` + `invocation_queue` `message_wake` 同事务；hold → woken。
5. cancel/supersede/auto-retire 必须 cancel `scheduler_trigger_id`。
6. 等 operator/另一只猫不是 hold；没有 human/cat wait source。
7. F087 不建第二 queue/task/custody。

## 测试

- `f087-hold-store.test.ts`
- `f087-hold-service.test.ts`
- `f087-hold-tool.test.ts`
- `f087-hold-api.test.ts`
- `f087-hold-wake-e2e.test.ts`（F086 fullstack E2E 也在此补齐）

## 验证命令

```bash
NODE_ENV=development npx vitest --run packages/superagentteam-daemon/test/f087-hold-*.test.ts
NODE_ENV=development npx tsc --noEmit -p packages/superagentteam-daemon/tsconfig.build.json
NODE_ENV=development npx tsc --noEmit -p tsconfig.json
NODE_ENV=development npx biome check <touched files>
```

## 明确不做

- 不做毛线球、通用 scheduler、跨 thread hold、多 hold per agent、agent cancel tool。
- 不在 F086 review/merge 前写 F087 产品代码。

[宪宪/deepseek-flash🐾]
