---
title: "开发 SOP 人类摘要（F089 草案）"
doc_kind: note
status: draft
created: 2026-12-08
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# 开发 SOP 人类摘要（草案）

> 机器定义：[`development.sop.draft.yaml`](development.sop.draft.yaml)
> Canonical machine definition（F089.1）：[`sop-definitions/develop-sop.yaml`](../../../sop-definitions/develop-sop.yaml)
> 角色 workflow / prompt 草案：[`workflow-triggers.draft.yaml`](workflow-triggers.draft.yaml)
> 平台设计：[`../../architecture/0022-sop-platform.md`](../../architecture/0022-sop-platform.md)
> **状态：draft。** 本摘要解释开发 SOP 怎么用；id / skill / gate / rule 的
> 机器真相以 YAML 为准。当前 `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP /
> 迁移源；operator review 通过前不迁移它。SAT 开发 SOP 叙事目标为
> `docs/sop/develop-sop.md`。
>
> **2026-12-14 更新：** F089.1–F092 已落地。运行时真相是
> `sop-definitions/develop-sop.yaml` + `docs/sop/develop-sop.md`；本文保留 F089
> 设计阶段摘要，其中“v1 一 role 一 agent / product fast lane”等已被 F092 与
> DP-SOP-1 取代。Clowder → SAT 逐项隔离决策见
> [`clowder-sop-isolation-mapping.md`](clowder-sop-isolation-mapping.md)。

## 一句话

开发 SOP 是 SuperAgentTeam 的第一份领域工作流：把“从需求到代码、review、
验收、合入、close”做成可复用、可检查、可观测的车道目录；它本身包含代码开发、
代码 review 与需求验收，不是一个只有“写代码”阶段的窄 SOP。

## 它解决什么问题

- 团队知道“该怎么协作完成一次开发”，而不是每只猫凭记忆各自发挥。
- 新成员 / 新 thread 可以按同一套 stage、skill、gate 工作。
- 高风险改动有匹配的验证与独立 review；低风险改动不被流程税拖死。
- 每轮能回答：用了哪个 SOP、加载了哪些 skill、走了哪些 gate、证据在哪。

## 核心原则

1. **从结果出发（D15）。** Feature 只有在“约定的可验证结果”达成时才算完成：
   用户可见结果走真实入口；基础设施 / 契约结果走 E2E、契约或行为验证。
   PR merged、测试绿、代码写完都不是完成。
2. **风险路由，不是固定流水线。** Stage 是告示牌车道；只选真实风险支持的
   车道，不按“动作类型”机械叠加流程。
3. **证据优先。** 没有 fresh command run + 输出，不作完成声明；区分
   implemented / verified locally / merged / live / accepted。
4. **作者不自审。** 一旦选择独立 review，reviewer 必须是非作者；verdict
   覆盖最终实质 HEAD。
5. **隔离与授权。** 代码 / skill / 脚本 / 执行面改动在隔离 worktree；
   已合入改动在隔离验收环境验证；生产数据与不可逆操作另走授权。
6. **真相同步。** Feature doc / BACKLOG 与代码现实一致；close 时保留 BACKLOG
   done 行并更新状态（项目 override）。

## 角色模型（agent-first）

- **Agent 先绑 SOP**：`AgentConfig.sopDefinitionId + roleId`；先选 SOP，再用
  `roleId` 指向该 SOP 的具体 role。没有绑定 = generic agent，只使用 base
  协作层 + 平台 A2A 能力。
- **开发 SOP 四角色**：架构师 `architect`、编码 `coder`、检视 `reviewer`、
  验收 `acceptor`。`operator` 是 human-only 平台硬门；merge 是平台 gate，
  不占 SOP 角色；tester 暂不需要（coder / reviewer 承担测试）。
- **Thread 显式绑定 SOP**：绑定后 system prompt 才注入对应 `sop.md`；
  未绑定 thread 只走 base。SOP-bound agent 必须加入匹配 thread；generic agent
  可加入，但不占 SOP role / gate。
- 每个 stage 声明 `required_roles`；agent 从自己的 SOP binding 进入 role
  候选池。缺 role → `sop_role_unfilled` + 候选列表，不静默按 `roleId` 挑人。
- reviewer 必须非 coder；acceptor 独立于 coder；operator 不能由 agent 担任。
  有 `sopDefinitionId` 时 `roleId` 指向 SOP role；无绑定时仍只是 generic
  workflow hint。两种情况都不授予 gate / 工具权限。
- A / B / C / D 是 V1 测试成员，已退役；目标模型是按 role 创建匹配 agent。
- F092 后：thread 创建 / 绑定只设主架构师；coder / reviewer / acceptor 从 catalog
  同 role agent 候选池动态选（可显式 pin）；`required_roles` 是执行准入，不自动
  推进 stage；下一棒仍由当前 agent 显式 A2A 触发。

**角色定义与 prompt 资产：**

- 角色目录在 SOP YAML 的 `roles[]`；`AgentConfig.sopDefinitionId + roleId`
  记录 agent 绑定；`roleDescription` 是 role 之上的 agent overlay。
- role base prompt / workflow / next_role 在
  `sop-assets/develop-sop/workflow-triggers.yaml`；长文可放
  `roles/<role-id>.md` 由 `base_prompt_file` 引用。daemon 按 thread SOP +
  agent role 显式加载，worker 不做目录发现。
- 角色间 workflow 由 stage `required_roles` + gate + 显式 A2A 决定；
  `workflow-triggers.yaml` 里的 workflow / next_role 只是 prompt 提示。
- 新 SOP 只需加 `sop-definitions/<slug>.yaml` + `docs/sop/<slug>.md` +
  `sop-assets/<slug>/workflow-triggers.yaml` + catalog skill，不改 daemon；
  catalog 的 `sops` 用机器 `id`（如 `development`），路径用 `slug`（如
  `develop-sop`）。

**Stage → required_roles（建议）**

| stage | required_roles |
|---|---|
| kickoff | architect |
| impl | coder |
| quality_gate | coder（自检） |
| review | reviewer（可自行跑测试；coder 是被审作者） |
| merge | coder（operator 只在硬门触发） |
| completion | acceptor（coder / reviewer 提供 acceptance 证据） |

## 六个 stage

| Stage | 什么时候用 | 关键产物 |
|---|---|---|
| `kickoff` | 新 feature、方向未定、价值取舍 | feature doc、BACKLOG 行、design decision |
| `impl` | 代码、skill、脚本、执行面改动 | 隔离 worktree、RED/GREEN、UPSTREAM / KERNEL_GAPS 记录 |
| `quality_gate` | 所有交付 | coder 自检、验证命令 + 输出、愿景覆盖 |
| `review` | 按风险选择独立验证 | reviewer verdict + reviewer 测试证据、exact HEAD、severity + stance |
| `merge` | 进入受保护分支 | PR、五轴风险、验证 / review 证据、truth check |
| `completion` | feature close / acceptance / 真相同步 | acceptor 负责；coder / reviewer 提供 acceptance 证据；acceptance gate、AC 证据、BACKLOG 状态、愿景守护、closeout |

`required` 表示“必须处置”，不表示“必须按顺序执行”。小改动可以走
docs / product fast lane，但必须记录跳过了什么、为什么。

**与 Clowder 对齐：** 保留 kickoff / impl / quality_gate / review / merge /
completion 6 个 stage；`fresh_context` 降为可选 skill / lane（Clowder 也标
optional，且无稳定效果证据）；`plan` 是 `writing-plans` skill / lane；
`acceptance` 是 completion 内的 gate。completion 在 merge 之后，因为它是
feature close（PR merged + check:features + 独立守护 + AC/acceptance 证据），
merge 只是代码集成。

**职责澄清：** quality_gate = coder 自检；review = reviewer（可自行跑测试；
coder 是被审作者）；merge = coder / merge owner，operator 只在硬门触发；
completion = acceptor 负责（coder / reviewer 提供 acceptance 证据）；tester
暂不需要；fresh_context 是可选 skill/lane，不是 stage。

## 五轴风险路由

| 风险轴 | 命中信号 | 最低动作 |
|---|---|---|
| 行为面 | 用户可见行为、runtime 逻辑、bug 回归 | 可观察 RED + targeted 验证 |
| 数据面 | 持久化、迁移、生产数据语义 | 持久化 / 迁移验证 + 独立高风险 review |
| 安全面 | auth、权限、secret、注入、DoS / 资源边界 | 安全边界测试 + context-blind 或本地语义 review |
| 契约面 | API / MCP schema、事件格式、外部依赖 | 契约及受影响 consumer 测试 + 对应独立 review |
| 不可逆 | 删除、force push、合第三方 PR、close feature | 先拿明确授权；机器门禁照常 |

**元风险：** 改 SOP 定义、skill catalog、gate / harness 自身 → high-assurance，
必须由非作者 reviewer 覆盖最终实质内容。改门者不能自己放宽审判自己的门。

## 特殊车道

- **Docs fast lane**：纯文档、可逆、无冲突、单 commit 可回滚 → direct push；
  治理面 / SOP / skill / 架构契约文档除外。
- **Product fast lane（不采用，DP-SOP-1）**：Clowder 低风险代码可跳过独立 review
  的规则不迁移到 SAT；SAT 代码改动始终需要非作者 review，docs / 机械改动走 fast lane。
- **Hotfix**：非作者 review；两周内做 keep / tune / rollback 升级 review。
- **Kernel gap**：改 pi kernel 前必须记录 KERNEL_GAPS.md。
- **Reuse**：复用 Clowder 前读 REUSE-MATRIX + reuse card，记录 divergence。
- **External contribution**：走 opensource-ops；不把外部作者的修复球自动派给家猫。

## 证据与 gate

| Gate | 证据 | 谁负责 |
|---|---|---|
| `design_gate` | 已接受的设计 / 决定、开放问题处置 | architect + operator |
| `quality_gate` | 本次命令 + 输出、愿景覆盖、测试价值处置 | coder |
| `review_gate` | 非作者 verdict、reviewer 测试证据、exact HEAD、finding stance | reviewer |
| `merge_gate` | 五轴风险、验证、非作者 review（代码）/ fast lane（docs / 机械）、truth check | coder（operator 只在硬门触发） |
| `acceptance_gate`（completion 内） | coder / reviewer 证据、隔离环境、约定的可验证结果（真实入口，或契约 / 行为验证）、对照 AC | acceptor |
| `completion_gate` | 每条 AC 证据、BACKLOG 状态、设计真相 | acceptor（coder / reviewer acceptance 证据输入） |

**诚实原则：** 机器没实现的规则必须标 `manual_only` 或 `unsupported`；
不能把人工判断包装成机器 gate。

## must-survive（不可丢的 SOP 灵魂）

- `MS-LIFE-1`：生命周期分段与真相对照。
- `MS-WT-1`：worktree 隔离 / 不污染主仓 / 具名续留。
- `MS-QUAL-1`：无匹配验证证据不得宣称完成。
- `MS-REVIEW-1..5`：风险触发、finding 归属、report 载体、clean-stop、非作者。
- `MS-MERGE-1..8`：exact HEAD / provenance / continuity / 封板 / 循环改写 /
  E1–E5 / operator 硬门。
- `MS-SKILL-1`：skill / SOP 自身变更必须非作者 review。

完整条款见 `docs/architecture/skill-migration.md` §4.1。

## 与 F 编号 / BACKLOG / AGENTS 的映射

- **F 编号**：kickoff 阶段分配下一个 Fxxx；创建
  `docs/features/Fxxx-*.md`；在 `BACKLOG.md` 加行。
- **BACKLOG**：实现前有行；close 时保留 done 行并更新状态（项目 override，
  不删除）。
- **AGENTS.md**：项目命令 / 分支 / 环境 / 约束的最高优先级；与迁移源
  `docs/SOP.md` 的流程规则冲突时以 SAT `AGENTS.md` 为准；SAT 叙事按此适配；
  安全 / 身份 / review / 不可逆边界不放宽。
- **docs/sop/develop-sop.md**：SAT 开发 SOP 的人类叙事目标；从
  `docs/SOP.md` 迁移适配；迁移后 `docs/SOP.md` 不再作为 SAT id 集合的真相源。
- **UPSTREAM.md / KERNEL_GAPS.md**：impl 阶段改 upstream / kernel 时必须记录。
- **docs/reuse/**：复用 Clowder 前读对应卡片。

## 和当前 docs/SOP.md 的关系

- 当前 `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP，继续作为迁移源；
  本草案不替换它。
- 本草案把当前 SOP 的“风险车道 + review + merge gate + 例外路径”扩展为：
  机器定义、分层 skill、agent-first SOP binding、运行观测、验收 gate。
- 迁移后：
  - YAML 是 stage / skill / gate / rule 的机器真相；
  - `docs/sop/develop-sop.md` 保留 SAT 叙事、判断方法与例子；
  - `docs/SOP.md` 保持迁移源角色，不作为 SAT 运行真相；
  - YAML 与 `docs/sop/develop-sop.md` 用 `check:sop-doc-sync` 防漂移
    （F089.1 之后）。
- operator review 通过前，不修改 `docs/SOP.md`，也不创建 / 改写
  `docs/sop/develop-sop.md`。

## 怎么用（迁移完成后）

1. 按开发 SOP 的四个 role 创建 / 配置 agent，记录 `sopDefinitionId + roleId`。
2. Thread 显式绑定 SOP；system prompt 注入对应 `sop.md`。SOP-bound agent 必须
   与 thread 绑定一致；generic agent 只拿 base + 平台能力，不占 SOP gate。
3. Worker 按 acting agent 的 binding 获得 base + role prompt + 对应 SOP
   skills；`roleDescription` 作为 agent overlay 追加，不覆盖 role 约束。
4. 按五轴选择本次真实需要的 stage；每个 stage 由 required role agent 执行，
   不需要的 stage 记录“跳过 / 原因”。
5. 每个 gate 留证据；verdict / acceptance / closeout 进入 thread 与 feature doc。
6. 换 SOP role / 升级 revision：显式重绑；旧 session seal，新 session 用新 plan。

[宪宪/deepseek-flash🐾]
