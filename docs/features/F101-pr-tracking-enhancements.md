---
feature_ids: [superagentteam/F101]
related_features: [superagentteam/F096, superagentteam/F097, superagentteam/F095, superagentteam/F100]
topics: [task, pr-tracking, github, comments, pagination, review-comments]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19「继续」— 按 docs/plans/0076-taskitem-v2-sequence.md 顺序做 F101（PR 跟踪增强）。"
---

# F101: PR 跟踪增强 — inline review comments、评论分页、停止/恢复体验

> **Status: implemented — PR #548 merged `d0f9609e`（reviewed exact HEAD `ffbcb6a02`，砚砚 approve 无 P1/P2，CI 7/7；merge tree `b2036b47` 与 PR head tree 一致）；runtime 已部署 `d0f9609e`（bootSequence 267，无新 migration）。** — 依赖 F096（PR 跟踪基础）与 F097（TaskItem v2 模型）；
> 系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/features/F096-pr-ci-tracking.md`、`docs/features/F097-taskitem-v2-model.md`、
> `docs/features/F100-unified-await.md`、`docs/architecture/0005-thread-first-runtime.md`。

## Why

F096 的 PR 跟踪已能盯 state/CI/conflict/review 与 conversation comments + review bodies，但留了三处缺口（F096 显式 deferred）：

- **Inline review comments 看不到**：code review 的主要反馈在 line-level review comments（`pulls/N/comments`），
  当前只抓 conversation comments + review bodies；owner 被唤醒后仍要手动去 GitHub 翻文件行。
- **评论分页缺口**：`gh pr view --json comments,reviews` 是单页（上限 100）；评论多的 PR 会漏掉新评论/新 review。
- **停止/恢复体验不完整**：已 merged/closed 的 PR 仍显示无意义的「停止跟踪」按钮；stopped 状态仍显示过期的「同步失败」、
  不显示停止时间；尚未检查过的 stopped 任务仍写「等待首次检查」。

## Goals

1. **Inline review comments**：抓取 PR line-level review comments（含 `path` / `line`），进入同一 `(createdAt, id)` 评论游标、
   `commentCount`、`lastComment`、唤醒消息（`@author (review_comment path:line): 摘要`）与 PR 卡展示。
2. **评论分页**：conversation comments / review bodies / inline review comments 三路均用 `gh api --paginate --slurp`
   分页抓全量，按 `(createdAt, id)` 升序合并；不再受 `gh pr view` 单页上限限制。
3. **停止/恢复体验**：终态（merged/closed）PR 显示「已终态 · 停止轮询」并隐藏停止/恢复按钮；stopped PR 显示
   「已停止跟踪 · 停止于 X 前」，隐藏暂停期间的过期「同步失败」提示，未检查过时显示「尚未检查」；任务面板与全局页一致。

## Non-goals

- 不做 GitHub App / webhook（仍是 60s 轮询）；不写 GitHub（只读 `gh`）。
- 不做评论编辑/删除检测（仍以新增评论 `(createdAt,id)` 为游标；编辑/删除不唤醒）。
- 不改 fingerprint 语义（comments 不并入 fingerprint，避免重复唤醒）；不改 PR/wait 的匹配谓词语义（F100）。
- 不做 issue tracking 评论分页（F099 Issue 侧仍走 `gh issue view`；如需要另开增量）。
- 不自动改 task status、不自动恢复已停止任务、不删除任务。

## 数据模型（additive）

```ts
// shared/types/task.ts
export type PrCommentKind = "comment" | "review" | "review_comment";

export interface PrCommentSummary {
  author: string;
  body: string;
  createdAt: number;
  kind: PrCommentKind;
  path?: string;   // F101: inline review comment file path
  line?: number;   // F101: inline review comment line (1-based)
}
```

`PrAutomationState` 字段不变（`commentCount` / `lastComment` / 游标 / `stoppedAt`）；`PrObservedComment`（daemon 内部）同步扩展
`kind` 与可选 `path` / `line`。无 migration（`automation_state_json` 内 additive JSON）。

## Decisions（DP-F101）

| ID | 问题 | 决定 |
|---|---|---|
| DP-F101-1 | inline 数据来源 | REST `gh api --paginate --slurp repos/{owner}/{repo}/pulls/{number}/comments`；归一为 `kind="review_comment"` + `path`/`line`（`line ?? original_line`，缺省省略） |
| DP-F101-2 | 评论分页 | 三路 REST 分页全量：`issues/{n}/comments`（conversation）、`pulls/{n}/reviews`（review body，空 body 与 pending/null `submitted_at` 跳过）、`pulls/{n}/comments`（inline）；合并按 `(createdAt, id)` 升序；`gh pr view` 只取状态字段 |
| DP-F101-3 | 抓取成本边界 | `PrFetcher.fetchPr(url, { comments?: boolean })`：PR 跟踪请求 `comments:true`（1 次 `gh pr view` + 3 次 `gh api --paginate --slurp`）；F100 wait 谓词只取状态（无 options → 1 次 `gh pr view`）；TaskWatcher 共享 per-tick PR cache（track 先跑，wait 复用含 comments 的结果） |
| DP-F101-4 | 游标兼容 | 继续 `(createdAt, id)`；REST 数字 id 按数值比较（`compareCommentIds`），GraphQL opaque id 按字典序；同毫秒新评论通过数值 id 锚定；既有 cursor 保留 |
| DP-F101-5 | 唤醒消息 | `@author (comment|review|review_comment path:line): 摘要`（inline 带文件/行号；无行号只带 path）；最多 5 条摘要 + 余量提示；同一批一条唤醒 |
| DP-F101-6 | 停止/恢复体验 | 终态（merged/closed）隐藏停止/恢复按钮 + 「已终态 · 停止轮询」chip；stopped 显示「已停止跟踪 · 停止于 X 前」并隐藏过期「同步失败」；`lastCheckedAt=0` 且 stopped 显示「尚未检查」；恢复按钮沿用 `trackingStopped:false` + expectedRevision CAS |
| DP-F101-7 | 向后兼容 | `normalizeGhPrView` 的 comments/reviews 归一保留（兼容旧测试/数据）；新增 REST 归一路由（issue/review/inline + `flattenRestPages` + `mergePrComments`）；`GhPrFetcher` 支持注入 `execGh` 供单测验证命令与分页 |

## 行为规则

### 抓取与归一

- `GhPrFetcher.fetchPr(url)`：`gh pr view url --json number,title,state,headRefOid,url,mergeable,reviewDecision,statusCheckRollup`
  → `normalizeGhPrView`（状态快照）。
- `fetchPr(url, { comments: true })`：在状态快照之外并行执行三路 `gh api --paginate --slurp`；任一失败 → 整个 fetch 失败
  （poller 记 `lastError`，游标不动，不阻塞其他任务）。
- `flattenRestPages` 解开 `--slurp` 的每页数组；`normalizeRestIssueComments` / `normalizeRestReviews` /
  `normalizeRestReviewComments` 产出 `PrObservedComment`；`mergePrComments` 按 `(createdAt, id)` 升序合并。
- 空 body 跳过（空 review body 已由 `reviewDecision` 表达）；`submitted_at` 为 null 的 pending review 跳过；
  inline 评论 `line` 缺失时回退 `original_line`，仍缺失则省略 `line`（保留 `path`）。

### 游标、唤醒与快照

- 首次观察（`fingerprint === undefined`）静默：记录 `commentCount`、`lastComment`，并把游标 seed 到最新评论。
- 后续：仅 `(createdAt, id) > 游标` 的评论为新评论；`id` 比较对数字字符串按数值、其他按字典序。
- 任一新评论（含 inline）或 fingerprint 变化 → 合并成一条唤醒：system 消息（`extra.taskRef` + `extra.prTracking`）+
  `message_wake` 到 owner；无 owner 只推进游标/快照不唤醒；`commentCount` = 当次观测到的三路评论总数。
- `lastComment` 保存最近评论；inline 时带 `path` / `line`（清洗控制字符与空白，path 截断 200）。
- `stoppedAt` 任务跳过轮询；merged/closed 终态跳过轮询（既有行为不变）。

### UI

- PR 卡（TasksPane）：
  - 评论行：`评论 ×N · @author (path:line): 摘要`（非 inline 无括号位置）；
  - 终态：`已终态 · 停止轮询` chip，隐藏「停止跟踪 / 恢复跟踪」按钮；
  - stopped：`已停止跟踪 · 停止于 X 前` chip、隐藏「同步失败」、保留「恢复跟踪」；`lastCheckedAt=0` 显示「尚未检查」。
- 全局 `/tasks`（TasksPage）：同 chip（`global-task-pr-terminal-*` / `global-task-pr-stopped-*`）与 inline 位置展示；
  评论 chip 文本 `评论 ×N · path:line`，title 带位置 + body。

## Acceptance Criteria

- [x] AC-1：抓取 inline review comments 与三路分页（`gh api --paginate --slurp`），`PrObservedState.comments` 含三种 kind 与 inline `path`/`line`；`normalizeGhPrView` 旧行为保持。
- [x] AC-2：游标 / 唤醒 / 计数覆盖 inline 与分页评论（同毫秒数值 id 正确比较）；无重复唤醒；无 owner 只推进游标。
- [x] AC-3：唤醒消息与 PR 卡展示 inline 文件:行号；`commentCount` 含三类评论。
- [x] AC-4：停止/恢复体验：终态隐藏按钮 + 已终态提示；stopped 显示停止时间、隐藏同步失败、未检查显示尚未检查；恢复后正常轮询；全局页一致。
- [x] AC-5：wait 谓词只取状态不抓评论；TaskWatcher 共享 per-tick cache（track 与 wait 同 PR 一 tick 一次 fetch）；既有 F096/F095/F097/F100 行为不回归。
- [x] AC-6：daemon/web 测试 + e2e；文档与 BACKLOG 同步。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f101-pr-tracking.test.ts`（6 用例：REST 分页归一、数值 id 排序、`GhPrFetcher` state-only vs paginated comments、inline 游标/唤醒/快照、无 owner 游标推进、track+wait cache 共享）+ 既有 `f096-pr-tracking` 回归。
- U: delivered — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + `e2e/tests/f101-pr-tracking.spec.ts`（inline 位置、终态、stopped 停止时间、停止/恢复）。
- P: n/a — 只读 `gh`；无外部写入；真实 GitHub 联调放隔离验收。

## Dependencies / Risk

- 依赖 F096（PR 跟踪基础）与 F097（TaskItem v2 / `automationState` 迁移）。
- **抓取成本**：PR 跟踪每个活跃 PR 每 tick 由 1 次 `gh` 变为 4 次（state + 3 路评论）；仅对未 stopped/未终态的 `pr_tracking` 任务执行；
  wait 谓词仍 1 次；共享 cache 避免同 PR 重复。若后续 PR 量增大可加条件抓取 / 评论增量接口（`since`）。
- **大 PR**：`--paginate --slurp` 全量返回可能较大；`maxBuffer` 提到 16MB，失败按现有 `lastError` 隔离，下轮重试。
- **游标跨格式**：旧 cursor 为 GraphQL id，新评论 id 为 REST 数字；仅同毫秒边界可能受影响（数值/字典序混合），新评论时间更大时不受影响。
- **无迁移**：`automation_state_json` additive；回滚 = revert 提交，旧代码忽略 `review_comment` kind 与 `path`/`line`。

## Implementation decisions（Open Questions 已定）

- **为什么用 REST 而不是继续 `gh pr view --json comments,reviews`**：gh pr view 的 GraphQL 评论连接是单页上限（100），
  无法可靠分页；REST 支持 `--paginate` 且 inline 评论只在 `pulls/N/comments` 提供。状态字段（CI/mergeable/reviewDecision）
  仍由 `gh pr view` 提供。
- **为什么 wait 不抓评论**：F100 等待谓词只看 state/CI/review/mergeable/headSha，评论无意义；`fetchPr` 通过可选 options 分层，
  避免 wait 承担 4 倍 gh 成本；cache 共享逻辑在 track 先跑时复用含评论结果。
- **停止/恢复取舍**：终态 PR 已自动停轮询，停止/恢复按钮无意义 → 隐藏并显示终态提示；stopped 时保留「上次检查」时间但不再展示
  过期的「同步错误」；不自动恢复已停止任务（operator/owner 手动恢复）。
- **已编辑/已删除评论**：v1 不检测（不纳入游标/唤醒），避免噪音；后续如需可加 `updated_at` 游标。
