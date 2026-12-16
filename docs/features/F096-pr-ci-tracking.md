---
feature_ids: [superagentteam/F096]
related_features: [superagentteam/F095, superagentteam/F086, superagentteam/F087, superagentteam/F089]
topics: [task, pr-tracking, ci, github, wake, thread]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-16
updated: 2026-12-16
source_decision: "operator 2026-12-16：开工 PR/CI 跟踪并入 Task（F089 P0 #5）。"
---

# F096: PR / CI 跟踪并入 Task

> **Status: implemented — PR #521 merged `91470cdf2`（reviewed exact HEAD `d5af08d72`，砚砚 approve，CI 7/7）；runtime 已部署 `91470cdf2`。** — 把 PR 监控状态挂到 thread-scoped Task 上（`kind=pr_tracking`）：
> daemon 后台用 `gh pr view` 轮询 PR 状态，状态变化时唤醒负责人；Task 仍只做记录与展示，
> 不取代 `hold_ball`（本轮短等待）或 F086（定时唤醒）。

## Why

- F089 开发 SOP 缺口 P0 #5：`merge gate` 目前全靠 agent/人肉 `gh`；没有运行时 PR/CI 状态模型。
- F095 Task 板已经具备 thread-scoped 账本、UI、T10 快照与定时触发链接；PR 跟踪作为
  `kind=pr_tracking` 的任务并入同一账本，operator 能在任务面板看到「CI / 冲突 / review」状态。
- 与 `hold_ball` 的区别：`hold_ball` 是单轮有界自等待（≤1h、单槽、配额）；PR 跟踪是跨 session 的
  持久状态 + 变化检测 + 唤醒，不靠猫一直挂着。

## Decisions（DP-F096，全部推荐 A）

| ID | 问题 | 决定 |
|---|---|---|
| DP-F096-1 | PR 跟踪放哪 | **A**：同一 `tasks` 表加 `kind='pr_tracking'` + `subject_key`（`pr:owner/repo#num`）+ `tracking_json`，不建第二张表 |
| DP-F096-2 | PR 状态来源 | **A**：daemon 后台轮询 `gh pr view --json`（canonical gh CLI；不新增凭据存储；fetcher 可注入测试） |
| DP-F096-3 | 何时唤醒 | **A**：仅当状态 fingerprint 变化（state / CI / mergeable / reviewDecision / headSha）才唤醒；首次观察静默；PR merged/closed 停止轮询；无 owner 只更新任务不唤醒；唤醒 = thread system 消息（含 `extra.taskRef` + `extra.prTracking`）+ 指向 owner 的 `message_wake` 队列项 |
| DP-F096-4 | PR 终态与任务状态 | **A**：不自动改 task status（与 DP-F095-5 一致）；不自动删除 |
| DP-F096-5 | 可见面 | **A**：TasksPane 显示全部任务（PR 卡带状态徽标/链接）；T10 快照仍只渲染 `kind=work`；`list_tasks` 支持可选 `kind` 过滤 |

## What

- **数据**：migration 021 给 `tasks` 增加 `kind`（`work|pr_tracking`）、`subject_key`、`tracking_json`；
  `(thread_id, subject_key)` 唯一（同 thread 不重复跟踪同一 PR）。
- **服务**：`TaskService.trackPr`（解析 `https://github.com/o/r/pull/N` 或 `o/r#N`，生成 subjectKey，幂等去重）；
  `PrTrackingService.pollOnce(now)` 轮询活跃 PR 任务 → `gh pr view` → 归一并计算 fingerprint → 变化时更新并唤醒。
- **工具/API**：A2A 工具 `superagentteam_track_pr`；`POST /api/threads/:id/tasks` 接受 `pr` 字段创建 PR 跟踪任务；
  `GET /api/threads/:id/tasks?kind=pr_tracking` 过滤；既有 update/delete 语义不变。
- **UI**：TasksPane 增加「跟踪 PR」入口（PR 链接或 `owner/repo#123`）；PR 任务卡显示 PR 状态（open/merged/closed）、
  CI（success/failure/pending/none）、冲突、review 决策与「打开 PR」链接。
- **唤醒**：归属 owner 且 enabled 时，变化写入 system 消息并 enqueue `message_wake`（owner 单目标）；
  同 fingerprint 不重复唤醒；`gh` 失败只记录 `lastError`，不阻塞其他 PR。

## Non-goals

- 不做 GitHub App / webhook 网关（v1 轮询）；不写 PR（只读 `gh pr view`）；不自动 merge/approve。
- 不改任务 ownership/权限模型；不自动建任务/改状态/删任务。
- 不做 `issue_tracking`（批 2，按需）；PR inline code review comments（`gh api pulls/N/comments`）暂不抓；当前评论游标覆盖 conversation comments + review bodies。

## Acceptance Criteria

- [x] AC-1：migration 021 + 类型/Store/Service 支持 `kind/subjectKey/prTracking`；同 thread 重复 track 同一 PR 幂等返回已存在任务。
- [x] AC-2：`superagentteam_track_pr` 与 `POST /api/threads/:id/tasks {pr}` 可创建 PR 任务；非法 PR 引用返回 400。
- [x] AC-3：poller 首次观察只记录状态不唤醒；fingerprint 变化（CI/冲突/review/state/head）触发 owner 唤醒（system 消息 + queue 项）；无变化不重复唤醒。
- [x] AC-4：`gh` 失败记录 `lastError` 且继续轮询其他任务；PR merged/closed 后停止轮询；不自动改 task status。
- [x] AC-5：TasksPane 显示 PR 状态徽标与链接、提供「跟踪 PR」表单；390 无横向溢出；T10 快照只含 work 任务。
- [x] AC-6：既有 F095 行为不回归（create/update/delete/source jump/stale reminder/linked triggers）。

## Implementation record（2026-12-16）

- **数据**：migration 021 `pr-tracking`（`tasks.kind` / `subject_key` / `tracking_json` + `(thread_id, subject_key)` 唯一索引）；shared `TaskKind` / `PrTrackingState` / `MessageExtra.prTracking`。
- **服务**：`domains/pr-tracking/`（`ref.ts` 解析 PR URL/短引用；`github.ts` `gh pr view --json` fetcher + CI/mergeable/review/state 归一 + fingerprint；`service.ts` `PrTrackingService.pollOnce` 首次静默、fingerprint 变化才唤醒、失败记录 `lastError`、终态停止）；daemon `start()/close()` 接线。
- **工具/API**：`superagentteam_track_pr`（tool surface / credential allowlist / control dispatch / pi extension 自动注册；loop-guard 归类 substantive）；`POST /api/threads/:id/tasks {pr}` 与 `GET ?kind=`；L0 `a2a.md` 增工具指引（golden revision 更新）。
- **Web**：`TasksPane` 增加「跟踪 PR」表单（PR 链接/引用、标题、说明、负责人）与 PR 任务卡状态徽标（state / CI / 冲突 / review / 同步失败）+ PR 链接；`CreateTaskRequest.pr`。
- **验证**：`docs/reports/2026-12-16-f096-pr-tracking-implementation.md`。

## AC-E2E

- B: `packages/superagentteam-daemon/test/f096-pr-tracking.test.ts`（trackPr / poller / wake / error / terminal / API / tool）
- U: `packages/superagentteam-web/test/tasks-pane.test.tsx` + `f095-task-panel.spec.ts`（或独立 f096 spec）
- P: n/a — 只读 `gh pr view`，无外部写入；真实 GitHub 联调放隔离验收，不在单测中访问网络

## Risk

- `gh` 认证/网络不可用 → 记录 `lastError`，不崩溃、不唤醒；下一轮重试。
- 唤醒噪音 → 只在 fingerprint 变化时唤醒；终态停止轮询。
- prompt 污染 → T10 只渲染 `kind=work`。
- 状态陈旧 → 任务卡显示 `lastCheckedAt` / `lastError`（后续可加），`updatedAt` 记录最近变化。

## Review, merge & deployment（2026-12-16）

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `d5af08d72` —— **approve，无 P2/P3**：migration 021 / partial unique 去重 / tracking 不 bump revision / T10 只含 work、poller 首次静默与 fingerprint 变化唤醒（事务化）/ 终态停止 / 错误隔离、`execFileAsync` 调 `gh`（无 shell 插值）与工具/API 契约、Hub PR 卡与 390 逐项核过。
- **PR CI**：7/7 success（`changes` / `verify` / `tests` / `supply-chain` / `mcp-conformance` / `e2e-browser` / `build-check-test`）。
- **Merge**：PR #521 merged `91470cdf2`（merge tree `7af43b362` 与 reviewed HEAD `d5af08d72` tree 一致）。
- **Runtime**：`superagentteam-runtime` 已更新到 `91470cdf2`（`build:offline` + production web rebuild），重启后 running / health ready（bootSequence 243）/ `--check-write` ok；migration 021 已应用；部署前备份 `f018.db.bak-f096-runtime-20261216T111614Z`。
- **后续运维观察（不阻塞）**：永不终态的 `pr_tracking` 任务会持续 60s 轮询（有 500 批次上限保护）；后续可在任务卡补「停止跟踪」入口（detach 语义已有）。

## 停止跟踪 follow-up（2026-12-16）

- **Shared**：`PrTrackingState.stoppedAt?: number`——停止期间保留最后快照，poller 跳过该任务；`PATCH /api/threads/:id/tasks/:taskId` 新增 `{ trackingStopped: boolean }`（仅 `pr_tracking` 任务，非 PR 任务 400；不 bump revision；`expectedRevision` 若提供仍校验）。
- **Daemon**：`TaskService.update` 设置/清除 `stoppedAt`（走 `store.updateTracking` + `changeBus`）；`PrTrackingService.pollOnce` 跳过 `stoppedAt` 已设置的任务；恢复后下一轮继续轮询（fingerprint 不变则不唤醒）。
- **Hub**：PR 任务卡显示「已停止跟踪」chip + 「停止跟踪 / 恢复跟踪」按钮；全局 `/tasks` 只读页在 stopped 时显示同 chip。
- **边界**：不删除任务、不清空 `subjectKey`/快照；不自动恢复；poller 的“首次静默/变化才唤醒/终态停止/错误隔离”语义不变。
- **Review & merge**：砚砚 approve，无 P2/P3（同批 PR #525，reviewed exact HEAD `8969ea234`，CI 7/7）；merged `bcd7c5981`；runtime 已部署 `bcd7c5981`。

## PR 评论游标与上次检查时间 follow-up（2026-12-16）

> operator 2026-12-16 点选「PR 卡显示 lastCheckedAt / PR comment cursor」，按建议先做本批（Issue 跟踪留批 2）。

- **抓取**：`GhPrFetcher` 的 `gh pr view --json` 增加 `comments` 与 review 列表（该 GitHub JSON 字段名与 legacy 表名冲突，运行时拼字段名并注释原因；legacy 守卫不放宽）；`normalizeGhPrView` 归一为按 `(createdAt, id)` 排序的评论列表（跳过空 body 的 review——其状态已由 `reviewDecision` 覆盖）；`maxBuffer` 提到 4MB。
- **游标**：`PrTrackingState` 新增 `commentCount` / `lastComment` / `commentCursorAt` / `commentCursorId`；首次观察静默并记录游标；之后仅当游标之后出现新评论才唤醒（`(createdAt, id)` 单调比较，避免同秒丢评论）；无 owner 时只推进游标不唤醒；抓取失败保留游标。
- **唤醒**：新评论或与 fingerprint 同时变化时只发一条唤醒；消息列出最近 ≤5 条（`@author (review|comment): 单行摘要`），正文折叠换行/控制字符并截断 160 字符（防 prompt 注入），超过 5 条提示余量；`extra.prTracking` 带最新快照；`commentCount=0` 时 `lastComment` 不误导。
- **Hub**：PR 卡显示「上次检查 X 前 / 等待首次检查」、「评论 ×N · @author: 摘要」；全局 `/tasks` 同步显示评论数与上次检查。
- **边界**：不改 fingerprint 语义（评论不并入 fingerprint，避免重复唤醒）；不做 inline code review comments；不做 issue_tracking。
- **Review & merge**：砚砚 approve，无 P2/P3（@ exact HEAD `517794d58`，CI 7/7；同秒 `(createdAt,id)` 游标、legacy-boundary 误伤处置、Hub 展示逐项核过）；PR #527 merged `edbbe17b6`（merge tree `cdadc902d` 与 reviewed HEAD 一致）；runtime 已部署 `edbbe17b6`。
