---
title: "F118 实施计划 — Session seal Clowder 语义对齐"
status: in-progress
created: 2026-12-22
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F118]
---

# F118 实施计划 — Session seal Clowder 语义对齐

来源：operator 2026-12-22「向 Clowder 对齐」（接 session seal 对比）。
目标与范围：见 `docs/features/F118-session-seal-clowder-parity.md`。

Architecture cell: `session-lifecycle`（`docs/architecture/0019-a2a-runtime-chain-as-built.md` §3.6 / R10；0010 保留 v1 历史；
`domains/sessions` 拥有 session 生命周期与制品）
Map delta: none
Why: 扩展现有 `agent_sessions` / `session_artifacts` / `SessionSealService` 边界，不改 owner。

## 关键契约与依赖

- 列表 / chain 读模型继续以 `agent_sessions` 为生命周期真相，`session_artifacts` 为 sealed 快照。
- `SessionPolicySnapshot` 与 `ContextHealth` 在 turn 完成时落 `agent_sessions`；策略由
  `AgentConfig.sessionStrategy` 解析。
- auto-seal 走 `SessionSealService.maybeSealAfterTurn`，只在 QueueProcessor 的 tracker/claim
  释放后检查；手动 seal 仍保留 tracker + queued work 双门。
- 恢复沿用 Clowder 的 `expectedActiveSessionId` 确认语义；当前 active 以
  `manual_session_switch` 原子封存。
- handoff 频控在 `ApprovalService.request` 的新建路径执行，不改变同 tool-call / open subjectRef
  幂等。
- pi usage 来自 `ResponseSummary.usage`；compaction 来自 `compaction_end` RPC event。

## 工作单元

### W1 — shared 类型 + migration 033 + store
改动位置：`packages/superagentteam-shared/src/types/{session-policy,invocation,message,index}.ts`、
`packages/superagentteam-daemon/src/infrastructure/db/migrations/033-session-signals.ts`、
`packages/superagentteam-daemon/src/domains/sessions/store.ts`。
行为：`AgentConfig.sessionStrategy`、`AgentSession.contextHealth` / `compressionCount` /
`appliedPolicy`；migration additive `context_health_json` / `compression_count` /
`applied_policy_json`；store 读写 + restore helper。
验证：migration up/down、store round-trip、catalog validation tests。

### W2 — strategy + turn usage/compaction + auto-seal
改动位置：`domains/sessions/strategy.ts`、`domains/sessions/seal-service.ts`、
`domains/streaming/sink.ts`、`domains/execution/turn.ts`、`domains/queue/processor/index.ts`、
`app/a2a-runtime.ts`。
行为：resolve policy / evaluate action；turn 结束写 context health + compression count；QueueProcessor
tracker 释放后调用 `maybeSealAfterTurn`；RPC `compaction_end` 计数。
验证：strategy table tests、auto-seal service/integration tests、ResponseEventSink compaction tests。

### W3 — session bootstrap T13
改动位置：`domains/sessions/bootstrap.ts`、`domains/a2a/routing/route.ts`、
`domains/turn-context/{types,hooks}.ts`、`domains/a2a/routing/route.ts` / `app/a2a-runtime.ts` 接线。
行为：新 session 首轮注入有界 digest + rolling memory + recall pointer；内容转义、可测试。
验证：bootstrap pure tests、turn-context T13 注入/隔离 tests、route wiring test。

### W4 — unseal/restore + Web
改动位置：`domains/sessions/{seal-service,artifacts}.ts`、`api/routes/sessions.ts`、
`packages/superagentteam-web/src/domains/session/api.ts`、
`packages/superagentteam-web/src/components/session/SessionChainPanel.tsx`。
行为：`POST /api/sessions/:id/unseal`；确认/空闲/owner 校验；displace active；
Web 恢复按钮 + context health/compression 展示。
验证：service + API + Web component tests。

### W5 — handoff 频控 + resume circuit breaker
改动位置：`domains/approvals/{errors,store,service}.ts`、
`domains/queue/processor/index.ts`、`domains/workers/pi-spawn.ts`（如需要）。
行为：5min cooldown + 5/hour；missing piSessionFile 时失败计数、清绑定、rewind，3 次 full seal。
验证：approval request tests、QueueProcessor preflight tests、recovery integration tests。

### W6 — 文档、全量验证与 review
改动位置：feature/plan/BACKLOG/README/architecture 0010；测试；运行验证记录。
验证：targeted tests → `npm run check` → `npm run build:offline` → daemon/web 全量测试；
请求砚砚非作者 review；按 merge-gate 合入。

## 验证命令

- `NODE_ENV=development npx vitest run packages/superagentteam-daemon/test/f118-session-seal-parity.test.ts`
- `NODE_ENV=development npx vitest run packages/superagentteam-daemon/test/f054-session-seal.test.ts packages/superagentteam-daemon/test/f054-session-api.test.ts packages/superagentteam-daemon/test/f018-db-migrations.test.ts`
- `NODE_ENV=development npx vitest run packages/superagentteam-web/test/session-chain-dialog.test.tsx`
- `npm run check`
- `NODE_ENV=development npm run build:offline`
- `NODE_ENV=development ./test.sh`（daemon + web 全量；按实际脚本）

## 未决问题

无价值取舍；技术实现细节在编码阶段以测试固化。
