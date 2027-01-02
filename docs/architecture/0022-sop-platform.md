---
title: "SuperAgentTeam SOP platform — definition, layering, isolation, runtime"
doc_kind: architecture
status: active
created: 2026-12-08
updated: 2026-12-24
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089, F018, F019, F091, F093, F111, F121, F122, F123]
source_decision: "operator 2026-12-08: 先做 SOP 平台设计，再实现；开发 SOP 覆盖代码开发、review、验收，后续 SOP 是其他领域（如小说撰写，未定），不是 review/release/docs 各自成为 SOP"
---

# SuperAgentTeam SOP platform

> **Status: active。** 本文是 F089 的设计交付；D1–D15 已在 DP-F089 拍板，
> F089.1–F089.3 已按本文落地；F089.4 dogfood 已完成，close 待独立愿景守护 +
> operator 硬门。
>
> **2026-12-21 对齐（F111，PR #578 merged `ff7f7ecd1`）：** §1.1 / §2.3 / §2.4 / §5.5 / §7.3 已按当前代码审计口径；
> SOP 观测读模型、`sop.*` 生命周期日志与 `check:sop-doc-sync` 已接入；运行期 predicate
> evaluator 与 v0.10.0 compliance eval 仍未实现，不得把设计词汇当作机器 gate。
>
> **2026-12-22 对齐（F119）：** skill catalog 重分层为 40 skills（27 base + 13 development SOP）；
> `develop-sop.yaml` 因 stage skill 注入语义变化升到 **v0.10.0**（revision 随之重算）。
>
> **2026-12-27 对齐（F128）：** skill catalog 再分层为 40 skills（**19 base + 21 development
> SOP**；`writing-skills` 保留 base，8 个开发/方法论 skill 移回 SOP）；`develop-sop.yaml` 升
> **v0.15.0**（F138 增 `lead_role: architect`）；SAT tools 按 base × SOP 分层（38 A2A = 29 base + 9 development SOP，另
> `create_rich_block` base），worker `--tools` loadout 与 credential `allowedTools` 同源；
> L0 中文化并与 `<rules>` 去重（tool 用法归 per-tool guidelines）。
>
> **2027-01-01 对齐（F142）：** `develop-sop.yaml` 升 **v0.16.0**——kickoff 增
> `kickoff-contract-task`（Feature 开发建契约任务：`create_task` + `entrustedWork`），
> completion 增 `completion-contract-close`（`close_contract_task` 证据化关闭）；
> rules 50 → 52（51 `manual_only` + 1 `command_pattern`）。
>
> **2026-12-24 对齐（F121，PR #609 merged `f4182885215f`，runtime bootSequence 314）：**
> `develop-sop.yaml` 升 **v0.11.0**，7 条 machine-shaped 规则
> 收敛为 **1 条 `command_pattern`（`quality-evidence`）+ 49 条 `manual_only`**；新增最近 200 条
> thread 消息的 bash/powershell 命令 trace 与窄 evaluator，经 `get_workflow_sop.ruleEvaluation`
> 作为 **advisory** 读模型返回。完整 10 类 predicate evaluator、changedFiles / gitState / env /
> handles / diff trace 与 v0.11.0 compliance eval 仍未实现，不得把 advisory 结果当作阻断 gate。
>
> **2026-12-24 对齐（F122，PR #611 merged `1c1c191b396a`）：** DP-SOP-3 GitHub Actions
> context-blind review 已落地为显式触发 workflow + repo script + typed PR comment；merge-gate /
> request-review 消费 exact HEAD 与封板协议。未配置 Actions secret / variable 时 fail closed，
> 不产生真实 review；workflow / script 为 repo-level，不改 runtime 代码、无需 runtime deploy。
>
> **2026-12-24 对齐（F123，PR #613 merged `514b015f812b`，runtime bootSequence 316）：**
> 开发 SOP 外部项目化：新增只读
> `superagentteam.project.yaml`（schema `superagentteam/project-profile@v1`）+ 自动探测的
> `ProjectProfile` overlay，`develop-sop.yaml` 升 **v0.12.0**（仍 50 规则 = 49 `manual_only` +
> 1 `command_pattern`）。SAT 专属约定（Fxxx / `docs/features` / `BACKLOG.md` /
> `superagentteam-work` / `npm run worktree:new` / `UPSTREAM.md` / `KERNEL_GAPS.md`）在外部项目
> 由 overlay 标为 N/A 或按 profile 替换；overlay 只读、不向项目 repo 写文件，项目 `AGENTS.md`
> 与 profile 优先。

> **2026-12-26 对齐（F124，PR #616 merged `a9b69f720`）：** DP-SOP-3 cloud review loop 闭环 — repo CLI
> `npm run cloud-review:trigger -- --pr N` + `Cloud Review` check（success 仅表示已产出）+
> `(head, round)` typed comment；daemon parser 写 PR tracking `automationState.cloudReview`，
> `github_pr` wait 增 `cloud_review_result`；merge-gate 按 D2=B 消费（exact HEAD / coverage
> complete / verdict approved / round < 5 可满足独立 review 源；partial / 封板 / 不可用回本地
> 有状态 reviewer），round ≥ 5 机器封板。`checks.reviewApproved` 仍只由 F108 本地 verdict 写入。
>
> **2026-12-27 对齐（F123.2 已合入并部署，PR #620/#621/#622，runtime `b8f196f1a` bootSequence 320）：** operator 2026-12-26 重新定调：外部项目与 SAT
> 对等，默认写入治理与文档。ProjectProfile 默认 `artifacts.model=sat-feature-index`（`external/none`
> 仅显式 opt-out）；active SOP 绑定 / 首次 dispatch 自动幂等 bootstrap（`superagentteam.project.yaml`、
> `AGENTS.md` managed block、`BACKLOG.md`、`docs/features/TEMPLATE.md`、`docs/plans/README.md`、
> `docs/lessons/README.md`、`docs/sop/develop-sop.md`）；项目身份来自 git 逻辑 repo + 子路径
> （worktree 共享 / monorepo 子目录分离）；记忆按项目隔离：安装自身项目沿用 `dataDir/memory.db`，
> 外部项目使用 `dataDir/projects/<projectId>/memory.db`；记忆索引根 home=installationRoot 当前
> checkout、外部=主 checkout（`logicalRoot`）；`develop-sop.yaml` 升 **v0.13.0**（规则分布不变）。
>
> **本文回答什么。** SOP 定义模型、三层 skill 架构、SOP 绑定与隔离、daemon /
> worker 运行时接入、版本 / 迁移 / 评估。**不回答**某个具体 skill 的正文怎么写；
> 那属于后续 skill 迁移与内容 review。
>
> **真相源边界。** 当前 `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP /
> 迁移源；SAT 后续加载的 SOP 统一放 `docs/sop/*.md`（开发 SOP 目标
> `docs/sop/develop-sop.md`）。本文提出未来 `sop-definitions/*.yaml` 成为
> 机器真相、`docs/sop/develop-sop.md` 成为 SAT 人类叙事 / 摘要。F089.1 落地后，
> `sop-definitions/develop-sop.yaml` 即机器真相；`docs/SOP.md` 保持 Clowder
> 迁移源身份，不再是 SAT 运行时真相。

## 0. 结论先行

1. **SOP 是领域工作流定义，不是单个阶段。** 第一份 SOP 是 `development`；
   它本身覆盖代码开发、代码 review、需求验收、合入与 close。未来其他 SOP 是
   别的领域工作流（例如小说撰写，尚不确定），不是把 review / release / docs /
   research 各自拆成一个 SOP。
2. **三层 skill 架构。** `L0 宪章`（始终在 system prompt）→ `基础协作 skill`
   （所有 SOP 共用，始终可用）→ `SOP 专属 skill`（按 thread 绑定 +
   agent SOP role 加载）→ `任务临时 skill`（thread 级显式附加，最低优先级）。
   规则优先级：`L0 > base > SOP > task`。
3. **绑定分两层：agent-first + thread 显式绑定。** `AgentConfig.sopDefinitionId`
   + `roleId` 决定 agent 属于哪个 SOP、承担哪个 role；thread 显式绑定决定本轮注入哪份 `sop.md`
   与哪些 SOP skill。Thread 是 A2A 执行聚合根；feature / project / task 是
   工作作用域，不是执行上下文。未绑定 thread 只加载 base 层，不隐式套用开发
   SOP。v1 一个 thread 只有一个 active SOP；跨领域工作新开 thread。
4. **版本 pin。** Thread 绑定 `sopId@version@revision`；每轮记录 skill plan 与
   skill 内容 hash。默认 pin 定义 + 观测 skill hash；strict 内容 pin 作为高保障
   SOP 的 opt-in，不在 v1 强制。
5. **复用现有 catalog。** 不新建第二套 skill registry；在
   `packages/superagentteam-skills/manifest.yaml` 增加 `layer` / `sops` /
   `load` 元数据，复用现有 path containment、frontmatter、secret scan 与
   `next` 校验。
6. **运行时只走显式 allowlist。** daemon 解析 skill plan 后把显式路径交给
   pi worker；worker 保持 `--no-skills`，不做 HOME / 目录发现。工具权限仍由
   `InvocationCredential.allowedTools` 决定；skill 不能注册工具、不能放宽权限。
7. **Agent 先绑 SOP。** `AgentConfig.sopDefinitionId + roleId` 是主绑定；开发 SOP
   四角色是架构师 / 编码 / 检视 / 验收。无绑定 agent 只用 base +
   平台能力；thread 显式绑定 SOP，system prompt 才注入对应 `sop.md`；
   `operator` 是 human-only 平台硬门；`roleDescription` 只是 role 之上的 agent
   overlay，不能授予 gate 或工具权限。
8. **渐进迁移。** P0 设计（本文件）→ P1 机器定义 + 校验 → P2 base skill +
   catalog 分层 → P3 agent binding + worker 注入 + trace → P4 dogfood +
   eval + close。不搞大爆炸。

## 1. 现状与缺口

### 1.1 SuperAgentTeam 当前真相

> 2026-12-21 审计口径（F111）：下表描述当前代码事实；历史设计时缺口见 §1.3。

| 面 | 当前状态 | 证据 |
|---|---|---|
| SOP 文本 | `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP / 迁移源；SAT 人类叙事是 `docs/sop/develop-sop.md`；机器真相是 `sop-definitions/develop-sop.yaml`（v0.13.0：4 roles / 6 stages / 6 gates / 50 rules；F123.2 默认项目局部 Fxxx / BACKLOG / docs，pi-downstream 才套 kernel/upstream 规则） | `docs/SOP.md`、`docs/sop/develop-sop.md`、`sop-definitions/develop-sop.yaml` |
| SOP 机器定义 | `sop-definitions/develop-sop.yaml` 由 `scripts/superagentteam/sop-definitions-lib.mjs` 校验，生成 `packages/superagentteam-shared/src/types/sop-definition.generated.ts`（`SOP_DEFINITIONS_BY_ID`，含每规则 `rules` 投影）；`check:sop-definitions` / `gen:sop-definitions` 纳入 npm；50 条规则分布为 **49 `manual_only` / 1 `command_pattern` / 0 changed_files / 0 git_state / 0 path_exists** | `sop-definitions/develop-sop.yaml`、`scripts/superagentteam/check-sop-definitions.mjs`、`packages/superagentteam-shared/src/types/sop-definition.generated.ts` |
| SOP 规则求值 | F121 窄求值（PR #609 merged `f4182885215f`，runtime bootSequence 314）：`StoredToolEvent.isError` + 最近 200 条 thread 消息的 bash/powershell 命令 trace；`quality-evidence` 在 `get_workflow_sop.ruleEvaluation` 返回 `pass` / `violation` / `unknown`（advisory，不阻断 gate）；其余 49 条保持人工 | `domains/sop-platform/sop-rule-eval.ts`、`domains/a2a/tools/tool-service.ts`、`domains/streaming/sink.ts` |
| 项目 overlay / 默认治理 | F123.2：解析项目根 `superagentteam.project.yaml`（schema `superagentteam/project-profile@v1`）+ 自动探测 artifacts / commands / worktree / vcs / review；active SOP 绑定 / 首次 dispatch 时默认幂等 bootstrap 治理与 docs（`AGENTS.md` managed block、`BACKLOG.md`、docs 模板）；active SOP 时作为 `project-overlay` 段注入 turn prompt（T14），并随 `get_workflow_sop.projectProfile` 返回；`bootstrap.mode off|manual` / `artifacts.model external|none` 为显式退出 | `domains/sop-platform/project-profile.ts`、`domains/sop-platform/project-bootstrap.ts`、`domains/sop-platform/sop-turn-plan.ts`、`domains/turn-context/hooks.ts`、`domains/a2a/tools/tool-service.ts` |
| 项目记忆 / 隔离 | F123.2：稳定 projectId（git 逻辑身份 + 子路径；linked worktree 共享、monorepo 子目录分离、同路径换 repo 不复用）；安装自身项目沿用 `dataDir/memory.db`，外部项目 `dataDir/projects/<projectId>/memory.db`；记忆索引根 home=installationRoot checkout、外部=主 checkout（`logicalRoot`）；A2A memory 工具 / T11 cues / API `?projectPath=` / CLI `--project-path` 按项目解析；message / session 索引按项目 thread 过滤 | `domains/workspace/project-identity.ts`、`memory/project-scope.ts`、`memory/tools.ts`、`memory/indexer.ts`、`memory/refresh.ts`、`cli/memory.ts`、`api/routes/memory.ts` |
| skill catalog | `packages/superagentteam-skills` 有 manifest + 校验器；当前 shipped catalog 为 41 skills（20 base + 21 development SOP；F105 新增 `superagentteam-task`，F119 迁移 8 个开发相关 skill 并把通用方法论升 base，F128 再把 8 个开发/方法论 skill 移回 development SOP、`writing-skills` 保留 base，F152 新增 base `superagentteam-playwright`） | `packages/superagentteam-skills/manifest.yaml`、`src/catalog.ts` |
| worker skill 注入 | A2A worker 以 `--no-skills` 启动；daemon 的 `sop-turn-plan` 生成显式 `--skill` 路径（base 在前，SOP 在后），由 turn-context pipeline 传给 worker；每轮记录 `SopTurnTrace` | `domains/sop-platform/sop-turn-plan.ts`、`domains/turn-context/pipeline.ts`、`domains/workers/pi-spawn.ts` |
| worker tool loadout | F128：38 A2A tools 分 base（30）/ development SOP（8）；worker 以 `--tools` 精确白名单启动（4 pi 内置 + base A2A + `create_rich_block`；SOP 绑定时再加 SOP tools），credential `allowedTools` 与 loadout 同源，pool 在 loadout 变化时回收 worker；`promptGuidelines` 按 tool 拆分，未加载工具的 rules 条目不出现 | `domains/a2a/tools/tool-surface.ts`、`domains/workers/tool-loadout.ts`、`domains/workers/pool.ts`、`domains/workers/pi-spawn.ts`、`domains/execution/turn.ts` |
| pi-adapter | `resource-loader` 支持 `additionalSkillPaths`；`createAgentSessionWithL0` 支持 `curatedSkillPaths` | `resource-loader.ts`、`session.ts` |
| L0 / system prompt | F091/F093 在 daemon 侧构建 per-session L0 与 turn-context prompt plan，通过 worker `--append-system-prompt` 注入；F128 起 L0 为中文（身份 / A2A 协作 / 治理 / 角色边界），tool 用法归 per-tool guidelines；pi-adapter 的 `compileL0` 不是当前 A2A daemon 主路径 | `domains/system-prompt/builder.ts`、`domains/turn-context/pipeline.ts`、`domains/workers/pi-spawn.ts` |
| SOP 运行时状态 | thread-first v1 不恢复 `workflow_sops` / `backlog_items` 状态机；thread `sopBinding` 保存 `sopId@version@revision`、role assignments 与轻量 `bulletin` 告示牌（不是 WorkflowSop）；每轮 trace 落 `turn_executions.sop_trace_json` | `domains/threads/store.ts`、`domains/sop-platform/sop-turn-plan.ts`、`docs/reuse/sop-bulletin.md` |
| SOP 观测 | F111：`/api/thread-trajectory` 与 `/api/invocation-trajectory` 暴露 `TrajectoryAgentSummary.sopTrace`；Hub `TrajectoryPane` 展示 SOP 摘要与审计块；`sop.binding_resolved` / `sop.plan_resolved` / `sop.plan_invalid` / `sop.drift_detected` / `sop.rebound` 经既有 `A2ALog` 写入本地 JSONL 日志；`check:sop-doc-sync` 校验叙事 stage/gate/skill 引用 | `domains/trajectory/project.ts`、`components/workspace/TrajectoryPane.tsx`、`domains/a2a/routing/route.ts`、`api/routes/threads.ts`、`scripts/superagentteam/check-sop-doc-sync.mjs` |
| A2A 底座 | thread / invocation / queue / turn / worker / credential / scheduler / hold 已 durable | `0005`、`0019` |

**结论：** SAT 已经具备 thread-first 执行底座、development SOP 机器定义 / 绑定 /
注入 / 观测、1 条 command-evidence advisory 求值、project overlay、默认项目治理写入、
项目级记忆隔离和 41-skill catalog（20 base + 21 SOP）。当前主要缺口是完整 predicate
evaluator / 复放 trace、v0.13.0 dogfood / compliance eval、
以及 F089 / F093 close 双门，而不是基础执行链。

**历史输入边界：** F007（W4 SOP gates）已 moved 到
`docs/legacy/task-first/F007-w4-sop-gates.md`；它的 SOP gate 语义只作历史
输入，不作为 thread-first runtime 基线。本设计不恢复 task-first 的
`backlog_items` / `workflow_sops` / custody 坐标。

### 1.2 Clowder 参考形状

Clowder 的开发 SOP 由四层组成：

1. **机器定义**：`sop-definitions/development.yaml`（top-level YAML 进入
   runtime codegen）；stage 是告示牌 lane，不是强制串行流水线；每条 hard rule /
   pitfall 有 `severity` + `predicate`（`manual_only` / `command_pattern` /
   `changed_files_require_command` / `git_state_predicate` / `handle_check` 等）。
2. **生成类型**：`packages/shared/src/types/sop-definition.generated.ts`，由
   `pnpm gen:sop-definitions` 生成，`check:sop-definitions` 拒绝漂移。
3. **人类叙事**：Clowder 的 `docs/SOP.md` 解释风险车道、review、merge gate、
   例外路径；SAT 迁移适配到 `docs/sop/develop-sop.md`，与机器定义冲突时先修
   机器源再同步叙事。
4. **skill 路由**：`cat-cafe-skills/manifest.yaml` 定义 category / triggers /
   not_for / output / next / sop_step；skill 内容由各 `SKILL.md` 承载。

Clowder 的隔离主要靠“文档 + 告示牌 + manifest 路由”，skill 是全局挂载的，
没有按 SOP 做运行时 skill 分层。SAT 要支持多团队 / 多 SOP，需要比 Clowder
更强的**运行时分层与绑定**；但可以复用它的定义模型、predicate 词汇、
codegen / check 思路和 must-survive 治理。

### 1.3 设计时缺口清单（F089 立项基线）

> 以下保留 2026-12-08 设计时的 G1–G8 缺口，作为演进历史；G1–G5/G7/G8 已由
> F089–F094 落地，G6 的观测面由 F111 补齐，剩余状态见
> `docs/features/F089/clowder-dev-sop-action-gap.md`。

| ID | 缺口 | 后果 |
|---|---|---|
| G1 | 没有当前可用的机器可读 SOP 定义 | legacy `sop-definitions/development.yaml` + `scripts/sop-definitions.mjs` 是 unwired 死代码；没有 check / runtime 消费；stage / skill / gate 只存在于文字，无法校验、无法观测 |
| G2 | 没有 base vs SOP 分层 | 开发 SOP 只能写进全局 base，未来 SOP 互相污染 |
| G3 | 没有 thread 级 SOP 绑定 | 无法回答“这个 thread 用哪个 SOP / 哪些 skill” |
| G4 | 没有 skill plan 解析与注入 | worker 只拿到 rich-messaging；curated catalog 未接入 |
| G5 | 没有隔离矩阵 | 状态 / 上下文 / 记忆 / 产物 / 工具 / gate 边界不清 |
| G6 | 没有 SOP 级观测与评测 | 无法证明用了哪个 SOP / skill，也无法发现漂移 |
| G7 | 角色定义 / role prompt 没有运行时落点 | `roleDescription` 只在 catalog / API；worker prompt 不含 SOP role；角色 workflow 只能靠全局 prompt |
| G8 | SOP assets 加载未定义 | 多 SOP 时 prompt 无法隔离、无法校验路径 / 版本 / 来源 |

## 2. 领域模型

### 2.1 概念与作用域

| 概念 | 定义 | 作用域 | 不是 |
|---|---|---|---|
| **SOP** | 一个领域工作流的完整定义，例如 `development` | 定义是 repo 级；agent 绑定 role；thread 显式绑定 SOP | 不是单个 stage，不是单个 skill |
| **Stage** | SOP 内的一个工作车道，例如 kickoff / impl / review / completion | SOP 定义内 | 不是必须串行经过的状态机 |
| **Gate** | 在某个 stage 上要求证据的检查点 | SOP 定义内 + 运行记录 | 不是权限系统；不能绕过授权 |
| **Skill** | 可复用的方法 / 检查 / 工具使用说明 | catalog（repo）级 | 不是权限载体，不能注册工具 |
| **Artifact** | 工作产物，例如 feature doc / PR / review verdict | feature / thread / repo | 不是 SOP 状态 |
| **Role** | SOP 内的能力槽位，例如 architect / coder / reviewer / acceptor | SOP 定义内 | 不是 AgentConfig 身份；有 `sopDefinitionId` 时 `roleId` 指向它 |

**开发 SOP 的范围（按 operator 2026-12-08 纠正）：** `development` 覆盖
代码开发、代码 review、需求验收、合入与 close。Review / acceptance 是
development 内的 stage，不是独立 SOP。

### 2.2 SOP definition schema v1

机器定义建议使用 `sop-definitions/<slug>.yaml`，schema 如下（示意）：

```yaml
schema: superagentteam/sop-definition@v1
id: development                # 机器 id；catalog sops / agent binding 用它
slug: develop-sop              # 文件 / 资产路径 key；docs/sop、sop-definitions、assets/sop-assets 用它
domain: engineering
label: Development SOP
description: >
  风险车道驱动的开发工作流。Stage 是告示牌车道，不是强制串行流水线。
version: 0.1.0
status: draft                  # draft | active | retired
extends: base-collaboration    # 必填；base 层不可被覆盖

roles:
  - id: architect
    description: 设计 / 架构 / 计划 / AC / 测试设计 / 设计真相
    agent_template:
      # AgentConfig.roleDescription 的默认 seed；不是 role base prompt
      roleDescription: 负责设计、架构、计划、AC、测试设计与设计真相。
      strengths: [architecture, design, planning, test design, e2e]
      restrictions: [不替代 coder 实现]
  - id: coder
    description: 实现 / 自检 / 修复 / merge 执行
    agent_template:
      roleDescription: 负责实现、自检、修复与 merge 执行。
      strengths: [implementation, testing, debugging]
      restrictions: [不审自己的变更]
  - id: reviewer
    description: 非作者代码检视
    constraints: [not_same_as_coder]
    agent_template:
      roleDescription: 独立验证变更；findings 带 severity + stance。
      strengths: [code review, security]
      restrictions: [不修改被审变更]
  - id: acceptor
    description: 需求验收与 feature close；coder / reviewer 提供 acceptance 证据
    constraints: [independent_from_coder]
    agent_template:
      roleDescription: 对照 AC 与约定的可验证结果完成验收与 feature close；收集 coder / reviewer 的 acceptance 证据。
      strengths: [acceptance, user journey, vision]
      restrictions: [不替代 coder 实现; 不替代 reviewer 检视]

platform_authorities:
  - id: operator
    description: human-only 硬门 / 愿景 / 不可逆操作
    human_only: true

artifacts:
  - id: feature_doc
    path: docs/features/Fxxx-*.md
  - id: backlog_row
    path: BACKLOG.md
  - id: review_verdict
  - id: acceptance_record

gates:
  - id: design_gate
    stage: kickoff
    evidence: [accepted_design, open_questions_resolved]
    authority: architect + operator
    evaluator: manual
  - id: quality_gate
    stage: quality_gate
    evidence: [command_runs, vision_coverage]
    authority: coder
    evaluator: manual + command_pattern
  - id: review_gate
    stage: review
    evidence: [non_author_verdict, exact_head, findings_with_stance]
    authority: reviewer
    evaluator: manual
  - id: merge_gate
    stage: merge
    evidence: [risk_axes, verification, review_or_fast_lane, truth_check]
    authority: coder
    operator_hard_gates: [third_party_pr, irreversible_git, close_feature, runtime_activation, credentials, external_release]
    evaluator: manual + command_pattern
  - id: acceptance_gate
    stage: completion
    evidence: [coder_evidence, reviewer_evidence, isolated_environment, agreed_verifiable_result]
    authority: acceptor
    evaluator: manual
  - id: completion_gate
    stage: completion
    evidence: [ac_evidence, backlog_truth, vision_guard]
    authority: acceptor
    evaluator: manual

stages:
  - id: kickoff
    label: 立项与设计门
    mode: lane                 # required | optional | lane
    required_roles: [architect]
    skills: [superagentteam-feat-lifecycle]
    artifacts: [feature_doc, backlog_row]
    gates: [design_gate]
    hard_rules:
      - id: kickoff-f-number
        text: 实现前分配 F 编号、创建 feature doc、添加 BACKLOG 行
        severity: blocker
        predicate:
          type: manual_only
          reason: F 编号与 feature doc 路径是动态的，v1 由 architect / reviewer 人工核对。
    pitfalls:
      - id: kickoff-unconfirmed-implementation
        text: 没有确认愿景 / 设计就直接开始实现
        severity: warn
        predicate:
          type: manual_only
          reason: 愿景确认是对话意图，v1 无可信机器事件。
```

**字段说明：**

| 字段 | 必填 | 说明 |
|---|---|---|
| `schema` | 是 | `superagentteam/sop-definition@v1`；未来 breaking change 升 v2 |
| `id` | 是 | 全局唯一；`development`、未来的 `novel-writing` 等 |
| `domain` | 是 | 领域标签；用于发现与展示，不参与权限 |
| `label` / `description` | 是 | 人类可读名称 / 摘要 |
| `version` | 是 | semver；内容语义变化必须升版本 |
| `status` | 是 | `draft` / `active` / `retired`；只有 `active` 可绑定 |
| `extends` | 是 | v1 固定 `base-collaboration`；SOP 不能覆盖 base |
| `roles[]` | 否 | 开发 SOP 四角色见 §2.7；其他 SOP 各自定义；agent 按 role 创建 / 绑定 |
| `lead_role` | 否 | F138 隐式路由的 SOP lead role：必须是 `roles[]` 中声明的 role id；缺省时兼容回退 `architect`（若声明）；无 lead role 的 SOP 跳过 lead 层 |
| `platform_authorities[]` | 否 | 平台角色（如 `operator`）；human-only 硬门，不计入 SOP 四角色 |
| `roles[].agent_template` | 否 | 创建匹配 agent 的预填模板：`roleDescription`（agent overlay 默认值）/ `strengths[]` / `restrictions[]` |
| `roles[].constraints[]` | 否 | 分离职责：`not_same_as_coder`、`independent_from_coder` 等 |
| `artifacts[]` | 否 | 产物类型；用于 stage 引用与观测 |
| `gates[]` | 否 | gate 注册表；stage 通过 id 引用 |
| `lanes[]` | 否 | 横切车道（docs / hotfix / kernel_gap / reuse / meta_risk 等）；描述触发与效果 |
| `stages[]` | 是 | 车道目录；至少一个 |
| `stage.mode` | 是 | `required`（必须处置）/ `optional`（可选）/ `lane`（按风险触发） |
| `stage.description` | 否 | 该 stage 的意图与边界 |
| `stage.required_roles[]` | 否 | 该 stage 需要哪些 SOP role；由 participant 的 SOP binding 覆盖；缺失时 fail closed |
| `stage.skills[]` | 否 | 该 stage 建议加载的 SOP 专属 skill；v1 只做指引，不做过滤 |
| `stage.hard_rules[]` | 否 | 必须遵守的规则；`severity` + `predicate` |
| `stage.pitfalls[]` | 否 | 常见错误；可阻断或提醒 |
| `rule.owner` | 否 | 可选；缺省由 `stage.required_roles` + `gate.authority` 决定责任 |
| `rule.predicate` | 是 | 机器 / 人工判定方式；见 §2.3 |
| `gate.must_survive` | 否 | 引用冻结矩阵的 must-survive ID；非作者 review 逐条确认 |
| `gate.operator_hard_gates` | 否 | 该 gate 下需要 operator 授权的硬门；routine merge 不默认触发 |

### 2.3 Predicate 词汇

2026-12-24 F121 代码审计口径：`develop-sop.yaml` 50 条规则收敛为
**49 `manual_only` / 1 `command_pattern`（`quality-evidence`）**；changed-files / git-state
规则数归零。运行期只实现了 `command_pattern` 的窄求值：输入是 `get_workflow_sop` 现有
最近 200 条 thread 消息中的 bash/powershell `toolEvents`（再截留最后 200 条命令），输出经
`ruleEvaluation` 作为 advisory 读模型，不阻断 gate。schema 仍保留其他 predicate 词汇，但
未实现的 predicate 运行期一律返回 `unknown`，绝不静默 pass。

| predicate | 当前状态 | 设计用途 / 边界 |
|---|---|---|
| `manual_only` | 实现（人工 / review） | 语义判断；必须写清 reason，不能假装机器已验 |
| `command_pattern` | F121 窄求值（仅 `quality-evidence` 使用） | 成功匹配 `isError === false` → `pass`；匹配失败或有命令但无匹配 → `violation`；无命令 / 匹配缺 `isError` → `unknown`；结果 advisory |
| `changed_files_require_command` | 仅编译期 schema 校验；当前规则数为 0 | 未来需要 changedFiles trace；未实现前运行期返回 `unknown` |
| `git_state_predicate` | 仅编译期 schema 校验；当前规则数为 0；`checks` 只识别 `ahead_zero` / `behind_zero` / `clean_worktree` | 未来需要 gitState trace；未实现前运行期返回 `unknown` |
| `path_exists` | 仅编译期 schema 校验；当前规则数为 0 | 计划检查 feature doc / BACKLOG / artifact 是否存在；当前不得当机器 pass |
| `command_sequence` | 设计保留 | 未来做事故模式检查 |
| `env_check` / `handle_check` / `sha_dedup` | 设计保留 | 未来做环境 / 角色 / SHA 去重检查 |
| `design_gate_evidence` | 设计保留 | 未来做 consumer delta 检查 |

**诚实原则：** 机器没实现的规则必须按人工规则执行；YAML 里出现 predicate
不等于已有机器 gate。当前只有 `quality-evidence` 有 advisory 命令证据求值；
完整 10 类 predicate evaluator、changedFiles / gitState / env / handles / diff trace
与 v0.13.0 compliance eval 仍未实现；未实现 predicate 不得静默当 pass，也不得在
compliance 报告里计为自动通过。

### 2.4 机器真相 vs 人类叙事

| 层 | 载体 | 真相级别 | 维护方式 |
|---|---|---|---|
| 机器定义 | `sop-definitions/*.yaml` | stage / skill / gate / rule 的单一机器真相 | 手写 + `check:sop-definitions` |
| 生成类型 | `packages/superagentteam-shared/src/types/sop-definition.generated.ts` | 从机器定义生成，不手改 | `gen:sop-definitions`；`check:sop-definitions` 拒绝漂移 |
| 人类叙事 | `docs/sop/develop-sop.md`（SAT 目标；迁移源 `docs/SOP.md`） | 解释“为什么 / 怎么判断”，不定义 id 集合 | 与机器定义同步；`check:sop-doc-sync` 做结构性 drift 检查 |
| 项目事实 | `AGENTS.md` / `docs/plans/` / `superagentteam.project.yaml` | 项目命令、分支、环境、约束；SAT-governed 项目的 artifact / worktree / review 约定 | 项目维护；只覆盖项目事实；`superagentteam.project.yaml`（F123.2）由 runtime 在 active SOP 绑定时默认幂等生成，读取时作为 profile 覆盖；`AGENTS.md` 用户正文不被覆盖，managed block 由 bootstrap 维护 |

**迁移后的规则：**

- stage id、skill 引用、gate 引用、rule id 以 YAML 为准。
- `docs/sop/develop-sop.md` 保留 SAT 叙事、例子、判断方法；不重复定义 id 集合。
- `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP / 迁移源，不直接作为 SAT
  运行真相。
- `check:sop-definitions` 校验 YAML；`check:sop-doc-sync`（F111 已实现，纳入
  `npm run check`）校验 `docs/sop/develop-sop.md` 覆盖 YAML 的 stage、引用的
  gate 已定义、`superagentteam-*` skill token 存在于 catalog。它只防结构性
  drift，语义一致性仍由 review / quality gate 负责。
- `AGENTS.md` 仍是项目事实的最高优先级；但安全 / 身份 / review / 不可逆边界
  不允许因项目规则放宽。

**F123.2 项目对等 + 默认治理 + 项目记忆（已合入并部署：PR #620/#621/#622，runtime `b8f196f1a` boot 320）：**
`resolveProjectProfile(projectPath)` 在每次 turn plan / `get_workflow_sop` 请求时读取项目根：

- 自动探测：默认 `artifacts.model=sat-feature-index`（项目局部 Fxxx / `BACKLOG.md` /
  `docs/features` / `docs/plans`）；`external` / `none` 仅由 profile 显式 opt-out。`project.kind`
  探测：`pi-monorepo` / `SUPERAGENTTEAM.md` → `sat`，`UPSTREAM.md` + `KERNEL_GAPS.md` →
  `pi-downstream`，其他 → `general`；从 `package.json` / lockfile 探测 `packageManager` 与
  `test` / `check` / `build` 命令；从 `scripts/superagentteam/worktree.mjs` + `worktree:new`
  探测 SAT worktree CLI，其次 `.git` → `git-worktree`；从 `package.json.repository` + git 推测
  VCS / default branch / protected branches。
- 显式覆盖：`superagentteam.project.yaml`（schema `superagentteam/project-profile@v1`）
  可部分覆盖 `project` / `artifacts` / `commands` / `worktree` / `vcs` / `review` / `bootstrap` /
  `memory`。非法 schema / 字段或越界路径（symlink 逃逸）回退 auto 并把原因写入 `warnings`，
  不执行其中内容。`worktree.mode` 切换且无显式 command 时按新模式重置 command；`external` /
  `none` 清空 `featureDocGlob` / `backlogFile`，但不清 git 分支事实。
- 默认写入：active SOP 绑定 / 首次 dispatch 时 `ensureProjectGovernance` 幂等生成
  `superagentteam.project.yaml`、`AGENTS.md`（managed block，不覆盖用户正文）、`BACKLOG.md`、
  `docs/features/TEMPLATE.md`、`docs/plans/README.md`、`docs/lessons/README.md`、
  `docs/sop/develop-sop.md`。已有文件 skip-only；`bootstrap.mode: auto|manual|off`、dry-run、
  写入失败回滚；symlink 目标 / 目录越界拒绝写入；SAT 自身（`project.kind=sat`）跳过。
- 项目身份与记忆隔离：`resolveProjectIdentity` 以 git 逻辑 repo（remote / root commit / common dir）
  + 子路径生成 `projectId`；linked worktree 共享、monorepo 子目录独立、同路径换 repo 不复用。
  安装自身项目沿用 `dataDir/memory.db`（保留既有 F109 数据与 Hub 记忆页连续性），外部项目使用
  `dataDir/projects/<projectId>/memory.db`；记忆索引根：home 项目取 `installationRoot` 当前
  checkout（避免 runtime linked worktree 索引到陈旧主 checkout），外部项目取主 checkout
  （`logicalRoot`），保证每个项目 DB 单 workspace、anchor 不冲突；message / session source 按项目
  thread 过滤；A2A
  memory 工具 / T11 cues / API `?projectPath=` / CLI `--project-path` 均按当前项目解析；跨项目
  anchor 读不到；`ProjectMemoryRefreshManager` 按项目独立 refresh。
- 消费面：active SOP 时 `sop-turn-plan` 注入 `project-overlay` 段（T14，位于 bulletin 与
  narrative 之间）；`get_workflow_sop` 返回 additive `projectProfile`；不改 gate / checks /
  权限 / DB schema。项目 `AGENTS.md` 与安全 / 身份 / review / 不可逆边界仍优先且不放宽。

### 2.5 编译期校验规则

一个 SOP 定义只有同时满足以下条件才允许进入 catalog / runtime：

1. YAML schema 合法；未知 key 报错。
2. `id` 全局唯一；`version` 是合法 semver；`status=active` 才能被绑定。
3. `extends` 必须是 `base-collaboration`；v1 不允许 SOP 继承 SOP。
4. stage id 唯一；至少一个 stage；`mode` 合法。
5. stage 引用的 skill 必须存在于 catalog；base skill 必须存在于 base 层。
6. stage 引用的 artifact / gate 必须在顶层注册表中存在。
7. rule id 全局唯一；`severity` ∈ `blocker|warn|info`；predicate 类型合法。
8. 不允许引用不存在的 `next` / gate / artifact。
9. 禁止 secret-shaped 内容（复用 catalog 的 secret scan）。

> **Secret scan source（F089.2）：** standalone `.mjs` validator 目前在
> `scripts/superagentteam/sop-definitions-lib.mjs` 保留一份与
> `packages/superagentteam-skills/src/catalog.ts` 同步的 `SECRET_PATTERNS`；
> `scripts/superagentteam/sop-definitions.test.mjs` 用 drift-guard 断言 label / pattern 一致。
> 等包边界允许时再抽成共享模块。
10. 规范化后计算 `revision = sha256(canonical_json)`；同内容必须同 revision。
11. role id 唯一；`lead_role` 与 `stage.required_roles[]` 必须引用存在的 role；
    `roles[].agent_template` 字段合法；`platform_authorities` 必须包含
    human-only `operator`。
12. `roles[].constraints[]` 只允许已定义约束（`not_same_as_coder` /
    `independent_from_coder` 等）；未知约束报错。

### 2.6 角色映射（AgentConfig vs SOP roles）

> **2026-12-10 revision（supersedes this section）：** operator 修正了模型：
> agent 先绑定 SOP；agent 可以不选 SOP、只用平台通用能力；thread 是否绑定
> SOP 待讨论；开发 SOP 角色应为架构师 / 编码 / 检视 / 测试 / 验收五个。
> 当前模型见 §2.7；本节保留为 2026-12-09 草案，便于追溯，不作为实现基线。
> **2026-12-13 update：** `sopRoleBindings[]` 已收敛为
> `AgentConfig.sopDefinitionId + roleId`；下方历史条目保留原样，不复用。
> **历史区，勿复用：** 下方 `sopRoleBindings`、owner/author/verifier/vision
> 五角色示例表均已被 §2.7 / §2.8 取代；F089.3 实现只看 §2.7 / §2.8。

**先分清四层，不能混用：**

| 层 | 载体 | 回答什么 | 不是什么 |
|---|---|---|---|
| Agent identity | `AgentConfig` | 这个 agent 是谁、模型 / 账号 / 能力标签 | 不是 SOP 责任 |
| Agent workflow key | `AgentConfig.roleId` | 共享 workflow 触发段的分组 key | **不是 SOP role**；不授予 gate / 工具 |
| SOP role slot | `SOP definition.roles[]` | 这类工作需要哪些责任（owner / author / reviewer / …） | 不是 agent 身份 |
| Turn actor | `TurnExecution` + `SopTurnTrace.actingRole` | 这一轮谁在扮演哪个 SOP role | 不是永久身份 |

**目标模型（operator 2026-12-09 确认）：** SOP role 是 first-class。
agent 按 SOP role **创建 / 绑定**；每个 stage 声明 `required_roles`，由对应
role 的 agent 执行。当前 A / B / C / D 只是 V1 测试成员，不是目标模型；
不要把测试成员写进 SOP。

```text
SOP definition.roles[].agent_template
  → operator 创建 / 配置 agent（account / model / 名称）
  → AgentConfig.sopRoleBindings += {sopDefinitionId, roleId}
  → thread binding roleAssignments 从已绑定该 role 的 agent 中选人
  → stage required_roles 校验；缺 role → sop_role_unfilled + 候选列表
  → TurnExecution.actingRole = 该 agent 在本轮承担的 SOP role
```

**当前真相：**

- `AgentConfig.roleId` 目前只是 config 字段；v1 没有 workflow-triggers
  loader，也没有 runtime SOP role 解析。路由仍靠 thread participants +
  typed targets。
- UI 新建 agent 时 `roleId` 默认 `worker`；因此不能把 `roleId` 当 SOP role
  用，否则所有 agent 都会变成同一个角色。
- `0008-agent-config.md` §4 明确：`roleId` 是 workflow 分组 key，不是旧
  execution role。SOP role 必须另建映射。
- 当前 A / B / C / D 是 V1 测试成员，没有 `sopRoleBindings`；它们可以被
  临时 assignment 用于测试，但产品目标是为 owner / author / reviewer /
  vision_guardian 等 role 创建匹配的 agent。

**映射规则：**

1. `AgentConfig.roleId` 只是 **hint / default**；它不能单独授予 gate
   authority、工具权限或 review 资格。
2. **Gate-bearing roles 必须显式 assignment**，不能靠 roleId 自动推断：
   - `operator`：只能是 human operator，不能指派给 agent。
   - `owner`：thread / feature 的显式责任人（agent 或 human）。
   - `author`：从实际产生变更的 `TurnExecution` / PR 作者派生，不读 roleId；
     `roleAssignments.author` 是默认执行者，gate 检查 actual author 与
     assignment / `sopRoleBindings` 一致。
   - `reviewer`：显式指派的非作者 agent；必须与 author 不同个体 / session。
   - `vision_guardian`：close 时显式指派的独立 agent。
   - `merge_owner`：显式指派（见 D6）；不能由作者自封。
3. Role assignment 只能引用 thread participants（或 operator）；A2A 路由仍按
   agent id，role assignment 只增加责任 / gate 资格，不改变路由语义。
4. 需要 gate-bearing role 但未 assignment / 有歧义时，**fail closed**：
   停在当前 stage，请 owner / operator 指派；不能按 roleId 静默挑一个 agent。
5. Gate evaluator 检查 `actingRole` + agent identity；`roleId` 只用于候选
   过滤 / 默认建议，不作为批准依据。
6. `AgentConfig` 增加 optional `sopRoleBindings: [{sopDefinitionId, roleId}]`：
   表示这个 agent 是按哪个 SOP role 创建 / 配置的。它不改变 `roleId` 的
   workflow 分组语义，也不授予工具权限。
7. `stage.required_roles[]` 声明该 stage 需要哪些 role；daemon 在执行前校验
   这些 role 已在 thread 绑定中 assignment，且被指派的 agent 有对应
   `sopRoleBindings`。缺失时返回 `sop_role_unfilled`，并列出该 role 的候选
   agent，不静默用 `roleId` 匹配。
8. `roles[].agent_template` 提供创建匹配 agent 的模板：`roleDescription`、
   `strengths[]`、`restrictions[]`。operator 仍选择 account / model /
   displayName；模板只是预填，不是权限。
9. `roles[].human_only` / `allow_human` 声明哪些 role 只能由人承担：
   `operator` 必须 `human_only: true`；`merge_owner` 是否允许 human 由 D6
   决定；author / reviewer / vision_guardian 默认 agent。

**执行边界：** `required_roles` 是执行准入，不是自动状态机。v1 不自动唤醒
下一 stage 的 role agent；下一棒仍由 owner / current agent 显式 A2A 触发。
自动 role-based handoff 是 v2。v1 一个 role 对应一个 agent；同一 role 的
多 agent 候选放 v2（由 **F092** 实现：thread 只钉主架构师，coder/reviewer/
acceptor 从 catalog 候选池按规则动态选；见 `docs/features/F092-multi-agent-sop-roles.md`）。

**绑定对象扩展：**

```ts
interface AgentSopRoleBinding {
  sopDefinitionId: string;
  roleId: string;
}

interface SopRoleAssignments {
  /** roleId -> agent id, or "human:operator" */
  [roleId: string]: string;
}

interface ThreadSopBinding {
  threadId: string;
  sopDefinitionId: string;
  sopVersion: string;
  sopRevision: string;
  roleAssignments: SopRoleAssignments;
  boundAt: number;
  boundBy: string;
  status: "active" | "detached";
  rebindReason?: string;
}
```

`AgentConfig` 的目标扩展（F089.3 实现时更新 0008）：

```ts
interface AgentConfig {
  // ... existing fields ...
  sopRoleBindings?: AgentSopRoleBinding[];
}
```

**开发 SOP 目标示例：** 为开发 SOP 创建 role-matched agents：

> **历史示例（勿抄）：** 下表是 2026-12-09 的五角色草案；当前是四角色 +
> `sopDefinitionId + roleId`，不存在 `sopRoleBindings` 数组。

| agent | `sopRoleBindings` | 说明 |
|---|---|---|
| `owner-agent` | `[{development, owner}]` | feature 责任 / 真相同步 |
| `author-agent` | `[{development, author}]` | 实现 / 自检 |
| `verifier-agent` | `[{development, verifier}]` | 独立验收验证 |
| `reviewer-agent` | `[{development, reviewer}]` | 非作者独立 review |
| `vision-agent` | `[{development, vision_guardian}]` | close 时独立守护 |

thread 绑定把 role assignment 指向这些 agent，例如
`{owner: owner-agent, author: author-agent, reviewer: reviewer-agent,
vision_guardian: vision-agent, merge_owner: "human:operator"（D6）}`；
`author` 仍从实际 `TurnExecution` / PR 作者派生，不由 assignment 代替。

| stage | 谁 acting | SOP role | 约束 |
|---|---|---|---|
| kickoff | owner-agent | owner | operator 拍方向 / 不可逆边界 |
| impl | author-agent | author | 从 author-agent 的 TurnExecution 派生 |
| quality_gate | author-agent | author | 作者自检 |
| review | reviewer-agent | reviewer | reviewer-agent ≠ author-agent；独立 session |
| merge | merge_owner（D6） | merge_owner | operator 守硬门 |
| acceptance | owner-agent + verifier-agent | owner + verifier | 真实入口 / 隔离环境；operator 验收 |
| completion | owner-agent + vision-agent | owner + vision_guardian | vision-agent 独立于 author-agent |

**一句话：** `roleId` 是 workflow 分组提示；`sopRoleBindings` 是 agent 被
创建来承担哪个 SOP role；`roleAssignments` 是 thread 上谁实际承担；`actingRole`
是这一轮谁在做什么。四者不能互相替代，更不能替代权限。

### 2.7 Agent-first SOP binding（2026-12-10 current model）

> **Status: current draft.** Supersedes §2.6. The primary binding unit is the
> agent, not the thread.

#### 2.7.1 四层模型

| 层 | 载体 | 回答什么 | 不是什么 |
|---|---|---|---|
| Agent identity | `AgentConfig` | 这个 agent 是谁、模型 / 账号 / 能力标签 | 不是 SOP 责任 |
| Agent SOP binding | `AgentConfig.sopDefinitionId + roleId` | agent 属于哪个 SOP、承担哪个 role；`sopDefinitionId` 空 = generic | 不是永久权限 |
| Thread SOP binding | `ThreadSopBinding`（显式） | 这个 thread 注入哪份 `sop.md` / 哪些 gate | 不是 agent role |
| Turn actor | `TurnExecution` + `SopTurnTrace.actingRole` | 这一轮谁在扮演哪个 SOP role | 不是永久身份 |

**Agent-first：**

- `AgentConfig.sopDefinitionId + roleId` 是主绑定。agent 创建时先选 SOP，
  再选该 SOP 的 role；`roleId` 必须匹配 `roles[].id`。
- 没有 `sopDefinitionId` 的 agent 是 **generic agent**：只加载 base 协作层 +
  平台能力（A2A / thread / hold / rich messaging），不获得任何 SOP 专属 skill。
- Thread 显式绑定 SOP；绑定后才注入对应 `sop.md`。未绑定 thread 只走 base。
- SOP-bound agent 必须加入绑定同一 SOP 的 thread；不匹配 →
  `sop_thread_binding_mismatch`。generic agent 可加入任何 thread，但不占
  SOP gate role。
- 同一 thread 不混多个 SOP；跨 SOP 协作新开 thread（v2 `sop.import`）。

#### 2.7.2 开发 SOP 的四个角色

| role | label | 责任 | 主要 stage |
|---|---|---|---|
| `architect` | 架构师 | 设计、架构、计划、AC、测试设计与设计真相；为行为 / 前端 / API / 集成面规划 E2E / 集成验证 | kickoff / completion（设计真相输入） |
| `coder` | 编码 | 实现、自检、修复、merge 执行 | impl / quality_gate / review（被审作者）/ merge |
| `reviewer` | 检视 | 非作者代码检视，可自行运行测试；severity + stance | review |
| `acceptor` | 验收 | 需求验收与 feature close；收集 coder / reviewer acceptance 证据 | completion（唯一 accountable） |

**平台角色，不占开发 SOP 四角色：**

- `operator`：human-only 硬门、愿景、不可逆操作、跨角色僵局。
- `merge`：平台 hard gate，由 coder / merge owner 执行合入；operator 只在
  硬门触发，不是第六个
  SOP role。若 D6 选择 architect / operator 执行 merge，再调整。

#### 2.7.3 Stage → required_roles（建议）

| stage | required_roles | acting / 说明 |
|---|---|---|
| kickoff | architect | architect 立项与设计 |
| impl | coder | coder 实现 |
| quality_gate | coder | coder 自检（Clowder quality-gate 语义） |
| review | reviewer | reviewer 检视并可自行运行测试；coder 是被审作者 |
| merge | coder | coder / merge owner 执行；operator 只在硬门触发 |
| completion | acceptor | acceptor 负责 feature close；coder / reviewer 提供 acceptance 证据 |

**职责澄清：**

- `fresh_context` 不是 stage：Clowder 也标 optional；它是 author-triggered
  finding generator，不是 approval，也没有稳定效果证据。SAT 保留
  `fresh-context-review` skill / lane，可选使用，不占 stage。
- `quality_gate` 是 **coder 自检**（Clowder quality-gate 语义）；coder 和
  reviewer 都可以跑测试，不需要单独的 tester 角色。
- `review` 由 **reviewer** 执行：代码检视 + 自行跑测试；**coder 是被审作者，
  不是 co-reviewer**。
- **tester 暂不需要**：coder / reviewer 承担测试；acceptor 负责验收。
- `merge` 由 **coder / merge owner** 执行；operator 只在硬门触发（第三方 PR、
  不可逆 Git、close feature、runtime 激活、凭证、外部发布），不是每次合入都
  需要 operator。
- `completion` 是 **feature close**（AC 证据、BACKLOG / feature truth、
  user-visible 披露、独立愿景守护、closeout），由 **acceptor 唯一负责**；
  coder / reviewer 提供 acceptance 证据；独立守护从 roster / operator 选，
  不新增角色。

**与 Clowder 对齐：** 保留 kickoff / impl / quality_gate / review / merge /
completion 6 个 stage；`fresh_context` 降为可选 skill / lane；`plan` 是
`writing-plans` skill / lane；`acceptance` 是 completion 内的 gate。
completion 在 merge 之后，因为它是 **feature close**：PR merged +
check:features + 独立守护 + AC/acceptance 证据；merge 是代码集成，不是 feature
完成。

#### 2.7.4 Agent 创建 / 绑定

```text
SOP definition.roles[].agent_template
  → operator 创建 / 配置 agent（account / model / name）
  → AgentConfig.sopDefinitionId = <sop-id>; AgentConfig.roleId = <role-id>
  → agent 进入该 SOP role 的候选池
  → thread 的 stage required_roles 从参与者中解析
  → 缺 role → sop_role_unfilled；多个候选 → 显式选择
```

- 一个 agent 在 v1 只绑定一个 SOP role；同一 role 多 agent 候选放 v2（F092）。
- Generic agent 也可以加入任何 thread，但只拿 base + platform 能力；不会因为
  thread 有 SOP 就自动获得 SOP skill。
- 有 `sopDefinitionId` 时，`roleId` 指向该 SOP 的 role；无 `sopDefinitionId`
  时，`roleId` 仍只是 generic workflow 分组 hint。两种情况都不授予 gate /
  工具权限。
- A / B / C / D 是 V1 测试成员，已退役；不要写进 SOP 或新测试基线。

#### 2.7.5 Skill plan / gate / 版本

> **Turn context assembly（F093.2 merged / F093.3 implemented）：** 一轮 prompt 的统一组装已由
> `domains/turn-context` 的 2-stage typed hook pipeline 产出（`TurnContextPlan` +
> per-hook trace + golden prompt）；hook 边界与 as-built 见
> `0023-turn-context-assembly.md`。本节继续描述 0022 的 SOP 计划语义，两者不互相替代。

- **System prompt / prompt plan**：F093 起 `L0` 是 per `(thread, agent)` session
  宪章（identity / handles + agent profile + active SOP role base prompt + 紧凑
  SOP invariants + lead architect / 显式 pins + governance / A2A），通过
  `--append-system-prompt` 注入；turn prompt 保留 thread 绑定的 `sop.md`
  叙事、stage bulletin、workflow hints + agent SOP role skill plan。未绑定
  thread 只有 L0 + base。
- **Roster（F093.3）**：L0 自 F093.1 起不含全量花名册；turn prompt 的 T2 只列
  当前 thread participants + acting agent + active binding 的 lead / 显式 pins。
  需要 thread 外 agent 时，模型调用只读 `superagentteam_list_agents`（按
  `sopDefinitionId` / `roleId` / `capabilityTier` 过滤，默认 20 / 上限 50，只返回
  id / displayName / mentionPatterns / sop / role / capabilityTier，无
  account / model / credential / profile 文本）。
- **Skill plan 按 agent 解析**：`base skills + 该 SOP 的全部 skills + task
  skills`；role 只决定 role prompt / gate 责任，不再收窄 skill 集合；generic
  agent 只拿 base + thread `sop.md`，不拿 SOP skill。
- **Gate 归属**：thread SOP binding + acting agent 的 SOP role binding +
  stage required role 三者一致才允许 gate-bearing 动作；缺一即 fail closed
  （`sop_thread_binding_mismatch` / `sop_role_unfilled`）。
- **版本**：thread binding pin `sopVersion + sopRevision`；agent binding 存
  `sopDefinitionId + roleId`；每轮 `SopTurnTrace` 记录 thread binding、
  agent role、prompt / skill plan。SOP 定义更新不自动改已创建 agent；重绑是
  显式动作。

#### 2.7.6 Clowder 猫猫职能对照与角色合理性

Clowder 的猫猫是“一个 agent 可能覆盖多个职能”，不是一猫一角。对照公开的
cat-template / roster 证据：

| Clowder 职能（证据） | 对应开发 SOP role | 说明 |
|---|---|---|
| 布偶猫：主架构师和核心开发者（architecture / backend / mcp） | architect + coder | 同一 agent 可覆盖设计与实现 |
| 缅因猫：代码审查、安全分析、测试覆盖 | reviewer | reviewer 可自行跑测试 |
| 梵花猫：编码、文档、任务验收 | coder + acceptor | 文档 / 验收是横切能力；acceptor 负责验收/close |
| 小鲸鱼：分析、编码、交叉验证 | coder + reviewer | 交叉验证由 coder / reviewer 承担 |
| 暹罗猫：视觉 / UI/UX / 创意 | design review overlay | 不是第六个开发 role；UI 风险触发 visual/design review lane |
| 缅因猫Pro：高阶判断、跨族 review、设计方向 | architect / reviewer | 对应高阶 reviewer / design gate |

**合理性结论：**

- 四角色 sufficient for 开发 SOP：架构、实现、检视、验收覆盖了
  代码工作流的关键职责；与 Clowder 的实际猫猫职能可以对上。
- **角色 ≠ 猫**：Clowder 的布偶猫同时是架构师 + 核心开发者；缅因猫同时做
  review + 测试覆盖。SAT 的四角色是**功能槽位**，一个 agent 可以按一个 role
  创建，也可以由同一模型创建多个 role agent；不要把猫名/模型写进 role。
- **视觉/UX 是 overlay，不是第六角色**：UI / 视觉风险触发 design review
  lane（可请暹罗猫这类视觉专长 agent），但不把 `designer` 变成开发 SOP 的
  核心 stage role。
- **安全是 reviewer 的专长**，不是独立核心 role；高风险安全变更
  选具备安全能力的 reviewer，并加对应验证。
- **文档/写作是横切能力**：由 coder / architect（close）或 docs lane 承担，不新增
  `writer` 核心 role。

#### 2.7.7 决策状态

D1–D15 已全部拍板，详见
[`DP-F089`](decision-packets/2026-12-10-dp-f089-sop-platform.md)。D1 的 scope
结论：`docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP（迁移源），SAT 自己的
`docs/sop/develop-sop.md` 服从 SAT `AGENTS.md`；代码改动保留风险匹配的非作者
review，docs / 机械改动可走 fast lane。

### 2.8 角色定义、角色间工作流与 SOP 资产加载

#### 2.8.1 角色定义落在哪里

| 层 | 载体 | 作用 | 是否真相源 |
|---|---|---|---|
| SOP role catalog | `sop-definitions/<slug>.yaml` → `roles[]` | role id / label / description / constraints / agent_template | 是 |
| Agent SOP binding | `AgentConfig.sopDefinitionId` + `roleId` | agent 属于哪个 SOP、承担哪个 role；`sopDefinitionId` 空 = generic | 是（绑定） |
| Agent overlay | `AgentConfig.roleDescription` / `strengths` / `restrictions` | 在 role base prompt 上增加当前 agent 的特点 | 否；不能削弱 role / gate |
| Thread assignment | `ThreadSopBinding.roleAssignments` | 本 thread 谁实际承担 role | 运行时状态 |
| Turn actor | `SopTurnTrace.actingRole` | 这一轮谁在扮演哪个 role | 审计 |

**语义（operator 2026-12-13 收敛）：**

- **agent 先绑 SOP**：`AgentConfig.sopDefinitionId` 是 SOP 绑定；空 = generic。
- **再用 `roleId` 指 SOP role**：`sopDefinitionId` 非空时，`roleId` 必须匹配该
  SOP `roles[].id`；它不再只是 workflow 分组 key。
- **`roleDescription` 是 role 之上的 agent overlay**：补充当前 agent 的风格 /
  强项 / 特点；不能覆盖 role 硬约束、gate 义务或工具权限。
- **兼容旧 agent**：未设置 `sopDefinitionId` 时，`roleId` 仍只是 workflow
  分组 hint；不获得 SOP prompt。F089.3 迁移时保持 generic 行为不变。
- `SopTurnTrace` 必须记录 `sopDefinitionId@version + roleId` 以及实际使用的
  role prompt / overlay 来源，证明运行时真的按这个 role 工作。

**现状边界（代码事实）：**

- `AgentConfig.roleId` 现在的注释是 “workflow trigger-group key; NOT the legacy
  execution role”；F089.3 要把语义改成“有 `sopDefinitionId` 时 = SOP role，
  否则 = generic workflow hint”，并同步 shared type / 0008 / API validation。
- `AgentConfig.roleDescription` 目前只存 catalog / API；A2A worker 的
  `buildThreadPrompt` 只注入 thread / participants / known agents，没有注入
  roleDescription 或 SOP prompt。因此 F089.3 之前，角色描述只是目录 / UI
  元数据，不是运行时行为约束。

#### 2.8.2 角色之间的工作流怎么决定

Clowder 的 `assets/prompt-templates/workflow-triggers.yaml` 是按 breedId 的
S6 **prompt 片段**：`compile-system-prompt-l0.mjs` / `SystemPromptBuilder`
把它注入 L0；它不是运行时状态机。D14 `sopStageHint` 是 per-turn 提示，同样
不是自动推进器。

SAT 对应为**每个 SOP 一份** `assets/sop-assets/<slug>/workflow-triggers.yaml`，按
`roleId` 组织，承载：

- role 的 base prompt（inline 或 `base_prompt_file` 指向长文）；
- role 的 workflow 提示（做完哪个 stage 后建议找谁）；
- `next_role` 默认下一棒提示。

示意：

```yaml
# assets/sop-assets/develop-sop/workflow-triggers.yaml
roles:
  architect:
    base_prompt: |
      你是开发 SOP 的架构师：负责设计、架构、计划、AC 与设计真相。
    workflow:
      - after_stage: kickoff
        next_role: coder
    next_role: coder
  coder:
    base_prompt_file: roles/coder.md
    workflow:
      - after_stage: quality_gate
        next_role: reviewer
        when: independent_review_required
      - after_stage: merge
        next_role: acceptor
    next_role: reviewer
```

`base_prompt_file` 是相对 `assets/sop-assets/<slug>/` 的路径；`workflow[].when` 是
prompt 提示文本，v1 不把它解析成 predicate。

SAT 的权威链仍是三条：

1. `stages[].required_roles` 定义谁有资格执行该 stage。
2. `gates[]` 定义阶段出口需要什么证据。
3. 当前 role 用 `post_message` / `multi_mention` 显式发起下一棒；runtime
   不自动推进 stage，也不引入 WorkflowSop 状态机。

`workflow-triggers.yaml` 的 `workflow` / `next_role` 只注入 role prompt，
是提示；真正的球权迁移仍是显式 A2A。提示与实际 gate 冲突时，以 gate / A2A
为准，`SopTurnTrace` 记录实际 `actingRole`。

#### 2.8.3 SOP assets / prompt 加载

**路径约定（按 slug 参数化，不硬编码 development）：**

`id` 是机器 id（如 `development`，catalog `sops` / agent binding 使用）；
`slug` 是文件 / 资产路径 key（如 `develop-sop`，`docs/sop`、`sop-definitions`、
`sop-assets` 使用）。两者分开，避免文件名与 id 强绑。

```text
assets/l0/<name>.md                              # 平台 L0 模板（SOP 无关，不可覆盖；F094）
assets/sop-assets/<slug>/workflow-triggers.yaml  # role base prompt / workflow / next_role
assets/sop-assets/<slug>/roles/<role-id>.md      # 可选：长文 base prompt（base_prompt_file 指向）
assets/sop-assets/<slug>/stages/<stage-id>.md    # 可选：stage hint（v2）
sop-definitions/<slug>.yaml                      # 机器真相：roles / stages / skills / gates
docs/sop/<slug>.md                               # 人类叙事（thread 绑定时注入）
```

> **F094 路径迁移：** 原 `sop-assets/` 已迁入 `assets/sop-assets/`；平台 L0 模板统一到
> `assets/l0/`（原 `packages/superagentteam-daemon/src/domains/system-prompt/templates/`）。
> 唯一资产总表见 `docs/architecture/0024-prompt-assets.md`；历史 feature/plan 文档保留当时路径。

F089 草案实物：`docs/features/F089/workflow-triggers.draft.yaml`。

base prompt / base skill 是平台资产，不属于任何 SOP bundle；SOP 不能覆盖
base。开发 SOP 的 `workflow-triggers.yaml` 在 F089.2 落地，role base prompt
可以 inline，也可以放 `assets/sop-assets/develop-sop/roles/<role-id>.md` 由
`base_prompt_file` 引用。

**每轮 prompt plan（daemon 解析，worker 不自动发现）：**

1. thread binding 解析 `sopId@version`；daemon 由 definition 读出 `slug`；
   agent binding 解析 `sopDefinitionId + roleId`。
2. daemon 读取 `workflow-triggers.yaml` 的 `roleId` 条目，解析 role base
   prompt（inline 或 `base_prompt_file`）、workflow / next_role 提示。
3. daemon 组装：`L0 + base + docs/sop/<slug>.md + role base prompt
   + roleDescription overlay + workflow/next hint + thread snapshot`。
4. 路径校验：必须在 repo / SOP asset root 内，拒绝绝对路径、symlink escape、
   跨 SOP 引用；缺失 → `sop_prompt_asset_missing`，不静默回退到开发 SOP。
5. 注入：v1 worker 仍以 `--no-prompt-templates --no-skills` 启动，daemon 把
   plan 文本通过 RPC prompt 发送。pi-adapter 已有 `systemPromptOverride`，
   但 A2A daemon worker 当前未走它；后续接 pi-adapter L0 loader 时再切到
   system prompt，不在 v1 引入第二套注入路径。worker 不做 HOME / 目录发现。
6. `SopTurnTrace.promptPlan[]` 记录 `{layer, sourcePath, sha256,
   injectedInto}`；generic agent 只有 L0 + base。

> **F091 / F091.1 split（2026-12-14）：** SAT-level base L0（identity / A2A /
> governance / role boundary）现在通过 worker `--append-system-prompt` 注入
> （F091），不替代 pi 默认 prompt。SOP narrative / role prompt / skill plan
> 仍在 turn prompt（F089）。F091.1 只额外注入一行
> `## SOP stage` / `Current SOP stage: <stage>`（来自
> `ThreadSopBinding.bulletin`）；不把 SOP narrative、gates 或 role prompt
> 搬进 system prompt。该行是告示牌，不控制 flow / custody / gate。
> pi 只在 spawn 时读取 `--append-system-prompt`，因此 pool 以
> `systemPromptRevision` 作为复用兼容键：revision 变化时重开 worker。
> `SopTurnTrace.systemPromptRevision` 记录 spawn-time 实际注入值，
> `builtSystemPromptRevision` 记录本轮构建值，二者不一致时审计可发现。
> stage 是闭集：builder 对 `sopStageHint` 做编译后枚举校验 + 长度上限，
> 未知值抛 `sop_stage_unknown`；thread store parser / writer 同样拒绝
> 非枚举 stage，避免任意字符串进入最高信任上下文。

> **F093.1 update（2026-12-15）：** L0 进一步升级为 per `(thread, agent)`
> session 宪章：在 F091 四段上加入 agent profile（`roleDescription` /
> `strengths` / `restrictions` / `capabilityTier`）、匹配 active thread binding
> 时的 SOP role base prompt、精简 SOP invariants（gate authorities /
> human-only authorities / operator hard gates）、lead architect 与显式 pins。
> F091.1 stage 行保留为唯一每轮可变的 system 行。role base prompt 与 agent
> overlay 从 turn prompt 移出，不再重复；完整 SOP narrative / stage bulletin /
> workflow hints 仍在 turn slice。`0023` 的 `session` stage 消费同一 F091
> builder，不另编一套 L0。

**roleDescription overlay 的边界：** 它排在 role base prompt 之后，用于补充
当前 agent 的风格 / 强项 / 特点；不能删除或放宽 role base prompt 里的硬约束、
gate 义务或工具权限。若 roleDescription 为空，就不注入 overlay。它不随 SOP
版本化，权威角色定义仍是 `workflow-triggers.yaml` + SOP YAML。

**来源说明（避免误读）：** 这张 prompt plan 是 **SAT 的多 SOP 适配**，不是
Clowder 原样。Clowder 的真实链路是 `assets/system-prompts/system-prompt-l0.md`
模板 + `IDENTITY_BLOCK` / `TEAMMATE_ROSTER` / `GOVERNANCE_L0` + S6
`workflow-triggers.yaml` + D14 `sopStageHint`，由 `SystemPromptBuilder` /
HookPipeline 组装；它没有 per-SOP `assets/sop-assets`、SOP role catalog、完整
`docs/sop/<slug>.md` 注入。SAT 保留“分层 + 先身份/规则、后领域提示”的思路，
把全局 per-breed 文件替换为按 `sopId/slug` 隔离的 SOP bundle。

#### 2.8.4 多 SOP 通用性

- loader 以 `sopId` 查找 definition，再按 definition 的 `slug` 解析 docs /
  assets；daemon 不出现 `development` 分支。
- 新增一个 SOP 只需要：`sop-definitions/<slug>.yaml` + `docs/sop/<slug>.md` +
  `assets/sop-assets/<slug>/workflow-triggers.yaml`（+ optional roles / stages）+
  catalog 中声明 `sops: [<id>]` 的 skill；不改 daemon。
- 校验器对每个 `sop-definitions/*.yaml` 检查：每个 role 都有
  `workflow-triggers.yaml` 条目；`base_prompt_file` 存在；workflow / next_role
  引用的 role 都能在 `roles[]` 或 `platform_authorities[]` 找到；stage
  required_roles 都在 `roles[]`；
  skill 引用能落到 catalog；docs 路径存在；没有跨 SOP 路径。
- v1 一个 thread 一个 active SOP；generic agent 只拿 L0 + base；跨 SOP
  协作新开 thread（`sop.import` v2）。
- 测试按所有 `sop-definitions/*.yaml` 参数化，避免只测 development。

#### 2.8.5 Clowder 对照

| Clowder | SAT 对应 | 说明 |
|---|---|---|
| cat config / dossier 的 `roleDescription` / `strengths` / `restrictions` + SystemPromptBuilder roster | `sop-definitions/<slug>.yaml` `roles[]` + `AgentConfig.sopDefinitionId + roleId` + workflow-triggers | SAT 把 role catalog 放进 SOP，支持多 SOP；`roleDescription` 只做 agent overlay |
| `assets/prompt-templates/workflow-triggers.yaml`（按 breedId，S6） | 每个 SOP 的 `assets/sop-assets/<slug>/workflow-triggers.yaml`（base prompt / workflow / next_role） | 不做全局 per-breed 文件；workflow / next 只是 prompt 提示，不是状态机 |
| D14 `sopStageHint` per-turn hook | thread SOP binding + role / stage prompt plan | v1 不依赖 Mission Hub workflow-sop 状态 |
| `assets/system-prompts/` + `assets/prompt-templates/` + `assets/prompt-hooks/` + compile script | `assets/l0/` + daemon 显式 prompt plan + `assets/sop-assets/<slug>/`（hook registry 是 code-owned，不是 manifest） | 不做全局自动发现；L0 与 SOP 资产分层；hook 仍为 12 个 typed registry（0023 §3.2 / 0024） |

## 3. 三层 skill 架构

### 3.1 层定义

| 层 | 作用 | 加载策略 | 优先级 | 谁能改 |
|---|---|---|---|---|
| **L0 宪章** | 身份、安全、证据底线、A2A 工具契约、决策底线 | 始终注入 system prompt；短、少、稳定 | 最高 | 平台维护者；SOP 不能改 |
| **基础协作 skill** | 所有 SOP 共用的协作方法：身份、A2A、决策、证据、安全、上下文 | 始终可用；未绑定 SOP 也加载 | 高 | 平台维护者；SOP 不能改 |
| **SOP 专属 skill** | 领域工作流方法：dev 的 tdd / review / merge / acceptance 等 | 按 agent 的 SOP binding 加载 | 中 | SOP owner + 非作者 review |
| **任务临时 skill** | 某个 thread / task 的一次性方法 | 显式附加，thread 结束失效 | 低 | 当前 thread owner；不能覆盖上层 |

### 3.2 L0 与 base skill 的分工

- **L0 只放“底线”**：不做长流程教学。目标 ≤ ~1.5k tokens，保证每个 worker
  都带身份、安全、证据、A2A 工具契约与决策底线。
- **base skill 放“做法”**：详细步骤、例子、升级路径、常见错误。它们可以
  展开 L0，但不能削弱 L0。
- **不要把 base skill 全塞进 L0**：token 成本、更新频率、冲突面都会爆炸。
- **不要把 L0 全塞进 base skill**：如果 worker 不加载 skill，底线就丢了。

### 3.3 base collaboration skill 清单（设计）

| skill（目标名） | 覆盖 | 主要内容锚点 |
|---|---|---|
| `superagentteam-identity` | 身份与团队 | 身份常量、签名、禁止冒充、role/team、项目命名 |
| `superagentteam-a2a` | 协作原语 | post / cross / multi_mention / thread_context、queue、hold、@ 路由、loop guard、投递回执 |
| `superagentteam-task` | 任务系统（F105 新增） | task 载体选择、四类任务、ownership / CAS / handoff、dispatchGate、Action Lease、wait / tracking、常见错误 |
| `superagentteam-decision` | 决策 | 决策漏斗、可逆性判断、接 / 退 / 升、Push Back、Decision Packet、何时找 operator |
| `superagentteam-evidence` | 证据 | fresh command run、implemented/verified/merged/live/accepted、source audit、claim 边界 |
| `superagentteam-safety` | 安全 | 生产数据边界、secret、不可逆操作、权限、工具策略、runtime 单实例 |
| `superagentteam-context` | 上下文 | session / context 管理、压缩、handoff、memory 路由、skill 加载规则 |

> **F089.2 status（done, PR #465 / merge `a33a42a7d`）:** the six base skills are
> in the shipped catalog with `layer: base`; catalog `layer/sops/load` and
> `assets/sop-assets/develop-sop/workflow-triggers.yaml` are covered by
> `check:sop-definitions` (secret scan, membership, workflow refs); development
> SOP skills that still need six-gate migration are listed in
> `sop-definitions/deferrals/skill-deferrals.yaml` for F089.3.

> **F089.3 status（done, runtime PR #467 / merge `b0f74723b`; skills PR #469 /
> merge `375b74170`）:**
> `AgentConfig.sopDefinitionId + roleId` and the explicit thread binding are
> live; the daemon resolves SOP narrative / role prompt / overlay / workflow
> hints / role-scoped skills, injects explicit worker `--skill` paths, and
> records `SopTurnTrace`. Runtime realpath containment, revision drift warning,
> rebind/detach session seals, compiled `revision` and predicate key allowlists
> are in place. All ten development skills passed the six-gate migration; the
> deferral ledger is empty; the four-role agent template is validated (actual
> instantiation starts with F089.4 dogfood).
>
> **F089.4 status（in-progress, dogfood done）:** narrative
> `docs/sop/develop-sop.md` landed (#471 / merge `c804ab872`); the alpha
> dogfood thread `thread:0fdeaa8e4211d9b384b72522addb6956` completed five
> turns (architect → coder → reviewer exact HEAD `2be2dd7c4` → coder merge
> PR #474 / `d154d372b` → acceptor accepted, scope-limited), with
> role-scoped `SopTurnTrace` and no degraded turns. Compliance eval is
> recorded in `docs/features/F089/compliance-eval.md` (9 pass + 1 docs-only
> N/A + 0 fail). F089 close still requires an independent vision-guardian
> verdict and the operator hard gate.
>
> **F089.4 review deltas（2026-12-13）：** operator review added architect
> test design (`kickoff-test-design`, definition revision
> `8012c0d0ba18c6ea58ef15da126e320ac40775e8309edc7a3551023aad582e84`,
> 50 rules) and a thread-first SOP stage bulletin
> (`ThreadSopBinding.bulletin` + `PATCH /api/threads/:id/sop-stage` + worker
> `superagentteam_update_workflow_stage` + `SopTurnTrace.stageHint`). Both are
> after the alpha dogfood and are not covered by its trace; the bulletin is a
> signboard, not a `WorkflowSop`/backlog state machine.
>
> **Core SOP skill gaps（2026-12-13）：** added `fresh-context-review`,
> `co-creation-docs`, and `code-as-harness`; `development` is now v0.2.0 /
> revision `a8cd0bedce6062d91b4a998fd2a017ededc59cfcedcc921b68bd0d1b9c188f41`.
> The shipped catalog is 20 skills (7 base + 13 dev SOP). These are after the
> alpha dogfood and are not covered by its trace.
>
> **P1 support skills batch 1（2026-12-13）：** added
> `collaborative-thinking`, `source-audit`, and `writing-skills`; `development`
> is now v0.3.0 / revision
> `4e6e156875c196ce5c23ed811c3fc826401db5bf2ceaf16ca74a8d3b54e8600a`.
> The catalog is 23 skills (7 base + 16 dev SOP). This batch is also after the
> alpha dogfood and is not covered by its trace.
>
> **P1 support skills batch 2（2026-12-13）：** added `self-evolution` and
> `incident-response`; `development` is now v0.4.0 / revision
> `c4eec2bde17f8ec9c7b9acd9644120224434e23fb286b01894e6bb5002f9abe4`.
> The catalog is 25 skills (7 base + 18 dev SOP). This batch is also after the
> alpha dogfood and is not covered by its trace.
>
> **P1 support skills batch 3（2026-12-13）：** added `vision-rescue` and
> `eval-design`; `development` is now v0.5.0 / revision
> `94e8200561f25f53afa46fd4abae867832f807c6665b2099afc348275456eb1d`.
> The catalog is 27 skills (7 base + 20 dev SOP); all P1 support skills are now
> in the catalog. This batch is also after the alpha dogfood and is not covered
> by its trace.
>
> **P2 delivery batch 1（2026-12-13）：** added `plain-language` and
> `tech-writing`, including adapted skill-local refs; `development` is now
> v0.6.0 / revision
> `9e83aba90943966f50e8d7ea58b6689295a9250e225e664aa2b91d90c5cb2864`.
> The catalog is 29 skills (7 base + 22 dev SOP). This batch is also after the
> alpha dogfood and is not covered by its trace.
>
> **P2 delivery batch 2（2026-12-13）：** added `opensource-ops` with `MS-OPEN-1`
> (gh CLI + GitHub-only + permission gate + human/operator terminal gate);
> `development` is now v0.7.0 / revision
> `7ef34bca701ad00bf0b7087b2a45e85958a6d8eaf5da7499c6f67badef12aec9`.
> The catalog is 30 skills (7 base + 23 dev SOP). This batch is also after the
> alpha dogfood and is not covered by its trace.
>
> **P2 delivery batch 3（2026-12-13）：** added `console-dev` and re-scoped its
> matrix decision from D/W7 to A for the current SAT Console surface
> (`packages/superagentteam-web`, `tokens.css`, `docs/design`, 0021 U layer).
> `development` is now v0.8.0 / revision
> `a70e0e5828cfe77789f7e29a9c540de9b0f4ea7aa146b2192cee0b9c573daa54`.
> The catalog is 31 skills (7 base + 24 dev SOP). This batch is also after the
> alpha dogfood and is not covered by its trace.
>
> **SOP narrative v2 + F092 + DP-SOP-1（2026-12-14）：** `docs/sop/develop-sop.md`
> now carries the F092 lead-architect / dynamic-role-selection / single-point
> gate model and the DP-SOP-1 review boundary (SAT code changes need a non-author
> review; docs / mechanical changes use the fast lane). The canonical definition
> is v0.9.0: Clowder's `product_fast_lane` was replaced by `mechanical_fast_lane`
> and the review routing rule now matches DP-SOP-1. The narrative leads with
> the vision-driven core principle and documents SAT's own Runtime
> single-instance protection (P0) and Alpha acceptance channel; it stays
> self-contained with no Clowder SOP references. Clowder → SAT isolation
> decisions are recorded in
> `docs/features/F089/clowder-sop-isolation-mapping.md`.

> **历史快照说明（2026-12-21）：** 下表记录 F089 cleanup 当时点的 catalog 归属；
> 当前 shipped catalog 已由 F089.2 / F105 / F119 / F128 / F152 扩为 41 skills（20 base + 21
> development SOP），见 §1.1。保留下表仅用于追溯 `rich-messaging` 与已删除占位的来源。

F089 cleanup 后的 catalog 归属（历史）：

| skill | 归属 | 说明 |
|---|---|---|
| `superagentteam-rich-messaging` | base presentation | 任何 SOP 都可能需要结构化回复；不绑定领域 |
| `superagentteam-verify` / `superagentteam-review` | 已删除 | F002 W0a 的 catalog 占位；无 daemon / worker / UI 消费者，内容被开发 SOP 的 quality / review 车道取代 |

删除依据见 `docs/features/F089/base-vs-sop-skills.md` §4.1；开发 SOP 不再引用这两个
占位，改用 `quality-gate` / `request-review` / `receive-review` 等目标 skill。

### 3.4 加载顺序与冲突

**解析顺序：**

```text
1. L0（system prompt，始终）
2. base skills（canonical 顺序）
3. SOP skills（definition 中声明的顺序；同一 skill 去重）
4. task skills（显式附加顺序；去重）
```

**规则：**

- 同一 `skillId` 出现在多层时，保留最高层，低层副本丢弃；v1 不允许显式覆盖。
- 同层重复只保留第一次出现；catalog 编译期报 warning。
- 两个 SOP skill 规则冲突时，SOP 定义必须在 `conflicts` 中声明裁决；否则
  编译期报 error。v1 的默认裁决是“更严格者优先”（更严的安全 / 证据要求）。
- 规则优先级：`L0 > base > SOP > task`。task skill 不能放宽 base / SOP。
- 任何层都不能放宽身份、安全、review、不可逆操作边界。

### 3.5 懒加载

- **v1：按 agent 注入 base + 该 agent SOP binding 的 skill 路径**。generic
  agent 只拿 base；SOP-bound agent 拿 base + 其 SOP role 对应 skill。pi 的
  skill 内容仍是按需读取，不是全部塞进 prompt。
- **v1 按 SOP 注入全部 skill（operator 2026-12-13 决定）**：同一 SOP 的每个
  SOP-bound agent 都加载该 SOP `skills[]` 的完整集合；role 仍决定 role
  prompt、stage / gate 责任与默认交接，但不再收窄 skill 可用性。generic agent
  仍只加载 base。未在 catalog 落地的 SOP skill 跳过并记 warning，六门迁移后
  自动生效。
- **v1 不按 stage 运行时状态过滤 skill**：role 的 skill 集合同一 thread 内稳定；
  当前 stage 只做 workflow hint。stage-scoped plan（按当前 stage 再收窄）放 v2，
  避免 v1 把 stage 状态与 skill 权限混在一起。
- **v2：stage-scoped plan**。如果 SOP skill 数量变大，daemon 可按当前 stage
  只注入该 stage 的 `skills[]` + base；stage 状态来自未来的 SOP bulletin。
- **任务临时 skill**：v2 再开放；v1 只允许 catalog 内 skill，避免任意路径注入。
- **skill 引用统一稳定 ID**：SOP 定义 `skills[]`、catalog、runtime 都使用
  `superagentteam-*`；不维护逻辑名到 runtime 的映射表。文档中的短名只作阅读
  别名（D12）。

### 3.6 Catalog 扩展（不建第二套 registry）

在现有 `packages/superagentteam-skills/manifest.yaml` 条目上增加：

```yaml
- skillId: superagentteam-quality-gate
  path: skills/superagentteam-quality-gate
  sourceKind: repo-local
  category: delivery
  layer: sop                 # base | sop
  sops: [development]        # 为空表示 base；v1 只允许一个或多个 SOP id
  load: always               # always | stage；v1 只实现 always
  not_for: [...]
  output: "..."
  next: null
  sop_step: quality_gate
```

- `layer` 缺省为 `sop`，兼容现有条目。
- `sops: []` + `layer: base` 表示 base skill。
- `sops: [development]` 表示开发 SOP 专属。
- 一个 skill 可以属于多个 SOP（例如 `plain-language` 可能跨领域）；但 base
  与 SOP 不能同时声明。
- `load: stage` 是 v2 预留；v1 只实现 `always`。
- catalog 校验增加：layer 合法、sops 引用存在于 `sop-definitions/`、base
  skill 不被 SOP 覆盖、skill 内容 hash 可计算。

## 4. 隔离模型

### 4.1 SOP 绑定在哪一级

> **2026-12-12 revision（operator A）：** thread **显式绑定 SOP**，system
> prompt 才注入对应 `sop.md`。Agent 仍按 SOP role 创建；两者不是二选一：
> thread binding 决定本轮注入哪份 SOP 叙事，agent binding 决定它承担哪个 role。

**Thread 绑定（显式）：**

```ts
interface ThreadSopBinding {
  threadId: string;
  sopDefinitionId: string;
  sopVersion: string;
  sopRevision: string;
  boundAt: number;
  boundBy: string;
  status: "active" | "detached";
  rebindReason?: string;
}
```

- 一个 thread 最多一条 `active` 绑定；未绑定 thread 只加载 L0 + base skills。
- 绑定后，daemon 把对应 `sop.md`（如 `docs/sop/develop-sop.md`）注入 system
  prompt；机器 YAML 仍是 stage / skill / gate 的真相源，`sop.md` 是叙事 /
  执行说明。
- 绑定必须显式；变更 / detach 记录 `boundBy` / `rebindReason`。

**Agent 绑定：**

- `AgentConfig.sopDefinitionId + roleId`；agent 创建时先选 SOP，再选该 SOP
  的 role 模板。`roleDescription` 是 agent 个体 overlay，不是 role 定义。
- 没有 `sopDefinitionId` 的 agent 是 generic：只加载 L0 + base + 平台 A2A
  能力；可加入任何 thread，但不占 SOP gate role。
- SOP-bound agent 必须加入绑定同一 SOP 的 thread；不匹配 →
  `sop_thread_binding_mismatch`。v1 一个 agent 只绑定一个 SOP role。
- **不引入 stage 状态机**：thread binding 回答“注入哪份 SOP / 哪些 gate”，
  stage 仍是告示牌。

**system prompt 合成：**

```text
L0（system prompt，per thread × agent session）
  + identity / handles
  + agent profile（roleDescription / strengths / restrictions / capabilityTier）
  + active SOP role base prompt + 精简 SOP invariants
  + lead architect / explicit pins
  + governance / A2A
  + optional stage signboard
turn prompt
  + thread 绑定的 sop.md（叙事 / 执行说明）
  + stage bulletin / workflow hints
  + thread header / participants / goal / history
skill plan
  + agent SOP role 的 skills + task skills（v2）
```

generic agent 在 SOP thread 里也会看到 `sop.md`，但没有 SOP role prompt /
skill / gate 资格；它不因 thread binding 自动成为某个 SOP role。

### 4.2 隔离矩阵

| 维度 | 作用域 | 隔离机制 | v1 边界 |
|---|---|---|---|
| SOP 绑定 / 状态 | thread + agent | `ThreadSopBinding`（显式）+ `AgentConfig.sopDefinitionId + roleId` | 不引入 stage 状态机 |
| 上下文 / session | thread × agent | `AgentSession` 已有隔离；thread 重绑 / agent 改 SOP role 时 seal 受影响 session、新建 `seq+1` | 防止旧 SOP 的 skill 文本留在上下文 |
| 记忆 | 全局读 + SOP 命名空间写 | 记忆读取可共享；SOP 专属教训 / 产物写 `docs/lessons/<sop>/` 或 tagged ref | 不做自动跨 SOP 记忆写入 |
| 产物 | feature / thread / repo | artifact ref 带 `sopDefinitionId`；开发 SOP 产物放 `docs/features` / BACKLOG / PR | 不把产物存进 SOP 定义 |
| 工具策略 | invocation | `InvocationCredential.allowedTools` 是权威；SOP 只能收紧（v2） | skill 不能注册工具、不能放宽权限 |
| Gate | SOP 定义 + thread context + agent binding | gate 由 primary SOP 定义；acting agent required role 必须匹配 | F121 `ruleEvaluation` 仅为 advisory，不替代 gate 授权 / 签名 |
| Schedule | thread + agent | 定时任务触发 thread 中的 target agent；使用 thread SOP binding + agent role | SOP 不匹配时拒绝隐式切换 |
| Hold | thread | hold 是 thread 级；`waitSourceRef` 不按 SOP 分命名空间 | SOP 不改变 hold 语义 |
| 观测 | turn | 每轮记录 `sopTrace` + `skillPlanHash` | 不建第二套审计库 |

### 4.3 同一 thread / 团队跑多个 SOP

- **同一 team 多个 thread**：允许；每个 thread 各自绑定 SOP，agent 按自己的
  SOP role 加入匹配 thread。
- **同一 thread 多个 SOP**：v1 不允许；thread 只有一个 active SOP binding。
  generic agent 可以加入；SOP-bound agent 必须与 thread binding 一致，否则
  `sop_thread_binding_mismatch`。跨领域协作新开 thread；`sop.import` 放 v2。
- **禁止隐式混合**：不在一个 worker 里同时注入两个 SOP 的专属 skill 集合；
  不根据消息内容自动切换 SOP；generic agent 不因 thread context 获得 SOP skill。

### 4.4 版本 pin 与运行中变更

| 对象 | 是否 pin | 机制 |
|---|---|---|
| SOP definition | 是 | thread binding pin `version + revision`；agent binding 是 `{sopDefinitionId, roleId}`；每轮使用 binding revision 的编译产物 |
| SOP skill 内容 | 默认观测，strict 可 pin | 每轮记录 `skillId@contentHash`；内容变化发 `sop.drift_detected`；strict 模式要求重绑 |
| base skill 内容 | 否（平台级） | 平台更新在下一轮生效；记录 hash 供审计 |
| task skill | 是（thread 生命周期） | 随 thread 结束失效；v2 |

**重绑语义：**

1. 显式改 thread SOP binding / revision：seal 受影响 SOP-bound agents 的
   session（保留历史），新建 fresh session；新 turn 使用新 plan。
2. 显式改 agent 的 SOP role binding：seal 该 agent session；新 role 必须与
   当前 thread SOP 一致。
3. `detach`：thread 解除 SOP binding 回 base-only；SOP-bound agents 必须离开
   或改绑 generic；seal 受影响 session。

### 4.5 不隔离什么

- 全局身份、安全、权限、operator 权威、共享 repo / memory 读、A2A thread
  路由。这些是平台底线，不属于任何 SOP。
- 隔离不是沙箱：SOP 不能替代 `InvocationCredential` / 工具策略 / 进程隔离。

## 5. 运行时接入

### 5.1 解析链

> **2026-12-12 revision：** thread 显式绑定 SOP；绑定后注入对应 `sop.md`。
> Agent `sopDefinitionId + roleId` 决定 role prompt / skill plan；未绑定 thread
> 只走 base。

```text
ThreadSopBinding（required for SOP work；null → base-only）
  → load sop.md（pinned revision）
  + Acting AgentConfig.sopDefinitionId + roleId（generic → null）
  → SopDefinition（编译产物，pinned revision）
  → PromptPlan
       sopNarrative（docs/sop/<slug>.md）
       roleBasePrompt（workflow-triggers.yaml base_prompt / base_prompt_file）
       roleOverlay（AgentConfig.roleDescription）
       workflowHints（workflow / next_role）
  → SkillPlan
       baseSkills[]  （catalog layer=base）
       sopSkills[]   （SOP 全部 skills；generic → []）
       taskSkills[]  （v2；v1 空）
  → PiWorkerSpawnOptions.prompt + skillPaths[]
  → pi worker（--no-skills + 显式 --skill）
  → TurnExecution.sopTrace（thread binding + agent role + prompt / skill plan + hashes）
```

### 5.2 Daemon 责任

| 责任 | 行为 |
|---|---|
| 解析绑定 | 读 thread 的 `ThreadSopBinding`；未绑定 → base-only；读 acting agent 的 `sopDefinitionId + roleId`；SOP / role 不匹配 → `sop_thread_binding_mismatch` / `sop_role_unknown` |
| 校验定义 | 检查 `status=active`、revision 存在、catalog 合法；required role 已绑定 |
| 生成 plan | base + thread `sop.md` + role base prompt + `roleDescription` overlay + agent SOP role skills + task；去重；计算 `promptHash` / `planHash` |
| 失败降级 | SOP 无效 → base-only + `sop.plan_invalid`；缺 thread binding / role / 不匹配 → gate 动作 fail closed；base 无效 → 拒绝 turn |
| 注入 worker | 把 prompt plan 文本 + 显式 skill 路径写入 spawn / RPC prompt；base 在前 |
| 记录 trace | 写 `TurnExecution.sopTrace`（thread binding + agent role + plan）/ 事件；不建第二套审计库 |
| 不做什么 | 不做运行时 skill 内容拼接、不下载 skill、不扫描 HOME、不动态发现 |

### 5.3 Worker 契约

- 保持 `--no-skills` / `--no-prompt-templates`；不使用 HOME / 项目目录自动发现。
- 每个 plan 里的 skill 用显式 `--skill <path>` 传入；base 路径在 SOP 路径之前。
- role base prompt / workflow-triggers / `roleDescription` overlay 由 daemon
  组成 prompt plan 文本；v1 通过 RPC prompt 发送，worker 不自行读取 SOP
  asset 目录。
- `--no-extensions` 保持；A2A 工具只来自受控 extension。
- worker 环境不增加任意 skill 路径；`skillPaths` 只来自 daemon 的 catalog 解析。
- pi 的 `DefaultResourceLoader` 只接受 `additionalSkillPaths`；不挂载其他目录。

### 5.4 工具策略

- `InvocationCredential.allowedTools` 仍是唯一工具授权真相。
- SOP 定义可以声明 `tool_policy.deny`（v2）；只能收紧，不能增加 `allowedTools`。
- skill 正文不能注册工具、不能修改 tool policy、不能伪造命令。
- 任何“skill 说你可以用 X 工具”都不构成授权。

### 5.5 可观测

每轮至少记录（`SopTurnTrace` 落 `turn_executions.sop_trace_json`）：

```ts
interface SopTurnTrace {
  sopDefinitionId: string | null; // thread primary SOP context；generic thread 为 null
  sopVersion: string | null;
  sopRevision: string | null;
  actingRole: string | null; // 本轮承担的 SOP role；无法解析时 null + degraded
  agentSopDefinitionId: string | null; // acting agent 的 SOP binding；generic 为 null
  agentSopRoleId: string | null; // acting agent 的 SOP binding role；generic 为 null
  promptPlanHash: string;
  roleBasePromptHash: string | null; // workflow-triggers.yaml base_prompt / base_prompt_file
  roleOverlayHash: string | null; // AgentConfig.roleDescription overlay
  planHash: string;
  baseSkillIds: string[];
  sopSkillIds: string[];
  taskSkillIds: string[];
  skillContentHashes: Record<string, string>;
  stageHint?: string;          // thread sopBinding.bulletin.stage；未设置时为空
  degraded?: "sop_invalid" | "sop_narrative_missing" | "task_invalid";
}
```

**As-built（F111，2026-12-21）：**

- **持久化**：`SopTurnTrace` 挂在 `TurnExecution.sopTrace`，由既有
  `turn_executions.sop_trace_json` 持久化；不新增第二套 SOP 运行账本或事件表。
- **读模型**：`GET /api/thread-trajectory` 的 `TrajectoryAgentSummary.sopTrace`
  与 `GET /api/invocation-trajectory` 的 `InvocationTrajectoryDetail.agents[].sopTrace`
  暴露同一 trace；Hub `TrajectoryPane` 在调用摘要行与 Agent 时间线展示 SOP scope、
  acting role、stage、degraded、plan / prompt / revision / role hashes、skill 计数与
  可展开的 skill content hash 列表（单 agent 与多 agent 都可见）。
- **事件**：经既有 `A2ALog` 写入本地 observability JSONL 日志
  （`dataDir/logs/daemon.log`，strict field allowlist；不新建表）：
  - `sop.binding_resolved`（info）：thread / agent / SOP definition / pinned version + revision / acting role / agent SOP binding。
  - `sop.plan_resolved`（info）：plan hash / instruction plan hash（`SopTurnTrace.promptPlanHash`）/ base + SOP + task skill counts / skill hash count / stage hint。
  - `sop.plan_invalid`（warn）：planner 抛 `SopTurnPlanError` 或 trace 带 degraded 时记录 code 与 SOP identity。
  - `sop.drift_detected`（warn）：thread pin 的 version / revision 与当前编译定义不一致时记录 pinned vs compiled 值与 drift booleans。
  - `sop.rebound`（info）：thread binding create / update（`bind` / `rebind`）/ detach 时记录 action、SOP identity 与 previous SOP id。
- **脱敏**：`STRICT_LOG_FIELD_ALLOWLIST` 明确放行上述 SOP 字段；事件只含 id / hash /
  count / role / stage，不含 prompt、skill 正文或用户数据。
- **文档结构检查**：`npm run check:sop-doc-sync` 校验 `docs/sop/develop-sop.md`
  指向机器定义、覆盖全部 stage、只引用已定义 gate 与 catalog skill；它不替代
  语义 review。
- **仍缺（诚实边界）**：F121 只实现 `quality-evidence` 的 command-evidence advisory
  求值（§2.3）；完整 predicate evaluator 与 v0.13.0 的 dogfood / compliance eval 仍未完成。
  不得把 `ruleEvaluation` 当作 gate 通过或机器合规。

### 5.6 失败模式

| 失败 | 行为 |
|---|---|
| thread 未绑定 SOP，但有 SOP-bound agent 参与 | gate-bearing 动作 `sop_thread_binding_mismatch`；generic 仍 base-only |
| agent `sopDefinitionId + roleId` 与 thread binding 不一致 | gate-bearing 动作 `sop_thread_binding_mismatch` |
| agent `roleId` 不在 SOP `roles[]` | 拒绝绑定 / `sop_role_unknown` |
| stage required role 未绑定 | gate-bearing 动作 `sop_role_unfilled` + 候选列表；v1 无 stage 运行时锚点，随 stage/gate runtime 落地 |
| `workflow-triggers.yaml` 缺 role 条目 | fail closed `sop_workflow_trigger_missing`；不回退到其他 SOP |
| `base_prompt_file` 缺失 / 路径逃逸 | fail closed `sop_prompt_asset_missing`；不静默用空 prompt |
| SOP 定义 status=draft / retired | 拒绝绑定；已绑定 agent base-only + 警告 |
| catalog 中 SOP skill 缺失 | 编译期 error；运行期 base-only + 警告 |
| base skill 缺失 / catalog 根不可读 | 拒绝 turn（`skill_plan_invalid`），因为 base 是协作底线 |
| skill 路径逃逸 / 符号链接逃逸 | catalog 拒绝加载；不传给 worker |
| plan 冲突（同 id 多层） | 高优先级胜出；记录 warning；不静默丢 base |
| revision 漂移 | 默认 `drift_detected`；strict 模式拒绝并提示 rebind |
| task skill 非法 | 丢弃 task skill + warning；base/SOP 继续 |

### 5.7 安全边界

- **路径**：manifest 只允许相对路径；realpath 必须在 catalog root 内；拒绝
  `..`、绝对路径、逃逸符号链接（复用 `src/catalog.ts`）。
- **内容**：frontmatter name == directory/skillId；secret scan；大小上限。
- **供应链**：v1 不运行时下载 skill；catalog 随 repo / 安装包发布。
- **权限**：skill 不能改 `allowedTools`；不能写审计；不能绕过 gate。
- **可逆**：`detach` 回到 base-only；保留绑定历史与旧 session。

## 6. 第一份开发 SOP

### 6.1 范围

`development` 覆盖：

- 需求 / 立项 / 设计门
- 计划
- 代码开发（worktree、TDD / debugging、upstream divergence）
- 自检（验证阶梯）
- 代码 review（非作者、风险路由、exact HEAD）
- 合入（merge gate、受保护分支、main vs live）
- 需求验收（隔离验收环境、约定的可验证结果：用户可见或内部契约 / 行为）
- feature close（AC 证据、BACKLOG 真相同步、愿景守护）

Review 是 stage；acceptance 是 completion 内的 gate，两者都不是独立 SOP。

### 6.2 stages / lanes

| stage | 模式 | 触发 | required roles | 主要 skill | 产物 / gate |
|---|---|---|---|---|
| `kickoff` | lane | 新 feature / 方向未定 / 价值取舍 | architect | `feat-lifecycle` | feature doc、BACKLOG 行、design gate |
| `impl` | required | 代码 / skill / 脚本 / 执行面 | coder | `worktree`、`tdd`、`debugging` | worktree、RED/GREEN、upstream 记录 |
| `quality_gate` | required | 所有交付 | coder | `quality-gate` | 验证命令 + 输出、愿景覆盖 |
| `review` | required（处置） | 代码改动至少一个非作者 review；来源按风险选 | reviewer | `request-review` / `receive-review` | verdict、reviewer test evidence、exact HEAD、finding stance |
| `merge` | required | 进入受保护分支 | coder（operator 只硬门） | `merge-gate` | PR、风险轴、验证、review / fast lane 证据 |
| `completion` | required（feature close） | feature close / acceptance / 真相同步 | acceptor（coder / reviewer acceptance 证据） | `feat-lifecycle` + 验收 | acceptance gate、AC 证据、BACKLOG 状态、closeout |

**与 Clowder 对齐：** stage 集合保持 kickoff / impl / quality_gate / review /
merge / completion 6 个；`fresh_context` 降为可选 skill / lane（Clowder 也标
optional，且无稳定效果证据）；`plan` 是 `writing-plans` skill / lane；
`acceptance` 是 completion 内的 gate。completion 在 merge 之后，因为它是
**feature close**：PR merged + check:features + 独立守护 + AC/acceptance
证据；merge 是代码集成，不是 feature 完成。

**职责澄清：** quality_gate = coder 自检；review = reviewer（可自行跑测试；
coder 是被审作者）；merge = coder / merge owner，operator 只在硬门触发；
completion = acceptor 负责（coder / reviewer 提供 acceptance 证据）；tester
暂不需要；fresh_context 是可选 skill/lane，不是 stage。

**stage 不是串行状态机。** `required` 表示“必须处置”，不表示“必须按顺序
全部执行”；docs / 机械改动可走 fast lane，但必须在对应 stage 记录“跳过了
什么、为什么”；SAT 代码改动仍需风险匹配验证 + 至少一个非作者 review
（DP-SOP-1）。

### 6.3 五轴风险路由

| 风险轴 | 命中信号 | 最低动作 |
|---|---|---|
| 行为面 | 用户可见行为、runtime 逻辑、bug 回归 | 可观察 RED + targeted 验证；方向未定才进 design gate |
| 数据面 | 持久化、迁移、生产数据语义 | 持久化 / 迁移验证 + 独立高风险 review；生产数据另走授权 |
| 安全面 | auth、权限、secret、注入、DoS / 资源边界 | 安全边界测试 + context-blind 扫描 / 本地语义 review |
| 契约面 | API / MCP schema、事件格式、外部依赖 | 契约及受影响 consumer 测试 + 对应独立 review |
| 不可逆 | 删除、force push、合第三方 PR、close feature、受保护状态 | 先拿明确授权；机器门禁照常 |

**元风险：** 改 SOP 定义、skill catalog、gate / harness、风险 classifier 自身
→ high-assurance，必须由非作者 reviewer 覆盖最终实质内容；改门者不能自己
放宽审判自己的门。

**Cloud review adapter（D3，operator 2026-12-12；F122 实现，F124 闭环）：** SAT 用
**GitHub Actions 自建 context-blind review**，而不是依赖外部 cloud review 产品：

- `.github/workflows/cloud-review.yml` 只在显式触发时运行：canonical 为
  `npm run cloud-review:trigger -- --pr <owner/repo#N|url|number>`（同 PR+HEAD 去重、round 递增、
  round ≥ 5 封板后 `blocked`；`--force` / operator `--override-seal` 才开新一轮），并保留
  `cloud-review` label 与 `workflow_dispatch(pr_number)` 兼容；不对所有 PR / 每次 push 自动运行。
  只 checkout 可信 base commit，不执行 PR head 代码；通过 `refs/pull/<n>/head` 拉取并核对
  exact head SHA，冻结 base→head diff；PR 上写 `Cloud Review` check（queued → in_progress →
  completed，success 只表示产出，failure fail closed）。
- `scripts/superagentteam/cloud-review.mjs` 只读取有界 PR metadata + 冻结 diff，
  调用 OpenAI-compatible Chat Completions endpoint（`CLOUD_REVIEW_API_URL` /
  `CLOUD_REVIEW_API_KEY` / `CLOUD_REVIEW_MODEL`），产出 F108 同构 typed verdict +
  findings，并写幂等 PR comment（marker `<!-- sat-cloud-review:v1 head=<sha> base=<sha> round=<n> -->`
  + fenced `sat-cloud-review@v1` JSON；同 `(head, round)` 更新、新 round 追加、保留历史）。
- model 凭证只放 GitHub Actions secrets；不进 repo、不进日志、不进 prompt；diff 是
  不可信数据，不执行其中指令。diff 超窗时标记 `coverage: partial` 并强制非
  `approved`；缺 secret/variable、provider 失败或输出非法都 fail closed。
- daemon 解析并严格校验 bot / marker / exact head / base / schema / verdict-findings，把最新
  合法结果写入 PR tracking `automationState.cloudReview`（verdict / coverage / round /
  findingCounts / comment URL / sealed）并结构化唤醒 owner 一次；`github_pr` wait 支持
  `cloud_review_result`（baseline 冻结同 HEAD 的 `commentId`/`round`，旧 HEAD / 旧结果不匹配）。
  尚未配置 secret/variable 或未显式触发时，继续用本地独立 reviewer / 外部扫描作为 fallback。
  Actions 不执行 approve / merge。D2=B：exact HEAD + `coverage: complete` + `verdict: approved`
  （无 blocking P1/P2）+ round < 5 时 cloud 结果可满足独立 review 源；partial / 非 approved /
  封板（round ≥ 5）/ 不可用回本地有状态 reviewer final；`checks.reviewApproved` 仍只由 F108 本地
  verdict 写入。
- Fork PR 的 `pull_request` label 事件没有 secrets / 写 token；改由默认分支手工
  `workflow_dispatch`（仍只 checkout base，不执行 PR 代码）。

### 6.4 must-survive 规则

开发 SOP 必须继承 `docs/architecture/skill-migration.md` 的 must-survive：

| ID | 在开发 SOP 中的落点 |
|---|---|
| `MS-LIFE-1` | kickoff / completion：生命周期与真相对照 |
| `MS-WT-1` | impl：worktree 隔离 / 收尾纪律（创建 / 销毁归 daemon / operator CLI） |
| `MS-QUAL-1` | quality_gate：无匹配验证证据不得宣称完成 |
| `MS-REVIEW-1..5` | review：风险触发、finding 归属、report 载体、clean-stop、非作者 |
| `MS-MERGE-1..8` | merge：exact HEAD / provenance / continuity / 封板 / 循环改写 / E1–E5 / operator 硬门 |
| `MS-SKILL-1` | 元风险：skill / SOP 自身变更必须非作者 review |

### 6.5 与 F 编号 / BACKLOG / AGENTS 的映射

> F123.2：下列 SAT 约定默认适用于所有 SAT-governed 项目（含外部项目），F 编号 / BACKLOG /
> docs 均为项目局部真相，互不复用。`artifacts.model=external|none` 是显式 opt-out，改走项目
> 原生 issue / doc / 命令 / worktree / PR / review 约定；kernel / upstream 规则只在
> `project.kind=pi-downstream`（含 SAT 自身）适用。

| 对象 | 开发 SOP 中的位置 | 规则 |
|---|---|---|
| F 编号 | `kickoff` | 默认（F123.2）：实现前分配项目内下一个 Fxxx；创建 `docs/features/Fxxx-*.md`；`external` / `none` opt-out 项目按其原生约定 |
| BACKLOG | `kickoff` + `completion` | 默认：实现前加行；close 保留 done 行并更新状态（项目 override，不删除）；opt-out 项目不要求 |
| `AGENTS.md` | 全局项目事实 | 项目命令 / 分支 / 环境 / 约束；与迁移源 `docs/SOP.md` 的流程规则冲突时以 SAT `AGENTS.md` 为准；SAT 叙事按此适配；安全 / 身份 / review / 不可逆边界不放宽 |
| `docs/SOP.md` | Clowder 猫猫开发 SAT 的工作 SOP / 迁移源 | 保持现状；流程适配到 `docs/sop/develop-sop.md`，不作为 SAT 运行真相 |
| `docs/sop/develop-sop.md` | SAT 人类叙事基线 | 从 `docs/SOP.md` 迁移适配；与机器定义同步；drift 检查 |
| `docs/plans/` | `plan` | 跨组件 / 状态 / 依赖时写计划 |
| `UPSTREAM.md` | `impl` | 仅 `project.kind=pi-downstream`（含 SAT）：任何 upstream 文件变化记录 divergence |
| `KERNEL_GAPS.md` | `impl` | 仅 `project.kind=pi-downstream`（含 SAT）：kernel patch 必须记录可复现失败 |
| `BACKLOG.md` | `kickoff` / `completion` | 项目局部 feature index；done 行保留（opt-out 项目不要求） |

## 7. 迁移、版本与评估

### 7.1 迁移阶段

| Phase | 内容 | 出口 | 不改什么 |
|---|---|---|---|
| P0（本文） | 设计 + 开发 SOP 草案 + skill 清单 | operator review | 产品代码、`docs/SOP.md`、`docs/sop/develop-sop.md` |
| P1 | 先删除 legacy orphan `sop-definitions/development.yaml` + `scripts/sop-definitions.mjs`；再落 `sop-definitions/develop-sop.yaml` + schema 校验 + codegen / check | legacy 孤儿不存在；`check:sop-definitions` 通过；非法定义被拒 | worker 注入 |
| P2 | base skills 落地 + manifest 分层元数据 + `assets/sop-assets/develop-sop/workflow-triggers.yaml` + 静态校验 | base / SOP skill、role base prompt、workflow / next_role 可校验 | agent SOP binding |
| P3 | `AgentConfig.sopDefinitionId + roleId` + thread context + prompt / skill plan + worker 注入 + `sopTrace` | generic / SOP-bound agent 的 prompt / skill plan 可观测；缺 role / prompt asset fail closed | 旧 thread 默认行为（base-only） |
| P4 | 开发 SOP dogfood（四角色 agents）+ compliance eval + close | 一个真实开发 thread 走完；AC 证据齐全 | 不强制全量 SOP |

**不搞大爆炸：**

**F089.1 legacy 处置（已定，删除）：** 删除 `sop-definitions/development.yaml` 与
`scripts/sop-definitions.mjs`。它们是 task-first / WorkflowSop 时代的 orphan：
旧 schema、脚本硬编码、无 npm script、无生成物、无 import；legacy boundary
已禁止它们作为当前 baseline。历史保留在 git，不迁入 legacy 目录，避免 F089.1
在同目录出现两套 schema。

- 现有 `rich-messaging` 继续可用；P2 只加层元数据，不改内容语义。
- P3 之前 worker 仍只注入 rich-messaging；P3 之后 generic agent 只加载 base，
  SOP-bound agent 才加载对应 SOP skill。
- `docs/SOP.md` 在 P4 之前保持现状；P4 把开发 SOP 叙事迁到
  `docs/sop/develop-sop.md`，并决定是“生成摘要”还是“保留叙事 + drift 检查”。

**A/B/C/D 退役：** 它们是 V1 测试成员，不再作为目标 fixture。P4 dogfood
前按四个开发 role 创建 role agents（architect / coder / reviewer / acceptor）；测试可临时绑定旧成员，但不能把 A/B/C/D 写进 SOP 或长期 catalog。

### 7.2 版本

| 对象 | 版本策略 |
|---|---|
| SOP definition | semver + `sha256(canonical yaml)` revision；语义变化升 version |
| catalog | `version: 1`；新增 skill 是 minor；删除 / 改名是 breaking |
| skill | 内容 hash；`skillId@hash` 记录在 plan trace |
| thread binding | pin `sopVersion + sopRevision`；重绑显式 |

> **status 生命周期：** `draft → active` 是运行时可绑定性翻转，不改变
> definition 内容语义，因此不升 `version`；内容语义变化仍按上表升 version 并
> 重算 revision。F089.3 的 active 翻转由 F089.4 dogfood 验收，失败可回退 draft。
>
> **升 version 触发条件（F119 明确）：** `roles` / `stages` / `gates` / `rules` 增删 →
> semver minor；stage `skills[]` 或 base/SOP 注入策略变化 → semver minor；纯文案 /
> 注释 / revision 重算 → 只更新 revision，不升 version。

### 7.3 评估

| 层 | 评估 | 时机 |
|---|---|---|
| 编译期 | schema / 引用 / 分层 / 冲突 / secret / revision | P1 |
| 运行期 | plan 解析 / base 在场 / 路径安全 / 降级行为 | P3 |
| SOP compliance | 当前人工 / review；F121 只对 `quality-evidence` 提供 advisory command 求值，其余 49 条为 `manual_only`；完整 predicate evaluator / 复放 trace 未实现 | v0.13.0 dogfood / compliance eval 仍 pending |
| 观测量 | F111 已提供 `SopTurnTrace` 读模型 + `sop.*` 日志事件 + `check:sop-doc-sync`；绑定率 / plan 失败率 / skill 触发率等指标汇总仍未建仪表盘 | P3 已落观测原语；P4 起聚合 |

**SOP compliance eval 的边界：**

- 只自动判断有稳定机器证据的 predicate；语义规则保持 `manual_only`。
- F121 仅对 `quality-evidence` 的 `command_pattern` 做 advisory 求值；其余 predicate
  （`changed_files_require_command` / `git_state_predicate` / `path_exists` 等）仍只能按
  人工证据核对，不得计为自动通过。advisory `pass` 也不是 gate / acceptance 证据。
- 不因为“eval 绿”就宣称完成；eval 不是 acceptance。
- 不把 Clowder 的 predicate 全量搬过来；先实现 SAT 真正需要的子集。
- `docs/features/F089/compliance-eval.md` 是 v0.1.0 的一次性评估；v0.11.0–v0.13.0（50 rules /
  40 skills / F092 动态选人 / F095–F123 能力）的重跑仍未完成。

### 7.4 回滚

- `detach` thread 绑定 → base-only；保留历史与旧 session。
- 删除 / 禁用某个 SOP skill → 编译期阻止；已绑定 thread 降级 base-only +
  `sop.plan_invalid`，不静默换版本。
- 回滚 catalog 版本 → 重新部署；thread 绑定 revision 不可用则 base-only。
- 不删除历史 trace；审计需要知道当时用了什么。

## 8. 非目标

- 不在本 feature 实现产品代码、数据库迁移、worker 改造、Hub UI。
- Clowder 只读参考；不引入其包 / 数据 / 凭据，不把其命令当 SAT runtime 基线。
- 不新建第二套 skill registry、第二套 backlog、第二套 SOP 状态机。
- 不把开发 SOP 写进全局 base；未绑定 thread 不隐式获得开发 SOP。
- 不引入 task-first / custody / Clowder 命令作为 runtime 基线。
- 不自动同步 Clowder skill；只做显式 upstream review。
- 不把 SOP 当权限系统；授权仍由 credential / approval / operator 硬门负责。

## 9. 待 operator review 的价值取舍

所有待拍板项已打包到
[`DP-F089`](decision-packets/2026-12-10-dp-f089-sop-platform.md)；本节不再维护
第二份决策表。当前摘要：agent-first SOP binding；thread 显式绑定 SOP 并注入
`sop.md`；开发 SOP 四角色；6 stage；fresh_context / plan 是 skill / lane、
acceptance 是 completion gate；merge 由 coder / merge owner 执行，operator
只在硬门触发。

## 10. 参考

- `docs/SOP.md` — Clowder 猫猫开发 SAT 的工作 SOP / 迁移源；SAT 目标叙事 `docs/sop/develop-sop.md`
- `docs/features/F089/current-sop-review.md` — 当前 SOP 逐节 review 与适配结论
- `docs/architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md` — F089 Decision Packet（已拍板）
- `docs/architecture/skill-migration.md` — 冻结的 skill 迁移矩阵与 must-survive
- `docs/architecture/0005-thread-first-runtime.md` — thread-first 方向
- `docs/architecture/0019-a2a-runtime-chain-as-built.md` — 当前实现真相
- `docs/reuse/sop-bulletin.md` — SOP bulletin deferred 结论
- `packages/superagentteam-skills/manifest.yaml` — 现有 curated catalog
- `packages/superagentteam-pi-adapter/src/session/resource-loader.ts` — 显式 skill path
- `packages/superagentteam-daemon/src/domains/workers/pi-spawn.ts` — worker skill 注入
- Clowder：`docs/SOP.md`、`sop-definitions/development.yaml`、`cat-cafe-skills/manifest.yaml`

[宪宪/deepseek-flash🐾]
