---
title: "F089 base collaboration skill vs development SOP skill — 清单与映射"
doc_kind: note
status: draft
created: 2026-12-08
updated: 2026-12-22
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# F089 base vs development SOP skills

> **用途：** 定义哪些 skill 属于“所有 SOP 共用的基础协作层”，哪些属于
> `development` SOP 专属层，哪些暂不加载。平台设计见
> [`../../architecture/0022-sop-platform.md`](../../architecture/0022-sop-platform.md)。
>
> **不重做迁移矩阵。** 每个 skill 的 R / A / W / D / X 决策与 must-survive
> 仍以 `docs/architecture/skill-migration.md` 为准；本文只增加“层归属 +
> 加载策略 + 目标 stage”这一轴。

## 1. 分层规则

| 层 | 判定问题 | 加载 | 例子 |
|---|---|---|---|
| **L0 宪章** | 不做就会失去身份 / 安全 / 证据底线？ | 始终在 system prompt | 身份常量、生产数据边界 |
| **base core** | 所有 SOP 都用得到，且不做就会破坏协作？ | 每个 worker 都注入 | 身份、A2A、决策、证据、安全、上下文 |
| **base presentation** | 跨 SOP 的回复表现能力？ | 每个 worker 都可用 | rich messaging |
| **SOP skill** | 只有某类工作流才需要？ | 绑定该 SOP 时注入 | tdd、merge-gate、acceptance |
| **task skill** | 只属于某个 thread / task？ | 显式附加；thread 结束失效 | 一次性迁移脚本说明（v2） |
| **deferred / re-scope** | 目标能力还没落地，或与 thread-first 冲突？ | 不注入 | custody / handoff 旧族 |
| **drop** | Clowder 产品面 / 生活面 / 媒体面？ | 永不进入 catalog | 迁移矩阵 X 行 |

**优先级：** `L0 > base core > base presentation > SOP > task`。低层不能放宽高层。

> **F119 update（2026-12-22）：** operator 明确「和开发 SOP 不相关的 skill 都应该是
> base」。因此 base 不再要求“所有 SOP 都会用”，而是默认承载跨领域通用能力；
> `layer: sop` 只保留开发 SOP 专属 stage / lane skill。当前 catalog 40 skills
> （27 base + 13 development SOP），权威归属见 `packages/superagentteam-skills/manifest.yaml`
> 与 `docs/features/F119-skill-migration-base-layering.md`。下面 F089 当轮的分层表
> 保留为历史依据，最新分层以 F119 为准。
>
> **F128 update（2026-12-27）：** operator 对着 live system prompt 复审后，把 8 个开发/方法论
> skill 移回 `layer: sop`（`code-as-harness` / `self-evolution` / `eval-design` /
> `vision-rescue` / `incident-response` / `source-audit` / `tech-writing` /
> `opensource-ops`），`writing-skills` 按 operator 决议保留 base。当前 catalog 40 skills
> （**19 base + 21 development SOP**），见 `docs/features/F128-system-prompt-slimming.md`。

> **D12 命名口径（2026-12-13）：** 本表正文中的短名（如 `quality-gate`、
> `merge-gate`）是 Clowder 源 skill 的对照名；SAT 的 SOP 定义、catalog 与
> runtime 一律使用 `superagentteam-*` 稳定 ID，不维护逻辑名到 runtime 的
> 第二套映射。短名只作阅读别名。
>
> **Role prompt 不是 skill。** 角色 base prompt / workflow / next_role 放在
> `sop-assets/<slug>/workflow-triggers.yaml`（长文可由 `base_prompt_file`
> 指向 `roles/<role-id>.md`），由 SOP prompt plan 加载；它们不进 skill
> catalog，也不改变工具权限。

## 2. base core skill（7 个；`superagentteam-task` 由 F105 新增）

| skill（目标名） | 覆盖 | 内容锚点 | 与 L0 的分工 |
|---|---|---|---|
| `superagentteam-identity` | 身份与团队 | 身份常量、签名、禁止冒充、role / team、项目命名（SuperAgentTeam vs codeteam） | L0 只写“我是谁 / 不能冒充”；skill 写 roster、签名格式、命名迁移 |
| `superagentteam-a2a` | A2A 协作 | post / cross / multi_mention / thread_context、queue、hold、@ 路由、loop guard、投递回执、cross-thread 规则 | L0 只写工具契约与“文本 @ 不路由”；skill 写场景与失败处理 |
| `superagentteam-task` | 任务系统 | F095–F104 task 操作知识：载体选择、四类任务、ownership/CAS、handoff、dispatchGate、Action Lease、wait/tracking、常见错误（F105） | L0 只写 task 工具契约与铁律；skill 写选择、生命周期与失败模式 |
| `superagentteam-decision` | 决策 | 决策漏斗、可逆性、接 / 退 / 升、Push Back、Decision Packet、何时找 operator | L0 只写“不可逆 / 愿景 / 僵局找 operator”；skill 写判断步骤 |
| `superagentteam-evidence` | 证据 | fresh command run、implemented→accepted 状态、source audit、claim 边界、memory / recall 路由 | L0 只写“无证据不宣称完成”；skill 写证据阶梯与报告格式 |
| `superagentteam-safety` | 安全 | 生产数据边界、secret、不可逆操作、runtime 单实例、工具策略、权限 | L0 只写铁律；skill 写检查清单与升级路径 |
| `superagentteam-context` | 上下文 | session / context 管理、压缩、handoff、memory 路由、skill 加载规则 | L0 只写“先读真相源”；skill 写 handoff / 压缩 / 技能路由方法 |

**F089.3 / F105 status（历史）:** the seven base core skills are in
`packages/superagentteam-skills/skills/` with manifest `layer: base`; the ten
development SOP skills below are now in the catalog with `layer: sop` /
`sops: [development]`. The deferral ledger is empty. Six-gate evidence is in
[`skill-migration-evidence.md`](skill-migration-evidence.md).

**F119 status:** base 扩为 27 个：上述 7 个 + `superagentteam-task` + 8 个迁移
（receive-handoff-grounding / thread-orchestration / cross-thread-sync /
cross-cat-handoff / memory-navigation / memory-search-best-practices /
workspace-navigator / schedule-tasks）+ 11 个通用方法论（collaborative-thinking /
source-audit / plain-language / tech-writing / code-as-harness / writing-skills /
self-evolution / incident-response / vision-rescue / eval-design / opensource-ops）。
开发 SOP 专属 13 个保持 `layer: sop` / `sops: [development]`。

**F128 status:** base 收敛为 19 个（上述 27 个去掉 8 个移回 SOP 的开发/方法论 skill：
code-as-harness / self-evolution / eval-design / vision-rescue / incident-response /
source-audit / tech-writing / opensource-ops；`writing-skills` 保留 base）；development
SOP 专属扩为 21 个（原 13 + 8）。

**base core 的准入标准：**

1. 所有 SOP 都会用到。
2. 不加载会直接破坏协作 / 安全 / 证据。
3. 内容短、稳定、不依赖具体领域工具。
4. 不重复 L0；只展开“怎么做”。
5. 不引用某个 SOP 的 gate / artifact。

## 3. base presentation skill

| skill | 归属 | 说明 |
|---|---|---|
| `superagentteam-rich-messaging` | base presentation | 已有；跨 SOP 的结构化回复能力。不是协作底线，但所有 worker 可用。 |

**不放进 base core 的原因：** 纯文本回复仍然合法；rich messaging 是表现层，
不是每个 turn 都必须使用。

## 4. development SOP skill

### 4.1 现有 repo-local skill（F089 cleanup 后）

| skill | 层 | 目标 stage | 说明 |
|---|---|---|---|
| `superagentteam-rich-messaging` | base presentation | 任意 | 见 §3 |

**已删除：** `superagentteam-verify` / `superagentteam-review` 是 F002 W0a
为验证 curated allowlist 写的 catalog 占位（N1/N2），不是 task-first runtime
代码；它们没有 daemon / worker / UI 消费者，内容被开发 SOP 的
`quality_gate` / `review` 车道取代。F089 清理它们，避免 catalog 继续展示
“看起来可用、实际未注入”的 dev skill。

**开发 SOP 的目标 skill** 不是这两个占位，而是 §4.2 的迁移 skill 与
`quality-gate` / `request-review` / `receive-review` / `merge-gate` 等。

### 4.2 从冻结迁移矩阵进入开发 SOP 的 skill

> 决策列沿用 `docs/architecture/skill-migration.md`；`target` 列是本文新增的
> SOP 层 / stage 归属。没有列的 skill 保持矩阵原决策，不自动进入 catalog。

| skill | 矩阵决策 | SOP 层 | 目标 stage | 备注 |
|---|---|---|---|---|
| `feat-lifecycle` | A | SOP-dev | `kickoff` / `completion` | 迁移时必须保留 MS-LIFE-1；F 编号 / BACKLOG 真相 |
| `writing-plans` | R | SOP-dev | `plan` | 保留计划 / 验收 / 工作单元方法 |
| `worktree` | A | SOP-dev | `impl` | 只教 worktree 内纪律；创建 / 销毁归 daemon / operator CLI（MS-WT-1） |
| `tdd` | R | SOP-dev | `impl` | dry-run 必须真跑 RED→GREEN |
| `debugging` | A | SOP-dev | `impl` | 取证链换成 SAT 的 run_events / pi session / trajectory |
| `quality-gate` | A | SOP-dev | `quality_gate` | 保留 spec 合规 + 愿景对照；命令换 SAT（MS-QUAL-1） |
| `fresh-context-review` | A | SOP-dev | `fresh_context` | finding generator，不是 approval |
| `request-review` | A | SOP-dev | `review` | reviewer 选择 / review packet；MS-REVIEW-1..5 |
| `receive-review` | A | SOP-dev | `review` | Red→Green + 收口；MS-REVIEW-1..5 |
| `merge-gate` | W | SOP-dev | `merge` | merge-owner runbook + operator 硬门；MS-MERGE-1..8 |
| `co-creation-docs` | A | SOP-dev | `kickoff` / `merge` | docs lane；按项目 docs 规则适配 |
| `source-audit` | R | SOP-dev | `kickoff` / `review` | 外部高风险 claim 审计 |
| `self-evolution` | A | SOP-dev | `completion` / 事后 | 复盘 / 蒸馏；不接能力进化产品入口 |
| `code-as-harness` | A | SOP-dev | 任意（重复摩擦） | 证据确认重复摩擦后修 harness |
| `collaborative-thinking` | R | SOP-dev | `kickoff` / `plan` | brainstorm / 收敛 |
| `vision-rescue` | R | SOP-dev | 任意（绝境） | 五步突破框架 |
| `incident-response` | A | SOP-dev | 任意（事故） | 止损 / 复盘 |
| `plain-language` | A | SOP-dev | `kickoff` / `acceptance` / `completion` | 讲给没跟进的人；消费者验证 |
| `tech-writing` | A | SOP-dev | `plan` / 文档交付 | 对外文章；不是所有 feature 都需要 |
| `writing-skills` | A | SOP-dev | 元风险 / skill 变更 | 软硬同重；不写模型已知的通用教程 |
| `acceptance`（新） | N | SOP-dev | `acceptance` | 隔离验收环境、真实入口、对照 AC；见 §4.4 |

**注意：** 上表是“目标归属”。截至 2026-12-13，核心链 12 个已全部迁移：
`fresh-context-review` / `co-creation-docs` / `code-as-harness` 已进入
`packages/superagentteam-skills` 并接入 `development` v0.2.0；其余支撑 skill
仍按需 re-scope，进入 catalog 前仍需过 `skill-migration.md` §6 六门（矩阵行 /
源快照 / 静态检查 / 非作者 review / dry-run / 路由对账）。

P1 支撑批次 1 已迁移：`collaborative-thinking` / `source-audit` /
`writing-skills`（`development` v0.3.0）。其余支撑 skill 仍按 inventory 分批。

P1 支撑批次 2 已迁移：`self-evolution` / `incident-response`
（`development` v0.4.0）。

P1 支撑批次 3 已迁移：`vision-rescue` / `eval-design`（`development` v0.5.0）；
至此 P1 支撑 skill 全部进入 catalog。剩余交付类（`plain-language` /
`tech-writing` / `opensource-ops` / `console-dev`）按 P2 分批。

P2 交付批次 1 已迁移：`plain-language` / `tech-writing`（`development` v0.6.0）；
两者均带 must-survive（`MS-PLAIN-1` / `MS-TECH-1`），skill-local refs 同步适配。
剩余 `opensource-ops`（W8 门）与 `console-dev`（矩阵 D/W7，需 re-scope）待定。

P2 交付批次 2 已迁移：`opensource-ops`（`development` v0.7.0；`MS-OPEN-1`）。
支撑 skill 只剩 `console-dev`（矩阵 D/W7，需 operator 决定是否 re-scope）。

P2 交付批次 3 已迁移：`console-dev`（`development` v0.8.0）。按当前 SAT
`packages/superagentteam-web` / `tokens.css` / `docs/design` / 0021 U 层现状，将矩阵
D/W7 re-scope 为 A（适配复用）；至此支撑 skill 迁移完结。

### 4.3 需要 re-scope 的旧多 Agent skill

以下 skill 来自 task-first 时代，不能直接按原矩阵进入 thread-first SOP：

| skill | 原矩阵决策 | 建议 | 原因 |
|---|---|---|---|
| `custody-recognition` | A | re-scope 到 F018 A2A 能力 | task-first custody 已冻结；thread-first 没有 Task 锚 |
| `receive-handoff-grounding` | A | re-scope | 旧 handoff / waits；需映射到 A2A dispatch / receipt / provenance |
| `cross-cat-handoff` | D | re-scope | 与 post / cross_post / action carrier 的关系需重定义 |
| `cross-thread-sync` | D | re-scope（可能升 base） | 跨 thread 通知是 A2A 基础能力，不一定属于某个 SOP |
| `thread-orchestration` | D | re-scope | sub-thread / parallel orchestration 需按 F018 多线程能力重写 |
| `expert-panel` | D | re-scope | 多猫辩论依赖 multi_mention / parallel；先确认产品形态 |
| `schedule-tasks` | D | re-scope | F086 scheduler 已落地；skill 需按 SAT 实际工具重写 |

**处理原则：** 这些 skill 不进入开发 SOP 的 v1 catalog；在 F089.2 / F089.3
时逐项 re-scope。不要为了“矩阵看起来完整”而先加载不可执行的 skill。

### 4.4 新增 `acceptance` skill 的范围

`acceptance` 是开发 SOP 的 stage skill，不是独立 SOP。内容建议：

- 已合入改动：在隔离验收环境（alpha / acceptance checkout）验证；
- 未合入改动：在 feature checkout 验证；
- 真实入口、真实交互、对照 AC；
- 记录 environment、commit SHA、操作步骤、结果、gap；
- 明确 `implemented / verified locally / merged / live / accepted` 的区别；
- 不把生产用户数据当第一次测试。

**F089.3 resolution:** `superagentteam-acceptance` is now a SAT-specific skill
(decision N, no Clowder source) in the catalog; F089.4 will exercise it on the
development SOP dogfood.

## 5. 不加载 / 永不加载

| skill 组 | 处理 | 原因 |
|---|---|---|
| 迁移矩阵 X 行（媒体 / IM / 生活 / Collective / 内容制作） | 永不进入 catalog | Clowder 产品面 / 生活面，不属于 SAT code agent |
| 迁移矩阵 D 行（UI / browser / guide / rich UI 等） | 目标 W 落地后再评估 | 依赖尚不存在的 Hub / Console 面 |
| memory-navigation / memory-search-best-practices | F119 已迁为 base | F109 已补 message-mode 检索源；不再 defer |
| task-first custody / handoff / dispatch 旧族 | 不按原样迁移 | 与 F018 thread-first 冲突 |

## 6. Catalog 元数据建议

在现有 `packages/superagentteam-skills/manifest.yaml` 条目上增加：

```yaml
- skillId: superagentteam-a2a
  path: skills/superagentteam-a2a
  sourceKind: repo-local
  category: collaboration
  layer: base
  sops: []
  load: always
  not_for: [...]
  output: "..."
  next: superagentteam-decision
  sop_step: null
```

规则：

- `layer: base | sop`；缺省 `sop` 兼容现有条目。
- `sops: []` + `layer: base` = base core。
- `sops: [development]` = 开发 SOP 专属。
- 一个 skill 可以属于多个 SOP（未来 `[development, novel-writing]`）。
- `load: always`（v1 唯一实现）；`stage` 是 v2 预留。
- base skill 不能被 SOP 覆盖；同一 skill 不能同时是 base 和 SOP。
- 现有 `not_for` / `output` / `next` / `sop_step` 保留；`sop_step` 与 SOP
  stage id 的一致性由校验器检查。

## 7. 加载顺序与冲突（与平台设计一致）

```text
L0 → base core → base presentation → SOP skills → task skills
```

- 同 id 多层：高优先级胜出，低层副本丢弃；v1 不允许显式覆盖。
- 同层重复：保留第一次出现；编译期 warning。
- SOP 内两个 skill 冲突：定义必须声明裁决；默认“更严格者优先”。
- task skill 不能放宽 base / SOP / 安全边界。

## 8. 待 operator review

1. base core 是否就是 6 个（identity / a2a / decision / evidence / safety /
   context）+ rich-messaging？还是把 plain-language / source-audit 也升 base？
   （推荐：先 6+1，保持 base 小；其他按 SOP 显式引用。）
2. ~~`acceptance` 是新增 skill，还是复用 `feat-lifecycle` 的 acceptance 段？~~
   F089.3 已定：新增 SAT-specific `superagentteam-acceptance`，F089.4 用真实
   dogfood 验收其范围。
3. ~~`cross-thread-sync` 是否应升为 base core~~ → F119 已定为 base（连同其余 7 个
   跨领域协作 skill）。
4. 是否允许一个 skill 同时属于多个 SOP？（推荐：允许，但 base / SOP 不能混；
   多 SOP 归属需在 catalog 校验中列明。）

## 9. 参考

- `docs/architecture/skill-migration.md` — 冻结矩阵与 must-survive
- `docs/architecture/0022-sop-platform.md` — 平台设计
- `docs/features/F089/development.sop.draft.yaml` — 开发 SOP 机器定义
- `packages/superagentteam-skills/manifest.yaml` — 现有 catalog

[宪宪/deepseek-flash🐾]
