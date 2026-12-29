---
title: "F130 实施计划 — review_gate 结果自动回到检视发起方"
status: done
created: 2026-12-29
updated: 2026-12-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F130
related_features: [superagentteam/F089, superagentteam/F092, superagentteam/F108]
---

# F130 实施计划 — review_gate 结果自动回到检视发起方

来源：SuperFinaceTeam SOP 测试 findings F-09 / F-11；operator 2026-12-29 拍板：
「检视完 -> 应该回到 coder（检视结果回到检视放起方，无论通过 / 不通过），再由 coder 发起
merge」。契约见 `docs/features/F130-review-result-return-routing.md`。

Architecture cell: 无新增 cell；改动落在 `domains/a2a/tools/tool-service`（record_sop_gate
挂 pendingSuccessor）与 `domains/invocation/settlement`（T2 flush 去重）。无 migration /
A2A tool / API / web / SOP definition 变化。

## 关键契约

- `record_sop_gate` 且 `gateId === "review_gate"`（任何 decision）→ 解析 requester：
  reviewVerdict.requesterAgentId → reviewRequest.requesterAgentId →
  `sopBinding.roleAssignments.coder`；校验存在/启用/≠caller。
- 挂 `pendingSuccessor`（targets=[requester]），由 T2 `flushPendingSuccessors` 入队
  `message_wake`（source=gate message）→ requester 在 reviewer response 提交后被唤醒。
- 同 turn 已显式 target 同一 agent → 去重跳过（标记 flushed）。
- 不自动 merge；不改 `checks.reviewApproved`；其他 gate 不自动路由。

## 工作单元

### W1 — 立项 + RED 测试
- 新建 feature doc / plan 0106，BACKLOG / docs README 登记。
- 新增 `packages/superagentteam-daemon/test/f130-review-return-routing.test.ts`：
  approved → requester wake；changes_requested → requester wake；requester 解析兜底；
  同 turn 显式路由去重；无 requester 不路由。

### W2 — 实现（GREEN）
- `domains/a2a/tools/tool-service.ts`：`recordSopGate` 解析 requester + 挂
  `pendingSuccessor`。
- `domains/invocation/settlement/index.ts`：`flushPendingSuccessors` 同 turn target 去重。

### W3 — 验证
- targeted `f130-*` + `f092-design-discussion-gate` / `f089-sop-runtime` / `f108` 回归。
- daemon full、`npm run check`、`build:offline`、`git diff --check`。

## 状态

- W1：完成（feature doc / plan 0106 / BACKLOG / docs README；RED 确认）。
- W2：完成（`record_sop_gate` review_gate 解析 requester + 挂 `pendingSuccessor`；T2
  `flushPendingSuccessors` 同 turn target 去重；GREEN 5/5）。
- W3：完成（targeted 4 files / 26 tests 绿；daemon full 188 files / 1233 tests 绿；
  `npm run check` / `build:offline` / `test:scripts` 143/143 绿）。
- W4：完成（砚砚 exact-HEAD `4a56179cc` approve → PR #649 CI 7/7 绿 → merged
  `444714936` → post-merge CI `52519250296` 7/7 绿 → runtime 部署 `444714936` boot 347
  → closeout 文档 + worktree cleanup）。

### W4 — Review / merge / 收口
- 非作者 exact-HEAD review（砚砚）→ PR CI → merge → post-merge CI → runtime 部署 →
  closeout 文档 + worktree cleanup。
