---
feature_ids: [superagentteam/F077]
related_features: [superagentteam/F018, superagentteam/F053, superagentteam/F076]
topics: [queue, admission, retry, execution-row, mobile]
doc_kind: spec
created: 2026-12-03
---

# F077: Failed queue anchors must not block admission + execution row width

> Status: implemented | Owner: 宪宪

## Why

operator 2026-12-03 实机反馈两个问题：

1. F076 执行行在窄屏下比输入框宽；行用了移动端 `width:auto; margin:0` 覆盖，而
   `.st-composer-wrap` 仍保持 `calc(100% - 95px)` + `margin-left:40px`。
2. 让 agent A 运行 1 分钟后，再给 agent B 发送，返回
   `发送失败：thread queue is full`。runtime 数据显示 `queue-测试` 里有 4 条
   12 月 2 日遗留的 `queued` 行；它们的 `invocation_records.status` 都是
   `failed`，`invocation_attempts.delivery_state=failed` 且已 settled。

根因：failed/partial_failed 父 invocation 的 queue 行被保留为 retry anchor
（`aggregateParent` 只在 completed/canceled 时删除），但 `listQueued` /
`countQueued` 仍把它当作 pending 工作。4 条 anchor + 1 条新消息 = cap 5，
下一条就 `queue_full`；同时它们永远不被 drain，永久占住 cap。

## What

- `QueueLedgerStore.listQueued` / `countQueued` 排除父 invocation 状态为
  `failed` / `partial_failed` 的 queue anchor；anchor 行仍保留，`requestRetry`
  仍能翻转父状态并 `requeueTargets` 继续显式重试。
- 删除 `.st-exec-row-wrap` 的移动端宽度覆盖，执行行在所有断点都与
  `.st-composer-box` 同宽同左边界。
- 回归测试覆盖：failed/partial_failed anchor 不计 cap、不出现在 pending 列表、
  新消息仍可入队；390 执行行与 composer box 的 x/width 对齐。

## Acceptance Criteria

- [x] AC-1：failed / partial_failed 父 invocation 的 queue anchor 不出现在
      `listQueued`，也不计入 `countQueued` / admission cap。
- [x] AC-2：上述 anchor 行仍保留；显式 `requestRetry` 仍可翻转父状态并重新入队。
- [x] AC-3：已有 4 条 failed anchor 时，新消息仍可成功 admission，不再 `queue_full`。
- [x] AC-4：390 与 1440 下执行行与 `.st-composer-box` 的 x/width 对齐（±1px）。
- [x] AC-5：daemon targeted/full、web unit、browser E2E、`npm run check` 通过。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f018-queue-ledger.test.ts`
- U: `packages/superagentteam-web/test/execution-row.test.tsx`
- P: `packages/superagentteam-web/e2e/tests/f076-execution-row.spec.ts`（width 对齐断言）

## Dependencies

- F018/F053：queue ledger、retry anchor、steer 语义。
- F076：execution row 的视觉与 composer 对齐。

## Risk

- 不能删除 failed anchor：显式重试依赖 `attempts.queueEntryId` 和同一 queue 行。
- 只能排除 `failed` / `partial_failed`，不能排除 `queued` / `running`；后者仍是
  pending 工作，必须占 cap。
- 现有 runtime 的 4 条 anchor 会被新查询忽略，但不会被清理；重试成功/再次失败后
  行为保持。

## Open Questions

- 已在 runtime 遗留的 failed anchor 是否需要一次性清理？本版先让它们 inert；
  如需清理另走 data migration/operator 授权。
- P3-1（砚砚 review 备注，不阻塞）：`listQueuedThreadIds` 的相关子查询在全表扫描时
  可补 `invocation_records(thread_id, source_record_id)` 复合索引；当前 queue cap=5、
  表规模小，记 v2。

## Evidence

- Daemon：`test/f018-queue-ledger.test.ts` 新增 failed/partial_failed anchor 不占 cap
  的 RED→GREEN；queue ledger 单测 14/14，retry/recovery 相关 27/27，全量
  654 passed / 5 skipped。
- Web：43 files / 233 passed；browser E2E 28/28；F076 spec 新增 1440/390
  执行行与 `.st-composer-box` x/width 对齐断言。
- 门禁：`NODE_ENV=development npm run check` 通过。
- Runtime DB 只读核对：`queue-测试` 仍有 4 条历史 failed anchor，按新查询
  `pending=0 / visible=0`，cap 不再被占用；anchor 行未删除，显式 retry 仍可用。
- 截图：`docs/design/F076/f076-execution-row-390.png` 已重拍为与输入框同宽。
- 交付：PR #359 merged `f021c03f5`；reviewed HEAD `75a90d77b`，砚砚 approve；CI 5/5
  （build-check-test / e2e-browser / mcp-conformance / supply-chain / changes）。
- Runtime：3005 部署 `f021c03f5`；`runtime status --check-write` health/write path ok；
  `GET /api/threads/thread:a776.../queue` 返回 `queue: []`，4 条历史 failed anchor
  仍在 DB 但已不计 pending/cap，显式 retry 仍可用。

## Timeline

- 2026-12-03: PR #359 merged `f021c03f5`; 砚砚 approve @ `75a90d77b`; CI 5/5; runtime 3005
  deployed and queue API verified empty after failed anchors became inert.
