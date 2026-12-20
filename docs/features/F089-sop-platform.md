---
feature_ids: [F089]
related_features: [F018, F019, F007]
topics: [sop, sop-platform, skill-layering, isolation, development-sop]
doc_kind: spec
status: in-progress
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-08
updated: 2026-12-15
source_decision: "operator 2026-12-08: 调研 Clowder 开发 SOP，产出 SAT 的 SOP 平台设计 + 第一份开发 SOP 定义，交 operator review；设计通过前不做实现。Operator correction: 开发 SOP 本身覆盖代码开发、代码 review、需求验收；未来其他 SOP 是别的领域（如小说撰写，尚不确定），不是 review/release/docs/research 各自独立成 SOP。"
---

# F089: SOP 平台化 — 定义模型、分层隔离与第一份开发 SOP

> **Status: in-progress — F089.4 dogfood done；close pending。** D1–D15 已拍板；
> design PR #452 已合并 `4b6fd5f2`；F089.1–F089.3 已合入（#463 / #465 / #467 /
> #469）。Canonical machine definition 是 `sop-definitions/develop-sop.yaml`，
> 由 `check:sop-definitions` 校验。F089.4 的 narrative（#471）、alpha dogfood
> （thread `thread:0fdeaa8e...`，5 个 turn）与 compliance eval 已完成；F089
> close 仍待独立愿景守护 + operator 硬门，不把 dogfood 外推为整体验收。
>
> **执行边界：** 本设计在隔离 worktree 完成；Clowder 只读参考，不引入其包 /
> 数据 / 凭据；不接触 runtime 3005 / 3014。
>
> **Runtime feature mandatory pre-read：** 实现前先读
> `docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0019-a2a-runtime-chain-as-built.md`、F018/F089 设计。
> 本 feature 不得在 runtime 内另造第二套 SOP 状态机、第二套 skill registry 或
> 与 thread-first 冲突的执行锚。

## Why

SuperAgentTeam 的 A2A 底座已经具备 thread / invocation / queue / turn / worker /
credential，以及 scheduler 与 hold。下一步不是再加一个协作原语，而是让团队
可以“按某类工作的工作流”协作：同一套 A2A runtime 上，开发团队按开发 SOP
工作，未来其他领域团队按自己的 SOP 工作。

当前缺四件事：

1. **SOP 没有机器可读定义。** 当前 `docs/SOP.md` 是 Clowder 猫猫开发 SAT 的
   工作 SOP（迁移源），项目事实散落在 `AGENTS.md`；SAT 目标叙事
   `docs/sop/develop-sop.md` 还没有迁移落地，skill 路由只在 skill 正文和人的
   记忆里。
2. **skill 没有分层。** 现有 curated catalog 有 3 个 skill（其中两个是 W0a
   占位，F089 清理删除），A2A worker 实际只注入 `rich-messaging`；没有
   “所有 SOP 共用的基础协作层”，也没有
   “只属于某个 SOP 的专属层”。
3. **SOP 没有执行边界。** 没有定义 SOP 绑定在 thread / feature / task /
   project 哪一级，状态、上下文、记忆、产物、工具策略、gate、schedule / hold
   如何隔离；同一 thread / 团队跑多个 SOP 时没有冲突规则。
4. **角色定义与 prompt 资产没有运行时落点。** 角色目前只在 SOP 草案 /
   `AgentConfig` 展示字段；A2A worker prompt 没有注入 `roleDescription`，
   也没有按 SOP 隔离的 role / workflow prompt。Clowder 的
   `workflow-triggers.yaml` 是 S6 prompt 片段，不是可复用的运行时状态机。

如果直接把开发 SOP 写进全局 base，后续任何领域 SOP 都会互相污染；如果每个
SOP 各自带一套 skill 注册表，又会分裂真相源。F089 先定义平台层，再给出
第一份开发 SOP 定义。

## What

交付三份设计物，加一项 operator 已授权的 catalog 清理（唯一产品代码改动）：

1. **平台设计**：`docs/architecture/0022-sop-platform.md`
   - SOP definition schema（id / domain / version / stages / skills / hard rules /
     pitfalls / artifacts / gates / roles）
   - 三层 skill 架构：基础协作层 → SOP 专属层 → 任务临时层
   - 隔离模型：agent-first SOP binding + thread 显式绑定、状态 / 上下文 / 记忆 / 产物 / 工具策略 / gate /
     schedule / hold 的边界
   - 角色定义 / 角色间 workflow / SOP asset prompt 的落点与加载顺序
   - 运行时接入：daemon 解析 → worker 显式 skill / prompt 路径 → 可观测
   - 版本、迁移、评估与回滚
2. **第一份开发 SOP 草案**：
   - 机器定义：`docs/features/F089/development.sop.draft.yaml`
   - 人类摘要：`docs/features/F089/development-sop.summary.md`
   - 角色 workflow / prompt 草案：
     `docs/features/F089/workflow-triggers.draft.yaml`
3. **基础协作 skill vs SOP 专属 skill 清单 / 映射**：
   - `docs/features/F089/base-vs-sop-skills.md`

## 范围

- **在范围内**：SOP 平台的设计边界、schema、分层、隔离、运行时方案、迁移
  阶段、开发 SOP 草案、skill 清单与映射、与 F 编号 / BACKLOG / AGENTS 的映射。
- **不在范围内**：除已授权 catalog 占位清理外的产品代码、数据库迁移、
  daemon / worker 改造、Hub SOP UI、真实 SOP compliance evaluator、
  `docs/sop/develop-sop.md` 的正式迁移。
- **不重复**已冻结的 8R / 20A / 1W / 18D / 14X skill 迁移矩阵；平台层建在
  `docs/architecture/skill-migration.md` 之上，只补“分层 + 加载 + 隔离”这一层。

## Catalog cleanup provenance

`superagentteam-verify` / `superagentteam-review` 是 F002 W0a 的 catalog 占位。
operator 在 thread 中明确授权：“这两个 skill 是之前 task-first 遗留项，我觉得
可以删除了，你调查看看”（message `0001796820662434-003844-7e1dd177`）。
调查确认 daemon / worker / UI 没有消费者，worker 只注入 `rich-messaging`，
因此删除这两个目录、manifest 条目、README 提及和测试期望。这是本设计分支
唯一的产品代码改动；不含 daemon / worker / runtime 行为变化。

## Acceptance Criteria

- [x] AC-1：平台设计覆盖 SOP schema、三层 skill 架构、隔离模型、运行时接入、
  版本 / 迁移 / 评估 / 回滚，并区分机器真相与人类叙事。
- [x] AC-2：开发 SOP 草案同时提供机器定义与人类摘要；覆盖代码开发、代码
  review、需求验收、合入与 close；包含 stages / lanes、五轴风险路由、证据 /
  gate、must-survive 规则，以及与 F 编号 / BACKLOG / AGENTS 的映射。
- [x] AC-3：基础协作 skill vs 开发 SOP 专属 skill 清单完整；明确复用现有
  `packages/superagentteam-skills` catalog，不新建第二套 skill registry。
- [x] AC-4：设计明确回答“SOP 绑定在哪一级（agent / thread）”“thread 是否
  绑定 SOP”“同一 thread / 团队跑多个 SOP 怎么办”“运行中是否 pin 版本”
  “如何保证 base 先于 SOP”“如何观测用了哪个 SOP / skill”
  “AgentConfig.sopDefinitionId + roleId 如何映射 SOP role”“开发 SOP 四角色如何映射 stage”。
- [x] AC-5：迁移方案是渐进的，不搞大爆炸；设计通过前 `docs/SOP.md` 保持
  现状，`docs/sop/develop-sop.md` 不提前落文件；除 operator 已授权的 catalog
  占位清理外，产品代码零改动。
- [x] AC-6：operator review 通过后，才进入 F089.1 实现阶段。
- [x] AC-7：角色定义、role prompt、workflow 提示与 SOP assets 有明确落点；
  按 `sopId` 参数化，新增其他 SOP 不需要改 daemon；`roleDescription` 不被当作
  权威运行时定义。

> AC 证据逐条见
> [`F089/compliance-eval.md`](F089/compliance-eval.md) §7。AC 满足不等于
> feature close；close 仍需独立愿景守护 verdict 与 operator 硬门。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f089-sop-runtime.test.ts`
  （real-worker E2E；F089.3 PR #467 的 E2E-B attestation；CI `e2e-browser` /
  `tests` 通过）。
- U: n/a — 本 feature 未新增 Hub SOP UI；绑定 / trace 通过 API 与运行时观测。
- P: n/a — 产品路径由 F089.4 alpha dogfood 走查；不是 UI 交互 feature。

## 交付物

| 交付物 | 路径 | 状态 |
|---|---|---|
| 平台设计 | [`docs/architecture/0022-sop-platform.md`](../architecture/0022-sop-platform.md) | draft-for-review |
| 开发 SOP 机器定义草案 | [`docs/features/F089/development.sop.draft.yaml`](F089/development.sop.draft.yaml) | draft |
| 开发 SOP 人类摘要 | [`docs/features/F089/development-sop.summary.md`](F089/development-sop.summary.md) | draft |
| 角色 workflow / prompt 草案 | [`docs/features/F089/workflow-triggers.draft.yaml`](F089/workflow-triggers.draft.yaml) | draft |
| base vs SOP skill 清单 / 映射 | [`docs/features/F089/base-vs-sop-skills.md`](F089/base-vs-sop-skills.md) | draft |
| 当前 SOP 逐节 review / 适配结论 | [`docs/features/F089/current-sop-review.md`](F089/current-sop-review.md) | draft |
| Clowder SOP → SAT SOP 隔离映射 | [`docs/features/F089/clowder-sop-isolation-mapping.md`](F089/clowder-sop-isolation-mapping.md) | active |
| Clowder 开发 SOP 动作清单 → SAT 现状与待办 | [`docs/features/F089/clowder-dev-sop-action-gap.md`](F089/clowder-dev-sop-action-gap.md) | active（F089 close 前补齐动作缺口） |
| Decision Packet（D1–D15） | [`docs/architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md`](../architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md) | 15 decided / 0 open / 0 confirm |

> F089.1–F089.4 落地后，canonical 资产为 `sop-definitions/develop-sop.yaml`、
> `docs/sop/develop-sop.md`、`sop-assets/develop-sop/workflow-triggers.yaml`；
> 本表的 draft 条目保留设计阶段历史，不再作为运行时真相。

## Phases（设计通过后）

| Phase | 内容 | 出口 |
|---|---|---|
| F089.1 | 先删除 legacy orphan `sop-definitions/development.yaml` + `scripts/sop-definitions.mjs`；再落机器定义 + schema 校验 + compile/check 脚本；校验 role / stage / asset 引用；`docs/SOP.md` 仍是 Clowder 迁移源，SAT 叙事目标 `docs/sop/develop-sop.md` | legacy 孤儿不存在；`check:sop-definitions` 能拒绝非法定义；docs 与 machine 无静默漂移 |
| F089.2 | 基础协作 skill + catalog `layer/sops/load` + `sop-assets/develop-sop/workflow-triggers.yaml`（+ optional roles/*.md）；静态校验 | base / SOP skill、role base prompt、workflow / next_role 全部可校验；worker 尚未按 SOP 注入 |
| F089.3 | agent SOP binding + thread 显式绑定 + skill / prompt plan 解析 + worker 注入 + turn trace；创建 role agents | generic / SOP-bound agent 的 skill / prompt 集合可观测且符合分层；deferral 账本清空/删除（10 个 dev skills 六道门迁完）；`revision = sha256(canonical_json)`；daemon 侧 realpath containment 独立复验；6 个保留 predicate 的 key 白名单 |
| F089.4 | 开发 SOP dogfood + compliance eval + close | 至少一个真实开发 thread 按开发 SOP 走完；AC 证据齐全 |

**Phase status（2026-12-13）：** F089.1 done（PR #463 / merge `5d6156bc8`）；
F089.2 done（PR #465 / merge `a33a42a7d`）— 6 base skills、catalog
`layer/sops/load`、canonical `sop-assets/develop-sop/workflow-triggers.yaml`、
secret / membership / workflow 静态校验；F089.3 done — runtime slice
（Slice A+B+C）PR #467 / merge `b0f74723b`（agent/thread SOP binding、
prompt / skill plan、worker 显式注入、`SopTurnTrace`、runtime realpath
containment、revision drift、rebind/detach session seal、definition
revision）；Slice D PR #469 / merge `375b74170`（10 个 dev skill 六门迁移、
deferral 账本清空、role agents 模板 + registry 校验）。F089.3 出口：
账本清空 ✓ / revision ✓ / predicate key 白名单 ✓ / daemon realpath ✓ /
role agents 模板 ✓（实际实例化随 F089.4 dogfood 启动）。F089.4 dogfood
done — narrative #471 / merge `c804ab872`；alpha thread
`thread:0fdeaa8e4211d9b384b72522addb6956` 的 5 个 turn 全绿（architect →
coder → reviewer exact HEAD `2be2dd7c4` → coder merge PR #474 / merge
`d154d372b` → acceptor `accepted`，范围限定）；compliance eval 见
`F089/compliance-eval.md`。F089 close 仍待独立愿景守护 + operator 硬门。

**F089.4 review deltas（2026-12-13）：** operator review 追加以下 delta，均在
alpha dogfood 之后、尚未被 dogfood trace 覆盖：

- **Architect 测试设计**：`development` 定义新增 `kickoff-test-design` hard rule；
  architect 负责测试层级 / 真实入口 / 前后端 E2E / 集成覆盖 / 数据环境 / 失败判据 /
  AC 覆盖映射。definition revision 从 `d609d278...` 前进到 `8012c0d0...`（50 rules）。
- **Thread SOP stage bulletin**：`ThreadSopBinding.bulletin`（stage / version /
  batonHolder / nextSkill / resumeCapsule）作为 thread-first 告示牌；
  `PATCH /api/threads/:id/sop-stage` 与 worker
  `superagentteam_update_workflow_stage` 更新，`SopTurnTrace.stageHint` 记录；
  `f089-sop-runtime.test.ts` 覆盖 API CAS + worker tool E2E。它不是
  `WorkflowSop` / backlog 状态机，不控制球权或 gate。
- **SOP skill loading（2026-12-13 operator direction）**：SOP-bound agent 加载
  该 SOP 的完整 `skills[]`；role 只决定 role prompt / gate 责任，不再按 role
  收窄 skill。generic agent 仍 base-only。该变更在 dogfood 之后，尚未被
  dogfood trace 覆盖。
- **Core SOP skill gaps（2026-12-13）**：补齐 `fresh-context-review` /
  `co-creation-docs` / `code-as-harness`，catalog 变为 20 skills（7 base +
  13 dev SOP）；`development` 升到 v0.2.0 / revision `a8cd0bed...`（50 rules）。
  三者均在 dogfood 之后，未被 dogfood trace 覆盖。
- **P1 support skills batch 1（2026-12-13）**：迁移
  `collaborative-thinking` / `source-audit` / `writing-skills`；catalog 变为
  23 skills（7 base + 16 dev SOP），`development` 升到 v0.3.0 / revision
  `4e6e1568...`（50 rules）。该批同样在 dogfood 之后，未被 dogfood trace 覆盖。
- **P1 support skills batch 2（2026-12-13）**：迁移 `self-evolution` /
  `incident-response`；catalog 变为 25 skills（7 base + 18 dev SOP），
  `development` 升到 v0.4.0 / revision `c4eec2bd...`（50 rules）。该批同样在
  dogfood 之后，未被 dogfood trace 覆盖。
- **P1 support skills batch 3（2026-12-13）**：迁移 `vision-rescue` /
  `eval-design`；catalog 变为 27 skills（7 base + 20 dev SOP），
  `development` 升到 v0.5.0 / revision `94e82005...`（50 rules）。P1 支撑
  skill 全部进入 catalog；该批同样在 dogfood 之后，未被 dogfood trace 覆盖。
- **P2 delivery batch 1（2026-12-13）**：迁移 `plain-language` /
  `tech-writing`（含 skill-local refs 适配）；catalog 变为 29 skills
  （7 base + 22 dev SOP），`development` 升到 v0.6.0 / revision
  `9e83aba9...`（50 rules）。该批同样在 dogfood 之后，未被 dogfood trace 覆盖。
- **P2 delivery batch 2（2026-12-13）**：迁移 `opensource-ops`（`MS-OPEN-1`）；
  catalog 变为 30 skills（7 base + 23 dev SOP），`development` 升到 v0.7.0 /
  revision `7ef34bca...`（50 rules）。该批同样在 dogfood 之后，未被 dogfood
  trace 覆盖。
- **P2 delivery batch 3（2026-12-13）**：迁移 `console-dev`，矩阵 D/W7 按当前
  SAT Console 面 re-scope 为 A；catalog 变为 31 skills（7 base + 24 dev SOP），
  `development` 升到 v0.8.0 / revision `a70e0e58...`（50 rules）。该批同样在
  dogfood 之后，未被 dogfood trace 覆盖。
- **SOP narrative v2 + Clowder 隔离映射（2026-12-14）**：`docs/sop/develop-sop.md`
  补齐 F092（主架构师、动态选人、模型多样性、`record_sop_gate`、硬失败唤醒）与
  DP-SOP-1 review 边界；按 Clowder 当前 `docs/SOP.md`（553 行）整理
  `F089/clowder-sop-isolation-mapping.md`。机器定义修掉 Clowder 产品快车道的
  `product_fast_lane`（SAT 代码始终需要非作者 review；docs / 机械走 fast lane），
  `development` 升到 v0.9.0。F089 close 仍待独立愿景守护 + operator 硬门。
- **SOP narrative v2.1（2026-12-14）**：按 operator 纠偏，`docs/sop/develop-sop.md`
  新增“愿景驱动（核心原则）”、SAT Runtime 单实例保护（P0）与 Alpha 验收通道
  （`superagentteam-runtime` `3005/3014`、`superagentteam-alpha` `3007/3016`）；
  移除文档内全部 Clowder / `docs/SOP.md` 引用，改为自包含。映射文档 §2/§3
  由“不采用”更新为“SAT 自有机制改写”；旧草案 YAML 标 superseded。
- **Skill refs migration batch 1（2026-12-15）**：对照 Clowder 源补齐已迁 skill
  缺失的 `refs/`——`feat-lifecycle`（feature doc 模板 / 需求 checklist / close-gate /
  delivery-intent / design-in-context / in-context observability）、`console-dev`
  （interaction-narrative）、`quality-gate`（vision-evidence-workflow）、
  `writing-skills`（mcp-tool-description-standard）、`debugging`（bug-diagnosis-capsule）、
  `request-review`（review-request-template）；不迁 Clowder 家规 / PR bot / 历史教训类
  refs。`sop-turn-plan` skill hash 扩到整个 skill 目录（含 refs），skills 测试加
  refs 链接闭合校验。
- **F105 Task base skill（2026-12-20）**：新增 base core
  `superagentteam-task`（F095–F104 task 操作知识）；catalog 变为 32 skills
  （8 base + 24 dev SOP）；见 `docs/features/F105-task-base-skill.md`。

## Dependencies

- F018 thread-first runtime（thread / invocation / session / worker / credential）
- F019 platform / team / SOP 分层命名
- `docs/architecture/skill-migration.md` 的冻结矩阵与 must-survive registry
- `packages/superagentteam-skills` 现有 catalog / manifest / 校验器
- pi `DefaultResourceLoader` 的显式 skill path 注入能力

## Risks

- **P1：把 SOP 写成串行状态机。** 缓解：stage 是告示牌 lane，不是强制流水线；
  设计明确“按风险选 lane”。
- **P1：SOP 技能污染 base。** 缓解：base > SOP > task 的加载与优先级；未绑定
  thread 只加载 base。
- **P1：运行中定义漂移。** 缓解：thread pin `sopId@revision`；每轮快照 skill
  plan；重绑必须显式。
- **P1：角色定义漂移。** `roleDescription` 是 agent overlay，不随 SOP 版本化；
  缓解：角色真相放 SOP YAML + `workflow-triggers.yaml`，每轮 trace 记录
  role base prompt / overlay 来源与 hash。
- **P1：全局 workflow 文件变成第二套真相。** 缓解：workflow 由
  `stages[].required_roles` + gate + 显式 A2A 决定；Clowder 式
  `workflow-triggers.yaml` 只作为 prompt 内容，不作为 runtime authority。
- **P2：skill 越权。** 缓解：skill 不能注册工具或改工具策略；工具权限仍由
  InvocationCredential 决定；catalog 路径做 realpath containment。
- **P2：SOP prompt 路径逃逸。** 缓解：daemon 只接受 SOP asset root 内的
  显式路径；拒绝绝对路径 / symlink escape / 跨 SOP 引用；缺失 fail closed。
- **P2：迁移大爆炸。** 缓解：P0–P4 分阶段；先 docs / 静态校验，再运行时。

## Resolved design choices

- **review 边界**：SAT 代码改动至少一个非作者 review；docs / 机械改动可走
  fast lane。`docs/SOP.md` 是 Clowder 猫猫开发 SAT 的工作 SOP / 迁移源；
  SAT 的 `docs/sop/develop-sop.md` 服从 SAT `AGENTS.md`（D1）。
- **角色 / prompt 落点**：角色目录在 `sop-definitions/<slug>.yaml` 的
  `roles[]`；role base prompt / workflow / next_role 在
  `sop-assets/<slug>/workflow-triggers.yaml`；`roleDescription` 是 agent
  overlay。workflow 由 stage required_roles + gate + 显式 A2A 决定；loader 按
  `sopId` 查 definition、按 `slug` 解析路径，新增 SOP 不改 daemon。
- **绑定默认值**：未绑定 SOP 的 thread 只加载 base 层；不做 project 级隐式
  SOP；SOP 必须由 agent 的 `sopDefinitionId + roleId` 与 thread 显式绑定
  共同启用（D4 / D7）。
- **同一 thread 多 SOP**：v1 一个 thread 只有一个 active SOP；跨领域工作新开
  thread；`sop.import` 放 v2（非阻塞设计选择）。
- **canonical 路径**：机器定义 `sop-definitions/*.yaml`（repo 根），开发 SOP
  目标为 `sop-definitions/develop-sop.yaml`（D11）；SAT 人类叙事目标为
  `docs/sop/develop-sop.md`，迁移源 `docs/SOP.md`。
- **版本 pin 粒度**：thread 绑定 pin `sopId@version@revision`；每轮记录 skill
  plan 与内容 hash；feature / task 只记录引用，不重复 pin（非阻塞设计选择）。
- **acceptance 范围**：acceptance 是 completion 内的 gate，不新增 stage；
  强制范围按五轴风险 + 结果类型路由（D2 / D6）。
- **skill 标识**：catalog / runtime / SOP 定义统一 `superagentteam-*` 稳定 ID；
  不维护逻辑名映射表（D12）。
- **convention graph**：单独 future feature 推进，推迟；排期时按 BACKLOG 规则
  分配 F 编号；F089 先用 `rg` / LSP / check scripts + 显式 references（D13）。
- **hotfix**：非作者 review；两周内做 keep / tune / rollback 升级 review（D14）。
- **结果定义**：约定的可验证结果——用户可见结果，或可验证的内部契约 / 行为（D15）。

D1–D15 已全部拍板，详见
[`DP-F089`](../architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md)。

[宪宪/deepseek-flash🐾]
