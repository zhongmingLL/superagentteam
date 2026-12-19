---
title: "F103 implementation plan — 跨 thread 派活 + dispatchGate（detectedFeatureIds / dispatchGate / task-linked dispatch）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F103
related_features: [superagentteam/F097, superagentteam/F102, superagentteam/F095]
---

# F103 implementation plan

落地 `docs/features/F103-cross-thread-dispatch.md`：在 F097 TaskItem v2 + F102 execution/handoff 之上补跨 thread 派活与
dispatchGate。**migration 027 `task-dispatch-gate`**（tasks 加 2 列 JSON + 重建 `task_events` 拓宽 `dispatch_gate` kind）。

## 1. 开工决定

- **检测**：shared `extractFeatureIds(text)`（`Ff(\d{2,4})`，<1000 补零到 3 位，去重排序）；`relatedFeatureId` 参与外部集合。
- **gate**：外部 F-ID = all − `currentFeatureId`（省略 = 全部外部）；agent 创建 work 任务无决定 → `missing` + `suggestedAction` + A2A
  `dispatchGateWarning`；`update_task`/create 显式决定生效；`dispatched` 经 server 证据校验（真实跨 thread 消息、来源 thread、caller、taskId 一致）。
- **task-linked dispatch**：`post_message` / `cross_post_message` 可选 `dispatch: { taskId, action? }`（implement/review/investigate）；
  校验源任务（当前 thread、work、非 done、owner/未分配、无其他 active execution）+ 恰好 1 个 target agent；
  生成 `[任务派发]` 自足消息 + `extra.taskRef` + `extra.taskDispatch` + 唤醒；`cross_post_message` 同事务解 gate 为 `dispatched` 并记 `dispatch_gate` 事件。
- **no lease**：不建 action lease 表；任务 `dispatchGate` + `piExtToolCallId` 幂等承担去重/状态真相；若实证需要再立项。
- **UI**：TasksPane 任务卡 + TasksPage 全局页 dispatch gate chip；历史 `dispatch_gate` 事件摘要；不新增编辑表单。

## 2. 交付（W1–W5）

- **W1 shared / migration 027**：`types/task.ts`（`DispatchGateState` / `SuggestedCrossPostAction` / `TaskDispatchRecord` / `TaskDispatchAction` /
  TaskItem 字段 / `TaskEventKind += dispatch_gate`）、`types/message.ts`（`MessageExtra.taskDispatch`）、`extractFeatureIds`；
  `027-task-dispatch-gate.ts`（tasks 2 列 + task_events 重建 + fail-closed down）+ `migrations/index.ts`。
- **W2 TaskService / Store**：TaskStore row/map/create/update 新字段；TaskService create（work/contract）检测 + gate；
  update dispatchGate 校验/验真 + `dispatch_gate` 事件；`validateTaskDispatch`（供消息工具）；`recordCrossThreadDispatch`（事务内）；
  TaskErrorCode += `dispatch_evidence_invalid`。
- **W3 A2A tools**：`tool-surface.ts` create_task/update_task/post_message/cross_post_message schema + 描述 + `A2A_PROMPT_GUIDELINES`；
  `tool-service.ts` createTask 返回 `dispatchGateWarning`、admit 支持 dispatch（校验、`[任务派发]` 消息、gate 更新、幂等 hash、响应 `taskDispatch`）；
  `assets/l0/a2a.md` + f094 golden 更新。
- **W4 Web / REST**：TasksPane / TasksPage dispatch gate chip + labels（`dispatchGateSummary` / `taskEventSummary` dispatch_gate）+ CSS；
  REST 复用 TaskService（create/update 支持 dispatchGate）。
- **W5 文档 / 测试**：F103 spec、本计划、BACKLOG、docs/README、report；
  `f103-dispatch-gate.test.ts` + 迁移测试 27 + web unit + `f103-dispatch-gate.spec.ts`。

## 3. Verification

- 定向 daemon：`f103-dispatch-gate` + `f102-task-handoff` + `f101-pr-tracking` + `f100-unified-await` + `f099-issue-tracking` +
  `f098-contract-task` + `f097-taskitem-v2` + `f096-pr-tracking` + `f095-task-*` + `f018-db-migrations` + `f018-r5-a-tool-bridge` +
  `f094-prompt-assets` + `f025-tool-schema` + `f018-r3-a-post-cross-post`
- 全量 daemon（先 `build:offline`）
- web unit + `tsc -p tsconfig.json --noEmit`
- Playwright：`f103-dispatch-gate.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、`git diff --check`

## 4. Rollback

- migration 027 down：删除 tasks 2 列并重建 `task_events` 旧 CHECK；存在 `dispatch_gate` 事件时 fail-closed。
- 回滚 = revert F103 commit；旧代码忽略新列（JSON 字段为 additive）。

## 5. Outcome

- 实现完成（W1–W5）；验证记录见 `docs/reports/2026-12-19-f103-cross-thread-dispatch.md`。
- PR #552 merged `4483a4bf9`（reviewed exact HEAD `94afdc2e4`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `bfe7ad26f` 与 PR head tree 一致）；post-merge push CI `50494307906` success；runtime 已部署 `4483a4bf9`（bootSequence 271，migration 027 `task-dispatch-gate` applied，部署前备份 `f018.db.bak-f103-runtime-20261219T1341Z`）。
