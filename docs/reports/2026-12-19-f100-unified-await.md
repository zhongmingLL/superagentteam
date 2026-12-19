---
title: "F100 unified await — multi-predicate TaskAwaitState, baseline freeze, generation and outcomes"
doc_kind: report
status: active
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F100, superagentteam/F097, superagentteam/F095, superagentteam/F096, superagentteam/F099]
---

# F100 unified await — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f100-unified-await`, branch `feat/f100-unified-await`, base `33e20016e` (F099 closeout).
> Direction: operator 2026-12-19「继续」— 按 `docs/plans/0076-taskitem-v2-sequence.md` 顺序做 F100（统一等待契约升级）。
> Merge: PR #546 merged `bc5746b57`（reviewed exact HEAD `514408b68`, 砚砚 approve 无 P2/P3, CI 7/7）。

## 1. 交付（W1–W6）

- **W1 shared**（`types/task.ts`、`types/message.ts`）：
  - `TaskWaitWhenInput`（`{ when: TaskAwaitPredicate[]; expiresAt? }`）+ `TaskWaitSetInput`；
  - `TaskAwaitPrBaseline` + `TaskAwaitBaseline.prs?`（按 `owner/repo#N` 的每 PR 注册快照），顶层字段保留首个 PR；
  - `MessageExtra.taskWait` 增 `matched?` / `generation?` / `outcomeId?`。
- **W2 wait 输入与状态**（new `domains/tasks/wait-input.ts`、`service.ts`、`errors.ts`、`index.ts`）：
  - `parseTaskWaitInput`：`when[]` 1..8 去重、谓词校验（`github_pr` 规范化 / `deployment_revision` 4-64 hex）、
    `expiresAt` 未来时间、`when` 与旧 `source` 混用拒绝、legacy 单条件兼容归一；
  - `buildTaskAwaitState`（generation=previous+1、baseline 安装）、`cancelTaskAwaitState`；
  - `TaskService.validateWaitTarget`（baseline fetch 前同步校验存在/同 thread/work/owner）+ `update(..., { waitBaseline })`；
    `wait:null`（active → cancelled，终态幂等）、done → cancelled（`task_done`）；
  - 事件：`wait_set`（`predicates`+`condition`+`generation`+`expiresAt?`）、`wait_cancelled`（`replaced`/`done`/`manual` +
    `generation`+`outcomeId`）。
- **W3 baseline + poller**（`domains/tasks/wait.ts`）：
  - `captureBaseline(waitInput, now)`：按不同 PR 各 fetch 一次（`prs` map + 顶层首 PR），deployment 读当前 `runningRevision`；
    任一观测失败 → `wait_baseline_failed`（502），注册 fail-closed；
  - `pollOnce`：多谓词 any-of；单谓词失败不阻断其他谓词，全部未命中且有错 → `lastError`（成功清空）；`expiresAt` 先判 → `expired`；
    命中 → `satisfied` + 一次性 `outcome`（`outcomeId` / `generation` / `reason` / `matched` / `delivery` / `detail`）+ 事件；
  - 唤醒：owner 存在 → `updateWait` + `[任务等待]`/`[任务等待·超时]` system 消息（`extra.taskWait`）+ `message_wake` 同一事务，
    `delivery:"delivered"`；无 owner 只更新（`delivery:"not_needed"`）；事务失败整笔回滚（wait 保持 active 下 tick 重试）；
  - 不改 task `status` / `revision` / `updatedAt`；`evaluate` detail 带 baseline → current 变化。
- **W4 A2A / REST / runtime**：
  - `A2AToolService.updateTask`：无 wait 保持同步重载；带 wait 时同步校验 → `waitBaseline.captureBaseline`（async）→
    `TaskService.update(..., { waitBaseline })`；`control.ts` `handleA2ACall` async 化并 await；
  - REST `PATCH /api/threads/:id/tasks/:taskId`：wait 时 `validateWaitTarget` → `captureBaseline` → `update`；
  - `a2a-runtime.ts` 注入 `waitBaseline: taskWait`；`tool-surface.ts` wait schema 增 `when[]`（+ legacy 字段）与描述；
  - `A2A_PROMPT_GUIDELINES` + `assets/l0/a2a.md` golden 更新（f094 revision 同步）。
- **W5 Web**（`labels.ts`、`TasksPane.tsx`、`TasksPage.tsx`、`api.ts`）：
  - `waitSummary`：多谓词「或」连接、satisfied 优先展示 `outcome.matched`；
  - `waitOutcomeSummary`：终态摘要（满足条件 / 等待超时 / 取消原因：手动取消·任务完成自动取消·被新等待替换）；
  - 任务卡 + 全局 `/tasks` 等待 chip/outcome 一致；`UpdateTaskRequest.wait` 接受 `TaskWaitSetInput`。
- **W6 文档 / 测试**：F100 spec（AC 勾选、Implementation decisions）、`docs/plans/0080-f100-unified-await.md`、BACKLOG、
  docs/README、本报告；`f100-unified-await.test.ts`（11 用例）、`f095-task-wait` / `f095-task-history-archive` 迁移、
  web unit、`f100-unified-await.spec.ts`。

## 2. Verification

- daemon targeted：12 files / **101 passed**（`f100-unified-await` 11 + `f095-task-wait` / `f095-task-board` /
  `f095-task-history-archive` / `f095-task-harness` / `f096-pr-tracking` / `f097-taskitem-v2` / `f098-contract-task` /
  `f099-issue-tracking` / `f094-prompt-assets` / `f025-tool-schema` / `f018-r5-a-tool-bridge`）。
- daemon full：**149 passed | 4 skipped**（153 files）；**971 passed | 5 skipped**（976 tests）（先 `build:offline`）。
- web unit：64 files / **374 passed**；`tsc -p tsconfig.json --noEmit` OK。
- Playwright：`f100-unified-await.spec.ts` 通过；全量 **68 passed** + 1 个无关 flake（`f080-message-actions` 分支历史复制
  失败，单 spec 复跑 6/6 通过）。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、
  `check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、biome、`git diff --check` — 全绿。

## 3. Rollback

- 无 migration（`tags.wait_json` 复用 F097 F280 形状，新字段为 additive JSON）；回滚 = revert F100 commit。
- 回滚后：既有 `active` wait 行仍可被旧单谓词逻辑读取（`when[0]`）；新写 `baseline.prs` / `outcome.matched` /
  `extra.taskWait.matched` 被旧逻辑忽略，不破坏既有数据。

## 4. Review, merge & deployment

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `514408b68` —— **approve，无 P2/P3**：`wait-input.ts` 单一定义点（1..8 去重、混用拒绝、legacy 兼容）、baseline 在 wait 注册时冻结（非首次轮询懒采集；观测失败 `wait_baseline_failed` 502 不落库）、多谓词 any-of（首中即 satisfied、expiresAt 先判、单谓词失败不阻断其他谓词、成功清 `lastError`）、一次性 outcome + 单次 owner 唤醒（同事务）、无 owner 只更新、不改 status/revision/updatedAt、watcher 共享 per-tick cache；f100 11/11 本地复现。
- **PR CI**：7/7 success（run `50470431876`：changes / verify / tests / supply-chain / mcp-conformance / e2e-browser / build-check-test）。
- **Merge**：PR #546 merged `bc5746b57`（2026-12-19T09:34:36Z）；merge tree `02c44dbc` 与 PR head tree 一致。
- **post-merge push CI**：`50471411580` success（7/7）。
- **Runtime**：`superagentteam-runtime` 已更新到 `bc5746b57`（`build:offline`），重启后 running / health ready（bootSequence 265）/ `--check-write` ok / web 200 / `/api/threads` 200；无新 migration（schema 保持 25 `taskitem-v2`）；部署前备份 `f018.db.bak-f100-runtime-20261219T0934Z`（0600，integrity_check ok）。
