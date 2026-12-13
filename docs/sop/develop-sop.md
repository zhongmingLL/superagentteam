---
title: "开发 SOP — SuperAgentTeam"
doc_kind: sop
status: active
created: 2026-12-13
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source: "适配自 docs/SOP.md（Clowder 开发 SOP 迁移源）；机器定义见 sop-definitions/develop-sop.yaml"
related_features: [F089]
---

# 开发 SOP — SuperAgentTeam

> **适用范围。** 这是 SuperAgentTeam 开发 agent 的领域工作流叙事。机器真相是
> `sop-definitions/develop-sop.yaml`；角色 prompt / workflow 提示在
> `sop-assets/develop-sop/workflow-triggers.yaml`；本文解释“为什么 / 怎么判断”，
> 不重新定义 id 集合。
>
> **项目覆盖层。** 项目命令、分支、环境与约束在 `AGENTS.md` 和 `docs/plans/`。
> 如果本文与项目规则在“项目事实”上冲突，以项目规则为准；安全、身份、review
> 和不可逆操作边界不因此放宽。

## 0. 30 秒决策卡

| 情况 | 默认动作 |
|---|---|
| 小、可逆、不碰共享底座 | 作者实现，跑受影响检查，合入。 |
| 普通 feature | 隔离 worktree，按风险选测试，自检，合入。 |
| 数据 / 安全 / 契约 / 不可逆 | 专门验证，并加一个对应风险面的独立 reviewer。 |
| 用户可见 feature close | close 前做独立愿景守护 + 隔离验收。 |
| 命令、依赖或环境不确定 | 先查仓库；仍不确定就写 `unknown`，不要猜。 |

## 1. 四角色

| role | 责任 |
|---|---|
| `architect` | 设计、架构、计划、AC、测试设计与设计真相；为行为 / 前端 / API / 集成面规划单元、集成、前后端 E2E 验证；kickoff / completion 输入 |
| `coder` | 实现、自检、修复、merge 执行；impl / quality_gate / merge |
| `reviewer` | 非作者代码检视，可自行运行测试；findings 带 severity + stance |
| `acceptor` | 需求验收与 feature close；收集 coder / reviewer acceptance 证据 |

`operator` 是 human-only 硬门，不是第五个开发 role。角色是责任槽位，不授予工具权限，
也不能自批。一个 agent 可以按一个 role 创建；generic agent 只拿 base 协作层。

## 2. 从结果出发

- feature 只有在约定的用户可见结果达成时才算完成。
- 不要因为代码写完、测试通过或 PR 存在就宣布完成。
- 方向、范围或体验不清楚时，先澄清结果再动手；不要用一个方便的局部任务替换
  不清楚的结果。
- 实现已经不再服务于原结果时，暂停并重新校准。

### 2.1 阶段校准

- 和 operator / owner 确认 feature 愿景后：没达成愿景 = 没完成。
- 可以暂停的正当理由只有两类：解决不了的阻塞（升级 operator / owner）；
  方向存疑（暂停重估）。
- 阶段成果、用户实际得到的变化、剩余差距和下一步要可见；按真实 truth delta
  同步，不用“计划完成度”代替真实变化。
- 大 feature 用明确 Phase 与 close gate；小 feature（1–2 Phase）可以直接做到
  独立守护 + close。

## 3. 五轴风险路由

只选真实风险支持的车道。文件数、diff 大小或“我写了代码”都不是风险轴。

| 风险轴 | 命中信号 | 最低动作 |
|---|---|---|
| 行为面 | 用户可见行为、runtime 逻辑、bug 回归 | 可观察 RED + targeted 验证 |
| 数据面 | 持久化、迁移、线上数据边界 | 迁移 / 持久化验证 + 独立高风险 review |
| 安全面 | auth、权限、secret、注入、DoS / 资源边界 | 安全边界测试 + context-blind 安全扫描 |
| 契约面 | API / MCP schema、事件格式、外部依赖 | 契约及受影响 consumer 测试 + 独立 review |
| 不可逆 | 删除、force push、合第三方 PR、close feature、受保护状态 | 先拿明确授权；机器门禁照常 |

**元风险：** 改动碰到 merge gate、风险 classifier、门禁脚本、SOP / skill 自身或
自保护 harness 边界时，进入 high-assurance：必须由非作者 reviewer 覆盖最终实质内容。

## 4. 车道

stage 是告示牌，不是必须串行的状态机。`required` 表示“必须处置”，不表示“必须按顺序
全部执行”；小改动可以走产品快车道 / docs lane，但必须记录“跳过了什么、为什么”。

| 车道 | 适用 | 关键动作 |
|---|---|---|
| kickoff / Design Gate | 新 feature、UX / 架构方向未定、价值取舍 | feature doc、BACKLOG 行、Design Gate |
| plan | 跨组件、状态对象、依赖或顺序不清 | `superagentteam-writing-plans` |
| impl | 代码 / skill / 脚本 / 执行面 | worktree、TDD、debugging |
| quality_gate | 所有交付 | 命令 + 输出 + 愿景覆盖 |
| review | 风险路由选择独立 review | 非作者 verdict、exact HEAD、finding stance |
| merge | 进入受保护分支 | PR、风险轴、验证、review / fast lane 证据 |
| completion | feature close / acceptance / 真相同步 | AC 证据、BACKLOG、独立守护 |

`fresh_context` 是可选 skill / lane，不是 stage；`plan` 是 `writing-plans` lane；
`acceptance` 是 completion 内的 gate。

`fresh_context` 使用 `superagentteam-fresh-context-review`；docs lane 使用
`superagentteam-co-creation-docs`；证据确认的重复摩擦使用
`superagentteam-code-as-harness`。

支撑 skill：`superagentteam-collaborative-thinking`（探索 / 收敛）、
`superagentteam-source-audit`（外部 claim）、`superagentteam-writing-skills`
（skill / MCP 变更）、`superagentteam-self-evolution`（复盘 / 沉淀）、
`superagentteam-incident-response`（事故止损 / 情绪修复）。

运行时把当前 stage 记录在 thread 的 stage 告示牌（`sop_binding_json.bulletin`），
用 `superagentteam_update_workflow_stage` 更新；它只是给下一棒看的告示牌，
不改变球权、gate 或 SOP 绑定 revision。

## 5. 开发流程

### 5.1 Kickoff

1. 回读原始诉求、已有设计与约束。
2. 写清用户结果、AC、需求 checklist、不在范围内的内容。
3. 分配下一个 `Fxxx`，创建 `docs/features/Fxxx-*.md`，加 `BACKLOG.md` 行。
4. 涉及行为 / 前端 / API / 集成面的 feature，architect 必须同时产出测试设计：测试层级（unit / integration / E2E）、真实入口、前后端 E2E 覆盖、数据与环境、失败判据、AC 覆盖映射；不能只写架构。
5. 方向未定时先过 Design Gate；设计通过前不做实现。

### 5.2 Plan

- 计划让接手者能按原始愿景实施与验收，不是填模板。
- 关键依赖、状态对象、契约、工作单元与验证方式要清楚。
- 计划必须承接 architect 的测试设计：明确哪些 AC 由 unit / integration / E2E / 真实入口覆盖，哪些留给 quality gate / acceptance，避免实现完再补测试。
- 涉及生命周期对象时，写清 owner、状态变化、恢复 / 删除 / 并发边界。
- 写清方案让谁多付出什么、换来什么；说不出一层防住的真实问题，就不加这一层。

### 5.3 Impl

- 非 trivial 改动在隔离 worktree；分支 target `superagentteam-work`。
- 行为变化按 TDD：先看到可信 RED，再写最少实现，再重构。
- 未知根因先 debugging：复现 / 证据 / 假设实验 / 修复验证；不用猜测代替根因。
- 安全、数据、契约、不可逆面不因“已有测试”降级其他门禁。

### 5.4 Quality gate

- 完成声明前回读原始需求，逐项对照 AC 与完整旅程。
- 每条 claim 有本次真实命令、cwd、exit code、输出摘要与 gap。
- targeted 能覆盖风险时不机械跑全量；targeted 覆盖不了跨包 / 门禁链时才跑全量。
- 用户可见交付在真实入口走关键交互；未合入改动用当前工位独立端口，不拿
  runtime 的 `3005/3014` 冒充开发证据。

### 5.5 Review

- review 由风险 / 来源选择，不由“开了 PR”自动触发。
- 作者不能审自己；默认只选一个合适的独立验证源。
- verdict 覆盖 exact HEAD 或可机械证明的 continuity；旧 approval 不批准新实质 HEAD。
- 每个 finding 有 severity 和 stance；P1/P2 必须修，P3 有 disposition。
- review report 不进被审分支；用 PR comment / thread 消息承载。

### 5.6 Merge

- 合入前五条同时成立：风险与验证 / review 来源写清；作者自检或非作者 review；
  P1/P2 全关闭；feature / backlog 真相不过度声称；验证与影响面匹配。
- Feature 分支 target `superagentteam-work`；合入 `main` 是单独 release PR。
- routine merge 由 gate 后的 merge owner 执行；operator 只守硬门（第三方 PR、
  不可逆 Git、close feature、生产数据、runtime 生命周期、凭证、外部发布）。
- 不 force push，不改写受保护分支，不绕过 hooks。

### 5.7 Acceptance / completion

- 在隔离验收环境验证真实入口与约定结果；不用生产用户数据做第一次测试。
- 每条 AC 有证据与处置；未满足项当轮补、明确删除或 operator 签字。
- 用户可见 / 愿景变化的 feature 需要独立愿景守护；acceptor 唯一 accountable。
- 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`。
- 同步 feature doc、BACKLOG、架构 / 报告真相；不以 PR merged 代替 close。`BACKLOG` 的 done 行保留并更新状态，不删除（本项目 override）。

## 6. 命令入口

项目命令以 `AGENTS.md` 与 `package.json` 为准；常用：

```bash
# 依赖 / 构建
NODE_ENV=development npm install --ignore-scripts
NODE_ENV=development npm run build:offline

# 测试
NODE_ENV=development ./test.sh
NODE_ENV=development npm test --workspace @superagentteam/daemon
NODE_ENV=development npm test --workspace @superagentteam/skills
NODE_ENV=development npm test --workspace @superagentteam/web

# SOP / 文档 / 边界
npm run check:sop-definitions
npm run check:doc-index
node scripts/check-ts-relative-imports.mjs
node scripts/check-legacy-boundary.mjs

# Git
git status --short --branch
git diff --check
```

`build:offline` 需要按 `UPSTREAM.md` 先 hydrate pinned model data；WSL2 / 主机差异见
`docs/reports/2026-10-26-pi-v1.4.0-baseline.md`。

## 7. 安全与数据

- 用隔离开发 / 测试数据；不把本地实验指向生产用户数据。
- 不删除持久化存储、不改 runtime 配置，除非明确授权。
- 不可逆操作需要明确 operator 授权；机器门禁照常。
- 用自己的身份，不冒充其他 agent。
- 用户可见、可恢复的状态默认持久化；TTL 需要明确 opt-in。

## 8. 证据与汇报

- 没有 fresh command run + output，不作完成声明。
- 记录 command、cwd、commit SHA、base、result 和 gap。
- 区分 `implemented`、`verified locally`、`merged`、`live`、`accepted`。
- 没验证就说没验证；plan 或无关 passing test 不是 proof。
- Handoff 包含：goal、scope、why、current state、evidence、risks / unknowns，
  以及下一棒 owner 和 action。

## 9. 与其他 SOP 的边界

- 本文是 `development` SOP 的人类叙事；其他领域 SOP 使用各自的 `sop-definitions/<slug>.yaml`、
  `docs/sop/<slug>.md` 与 `sop-assets/<slug>/`。
- 同一 thread 只绑定一个 active SOP；跨 SOP 协作新开 thread（v2 import）。
- generic agent 只拿 base 协作层；SOP-bound agent 获得 role prompt + 该 SOP 的
  全部 skills；role 决定责任 / gate，不决定 skill 可用性；thread binding 决定
  本轮 SOP context。
- base skill 不能被 SOP 覆盖；SOP 不能放宽身份、安全、review、不可逆边界。

## 10. 维护

- 机器定义变化时同步本文与 `sop-assets/develop-sop/workflow-triggers.yaml`；
  `check:sop-definitions` 校验引用、secret、revision 与 workflow。
- 本文解释“为什么 / 怎么判断”，不重复定义 id 集合；id 冲突以机器定义为准。
- 发现叙事与机器定义漂移时先修真相源，再继续实现。
