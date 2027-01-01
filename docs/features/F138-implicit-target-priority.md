---
feature_ids: [superagentteam/F138]
related_features: [superagentteam/F073, superagentteam/F092, superagentteam/F018]
topics: [routing, sop, implicit-target, preferred-agents]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：F-19 对齐 Clowder thread preferred target 语义；设计隐式 target 优先级与不同 SOP 的兜底（考虑不同 SOP）；「可以，开工」。"
---

# F138: 隐式 target 优先级对齐 Clowder + SOP lead 兜底（F-19）

> **Status: implemented — PR #665 merged `b30765b35`（reviewed exact HEAD `eac14d99d`，砚砚
> approve，P1/P2 零）；PR CI run `53082531684` 全绿、post-merge CI run `53083748305` success；
> runtime 部署 `b30765b35`（boot 364，health ready / check-write ok）。** F-19 闭环。
>
> **运行态先读**：`docs/architecture/0007-a2a-runtime-chain.md`（§3.0 ingress）、
> `docs/architecture/0009-thread-model.md`（§2.2 Access / 隐式路由）、
> `docs/architecture/0022-sop-platform.md`（§2.2 SOP definition schema）。

## Why

- R4 dogfood（`sft-sop-test/findings.md` F-19）：新 SOP thread（已绑 `development`
  SOP，`roleAssignments.architect=architect-agent`）首次 operator kickoff 未带
  `targets` → 隐式路由落到 registry `defaultAgentId`（`agentA`，无 SOP 绑定），
  lead architect 收不到 kickoff。
- 根因：SAT 隐式链把 `preferredAgents` 放 step 0（高于上一句 @ 与 recent
  replier），且没有 SOP 结构兜底；新 thread 的 `preferredAgents` 为空时直接落到
  全局默认 agent。
- operator 2027-01-01 决定：**对齐 Clowder** 的 thread preferred target 语义
  （连续性优先于 thread 默认），并设计跨 SOP 通用的 lead 兜底。

## What

### 隐式 target 链（无显式 `@` / `targetAgentIds` 时，按序取第一个可路由候选）

| 优先级 | 层 | 规则 | reason |
|---|---|---|---|
| P1 | 最近一条带显式 mention 的 user 消息 | 向前扫最近 user 消息，取最近一条有**显式** targets 的（`extra.explicitTargetAgentIds`；跳过中间无显式 target 的 operator 消息） | `previous_user_mentions` |
| P2 | recent replier | 最近成功完成 ordinary turn 的可路由 agent（最新优先） | `recent_replier` |
| P3 | thread `preferredAgents` | thread 设置里的「默认 Agent」，首个可路由 | `thread_preferred` |
| P4 | SOP lead | active `sopBinding` → SOP definition 的 `lead_role` → `roleAssignments[leadRole]`，可路由才用 | `sop_lead`（新增） |
| P5 | thread participants | 按加入顺序第一个可路由 | `thread_participant` |
| P6 | registry `defaultAgentId` | 全局默认 | `default_agent` |
| — | 无 | `no_target` | — |

显式 target（当前消息 `@mention` / `targetAgentIds`）仍为 P0：显式但不可路由
→ typed reject，不降级。

### 显式 target 来源区分

- ingress 在 `extra.explicitTargetAgentIds` 持久化**显式** targets（当前消息
  mention 或调用方 `targetAgentIds`）；隐式解析结果只写 `extra.targetAgentIds`，
  不写 `explicitTargetAgentIds`（写空数组）。
- `previous_user_mentions` 只认 `explicitTargetAgentIds`；旧消息没有该字段时
  兼容回退 `targetAgentIds`。

### SOP `lead_role`（不同 SOP 通用）

- `sop-definition@v1` 新增可选字段 `lead_role: <role-id>`（必须在 `roles[]` 中声明）；
  `sop-definitions/develop-sop.yaml` 声明 `lead_role: architect`。
- compile 后的 SOP definition 暴露 `leadRole`；共享 helper `resolveSopLeadRole`
  返回 `leadRole`，缺失时兼容回退：definition 含 `architect` role → `architect`，
  否则 `null`（该 SOP 无 lead 兜底层，直接跳过）。
- `resolveLeadArchitect` / `resolveRoleCandidates` 使用同一 lead role 解析，不再
  硬编码 `architect`（`development` 行为不变）。

## Acceptance Criteria

- [x] AC-1：隐式链按 P1→P6 顺序解析；任一层不可路由（disabled / 无 account /
      不存在）自动落下一层；全部落空 → `no_target`。
- [x] AC-2：`previous_user_mentions` 只取显式 target（不被上一次隐式解析结果
      污染）；会跳过没有显式 target 的 operator 消息，向前找到最近一条显式 target。
- [x] AC-3：SOP thread 无历史 / 无 preferredAgents 时 kickoff 落 `sop_lead`
      （development → `roleAssignments.architect`），不再落到 registry 默认 agent。
- [x] AC-4：`lead_role` 按 SOP definition 解析（非 architect 的自定义 SOP 可用）；
      缺 `lead_role` 的旧定义回退 `architect`（若声明）；未 assignment / 不可路由
      → 落下一层，不报错。
- [x] AC-5：显式 `@` / `targetAgentIds` 行为不变（不可路由仍 typed reject）；
      `preferredAgents` 在无连续性信号的新 thread 仍生效（`thread_preferred`）。
- [x] AC-6：targeted + daemon 全量 + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review 通过；runtime 部署后实测。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f138-implicit-target-priority.test.ts`
  （链顺序 / 显式来源 / SOP lead / 不同 SOP / 穿透）
- U: n/a — 无 UI/Web 变更；`preferredAgents` 设置在 F073 已存在。
- P: n/a — 仅路由候选顺序与 ingress `extra` 记录，无队列/写路径结构变更。

## Dependencies

- F018（`OperatorMessageIngress`/`resolveImplicitTargets`）
- F073（thread `preferredAgents`）
- F092（SOP lead architect / role assignments）

## Risk

- 行为面：隐式路由候选顺序变化（preferredAgents 从 step 0 下移；新增 sop_lead）。
  可观察 RED 覆盖每一层；既有 f018/f073/f112 测试回归。
- 契约面：`RoutingReason` 增 `sop_lead`（daemon 内部类型）；`StoredMessage.extra`
  增 `explicitTargetAgentIds`（optional，向后兼容）；`sop-definition@v1` 增可选
  `lead_role`。
- 数据面：无 migration（`extra` 为 JSON 列；SOP definition 是编译期生成）。

## Open Questions

- 无（operator 2027-01-01 已确认按此优先级开工）。

## 实现与验证（本地）

- 代码：`domains/a2a/ingress/router.ts`（隐式链重排 + `sop_lead` +
  `extra.explicitTargetAgentIds`）、`domains/messages/store.ts`
  （`listRecentUserMessages`）、`domains/sop-platform/sop-role-selection.ts`
  （lead role 来自 SOP definition）、`api/routes/threads.ts`（绑定要求 lead role）、
  `superagentteam-shared`（`resolveSopLeadRole` / `Messages.extra` /
  `SopDefinition.leadRole`）、`scripts/superagentteam/sop-definitions-lib.mjs` + `develop-sop.yaml`
  （`lead_role: architect`，version 0.15.0）+ 重生成 `sop-definition.generated.ts`。
- TDD：`f138-implicit-target-priority.test.ts` RED（10 failed / 2 passed）→ GREEN
  （12/12）。
- targeted 13 files：f138 / f018-r2a-dispatch / f073 / f089-sop-turn-plan /
  f092-*（4）/ f121 / f128 / f136 / f107 → 107 passed。
- daemon 全量：196 passed | 4 skipped（200 files），1285 passed | 5 skipped（1290 tests）。
- `scripts` tests：144 passed；`check:sop-definitions` / `check:doc-index` /
  `check:sop-doc-sync` 绿；`npm run check` 绿；`build:offline` 绿。

## 合入与部署

- PR #665 merged `b30765b356d1a4c5c8bb2ad6e14e7e50f2ab91db`（reviewed exact HEAD
  `eac14d99d4e85638aa2e090493283c4eca3c17b0`，砚砚 approve，P1/P2 零，3 条 P3 放行）。
- PR CI run `53082531684` 7/7 全绿（`tests` full suite 10m33s、`e2e-browser` 2m41s、`verify`、
  `supply-chain`、`mcp-conformance`、`build-check-test`、`changes`）；post-merge CI run
  `53083748305` success。
- runtime 部署 `b30765b35`（boot 364，health ready，check-write ok）；F-19 live 回归见 R5。
