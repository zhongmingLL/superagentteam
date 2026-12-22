---
feature_ids: [superagentteam/F118]
related_features: [superagentteam/F054, superagentteam/F116, superagentteam/F018, superagentteam/F109]
topics: [session, seal, context-health, bootstrap, restore, handoff]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22: 对比 SAT / Clowder session seal 后要求向 Clowder 对齐"
---

# F118: Session seal — Clowder 语义对齐

> **Status: implemented — PR #600 merged `a0f705624`（reviewed exact HEAD `efd41d147`，砚砚 approve
> 无 P1/P2；CI 7/7 run `50973730536`）；runtime 已部署 `a0f705624`（bootSequence 306，health ready，
> web 200，`--check-write` ok；migration 033 applied）。** — operator 在 session seal 对比后要求
> 「向 Clowder 对齐」；保留 SAT 的单事务原子 full seal，不照搬 Clowder 的异步 `sealing` 中间态与
> 外部 runtime session reaper。

## Why

SAT 已有 F054 full seal + session chain（手动封存、transcript、确定性 digest）和 F116
agent 主动 handoff，但 session seal 仍停在「operator 手动 / agent 提议」的最小闭环：

- 没有 context health 与自动阈值/压缩策略，长 thread 只能靠人记得封存；
- 封存后的下一段 session 只重放最近 200 条 thread 消息，没有 Clowder 式
  「上一段摘要 + 滚动 memory + recall pointer」的 bootstrap；
- 封存不可恢复（没有 unseal/restore）；
- handoff 只有同 subjectRef 去重，没有 Clowder 的 cooldown / hourly abuse guard；
- resume failure 的 circuit breaker 只有 store 方法，生产调用链没有接上。

## Current State / 现状基线

- `AgentSessionStore`：thread×agent 一条 active + `seq`；`SessionSealService` 同步写
  `session_artifacts` + `active → sealed`，下一次 `ensureActive` 创建 `seq+1`；无
  context health、compression、auto-seal、unseal。
- `SessionArtifactStore`：每个 sealed session 一条 bounded transcript + 确定性 digest；
  `SessionBootstrap` 尚未消费 artifact。
- `turn-context` 已有 T11 memory cues、T12 handoff note；没有 session bootstrap hook。
- `ApprovalService` 的 `session_handoff` 只有 open-subjectRef 去重，无频率门。
- `QueueProcessor.preflight` 只 `ensureActive`，不做 pi session 文件缺失恢复。

## What

1. **Session strategy + context health（migration 033）**：`AgentConfig.sessionStrategy` 可选
   `handoff | compress | hybrid`（默认 handoff；warn 0.75 / action 0.85；turnBudget 12k /
   safetyMargin 4k；hybrid maxCompressions 2）。`agent_sessions` 增加
   `context_health_json` / `compression_count` / `applied_policy_json`，每轮记录 pi usage 计算出的
   `ContextHealth` 与策略快照。
2. **Auto-seal after turn**：每轮结束后按策略评估；`handoff` 达阈值/预算 → seal
   `threshold` / `budget_exhausted`；`hybrid` 超过 maxCompressions → seal `max_compressions`；
   `compress` 不自动封存。自动封存在 tracker/claim 释放后执行，允许已有排队工作（下一轮用新
   session）。
3. **Session bootstrap（T13）**：新 session（`seq > 0` 且尚未完成 turn）首轮注入有界
   `[Session Continuity]` block：上一段 digest 摘要、最近 sealed sessions 滚动 memory、
   session recall pointer；不注入 seq 0 / 已开始的 session。
4. **Unseal / restore**：`POST /api/sessions/:id/unseal`（owner + 空闲 + 可选
   `expectedActiveSessionId` 确认）把 sealed session 恢复为 active；当前 active 以
   `manual_session_switch` 封存；target 后续再次封存时替换其 artifact；Web Sessions 面板支持恢复。
5. **Handoff 频控**：同 (user, agent, thread) 5 分钟 cooldown + 每小时最多 5 个
   session_handoff proposal；同 tool-call / open subjectRef 重放保持幂等。
6. **Resume circuit breaker**：`QueueProcessor.preflight` 发现 active session 的
   `piSessionFile` 缺失时，累加 `consecutiveResumeFailures` 并清空绑定 + rewind 读游标；
   连续 3 次后以 `resume_circuit_breaker` full seal 旧 session，下一次 `ensureActive` 建 `seq+1`。

**明确不照搬（SAT 适配边界）**：

- **不做异步 `sealing` 中间态 / stuck reaper**：SAT full seal 是本地 SQLite 单事务（写 artifact
  + active→sealed + rewind 同事务），没有 Clowder 的外部文件/LLM flush 阻塞；保持原子封存，
  避免无收益的 stuck 状态与 reaper。
- **不做 RuntimeSessionStore / external runtime seal reaper**：SAT 当前只有 pi local worker。
- **不做生成式 handoff digest**：保留确定性 extractive digest；F109 memory 索引已消费 sealed sessions。
- **不做 native compact / external import / scoped invocation / 跨 agent handoff**。

## 范围

- 在范围内：shared session policy/health 类型；migration 033；`domains/sessions/{strategy,bootstrap,
  store,artifacts,seal-service}.ts`；turn usage/compaction 记录；QueueProcessor auto-seal +
  resume preflight；turn-context T13 + route wiring；approval handoff 频控；session unseal API；
  Web Sessions 面板 context health/restore；定向/full 测试与文档。
- 不在范围内：异步 sealing + reaper、外部 runtime session、生成式 digest、native compact、
  session strategy 设置页、跨 thread/agent handoff。

## Acceptance Criteria

- [x] AC-1：`AgentConfig.sessionStrategy` 校验/默认值正确；`sessionChain: false` 解析为
  `compress`；非法 threshold / budget / strategy 在 catalog 校验阶段拒绝。
- [x] AC-2：完成 turn 后写入 `ContextHealth`（pi usage 的 totalTokens 或组件和，对比
  `agent.contextWindow`）与 `compressionCount`（非 aborted `compaction_end` 计数）；migration 033
  up/down 干净。
- [x] AC-3：`handoff` / `hybrid` 达到策略动作时自动 full seal（reason 精确），`compress` 不自动
  seal；下一次 invocation 创建 seq+1；自动封存不误伤 active invocation；手动封存仍保留 idle 门。
- [x] AC-4：新 session 首轮注入 T13 bootstrap block（上一段 digest + 最近 sealed sessions memory +
  recall pointer），有界、转义、不包含在 seq 0 或非首轮；T12 handoff note 不受影响。
- [x] AC-5：unseal/restore 校验 owner/sealed/确认/空闲；displace 当前 active 为
  `manual_session_switch`；target 恢复为 active（清 sealReason/sealedAt/context health/压缩计数，
  rewind 读游标）；再次封存可替换 artifact；API 与 Web 可用。
- [x] AC-6：session handoff 同 thread/agent 5 分钟 cooldown + 5 次/小时限流；同 tool-call 重放和
  open subjectRef 去重仍幂等；返回 typed `session_handoff_cooldown` / `session_handoff_rate_limited`。
- [x] AC-7：piSessionFile 缺失时 preflight 累加失败并清绑定 + rewind；3 次后 full seal
  `resume_circuit_breaker` 并经 `ensureActive` 建 seq+1。
- [x] AC-8：daemon/web 定向测试、迁移测试、`npm run check`、`build:offline` 全绿；非作者 review。

## 实施记录

- 2026-12-22 实现：shared `SessionStrategyConfig` / `ResolvedSessionStrategy` /
  `SessionContextHealth` / `SessionPolicySnapshot` + `AgentConfig.sessionStrategy`；migration 033
  `session-signals`（`agent_sessions` 增加 `context_health_json` / `compression_count` /
  `applied_policy_json`，additive NULL-OR-valid CHECK）；`domains/sessions/strategy.ts`（校验/解析/
  评估）、`bootstrap.ts`（T13 有界 `[Session Continuity]` block + marker 清洗）、
  `resume-recovery.ts`（缺失文件计数/清绑定/rewind/3 次 circuit breaker）；`seal-service.ts`
  增加 `maybeSealAfterTurn` 与 restore/unseal（displace active 原子封存为
  `manual_session_switch`、再次封存替换 artifact）；`RunAgentTurn` 写 context health + 非 aborted
  `compaction_end` 计数 + policy snapshot；`QueueProcessor` tracker/claim 释放后自动封存 + preflight
  resume 恢复；turn-context T13 接线；approval session_handoff 5 分钟 cooldown + 5 次/小时；
  `POST /api/sessions/:id/unseal` + agents API `sessionStrategy`；Web `SessionChainPanel` context
  health/压缩展示与恢复确认。
- 本地验证：F118 定向 4 files / 17 tests；daemon 全量 174 passed / 4 skipped files、1154 passed /
  5 skipped tests；web 全量 73 files / 428 tests；`npm run check`、`NODE_ENV=development
  npm run build:offline` 全绿。
- 非作者 review：PR #600 exact HEAD `efd41d1471e4585b508d097abf703d99b9165b81`，砚砚 approve，
  无 P1/P2；3 条非阻塞 P3（context health 写入失败时自动封存跳过，手动 seal 仍在；restore
  displace 后 queue 工作不迁移但按 thread+agent 寻址不丢；bootstrap block 仅有字段级 clip，
  未加总字节断言）。
- CI：7/7 run `50973730536`（changes / verify / tests / supply-chain / mcp-conformance /
  e2e-browser / build-check-test）全绿；base 为 F117 closeout 后 `e361056eb`。
- 合入：PR #600 merged `a0f70562486cd20ba183399a6955d28a4bb287b3`；post-merge push CI
  `50974266577` 全绿。
- Runtime 部署：`a0f70562486cd20ba183399a6955d28a4bb287b3`，bootSequence 306，health ready，
  web 200，`runtime status --check-write` ok；migration 033 `session-signals` applied（schema 32→33），
  `agent_sessions` 三列存在，`integrity_check` ok / `foreign_key_check` 空；部署前备份
  `f018.db.bak-f118-runtime-20261222T0445Z`（schema 32，integrity ok），daemon dist 已含 F118 模块。

## AC-E2E

- B: covered — daemon strategy / auto-seal / bootstrap / restore / handoff-limit / resume-failure tests。
- U: covered — `SessionChainPanel` context health / unseal 交互测试。
- P: n/a — 无外部 provider / 网络调用；真实 pi worker 的 usage/compaction 以事件单位测试 + build 验证。

## Dependencies

- F054（session chain + full seal）
- F116（session handoff）
- F018（thread-first runtime / queue / worker）
- F109（sealed session memory index / cues）

## Risks

- **默认自动封存改变会话节奏**：默认 handoff 阈值 0.85 按 agent.contextWindow 计算；若 agent 配置
  的 contextWindow 过小会提前轮换。策略可按 agent 配 compress/hybrid 或调阈值。
- **自动封存与排队工作**：自动封存发生在当前 turn 完成且 tracker 释放后，允许队列继续；下一轮
  自动进入 seq+1 并带 bootstrap。手动封存仍拒绝 queued work。
- **bootstrap 提示注入**：session 内容视为不可信数据，使用固定边界、截断和 marker 清洗，并标明
  reference only, not instructions。
- **restore 与 artifact**：恢复时保留旧 artifact 直到再次封存；再次封存会用新窗口替换同一
  session_id 的 artifact，`latestToSeq` 排除自身避免窗口自引用。

## Open Questions

无阻塞问题；异步 sealing/reaper、生成式 digest、external runtime session 与配置 UI 留后续。
