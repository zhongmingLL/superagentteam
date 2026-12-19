---
title: "F102 task execution binding & handoff — executionRef, ownerRevision, ordinary handoff message"
doc_kind: report
status: active
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F102, superagentteam/F097, superagentteam/F098, superagentteam/F100]
---

# F102 task execution binding & handoff — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f102-task-handoff`, branch `feat/f102-task-handoff`, base `1564a8b85` (F101 closeout).
> Direction: operator 2026-12-19「继续」— 按 `docs/plans/0076-taskitem-v2-sequence.md` 顺序做 F102（执行绑定 + 任务交接）。
> Merge: PR #550 merged `9627aea45`（reviewed exact HEAD `9118ff07f`, 砚砚 approve 无 P1/P2, CI 7/7）。

## 1. 交付（W1–W6）

- **W1 shared**（`types/task.ts`、`types/message.ts`）：`TaskExecutionRef`、`TaskHandoffRecord`；TaskItem 增 `executionRef` /
  `ownerRevision` / `ownerChangedAt` / `lastAppliedHandoffMessageRef`；`TaskEventKind += handoff`；`MessageExtra.taskHandoff`。
- **W2 migration 026 + store**（`migrations/026-task-execution-handoff.ts`、`store.ts`）：
  - tasks ADD COLUMN `execution_ref_json` / `owner_revision`(default 0) / `owner_changed_at` / `last_applied_handoff_message_ref`；
  - 重建 `task_events` 拓宽 kind CHECK 含 `handoff`（保留既有事件行 + 索引）；down 在有 handoff 事件时 fail-closed；
  - `TaskStore` 读写新列、`releaseExecutionByTurn(turnExecutionId)`（无 revision/updatedAt bump）。
- **W3 execution lifecycle**（`turns/store.ts`、`tasks/service.ts`、`app/a2a-runtime.ts`）：
  - `TurnExecutionStore` 可选 `onTerminal` hook（`transitionTerminal` + `interruptRunningBefore` 同事务触发）；runtime 接线到
    `taskStore.releaseExecutionByTurn`；
  - `TaskService.executionInfo`（runtime 注入 turns 查询）；创建/认领/turn 内更新绑定 `executionRef`；active 围栏
    （409 `task_execution_active`）、`ownerChangedAt` 围栏（409 `task_assignment_changed`，交接消息 turn 例外）、stale 清理、done 清空；
  - `ownerRevision` 仅 owner 变化 +1 + `ownerChangedAt`；`claimed`/`reassigned`/`released` 事件 detail 带 `ownerRevision`。
- **W4 handoff**（`service.ts`、`a2a/tools/{tool-service,control,tool-surface}.ts`、`api/routes/tasks.ts`、`tasks/index.ts`）：
  - `TaskService.handoff`：校验（work/非 done/owner 或 operator/target enabled/CAS/active execution）→ 单事务改 owner、清 executionRef、
    记录 `lastAppliedHandoffMessageRef`、写 `[任务交接]` 消息（`extra.taskRef`+`extra.taskHandoff`）、`message_wake` 目标、`handoff` 事件；
  - A2A `superagentteam_handoff_task`（credential allowlist + dispatch + tool schema + guideline）；`A2AToolContext.callerParentInvocationId`
    由 control 从 turn 注入，`taskActor` 构造 server-authenticated `TaskExecutionRef`；
  - REST `POST /api/threads/:id/tasks/:taskId/handoff`（CSRF，返回 task/messageId/queueEntryId）。
- **W5 Web**（`domains/tasks/{api,store,labels}.ts`、`TasksPane.tsx`、`TasksPage.tsx`）：
  - `handoff` API/store；任务卡「执行中」chip + `交接` 内联表单（目标 agent 排除当前 owner、备注、负责人版本 rN、确认交接）；
    历史事件「交接 → <agent>」；全局 `/tasks`「执行中」chip。
- **W6 文档 / 测试**：F102 spec、`docs/plans/0082-f102-task-execution-handoff.md`、BACKLOG、docs/README、本报告；
  `f102-task-handoff.test.ts`（9 用例）；迁移测试 26 / f094 golden / tool-bridge 列表更新；web unit + `f102-task-handoff.spec.ts`。

## 2. Verification

- daemon targeted：18 files / **168 passed**（`f102-task-handoff` 9 + F101/F100/F099/F098/F097/F096/F095*/F018 migration+tool-bridge+review2+multi-mention/F094/F025/F093）。
- daemon full：**151 passed | 4 skipped**（155 files）；**986 passed | 5 skipped**（991 tests）（先 `build:offline`）。
- web unit：64 files / **379 passed**；`tsc -p tsconfig.json --noEmit` OK。
- Playwright：`f102-task-handoff.spec.ts` 通过；全量 **71 passed**（无 flake）。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`（112 feature docs / 102 BACKLOG rows）、`check:sop-definitions`、
  `check:prompt-assets`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、
  changed-file biome、`git diff --check` — 全绿。

## 3. Rollback

- migration 026 down：删除 tasks 4 列并重建 `task_events` 旧 CHECK（存在 `handoff` 事件时 fail-closed）；回滚 = revert F102 commit。

## 4. Review, merge & deployment

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `9118ff07f` —— **放行（approve），无 P1/P2**：独立 SQL 验证 migration 026 up/down（FK check 空、行无损、handoff 可插、bogus kind 拒、down with handoff fail-closed）、防伪造面（execution 坐标全 server-derived）、围栏逻辑（active execution、ownerChangedAt stale fence、handoff turn 豁免、stale ref 清理）、释放链（三个 terminal 调用点同事务 onTerminal）、handoff 单事务、边界与文案兼容（零 legacy 触碰、L0 golden/guideline/tool-surface 同步）；P3 非阻塞记录（store.update 读-合并-写无 SQL revision 条件、done/close_contract & stale 清理缺显式断言、executionInfo dep 缺失时 conservative active）。
- **PR CI**：7/7 success（run `50485811792`：changes / verify / tests / supply-chain / mcp-conformance / e2e-browser / build-check-test）。
- **Merge**：PR #550 merged `9627aea45`（2026-12-19T12:22:37Z）；merge tree `b2c5cee4c` 与 PR head tree 一致。
- **post-merge push CI**：`50486845748` success（7/7）。
- **Runtime**：`superagentteam-runtime` 已更新到 `9627aea45`（`build:offline`），重启后 running / health ready（bootSequence 269）/ `--check-write` ok / web 200 / `/api/threads` 200；migration 026 `task-execution-handoff` applied（schema 26；tasks 4 列 + task_events `handoff` kind；integrity_check ok，foreign_key_check 空）；部署前备份 `f018.db.bak-f102-runtime-20261219T1223Z`（0600，integrity_check ok，schema 25）。
