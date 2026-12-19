---
title: "F101 implementation plan — PR 跟踪增强（inline review comments / 评论分页 / 停止恢复体验）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F101
related_features: [superagentteam/F096, superagentteam/F097, superagentteam/F100, superagentteam/F095]
---

# F101 implementation plan

落地 `docs/features/F101-pr-tracking-enhancements.md`：在 F096 的 PR 跟踪与 F097 的 `automationState` 之上补齐
inline review comments、评论分页与停止/恢复体验。**无新 migration**（`automation_state_json` additive JSON）。

## 1. 开工决定

- **抓取分层**：`PrFetcher.fetchPr(url, { comments?: boolean })`；PR 跟踪传 `{ comments: true }`，F100 wait 谓词不传
  （只取状态，1 次 `gh pr view`）；PR 跟踪 = 1 次 `gh pr view`（state 字段）+ 3 次 `gh api --paginate --slurp`
  （`issues/N/comments`、`pulls/N/reviews`、`pulls/N/comments`）。
- **inline 评论**：归为 `kind="review_comment"`，带 `path` / `line`（`line ?? original_line`）；进入同一 `(createdAt, id)` 游标、
  `commentCount`、`lastComment`、唤醒消息（`@author (review_comment path:line): 摘要`）与 PR 卡。
- **分页**：`gh api --paginate --slurp` 输出 `[[...],[...]]`，`flattenRestPages` 展平后合并三路并按 `(createdAt,id)` 排序；
  `compareCommentIds` 对数字 id 按数值比较。
- **停止/恢复**：终态（merged/closed）隐藏停止/恢复按钮 + 「已终态 · 停止轮询」；stopped 显示「已停止跟踪 · 停止于 X 前」、
  隐藏过期「同步失败」、未检查过显示「尚未检查」；全局页同展示。
- **兼容**：`normalizeGhPrView` 旧 comments/reviews 归一保留；无 migration；回滚 = revert。

## 2. Work units

- **W1 shared**（`types/task.ts`）：`PrCommentKind = "comment" | "review" | "review_comment"`；`PrCommentSummary` 增可选
  `path?` / `line?`；`PrAutomationState.commentCount` 文档更新。
- **W2 daemon fetcher**（`domains/pr-tracking/github.ts`、`index.ts`）：
  - `PrFetchOptions { comments?: boolean }`、`GhExec` 可注入；
  - `normalizeRestIssueComments` / `normalizeRestReviews` / `normalizeRestReviewComments` / `mergePrComments` /
    `flattenRestPages` / `compareCommentIds`；
  - `GhPrFetcher.fetchPr`：state-only 1 次 `gh`；`comments:true` → 3 路分页 + 合并。
- **W3 daemon service**（`domains/pr-tracking/service.ts`）：
  - `fetchPr(url, cache, wantComments)`：cache 命中无 comments 且需要时补抓并替换；
  - `commentIsNewer` 使用 `compareCommentIds`；`commentKindLabel` 为 inline 输出 `path:line`；
  - `lastComment` 保存 inline `path`/`line`；`formatUpdate` 消息带 inline 位置。
- **W4 Web**（`labels.ts`、`TasksPane.tsx`、`TasksPage.tsx`）：
  - `isTerminalPrState`、`commentLocationLabel`；
  - PR 卡/全局页：inline 评论位置、终态 chip 且隐藏停止按钮、stopped 停止时间 + 隐藏同步失败 + 尚未检查。
- **W5 测试 / 文档**：`f101-pr-tracking.test.ts`（6 用例）、web unit、`f101-pr-tracking.spec.ts`；F101 spec、本 plan、BACKLOG、
  README、report。

## 3. Verification

- 定向 daemon：`f101-pr-tracking f096-pr-tracking f100-unified-await f099-issue-tracking f098-contract-task f097-taskitem-v2 f095-task-wait f095-task-board f095-task-history-archive f095-task-harness f095-task-api f094-prompt-assets`
- 全量 daemon（先 `build:offline`）
- web unit + `tsc -p tsconfig.json --noEmit`
- Playwright：`f101-pr-tracking.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、`git diff --check`

## 4. Rollback

- 无 migration；回滚 = revert F101 commit。既有 `automation_state_json` 中的 `commentCount` / `lastComment` / 游标在旧代码下
  仍为合法 `PrAutomationState`；新 `kind="review_comment"` / `path` / `line` 被旧代码忽略。

## 5. Outcome

- 实现完成（W1–W5）；验证记录见 `docs/reports/2026-12-19-f101-pr-tracking.md`。
- PR #548 merged `d0f9609e`（reviewed exact HEAD `ffbcb6a02`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `b2036b47` 与 PR head tree 一致）；post-merge push CI `50479375451` success；runtime 已部署 `d0f9609e`（bootSequence 267，无新 migration，部署前备份 `f018.db.bak-f101-runtime-20261219T1102Z`）。
