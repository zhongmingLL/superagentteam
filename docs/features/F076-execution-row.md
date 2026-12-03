---
feature_ids: [superagentteam/F076]
related_features: [superagentteam/F037, superagentteam/F053, superagentteam/F060, superagentteam/F075]
topics: [a2a, hub, queue, steer, execution]
doc_kind: spec
created: 2026-12-03
---

# F076: Execution row — Clowder 新版运行 / 停止 / 排队 / steer UI

> Status: implemented | Owner: 宪宪

## Why

operator 2026-12-03 实机反馈：当前 Hub 把「运行中」和「排队」拆成两块（`LivePill` 在
`QueueStrip` 下方），停止、排队、steer 的层级和 Clowder 新版不一致。要求把这一整条
状态面换成 Clowder 新版 `execution-row`：

- 折叠态是一行：头像 + 状态点 + 「N 项运行中 / 某猫处理中 · 排队 N」+ 停止 + 展开箭头；
- 展开态浮在对话上方、不把聊天顶下去：「在跑 N」逐条停止；「排队 N」显示等待原因、
  每条消息的「处理这条」和停止后续处理，并提供「清空排队」；
- composer 有活动执行时提供停止入口。

参考实现（只读参照，不作为运行时依赖）：
`/home/ming/agent/clowder-ai/packages/web/src/components/execution-row/`。

## What

- 新增 `ExecutionRow`，替换 `ThreadPage` 中的 `QueueStrip` + `LivePill`。
- 折叠行固定高度 36px，展开面板 `absolute bottom-full` 覆盖消息区，不改变消息滚动位置。
- 状态文案：
  - 单只在跑：`<name> 处理中 <m:ss>[ · 排队 N]`
  - 多只在跑：`N 项运行中[ · 排队 N]`
  - 无在跑仅有排队：`排队 N`
  - 停止请求中：`正在停止 <m:ss>`（按钮显示「停止中…」并禁用）
- 「在跑」逐条显示：头像、名字、实时回合、已运行时间、停止。
- 「排队」逐条显示：来源（co-creator / agent）、正文预览、目标头像、排队位置；
  queued 行提供「处理这条」（沿用 F053 steer 语义）与「停止后续处理」。
- 「清空排队」只删除 queued entry，不误停 running；运行中的停止由各行停止按钮负责。
- composer 活动执行时显示红色停止按钮；停止全部当前 thread 的 live agent。
- 数据面：`GET /queue` 增加 `content` / `from` 只读字段；新增
  `DELETE /api/threads/:id/queue/:entryId` 与 `DELETE /api/threads/:id/queue`。
- 不新增第二套队列/执行真相源；queue ledger 与 `turn_executions` 仍是唯一真相。

## Acceptance Criteria

- [x] AC-1：无 live、无 queue 时执行行不占位；有任一状态时只出现一条执行行。
- [x] AC-2：折叠行按单只/多只/仅排队正确显示状态与排队尾数，并每秒刷新 elapsed。
- [x] AC-3：展开面板显示「在跑 N」和「排队 N」；等待原因能区分「等某只当前回合」与
      「等某只调度」；展开/收起不改变消息区滚动位置。
- [x] AC-4：每只在跑猫都有独立停止按钮；请求中显示「停止中…」并禁用；失败在行内可见。
- [x] AC-5：queued 行可打开「处理这条」steer 对话框，guide/interrupt 语义与 F053 一致。
- [x] AC-6：queued 行可「停止后续处理」，claimed 行不提供；「清空排队」只清 queued。
- [x] AC-7：删除队列接口校验 thread owner / CSRF；不存在返回 404，claimed 返回 409。
- [x] AC-8：composer 在 live 时显示停止按钮；停止后刷新 queue/live。
- [x] AC-9：1440 与 390 宽度无横向滚动；面板最大高度 50vh 且可滚动。
- [x] AC-10：web unit、daemon targeted、E2E 覆盖并通过。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/api-queue-live.test.ts`（queue view 新字段 +
      DELETE entry/clear 的 owner/CSRF/claimed 语义）
- U: `packages/superagentteam-web/test/execution-row.test.tsx`（折叠/展开/停止/清空/
      steer 入口）
- P: `packages/superagentteam-web/e2e/tests/f053-queue-steer.spec.ts` 与新增
      `f076-execution-row.spec.ts`（真实浏览器：折叠行、展开面板、steer、清空）

## Dependencies

- F053：steer 语义与 `SteerQueueDialog` 保持不变。
- F060/F075：live 投影与 queue 刷新事件沿用现有 `queue` / `live` topic。
- F037：本 thread 的 Hub E2E 验收基线。

## Reuse decision

- 复用矩阵口径：`hub-action-surface` / `thread-chat-surface` 属 **R2 仅借鉴模式**；
  本 feature 只借 Clowder `execution-row` 的视觉层级与交互结构（折叠行、浮层面板、
  等待原因、逐条停止、队列动作），不引入 Clowder 包、store、API 或运行时依赖。
- 适配差异：SAT stop 仍是 per-agent（`POST /agents/:id/cancel`）；队列删除/清空走
  SAT `invocation_queue` 的 queued-only 语义；拖拽排序与「撤回并重新编辑」未搬
  （需要新的 reorder/recall 契约），保持现有 F053 steer 对话框。

## Risk

- 停止语义：SAT 当前 stop 是 per-agent（`POST /agents/:id/cancel`），不是 per-execution；
  多只猫同时运行时逐行停止仍映射到 agent，UI 文案必须避免暗示可精确到 turn。
- 队列删除竞态：删除前 entry 可能被 claim；后端只允许 `status='queued'` 删除，claimed 返回 409。
- 面板覆盖消息区：需要 Escape / 点击外部关闭，避免遮挡后无法恢复。
- 「清空排队」不停止运行中回合；文案必须与行为一致，禁止把它写成「全部停止」。

## Open Questions

- 拖拽排序与「撤回并重新编辑」需要新的后端契约（reorder / recall），本 feature 不做，
  记为后续 P3；本版先交付 Clowder 新版的视觉层级与现有动作。

## Evidence

- Web unit：`packages/superagentteam-web`，43 files / 233 passed。
- Daemon：`packages/superagentteam-daemon`，104 passed / 4 skipped，653 tests passed / 5 skipped。
- Browser E2E：`packages/superagentteam-web/e2e`，28/28 passed（含新增 F076）。
- 门禁：`NODE_ENV=development npm run check` 通过（doc-index / daemon-layout / ts-imports /
  entry-graphs / web typecheck / browser-smoke）。
- 视觉证据：`docs/design/F076/f076-execution-row-1440.png`（折叠行 + 展开面板 + 排队/steer/
  清空）、`docs/design/F076/f076-execution-row-390.png`（390 折叠）、
  `docs/design/F076/f076-execution-row-390-expanded.png`（390 展开 + sidebar 打开，
  panel z-index 10 低于 sidebar 20）。
- 真实入口：E2E harness `http://localhost:3007` → `F053 Queue Steer E2E`；操作：展开 →
  停止单条 → 打开/取消 steer → 停止后续处理 → 清空排队 → 390 收起。
- 交付：PR #357 merged `9481ab92b`；reviewed HEAD `ab4a9f106`，墨墨 approve；CI 6/6。
- Runtime：3005 部署 `9481ab92b`，`runtime status --check-write` health/write path ok；
  随后 F077 将 runtime 继续推进到 `f021c03f5`。

## Timeline

- 2026-12-03: PR #357 merged `9481ab92b`; 墨墨 approve @ `ab4a9f106`; CI 6/6; runtime 3005
  deployed and live UI verified.

## Post-close fix (F078, 2026-12-03)

- operator 反馈 `queue-测试` 中 A/B 都在跑时看不到排队信息、无法操作。Runtime 账本
  还原：A 的第二条消息在 A/B 同时运行时排队约 60s（`msg:8798f0d9…`，
  `enqueued 1796259741` → `claimed 1796259801`），随后 A 空闲即被 claim。
- 修复：新排队出现时执行行自动展开；点击 `.st-composer-wrap` 不再触发外部点击关闭；
  实时连接下 A2A 状态轮询从 30s 收紧到 5s 兜底。回归见 F078 的
  `execution-row.test.tsx` 两个新用例。
