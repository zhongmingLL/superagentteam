---
title: "开发 SOP 人类摘要（F089 草案）"
doc_kind: note
status: draft
created: 2026-12-08
updated: 2026-12-08
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# 开发 SOP 人类摘要（草案）

> 机器定义：[`development.sop.draft.yaml`](development.sop.draft.yaml)
> 平台设计：[`../../architecture/0022-sop-platform.md`](../../architecture/0022-sop-platform.md)
> **状态：draft。** 本摘要解释开发 SOP 怎么用；id / skill / gate / rule 的
> 机器真相以 YAML 为准。operator review 通过前不迁移 `docs/SOP.md`。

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

1. **从结果出发。** Feature 只有在约定结果达成时才算完成；PR merged、
   测试绿、代码写完都不是完成。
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

## 角色模型

SOP role 是 first-class，不是 `AgentConfig.roleId` 的别名：

- 按 SOP role 创建 / 配置 agent：`owner`、`author`、`verifier`、`reviewer`、
  `vision_guardian`、`merge_owner`；`operator` 只能是 human。
- `AgentConfig.sopRoleBindings` 记录 agent 是按哪个 SOP role 创建的；
  `roleId` 只是 workflow 分组提示，不授予 gate / 工具权限。
- 每个 stage 声明 `required_roles`；thread 绑定的 `roleAssignments` 从已绑定
  该 role 的 agent 中选人。缺 role → `sop_role_unfilled` + 候选列表，不静默
  按 `roleId` 挑人。
- `author` 仍从实际 `TurnExecution` / PR 作者派生；reviewer 必须是非作者；
  vision guardian 必须独立；operator 不能由 agent 担任。
- 当前 A / B / C / D 只是 V1 测试成员；目标模型是为各 role 创建匹配 agent，
  不要把测试成员写进 SOP。
- v1 一个 role 对应一个 agent；`required_roles` 是执行准入，不自动推进
  stage；下一棒仍由 owner / current agent 显式 A2A 触发。

## 九个 stage

| Stage | 什么时候用 | 关键产物 |
|---|---|---|
| `kickoff` | 新 feature、方向未定、价值取舍 | feature doc、BACKLOG 行、design decision |
| `plan` | 跨组件 / 状态 / 依赖不清 | plan doc |
| `impl` | 代码、skill、脚本、执行面改动 | 隔离 worktree、RED/GREEN、UPSTREAM / KERNEL_GAPS 记录 |
| `quality_gate` | 所有交付 | 验证命令 + 输出、愿景覆盖 |
| `fresh_context` | 作者判断上下文盲点高 | finding 列表（不是 approval） |
| `review` | 按风险选择独立验证 | non-author verdict、exact HEAD、severity + stance |
| `merge` | 进入受保护分支 | PR、五轴风险、验证 / review 证据、truth check |
| `acceptance` | 用户可见 / merged 改动 | 隔离环境、真实入口、对照 AC 的结果 |
| `completion` | feature close | AC 证据、BACKLOG 状态、愿景守护、closeout |

`required` 表示“必须处置”，不表示“必须按顺序执行”。小改动可以走
docs / product fast lane，但必须记录跳过了什么、为什么。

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
- **Product fast lane**：方向已确认、影响局部、一个 commit 可回滚 → 作者实现
  + 真实入口自检；共享底座、数据、安全、契约、不可逆仍加严。
- **Hotfix**：非作者 review；两周内做 keep / tune / rollback 升级 review。
- **Kernel gap**：改 pi kernel 前必须记录 KERNEL_GAPS.md。
- **Reuse**：复用 Clowder 前读 REUSE-MATRIX + reuse card，记录 divergence。
- **External contribution**：走 opensource-ops；不把外部作者的修复球自动派给家猫。

## 证据与 gate

| Gate | 证据 | 谁负责 |
|---|---|---|
| `design_gate` | 已接受的设计 / 决定、开放问题处置 | owner + operator |
| `quality_gate` | 本次命令 + 输出、愿景覆盖、测试价值处置 | author |
| `review_gate` | 非作者 verdict、exact HEAD、finding stance | reviewer |
| `merge_gate` | 五轴风险、验证、review / fast lane、truth check | merge owner |
| `acceptance_gate` | 隔离环境、真实入口、对照 AC 的结果 | owner / operator |
| `completion_gate` | 每条 AC 证据、BACKLOG 状态、愿景守护 | owner + vision guardian |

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
- **AGENTS.md**：项目命令 / 分支 / 环境 / 约束的最高优先级；与
  `docs/SOP.md` 冲突时只覆盖项目事实，安全 / 身份 / review / 不可逆边界不放宽。
- **docs/SOP.md**：当前人类基线；迁移后成为机器定义的叙事 / 摘要，不再是
  id 集合的真相源。
- **UPSTREAM.md / KERNEL_GAPS.md**：impl 阶段改 upstream / kernel 时必须记录。
- **docs/reuse/**：复用 Clowder 前读对应卡片。

## 和当前 docs/SOP.md 的关系

- 当前 `docs/SOP.md` 继续有效；本草案不替换它。
- 本草案把当前 SOP 的“风险车道 + review + merge gate + 例外路径”扩展为：
  机器定义、分层 skill、thread 绑定、运行观测、验收 stage。
- 迁移后：
  - YAML 是 stage / skill / gate / rule 的机器真相；
  - `docs/SOP.md` 保留叙事、判断方法与例子；
  - 两者用 `check:sop-doc-sync` 防漂移（F089.1 之后）。
- operator review 通过前，不修改 `docs/SOP.md` 的 canonical 语义。

## 怎么用（迁移完成后）

1. Thread 显式绑定 `development@<version>@<revision>`。
2. Worker 自动获得 base collaboration skills + development SOP skills。
3. 按五轴选择本次真实需要的 stage；不需要的 stage 记录“跳过 / 原因”。
4. 每个 gate 留证据；verdict / acceptance / closeout 进入 thread 与 feature doc。
5. 换 SOP 或升级 SOP：显式 rebind；旧 session seal，新 session 用新 plan。

[宪宪/deepseek-flash🐾]
