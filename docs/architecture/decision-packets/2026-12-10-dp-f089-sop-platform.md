---
title: "DP-F089: SOP platform / agent-first binding / development SOP 拍板包"
doc_kind: decision-packet
status: pending
created: 2026-12-10
updated: 2026-12-10
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0022-sop-platform.md
related_features: [F089]
---

# DP-F089: SOP platform / agent-first binding / development SOP 拍板包

> **Status: pending operator decision.** 本 packet 只给价值取舍、推荐、证据和
> “不拍的后果”；不要求 operator 选技术实现。
>
> 关联：设计 [`../0022-sop-platform.md`](../0022-sop-platform.md)、当前 SOP
> 逐节 review [`../../features/F089/current-sop-review.md`](../../features/F089/current-sop-review.md)、
> 开发 SOP 草案 [`../../features/F089/development.sop.draft.yaml`](../../features/F089/development.sop.draft.yaml)。

## 0. 一句话

SOP 平台采用 **agent-first**（agent 先绑 SOP role；generic agent 只用平台
能力）、开发 SOP **五角色**（架构师 / 编码 / 检视 / 测试 / 验收）、thread
SOP context **可选 / 派生**；其余 review / acceptance / merge / hotfix /
skill 命名等 11 项按本 packet 拍板后进入 F089.1。

## 1. 结论（推荐，待拍）

| 决策 | 推荐 | 一句话 |
|---|---|---|
| DP-SOP-1 产品快车道 vs AGENTS review | **A** | AGENTS 优先：代码改动保留风险匹配的非作者 review |
| DP-SOP-2 acceptance gate | **A** | acceptance 作为 completion 内的 gate，不单独成 stage |
| DP-SOP-3 context-blind review | **A** | 本地独立 reviewer / 外部扫描作为等效来源，cloud 自动化 deferred |
| DP-SOP-4 convention graph | **A** | 先用 `rg` / LSP / check scripts + 显式 references |
| DP-SOP-5 skill 命名 | **A** | SOP 叙事用逻辑名，catalog / runtime 用 `superagentteam-*` ID |
| DP-SOP-6 merge 执行者 | **A** | coder 合入 + operator 硬门；不新增第六个 role |
| DP-SOP-7 hotfix 两周升级 review | **A** | 沿用 proven 规则 |
| DP-SOP-8 结果定义 | **A** | “用户可见结果”放宽为“约定的可验证结果” |
| DP-SOP-9 agent-first binding + 五角色 | **A** | agent 先绑 SOP role；五角色；generic agent 允许 |
| DP-SOP-10 thread SOP binding | **A** | thread context 可选 / 派生，不强制 |
| DP-SOP-11 A/B/C/D 退役时机 | **B** | F089.1 创建 role agents 后退役；不在设计期动 runtime |

## 2. 逐项决策

### DP-SOP-1：产品快车道 vs AGENTS 非作者 review

**现状冲突：** `docs/SOP.md` §4 产品快车道说“默认不选独立 review”；
`AGENTS.md` 说 “Code changes need risk-matched verification and non-author
review”。两者不能同时成立。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | AGENTS 优先：代码改动至少一个风险匹配的非作者 review；docs / 机械改动可走 fast lane | 安全 / review 边界一致；reviewer 与作者只有一套规则 | 低风险代码也要一次 review |
| B | SOP 优先：低风险代码作者可合入 | 更快 | 与 AGENTS 冲突；review 边界被放宽 |
| C | operator 逐次裁决 | 灵活 | 没有稳定规则；每次都要人 |

**推荐 A。** 产品快车道仍可“不跑 full gate / 不默认 cloud”，但不能把
“低风险代码”解释成“不需要非作者 review”。不拍则同一条代码改动有两个相反
规则。

### DP-SOP-2：acceptance 作为 completion gate，还是独立 stage

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | acceptance 作为 completion 内的 gate；用户可见 / merged 改动必须有验收证据；内部纯文档可 `n/a + reason` | 对齐 Clowder 7 stage；需求验收有落点；close 有证据 | completion 变重；需要 tester + acceptor |
| B | acceptance 独立成 stage | 验收更显眼 | 偏离 Clowder 的 7 stage；stage 数量膨胀 |
| C | 不做 acceptance | 最轻 | 继续靠口头；close 无法证明 |

**推荐 A。** acceptance 是开发 SOP 的一部分（operator 2026-12-08 纠正），
但不必独立成 stage：Clowder 的 completion 本来承载 vision guardian / feature
close；SAT 把 acceptance 作为 completion gate，既保留验收，又不破坏 7 阶段模型。

### DP-SOP-3：SAT 没有 cloud review / context-blind 自动扫描

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | 定义“本地独立 reviewer / 外部扫描”等效来源；cloud 自动化 deferred | 现在可执行；安全 / 数据 / 契约仍有独立源 | 不是真正的 context-blind；需要选对 reviewer |
| B | 先补 cloud review，再执行安全面 | 最强 context-blind | 阻塞交付；SAT 当前没有该能力 |
| C | 安全面只做本地 review | 简单 | 容易把“同一上下文”误当独立验证 |

**推荐 A。** 安全 / 数据 / 契约风险仍需独立来源；本地 reviewer 必须是
非作者、具备对应风险面能力；不能写假 cloud 命令。

### DP-SOP-4：SAT 没有 convention graph

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | 用 `rg` / LSP / 现有 check scripts + 显式 references 做 consumer census | 现在可用；不写假命令 | 覆盖不如图；需要显式说明边界 |
| B | 先实现 convention graph 再做 SOP | 图更完整 | 阻塞 SOP 平台；范围膨胀 |
| C | 不做影响面检查 | 最轻 | 约定面改动容易漏 consumer |

**推荐 A。** 约定面（MCP tool / skill manifest / route / SOP definition）
改动先跑仓库真实可用的检查；自动图不能表达时列显式 references + 原因。

### DP-SOP-5：SOP 叙事 vs catalog skill 命名

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | SOP 叙事用逻辑名（如 `quality-gate`），catalog / runtime 用 `superagentteam-*` ID，维护映射 | 叙事可读；runtime 稳定 | 需要映射表 / 校验 |
| B | 全部统一 `superagentteam-*` ID | 一个名字 | 叙事啰嗦；和现有 docs 不一致 |
| C | 两套名字各自维护 | 无迁移 | 路由 / 校验容易漂移 |

**推荐 A。** 逻辑名给人和 SOP 文档；catalog ID 给 runtime；校验器检查映射
完整、无悬空。

### DP-SOP-6：merge 由谁执行

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | coder 在非作者 review 后执行合入 + operator 硬门 | 作者对结果负责；不新增第六个 role | coder 需要 merge 权限 / 保护分支规则 |
| B | architect 执行 merge | 技术负责人把关 | architect 变成瓶颈；和“编码”职责分开 |
| C | daemon merge service / operator | 最受控 | 当前没有该服务；operator 变 merge queue |

**推荐 A。** merge 是平台 gate，不是 SOP 第六角色；coder + operator 硬门
覆盖“执行 + 授权”。

### DP-SOP-7：hotfix 两周升级 review

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | 沿用 Clowder proven 规则：hotfix 非作者 review；两周后 keep / tune / rollback | 止血与复盘都有 | 两周后要有人跟进 |
| B | 按 SAT 节奏改周期 | 更贴合 | 还没有证据支撑新周期 |
| C | 取消升级 review | 轻 | hotfix 永久化 / 债累积 |

**推荐 A。** 先沿用，F089.1 后再按实际 hotfix 数据调。

### DP-SOP-8：结果定义

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | “约定的可验证结果”（用户可见或内部契约 / 行为） | 基础设施 feature 也能定义完成 | 需要 AC 写得更实 |
| B | 只认用户可见结果 | 简单 | runtime / 契约 / 内部 feature 无法完成 |
| C | 任何代码改动都算结果 | 最宽 | 失去结果导向 |

**推荐 A。** “用户可见”保留为强触发，但不是唯一完成定义。

### DP-SOP-9：agent-first binding + 五角色

> operator 2026-12-10 已明确方向；本项是确认 / 记录，不再讨论“要不要”。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | agent 先绑 SOP role；`AgentConfig.sopRoleBindings`；开发 SOP 五角色；generic agent 允许 | 匹配 agent 创建；generic 可用平台能力 | 需要 role agents / 绑定校验 |
| B | thread-first binding | gate 归属简单 | generic agent 与混合团队被挡住 |
| C | 直接复用 `roleId` 当 SOP role | 改动小 | UI 默认 `worker`，所有 agent 同角色 |

**推荐 A。** 五角色：architect / coder / reviewer / tester / acceptor；
operator 是 human-only 平台硬门；merge 是平台 gate。A/B/C/D 是 V1 测试
fixture，不写进 SOP。

### DP-SOP-10：thread 是否绑定 SOP

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | thread SOP context 可选 / 从 SOP-bound participants 派生；generic-only thread 无 context；混合 SOP 显式 primary | generic agent / 混合团队可用；gate 仍可归属 | 需要派生 / 歧义 fail-closed 逻辑 |
| B | thread 强制绑定 SOP | gate 归属最直接 | generic agent 与混合团队被挡住 |
| C | 完全没有 thread context | 最灵活 | gate 归属不清；多 SOP 无法审计 |

**推荐 A。** 这是“agent 先绑 SOP”和“thread 仍需要 gate 上下文”的中间态。

### DP-SOP-11：A/B/C/D 退役时机

现状：设计已标退役；runtime catalog 仍有 `agentA` / `agentB` / `agentC` /
`agentd-4eeb`（`roleId=worker`）；alpha catalog 为 0。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| A | 现在退役：备份 catalog → disable/remove → 重启 runtime | 立刻清理 | 设计期动 runtime；失去 V1 回归 fixture |
| **B（推荐）** | F089.1 创建 role agents 后退役 | 有替代 fixture 再删；不动当前 runtime | 旧成员多留一段时间 |
| C | 保留到 V1 回归全部结束 | 最安全 | catalog 继续有测试成员 |

**推荐 B。** 先让 F089.1 产出 architect/coder/reviewer/tester/acceptor
role agents，再退役 A/B/C/D；不在设计 PR 里动 runtime 3005/3014。

## 3. 已定 / 不需拍

- **五角色**（operator 2026-12-10）：architect / coder / reviewer / tester /
  acceptor；operator 是 human-only 平台硬门；merge 是平台 gate，不新增第六
  个 role。
- **Clowder 对照合理**：布偶猫=架构+核心开发，缅因猫=审查+安全+测试覆盖，
  梵花猫=编码+文档+验收，小鲸鱼=交叉验证，暹罗猫=视觉/创意 overlay。角色
  是功能槽位，不是猫身份；视觉/UX、安全、文档是 overlay / 专长，不是核心
  第六角色。
- **agent-first binding**（operator 2026-12-10）：agent 先绑 SOP；generic
  agent 只用 base + 平台能力；A/B/C/D 不写进 SOP。
- **Stage model 对齐 Clowder**：保留 kickoff / impl / quality_gate /
  fresh_context / review / merge / completion 共 7 个 stage；`plan` 是
  `writing-plans` skill / lane，不单独成 stage；`acceptance` 是 completion
  内 gate，不单独成 stage。completion 在 merge 后，因为它是 feature close
  （PR merged + check:features + 独立守护 + AC/acceptance 证据）。
- **Stage → role 映射**（建议，随 DP-SOP-2/6/9 一起确认）：
  kickoff=architect；impl=coder；quality_gate=coder+tester；
  fresh_context=coder；review=coder+reviewer；merge=coder+operator 硬门；
  completion=architect+tester+acceptor（acceptance gate）。

## 4. 落点

- 设计：`../0022-sop-platform.md` §2.7（agent-first / 五角色 / Clowder 对照）
- 当前 SOP review：`../../features/F089/current-sop-review.md` D1–D10
- 开发 SOP 草案：`../../features/F089/development.sop.draft.yaml`
- F089：`../../features/F089-sop-platform.md`
- 实现阶段：F089.1–F089.4（见 0022 §7）

## 5. 不拍的后果

- DP-SOP-1 不拍：产品快车道与 AGENTS review 规则互相矛盾。
- DP-SOP-2 不拍：acceptance 继续口头化，close 无法证明需求验收。
- DP-SOP-3/4 不拍：安全 / 约定面规则不可执行，agent 会写假命令或跳过。
- DP-SOP-5 不拍：skill 引用两套名字，路由 / 校验漂移。
- DP-SOP-6 不拍：merge 没有责任主体，容易 self-merge 或无人合入。
- DP-SOP-7 不拍：hotfix 治理断档。
- DP-SOP-8 不拍：基础设施 feature 无法定义“完成”。
- DP-SOP-9/10 不拍：agent-first 模型无法进入 F089.1；thread / role 归属继续
  模糊。
- DP-SOP-11 不拍：A/B/C/D 退役时间不确定，runtime catalog 继续混测试成员。

## 6. 拍板记录

待 operator 回复：`DP-SOP-1..11 = ?`。

[宪宪/deepseek-flash🐾]
