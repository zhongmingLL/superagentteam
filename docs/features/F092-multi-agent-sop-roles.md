---
feature_ids: [superagentteam/F092]
related_features: [superagentteam/F018, superagentteam/F089, superagentteam/F091]
topics: [sop, multi-agent, dispatch, model-diversity, capability-tier]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-14
updated: 2026-12-14
source_decision: "operator 2026-12-14：F092 立项；只在创建 thread 设置主架构师，设计可由一个或多个架构师完成（关键设计/大设计/主架构师或 operator 要求）；架构师按任务难度选强弱 coder；coder 按模型多样性选 reviewer（不同 provider+不同模型 > 同 provider+不同模型 > 同 provider+同模型）；acceptor 同样按模型多样性选。静态 per-role signer 过于死板，不采用。"
---

# F092: Multi-agent SOP roles — 主架构师、按难度选 coder、按模型多样性选 reviewer/acceptor

> Status: spec | Owner: 宪宪
>
> 先读：`docs/architecture/0022-sop-platform.md` §2.6（v1 一 role 一 agent，
> 同 role 多 agent 明确留作 v2）、`docs/architecture/0007-a2a-runtime-chain.md`。
> 本 feature 就是 0022 §2.6 预留的 v2 扩展，不改变 A2A 按 agent id 路由的语义。
>
> **2026-12-14 修订**：初版用 per-role `signer` 静态绑定 gate 责任人；operator
> 明确认为过于死板。现模型改为：**thread 创建/绑定时只钉主架构师；其余角色按
> 规则动态选人；gate 责任由当次实际执行的 agent 单点签署并记录**（不再有静态
> signer 字段）。

## Why

F089.3 的 v1 绑定是「一个 SOP role 对一个 agent」：

- `AgentConfig.sopDefinitionId + roleId`：一个 agent 只声明一个 SOP role；
- `ThreadSopBinding.roleAssignments: Record<roleId, agentId>`：一个 thread 每个 role 只能绑一个 agent；
- `validateRoleAssignments` 拒绝第二个同 role agent；
- SOP 定义里的 `constraints: [not_same_as_coder]` / `[independent_from_coder]` 只在 YAML 里，没有运行时强制；
- 多架构师讨论、按任务难度选 coder、按 coder 模型差异配 reviewer/acceptor 都无法表达。

operator 2026-12-14 明确方向：

1. 只在创建 thread 时设置**主架构师**；
2. 设计可由主架构师独立完成，也可由多个架构师一起讨论（关键设计、大设计、
   主架构师认为需要，或 operator 要求）；
3. 主架构师 → coder 交接时，按当前任务难度选择强/弱 coder（考虑经济性）；
4. coder → reviewer 按**模型多样性**选择 reviewer：
   不同 provider + 不同模型 > 同 provider + 不同模型 > 同 provider + 同模型；
5. acceptor 同样按模型多样性选择。

同时保留已对齐的原则：**讨论可以共同，每个 gate 的责任仍必须单点**——只是
单点责任由当次实际选中的 agent 承担并写进 gate 记录，而不是预先写死在配置里。

## Goals

- Thread 创建/绑定只固定**主架构师**（design owner）；其他角色不再静态绑死。
- 候选池来自 agent catalog 中绑定同一 SOP role 的 agent；按角色规则动态选人。
- 候选池范围（DP-F092-1=A）：catalog 中绑定同一 SOP role 的 agent 都是候选；
  thread 可用显式 pin 锁人，或禁用个别 agent。
- 设计：主架构师默认独立完成；按条件触发多架构师讨论。
- Coder：按任务难度 `requiredCapability` 选能力档位够用的 coder。
- Reviewer / acceptor：按与 coder 的 provider/model 多样性排序，且满足非作者/独立性硬约束。
- Gate 责任单点：每个 gate 记录实际 signer（agent + provider/model）+ consulted + evidence + exactRevision。
- 向后兼容：v1 `roleAssignments` 继续可读，architect 即主架构师，其余可作可选 pin。

## Non-goals

- 不自动推进 stage（下一棒仍是显式 A2A；0022 的 v2 自动 handoff 不在本 feature）。
- 不做 agent 竞价 / marketplace / 动态模型下载。
- 不改变 `AgentConfig.roleId` 的 workflow 分组语义。
- 不把 gate 变成自动评分器；gate 仍是证据 + 人工/命令检查 + 单点签署。
- 不设 per-role 静态 `signer` 字段。
- 不做跨 thread 的共享 agent 池。
- 不支持一个 agent 同时绑定多个 SOP role（保留结构性独立性）。

## 模型

四层继续分开，不混用：

| 层 | 载体 | 回答什么 |
|---|---|---|
| Lead architect | `ThreadSopBinding`（主架构师） | 这个 thread 的设计负责人 |
| Agent identity | `AgentConfig` | 这个 agent 是谁、绑定哪个 SOP role、能力档位、provider/model |
| Selection | selection record / `SopTurnTrace` | 本次任务选了谁、按什么规则、多样性档位 |
| Gate record | gate decision | 这个 gate 谁唯一签署、证据是什么、谁 consulted |

不变量：

1. **一个 agent 只绑定一个 SOP role**（`AgentConfig.sopDefinitionId + roleId`）。
2. **主架构师在 thread 创建/绑定时设置**，且必须是该 SOP 的 architect agent。
3. **设计 owner 是主架构师**；多架构师参与只增加 `consulted`，不改变单点责任。
4. **reviewer ≠ 本次 author coder；acceptor ≠ 实现 coder**；独立性运行时强制，fail closed。
5. **每个 gate 实例只有一个实际签署人**（当次选中的 agent），记录在 gate record 中。
6. 选择只产生执行者/候选，不自动赋予 gate 权限；没有 eligible agent → gate blocked。

## 数据模型

### Thread binding（最小改动、向后兼容）

沿用 `ThreadSopBinding.roleAssignments: Record<string, string>`，语义更新为：

- `architect`：**主架构师（必填于新绑定）**，design owner；
- `coder` / `reviewer` / `acceptor`：**可选显式 pin**。存在时锁定该角色为此 agent；
  缺省时从 catalog 中绑定同一 SOP role 的 agent 里按规则动态选。

```ts
export interface ThreadSopBinding {
  sopDefinitionId: string;
  sopVersion: string;
  sopRevision: string;
  /** v1 兼容：architect = 主架构师；其余角色为可选 pin。 */
  roleAssignments: Record<string, string>;
  boundAt: number;
  boundBy: string;
  status: "active" | "detached";
  rebindReason?: string;
  bulletin?: ThreadSopStageBulletin;
}
```

校验：

- `architect`（新绑定）必须存在、是 registry 中 `sopDefinitionId === SOP && roleId === architect`
  的 agent；不匹配拒绝；
- 其他显式 pin 同样必须匹配 `sopDefinitionId + roleId`；
- 未提供 pin 的角色不要求在 thread 创建时绑定——运行时从候选池动态选；
- 旧持久化绑定（可能缺 architect）照常可读；进入 design gate 时缺主架构师 → blocked。

### AgentConfig 扩展

```ts
export interface AgentConfig {
  // ... existing ...
  sopDefinitionId?: string;
  roleId?: string;
  /** F092: 执行能力档位；默认 standard。operator 设置，不从模型名推断。 */
  capabilityTier?: "light" | "standard" | "strong";
}
```

Provider / model 解析：`accountRef` → account 的 `provider`；`defaultModel` → 模型 id。
选择记录与 gate record 存快照，后续改账号配置不改写历史。

### SOP definition 扩展

```yaml
roles:
  - id: architect
    selection: lead_discussion   # 主架构师主导；按需多架构师讨论
  - id: coder
    selection: capability        # 按 requiredCapability 选最低够用
  - id: reviewer
    selection: model_diversity   # 排除 author；按 provider/model 差异排序
  - id: acceptor
    selection: model_diversity   # 排除实现 coder；同样排序
```

`check:sop-definitions` 校验 selection 枚举。

## 选择规则

### 1. 主架构师与设计讨论

- Thread 创建/绑定时设主架构师（`roleAssignments.architect`）。
- 默认：主架构师独立完成设计并签 design gate。
- 多架构师讨论触发条件（DP-F092-4=A）：主架构师或 operator 显式触发，并记录
  原因（`key_design` / `large_design` / `lead_request` / `operator_request`）；
  不自动猜「关键设计」。
- 方式：主架构师通过 `superagentteam_multi_mention` 邀请其他 architect 候选参与；
  收敛后由主架构师签 design gate，其他 architect 记为 `consulted`。
- 缺主架构师 → design gate blocked。

### 2. coder 选择（主架构师 → coder）

- 主架构师在 A2A handoff / stage bulletin 声明 `requiredCapability`
  （`light` / `standard` / `strong`，默认 `standard`）。
- 从 coder 候选池选：`capabilityTier >= requiredCapability` 的最低档；同档按可用性 /
  顺序 / 历史负载决定。
- `capabilityTier` 由 operator 在 `AgentConfig` 设置一次；模型/成本是运行时属性。
- 失败处理（DP-F092-5，2026-12-14 修订）：`capabilityTier` 是任务难度/成本档位，不是
  失败预测；任务/质量失败（review `changes_requested`、测试不过等）不自动升级，由
  主架构师显式重派。只有 coder turn 终止为 `failed`（provider/worker 硬失败）进入
  重试：现有自动重试 3 次（`MAX_PROVIDER_AUTO_RETRIES=3`，4 attempts）→ 耗尽后上报；
  不升级 capabilityTier。
- 无满足者 → typed block `sop_capability_unfilled`，不降级硬塞。

### 3. reviewer 选择（coder → reviewer，模型多样性）

- 硬约束：reviewer agent ≠ 本次 author coder。
- 模型多样性排序（DP-F092-2；相对 author coder 的 provider/model）：
  1. 不同 provider + 不同模型
  2. 同 provider + 不同模型
  3. 同 provider + 同模型（最后兜底，记录/UI 标 `diversity: low`）
- 「不同 provider + 同模型」按 operator 判断不存在（模型归属单一 provider）；
  若实现遇到同模型跨 provider，按同模型低多样性档处理并记录，不新增档位。
- 同档 tie-break：可用性 / 顺序。
- 选中者签该次 review gate；记录所选 agent + provider/model + diversity tier。
- 无候选 → review gate blocked。

### 4. acceptor 选择（模型多样性）

- 硬约束：acceptor agent ≠ 实现 coder（至少 ≠ 本次 author；feature close 时 ≠ 所有实现 coder）。
- 同样按与 coder 的 provider/model 多样性排序；与 reviewer 的差异做同档 tie-break
  （DP-F092-3=A）。
- 选中者签 acceptance / completion gate。

显式指派（主架构师 / operator 在 A2A 消息里点名）优先于动态策略，但必须满足硬约束；
选择记录写明 `policy / reason / requiredCapability / provider / model / diversityTier`。

### A2A 接线（F092.2 实现）

- `superagentteam_post_message` 的 `targets` 支持 role target：
  `{ kind: "role", id: "architect"|"coder"|"reviewer"|"acceptor", requiredCapability?: "light"|"standard"|"strong", excludeAgentIds?: string[] }`；
  仅限同 thread（`cross_post_message` 与 `multi_mention` 仍只接受 agent target）。
- daemon 在落消息前按角色策略把 role target 解析成具体 agent：
  - `architect` → 主架构师（`lead_architect`）；
  - `coder` → 按 `requiredCapability` 选最低够用 tier（`capability`）；
  - `reviewer` → 以 caller 为 author 的 `model_diversity`，排除 caller；
  - `acceptor` → 以 caller 为实现 coder 的 `model_diversity`，排除 caller；若本 thread
    已有 review selection，用与 reviewer 的差异做同档 tie-break。
- 解析结果：消息 `extra.sopSelection` + tool result `sopSelection` 记录完整选择
  依据；`targetAgentIds` 是解析后的真实 agent id；replay 用同一 `piExtToolCallId`
  与原始 role target 返回原消息与原 selection。
- 排序确定性：同档按候选池顺序（catalog 顺序 / 显式 pin 顺序），不依赖 Map 哈希或时间。
- fail-closed 错误码：`sop_binding_not_active`、`sop_role_unknown`、
  `sop_capability_unfilled`、`sop_reviewer_unavailable`、`sop_acceptor_unavailable`、
  `sop_model_identity_missing`、`sop_lead_architect_missing/invalid`、`sop_role_pin_invalid`。
- 硬失败重试（F092.5）：沿用 SAT 现有 provider 自动重试 3 次（共 4 attempts）；耗尽后
  `provider_retry_exhausted`，daemon 在 thread 追加系统通知 `extra.hardFailure`：
  - 有可用替代 agent 且上一棒是可唤醒的 agent → 发 message_wake 唤醒上一棒 agent，
    告知 failed agent、terminal reason 与可用 alternatives；上一棒重派时用
    `excludeAgentIds: [failedAgentId]`（或直接点名另一 agent）；
  - 无可用替代 agent、或上一棒不是 agent（user/system）→ 通知 operator：内容行首
    `@operator`、`mentionsUser: true`，不排队唤醒；
  - 不自动升级 `capabilityTier`；任务/质量失败由主架构师显式重派。

### 多架构师讨论与 gate 记录（F092.3 实现）

- **多架构师讨论**：主架构师调用 `superagentteam_multi_mention`，`targets` 传
  单个 `{ kind: "role", id: "architect" }`，并带
  `sopDiscussion: { trigger: "key_design"|"large_design"|"lead_request"|"operator_request" }`。
  daemon 将其展开为其他启用的 architect 候选（排除主架构师，最多 3 个），不要求
  调用方知道 agent id；非主架构师调用 → `sop_discussion_not_authorized`；无其他
  architect → `sop_discussion_unavailable`；缺 trigger → `invalid_input`。
- 讨论消息 `extra.sopDiscussion = { roleId, trigger, leadArchitectId, participants[] }`；
  显式 agent-target 的 multi_mention 保持原语义（2–3 个 target，不允许 sopDiscussion）。
- **gate 记录**：新工具 `superagentteam_record_sop_gate`
  `{ gateId, decision: approved|changes_requested|blocked, evidenceRefs[], exactRevision?, consulted?, bodyMd? }`。
  - 调用方即 signer；daemon 校验 thread SOP binding、gate 属于该 SOP、signer 授权：
    `design_gate` 只允许主架构师；其他 gate 按编译定义的 `gateAuthorities[gateId].roles`
    （来自 SOP YAML `gate.authority`）。
  - `consulted` 显式给出时校验为同 SOP agent 并排除 signer；`design_gate` 省略时
    自动取最近一次 `sopDiscussion.participants`（排除 signer）。
  - 记录写入线程消息 `extra.sopGate = { gateId, signerAgentId, signerRole, provider,
    model, decision, evidenceRefs, exactRevision, consulted, recordedAt }`；tool
    result 返回 `{ gate, message, replayed }`；同 `piExtToolCallId` 幂等重放。
  - 编译定义新增 `gateAuthorities`（gate → roles + platform authorities），由
    `scripts/superagentteam/generate-sop-definitions.mjs` 生成。

### Thread 创建时指定主架构师（F092.4 实现）

- `POST /api/threads` 支持可选
  `sopBinding: { sopDefinitionId, roleAssignments, expectedRevision? }`：
  daemon 在创建前按与 `PUT /api/threads/:id/sop-binding` 相同规则校验（主架构师必填、
  role/agent 匹配），创建线程后写入 binding；响应即带 `sopBinding`。
- 幂等：同 `idempotencyKey` 的 replay 同时比较 `projectPath`、`title`、`sopBinding`
  意图（`sopDefinitionId` + 排序后的 `roleAssignments`）；不一致 →
  409 `idempotency_conflict`。
- Hub `NewThreadDialog`：存在 `development/architect` agent 时显示
  「主架构师（可选 · 启用开发 SOP）」下拉；留空 = 不启用 SOP，选中则创建时带
  `roleAssignments.architect`。
- U 证据：`packages/superagentteam-web/test/new-thread-dialog.test.tsx`（组件行为）+
  `packages/superagentteam-web/e2e/tests/f092-thread-create-lead.spec.ts`（真实浏览器创建并核对
  `sopBinding`）。

## Gate 单点责任（动态、不静态绑定）

- 不再有 per-role `signer` 字段。
- 每个 gate 实例由当次实际负责的 agent 签署：
  - design_gate → 主架构师
  - quality_gate / merge_gate → 当次选中的 coder
  - review_gate → 当次选中的 reviewer
  - acceptance_gate / completion_gate → 当次选中的 acceptor
- Gate record 格式：
  `gateId + signerAgentId + role + provider + model + decision + evidenceRefs + exactRevision + consulted[]`
- 其他讨论/参与者只进 `consulted`，不能写成共同责任人。
- 缺主架构师 / 无 eligible reviewer/acceptor / 缺证据 → gate blocked，不静默回退。

## 可观测

- `SopTurnTrace` / selection record：`selectedAgentId`、`role`、`policy`、
  `selectionReason`、`requiredCapability`、`provider`、`model`、`diversityTier`；
- gate record：实际 signer（agent + provider/model）+ consulted + exact revision；
- A2A handoff 消息携带 `sopSelection` 元数据，便于 thread 内追溯；
- 不在日志/trace 写 prompt 正文（沿用 F091 边界）。

## 兼容与迁移

- 保持 `roleAssignments` string 形状；`architect` 语义升级为主架构师，其他角色为可选 pin；
- 旧 thread 无需迁移即可读；缺主架构师时 design gate fail closed，提示补设；
- `coder/reviewer/acceptor` 的显式 pin 保留，未 pin 时走动态选择；
- SOP revision 漂移检测、rebind seal 行为保持不变；
- 不需要 DB migration。

## 分阶段建议

| 阶段 | 范围 | 出口 |
|---|---|---|
| F092.1 | **已实现**：主架构师绑定 + 角色候选池解析 + provider/model 元数据 + `AgentConfig.capabilityTier` | thread 可只设主架构师；候选池按 SOP role 过滤；旧绑定兼容 |
| F092.2 | **已实现**：`post_message` role target + coder capability dispatch + reviewer/acceptor 模型多样性选择 + `extra.sopSelection` | 选人规则与 fail-closed 有测试；handoff metadata 可追溯 |
| F092.3 | **已实现**：`multi_mention` architect role target（主架构师 + `sopDiscussion.trigger` 展开其他 architect）+ `superagentteam_record_sop_gate`（单点 signer + consulted + evidence + exactRevision）+ `extra.sopGate`/`extra.sopDiscussion` + 编译 `gateAuthorities` | 讨论 fan-out + 主架构师收敛 + consulted 记录 + gate 记录可审计 |
| F092.4 | **已实现**：`POST /api/threads` 可选 `sopBinding`（原子写入 + 幂等比较）；Hub `NewThreadDialog` 主架构师下拉；Playwright + web 单测 | 用户可在创建 thread 时指定主架构师 |
| F092.5 | **已实现**：硬失败重试耗尽后唤醒上一棒 agent（`extra.hardFailure` + alternatives）或 `@operator`；role target `excludeAgentIds` | 重试 3 次耗尽不再静默；上一棒可换人重派；无替代则 operator 可见 |

## Acceptance Criteria

- [ ] AC-1: thread 创建/绑定时可只设置主架构师；主架构师必须是该 SOP 的 architect agent。
- [ ] AC-2: 缺主架构师时 design gate fail closed；不静默挑一个 architect。
- [ ] AC-3: 设计默认由主架构师完成；多架构师讨论可 fan-out，主架构师签 design gate，其他记 consulted。
- [ ] AC-4: coder 选择按 `requiredCapability` 选最低够用 capability tier；无满足者 typed block；失败升级最多一次。
- [ ] AC-5: reviewer 选择排除本次 author，并按 provider/model 多样性排序；记录 diversity tier。
- [ ] AC-6: acceptor 排除实现 coder，并按同样多样性规则选择。
- [ ] AC-7: gate record 记录实际 signer（agent + provider/model）+ consulted + exactRevision；无静态 signer 字段。
- [ ] AC-8: v1 `roleAssignments` 继续可读；`architect` → 主架构师，其余为可选 pin。
- [ ] AC-9: 选择结果在 turn trace / handoff metadata 可追溯。
- [ ] AC-10: `check:sop-definitions` 校验 role selection 枚举；0022 §2.6 的 v2 说明指向 F092。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: planned — daemon tests：主架构师绑定与缺省 fail-closed、coder capability 选择、
  reviewer/acceptor 模型多样性排序与排 author、旧 v1 binding 兼容、trace 记录选择
  （实现阶段落到 `packages/superagentteam-daemon/test/f092-*.test.ts`）。
- U: `packages/superagentteam-web/e2e/tests/f092-thread-create-lead.spec.ts`（真实浏览器在
  新建对话选择主架构师并创建，核对 `/api/threads` 返回 `sopBinding`）+
  `packages/superagentteam-web/test/new-thread-dialog.test.tsx`（组件行为）。
- P: planned — 隔离环境 real pi worker + real provider：按难度选 coder、
  reviewer/acceptor 与 author 不同体；不涉及 release / 3005/3014。

## Dependencies

- F089.3 的 binding / turn plan / trace 基线；
- F091 的 system prompt / stage signboard；
- 现有 `superagentteam_multi_mention`（多架构师 fan-out）；
- Agent catalog + accounts（provider / defaultModel 元数据）；
- 0022 §2.6 / §2.7 的角色与绑定契约。

## Risk

- **R1 选人黑箱**：动态选择必须记录 policy/reason/provider/model/diversity tier；显式 pin / 点名优先；无候选 fail closed。
- **R2 模型元数据缺失**：agent 的 account/provider 或 defaultModel 无法解析时不能假装多样性；fail closed 或显式降级并告警。
- **R3 候选池过宽 / 成本失控**：候选池限定为绑定该 SOP role 的 catalog agent；可用显式 pin 或禁用 agent 收敛。
- **R4 硬失败无限重试**：沿用现有 3 次自动重试上限（4 attempts）；耗尽后上报，不无限重试。
- **R5 多架构师讨论烧 token**：只在显式触发条件（关键/大设计、主架构师或 operator 要求）下 fan-out。
- **R6 多样性档位歧义**：不同 provider + 同模型未在 operator 顺序中，需确认；先按建议档位实现并在记录中标注。

## 已拍板（DP-F092，2026-12-14）

- DP-F092-1 = A：catalog 中绑定同一 SOP role 的 agent 都是候选；thread 可 pin / 禁用。
- DP-F092-2 = 三档排序：不同 provider+不同模型 > 同 provider+不同模型 >
  同 provider+同模型（兜底，标 low diversity）；不同 provider+同模型不存在。
- DP-F092-3 = A：acceptor 排除实现 coder，与 coder 比多样性，与 reviewer 差异做 tie-break。
- DP-F092-4 = A：多架构师讨论由主架构师或 operator 显式触发并记录原因。
- DP-F092-5（2026-12-14 修订）：撤销自动升 tier；turn `failed`（provider/worker 硬失败）
  → 重试（现有 3 次）→ 上报；任务/质量失败由主架构师显式重派。

详见 `docs/architecture/decision-packets/2026-12-14-dp-f092-multi-agent-sop.md`。
