---
title: "F112 implementation plan — agent propose_thread"
doc_kind: plan
status: done
created: 2026-12-21
updated: 2026-12-22
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F112
related_features: [superagentteam/F112, superagentteam/F090, superagentteam/F018, superagentteam/F073]
---

# F112 implementation plan

来源：`docs/features/F112-propose-thread.md`；operator 2026-12-21「下一个实现 Thread 提议 agent propose_thread」。

## 1. 目标与范围

- 新增 A2A tool `superagentteam_propose_thread`，只创建 `approval.request`（`proposal.kind="thread"`），
  operator 在现有 ApprovalCard / Needs Me 审批；批准后 materialize 创建 thread + seed。
- 复用 F090 `approval_requests.proposal_json` + `materialization_*`；不建第二表、不做 migration。
- 不在 v1 做 approval-time edit / reportingMode / parent hierarchy / group/pin。

## 2. 关键契约

- `ApprovalProposal = SchedulerProposal | ThreadProposal`；旧 scheduler / generic approval 兼容。
- `propose_thread` 输入：title / why / projectPath? / initialMessage? / preferredAgents? /
  expiresInMs? / supersedesApprovalId?；projectPath 省略继承 source，显式非法 fail loud。
- thread 创建：确定性 `threadId`（approvalId 派生）；createdBy=operator；titleSource=agent；
  preferredAgents 非空时写入；seed message 确定性 ID、requester-authored、`extra.crossPost` 指向 source；
  首位 routable preferred agent 一次 seed wake（queue source/attempt 幂等）。
- 权限：agent 无 decide；operator-only decision + CSRF + revision CAS + operationId；requester 可 withdraw。
- 失败可重试（现有 materialize endpoint / Needs Me）；重试不重复 thread/seed/wake。

## 3. 工作单元

| W | 内容 | 出口 |
|---|---|---|
| W1 | shared `ThreadProposal` / `ApprovalProposal`；thread proposal builder/validator；tool surface/credential/control/tool-service 接线 | tool 调用只生成 approval card，不建 thread |
| W2 | ApprovalService generic proposal parsing + thread materialization（thread/seed/preferredAgents/wake/retry） | daemon tests 覆盖 approve/reject/withdraw/retry/idempotency |
| W3 | ApprovalCard thread proposal UI + materialization 打开新 thread；ThreadPage/NeedsMePage 接线 + web tests | 1440/390 可读，scheduler/generic 不回归 |
| W4 | docs/BACKLOG/README 同步 + targeted/full 验证 + review/merge/部署/closeout | 全部检查与 PR 证据 |

## 4. 验证

- daemon 定向：`f112-propose-thread.test.ts`（builder / tool / approval decision / materialize / retry / withdraw /
  cross-user / invalid input / secret / queue wake / 幂等）。
- F090 回归：`f090-approval-service.test.ts`、`f090-approval-tool.test.ts`、`f090-approval-api.test.ts`。
- web：`approval-card-thread-proposal.test.tsx` + `ApprovalCard`/NeedsMe/ThreadPage 既有测试 + typography。
- 构建 / 静态：`build:offline`、`npm run check`、根 `tsc --noEmit`、daemon/web 全量、可运行的 E2E。

## 5. 回滚

- 无 migration / 无新表；revert 本 PR 即移除 `propose_thread` tool、thread proposal 分支与 UI；
  既有 approval_requests 行保留（旧版本会忽略 `kind:"thread"` proposal 的渲染，或用前先 revert）。
- 已创建的 thread / seed 不删除；需要时按 thread 软删除流程处理。

## 6. Outcome

- 已实现并合入 PR #582（merge `4d6b62d6608b494cce1f0699a2622842c3202fbc`；reviewed exact HEAD
  `46a72640807c87af2e3be4515d2db14a7e54a04d`，砚砚 approve 无 P1/P2）；无 migration / 无新表。
- 验证：daemon 164 passed / 4 skipped（1086 tests passed / 5 skipped）；web 67 files / 397 tests；
  根 `tsc --noEmit`、`npm run check`、`build:offline`、E2E trigger guard 全绿。
- 部署：runtime `4d6b62d66`，bootSequence 292；备份 `f018.db.bak-f112-runtime-20261221T1442Z`；
  `GET /api/needs-me` 真机只读 smoke 200。

## 7. Phase 2 — Clowder F128 全量对齐（2026-12-22 重开）

operator：「不要建新feature，F112重开啊」。在 F112 内补齐 Clowder F128 对齐（见 feature doc §9）。

| W | 内容 | 出口 |
|---|---|---|
| W5 | shared `ReportingMode`/`DeclaredWorkMode`/Thread 字段/`ThreadProposal` 扩展；migration 030（threads 3 列 + approval overrides/revision 列）；ThreadStore 读写 | schema up/down + store 测试 |
| W6 | builder + materialization 对齐：parentThreadId / reportingMode / declaredWorkMode / preferredAgents 默认 [] / participants / pinned / seed 主 Thread 头 + salutation + routing creds / #ideate 多 target wake | daemon 定向测试 |
| W7 | approval-time overrides + revision request（API/service/store）；ApprovalCard 展示/编辑/要求修改；NeedsMe/ThreadPage 接线 | daemon + web 测试 |
| W8 | docs（F112/plan 0095/BACKLOG/README/F089 gap）+ full verification + review + merge + runtime deploy（migration 030）+ closeout | PR + runtime 证据 |

验证：`f112-clowder-parity.test.ts` + `approval-card-thread-parity.test.tsx` + 既有 F090/F112 回归 + 全量 daemon/web +
`npm run check` + `build:offline` + E2E trigger guard。

**Phase 2 Outcome（2026-12-22）**：已实现并合入 PR #585（merge `22e62a5a60516cec1d1576d88a56f1070259f0cf`；
reviewed exact HEAD `2c6fa6ec4a1e20bf7cd823132bc8b67c3d026061`，砚砚 approve 无 P1/P2）；migration 030 已应用；
runtime `22e62a5a6`（bootSequence 298）；备份 `f018.db.bak-f112p2-runtime-20261221T1632Z`；验证 daemon 165 files /
1104 tests、web 69 files / 409 tests、`npm run check`、`build:offline` 全绿。
