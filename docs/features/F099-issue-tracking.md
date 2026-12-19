---
feature_ids: [superagentteam/F099]
related_features: [superagentteam/F097, superagentteam/F096, superagentteam/F095, superagentteam/F089]
topics: [task, issue-tracking, github, polling, wake, thread]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19：SAT 直接采用 Clowder TaskItem；先做四类任务（普通任务/契约任务/PR 跟踪任务/Issue 跟踪任务）；F099 落 Issue 跟踪任务行为。"
---

# F099: Issue 跟踪任务 — GitHub Issue 跟踪

> **Status: implemented — PR #544 merged `266620db0`（reviewed exact HEAD `d98150d97`，砚砚 approve 无 P2/P3，CI 7/7；merge tree `b99683d3` 与 PR head tree 一致）；runtime 已部署 `266620db0`（bootSequence 263，无新 migration）。** — 依赖 F097（`kind=issue_tracking` + `IssueAutomationState` 字段 + migration 025）。
> 系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/features/F097-taskitem-v2-model.md`、`docs/features/F096-pr-ci-tracking.md`、
> `docs/features/F095-task-board.md`、`docs/architecture/0005-thread-first-runtime.md`。

## Why

- F096 只做 PR 跟踪（`kind=pr_tracking`）；Issue 侧还没有跟踪器：无法盯 GitHub issue 的评论/状态变化并唤醒负责人。
- Clowder 已验证 `kind="issue_tracking"`（`subjectKey=issue:owner/repo#num` + `automationState.issue` +
  评论游标/双游标 + 唤醒），与 `pr_tracking` 共用同一 Task 账本。
- F097 已把 `issue_tracking` 加进 `TaskKind` 并定义 `IssueAutomationState`；F099 补上**行为**。

## Goals

1. 创建 Issue 跟踪任务：`kind="issue_tracking"`、`subjectKey="issue:owner/repo#num"`、`automationState.kind="issue"`；
   同 thread 同 issue 幂等（返回已有任务）。
2. daemon 轮询 `gh issue view`（只读）：采集 state / title / author / comments；首次观察静默；
   后续 state 变化或新评论 → 唤醒 owner（system 消息 + `message_wake` 队列项）。
3. 评论游标：**采集游标** + **投递游标**（双游标，防重试重复唤醒）；唤醒消息带 ≤5 条评论摘要（清洗/截断，同 F096）。
4. 停止 / 恢复跟踪（`automationState.stoppedAt`），与 PR 停止/恢复同语义。
5. Issue closed → 记录 `closedAt` / `state="closed"`（不自动改 task status，沿用 DP-F096-4）；
   任务被标 done 时完成校验：观察到的 issue 已 closed → `verified/issue_closed`，否则 `unverified`。
6. 工具/API/UI：`superagentteam_track_issue`；`POST /api/threads/:id/tasks { issue }`；
   `GET /tasks?kind=issue_tracking`；Hub Issue 状态卡；全局 `/tasks` 过滤/chip。

## Non-goals

- 不写 GitHub（不发评论、不改 label/assignee/state）；
- 不做 webhook / GitHub App；v1 只读轮询 `gh issue view`；
- 不做 issue wait 谓词（留给 F100/后续；F097 的 `TaskAwaitPredicate` 当前只有 `github_pr` / `deployment_revision`）；
- 不改任务 ownership/权限模型；不自动建任务/改状态/删任务；
- 不做 PR inline review comments（F101）；不做跨 repo / 多 issue 批量跟踪。

## 数据

复用 F097 的 `IssueAutomationState`（`TaskItem.automationState`，`kind:"issue"`）：

```ts
interface IssueAutomationState {
  kind: "issue";
  provider: "github";
  repo: string;          // "owner/repo"
  number: number;
  url: string;
  state: "open" | "closed" | "unknown";
  title?: string;
  authorLogin?: string;
  lastCommentCursor?: number;    // 采集游标（最新已采 comment id / createdAt）
  lastDeliveredCursor?: number;  // 投递游标（已唤醒到哪；防重复）
  lastCheckedAt?: number;
  lastError?: string;
  lastNotifiedAt?: number;
  stoppedAt?: number | null;
  closedAt?: number;
}
```

## 行为规则

### 创建 / 幂等 / 停止

- 输入解析：`https://github.com/owner/repo/issues/N` 或 `owner/repo#N` → `subjectKey="issue:owner/repo#N"`；
  非法输入 400。
- 同 thread 已有同 `subjectKey` → 返回已有任务（幂等，不重复建）。
- 新任务初始 `automationState`：`state:"unknown"`、`lastCheckedAt:0`、无游标；`status:"todo"`。
- `PATCH trackingStopped`：设置/清除 `automationState.stoppedAt`；poller 跳过 stopped 任务（同 F096）。

### 轮询（`IssueTrackingService`）

- 与 `PrTrackingService` 共用 `TaskWatcherService` 单循环（每 tick 跑 track 模式：PR + Issue），
  两者共享 per-tick fetch cache（PR 与 Issue 分开取，不混缓存键）。
- `gh issue view <number> -R <repo> --json number,title,state,author,comments,url,updatedAt`
  （fetcher 可注入测试；只读）。
- 归一化：`state` (`open|closed`)、`title`、`authorLogin`、comments 排序（id/createdAt）。
- **首次观察**：只写快照（state/title/author/游标），不唤醒。
- 后续 tick：
  - `state` 变化（open→closed）→ 唤醒 owner；
  - 新评论（游标之后）→ 推进采集游标；若 owner 存在 → 唤醒（带 ≤5 条摘要）；无 owner → 只更新快照/游标；
  - 无变化 → 不写、不唤醒。
- 唤醒：thread system 消息（带 `extra.taskRef` + `extra.issueTracking`）+ 指向 owner 的 `message_wake` 队列项；
  `lastDeliveredCursor` 只在投递成功后推进；`lastNotifiedAt` 更新。
- 错误隔离：`gh` 失败只记 `lastError`（不清游标），不阻塞其他任务；
  成功后清 `lastError`。
- terminal：`state="closed"` 时记 `closedAt`；停止后续评论轮询（或仅做状态确认；实现选择：closed 后不再唤醒）。

### 完成校验

- 沿用 DP-F096-4：不自动改 task status。
- 任务被标 `done` 时：`automationState.state === "closed"` → `completion.verification.method="issue_closed"`，
  `status="verified"`；否则 `unverified`（同 PR 的 `pr_merged/pr_closed` 逻辑）。

### 工具 / API / UI

- A2A：`superagentteam_track_issue`（mirror `superagentteam_track_pr`）：入参 issue（URL/`owner/repo#N`）+ 可选 owner；
  走 surface / credential allowlist / control dispatch。
- REST：`POST /api/threads/:id/tasks` 接受 `issue` 字段；`GET /api/threads/:id/tasks?kind=issue_tracking`；
  `PATCH` trackingStopped 支持 issue_tracking。
- Hub：TasksPane「跟踪 Issue」入口；Issue 卡显示 state / title / comments 数 / 最新评论 / 上次检查 / 已停止 chip；
  全局 `/tasks` 支持 issue_tracking 过滤与 chip。
- T10 快照仍只渲染 `kind=work`。

## Acceptance Criteria

- [x] AC-1：`superagentteam_track_issue` 与 `POST /tasks { issue }` 可创建 issue_tracking 任务；同 thread 同 issue 幂等；非法输入 400。
- [x] AC-2：poller 首次观察静默、写快照；后续 issue 状态变化或新评论触发 owner 唤醒（system 消息 + queue）；无变化不重复唤醒。
- [x] AC-3：评论游标/投递双游标正确：重试不重复唤醒；无 owner 只更新游标；`gh` 失败只记 `lastError` 不阻塞。
- [x] AC-4：`trackingStopped` 停止/恢复生效；issue closed 记 `closedAt`/`state=closed`；不自动改 task status。
- [x] AC-5：完成校验：issue closed → `issue_closed` verified；否则 unverified。
- [x] AC-6：Hub Issue 卡 + 全局 `/tasks` issue_tracking 过滤/chip；T10 不渲染 tracking 任务。
- [x] AC-7：daemon/web 测试 + e2e 覆盖；文档与 BACKLOG 同步。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f099-issue-tracking.test.ts`（11 用例：parse/track/dedupe/poll/wake/cursor/stop/closed/error/API/tool）+ 既有 `f096-pr-tracking` / `f095-task-*` 回归。
- U: delivered — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + `e2e/tests/f099-issue-tracking.spec.ts`（issue 卡、停止/恢复、筛选）。
- P: n/a — 只读 `gh issue view`；无外部写入；真实 GitHub 联调放隔离验收。

## Dependencies / Risk

- 依赖 F097（kind + IssueAutomationState）、F096（poller/wake 模式复用）。
- 风险：`gh issue view` 评论分页/字段缺失 → fetcher 容错 + 记录 `lastError`；评论游标重复/漏提醒 → 双游标测试；
  唤醒噪音 → 首次静默 + 游标 + owner 判定；issue 与 PR 共用 watcher 的隔离 → per-task 错误隔离测试。

## Implementation decisions（Open Questions 已定）

- **评论游标**：统一为 `(createdAt, id)` 元组（与 F096 PR 对齐）：`lastCommentCursor` (ms) + `lastCommentCursorId`、
  `lastDeliveredCursor` + `lastDeliveredCursorId`；comments 排序 `createdAt` 升序、同毫秒按 `id` 升序。
- **首次观察**：`lastCheckedAt === 0` 为首次；写快照并把两个游标 seed 到最新评论，不唤醒。
- **双游标语义**：采集游标在观察到新评论时推进；投递游标只在唤醒消息 + queue 准入的同一事务成功后推进。
  无 owner → 只推进采集游标、不发消息；`gh` 失败 → 只记 `lastError`，游标不变。
- **closed 后**：记 `closedAt` + `state="closed"`，状态变化时唤醒一次；之后 poller 跳过（不再轮询/唤醒）。
- **Issue 卡补充字段**：`IssueAutomationState` 增 `commentCount?` + `lastComment?`（`{author, body, createdAt}`），
  支撑 Hub 卡片展示。
- **issue wait 谓词**：不做（F100/后续）。
- `trackingStopped` 扩展到 `issue_tracking`；`tracking_changed` 事件 detail 增加 `kind`。
