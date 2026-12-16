---
title: "F096 implementation plan — PR/CI tracking tasks"
doc_kind: plan
status: implemented
created: 2026-12-16
updated: 2026-12-16
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F096
related_features: [superagentteam/F095, superagentteam/F086]
---

# F096 implementation plan

## 1. Goal

把 PR/CI 状态跟踪并入 F095 Task 板：`kind=pr_tracking` 任务 + `gh` 轮询 + fingerprint 变化唤醒 + Hub 展示。

## 2. Work units

- **W1（数据/服务）**：shared `TaskKind/PrTrackingState`；migration 021（kind/subject_key/tracking_json + 唯一索引）；TaskStore/Service 扩展（trackPr / updateTracking / listByKind / kind 过滤）。
- **W2（poller + wake）**：`domains/pr-tracking/`（parse/fetch/derive/fingerprint/PrTrackingService）；`gh pr view --json` fetcher（可注入）；变化时 system 消息 + `message_wake` 队列项唤醒 owner；daemon start/stop 接线。
- **W3（工具/API）**：A2A `superagentteam_track_pr`（surface/credential allowlist/control dispatch/pi extension）；L0 `a2a.md` + golden 更新；`POST /tasks` 支持 `pr`，`GET /tasks?kind=`。
- **W4（Hub）**：TasksPane 「跟踪 PR」表单 + PR 状态卡（state/CI/conflict/review/link）；T10 只渲染 work；web tests + E2E。
- **W5（文档/验证）**：F096 spec/plan/BACKLOG/README、0005 工具表、0023 注记、实现报告。

## 3. Verification

- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f096-pr-tracking f095-task-board f095-task-api f095-task-snapshot f018-db-migrations f018-r5-a-tool-bridge f025-tool-schema f094-prompt-assets`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon`（全量）
- `npm test --workspace @superagentteam/web`；`npm run e2e --workspace @superagentteam/web -- f095-task-panel`
- 静态：`check:doc-index` / `check:sop-definitions` / `check:prompt-assets` / `tsc --noEmit` / web typecheck / biome / `git diff --check`

## 4. Rollback

- 增量：migration 021 down 删除列/索引；关掉 poller 即回到纯任务板；PR 任务与 work 任务同表无数据迁移。

## 5. Outcome（2026-12-16）

- F096.1–F096.4 全部落地：migration 021、`PrTrackingService`、`superagentteam_track_pr`、API/Web/T10 过滤；验证见
  `docs/reports/2026-12-16-f096-pr-tracking-implementation.md`。
- PR #521 merged `91470cdf2`（reviewed exact HEAD `d5af08d72`，砚砚 approve，CI 7/7；merge tree `7af43b362` 与 reviewed HEAD 一致）；runtime 已部署 `91470cdf2`。

## 6. 停止跟踪 follow-up（2026-12-16，同批 F095.9）

- `PrTrackingState.stoppedAt`；`PATCH task { trackingStopped }`；poller 跳过 stopped 任务；Hub PR 卡「停止跟踪 / 恢复跟踪」+ 已停止跟踪 chip。
- 验证：daemon `f096-pr-tracking`（stop/resume + poller skip）、`f095-task-api`（PATCH 校验）；web `tasks-pane` / `tasks-page`；e2e `f095-task-ux`。
- Outcome：PR #525 merged `bcd7c5981`（reviewed exact HEAD `8969ea234`，砚砚 approve，CI 7/7）；runtime 已部署 `bcd7c5981`。

## 7. PR 评论游标 + 上次检查时间（2026-12-16）

- `GhPrFetcher` 增加 `comments` + review bodies；`normalizeGhPrView` 产出排序评论列表；poller 增加 `(createdAt, id)` 游标 + 新评论唤醒（≤5 条摘要、正文清洗/截断、无 owner 只推进游标）；PR 卡与全局页显示「上次检查 / 评论 ×N」。
- 验证：daemon `f096-pr-tracking`（normalize + 评论游标唤醒 + 无 owner 不唤醒）；web `tasks-pane` / `tasks-page`；e2e `f096-pr-tracking`；静态门禁（含 legacy-boundary 误伤处置）。
- Outcome：PR #527 merged `edbbe17b6`（reviewed exact HEAD `517794d58`，砚砚 approve，CI 7/7；merge tree `cdadc902d` 与 reviewed HEAD 一致）；runtime 已部署 `edbbe17b6`。
