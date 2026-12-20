---
feature_ids: [superagentteam/F108]
related_features: [superagentteam/F089, superagentteam/F107]
topics: [review, verdict, exact-head, consumption, sop-platform, a2a-tool]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21：建三个任务 1）Feature index 2）Workflow board 读取 + checks 3）Review 工具化，按照顺序依次开发完成"
---

# F108: Review 工具化 — review packet / exact-HEAD verdict / consumption / receive-review

> **Status: implemented — PR #565 merged `0d178b02b`（reviewed exact HEAD `e5a9f172f`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `0d178b02b`（bootSequence 282，无新 migration）。** — 依赖 F089（SOP / gates / `record_sop_gate`）与 F107（checks / workflow board）。
> 实施计划：`docs/plans/0089-f108-review-tooling.md`。

## Why

F089 缺口复核把「Review 工具化」列为 P0：当前 review 依赖 skill 文本 + 聊天 +
`superagentteam_record_sop_gate`；没有 review packet、没有 exact-HEAD verdict 记录、
没有请求消费（consumption）记录、也没有 receive-review 的轮次闭环。结果：

- 旧 approval 是否覆盖新 HEAD 只能靠人记；
- findings 的 severity / stance 没有结构化载体；
- F107 的 `checks.reviewApproved` 只能靠 agent `attested`，没有 daemon 侧 `verified`
  写入方（砚砚 F107 review P3 预置的闭环点）。

## Current State / 现状基线

- `record_sop_gate`：单点签 gate 决策（`design_gate` / `quality_gate` / `review_gate` /
  `merge_gate` / `acceptance_gate` / `completion_gate`）→ thread message
  `extra.sopGate`；无 request / findings / exact-HEAD 绑定。
- F107：bulletin `checks.reviewApproved` 存在，agent 只能写 `attested` / `unknown`，
  `verified` 保留给 daemon 证据但目前无 writer。
- 没有 review request packet、ack / consumption、verdict 记录；review 轮次只在聊天里。

## What

1. **Review packet / request**：`superagentteam_request_review`
   - 输入：`reviewerAgentId`、`subjectRef`（如 `pr:owner/repo#565`）、`reviewedHeadSha`
     （完整 40/64 hex）、`summary`、可选 `acceptedSourceRef` / `acceptedRevision`、
     `evidenceRefs`。
   - 校验 reviewer 存在且 enabled、不能自审（reviewer ≠ caller）、head 为完整 hex、
     acceptedSource 成对且格式合法。
   - 写 thread message `extra.reviewRequest` + `message_wake` 唤醒 reviewer（幂等
     piExtToolCallId replay）。
   - 若 thread 有 active SOP bulletin：把 `checks.reviewApproved` 重置为 `unknown`
     （新 review 需求不继承旧 approval）。
2. **Consumption**：`superagentteam_ack_review_request({ requestId })`
   - reviewer-only；写 `extra.reviewAck`（幂等）；读模型把 request 状态从 `pending`
     推进到 `acknowledged`。
3. **Exact-HEAD verdict**：`superagentteam_record_review_verdict`
   - 输入：`requestId`、`reviewedHeadSha`、`verdict`（`approved` / `changes_requested` /
     `commented`）、`findings[]`（每项 `severity: P1|P2|P3` + `stance: fix|accept` +
     `summary`，可选 `file`/`line`）、可选 `summary`。
   - reviewer-only（caller = request.reviewerAgentId，且 ≠ requester）；`reviewedHeadSha`
     必须等于 request 的 head（否则 `review_head_mismatch`）；一个 request 只能有一个
     verdict（immutable；复审开新 request）。
   - findings 规则：`approved` / `commented` 不能有 `P1/P2 + fix`；
     `changes_requested` 至少一条 `P1/P2 + fix`。
   - 写 `extra.reviewVerdict` message；daemon 侧写 bulletin：
     `approved` → `checks.reviewApproved = "verified"`（兑现 F107 的 daemon 写入方）；
     `changes_requested` → `"unknown"`；`commented` 不改。
4. **receive-review 闭环**：作者按 findings 修复后用新 `reviewedHeadSha` 再开
   `request_review`（新 requestId，旧 approval 不覆盖新 HEAD）；verdict 历史保留在
   thread message 中。
5. **读模型**：`get_workflow_sop` 增加 `review: { latestRequest (含 status), latestVerdict }`；
   `thread_context` / `latestGates` 语义不变。

**明确不做**：不做 Hub UI；不自动改 task / PR 状态；不引入第二套 verdict 账本
（message extra 即真相）；不自动调用外部 GitHub API；不做跨 thread 聚合。

## 范围

- 在范围内：shared review types / message extra / workflow view、tool-service 三工具 +
  `getWorkflowSop.review`、tool surface / credential allowlist / control dispatch /
  guideline / L0 + golden、测试与文档。
- 不在范围内：UI、PR 状态同步、自动 review 派发（role-target 仍由 F092 选人）、
  review skill consumption 计量（skill 版本绑定）、external/cloud review 产品面。

## Acceptance Criteria

- [x] AC-1：`superagentteam_request_review` / `ack_review_request` / `record_review_verdict`
  注册在 names / credential allowlist / SPECS / control dispatch / guideline / L0 +
  golden；worker credential 可调用。
- [x] AC-2：request_review 校验非自审、head 完整 hex、acceptedSource 成对；写
  `extra.reviewRequest` 并通过 `message_wake` 唤醒 reviewer；piExtToolCallId replay
  幂等；有 bulletin 时 `reviewApproved` → `unknown`。
- [x] AC-3：ack_review_request 仅 reviewer 可调用；写 `extra.reviewAck` 幂等；状态
  `pending` → `acknowledged`。
- [x] AC-4：record_review_verdict 仅 reviewer 且非 requester；head 必须匹配 request
  （`review_head_mismatch`）；同 request 二次 verdict → `review_already_verdict`；
  findings 规则（approved/commented 禁 P1/P2 fix；changes_requested 需 ≥1 P1/P2 fix）；
  `approved` → bulletin `reviewApproved = verified`，`changes_requested` → `unknown`。
- [x] AC-5：`get_workflow_sop.review` 返回 latestRequest（含 status）与 latestVerdict；
  新 request 重置 `reviewApproved`、旧 approval 不覆盖新 HEAD；最近 200 条消息有界。
- [x] AC-6：新增 `f108-review-tooling.test.ts`；f018/f025/f094 精确清单与 golden 同步；
  `tsc --noEmit`、targeted/full daemon tests、doc/static 门禁全绿；非作者 review。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f108-review-tooling.test.ts`
  （request / ack / verdict / checks verified / rounds / surface）。
- U: n/a — 只读 / A2A 工具面，无 Hub UI 变化。
- P: n/a — 不新增外部 provider / 外部网络调用。

## Design decisions

1. **message extra 为真相**：`extra.reviewRequest` / `reviewAck` / `reviewVerdict`
   挂在 durable thread message 上（与 `sopGate` 同构），不建新表；读模型扫最近 200 条。
2. **requestId = request message id**：O(1) 精确定位，不依赖扫描窗口。
3. **immutable verdict**：一个 request 一个 verdict；复审必须新 request（新 HEAD）。
4. **verified 写入方**：verdict approved 是 daemon 侧证据 → `reviewApproved=verified`；
   新 request / changes_requested 回落 `unknown`。
5. **findings 机器可校验**：severity + stance 必填；`P1/P2 + fix` 是 blocking。

## Dependencies

- F089（SOP / gates / `record_sop_gate`）
- F107（checks / `get_workflow_sop` / bulletin 更新）

## Risk

- 读模型 `review` 与 `latestGates` 同为 200 条消息窗口：超长 thread 的旧 request 不在
  窗口内（返回窗口内最新）。
- reviewer 选择仍由调用方显式指定（F092 role target 可另行选人；本工具不做自动选人）。
- 并发：bulletin 更新走 CAS；版本冲突时 verdict 仍记录，check 下次 request/verdict 收敛。

## Open Questions

- 无阻塞项。
