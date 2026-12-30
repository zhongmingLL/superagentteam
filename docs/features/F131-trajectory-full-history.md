---
feature_ids: [superagentteam/F131]
related_features: [superagentteam/F059, superagentteam/F082, superagentteam/F111, superagentteam/F125]
topics: [trajectory, pagination, cursor, hub-ui, invocation-history]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-30
updated: 2026-12-30
source_decision: "operator 2026-12-30：当前轨迹只能够加载 50 条？需要能够加载所有的消息轨迹。"
---

# F131: 轨迹加载全部历史 — thread-trajectory cursor 分页 + Hub 加载更多/全部

> **Status: spec（implementing）** — 2026-12-30 立项。关联：F059（trajectory 投影 / API）、
> F082/F082.1（轨迹详情 UI / 语义）、F111（sopTrace）、F125（Hub 页面范式）。

## Why

Hub 轨迹面板当前固定只拉最近 50 轮调用（`TrajectoryPane` 调 `api.get(threadId, 50)`；
daemon `GET /api/thread-trajectory` 的 `MAX_LIMIT = 50`），没有任何 cursor / offset 可以
继续往更早翻。

live 数据（2026-12-30 runtime DB）里超过 50 轮的 thread 已有多条：
`SuperFinaceTeam 开发` 141 轮、`queue-测试` 74 轮、`ce5ff5…` 56 轮。这些 thread 更早的
轨迹在 Hub 里不可见；从一条旧消息「查看轨迹」会落到
「没有找到这条消息对应的调用；可能超出最近 50 轮」。

operator 2026-12-30：「当前轨迹只能够加载50条？需要能够加载所有的消息轨迹」。

## Current State / 现状基线

- `GET /api/thread-trajectory?threadId&limit`：`limit` 1–50（默认 20）；route 调
  `runtime.records.listByThread(threadId, limit)` →
  `SELECT * FROM invocation_records WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?`；
  无 cursor，超出的更早调用直接丢弃。
- `projectThreadTrajectory` 返回 `{ invocations, scannedInvocations, truncated }`，
  `truncated = records.length >= limit`。
- Hub `TrajectoryPane`：初载 `get(threadId, 50)`；`view.truncated` 时显示
  「仅展示最近 50 轮调用」；focus 找不到时提示「可能超出最近 50 轮」。
- 体量：`thread:5b31…`（141 轮）`limit=50` 响应 820 KB（~16 KB/轮）；一次全量 141 轮
  ≈ 2.3 MB，更大的 thread 会继续线性增长——所以不采用「一次全拉」，采用有界分页 +
  用户可加载全部。

## What

### 1. daemon：keyset cursor 分页

- `InvocationRecordStore.listByThread(threadId, limit, before?)`：
  - 排序改为确定性 `ORDER BY created_at DESC, invocation_id DESC`；
  - `before = { createdAt, invocationId }`：`(created_at < ? OR (created_at = ? AND invocation_id < ?))`，
    严格取更早一页；不传 `before` = 最新一页（现有行为）。
- `GET /api/thread-trajectory?threadId&limit=1..50&before=<opaque cursor>`：
  - 取 `limit + 1` 行判断是否还有更早；返回每页 `limit` 行；
  - response additive 字段 `nextCursor: string | null`（base64url JSON
    `{ createdAt, invocationId }`，由本页最后一条生成）；`truncated = nextCursor !== null`；
  - 非法 `before` → 400 `invalid_input`；省略/空 = 最新页（向后兼容）。
- `projectThreadTrajectory(input, limit, nextCursor?)`：传 `nextCursor` 时
  `truncated = nextCursor !== null`（保留旧调用不带 cursor 时的 `>= limit` 语义）。

### 2. Hub：`TrajectoryPane`

- 初载仍 50 轮；底部显示 `已加载 N 轮调用`；当 `nextCursor` 存在时提供
  「加载更早 50 轮」与「加载全部」两个动作（分页追加，按 invocationId 去重；loading /
  内联错误 + 重试；全部加载完显示 `已加载全部 N 轮调用`）。
- focus（从消息跳轨迹）：当前页没有且仍有更早页 → 自动连续加载直到找到或全部加载完；
  加载完仍无才提示「没有找到这条消息对应的调用」。
- 移除固定「仅展示最近 50 轮调用」文案。
- `TrajectoryApi.get(threadId, limit?, before?)` 客户端支持 cursor。

### 3. 测试与文档

- daemon：cursor 编解码 / 非法 cursor；`listByThread` 分页（含同 `created_at` tie 的
  确定性、无重复无遗漏）；API 端到端分页（>50 轮 thread 逐页取完）；project 契约。
- web：加载更多追加 / 加载全部到底 / focus 自动跨页命中 / 空态与错误态。
- 文档：F131 doc + BACKLOG + docs/README + F059 注记。

## Acceptance Criteria

- [ ] AC-1：`GET /api/thread-trajectory` 支持 `before` cursor 分页，`limit` 1–50/页；
  `nextCursor` 在有更早调用时为不透明 cursor、最后一页为 null；`truncated` 与之一致；
  非法 cursor → 400；无 cursor 行为与现有一致。
- [ ] AC-2：逐页取完 thread 全部 invocation：无重复、无遗漏、顺序确定（含 createdAt 相同
  的 tie）；`listByThread` 也支持同样 cursor。
- [ ] AC-3：Hub 轨迹面板能加载更早 50 轮 / 加载全部直到最老一轮；底部显示已加载数量；
  focus 旧消息可自动跨页定位，全部加载后仍无才提示找不到。
- [ ] AC-4：daemon + web 定向测试、`npm run check`、`build:offline` 全绿；非作者 review；
  部署后 live 复核（141 轮 thread 可加载全部）。

## AC-E2E

- B: planned — `packages/superagentteam-daemon/test/f131-trajectory-pagination.test.ts`
- U: planned — `packages/superagentteam-web/test/trajectory-pane.test.tsx`
- P: n/a — 纯本地 store/API/UI；无外部 provider 调用

## Dependencies

- F059（thread-trajectory / invocation-trajectory / TrajectoryPane）
- F082 / F082.1（轨迹详情语义与系统提示词/工具声明）
- F111（sopTrace 进入 trajectory）
- F125（Hub 页面与测试范式）

## Risks

| 风险 | 处置 |
|---|---|
| 大 thread 全量 payload 过大（~16KB/轮） | 每页 50 有界；「加载全部」是用户显式动作，逐页追加 |
| `created_at` 相同导致分页重复/遗漏 | 复合 keyset `(created_at DESC, invocation_id DESC)` |
| focus 自动加载与刷新/重试竞态 | 已应用 nonce 守卫 + 加载中防重入 + 加载完再判定 |
| 老测试只给 3 字段 view | `nextCursor` additive optional；`truncated` 语义保持 |
