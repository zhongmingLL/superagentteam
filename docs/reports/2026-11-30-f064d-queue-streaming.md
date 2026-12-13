---
feature_ids: [superagentteam/F064]
related_features: [superagentteam/F053, superagentteam/F060]
title: "F064d: F053 Queue steer / F060 live-stream 真实浏览器 E2E"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "verification-harness"
map_delta: "none"
---

# F064d：Queue steer / Live stream

## 范围

- F053：real `QueueStrip` + `SteerQueueDialog` 浏览器交互；queued 行显示「处理这条」，
  空闲目标的 guide 禁用、interrupt 默认选中。
- F060：真实 `EventSource` 解析 + execution store + `MessageList` 渲染，在 40 个
  SSE token 流式期间验证历史行 DOM 稳定、composer 可输入。

## 设计说明

- **F053 queue snapshot fixture**：runtime 的 queue processor 会在启动后很快
  claim/drain 直接 seed 的 queued row（实测会被消费并产生失败回复），因此浏览器层
  用 Playwright route mock `/api/threads/:id/queue` 返回产品契约中的 `QueueSnapshot`。
  UI 组件、store 与 dialog 都是真实代码；steer 的 guide/interrupt 写入语义已由 F053
  fullstack（真实 pi worker + mock provider，2/2）覆盖，这里不重复造 worker。
- **F060 mock SSE**：harness 在 `3099` 起一个本地 SSE server，测试把 `/api/events`
  重定向过去；发送 `ready` + 40 个 `stream` text token + `change`。驱动的是真实的
  EventSource/parse/useExecutionStore/MessageList 路径；daemon SSE route 本身由
  daemon 测试覆盖。历史行用 DOM marker 验证不 remount，流式期间 composer 可输入。
- SSE server 只监听 `127.0.0.1:3099`，CORS `*`；测试结束随 runtime 一起关闭；
  不读写 operator 3005/3014 或生产数据。

## 结果

命令：`npm run e2e --workspace @superagentteam/web`

```text
✓ F052 renders GFM table, code, task list, and mention (462ms)
✓ F053 renders the steer dialog for a queued message snapshot (651ms)
✓ F054 lists a sealed session chain and opens its digest and transcript (513ms)
✓ F055 shows live telemetry traces, metrics, and logs for the active thread (662ms)
✓ F056 submits an interactive choice as a user message and locks the block (517ms)
✓ F057 browses workspace markdown, code, image, and guards denied paths (932ms)
✓ F058 aggregates rich-block artifacts and filters/search/details them (677ms)
✓ F059 shows the canonical invocation timeline and jumps to the source message (544ms)
✓ F060 keeps history stable and the composer interactive while tokens stream (2.4s)
✓ F062 renders the IndexedDB snapshot while the messages API is slow (4.9s)
✓ F062 shows 到最新 after scrolling up and returns to the bottom (593ms)
✓ F062 restores a scrolled-up reading position across reload (886ms)
12 passed (17.6s)
```

退出后 `3007/3016/3099` 已释放；`e2e-browser` CI job 会自动跑这 12 条。

## 证据

- Harness：`packages/superagentteam-web/e2e/harness/stack.mjs`
- F053：`packages/superagentteam-web/e2e/tests/f053-queue-steer.spec.ts`
- F060：`packages/superagentteam-web/e2e/tests/f060-live-stream.spec.ts`

[宪宪/deepseek-flash🐾]
