---
title: "F104 task action lease — safe_wait, generation/replace, holder execution binding"
doc_kind: report
status: active
created: 2026-12-20
updated: 2026-12-20
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F104, superagentteam/F103, superagentteam/F102, superagentteam/F097]
---

# F104 task action lease — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f104-action-lease`, branch `feat/f104-action-lease`, base `fac7b4fea` (F103 closeout).
> Direction: operator 2026-12-20「按照你的建议调整实施」— F104 任务执行租约（Alowder ActionSuccessorLease 语义 SAT 适配）。
> PR / merge / runtime deployment 记录在合入后补（closeout）。

## 1. 交付（W1–W5）

- **W1 shared / migration 028**（`packages/superagentteam-shared/src/types/task.ts`、`infrastructure/db/migrations/028-task-action-lease.ts`）：
  - `ActionLeaseStatus` / `ActionLeaseOutcome` / `ActionLease` / `TaskCustodyView`；`TaskEventKind += lease_acquired | lease_replaced | lease_completed`；
    `TaskView.custody?`；`TaskDispatchRecord.leaseId?/generation?`；
  - migration 028 `task-action-lease`：`action_leases` 表（STRICT + CHECK）+ 唯一 active 索引
    `action_leases_active_identity(subject_ref, action_family, successor_slot) WHERE status='active'` + `action_leases_subject`；
    重建 `task_events` 拓宽 3 个 lease kind（行+索引保留；down 有 lease_* 事件 fail-closed）。
- **W2 Lease store / TaskService**（`domains/tasks/{leases,service,errors}.ts`）：
  - `ActionLeaseStore`（getActive/getLatest/getById/insert/complete/wasReplacedHolder）；
  - `TaskService.acquireDispatchLease`（无 active → gen=(latest)+1 + `lease_acquired`；有 active 无 replace → `safe_wait`；
    `replace.expectedGeneration` CAS → 旧 completed(replaced) + 新 gen+1 + `lease_replaced`；generation 不符 → `stale_generation`）；
    派发清空 `executionRef`；
  - holder 写权：active lease holder 可更新被租任务（跨 thread），owner/operator 保留写权；非 holder 非 owner → `lease_holder_mismatch`；
    旧 holder → `lease_stale`；active 期间 generic owner 变更 / delete → `task_lease_active`；active 期间仅 holder 绑定 executionRef；
  - `handoff_task` 有 active lease → 同事务 owner 变更 + lease gen+1 切到新 owner（`lease_replaced`）；
  - `task_done`（update / closeContract）同事务完成 lease（outcome task_done + `lease_completed`）；`TaskView.custody` 投影。
- **W3 A2A tools**（`domains/a2a/tools/{tool-service,tool-surface}.ts`、`assets/l0/a2a.md`）：
  - `post_message` / `cross_post_message` `dispatch.replace:{expectedGeneration}`；`action=implement` 事务内 acquire；
    冲突返回 `SafeWaitResult { outcome: "safe_wait" | "stale_generation", lease }`（不建消息/不入队/不唤醒）；
    消息 `extra.taskDispatch` 带 `leaseId`/`generation`；响应带 `lease`/`taskDispatch.lease`；`review`/`investigate` 保持无 lease；
  - guideline + L0 golden + f094 golden hash 更新。
- **W4 Web**（`superagentteam-web/src/...`）：`custodySummary` + 任务卡 / 全局页 custody chip（持球 / 已收口）；
  `taskEventSummary` 3 个 lease 事件；`.st-task-custody` 样式。
- **W5 文档 / 测试**：F104 spec、`docs/plans/0084-f104-action-lease.md`、BACKLOG、docs/README、本报告；
  `f104-action-lease.test.ts`（9 用例）+ 迁移测试 28 + web unit + `f104-action-lease.spec.ts`。

## 2. Verification

- daemon targeted：16 files / 152 tests（F104 + F095–F103 + F018 migrations/post/tool-bridge + F094 + F025）全绿。
- daemon full（先 `build:offline`）：**153 passed | 4 skipped**（157 files）；**1010 passed | 5 skipped**（1015 tests）。
- web unit：64 files / **383 passed**；Playwright：全量 **73 passed**（含 `f104-action-lease.spec.ts`）。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`（114 feature docs / 104 BACKLOG rows）、`check:sop-definitions`、
  `check:prompt-assets`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、
  changed-file biome、`git diff --check` — 全绿。

## 3. Rollback

- migration 028 down：drop `action_leases` 索引/表 + 重建 `task_events` 旧 CHECK（有 lease_* 事件时 fail-closed）。
- 回滚 = revert F104 commit。

## 4. Review / merge

- 待 review；merge / CI / runtime 记录合入后 closeout 补。
