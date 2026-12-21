---
feature_ids: [superagentteam/F116]
related_features: [superagentteam/F089, superagentteam/F054, superagentteam/F090]
topics: [session, handoff, continuity, a2a-tool, approval, agent-proactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：1-5 都做，建 5 个 task，连续完成开发（F116 propose_session_handoff）"
---

# F116: Session 接力 — agent 主动提议封存并交接

> **Status: implemented** — 依赖 F089（Agent 主动能力 P2 #4）；Clowder 参考 F225（cat-initiated session handoff）。

## Why

长 thread 里 session 上下文会越来越重。SAT 已有 F054 手动 full seal + session chain（transcript/digest）
与 circuit-breaker lightweight seal，但**只有 operator 手动封存 / 系统被动触发**：agent 不能在
「刚 commit、测试绿、下一步明确」的干净断点主动把任务接力给下一段 session，也不能把高保真交接
留言（五件套）直接带进下一段起点。

## Current State / 现状基线

- `AgentSessionStore`（thread×agent 单 active + `seq`）；`SessionSealService.seal()` 要求无 active
  invocation 且无排队工作，封存时写 transcript/digest 并 rewind read cursor。
- F090 approvals：`approval_requests` + Needs Me + 决策 receipt + materialize 重试路径；
  目前 proposal kind 只有 `scheduler` / `thread`。
- turn-context pipeline：S1/S2/T4–T11 hook（含 T11 memory cues）；无 session handoff 注入点。
- A2A 工具面无 session handoff 工具。

## What

1. **新审批 proposal kind `session_handoff`**（F090 复用）：`sessionId` / `sessionSeq` + 五件套
   `done` / `nextSteps` / `worktreeBranch?` / `commits?` / `gotchas?`。`planMd` 渲染完整五件套；
   `subjectRef = session_handoff:<sessionId>`（同 session 重复提议自动 dedupe）。
2. **A2A 工具 `superagentteam_propose_session_handoff`**：解析当前 active session（`sessions.getActive`），
   校验五件套（`done`/`nextSteps` 必填 ≤4000；`worktreeBranch` ≤200；`commits` ≤20 项；
   `gotchas` ≤4000），创建 approval，返回 approvalId / cardMessageId / proposal。
3. **批准后 materialize**：调用 `SessionSealService.seal(sessionId, operatorUserId, "cat_initiated_handoff")`；
   成功 → 写 `session_handoff_notes`（migration 031）+ 标记 materialization succeeded + 结果消息；
   失败（如 agent 正忙/有排队）→ materialization failed，决定保留，可经既有
   `POST /api/approvals/:id/materialize` 重试。
4. **下一段注入**：同 agent 下一次 turn 组装时，`SessionHandoffStore.claimForTurn(threadId, agentId)`
   取最新未消费 note 并标记 consumed；turn-context 新增 hook T12 输出
   `### Session handoff (from previous session)` prompt block（只注入一次）。
5. **Web ApprovalCard**：展示 session handoff 提案摘要（done / nextSteps / branch / commits / gotchas）；
   详情仍有完整 planMd。

**明确不做**：自动阈值 handoff、跨 thread / 跨 agent 交接、operator 编辑五件套（可 reject 后重提）、
独立 handoff 历史页（审批卡 + note 表留审计）。

## 范围

- 在范围内：shared `SessionHandoffProposal`、`domains/sessions/handoff.ts` + store、migration 031、
  approvals service/readProposal/materialize、A2A tool + deps、turn-context T12 + route 注入、
  ApprovalCard 展示、测试与文档。
- 不在范围内：自动封存策略、session 恢复/restore、handoff 历史 UI。

## Acceptance Criteria

- [x] AC-1：`superagentteam_propose_session_handoff` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / guideline / L0。
- [x] AC-2：输入校验（done/nextSteps 必填、长度、commits 形态、branch/gotchas）；无 active session
  fail loud；同 session 重复提议 dedupe。
- [x] AC-3：批准后 `session_handoff_notes` 落库 + session 以 `cat_initiated_handoff` 封存；
  拒绝不封存；seal 被拒（busy）时 materialization failed 且可重试。
- [x] AC-4：下一段 session 的第一次 turn context 含 `### Session handoff` block（内容为五件套），
  第二次 turn 不再注入；不串 agent / thread。
- [x] AC-5：migration 031 up/down 干净；审批卡展示 proposal 五件套。
- [x] AC-6：daemon / web 定向测试、`npm run check`、`build:offline` 全绿；非作者 review。

## AC-E2E

- B: covered — daemon handoff store / approval materialize / seal / turn-context 注入测试。
- U: covered — ApprovalCard session_handoff 展示（React Testing Library）。
- P: n/a — 无外部 provider / 网络调用。

## Design decisions

1. **复用 F090 proposal + materialize**：operator 审批、receipt、失败重试全部沿用；不新造审批。
2. **note 存独立表（migration 031）**：`session_handoff_notes` 与 session 生命周期分离；`claimForTurn`
   一次性消费，保留审计行。
3. **T12 hook 注入而不是塞 messages**：高保真 block 直接进 turn context，不污染 thread 历史；
   approval 卡 + planMd 已保留五件套可见性。
4. **seal 失败不丢决定**：materialization failed 可重试；operator 不需要重新批准。

## Dependencies

- F054（session chain + full seal）、F090（approval + materialize）、F093/F109（turn-context pipeline）。

## Risk

- seal 时 agent 正忙：materialization failed + 可重试（明确提示）。
- note 消费在 turn 组装时：若该 turn 失败，note 已标记 consumed（DB 行仍保留可查）；v1 接受。
- 审批卡五件套过长：planMd 上限 16k，字段各自设上限。

## Open Questions

- 无阻塞项；自动 handoff 策略 / 历史 UI 留后续。

## 实施记录

- 2026-12-22 实现：shared `SessionHandoffProposal`（kind `session_handoff`）+ `ApprovalProposal` union；
  migration 031 `session_handoff_notes`（STRICT、`session_id UNIQUE`、pending partial index）；
  `domains/sessions/handoff.ts`（五件套校验 + `claimForTurn` 一次性消费 + T12 prompt block）；
  approval readProposal/secret scan/materialize（seal `cat_initiated_handoff` + note，busy/post-seal
  note 写失败保留决定并可重试）；A2A `superagentteam_propose_session_handoff`（surface/credential/
  control/guideline/L0）；T12 turn-context hook；Web ApprovalCard/NeedsMe 接力提案与结果四态。
- 本地验证：daemon 169 files / 1130 tests、web 72 files / 425 tests、`npm run check`、`build:offline` 全绿；
  `f116-session-handoff.test.ts` 覆盖 surface / 校验去重 / accept-reject-busy-retry / note recover /
  T12 注入隔离；`approval-card-session-handoff.test.tsx` 覆盖 Web 四态。
- 非作者 review：PR #595 exact HEAD `4d503d5a352fe2a3a62a4482edb85c8d990df5cf`，砚砚 approve，
  无 P1/P2；3 条非阻塞 P3（claim 取最新时同 agent/thread 全量 retire 旧 pending；commits 上限由
  proposal 输入层控制，store 层只做 JSON array 校验；detail 预检 + seal 执行两段，正确性由 seal
  内部 CAS 保证）。
- CI：7/7 run `50873237057`（changes / verify / tests 9m46s / supply-chain / mcp-conformance /
  e2e-browser / build-check-test）全绿；base 经 #596 更新 F115 closeout 后 normal merge
  `04420bfbf`（仅 BACKLOG/README 邻近行冲突，双方保留，continuity comment 已留）。
- 合入：PR #595 merged `da8d34b8ca00f8d8c39a6c44245c522377f98bd9`；post-merge push CI `50875352114`。
- Runtime 部署：`da8d34b8ca00f8d8c39a6c44245c522377f98bd9`，bootSequence 303，health ready，
  web 200，`runtime status --check-write` ok；migration 031 applied；部署前备份
  `f018.db.bak-f116-runtime-20261221T1905Z`，integrity ok。
