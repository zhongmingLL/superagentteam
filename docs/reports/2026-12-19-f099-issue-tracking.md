---
title: "F099 issue tracking — GitHub issue poller, dual cursors, owner wake"
doc_kind: report
status: active
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F099, superagentteam/F097, superagentteam/F096, superagentteam/F095]
---

# F099 issue tracking — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f099-issue-tracking`, branch `feat/f099-issue-tracking`, base `91358735c` (F098 closeout).
> Direction: operator 2026-12-19「继续」— 按 `docs/plans/0076-taskitem-v2-sequence.md` 顺序做 F099（Issue 跟踪任务）。
> PR / merge / runtime deployment 记录在合入后补（closeout）。

## 1. 交付（W1–W6）

- **W1 shared**（`types/task.ts`、`types/message.ts`）：
  - `IssueAutomationState` 增 `lastCommentCursorId?` / `lastDeliveredCursorId?`（`(createdAt,id)` 双游标元组）、
    `commentCount?` / `lastComment?`（`IssueCommentSummary`，支撑 Hub 卡片）。
  - `MessageExtra.issueTracking?: IssueAutomationState`（唤醒消息 wire payload）。
- **W2 daemon issue-tracking**（`domains/issue-tracking/{ref,github,service,index}.ts`）：
  - `parseIssueReference`：`https://github.com/owner/repo/issues/N` 或 `owner/repo#N` → `subjectKey=issue:owner/repo#N`；
    拒绝 PR URL / 非法输入。
  - `normalizeGhIssueView` + `GhIssueFetcher`（`gh issue view <url> --json number,title,state,author,comments,url,updatedAt`，
    只读）；comments 按 `(createdAt, id)` 排序、空 body 跳过。
  - `IssueTrackingService.pollOnce(now, issueCache)`：
    - 首次观察（`lastCheckedAt === 0`）静默写快照并把双游标 seed 到最新评论；
    - state 变化或新评论 → `[Issue 跟踪]` system 消息（`extra.taskRef` + `extra.issueTracking`）+ `message_wake`；
    - 双游标：采集游标观察即推进；投递游标只在唤醒事务（updateTracking + message + queue）成功后推进；
    - 无 owner → 只推进采集游标、不发消息；`gh` 失败 → 只记 `lastError`、游标不动、其他任务不阻塞；
    - `stoppedAt` 跳过；`closed` → `closedAt` + 唤醒一次后停止轮询；不改 task status。
- **W3 task / watcher / runtime**（`tasks/service.ts`、`tasks/watch.ts`、`app/a2a-runtime.ts`）：
  - `createIssueTracking`：幂等（`issue:owner/repo#N`）、初始 `IssueAutomationState`（state unknown, lastCheckedAt 0）；
  - `trackingStopped` 支持 `issue_tracking`；`tracking_changed` 事件 detail 带 `kind`；
  - `resolveCompletion`：`issue_tracking` closed → `verified/issue_closed`，否则 `unverified/none`；
  - `TaskWatcherService` 单循环：PR track + Issue track（独立 `IssueFetchCache`）+ waits（共享 PR cache）；
    `TaskWatchSweepResult` 增 `issueTracking`；`a2a-runtime.ts` 新增 `issueFetcher` seam + `issueTracking` 接线。
- **W4 A2A / L0**：新工具 `superagentteam_track_issue`（schema + dispatch + service）；`A2A_PROMPT_GUIDELINES` 与
  `assets/l0/a2a.md` 同步（golden 更新）。
- **W5 Web**：`ISSUE_STATE_LABELS`；TasksPane「跟踪 Issue」表单 + Issue 卡（state / title / 评论数 + 最新评论 / 上次检查 /
  停止·恢复）；TasksPage Issue chip + `kind=issue_tracking` 过滤。
- **W6 文档 / 验证**：F099 spec（Open Questions → Implementation decisions）、`docs/plans/0079-f099-issue-tracking.md`、
  BACKLOG、docs/README、本报告。

## 2. Verification

- daemon targeted：18 files / 145 tests（`f099-issue-tracking` 11 新测试 + F097/F098/F096/F095*/F018/F047/F094/F025/F093）— 全绿。
- daemon full：148 passed | 4 skipped（152 files）；960 passed | 5 skipped（965 tests）— 全绿（需先 build:offline）。
- web unit：64 files / 372 passed；`tsc -p tsconfig.json --noEmit` OK。
- Playwright：`f099-issue-tracking.spec.ts` 通过；全量 67 passed + 1 个无关 flake（`f087-hold-message` 移动端遮罩点击超时，
  单 spec 复跑 2/2 通过）。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、
  `check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、
  `git diff --check` — 全绿。

## 3. Rollback

- 无 migration（复用 F097 `automation_state_json`）；回滚 = revert F099 commit。
- 回滚后已写入的 `issue_tracking` 行仍作为账本行存在，旧逻辑忽略其 automationState；不影响 PR/普通/契约任务。

## 4. Review / merge

- 待 review；merge / CI / runtime 记录合入后 closeout 补。
