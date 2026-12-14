---
feature_ids: [superagentteam/F092]
related_features: [superagentteam/F018, superagentteam/F089, superagentteam/F091]
topics: [sop, multi-agent, dispatch, gate-ownership, capability-tier]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-14
updated: 2026-12-14
source_decision: "operator 2026-12-14：F092 可以立项；范围扩大为开发 SOP 四角色均可绑定多个 agent：多个架构师讨论设计、按代码任务难度分派不同 coder、reviewer 按 coder 安排。"
---

# F092: Multi-agent SOP roles — 角色槽、能力路由与单点 gate 责任

> Status: spec | Owner: 宪宪
>
> 先读：`docs/architecture/0022-sop-platform.md` §2.6（v1 一 role 一 agent，
> 同 role 多 agent 明确留作 v2）、`docs/architecture/0007-a2a-runtime-chain.md`。
> 本 feature 就是 0022 §2.6 预留的 v2 扩展，不改变 A2A 按 agent id 路由的语义。

## Why

F089.3 的 v1 绑定是「一个 SOP role 对一个 agent」：

- `AgentConfig.sopDefinitionId + roleId`：一个 agent 只声明一个 SOP role；
- `ThreadSopBinding.roleAssignments: Record<roleId, agentId>`：一个 thread 每个 role 只能绑一个 agent；
- `validateRoleAssignments` 拒绝第二个同 role agent；
- SOP 定义里的 `constraints: [not_same_as_coder]` / `[independent_from_coder]` 只在 YAML 里，没有运行时强制；
- 多架构师讨论、按任务难度选 coder、按 coder 配 reviewer 都无法表达。

operator 2026-12-14 明确扩大范围：

1. 开发 SOP 四个角色（architect / coder / reviewer / acceptor）都可以有多个对应 agent；
2. 多个架构师可以讨论设计方案；
3. 按代码任务难度让不同 coder 实现（强模型强 coder、弱模型弱 coder，考虑经济性）；
4. reviewer 根据 coder 不同再安排。

同时保留已对齐的原则：**讨论可以共同，gate 责任必须单点**。

## Goals

- SOP role 变成可容纳多个 agent 的 **role slot**，并保持 role → agent 的显式绑定。
- 每个 role 声明选择策略：architect 讨论、coder 按能力、reviewer 非作者配对、acceptor 独立。
- gate 责任仍由唯一 signer 承担；多 agent 只增加讨论/候选，不产生「共同 gate 责任」。
- 独立性约束在运行时强制，fail closed，不靠 prompt 自觉。
- 向后兼容：旧单 agent 绑定照常工作。

## Non-goals

- 不自动推进 stage（下一棒仍是显式 A2A；0022 的 v2 自动 handoff 不在本 feature）。
- 不做 agent 竞价 / marketplace / 动态模型下载。
- 不改变 `AgentConfig.roleId` 的 workflow 分组语义。
- 不把 gate 变成自动评分器；gate 仍是证据 + 人工/命令检查 + 单点签署。
- 不做跨 thread 的共享 agent 池。
- 不支持一个 agent 同时绑定多个 SOP role（保留结构性独立性；后续如需兼岗，
  必须先定义 gate-bearing 角色之间的排除规则）。

## 模型

四层继续分开，不混用：

| 层 | 载体 | 回答什么 |
|---|---|---|
| Role slot | `ThreadSopBinding.roleSlots[roleId]` | 这个 thread 的该 role 有哪些候选 agent、谁签 gate |
| Agent identity | `AgentConfig` | 这个 agent 是谁、绑定哪个 SOP role、能力档位 |
| Turn actor | `TurnExecution` / `SopTurnTrace` | 这一轮谁实际执行、由哪条策略选中 |
| Gate signer | gate decision record | 这个 gate 谁唯一负责签署 |

不变量：

1. **一个 agent 只绑定一个 SOP role**（`AgentConfig.sopDefinitionId + roleId`）。独立性靠身份结构性保证。
2. **每个被绑定的 agent 必须匹配该 role**；不匹配在绑定/派发时拒绝。
3. **gate-bearing role 多 agent 时必须显式 signer**；单 agent 时自动为该 agent。
4. **选择策略只产生建议/执行者，不产生 gate 权限**；gate 权限只看 signer + assurance。

## 数据模型

### thread binding（向后兼容）

```ts
/** 规范形态：每个合法 slot 都有 signer（单 agent 自动填）。 */
export interface SopRoleSlot {
  /** 有序候选；第一个是默认执行者。 */
  agents: string[];
  /** 单一 gate signer；多 agent 时必须在绑定里显式给出。 */
  signer: string;
}

/** 人类专属权威保持字面量（例如 "human:operator"）。 */
export type HumanSopAuthority = `human:${string}`;
export type SopRoleAssignment = SopRoleSlot | HumanSopAuthority;
export type SopRoleAssignments = Record<string, SopRoleAssignment>;
```

输入兼容：`roleAssignments[roleId]` 仍接受旧 shape `"agentId"`，解析时归一化为
`{ agents: ["agentId"], signer: "agentId" }`；单 agent 的 `{ agents: [...] }` 自动
补 `signer`。运行时内部与 API 响应统一为规范 `SopRoleSlot`；旧持久化 JSON 在
store 读取时归一化，不需要强制 DB migration。

校验：

- `agents` 非空、去重、每个 agent 存在于 registry 且 `sopDefinitionId + roleId` 匹配；
- `signer` 必须在 `agents` 内；
- gate-bearing role 且 `agents.length > 1` 时 `signer` 必填；
- slot 大小上限待 F092.2/4 按真实使用再定，不在 F092.1 硬编码任意常数。

### AgentConfig 扩展

```ts
export interface AgentConfig {
  // ... existing ...
  sopDefinitionId?: string;
  roleId?: string;
  /** F092: 执行能力档位；默认 standard。operator 设置，不从模型名推断。 */
  capabilityTier?: "light" | "standard" | "strong";
  /** F092: 可签署的最高 gate assurance；默认等于 capabilityTier。 */
  gateAssurance?: "light" | "standard" | "strong";
}
```

模型、账号、context window、成本是 tier 的运行时属性，不是身份。

### SOP definition 扩展

```yaml
roles:
  - id: architect
    selection: discussion          # design gate 可 fan-out；signer 收敛
  - id: coder
    selection: capability          # 按 requiredCapability 选最低够用
  - id: reviewer
    selection: paired_non_author   # 排除本次 author
  - id: acceptor
    selection: independent         # 独立于实现 coder

gates:
  - id: design_gate
    minimum_assurance: strong
  - id: review_gate
    minimum_assurance: strong
```

`check:sop-definitions` 校验 selection 枚举与 `minimum_assurance` 枚举。

## Role 选择策略

| role | 策略 | 规则 | 无候选时 |
|---|---|---|---|
| architect | `discussion` | design gate 可经 `multi_mention` 并行收集方案；signer（默认 `agents[0]`，或显式）收敛并签 design gate；其他 architect 记为 consulted | design gate blocked |
| coder | `capability` | architect 在 A2A handoff / stage bulletin 声明 `requiredCapability`（默认 standard）；选 tier ≥ required 的最低档；同级按 slot 顺序 | `sop_capability_unfilled`，不降级硬塞 |
| reviewer | `paired_non_author` | 排除本次 author agent；再按 risk 要求的 `minimumAssurance` 过滤；按 slot 顺序 | review gate blocked |
| acceptor | `independent` | 排除本 feature/change 的实现 coder（至少排除 acceptance 单元 author）；按 slot 顺序 | acceptance gate blocked |

显式指派（architect / operator 在 A2A 消息里点名）优先于策略，但必须满足硬约束；
选择记录写明 `policy / reason / requiredCapability / selectedBy`。

### coder 升级预算

- 弱 coder 记录失败（test/CI/review 明确失败）后，允许自动升一级 tier，最多一次；
- 再失败回到 architect/operator 重派，不无限重试；
- 升级与重派都要在消息/轨迹里留证据。

## Gate 单点责任

每个 gate 实例解析唯一 signer：

1. 单 agent slot：该 agent 即 signer；
2. 多 agent slot：使用绑定里的显式 `signer`；缺失则绑定失败或 gate blocked；
3. signer 必须满足该 gate 的 `minimum_assurance`（`gateAssurance` ≥ 要求）；
4. 记录格式：`gateId + signerAgentId + signerRole + decision + evidenceRefs + exactRevision + consulted[]`；
5. 其他参与讨论的 agent 只能进 `consulted`，不能写成共同责任人；
6. signer 不可用 / assurance 不足 → gate blocked，不静默回退到团队共识或弱 agent。

## 可观测

- `SopTurnTrace` 增加选择信息：`selectedAgentId`、`selectionPolicy`、`selectionReason`、`requiredCapability`；
- gate 决策记录包含 signer + consulted + exact revision；
- A2A handoff 消息可携带 `sopSelection` 元数据，便于 thread 内追溯；
- 不在日志/trace 写 prompt 正文（沿用 F091 边界）。

## 兼容与迁移

- 旧 `roleAssignments`（string）按单元素 slot 读取；写入新 shape；
- 旧 thread 重新绑定后升级为新 shape；
- SOP revision 漂移检测保持不变；
- rebind seal 行为保持不变（换绑定先封存活跃 SOP session）；
- 补齐 parser / API / dispatch 的旧 shape 回归测试。

## 分阶段建议

| 阶段 | 范围 | 出口 |
|---|---|---|
| F092.1 | 数据模型 + 绑定校验 + 旧 shape 兼容 | 多 agent slot 可绑定；非法 agent/缺 signer 被拒 |
| F092.2 | coder capability dispatch + reviewer 非作者配对 + acceptor 独立 | 选择策略与 fail-closed 有测试；trace 可见 |
| F092.3 | 多架构师 discussion fan-out + design gate signer | design gate 可收集多方案；单点签署 |
| F092.4 | Hub/API 绑定面（按需要）+ 文档/0022 更新 | 用户可配置多 agent slot；文档同步 |

## Acceptance Criteria

- [ ] AC-1: thread binding 接受 ≥2 个同 role agent；每个 agent 的 `sopDefinitionId + roleId` 必须匹配。
- [ ] AC-2: 旧单 agent binding 解析为单元素 slot，既有 thread 行为不回归。
- [ ] AC-3: 多 agent gate role 缺 `signer`，或 signer 的 `gateAssurance` 低于 gate
  `minimum_assurance` 时，绑定拒绝或 gate blocked。
- [ ] AC-4: coder dispatch 选最低够用 capability tier；无满足者返回 typed block。
- [ ] AC-5: reviewer 选择排除本次 author；无候选时 review gate blocked。
- [ ] AC-6: acceptor 排除实现 coder；违反独立性被拒。
- [ ] AC-7: 多架构师 design fan-out + 单 signer 收敛；consulted 被记录。
- [ ] AC-8: 选择与 gate 签署在 trace / gate record 中可追溯。
- [ ] AC-9: `check:sop-definitions` 校验 selection / minimum_assurance 枚举。
- [ ] AC-10: 0022 §2.6 的 v2 预留说明更新为 F092 指向。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: planned — daemon tests：legacy/multi slot parser、绑定校验、coder dispatch、
  reviewer/acceptor 独立性、fail-closed、real-worker turn trace 记录选择结果
  （实现阶段落到 `packages/superagentteam-daemon/test/f092-*.test.ts`）。
- U: planned — 若 F092.4 提供 Hub 多 agent 绑定面，则真实浏览器操作绑定/展示；
  若 v1 只走 API，则 n/a — 本 feature 不新增用户可见页面，绑定通过 API 验证。
- P: planned — 隔离环境 real pi worker + real provider：两个 coder agent 按
  `requiredCapability` 选择、reviewer 与 author 不同体；不涉及 release / 3005/3014。

## Dependencies

- F089.3 的 binding / turn plan / trace 基线；
- F091 的 system prompt / stage signboard（角色身份展示）；
- 现有 `superagentteam_multi_mention`（多架构师 fan-out）；
- 0022 §2.6 / §2.7 的角色与绑定契约。

## Risk

- **R1 路由/提示爆炸**：slot 无上限会让候选与 prompt 失控。缓解：slot 上限、gate signer 显式。
- **R2 静默选错 agent**：策略自动选择可能绕过责任。缓解：每次选择记录 policy/reason；显式指派优先；无候选 fail closed。
- **R3 旧绑定回归**：双 shape 解析遗漏。缓解：旧 shape 回归测试 + API 响应归一化契约。
- **R4 独立性被同模型/同账号绕过**：agent id 不同但底层相同。缓解：先按 agent id 强制；账号级独立性作为后续可选项，文档写明当前边界。
- **R5 弱 coder 无限重试**：缓解：一次升级预算 + 回 architect/operator。
- **R6 多架构师讨论成本**：缓解：只在 design gate 显式 fan-out，不自动每轮广播。

## Open Questions

1. **任务难度谁标注？** 建议 architect 在 handoff 中声明 `requiredCapability`；coder 不自评，operator 可覆盖。待 operator 确认。
2. **reviewer 强度要求？** 建议 reviewer assurance ≥ 任务风险要求，不要求 ≥ coder tier（更强 coder 不自动需要更强 reviewer，风险才是依据）。待确认。
3. **升级预算？** 建议失败一次自动升一级，再失败回 architect；不无限重试。待确认。
4. **多架构师收敛方式？** 建议单一 design owner（signer）签字 + 其他 consulted；投票只用于 operator 明确要求的场景。待确认。
