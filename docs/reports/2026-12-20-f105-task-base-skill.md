---
title: "F105 task base skill — superagentteam-task"
doc_kind: report
status: active
created: 2026-12-20
updated: 2026-12-20
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F105, superagentteam/F089, superagentteam/F095, superagentteam/F104]
---

# F105 task base skill — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f105-task-skill`, branch `feat/f105-task-base-skill`, base `c786e585f` (F104 closeout).
> Direction: operator 2026-12-20「现在SAT TASK系统是相当复杂，task又是当前平台重要基础的组件，我觉得非常有必要将当前task相关整理成一份skill（base skill）」。
> PR / merge 记录合入后 closeout 补。

## 1. 交付（W1–W4）

- **W1 Skill**（`packages/superagentteam-skills/skills/superagentteam-task/`）：
  - `SKILL.md`（66 行）：载体选择 → 四类任务 → 所有权/收口 → 派活/dispatchGate/Action Lease →
    等待与跟踪 → 常见错误；description 用 Use when / Not for / Output。
  - `refs/task-operations.md`（86 行）：工具矩阵、状态/所有权/lease、wait/tracking/events、
    错误码速查。
- **W2 Catalog**：`manifest.yaml` 新增 `superagentteam-task`（`layer: base`、`sops: []`、
  `load: always`、`sop_step: task`），插在 `superagentteam-a2a` 之后；`a2a.next` →
  `task` → `decision`；`packages/superagentteam-skills/README.md` base 清单更新。
- **W3 测试**：`catalog.test.ts` 列表/计数 31→32（含 `superagentteam-task` 在 base 顺序位）；
  `f089-sop-turn-plan.test.ts` 断言 generic base plan 含 `superagentteam-task`。
- **W4 文档/索引**：F105 spec、`0085` 计划、本报告、BACKLOG、docs/README；F089
  `base-vs-sop-skills` / `skill-inventory` / `F089-sop-platform` 与
  `0022-sop-platform` 设计表同步（8 base + 24 dev SOP）。

## 2. Verification

- skills package（`NODE_ENV=development npm test --workspace @superagentteam/skills`）：
  **2 files / 18 tests passed**（catalog 解析 32 skills、diagnostics 空、refs 链接闭合、
  secret scan）。
- daemon targeted：`f089-sop-turn-plan.test.ts` **11 passed**；
  `f089-sop-runtime.test.ts` **1 passed**（先 hydrate model data + `build:offline`）。
- 静态门禁：`check:sop-definitions` OK（1 definition / 4 roles / 6 stages / 6 gates /
  50 rules）；`check:doc-index` OK（115 feature docs / 105 BACKLOG rows）；
  `check:prompt-assets` OK；`git diff --check` OK。

## 3. Rollback

- 回滚 = revert F105 commit；纯增量 skill + 文档，无 migration / 运行时状态。

## 4. Review / merge

- 待 review / merge。
