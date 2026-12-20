---
title: "F104 implementation plan — 任务执行租约（Action Lease / safe_wait / generation / replace）"
doc_kind: plan
status: planned
created: 2026-12-20
updated: 2026-12-20
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F104
related_features: [superagentteam/F103, superagentteam/F102, superagentteam/F097]
---

# F104 implementation plan

落地 `docs/features/F104-action-lease.md`：在 F103 dispatch + F102 executionRef 之上加「同一主题同时只允许一个执行者」的
任务执行租约。**migration 028 `task-action-lease`**（`action_leases` 表 + 唯一 active 索引 + `task_events` 加 3 个 lease kind）。

## 1. 开工决定

- **Identity**：`subjectRef = task:<taskId>`、`actionFamily = implement`、`successorSlot = implementer`；唯一 partial index 保证同主题仅 1 active。
- **获取**：`post_message`/`cross_post_message` 的 `dispatch`（action=implement）在消息事务内 acquire；
  有 active lease → `safe_wait`（无消息/无唤醒）；`dispatch.replace:{expectedGeneration}` CAS 改派（gen+1）；
  `review`/`investigate` 不建 lease。
- **holder 写权**：active lease holder 可 update 被租任务（含跨 thread），绑定 executionRef；owner/operator 保留权限；
  非 holder 非 owner → `lease_holder_mismatch`；旧 holder → `lease_stale`；active 期间 generic owner 变更/delete → `task_lease_active`。
- **handoff**：有 active lease 时同事务 gen+1 切新 owner + `lease_replaced`。
- **终态**：`task_done`（update/closeContract）同事务完成 lease + `lease_completed`。
- **不做**：coordination / approval / parallel / localReviewVerdict / return-release / Ball Custody 8 态机 / 全局 Custody 页。

## 2. 交付（W1–W5）

- **W1 shared / migration 028**：`ActionLease`/`ActionLeaseOutcome`/`TaskCustodyView`/`TaskView.custody`/TaskEventKind +3；
  `028-task-action-lease.ts`（action_leases + 索引 + task_events 重建）+ `migrations/index.ts`。
- **W2 Lease store / TaskService / Store**：`domains/tasks/leases.ts`（`ActionLeaseStore`：getActive/getLatest/insert/complete）；
  `TaskService`：`acquireDispatchLease`、`completeLeaseForTaskDone`、holder 写权/executionRef、handoff 联动、delete/owner-change 围栏、`view().custody`；
  TaskErrorCode += `task_lease_active` / `lease_holder_mismatch` / `lease_stale`；`closeContract` 完成 lease。
- **W3 A2A tools**：`tool-surface.ts` dispatch schema 加 `replace` + guideline；`tool-service.ts` `admit` 事务内 acquire lease、
  `safe_wait`/`stale_generation` 结果（`SafeWaitResult`）、消息 `taskDispatch.lease`、`replace` 校验；
  `assets/l0/a2a.md` + f094 golden。
- **W4 Web**：`TaskView.custody` chip（TasksPane / TasksPage）+ `taskEventSummary` lease 事件 + CSS。
- **W5 文档 / 测试**：F104 spec、本计划、BACKLOG、docs/README、report；
  `f104-action-lease.test.ts` + 迁移测试 28 + web unit + `f104-action-lease.spec.ts`。

## 3. Verification

- 定向 daemon：F104 + F103 + F102 + F101 + F100 + F099 + F098 + F097 + F096 + F095* + F018 migrations/post/tool-bridge + F094 + F025
- 全量 daemon（先 `build:offline`）
- web unit + Playwright 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、`git diff --check`

## 4. Rollback

- migration 028 down：drop `action_leases` 索引/表 + 重建 `task_events` 旧 CHECK；有 lease_* 事件时 fail-closed。
- 回滚 = revert F104 commit。

## 5. Outcome

- 实现完成（W1–W5）；验证记录见 `docs/reports/2026-12-20-f104-action-lease.md`。
- PR #554 merged `4134a882f`（reviewed exact HEAD `724a70264`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `6bd14256` 与 PR head tree 一致）；post-merge push CI `50638141112` success；runtime 已部署 `4134a882f`（bootSequence 273，migration 028 `task-action-lease` applied，部署前备份 `f018.db.bak-f104-runtime-20261220T1434Z`）。
