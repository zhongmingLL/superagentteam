---
title: "DP-F089: SOP platform / agent-first binding / development SOP 拍板包"
doc_kind: decision-packet
status: decided
created: 2026-12-10
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0022-sop-platform.md
related_features: [F089]
decision_state: "15 decided / 0 open / 0 confirm"
---

# DP-F089: SOP platform / agent-first binding / development SOP 拍板包

> **2026-12-13 status update。** D1–D15 已全部拍板；本 packet 不再有待拍项。
> D1 由 operator 当日 scope 澄清定案：`docs/SOP.md` 是 Clowder 猫猫开发 SAT
> 的工作 SOP（迁移源），SAT 自己的 `docs/sop/develop-sop.md` 服从 SAT `AGENTS.md`。
>
> 路径说明：当前 `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP / 迁移源；
> SAT 后续加载的 SOP 统一放 `docs/sop/*.md`（开发 SOP 目标
> `docs/sop/develop-sop.md`）；机器定义统一放 `sop-definitions/*.yaml`
> （开发 SOP 目标文件 `sop-definitions/develop-sop.yaml`，id 仍为 `development`）。
>
> **2026-12-13 role refinement：** agent 先绑 SOP（`AgentConfig.sopDefinitionId`），
> 再用 `roleId` 指向该 SOP 的 role；`roleDescription` 是 role 之上的 agent
> overlay；每个 SOP 用 `sop-assets/<slug>/workflow-triggers.yaml` 承载 role
> base prompt / workflow / next_role。

## 0. 当前状态

**已定（D1–D15，不再重复拍）：**
- D1 AGENTS 优先：SAT 代码改动至少一个非作者 review；docs / 机械改动可走
  fast lane；D2 acceptance 在 completion 内；D3 GitHub Actions 自建 cloud review；
  D4 agent-first；D5 四角色；D6 stage-role 映射；D7 thread 绑定 SOP 并注入
  SOP.md；D8 routine merge 不需要 operator；D9 fresh_context 可选；
  D10 A/B/C/D 在 F089.1 后退役；D11 `sop-definitions/*.yaml`；
  D12 skill 稳定 ID；D13 convention graph 推迟；D14 hotfix 两周 review；
  D15 约定的可验证结果。

（无待拍项。）

## 1. 已定（不再拍）

| ID | 决策 | 结论 | 依据 |
|---|---|---|---|
| DP-SOP-1 | review 边界 | AGENTS 优先：SAT 代码改动至少一个非作者 review；docs / 机械改动可走 fast lane | operator 2026-12-13：`docs/SOP.md` 是 Clowder 猫猫开发 SAT 的 SOP（迁移源），SAT 的 `docs/sop/develop-sop.md` 服从 SAT `AGENTS.md` |
| DP-SOP-2 | acceptance 位置 | completion 内 gate；不单独成 stage | operator 2026-12-12：completion 由 acceptor 负责，coder / reviewer 提供 acceptance 证据 |
| DP-SOP-3 | context-blind review 来源 | GitHub Actions 自建 cloud review；本地独立 reviewer 作为未配置前的 fallback | operator 2026-12-12：基于 GitHub Action 自建 cloud review |
| DP-SOP-4 | SOP 绑定层级 | agent-first；`AgentConfig.sopDefinitionId + roleId`；generic agent 允许 | operator 2026-12-10；2026-12-13 收敛 roleId = SOP role，roleDescription 为 agent overlay |
| DP-SOP-5 | 开发 SOP 角色集 | architect / coder / reviewer / acceptor；tester 暂不需要 | operator 2026-12-12 |
| DP-SOP-6 | stage → role | kickoff=architect；impl=quality_gate=coder；review=reviewer；merge=coder；completion=acceptor | operator 2026-12-12 / 2026-12-13 |
| DP-SOP-7 | thread 是否绑定 SOP | thread 显式绑定 SOP；system prompt 注入对应 `sop.md` | operator 2026-12-12 A |
| DP-SOP-8 | merge 执行者 | coder / merge owner；operator 只在硬门触发 | operator 2026-12-12 A |
| DP-SOP-9 | fresh_context | 可选 skill / lane，不占 stage | operator 2026-12-12 |
| DP-SOP-10 | A/B/C/D 退役时机 | F089.1 创建 role agents 后退役 | operator 2026-12-12 B |
| DP-SOP-11 | 机器定义位置 | `sop-definitions/*.yaml`（repo 根）；开发 SOP 目标 `sop-definitions/develop-sop.yaml` | operator 2026-12-12 |
| DP-SOP-12 | skill 命名 | catalog / SOP 定义 / runtime 统一 `superagentteam-*` 稳定 ID；不维护逻辑名映射表 | operator 2026-12-13 |
| DP-SOP-13 | convention graph | F089 用 `rg` / LSP / check scripts + 显式 references；convention graph 由单独 future feature 推进，推迟，不阻塞 | operator 2026-12-13 |
| DP-SOP-14 | hotfix 两周 review | 沿用：hotfix 必须非作者 review；两周内做 keep / tune / rollback 升级 review | operator 2026-12-13 |
| DP-SOP-15 | 结果定义 | “约定的可验证结果”：用户可见结果，或可验证的内部契约 / 行为 | operator 2026-12-13 |

## 2. 已定（DP-SOP-1，2026-12-13）

### DP-SOP-1：产品快车道 vs AGENTS 非作者 review

**结论（2026-12-13）：** 选项 A。按 operator scope 澄清，`docs/SOP.md` 是
Clowder 猫猫开发 SAT 的工作 SOP（迁移源），不是 SAT 产品 SOP；SAT 自己的
`docs/sop/develop-sop.md` 服从 SAT `AGENTS.md`。因此 SAT 代码改动保留风险匹配
的非作者 review；docs / 机械改动可走 fast lane。

现状冲突：`docs/SOP.md` §4 产品快车道“默认不选独立 review”；`AGENTS.md`
“Code changes need risk-matched verification and non-author review”。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（已选，2026-12-13）** | AGENTS 优先：代码改动至少一个非作者 review；docs / 机械改动可走 fast lane | review 边界一致 | 低风险代码也要一次 review |
| B | SOP 优先：低风险代码作者可合入 | 更快 | 与 AGENTS 冲突 |
| C | operator 逐次裁决 | 灵活 | 没有稳定规则 |

不拍：同一条代码改动有两个相反规则。

## 3. 已确认（D12–D15，2026-12-13）

### DP-SOP-12：skill 命名

**结论（2026-12-13）：** catalog / runtime / SOP 定义的 `skills[]` 统一使用
`superagentteam-*` 稳定 ID；不建逻辑名到 runtime 的映射表。文档中的短名
只作阅读别名。

**问题是什么：** SOP 文档里写 `quality-gate`、`request-review`、`merge-gate`
这样的逻辑名；catalog / runtime 里 skill ID 是
`superagentteam-quality-gate`、`superagentteam-request-review` 等。两套名字
如果没有映射，就会出现“文档说加载 X，runtime 找不到 X”或“同名不同 skill”。

**例子：**
- SOP 叙事：`quality_gate` 阶段加载 `quality-gate` skill。
- catalog：`skillId: superagentteam-quality-gate`，`sop_step: quality_gate`。
- 映射表：`quality-gate ↔ superagentteam-quality-gate`。

**选项：**
- A（推荐）：SOP 叙事用逻辑名；catalog / runtime 用 `superagentteam-*` ID；
  维护映射表 + 校验器检查每个引用。
- **B（已选，2026-12-13）：** 全部统一 `superagentteam-*`；机器引用可读性靠
  稳定 ID 与 `sop_step` 补充，不在 runtime 维护第二套名字。
- C：两套名字各自维护，不建映射，路由 / 校验会漂移。

**不确认的后果：** skill 加载与 SOP 文档对不上，agent 按文档执行但 runtime
没有对应 skill。

### DP-SOP-13：convention graph 替代

**结论（2026-12-13）：** convention graph 作为单独 future feature 推进，
推迟；F089 先用 `rg` / LSP / check scripts + 显式 references，不阻塞交付。

**问题是什么：** Clowder 有一个 convention graph / consumer census，用来在改
MCP tool、skill manifest、route 时查“谁在消费它”。SAT 目前没有这个图。

**例子：** 改 `superagentteam_post_message` 的 schema，需要找出所有消费者：
- 现在：`rg` / LSP find-references / 现有 check scripts + 显式列出 references。
- 未来：convention graph 自动给出 consumers。

**选项：**
- **A（已选，2026-12-13）：** 先用 `rg` / LSP / check scripts + 显式
  references；convention graph 作为单独 future feature 推进。
- B：先实现 convention graph 再做 SOP——阻塞交付。
- C：不做影响面检查——约定面改动容易漏 consumer。

**不确认的后果：** SOP §9 的约定面规则没有可执行工具，agent 只能靠猜或跳过。

### DP-SOP-14：hotfix 两周升级 review

**结论（2026-12-13）：** 沿用 proven 规则。hotfix 必须非作者 review；
两周内做 keep / tune / rollback 升级 review。

**问题是什么：** hotfix 是为了快速止血，但容易永久化。Clowder 的规则是：
hotfix 必须由非作者 review；两周后做一次升级 review，三选一：
keep（保留）/ tune（调整）/ rollback（回滚）。

**例子：** 线上 bug 先用 hotfix 绕过；两周后看是否还要这个 workaround，
不能让它无声变成永久架构。

**选项：**
- **A（已选，2026-12-13）：** 沿用 proven 规则。
- B：按 SAT 节奏改周期——还没有证据支撑新周期。
- C：取消升级 review——hotfix 永久化 / 债累积。

**不确认的后果：** hotfix 治理断档，临时方案无声永久化。

### DP-SOP-15：结果定义

**结论（2026-12-13）：** 采用“约定的可验证结果”——用户可见结果，或可验证的
内部契约 / 行为；基础设施 feature 不再因“用户不可见”无法 close。

**问题是什么：** 当前 SOP 说“用户可见结果”才算完成；但很多基础设施 feature
（A2A queue、runtime、契约）不是用户直接可见，却仍然需要完成定义。

**例子：** 修 A2A queue 的 retry 语义，用户看不到 UI，但可以用 E2E/契约测试
验证；它应该算“完成”，不能因为不是用户可见就永远无法 close。

**选项：**
- **A（已选，2026-12-13）：** “约定的可验证结果”（用户可见或内部契约 / 行为）。
- B：只认用户可见结果——基础设施 feature 无法完成。
- C：任何代码改动都算结果——失去结果导向。

**不确认的后果：** 基础设施 feature 无法定义“完成”，close 只能靠口头。

## 4. 落点

- 设计：`../0022-sop-platform.md` §2.7（agent-first / 四角色 / Clowder 对照）
- 当前 SOP review：`../../features/F089/current-sop-review.md`
- 开发 SOP 草案：`../../features/F089/development.sop.draft.yaml`
- F089：`../../features/F089-sop-platform.md`
- SAT 开发 SOP 目标叙事：`docs/sop/develop-sop.md`（迁移源 `docs/SOP.md`）
- 实现阶段：F089.1–F089.4（见 0022 §7）

## 5. 拍板记录

- 2026-12-12：D2–D11 已定（见 §1）。
- 2026-12-13：D12 = 稳定 ID；D13 = 单独 future feature 推迟；D14 = 沿用
  hotfix 两周升级 review；D15 = 约定可验证结果。
- 2026-12-13：D1 = A；`docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP /
  迁移源；SAT 的 `docs/sop/develop-sop.md` 服从 SAT `AGENTS.md`。

[宪宪/deepseek-flash🐾]
