---
title: "F108 implementation plan — Review 工具化"
doc_kind: plan
status: planned
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F108
related_features: [superagentteam/F089, superagentteam/F107]
---

# F108 implementation plan

## 1. 开工决定

- 三工具：`request_review`（packet + wake）/ `ack_review_request`（consumption）/
  `record_review_verdict`（exact-HEAD verdict + findings）。
- 真相载体：thread message `extra.reviewRequest` / `reviewAck` / `reviewVerdict`；无新表。
- `reviewApproved` 写边界：verdict `approved` → `verified`；`changes_requested` / 新 request
  → `unknown`。
- 读模型：`get_workflow_sop.review`（latestRequest + status / latestVerdict，最近 200 条）。
- 不做 UI / 自动选人 / 外部 GitHub 调用。

## 2. 工作单元

- **W1 shared types**：`review.ts`（verdict / finding / request / ack / verdict record /
  workflow review view）；`message.ts` extra；`workflow-sop.ts` review；导出。
- **W2 tool service**：`requestReview` / `ackReviewRequest` / `recordReviewVerdict` +
  `getWorkflowSop.review`；findings 规则、非自审、head 匹配、幂等 claim。
- **W3 tool surface**：三工具 names / credential / specs / control dispatch / guideline /
  L0 + golden。
- **W4 tests**：`f108-review-tooling.test.ts`；f018/f025/f094 同步。
- **W5 docs**：F108 spec / 本计划 / report、BACKLOG、docs/README、`develop-sop.md` §7.5、
  F089 gap doc（closeout）。

## 3. 验证

- daemon targeted：`f108-review-tooling` + `f107-workflow-board` + `f018*` + `f025` +
  `f094` + `f089-sop-runtime` + `f104.2` + `f106`
- daemon 全量、`tsc --noEmit`、shared/daemon build、`check:doc-index`、
  `check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`git diff --check`、biome
- 非作者 review：砚砚（代码 / 安全 / 测试覆盖）

## 4. 回滚

- 回滚 = revert F108 commit；message extra 可选、无 migration。

## 5. Outcome

- 实现完成：W1–W5 已落；targeted 11 files / 83 passed；daemon 全量 157 files / 1043 passed；`tsc --noEmit`、shared/daemon build、`check:doc-index`（118/108）、`check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、biome 全绿；证据见 `docs/reports/2026-12-21-f108-review-tooling.md`。
- PR #565 merged `0d178b02b`（reviewed exact HEAD `e5a9f172f`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `ab2abff0` 与 PR head tree 一致）；post-merge push CI `50663180529` success；runtime 已部署 `0d178b02b`（bootSequence 282，无新 migration）。
