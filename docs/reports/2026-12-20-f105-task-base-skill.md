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
> Merge: PR #556 merged `897ea89c4`（reviewed exact HEAD `1b414d0bc`, 砚砚 approve 无 P1/P2, CI 7/7）。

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

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `1b414d0bc` —— **放行（approve），无 P1/P2**：逐条对照 F095–F104 代码核实 13 个错误码语义、数字型声明（outcome 四值 / events 500 cap / 催办 24h·72h·24h·2 次 / 归档仅 done·operator-only）、真实工具名（`request_approval` / `propose_schedule` 在 `A2A_V1_TOOL_NAMES`）、边界表述（同 holder 也 safe_wait、hold_ball 边界、PR 无 owner 只更新快照、reopen 不自动恢复触发器）、manifest 层级与 next 链、refs 链接闭合、索引计数同步；2 条非阻塞 P3（`update_task` 既有工具文案在 active lease 下的 claim 描述可在后续 follow-up 收紧；SKILL 正文与 triggers 工具名风格差异）。
- **PR CI**：run `50640265852` **7/7 success**（changes / verify / tests / supply-chain / mcp-conformance / e2e-browser / build-check-test）。
- **Merge**：PR #556 merged `897ea89c4`（2026-12-20T14:58:39Z）；merge tree `c31f8882e` 与 PR head tree 一致。
- **post-merge push CI**：`50640678399` success。
- **Runtime**：`superagentteam-runtime` 已更新到 `897ea89c4`（`build:offline` + production web build），重启后 running / health ready（bootSequence 275）/ `--check-write` ok / web 200 / `/api/threads` 200；catalog 32 skills / 8 base（含 `superagentteam-task`），diagnostics 0；无新 migration（schema 28）。
