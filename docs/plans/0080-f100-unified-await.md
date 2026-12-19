---
title: "F100 implementation plan — 统一等待契约升级（TaskAwaitState 行为）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F100
related_features: [superagentteam/F097, superagentteam/F095, superagentteam/F096, superagentteam/F099]
---

# F100 implementation plan

落地 `docs/features/F100-unified-await.md`：在 F097 已落的 `TaskAwaitState`（F280 形状）之上补齐**行为**——
多谓词 any-of、注册时 baseline 冻结、generation 换代、一次性 outcome/delivery、等待 chip 增强。
**无新 migration**（`tasks.wait_json` 已存 F280 形状；新增字段为 additive JSON）。

## 1. 开工决定（Open Questions 已定）

- **输入**：首选 `{ when: TaskAwaitPredicate[], expiresAt? }`（1..8，规范化后去重）；旧单条件 `{ source, pr?, expect?, revision? }`
  兼容归一为 `when:[...]`（deprecated）；`when` 与 `source` 混用 400。
- **baseline**：运行时边界（A2A `updateTask` 带 wait 时 + REST `PATCH .../tasks/:id`）先调用
  `TaskWaitService.captureBaseline`，再进入同步 `TaskService.update`；PR 谓词按不同 PR 各 fetch 一次，deployment 谓词读
  `runningRevision`；观测失败 → `wait_baseline_failed` 502 fail-closed，不落 wait。`TaskAwaitBaseline` 增 `prs`
  （每 PR 快照 map），顶层字段保留首个 PR。
- **换代**：`generation = previous.generation + 1`；替换 active wait 时写 `wait_cancelled(reason=replaced)` + `wait_set`（同一次更新）。
- **取消**：`wait: null` 将 active wait 置 `cancelled`（`detail:"manual"`, `delivery:"not_needed"`），终态幂等不变；done → `cancelled`
  （`detail:"task_done"`）。
- **any-of**：逐谓词求值，任意命中即 `satisfied`（`outcome.matched` = 命中谓词）；单谓词失败不阻断其他谓词；全部未命中且有错 →
  `lastError`；成功清空。`expiresAt` 先判：到期 → `expired`。
- **唤醒**：owner 存在（enabled、thread 未删）→ `updateWait` + `[任务等待]`/`[任务等待·超时]` system 消息（`extra.taskWait` 含
  `matched`/`generation`/`outcomeId`）+ `message_wake` 同事务提交，`delivery:"delivered"`；失败整笔回滚下 tick 重试。
  无 owner → 仅更新 wait（`delivery:"not_needed"`）。不改 task `status`/`revision`/`updatedAt`。
- **watcher**：沿用单循环（PR track + Issue track + wait），PR track 与 wait 共享 per-tick cache，多谓词/多任务同 PR 只 fetch 一次。
- **UI**：多谓词「或」连接；satisfied 优先显示 `outcome.matched`；终态展示 outcome 摘要（任务卡 + 全局页一致）。

## 2. Work units

- **W1 shared**（`types/task.ts`、`types/message.ts`）：`TaskWaitWhenInput` / `TaskWaitSetInput`；`TaskAwaitPrBaseline` +
  `TaskAwaitBaseline.prs?`；`MessageExtra.taskWait` 增 `matched?`/`generation?`/`outcomeId?`。
- **W2 daemon wait 输入与状态**（new `domains/tasks/wait-input.ts`、`service.ts`、`errors.ts`）：
  - `parseTaskWaitInput`（when[] 1..8、谓词校验、规范化、去重、legacy 兼容、混用拒绝）；
  - `buildTaskAwaitState`（generation 递增、baseline 安装）、`cancelTaskAwaitState`；
  - `TaskService.validateWaitTarget` + `update(..., { waitBaseline })`；`wait:null`/done → cancelled；事件 detail（generation /
    predicates / matched / outcomeId / replaced）。
- **W3 daemon poller**（`domains/tasks/wait.ts`）：
  - `captureBaseline`（PR fetch / deployment observe，fail-closed）；
  - `pollOnce` any-of + per-predicate 错误容错 + 过期判定 + 一次性 outcome/delivery + 唤醒事务；
  - `evaluate` detail 带 baseline → current；事件带 `matched`/`generation`/`outcomeId`。
- **W4 A2A / REST / runtime**：
  - `A2AToolService.updateTask`（wait 带 baseline capture 的 async 路径，无 wait 保持 sync 重载）+ `control.ts` await；
  - `routes/tasks.ts` PATCH wait 走 `validateWaitTarget` → `captureBaseline` → `tasks.update`；
  - `a2a-runtime.ts` 注入 `waitBaseline: taskWait`；`tool-surface.ts` 描述与 wait schema（`when[]` + legacy 字段）；
  - `A2A_PROMPT_GUIDELINES` + `assets/l0/a2a.md` golden 更新（f094）。
- **W5 Web**（`labels.ts`、`TasksPane.tsx`、`TasksPage.tsx`、`api.ts`）：`waitSummary` 多谓词「或」+ `outcome.matched`；
  `waitOutcomeSummary` 终态摘要；任务卡与全局页渲染一致；`UpdateTaskRequest.wait` 接受 `TaskWaitSetInput`。
- **W6 文档 / 测试**：F100 spec、本 plan、BACKLOG、README、report；`f100-unified-await.test.ts`（11 用例）、
  `f095-task-wait` 迁移、web unit + `f100-unified-await.spec.ts`。

## 3. Verification

- 定向 daemon：`f100-unified-await f095-task-wait f095-task-board f095-task-history-archive f095-task-harness f096-pr-tracking f097-taskitem-v2 f098-contract-task f099-issue-tracking f094-prompt-assets f025-tool-schema f018-r5-a-tool-bridge`
- 全量 daemon（先 `build:offline` + hydrate pinned catalog）
- web unit + `tsc -p tsconfig.json --noEmit`
- Playwright：`f100-unified-await.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:prompt-assets`、`check:legacy-boundary`、
  `check:ts-imports`、`check:entry-graphs`、`check:sop-definitions`、`check:daemon-layout`、biome、`git diff --check`

## 4. Rollback

- 无 migration；回滚 = revert F100 commit。旧 wait 行（单谓词 F280 形状）仍可被旧代码读取（`when[0]`）；
  F100 新写字段（`baseline.prs` / `matched` extra 等）被旧逻辑忽略，不破坏既有数据。

## 5. Outcome

- 实现完成（W1–W6）；验证记录见 `docs/reports/2026-12-19-f100-unified-await.md`。
- PR #546 merged `bc5746b57`（reviewed exact HEAD `514408b68`，砚砚 approve 无 P2/P3；CI 7/7；merge tree `02c44dbc` 与 PR head tree 一致）；post-merge push CI `50471411580` success；runtime 已部署 `bc5746b57`（bootSequence 265，无新 migration，部署前备份 `f018.db.bak-f100-runtime-20261219T0934Z`）。
