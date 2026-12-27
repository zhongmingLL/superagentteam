---
title: "F089 Clowder development SOP skill / refs inventory"
doc_kind: note
status: draft
created: 2026-12-13
updated: 2026-12-22
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# F089 Clowder development SOP skill / refs inventory

> 目的：在恢复 / 迁移 skill 之前，先把 Clowder 侧与 development SOP 有关的
> skill 和 `cat-cafe-skills/refs/` 文件盘点清楚。Clowder 只读参考；本仓不引入
> 其包、数据、凭据或运行时入口。
>
> 盘点依据：`cat-cafe-skills/manifest.yaml` 的 `sop_step` / `next` 链、
> `sop-definitions/development.yaml` 的 `suggested_skill`、以及 refs 文件章节。

> **2026-12-22 F119 update：** 8 个此前缺/re-scope 的开发相关 skill 已迁移为 SAT-native
> base skill；11 个跨领域通用方法论已升 base；开发 SOP 专属 13 个保持 `layer: sop`。
> **2026-12-27 F128 update：** 8 个开发/方法论 skill 移回 development SOP（`writing-skills`
> 保留 base）；当前 catalog 40（**19 base + 21 dev SOP**）。下表 SAT 现状保留 F089 当轮快照，
> 最新状态见 `docs/features/F128-system-prompt-slimming.md`。

## 1. 规模

| 对象 | 数量 |
|---|---:|
| Clowder manifest skill | 59 |
| Clowder `refs/` 文件 | 40 |
| 开发 SOP 核心链 skill | 12 |
| 开发 SOP 支撑 skill | 约 18 |
| SAT 当前 skill | 40（19 base + 21 dev SOP；F128） |

> 计数口径：59 = YAML 解析后 `manifest.yaml` 的 `skills` 对象顶层 key 数；
> 目录 60 = 59 个 skill 目录 + `refs/`。`rg '^  [a-z0-9-]+:'` 得到 70，是因为
> 把 skill 内部 / 相邻的二级 key 也计入，不是 skill 数。

> **2026-12-13 update:** inventory 标记为“压缩严重”的 6 个核心 skill
> （feat-lifecycle / worktree / quality-gate / request-review / receive-review /
> merge-gate）已全部完成保真恢复；证据见 `skill-migration-evidence.md` §8–§10。

## 2. 开发 SOP 核心链（12）

| # | skill | Clowder 位置 | SAT 现状 |
|---|---|---|---|
| 1 | `feat-lifecycle` | kickoff / completion（YAML `suggested_skill`） | 有，压缩严重 |
| 2 | `writing-plans` | plan（`feat-lifecycle.next`） | 有，基本保留 |
| 3 | `worktree` | impl（`sop_step: 1`） | 有，压缩 |
| 4 | `tdd` | impl（`sop_step: 1`） | 有，基本保留 |
| 5 | `debugging` | impl 辅助（`next: quality-gate`） | 有，基本保留 |
| 6 | `quality-gate` | quality_gate（`sop_step: 2`） | 有，压缩 |
| 7 | `fresh-context-review` | fresh_context（`sop_step: 2.5`，optional） | 有（2026-12-13 补齐） |
| 8 | `request-review` | review（`sop_step: 3`） | 有，压缩严重 |
| 9 | `receive-review` | review（`sop_step: 3`） | 有，压缩严重 |
| 10 | `merge-gate` | merge（`sop_step: [4,5,6]`） | 有，压缩严重 |
| 11 | `co-creation-docs` | docs lane（`next: merge-gate / writing-plans`） | 有（2026-12-13 补齐） |
| 12 | `code-as-harness` | 治理 / 重复摩擦（`next: debugging / writing-skills / self-evolution`） | 有（2026-12-13 补齐） |

`acceptance` 是 SAT 新增，Clowder 没有对应源，不在迁移表内。

## 3. 开发 SOP 支撑 skill

### 3.1 协作 / 判断

| skill | 用途 | SAT 现状 |
|---|---|---|
| `collaborative-thinking` | kickoff / plan 的讨论、收敛、反例 | 有（F119 升 base） |
| `source-audit` | 外部 claim / 调研进入设计或 AC 前审计 | 有（F119 升 base） |
| `expert-panel` | 多猫架构 / 设计辩论 | 缺（需按 SAT A2A 重写） |
| `thread-orchestration` | 多 thread 并行开发 | 有（F119 迁移为 base） |

### 3.2 质量 / 评估 / 沉淀

| skill | 用途 | SAT 现状 |
|---|---|---|
| `eval-design` | 判断 SOP / skill 是否真的改善行为 | 有（F119 升 base） |
| `self-evolution` | completion 后的复盘、教训沉淀 | 有（F119 升 base） |
| `incident-response` | 任何 stage 的事故止损 / 复盘 | 有（F119 升 base） |
| `vision-rescue` | 任务陷入绝境时的突破框架 | 有（F119 升 base） |
| `writing-skills` | 改 skill / MCP description 的元风险 | 有（F119 升 base） |

### 3.3 交付 / 沟通

| skill | 用途 | SAT 现状 |
|---|---|---|
| `plain-language` | kickoff / acceptance / 中途汇报 | 有（F119 升 base） |
| `tech-writing` | 技术文档 / 对外文章交付 | 有（F119 升 base） |
| `opensource-ops` | external_contribution lane | 有（F119 升 base） |
| `console-dev` | Console 前端交付范式 | 有（SOP；2026-12-13 P2 batch 3，D→A re-scope） |

### 3.4 A2A / 上下文 / 工具

| skill | 用途 | SAT 现状 |
|---|---|---|
| `cross-thread-sync` | 跨 thread 协作 | 有（F119 迁移为 base；a2a 仍保留基础路由） |
| `cross-cat-handoff` | review / 开发交接 | 有（F119 迁移为 base） |
| `receive-handoff-grounding` | 接球前真相核验 | 有（F119 迁移为 base） |
| `custody-recognition` | task-first custody；SAT v1 不适用 | 不迁移，按 F018 re-scope |
| `schedule-tasks` | 长任务 / 定时唤醒 | 有（F119 迁移为 base） |
| `memory-navigation` / `memory-search-best-practices` | kickoff / debugging 的 recall | 有（F119 迁移为 base） |
| `context-self-management` | 长 session / 压缩 | 缺（通用能力） |
| `convention-graph-discovery` | 改约定面前查影响 | 缺（F242 未来） |
| `workspace-navigator` | 文件 / 日志打开到 Workspace | 有（F119 迁移为 base） |
| `browser-preview` | 前端真实入口预览 | 缺（工具） |
| `browser-automation` | 外部网站 / 登录态验证 | 缺（工具） |
| `rich-messaging` | 结构化交付 | SAT base 有 |

## 4. 不属于开发 SOP 的 skill

- 内容 / 媒体：`image-generation`、`ppt-forge`、`video-forge`、`anime-forge`、
  `sprite-forge`、`co-creation-storytelling`、`pencil-design`、
  `concept-demo-design`、`learning-companion`、`ttfund-skills`。
- 调研 / 知识：`deep-research`、`open-source-teardown`、`knowledge-engineering`。
- 运营 / 工具：`organize-threads`、`hyperfocus-brake`、`bootcamp-guide`、
  `guide-authoring`、`guide-interaction`、`proactive-memory-judgment`、
  `capability-evolution`。
- 领域开发：`owner-friendly-plugin-development` 是插件开发领域 skill，不是通用
  开发 SOP 核心。

## 5. `refs/` 文件清单

### 5.1 核心 refs

| refs | 行数 | 用途 |
|---|---:|---|
| `shared-rules.md` | 856 | 家规、Push Back、Magic Words、review / merge 底线 |
| `decision-matrix.md` | 115 | 决策漏斗、operator Decision Packet |
| `delivery-intent-judgment.md` | 46 | 原问题 → 交付判断 |
| `close-gate.md` | 94 | CloseGateReport schema / unmet AC 三选一 |
| `feature-doc-template.md` | 192 | Feature doc 模板 |
| `requirements-checklist-template.md` | 31 | AC / 需求 checklist |
| `review-request-template.md` | 133 | Review packet 模板 |
| `pr-template.md` | 149 | PR body / original requirements |
| `pr-signals.md` | 103 | PR tracking / 显式等待 |
| `cicd-tracking.md` | 64 | CI 跟踪 |
| `evidence-output-contract.md` | 38 | 证据 / 根目录工件 |
| `vision-evidence-workflow.md` | 62 | 视觉证据 / 真实入口 |
| `design-in-context-checklist.md` | 65 | Design Gate UI 检查 |
| `in-context-observability-checklist.md` | 79 | Design Gate 可观测性 |
| `ownership-gate.md` | 160 | 主人翁五问 / 外部贡献 |
| `bug-diagnosis-capsule.md` | 40 | Bug 诊断胶囊 |
| `f190-frontend-lessons.md` | 61 | 前端 gate 教训 |
| `mcp-tool-description-standard.md` | 98 | MCP tool description 规范 |
| `cc-system-prompt-audit-sop.md` | 91 | L0 / system prompt 审计 |
| `capability-wakeup-index.md` | 337 | skill 唤醒索引 |
| `narrative-clarity.md` | 72 | 叙事清晰度 |
| `direction-card-template.md` | 94 | Direction card |

### 5.2 支撑 / 相邻 refs

| refs | 行数 | 用途 |
|---|---:|---|
| `repo-inbox.md` | 272 | intake / issue triage |
| `research-prompt-template.md` | 129 | deep-research |
| `interaction-narrative.md` | 87 | UX / demo |
| `mcp-callbacks.md` | 62 | MCP callbacks |
| `rich-blocks.md` | 129 | 富媒体 |
| `memory-routing-partial.md` | 76 | 记忆路由 |

### 5.3 明确不相关

`chatgpt-browser-automation.md`、`chatgpt-cloud-onboarding-guide.md`、
`claude-ai-browser-automation.md`、`gemini-browser-automation.md`、
`gpt-pro-custom-instructions.md`、`ppt-lofi-authoring.md`、
`ppt-style-huawei.md`、`video-voice-and-timeline.md`、
`video-work-delivery.md`、`live-audio.md`、`meeting-copilot.md`、
`creator-context.md`。

> **P2 batch 1（2026-12-13）：** skill-local refs 已随技能迁移——`plain-language/refs`
> 3 个文件（含迁移的 `narrative-clarity.md`）、`tech-writing/refs` 4 个文件。
> 全局 40 个 refs 仍按“不整包迁移、语义映射”处理，不为迁移而复制第二套文档。

### 5.4 Refs migration batch 1（2026-12-15）

对照已迁 SAT skill 与原 Clowder skill，19 个被引用 shared refs 的处置：

| Clowder ref | 承载 SAT skill | 处置 |
|---|---|---|
| `feature-doc-template.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化（Fxxx / BACKLOG / AC-E2E / User Journey） |
| `requirements-checklist-template.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化 |
| `close-gate.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化（`operator_signoff` 四件套） |
| `delivery-intent-judgment.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化；`writing-plans` / `request-review` / `receive-review` / `quality-gate` 交叉引用 |
| `design-in-context-checklist.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化；`console-dev` / `merge-gate` 交叉引用 |
| `in-context-observability-checklist.md` | `feat-lifecycle/refs/` | 迁移并 SAT 化 |
| `interaction-narrative.md` | `console-dev/refs/` | 迁移并 SAT 化 |
| `vision-evidence-workflow.md` | `quality-gate/refs/` | 迁移并 SAT 化（0021 U 层 + runtime guard） |
| `mcp-tool-description-standard.md` | `writing-skills/refs/` | 迁移并 SAT 化（A2A tool surface / MCP） |
| `bug-diagnosis-capsule.md` | `debugging/refs/` | 迁移并 SAT 化；`tdd` 引用 |
| `review-request-template.md` | `request-review/refs/` | 迁移并 SAT 化（对齐 merge-gate provenance） |
| `shared-rules.md`（856 行） | — | 不迁：Clowder 家规；SAT 有自身规则 / L0 / base skills |
| `decision-matrix.md` | — | 不迁：SAT base `decision` skill 已覆盖决策漏斗与 Decision Packet |
| `pr-signals.md` / `pr-template.md` | — | 不迁：Clowder PR bot / 双仓模板；SAT merge-gate 已含自身证据与 provenance 契约 |
| `f190-frontend-lessons.md` | — | 不迁：Clowder 历史事故；SAT `console-dev` 已有自身 Common Mistakes |
| `evidence-output-contract.md` | — | 已内联进 SAT `quality-gate` 的 Artifact hygiene |
| `rich-blocks.md` | — | 暂不迁：SAT `rich-messaging` 最小字段表 + tool schema 已覆盖；需要时再补 SAT 字段参考 |
| `narrative-clarity.md` | `plain-language/refs/` | 已迁（P2 batch 1） |

同批基础设施：`sop-turn-plan` 的 `skillContentHashes` / `planHash` 改为对整个 skill
目录（含 `refs/`）做确定性 hash；skills 测试新增 refs 链接闭合 + 无孤儿 ref 校验。

## 6. SAT 覆盖与缺口（F119 后）

SAT 当前 40 个（27 base + 13 dev SOP；权威列表见 `packages/superagentteam-skills/manifest.yaml`）：

- base（27）：原 8 个（identity / a2a / task / decision / evidence / safety / context /
  rich-messaging）+ F119 迁移 8 个（memory-navigation / memory-search-best-practices /
  workspace-navigator / schedule-tasks / cross-thread-sync / cross-cat-handoff /
  receive-handoff-grounding / thread-orchestration）+ 11 个通用方法论（collaborative-thinking /
  source-audit / plain-language / tech-writing / code-as-harness / writing-skills /
  self-evolution / incident-response / vision-rescue / eval-design / opensource-ops）。
- dev SOP（13）：`feat-lifecycle` / `writing-plans` / `worktree` / `tdd` / `debugging` /
  `quality-gate` / `request-review` / `receive-review` / `merge-gate` / `acceptance` /
  `fresh-context-review` / `co-creation-docs` / `console-dev`。

缺口：

1. **核心链缺口**：无；12 个核心链 skill 已全部在 catalog 中。
2. **支撑 / 工具缺口**：`convention-graph-discovery`、`context-self-management`、
   `browser-preview`、`browser-automation`（F113/F114 工具已有，skill 待迁）。
3. **需 re-scope**：`expert-panel`、`custody-recognition`（task-first，SAT v1 不适用）。

SAT 已有对应物的 refs（不整包迁移，做语义映射）：

- feature doc / AC：SAT feature doc 约定、`docs/features/F089-sop-platform.md`。
- close gate：SAT `feat-lifecycle` completion / F089 closeout。
- review packet：SAT `superagentteam-request-review`。
- PR body / CI：SAT PR 模板与 GitHub Actions。
- evidence hygiene：SAT `superagentteam-quality-gate` 的 artifact 检查。
- design gate：SAT `DESIGN.md` 与项目设计流程。

## 7. 使用方式

- 这份清单是恢复 / 迁移的单一 baseline，不替代 `docs/architecture/0022-sop-platform.md`
  和 `sop-definitions/develop-sop.yaml`。
- 恢复 skill 时按六门迁移记录：源快照 sha256、静态检查、非作者 review、
  dry-run、路由对账。
- Clowder 专有执行面（Redis、worktree CLI、ROADMAP、F102、Tips、F253 matrix
  的 Clowder 存储）不照搬，只迁“判断规则 + 失败模式 + 证据要求”。
- 先修核心链，再补支撑 skill；不在 F089 close 前一次性扩成 59 个 skill。
