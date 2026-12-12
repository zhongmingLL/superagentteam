---
title: "DP-F089: SOP platform / agent-first binding / development SOP 拍板包"
doc_kind: decision-packet
status: pending
created: 2026-12-10
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0022-sop-platform.md
related_features: [F089]
decision_state: "5 decided / 4 open / 6 confirm"
---

# DP-F089: SOP platform / agent-first binding / development SOP 拍板包

> **2026-12-13 status update。** operator 已确认的项不再作为“待拍”重复询问；
> 本 packet 现在只保留 **4 个真待拍 + 6 个待确认**，已定项集中记录在 §1。
>
> 关联：设计 [`../0022-sop-platform.md`](../0022-sop-platform.md)、当前 SOP
> 逐节 review [`../../features/F089/current-sop-review.md`](../../features/F089/current-sop-review.md)、
> 开发 SOP 草案 [`../../features/F089/development.sop.draft.yaml`](../../features/F089/development.sop.draft.yaml)。

## 0. 当前状态

**已定（不再重复拍）：**
- agent-first：agent 先绑 SOP role；generic agent 只用平台能力（D4）。
- 开发 SOP 四角色：architect / coder / reviewer / acceptor；tester 暂不需要（D5）。
- stage → role：quality_gate=coder；review=reviewer；completion=acceptor（D6）。
- acceptance 在 completion 内，不单独成 stage（D2）。
- fresh_context 降为可选 skill / lane，不占 stage（D9）。

**真待拍（价值取舍）：**
- D1：产品快车道 vs AGENTS 非作者 review。
- D7：thread 是否绑定 SOP。
- D8：merge 是否每次需要 operator。
- D10：A/B/C/D 退役时机。

**待确认（低争议，推荐已给）：**
- D3 context-blind review 来源；D11 机器定义位置；D12 skill 命名；
  D13 convention graph 替代；D14 hotfix 两周 review；D15 结果定义。

## 1. 已定（不再拍）

| ID | 决策 | 结论 | 依据 |
|---|---|---|---|
| DP-SOP-2 | acceptance 的位置 | completion 内 gate；不单独成 stage | operator 2026-12-12：completion 由 acceptor 负责，coder / reviewer 提供 acceptance 证据 |
| DP-SOP-4 | SOP 绑定层级 | agent-first；`AgentConfig.sopRoleBindings` 主绑定；generic agent 允许 | operator 2026-12-10：agent 先绑 SOP；agent 可以不选 SOP |
| DP-SOP-5 | 开发 SOP 角色集 | architect / coder / reviewer / acceptor；tester 暂不需要 | operator 2026-12-12：coder/reviewer 已做 tester 的事 |
| DP-SOP-6 | stage → role | kickoff=architect；impl=quality_gate=coder；review=reviewer；merge=coder；completion=acceptor | operator 2026-12-12 角色收敛 + 2026-12-13 confirmation |
| DP-SOP-9 | fresh_context | 可选 skill / lane，不占 stage | operator 2026-12-12：效果不明显，可以不要 |

## 2. 真待拍（4 项）

### DP-SOP-1：产品快车道 vs AGENTS 非作者 review

现状冲突：`docs/SOP.md` §4 产品快车道“默认不选独立 review”；`AGENTS.md`
“Code changes need risk-matched verification and non-author review”。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | AGENTS 优先：代码改动至少一个非作者 review；docs / 机械改动可走 fast lane | review 边界一致；reviewer / 作者只有一套规则 | 低风险代码也要一次 review |
| B | SOP 优先：低风险代码作者可合入 | 更快 | 与 AGENTS 冲突 |
| C | operator 逐次裁决 | 灵活 | 没有稳定规则 |

不拍：同一条代码改动有两个相反规则。

### DP-SOP-7：thread 是否绑定 SOP

- **A（推荐）**：thread SOP context 可选 / 从 SOP-bound participants 派生；
  generic-only thread 无 context；混合 SOP 显式 primary。
- B：thread 强制绑定 SOP——generic agent / 混合团队被挡住。
- C：完全没有 thread context——gate 归属不清。

不拍：agent-first 与 gate 归属无法同时成立。

### DP-SOP-8：merge 是否每次需要 operator

- **A（推荐）**：coder / merge owner 在非作者 review 后执行合入；operator 只在
  硬门触发（第三方 PR、不可逆 Git、close feat、runtime、凭证、外部发布）。
- B：operator 每次合入——operator 变 merge queue。
- C：daemon merge service——当前没有该服务。

不拍：merge 没有责任主体，或每次合入都找 operator。

### DP-SOP-10：A/B/C/D 退役时机

现状：设计已标退役；runtime catalog 仍有 `agentA` / `agentB` / `agentC` /
`agentd-4eeb`（`roleId=worker`）；alpha catalog 为 0。

- A：现在退役（备份 catalog → disable/remove → 重启 runtime）。
- **B（推荐）**：F089.1 创建 architect/coder/reviewer/acceptor role agents 后退役。
- C：保留到 V1 回归全部结束。

不拍：runtime catalog 继续混测试成员。

## 3. 待确认（6 项，推荐已给）

| ID | 决策 | 推荐 | 不确认的后果 |
|---|---|---|---|
| DP-SOP-3 | context-blind review 来源 | 本地独立 reviewer / 外部扫描作为等效来源；cloud 自动化 deferred | 安全 / 数据 / 契约规则不可执行 |
| DP-SOP-11 | 机器定义位置 | `sop-definitions/*.yaml`（repo 根） | 文档与 runtime 真相混在一起 |
| DP-SOP-12 | skill 命名 | SOP 叙事用逻辑名；catalog / runtime 用 `superagentteam-*` ID | 路由 / 校验漂移 |
| DP-SOP-13 | convention graph 替代 | `rg` / LSP / 现有 check scripts + 显式 references | §9 约定面规则不可执行 |
| DP-SOP-14 | hotfix 两周升级 review | 沿用 proven 规则 | hotfix 治理断档 |
| DP-SOP-15 | 结果定义 | “约定的可验证结果”（用户可见或内部契约/行为） | 基础设施 feature 无法定义完成 |

## 4. 落点

- 设计：`../0022-sop-platform.md` §2.7（agent-first / 四角色 / Clowder 对照）
- 当前 SOP review：`../../features/F089/current-sop-review.md` D1–D10
- 开发 SOP 草案：`../../features/F089/development.sop.draft.yaml`
- F089：`../../features/F089-sop-platform.md`
- 实现阶段：F089.1–F089.4（见 0022 §7）

## 5. 拍板记录

请回复：

```text
DP-SOP-1 = ?
DP-SOP-7 = ?
DP-SOP-8 = ?
DP-SOP-10 = ?
D3 / D11 / D12 / D13 / D14 / D15 = confirm / 修改
```

已定项 D2 / D4 / D5 / D6 / D9 不再询问。

[宪宪/deepseek-flash🐾]
