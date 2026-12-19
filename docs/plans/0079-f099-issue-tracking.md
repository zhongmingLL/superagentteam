---
title: "F099 implementation plan — Issue 跟踪任务（issue_tracking + gh issue poller）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F099
related_features: [superagentteam/F097, superagentteam/F096, superagentteam/F095]
---

# F099 implementation plan

落地 `docs/features/F099-issue-tracking.md`：在 F097 的 `kind=issue_tracking` + `IssueAutomationState` 之上补齐
GitHub Issue 跟踪行为。**无新 migration**（`automation_state_json` 已有）。

## 1. 开工决定（Open Questions 已定）

- **评论游标统一为 `(createdAt, id)` 元组**（与 F096 PR 的 `(commentCursorAt, commentCursorId)` 对齐）：
  - 采集游标：`lastCommentCursor`（createdAt ms）+ `lastCommentCursorId`
  - 投递游标：`lastDeliveredCursor` + `lastDeliveredCursorId`
  - comments 排序：`createdAt` 升序、同毫秒时按 `id` 升序。
- **首次观察**：`lastCheckedAt === 0` 视为首次；只写快照（state/title/author/commentCount/lastComment）并把两个游标都
  seed 到最新评论，不唤醒。
- **双游标语义**：采集游标在新评论被观察时推进；投递游标只在唤醒消息 + queue 准入的同一事务成功后推进。
  无 owner → 只推进采集游标（不推进投递游标、不发消息）；`gh` 失败 → 只记 `lastError`、游标不动、其他任务照常轮询。
- **closed 终态**：观察到 `closed` 时记 `closedAt` + `state="closed"`，若本次是状态变化则唤醒一次；之后 poller 跳过
  （`state === "closed"`），不再轮询/唤醒。不自动改 task status（DP-F096-4）。
- **Issue 卡补充字段**：为 Hub 卡片补齐 `commentCount?` + `lastComment?`（`{author, body, createdAt}`，沿用 F096 清洗/截断）。
- **issue wait 谓词**：不做（留给 F100/后续）。
- `trackingStopped` 扩展到 `issue_tracking`；`tracking_changed` 事件 detail 增加 `kind`。
- 完成校验：`automationState.state === "closed"` → `verified` + `method="issue_closed"`；否则 `unverified/none`。

## 2. Work units

- **W1 shared**：`IssueAutomationState` 增 `lastCommentCursorId?` / `lastDeliveredCursorId?` / `commentCount?` /
  `lastComment?`（`IssueCommentSummary`）；`MessageExtra.issueTracking?`。
- **W2 daemon issue-tracking**：`domains/issue-tracking/{ref,github,service,index}.ts`：
  - `parseIssueReference`（`/issues/N` URL、`owner/repo#N`；拒绝 PR URL/非法输入）。
  - `normalizeGhIssueView`（state/title/author/comments 排序、空 body 跳过）；`GhIssueFetcher`（`gh issue view` 只读）。
  - `IssueTrackingService.pollOnce(now, issueCache)`：首次静默、state 变化/新评论唤醒（`[Issue 跟踪]` system 消息 +
    `extra.taskRef` + `extra.issueTracking` + `message_wake`）、双游标、无 owner 只更新、错误隔离、stopped 跳过、
    closed 终态。
- **W3 task service / watcher / runtime**：
  - `TaskService.createIssueTracking`（幂等、`subjectKey=issue:owner/repo#N`、初始 `automationState`）、
    `trackingStopped` 支持 issue、`tracking_changed` 事件、`resolveCompletion` → `issue_closed`。
  - `TaskWatcherService` 单循环：PR track + Issue track（独立 `IssueFetchCache`）+ waits（共享 PR cache）；
    `TaskWatchSweepResult` 增 `issueTracking`。
  - `a2a-runtime.ts`：`issueFetcher` seam + `issueTracking` 服务接线。
- **W4 A2A / L0**：新工具 `superagentteam_track_issue`（schema + dispatch + service）；`A2A_PROMPT_GUIDELINES` +
  `assets/l0/a2a.md` 同步（golden 更新）。
- **W5 Web**：`ISSUE_STATE_LABELS`；TasksPane「跟踪 Issue」表单 + Issue 卡（state/title/comments/最新评论/上次检查/
  停止·恢复）；TasksPage Issue chip + `kind=issue_tracking` 过滤（已有）。
- **W6 文档 / 验证**：F099 spec、本 plan、BACKLOG、README、report；daemon/web/e2e 测试。

## 3. Verification

- 定向 daemon：`f099-issue-tracking f097-taskitem-v2 f096-pr-tracking f095-task-* f095-global-tasks f018-db-migrations f018-r1c-review2 f047-schema-parity f094-prompt-assets f025-tool-schema f093-agent-roster f018-r5-a-tool-bridge`
- 全量 daemon（先 `build:offline` + hydrate pinned catalog）
- web unit + `tsc -p tsconfig.json --noEmit`
- Playwright：`f099-issue-tracking.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:prompt-assets`、`check:legacy-boundary`、
  `check:ts-imports`、`check:entry-graphs`、`check:sop-definitions`、`check:daemon-layout`、biome、`git diff --check`

## 4. Rollback

- 无 migration；回滚 = revert F099 commit。已有 `issue_tracking` 行在旧代码下仍是普通账本行（`automationState` 保留），
  不触发旧逻辑。

## 5. Outcome

- 实现完成（W1–W6）；验证记录见 `docs/reports/2026-12-19-f099-issue-tracking.md`：
  - daemon targeted 18 files / 145 tests 全绿；daemon full 148 files（960 passed / 5 skipped）；
  - web unit 64 files / 372 passed；Playwright 全量 67 passed + 1 无关 flake（复跑通过）；
  - 静态门禁全绿（root tsc / doc-index / prompt-assets / legacy-boundary / ts-imports / entry-graphs / sop-definitions / daemon-layout / biome / diff-check）。
- PR #544 merged `266620db0`（reviewed exact HEAD `d98150d97`，砚砚 approve 无 P2/P3；CI 7/7；merge tree `b99683d3` 与 PR head tree 一致）；post-merge push CI `50467147177` success；runtime 已部署 `266620db0`（bootSequence 263，无新 migration，部署前备份 `f018.db.bak-f099-runtime-20261219T0848Z`）。
