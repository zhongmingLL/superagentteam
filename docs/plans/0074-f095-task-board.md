---
title: "F095 implementation plan — Task board (thread-scoped work items)"
doc_kind: plan
status: implemented
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F095
related_features: [superagentteam/F018, superagentteam/F086, superagentteam/F090]
---

# F095 implementation plan

## 1. Goal

落地 `docs/features/F095-task-board.md` 与 DP-F095（5=A）：thread-scoped Task 工作项 + A2A 工具 + operator API + Hub 任务面板 + 与 F086 定时任务的可选单向链接。

## 2. Work units

- **W1（F095.1）**：`tasks` migration 020；`TaskStore` / `TaskService`；A2A `create_task` / `update_task` / `list_tasks`（surface / allowlist / control / loop guard）；operator API `/api/threads/:id/tasks`；change topic `tasks`。
- **W2（F095.2）**：Hub `TasksPane` + `tasks` store/api；RightRail `tasks` surface 替换 placeholder；ThreadPage 刷新接线；unit + Playwright。
- **W3（F095.3）**：`message_wake.taskId` 可选链接（同 thread 校验）；fire 附 task 上下文 + `extra.taskRef`；`list_tasks.linkedTriggers`；`propose_schedule` / operator schedule 支持 taskId；task done 不自动联动。
- **W4**：legacy-boundary guard 明确 `tasks` 不是 task-first 表；文档/README/BACKLOG 同步。
- **W5（F095.4）**：operator 顶栏任务入口（`ThreadTasksButton`，未完成数 + 直达 `tasks` surface），复用面板内联创建表单。
- **W6（F095.5）**：`domains/tasks/snapshot.ts` + `T10` hook（order 750）；`createContextAssembler` 读取 taskStore 并注入有界快照；无任务 skipped、读取失败降级。
- **W7（F095.6）**：`feat-lifecycle` / `receive-review` skill 增加任务引导（软提示，非强制门禁）。
- **W8（F095.7）**：任务板使用收口——来源消息跳转、`DELETE` 删除（解绑关联定时触发器）、T10 ≥3d 滞留提醒、新建表单 `relatedFeatureId`。

## 3. Verification

- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f095-task-board f095-task-api f018-db-migrations f047-schema-parity f018-r1c-review2 f037-fullstack-e2e f094-prompt-assets f086-scheduler f090-approval-service`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f095-task-snapshot f093-turn-context-pipeline`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f095-task-snapshot f095-task-board f095-task-api f093-turn-context-pipeline f086-scheduler f090-approval-service`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon`（全量）
- `npm test --workspace @superagentteam/web`；`npm run e2e --workspace @superagentteam/web -- f095-task-panel`
- `npm test --workspace @superagentteam/web -- thread-tasks-button tasks-pane`
- `npm test --workspace @superagentteam/web -- tasks-pane task-store thread-tasks-button right-rail`
- `npm run test:scripts`；`check:legacy-boundary` / `check:doc-index` / `check:sop-definitions` / `check:prompt-assets` / `tsc --noEmit` / `check:web` / `browser-smoke` / `git diff --check`

## 4. Rollback

- 新表/新工具/新 API/新 UI 均为增量；回退单 PR 即可（migration 020 down = drop `tasks`）。F086 无 taskId 时行为不变。

## 5. Outcome（2026-12-15）

- PR #513 merged `fe8cf5753`（reviewed exact HEAD `043d66604`，砚砚 approve，CI 7/7；merge tree `e14f2e103` 与 reviewed HEAD 一致）。
- 证据：`docs/reports/2026-12-15-f095-task-board-implementation.md`；状态：`docs/features/F095-task-board.md`（implemented）。

## 6. Follow-up outcome（2026-12-16）

- PR #515 merged `78d2bb5ca`（reviewed exact HEAD `4cd2424d1`，砚砚 approve，CI 7/7；merge tree `b2960143` 与 reviewed HEAD 一致）。
- 交付：F095.4 顶栏 operator「任务」入口 + 未完成计数；F095.5 `T10` turn-context 任务快照；F095.6 `feat-lifecycle` / `receive-review` skill 软引导。

## 7. F095.7 outcome（2026-12-16）

- PR #519 merged `fcccdee6e`（reviewed exact HEAD `6591a7059`，砚砚 approve，CI 7/7；merge tree `a6554640` 与 reviewed HEAD 一致）。
- 交付：来源消息跳转；operator DELETE（解绑关联定时触发器，不级联取消）；T10 ≥3d 滞留提醒；新建表单 `relatedFeatureId`。

## 8. F095.8 work unit（2026-12-16）

- **W8（全局只读总览）**：`GET /api/tasks`（本人未删 thread 聚合 + `threadTitle` + status/kind/owner/limit 过滤）；
  `TasksPage`（`/tasks`）+ NavRail 启用 + 状态/类型/负责人筛选 + 跳回原 thread 任务面板（`?pane=tasks`）。
- 验证：daemon `f095-global-tasks` + F095/F096 定向回归；web `tasks-page` / `global-tasks-store` / 全量；
  Playwright `f095-global-tasks`（含 390 溢出）；静态门禁。
- Outcome（收口时补 PR/merge 记录）：见 `docs/reports/2026-12-16-f095-global-tasks.md`。

## 9. F095.8 outcome（2026-12-16）

- PR #523 merged `298bc525c`（reviewed exact HEAD `daffc8115`，砚砚 approve，CI 7/7；merge tree `2be4848e3` 与 reviewed HEAD 一致）。
- 交付：`GET /api/global-tasks`（本人未删 thread 只读聚合 + filters + `threadTitle`）；`TasksPage` `/tasks`（状态/类型/负责人筛选 + 跳回 `/thread/:id?pane=tasks`）；NavRail「Tasks」启用；runtime 已部署 `298bc525c`。

## 10. F095.9 work unit（2026-12-16）

- **W9（任务体验小步）**：任务卡「定时触发 ×N」可点（1 个 → `/scheduled?triggerId=`，多个 → `/scheduled?taskId=`）；
  任务卡「加定时提醒」→ `/scheduled?new=1&threadId=&taskId=` 预选；ScheduleDialog「关联任务」下拉 + `taskId` 提交；
  Schedule 列表/详情显示关联任务；`superagentteam_list_tasks` schema 补 `kind`。
- 验证：daemon `f095-task-api` + `f096-pr-tracking`（含 poller stop/resume 与 list_tasks kind）；web 单测；
  Playwright `f095-task-ux`（触发跳转 / 加提醒 / 停止恢复 / 390）；静态门禁。
- Outcome（收口时补 PR/merge 记录）：见 `docs/reports/2026-12-16-f095-task-ux.md`。

### F095.9 outcome（2026-12-16）

- PR #525 merged `bcd7c5981`（reviewed exact HEAD `8969ea234`，砚砚 approve，CI 7/7；merge tree `5c590a86e` 与 reviewed HEAD 一致）；runtime 已部署 `bcd7c5981`。
- 交付：定时触发 UI 闭环（任务卡 `定时触发 ×N` 跳转、`加定时提醒` 预选、Schedule 关联任务下拉与展示、`?triggerId`/`?taskId`/`?new=1`）+ `list_tasks` schema `kind`；同批含 F096 停止跟踪。

## 11. F095.10 work unit（2026-12-16）

- **W10（任务体验四件）**：任务卡编辑 + expectedRevision CAS（含 409 冲突提示刷新）；从消息建任务（消息操作 + 弹窗 + operator `sourceMessageId` 校验 + 建后打开任务面板）；done 自动暂停 active linked trigger（不自动恢复）；已完成折叠 + `/api/global-tasks?status=open` + TasksPage 默认未完成。
- 验证：daemon `f095-task-board` / `f095-task-api` / `f095-global-tasks`；web `tasks-pane` / `tasks-page` / `message-actions` / `create-task-from-message-dialog`；Playwright `f095-task-polish` + 既有全量；静态门禁。
- Outcome：PR #529 merged `52385c992`（reviewed exact HEAD `8770a4991`，砚砚 approve，CI 7/7；post-merge push CI `49848250800`；merge tree `f597a323e` 与 reviewed HEAD 一致）；runtime 已部署 `52385c992`；证据见 `docs/reports/2026-12-17-f095-task-polish.md`。

## 12. F095.11 work unit（2026-12-16）

- **W11（任务领取/归属权限 + 系统 harness）**：归属/认领（未分配 status→doing 即认领、已分配仅 owner/operator、owner 可转派/释放、403 `task_not_owner`）；`TaskNudgeService`（doing≥24h / blocked≥72h 未更新 → `message_wake` owner；24h 冷却；2 次后升级主架构师或 operator；不改 status）；`completion` 记录 + 系统校验（operator / PR merged-closed / approved SOP gate）+ Hub 徽标；migration 022。
- 验证：daemon `f095-task-harness` / `f095-task-board` / `f095-task-api` / `f096-pr-tracking` / `f018-db-migrations`；web `tasks-pane` / `tasks-page`；static gates。
- Outcome：PR #531 merged `5ce567072`（reviewed exact HEAD `9e1992fcf`，砚砚 approve，CI 7/7；post-merge push CI 被 #532 docs push 取代；merge tree `486b4002a` 与 reviewed HEAD 一致）；runtime 已部署 `5ce567072`；证据见 `docs/reports/2026-12-17-f095-task-ownership-harness.md`。

## 13. F095.12 work unit（2026-12-16）

- **W12（任务级等待 + 统一 task watcher）**：`TaskWatcherService` 单循环驱动 `track`（pr_tracking）+ `await`（work 任务 wait），共享 per-tick PR 抓取缓存；wait 条件 v1 `github_pr`（merged/closed/ci_success/review_approved）+ `deployment_revision`（runningRevision 相等/前缀）；`update_task wait` 设置/取消；满足/超时一次唤醒 owner（无 owner 只更新）；done/取消停；migration 023 `wait_json`；Hub 等待 chip + 取消等待。
- 验证：daemon `f095-task-wait` / `f096-pr-tracking` / `f095-task-board` / `f018-db-migrations`；web `tasks-pane` / `tasks-page`；static gates。
- Outcome：PR #533 merged `24dce369f`（reviewed exact HEAD `b91bbd017`，砚砚 approve，CI 7/7；post-merge push CI `49872561625`；merge tree `eaeb436a7` 与 reviewed HEAD 一致）；runtime 已部署 `24dce369f`；证据见 `docs/reports/2026-12-17-f095-task-wait.md`。

## 14. F095.13 work unit（2026-12-17）

- **W13（任务历史/审计 + 归档/保留）**：`task_events`（migration 024，seq 排序、17 类事件、actor、detail、500/任务上限）+ `TaskService`/`TaskNudgeService`/`TaskWaitService` 写入 + `GET .../events` + Hub 时间线；`tasks.archived_at`（仅 done、operator-only、CAS、reopen 自动解除）+ 列表默认排除 / includeArchived + `listByKind` 排除 + Hub 归档/已归档区/恢复 + TasksPage 显示已归档；不自动 TTL 删。
- 验证：daemon `f095-task-history-archive` / `f095-task-api` / `f095-task-wait` / `f095-task-board` / `f018-db-migrations` / `f047-schema-parity`；web `tasks-pane` / `tasks-page` / `task-store`；Playwright 全量；静态门禁。
- Outcome：PR #535 merged `b42da7e4a`（reviewed exact HEAD `b920507c0`，砚砚 approve，CI 7/7；post-merge push CI `49984801335`；merge tree `c51d9740b` 与 reviewed HEAD 一致）；runtime 已部署 `b42da7e4a`；证据见 `docs/reports/2026-12-17-f095-task-history-archive.md`。
