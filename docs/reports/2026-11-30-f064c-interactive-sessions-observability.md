---
feature_ids: [superagentteam/F064]
related_features: [superagentteam/F054, superagentteam/F055, superagentteam/F056]
title: "F064c: F054/F055/F056 真实浏览器 E2E"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "verification-harness"
map_delta: "none"
---

# F064c：Interactive / Sessions / Observability

## 范围

在 F064a/b 的 Playwright harness 上补齐三条真实浏览器回归：

- F056：interactive select → 用户消息入队、block 锁定、已提交状态。
- F054：sealed session chain → 摘要 + transcript。
- F055：真实 `superagentteam.trajectory.read` span → Observability traces/
  metrics/logs tabs。

## Seed 设计（全部隔离）

- 每次运行 `mkdtemp` data dir；runtime preview `3007/3016`；结束停栈并删除。
- F056：agent 消息的 `extra_json` 写入 interactive block，并给 thread 加
  `thread_participants` f064-agent（implicit target 可解析）；点击后走真实
  `/api/messages/:id/rich-blocks/:blockId/respond` 路由。
- F054：`agent_sessions` sealed + `session_artifacts`（digest/transcript）直插；
  读路径是 canonical session 账本。
- F055：不 seed telemetry；先打开 F059 轨迹 tab 触发真实 trajectory span，再打开
  Observability 按 thread 查询。

## 结果

命令：`npm run e2e --workspace @superagentteam/web`

```text
✓ F052 renders GFM table, code, task list, and mention (492ms)
✓ F054 lists a sealed session chain and opens its digest and transcript (553ms)
✓ F055 shows live telemetry traces, metrics, and logs for the active thread (673ms)
✓ F056 submits an interactive choice as a user message and locks the block (537ms)
✓ F057 browses workspace markdown, code, image, and guards denied paths (937ms)
✓ F058 aggregates rich-block artifacts and filters/search/details them (740ms)
✓ F059 shows the canonical invocation timeline and jumps to the source message (557ms)
✓ F062 renders the IndexedDB snapshot while the messages API is slow (4.9s)
✓ F062 shows 到最新 after scrolling up and returns to the bottom (484ms)
✓ F062 restores a scrolled-up reading position across reload (899ms)
10 passed (14.4s)
```

退出后 `3007/3016` 已释放；既有 `e2e-browser` CI job 会自动跑这 10 条。

## 证据

- `packages/superagentteam-web/e2e/harness/stack.mjs`
- `packages/superagentteam-web/e2e/tests/f054-sessions.spec.ts`
- `packages/superagentteam-web/e2e/tests/f055-observability.spec.ts`
- `packages/superagentteam-web/e2e/tests/f056-interactive.spec.ts`

[宪宪/deepseek-flash🐾]
