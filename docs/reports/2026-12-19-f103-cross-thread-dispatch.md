---
title: "F103 cross-thread dispatch & dispatchGate — detectedFeatureIds, dispatchGate, task-linked dispatch"
doc_kind: report
status: active
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F103, superagentteam/F097, superagentteam/F102]
---

# F103 cross-thread dispatch & dispatchGate — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f103-dispatch-gate`, branch `feat/f103-dispatch-gate`, base `730c577c3` (F102 closeout).
> Direction: operator 2026-12-19「继续」— 按 `docs/plans/0076-taskitem-v2-sequence.md` 顺序做 F103（跨 thread 派活 + dispatchGate）。
> PR / merge / runtime deployment 记录在合入后补（closeout）。

## 1. 交付（W1–W5）

- **W1 shared / migration 027**（`packages/superagentteam-shared/src/types/{task,message}.ts`、`infrastructure/db/migrations/027-task-dispatch-gate.ts`）：
  - `DispatchGateStatus` / `SuggestedCrossPostAction` / `DispatchGateState` / `TaskDispatchAction` / `TaskDispatchRecord`；
    `TaskItem.detectedFeatureIds?` / `dispatchGate?`；`MessageExtra.taskDispatch?`；`TaskEventKind += dispatch_gate`；
  - `extractFeatureIds(text)` / `canonicalFeatureId(raw)`（`Ff(\d{2,4})`，<1000 补零到 3 位，去重排序）；
  - migration 027 `task-dispatch-gate`：tasks 加 `detected_feature_ids_json`（JSON array CHECK）/ `dispatch_gate_json`（JSON object CHECK）；
    重建 `task_events` 拓宽 `dispatch_gate` kind（行+索引保留；down 有 `dispatch_gate` 事件时 fail-closed）。
- **W2 TaskService / Store**（`domains/tasks/{store,service,errors}.ts`）：
  - work 任务创建（普通 + 契约）自动检测 F-ID；`currentFeatureId` 排除当前 scope；外部 F-ID + 无决定 → agent 创建落 `missing` +
    `suggestedAction`；operator 创建只落 `detectedFeatureIds`（显式 `dispatchGate` 仍校验落库）；
  - `update_task` 支持 `dispatchGate` patch；`dispatched` 走 server 证据校验（真实存在、在 `dispatchedThreadId`、是当前 thread 的
    cross-post、由 caller 发出（operator 例外）、若带 `taskDispatch` 则 `taskId` 一致），失败 400 `dispatch_evidence_invalid`；
    `not_dispatched` 必填 reason；变更记 `dispatch_gate` 事件；
  - `validateTaskDispatch`（work、非 done、owner/未分配、无其他 active execution）+ `recordCrossThreadDispatch`（调用方事务内）
    + `verifyDispatchGate`。
- **W3 A2A tools**（`domains/a2a/tools/{tool-service,tool-surface}.ts`、`assets/l0/a2a.md`）：
  - `create_task`：`currentFeatureId` + `dispatchGate`；`missing` 时返回 `dispatchGateWarning`；
  - `update_task`：`dispatchGate`；`post_message` / `cross_post_message`：`dispatch: { taskId, action? }`；
  - `cross_post_message + dispatch` 单事务：`[任务派发]` 自足消息 + `extra.taskRef`/`extra.taskDispatch` + `message_wake` 目标 +
    源任务 gate 置 `dispatched` + `dispatch_gate` 事件；`post_message + dispatch` 同 thread 派发消息不改 gate/owner；
    幂等 hash 纳入 dispatch；响应附 `taskDispatch`；
  - guideline + L0 golden + f094 golden hash 更新。
- **W4 Web / REST**（`superagentteam-web/src/...`）：
  - `dispatchGateSummary` + 任务卡 / 全局页 dispatch gate chip（待派发 / 已派发 → thread / 未派发）+ 样式；
  - 历史 `dispatch_gate` 事件摘要；REST create/update 经 TaskService 自动支持 `dispatchGate`。
- **W5 文档 / 测试**：F103 spec、`docs/plans/0083-f103-cross-thread-dispatch.md`、BACKLOG、docs/README、本报告；
  `f103-dispatch-gate.test.ts`（15 用例）+ 迁移测试 27；web unit + `f103-dispatch-gate.spec.ts`。

## 2. Verification

- daemon targeted：20 files（`f103-dispatch-gate` 15 + F095–F102 / F018 migrations+post/tool-bridge / F094 / F025）全绿。
- daemon full（先 `build:offline`）：**152 passed | 4 skipped**（156 files）；**1001 passed | 5 skipped**（1006 tests）。
- web unit：64 files / **381 passed**；`tsc -p tsconfig.json --noEmit` OK。
- Playwright：`f103-dispatch-gate.spec.ts` 通过；全量 **72 passed**。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`（113 feature docs / 103 BACKLOG rows）、`check:sop-definitions`、
  `check:prompt-assets`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、
  changed-file biome、`git diff --check` — 全绿。

## 3. Rollback

- migration 027 down：删除 tasks 2 列并重建 `task_events` 旧 CHECK（存在 `dispatch_gate` 事件时 fail-closed）。
- 回滚 = revert F103 commit；旧代码忽略新列（JSON 字段 additive）。

## 4. Review / merge

- 待 review；merge / CI / runtime 记录合入后 closeout 补。
