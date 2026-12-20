---
title: "F108 review tooling — request_review / ack_review_request / record_review_verdict"
doc_kind: report
status: active
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F108, superagentteam/F089, superagentteam/F107]
---

# F108 review tooling — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f108-review-tooling`, branch `feat/f108-review-tooling`,
> base `c1a21a5b0`（F107 closeout）。
> Direction: operator 2026-12-21「建三个任务 1）Feature index 2）Workflow board 读取 + checks
> 3）Review 工具化，按照顺序依次开发完成」；并兑现砚砚 F107 review P3：review verdict →
> `checks.reviewApproved = verified` daemon 写入方。
> PR / merge 记录合入后 closeout 补。

## 1. 交付（W1–W5）

- **W1 shared types**：`review.ts`（`ReviewVerdict` / `ReviewFinding` /
  `ReviewRequestRecord` / `ReviewAckRecord` / `ReviewVerdictRecord` /
  `WorkflowReviewView`）；`StoredMessage.extra` 增 `reviewRequest` / `reviewAck` /
  `reviewVerdict`；`WorkflowSopView.review`。
- **W2 tool service**：
  - `request_review`：校验非自审、`subjectRef`、完整 40/64 hex `reviewedHeadSha`、
    `acceptedSourceRef`/`acceptedRevision` 成对、`evidenceRefs`；写
    `extra.reviewRequest` + `message_wake` 唤醒 reviewer；`piExtToolCallId` replay 幂等；
    有 bulletin 时把 `checks.reviewApproved` 重置 `unknown`。
  - `ack_review_request`：reviewer-only；写 `extra.reviewAck`（幂等）；
    `pending` → `acknowledged`。
  - `record_review_verdict`：reviewer-only 且非 requester；head 必须等于 request
    （`review_head_mismatch`）；同 request 唯一 verdict（`review_already_verdict`）；
    findings 必带 severity + stance（approved/commented 禁 P1/P2 fix；changes_requested
    需 ≥1 P1/P2 fix）；写 `extra.reviewVerdict`；`approved` → `reviewApproved = verified`，
    `changes_requested` → `unknown`（bulletin CAS，一次重试）。
  - `getWorkflowSop.review`：最近 200 条消息里 latestRequest（pending/acknowledged/
    verdicted）+ latestVerdict。
- **W3 tool surface**：三工具加入 names / credential allowlist / SPECS / control dispatch /
  guideline / `assets/l0/a2a.md` + golden；新错误码 `review_request_not_found` /
  `review_not_reviewer` / `review_head_mismatch` / `review_already_verdict`。
- **W4 tests**：`packages/superagentteam-daemon/test/f108-review-tooling.test.ts`（5 tests）；
  f018/f025/f094/f107 同步。
- **W5 docs**：F108 spec、`0089` plan、本报告、BACKLOG、docs/README、
  `docs/sop/develop-sop.md` §7.5。

## 2. Verification

- targeted（daemon）：`f108-review-tooling` / `f107-workflow-board` / `f106-feature-index` /
  `f025-tool-schema` / `f018-r3-b-multi-mention` / `f018-r5-a-tool-bridge` /
  `f094-prompt-assets` / `f089-sop-runtime` / `f089-sop-turn-plan` /
  `f018-r4-thread-context` / `f104.2-lease-return-custody` **11 files / 83 tests passed**。
- daemon 全量：**157 files passed / 4 skipped；1043 tests passed / 5 skipped**。
- 类型 / 构建：`tsc --noEmit`、`superagentteam-shared` / `superagentteam-daemon` build 通过。
- 静态门禁：`check:doc-index`（118 feature docs / 108 BACKLOG rows）、
  `check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`git diff --check`、biome 通过。

## 3. Rollback

- 回滚 = revert F108 commit；message extra 可选、bulletin 字段可选，无 migration。

## 4. Review / merge

- Review：砚砚（缅因猫 glm5.3f）approve，exact HEAD `e5a9f172f`，无 P1/P2（3 条非阻塞 P3：bulletin CAS 在 verdict 事务外、deleted request 未检 deletedAt、immutable 扫 200 条窗口）。
- CI：PR #565 7/7 全绿（run `50662318159`）。
- Merge：PR #565 merged `0d178b02b`（merge tree `ab2abff0` 与 PR head tree 一致）；post-merge push CI `50663180529` success。
- Runtime：已部署 `0d178b02b`（bootSequence 282，health ready，web 200，write path ok；无新 migration；备份 `f018.db.bak-f108-runtime-20261220T1829Z`）。
