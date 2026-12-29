---
feature_ids: [superagentteam/F130]
related_features: [superagentteam/F089, superagentteam/F092, superagentteam/F108]
topics: [sop, review-gate, routing, wake, requester, merge-owner]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-29
updated: 2026-12-29
source_decision: "operator 2026-12-29：检视完 -> 应该回到 coder（检视结果回到检视放起方，无论通过/不通过），再由 coder 发起 merge。"
---

# F130: review_gate 结果自动回到检视发起方（requester）

> **Status: implemented — PR #649 merged `444714936`（reviewed exact HEAD
> `4a56179cc`，砚砚 approve 无 P1/P2，3 条 P3 非阻塞；PR CI run `52518123960` 7/7 绿，
> post-merge CI `52519250296` 7/7 绿）；runtime 已部署 `444714936`（boot 347，health
> ready / check-write ok / mission-hub 200）。** 来源：SuperFinaceTeam SOP 测试 F-09/F-11
> （`/home/ming/agent/sft-sop-test/findings.md`）。关联：F089（SOP 平台化）、
> F092（SOP 角色路由）、F108（typed review verdict）。基线 `origin/superagentteam-work` @
> `5ef1681a5`。

## Why

SOP 测试两次复现（F004 复审、F006 review）：reviewer 记录 `review_gate approved` 后，
如果没有额外再发一条带 target 的消息，runtime 不会唤醒下一棒——球权静默停在 reviewer，
每次都要 operator nudge 才继续 merge。

### 根因

- `record_sop_gate` 写的 gate 消息 `dispatchRefs: []`、无 target；runtime 只按 explicit
  A2A 推进（0007 §3.2），不会凭 gate 决策自动路由。
- role prompt / SOP 里「通过后通知 coder 进入 merge」只是 advisory，依赖模型自觉。
- reviewer 常把详细 verdict 写进普通消息（无 target）→ 无 wake。

operator 2026-12-29 口径：**检视结果回到检视发起方（requester，通常就是 coder），
无论通过（approved）还是不通过（changes_requested / blocked），再由 coder 发起
merge / 修复。**

## Design

- `record_sop_gate` 记录 `gateId === "review_gate"`（decision = approved /
  changes_requested / blocked）时：
  1. 解析 **检视发起方**：最近一条 `reviewVerdict.requesterAgentId` → 最近一条
     `reviewRequest.requesterAgentId` → fallback `thread.sopBinding.roleAssignments.coder`；
     校验 agent 存在、启用、且 ≠ caller（reviewer）。
  2. 该 tool-call claim 挂 `pendingSuccessor`（targets=[requester]，from=reviewer，
     owner=system/review_gate，execution={a2aParentTurnExecutionId: reviewer turn,
     a2aTriggerMessageId: gate message, a2aDepth}）。
- T2（`RouteResponseCommitter.settlingTail` → `flushPendingSuccessors`）在 reviewer
  response 提交后入队 `message_wake` 给 requester——保证 requester 被唤醒时 review
  verdict 正文已在 thread 中；T4 recovery 走同一 flush（幂等）。
- **去重**：reviewer 本轮已用带 target 的消息路由给同一 agent（同 turn 其它 message 的
  `extra.targetAgentIds` 命中）→ 跳过 gate successor 并标记 flushed，不重复 wake。
- 边界：不改 gate 权限 / decision 语义 / `checks.reviewApproved`；不自动执行 merge
  （由 coder 走 merge_gate）；不新增 migration / tool / API；`design_gate` 等其它 gate
  不自动路由。

## AC

- [x] AC-1：`review_gate approved` → requester 在 reviewer T2 后被 wake（queue entry
      target=requester，source=gate message）；drain 后 requester 运行。
- [x] AC-2：`review_gate changes_requested`（及 blocked）→ 同样回到 requester。
- [x] AC-3：requester 解析顺序 reviewVerdict → reviewRequest → roleAssignments.coder；
      缺失/无效/等于 caller → 不自动路由（不报错，gate 仍正常记录）。
- [x] AC-4：同 turn 已显式路由同一 target → 不重复 wake。
- [x] AC-5：targeted + daemon full + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review 通过。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f130-review-return-routing.test.ts`
- U: n/a — 本 feature 无 Hub web 源码变化（仅 runtime daemon）
- P: n/a — 本 feature 无浏览器页面行为变化（daemon 层测试覆盖全部修复）

## Risk

- `pendingSuccessor` 是既有 F046b 机制；若 reviewer turn 中断/T2 失败，T4 recovery 会
  重放 flush（幂等 enqueue，`source=gate message`）。
- 去重只覆盖「reviewer 同 turn 已显式 target」场景；跨 turn 的重复路由仍由 queue 单槽
  顺序消化（requester 忙时 defer），不会并行失控。
- requester 解析用 thread 最近 200 条消息；找不到走 roleAssignments.coder 兜底。

## Evidence

- 发现：`/home/ming/agent/sft-sop-test/findings.md` F-09 / F-11；
  SuperFinaceTeam thread seq 108（F004 复审 approved 无 target → 无 wake）。
- 实现与本地验证（2026-12-29）：
  - 新增 `packages/superagentteam-daemon/test/f130-review-return-routing.test.ts`
    5 tests（approved → coder wake + coder 运行；changes_requested/blocked → coder wake；
    requester 优先 architect 且无 request 时 fallback coder；同 turn 显式 post_message
    去重；无有效 requester 不路由）。RED 3/5 fail（去重/无 requester 为守卫测试）→ GREEN 5/5。
  - targeted 回归：`f092-design-discussion-gate` / `f108` / `f089-sop-runtime` /
    `f018-r2c-settlement` 4 files / 26 tests 绿。
  - daemon full：188 files passed / 4 skipped，1233 tests passed / 5 skipped。
  - `npm run check`、`build:offline`、`test:scripts` 143/143 绿。
  - W4 收口（2026-12-29）：PR #649 opened → 砚砚 exact-HEAD `4a56179cc` approve（无
    P1/P2，3 条 P3 放行；本地 /tmp 复跑 f130 5/5 + f092/f108/f104.2 20 tests 绿）→ PR CI
    run `52518123960` 7/7 绿 → merged `444714936` → post-merge CI `52519250296` 7/7 绿
    → runtime 部署 `444714936`（boot 347，health ready、check-write ok、`/api/mission-hub`
    200；部署前 DB 备份 `f018.db.bak-f130-runtime-20261229T122458Z` integrity ok）。
