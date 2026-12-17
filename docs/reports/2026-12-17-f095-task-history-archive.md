---
title: "F095.13 task history/audit + archive/retention"
doc_kind: report
status: active
created: 2026-12-17
updated: 2026-12-17
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F095]
---

# F095.13 task history/audit + archive/retention — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f095.13-task-history`, branch `feat/f095.13-task-history`, base `938855dd4`.
> Direction: operator 2026-12-17 —「一起」：任务历史/审计 + 归档/保留 一起做。

## 1. 交付

- **任务历史 / 审计（`task_events`，migration 024）**：
  - append-only 事件表：`event_id` / `task_id` / `seq`（每任务单调）/ `thread_id` / `at` / `actor_kind+actor_id` / `kind` / `detail_json` / `revision`；`(task_id, seq)` 索引；FK cascade；每任务最多保留 500 条。
  - 事件：created / status_changed / edited / claimed / reassigned / released / completed / reopened / tracking_changed / wait_set / wait_cancelled / wait_satisfied / wait_expired / nudged / escalated / archived / unarchived。
  - 写入：TaskService（create/update）、TaskNudgeService、TaskWaitService；actor = agent/operator/system。
  - 读取：`GET /api/threads/:id/tasks/:taskId/events?limit=`（1..500，oldest→newest）；Hub 任务卡「历史」时间线。
- **归档 / 保留**：
  - `tasks.archived_at`；仅 `done` 可归档；operator-only；`PATCH { archived }` 走 `expectedRevision` CAS；reopen 自动解除归档。
  - thread / global 列表默认排除已归档，`includeArchived=1` 包含；`listByKind` 排除已归档（PR 轮询停止）。
  - Hub：done 卡「归档」+「已归档 ×N」折叠区 +「恢复」；全局页「显示已归档」+ 已归档 chip。
  - 不自动 TTL 删（TTL=0 铁律）；硬删连带清除事件。

## 2. 验证证据

- daemon targeted：`f095-task-history-archive`（7 新：事件序列/actor、reassign/wait、nudge/escalate、跨用户拒绝 + 删除清事件、归档权限/列表/恢复、reopen 自动解除 + PR 轮询停止、500 条保留）+ `f095-task-api`（归档 + events API）+ `f095-task-wait` / `f095-task-board` / `f018-db-migrations` / `f047-schema-parity` 全绿。
- daemon full：145 files passed / 4 skipped；930 tests passed / 5 skipped。
- web unit：64 files / 368 passed（TasksPane 历史 + 归档/恢复；TasksPage 显示已归档）。
- Playwright 全量：66 passed。
- 静态门禁：root `tsc --noEmit`、`check:web`、changed-file biome、`git diff --check`、`check:doc-index`、`check:prompt-assets`、`check:legacy-boundary`、`check:ts-imports`、`check:entry-graphs`、`check:sop-definitions`、`check:daemon-layout` 全绿。
