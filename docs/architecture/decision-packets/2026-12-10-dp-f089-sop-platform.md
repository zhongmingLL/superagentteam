---
title: "DP-F089: SOP platform / agent-first binding / development SOP 拍板包"
doc_kind: decision-packet
status: pending
created: 2026-12-10
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0022-sop-platform.md
related_features: [F089]
---

# DP-F089: SOP platform / agent-first binding / development SOP 拍板包

> **2026-12-13 reorganized。** 本 packet 取代 2026-12-10 旧版 D1–D15 编号；
> 角色已收敛为 **architect / coder / reviewer / acceptor**（tester 暂不需要），
> 请按本表 ID 拍板。
>
> 关联：设计 [`../0022-sop-platform.md`](../0022-sop-platform.md)、当前 SOP
> 逐节 review [`../../features/F089/current-sop-review.md`](../../features/F089/current-sop-review.md)、
> 开发 SOP 草案 [`../../features/F089/development.sop.draft.yaml`](../../features/F089/development.sop.draft.yaml)。

## 0. 一句话

SOP 平台采用 **agent-first**（agent 先绑 SOP role；generic agent 只用平台能力）、
开发 SOP **四角色**（architect / coder / reviewer / acceptor）、**6 个 stage**
（kickoff / impl / quality_gate / review / merge / completion）；`fresh_context`
和 `plan` 是可选 skill / lane；`acceptance` 是 completion 内 gate；routine merge
由 coder / merge owner 执行，operator 只在硬门触发。

## 1. 决策表（推荐，待拍）

| ID | 决策 | 推荐 | 一句话 |
|---|---|---|---|
| DP-SOP-1 | 产品快车道 vs AGENTS 非作者 review | **A** | AGENTS 优先：代码改动保留风险匹配的非作者 review |
| DP-SOP-2 | acceptance 的位置 | **A** | 放在 completion 内，不单独成 stage |
| DP-SOP-3 | context-blind review 来源 | **A** | 本地独立 reviewer / 外部扫描作为等效来源，cloud 自动化 deferred |
| DP-SOP-4 | SOP 绑定层级 | **A** | agent-first；`AgentConfig.sopRoleBindings` 是主绑定 |
| DP-SOP-5 | 开发 SOP 角色集 | **A** | architect / coder / reviewer / acceptor；tester 暂不需要 |
| DP-SOP-6 | stage → role 映射 | **A** | quality_gate=coder；review=reviewer；completion=acceptor |
| DP-SOP-7 | thread 是否绑定 SOP | **A** | thread context 可选 / 派生，不强制 |
| DP-SOP-8 | merge 执行者 | **A** | coder / merge owner 执行；operator 只在硬门触发 |
| DP-SOP-9 | fresh_context | **A** | 降为可选 skill / lane，不占 stage |
| DP-SOP-10 | A/B/C/D 退役时机 | **B** | F089.1 创建 role agents 后退役 |
| DP-SOP-11 | 机器定义位置 | **A** | `sop-definitions/*.yaml` |
| DP-SOP-12 | skill 命名 | **A** | SOP 叙事用逻辑名；catalog / runtime 用 `superagentteam-*` |
| DP-SOP-13 | convention graph 替代 | **A** | `rg` / LSP / check scripts + 显式 references |
| DP-SOP-14 | hotfix 两周升级 review | **A** | 沿用 proven 规则 |
| DP-SOP-15 | 结果定义 | **A** | “用户可见结果”放宽为“约定的可验证结果” |

## 2. 决策详情

### A. Review / acceptance / merge

#### DP-SOP-1：产品快车道 vs AGENTS 非作者 review

现状冲突：`docs/SOP.md` §4 说产品快车道“默认不选独立 review”；`AGENTS.md`
说代码改动需要风险匹配的非作者 review。

- A（推荐）：AGENTS 优先；代码改动至少一个非作者 review；docs / 机械改动可走
  fast lane。
- B：SOP 优先；低风险代码作者可合入——与 AGENTS 冲突。
- C：operator 逐次裁决——没有稳定规则。

不拍：同一条代码改动有两个相反规则。

#### DP-SOP-2：acceptance 的位置

Clowder 的 completion 承载 vision guardian / feature close；acceptance 不需要
独立 stage。

- A（推荐）：acceptance 作为 completion 内 gate；用户可见 / merged 改动必须有
  验收证据；内部纯文档可 `n/a + reason`。
- B：acceptance 独立成 stage——偏离 Clowder 核心 stage，stage 数量膨胀。
- C：不做 acceptance——需求验收继续口头化。

不拍：close 无法证明需求验收。

#### DP-SOP-3：context-blind review 来源

- A（推荐）：本地独立 reviewer / 外部扫描作为等效来源；cloud 自动化 deferred。
- B：先补 cloud review，再执行安全面——阻塞交付。
- C：安全面只做同一上下文 review——容易把“同一上下文”误当独立验证。

不拍：安全 / 数据 / 契约规则不可执行，agent 会写假 cloud 命令或跳过。

#### DP-SOP-8：merge 执行者

- A（推荐）：coder / merge owner 在非作者 review 后执行；operator 只在硬门
  触发（第三方 PR、不可逆 Git、close feat、runtime、凭证、外部发布）。
- B：operator 每次合入——operator 变 merge queue。
- C：daemon merge service——当前没有该服务。

不拍：merge 没有责任主体，或每次合入都找 operator。

### B. Agent / thread / roles

#### DP-SOP-4：SOP 绑定层级

- A（推荐）：agent-first；`AgentConfig.sopRoleBindings = {sopDefinitionId, roleId}`；
  generic agent 只用 base + 平台能力。
- B：thread-first binding——generic agent 与混合团队被挡住。
- C：直接复用 `roleId` 当 SOP role——UI 默认 `worker`，所有 agent 同角色。

不拍：agent 创建与 SOP role 无法对应。

#### DP-SOP-5：开发 SOP 角色集

- A（推荐）：architect / coder / reviewer / acceptor；tester 暂不需要，coder /
  reviewer 都可以跑测试。
- B：保留 tester 独立角色——当前职责与 coder/reviewer 重叠。
- C：保留 acceptor 与 tester 两个验收角色——角色过多。

不拍：角色数量与职责继续漂移。

#### DP-SOP-6：stage → role 映射

- A（推荐）：
  - kickoff = architect
  - impl = coder
  - quality_gate = coder（自检）
  - review = reviewer（可自行跑测试；coder 是被审作者）
  - merge = coder / merge owner（operator 只硬门）
  - completion = acceptor（coder / reviewer 提供 acceptance 证据）
- B：quality_gate = coder + reviewer——self-check 与独立检视混在一起。
- C：completion = architect——feature close 不是 architect 的核心职责。

不拍：每步谁负责继续模糊。

#### DP-SOP-7：thread 是否绑定 SOP

- A（推荐）：thread SOP context 可选 / 从 SOP-bound participants 派生；
  generic-only thread 无 context；混合 SOP 显式 primary。
- B：thread 强制绑定 SOP——generic agent 与混合团队被挡住。
- C：完全没有 thread context——gate 归属不清。

不拍：agent-first 与 gate 归属无法同时成立。

#### DP-SOP-10：A/B/C/D 退役时机

现状：设计已标退役；runtime catalog 仍有 `agentA` / `agentB` / `agentC` /
`agentd-4eeb`（`roleId=worker`）；alpha catalog 为 0。

- A：现在退役（备份 catalog → disable/remove → 重启 runtime）。
- B（推荐）：F089.1 创建 architect/coder/reviewer/acceptor role agents 后退役。
- C：保留到 V1 回归全部结束。

不拍：runtime catalog 继续混测试成员。

### C. Definition / operations

#### DP-SOP-9：fresh_context

Clowder 把 fresh-context 标为 optional，author-triggered，只产出 finding list，
不产出 verdict；没有稳定效果证据。

- A（推荐）：降为可选 skill / lane；author 判断盲点收益足够时再用。
- B：保留 optional stage——多一个效果不明显的 stage。
- C：保留 mandatory stage——过度流程化。

不拍：fresh_context 继续占 stage 但效果不明显。

#### DP-SOP-11：机器定义位置

- A（推荐）：`sop-definitions/*.yaml`（repo 根，与 Clowder 对齐）。
- B：放 `docs/`——文档与运行时真相混在一起。
- C：放数据库——失去 repo-native / review 能力。

不拍：机器真相位置不明，codegen / 校验无法落地。

#### DP-SOP-12：skill 命名

- A（推荐）：SOP 叙事用逻辑名；catalog / runtime 用 `superagentteam-*` ID；
  维护映射表。
- B：全部统一 `superagentteam-*`——叙事啰嗦。
- C：两套名字各自维护——路由 / 校验漂移。

不拍：skill 引用两套名字，加载 / 校验漂移。

#### DP-SOP-13：convention graph 替代

- A（推荐）：用 `rg` / LSP / 现有 check scripts + 显式 references 做 census。
- B：先实现 convention graph 再落 SOP——阻塞交付。
- C：不做影响面检查——约定面改动容易漏 consumer。

不拍：§9 约定面规则不可执行。

#### DP-SOP-14：hotfix 两周升级 review

- A（推荐）：沿用 Clowder proven 规则：hotfix 非作者 review；两周后
  keep / tune / rollback。
- B：按 SAT 节奏改——还没有证据支撑新周期。
- C：取消升级 review——hotfix 永久化 / 债累积。

不拍：hotfix 治理断档。

#### DP-SOP-15：结果定义

- A（推荐）：“约定的可验证结果”（用户可见或内部契约 / 行为）。
- B：只认用户可见结果——基础设施 feature 无法完成。
- C：任何代码改动都算结果——失去结果导向。

不拍：基础设施 feature 无法定义“完成”。

## 3. 已定 / 不需拍

- **四角色**：architect / coder / reviewer / acceptor；tester 暂不需要，
  coder / reviewer 承担测试；operator 是 human-only 平台硬门。
- **6 个 stage**：kickoff / impl / quality_gate / review / merge / completion；
  `fresh_context` / `plan` 是可选 skill / lane；`acceptance` 是 completion 内 gate。
- **Agent-first**：agent 先绑 SOP role；generic agent 只用 base + 平台能力；
  A/B/C/D 不写进 SOP。
- **Clowder 对照**：布偶猫=架构+核心开发，缅因猫=审查+安全+测试覆盖，
  梵花猫=编码+文档+任务验收，小鲸鱼=分析+编码+交叉验证，暹罗猫=视觉/创意
  overlay。角色是功能槽位，不是猫身份；视觉/UX、安全、文档是 overlay / 专长。

## 4. 落点

- 设计：`../0022-sop-platform.md` §2.7（agent-first / 四角色 / Clowder 对照）
- 当前 SOP review：`../../features/F089/current-sop-review.md` D1–D10（D11–D15 见本 packet）
- 开发 SOP 草案：`../../features/F089/development.sop.draft.yaml`
- F089：`../../features/F089-sop-platform.md`
- 实现阶段：F089.1–F089.4（见 0022 §7）

## 5. 不拍的后果

- DP-SOP-1：产品快车道与 AGENTS review 规则互相矛盾。
- DP-SOP-2：acceptance 继续口头化，close 无法证明需求验收。
- DP-SOP-3/13：安全 / 约定面规则不可执行。
- DP-SOP-4/5/6/7：agent、role、thread、stage 的归属继续漂移。
- DP-SOP-8：merge 没有责任主体，或 operator 变 merge queue。
- DP-SOP-9：fresh_context 继续占 stage 但效果不明显。
- DP-SOP-10：A/B/C/D 退役时间不确定。
- DP-SOP-11/12：机器定义与 skill 命名无法稳定落地。
- DP-SOP-14：hotfix 治理断档。
- DP-SOP-15：基础设施 feature 无法定义“完成”。

## 6. 拍板记录

待 operator 回复：`DP-SOP-1..15 = ?`。

[宪宪/deepseek-flash🐾]
