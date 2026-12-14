---
title: "开发 SOP — SuperAgentTeam"
doc_kind: sop
status: active
created: 2026-12-13
updated: 2026-12-14
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source: "SAT-native 适配自 Clowder AI docs/SOP.md 调研；机器定义见 sop-definitions/develop-sop.yaml；隔离映射见 docs/features/F089/clowder-sop-isolation-mapping.md"
related_features: [F089, F091, F092]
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
>
> **与 Clowder SOP 的关系。** 本 SOP 调研并复用了 Clowder 开发 SOP 的共用骨架
> （结果导向、五轴风险、按需车道、独立 review、merge gate、证据与安全），但
> Clowder 仓库专属车道不适用于 SAT。保留 / 改写 / 不采用的逐项理由见
> `docs/features/F089/clowder-sop-isolation-mapping.md`；`docs/SOP.md` 是迁移时的
> Clowder 基线快照，不是 SAT 运行时叙事。

## 0. 30 秒决策卡

| 情况 | 默认动作 |
|---|---|
| 纯文档 / 机械改动（可逆、无冲突、单 commit 回滚） | 跑受影响检查，走 docs / 机械 fast lane；治理 / SOP / skill / 契约文档仍需非作者 review。 |
| 普通 feature / 代码改动 | 隔离 worktree，按风险选验证，自检，**至少一个非作者 review**，合入 `superagentteam-work`。 |
| 数据 / 安全 / 契约 / 不可逆 | 专门验证 + 对应风险面的独立 reviewer；不可逆操作先拿授权。 |
| 用户可见 / 愿景变化 feature close | completion 内 acceptance + 独立愿景守护。 |
| 改 SOP 定义 / skill catalog / gate / harness | 元风险：非作者 reviewer 覆盖最终实质内容。 |
| 命令、依赖或环境不确定 | 先查仓库；仍不确定就写 `unknown`，不要猜。 |

> **SAT 与 Clowder 的 review 边界不同（DP-SOP-1）。** SAT 代码改动始终需要风险
> 匹配的验证 + 至少一个非作者 review；Clowder 的“低风险产品快车道可跳过独立
> review”不适用于 SAT。docs / 机械改动可走 fast lane。

## 1. 四角色与动态选人

| role | 责任 |
|---|---|
| `architect` | 设计、架构、计划、AC、测试设计与设计真相；为行为 / 前端 / API / 集成面规划单元、集成、前后端 E2E 验证；kickoff / completion 输入 |
| `coder` | 实现、自检、测试、修复、merge 执行；impl / quality_gate / merge |
| `reviewer` | 非作者代码检视，可自行运行测试；findings 带 severity + stance |
| `acceptor` | 需求验收与 feature close；收集 coder / reviewer acceptance 证据 |

`operator` 是 human-only 硬门，不是第五个开发 role。角色是责任槽位，不授予工具权限，
也不能自批。一个 agent 只能按一个 SOP role 创建；generic agent 只拿 base 协作层。

### 1.1 主架构师与动态选人（F092）

- **创建 / 绑定 thread 时只钉主架构师**（`roleAssignments.architect`）。coder /
  reviewer / acceptor 不再静态绑死：默认从 catalog 中绑定同一 SOP role 的 enabled
  agents 里选；需要锁人时可显式 pin 或禁用个别 agent（DP-F092-1=A）。主架构师
  绑定是 lead，不是独占锁——其他 architect 仍留在候选池里参与设计讨论。
- **设计**：默认主架构师独立完成并签 design gate。关键设计、大设计、主架构师认为
  需要或 operator 要求时，主架构师显式发起多架构师讨论（`superagentteam_multi_mention`
  的 architect role target + `sopDiscussion.trigger`：`key_design` / `large_design` /
  `lead_request` / `operator_request`，最多 3 个其他 architect）；收敛后由主架构师签
  design gate，其他参与者记 `consulted`，不变成共同签字。
- **coder**：主架构师在交接里声明 `requiredCapability`（`light` / `standard` /
  `strong`，默认 `standard`）。daemon 从 coder 候选池选 `capabilityTier >=
  requiredCapability` 的最低档；同档按候选池顺序确定性 tie-break；无满足者 fail
  closed。`capabilityTier` 由 operator 在 `AgentConfig` 设置，不从模型名猜。
- **reviewer**：硬排除本次 author coder；按与 author 的模型多样性排序：
  1. 不同 provider + 不同模型
  2. 同 provider + 不同模型
  3. 同模型（低多样性兜底，记录 `lowDiversity`）

  同档按候选池顺序；无候选 → review gate blocked。
- **acceptor**：硬排除实现 coder；同样按与 coder 的模型多样性排序；与 reviewer 的
  差异做同档 tie-break（DP-F092-3=A）。
- **显式点名优先于动态策略**，但必须满足硬约束；选择记录写明 policy / reason /
  provider / model / diversity tier。`superagentteam_post_message` 的 role target
  支持 `requiredCapability` 与 `excludeAgentIds`（仅同 thread）。
- **gate 单点责任**：每个 gate 由当次实际负责的 agent 用
  `superagentteam_record_sop_gate` 签（`design_gate` 只能主架构师；其余 gate 按
  SOP 定义的 authority）。记录包含 signer agent + role + provider/model + decision +
  evidenceRefs + exactRevision + consulted[]；讨论可以多人，签字只一人。
- **硬失败处理**：coder turn 终止为 `failed`（provider / worker 硬失败）沿用现有
  自动重试 3 次（4 attempts）；耗尽后 `provider_retry_exhausted`，daemon 写
  `extra.hardFailure`：有可用替代且上一棒可唤醒 → 唤醒上一棒换人重派（用
  `excludeAgentIds` 排除失败者）；否则 `@operator`。**任务 / 质量失败不自动升
  capabilityTier**，由主架构师显式重派。

## 2. 从结果出发

- Feature 只有在**约定的可验证结果**达成时才算完成：用户可见结果走真实入口与
  真实交互；基础设施 / 契约结果走 E2E、契约或行为验证（DP-SOP-15）。
- 不要因为代码写完、测试通过、PR merged 或 review approved 就宣布完成；
  `merged` ≠ `accepted`。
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
| 数据面 | 持久化、迁移、生产数据边界 | 迁移 / 持久化验证 + 独立高风险 review |
| 安全面 | auth、权限、secret、注入、DoS / 资源边界、供应链 | 安全边界测试 + context-blind 或本地语义 review |
| 契约面 | API / MCP schema、事件格式、外部依赖、A2A tool / skill manifest / SOP definition | 契约及受影响 consumer 测试 + 独立 review |
| 不可逆 | 删除、force push、合第三方 PR、close feature、受保护状态 | 先拿明确授权；机器门禁照常 |

**元风险：** 改动碰到 merge gate、风险 classifier、门禁脚本、SOP 定义、skill
catalog 或自保护 harness 边界时，进入 high-assurance：必须由非作者 reviewer
覆盖最终实质内容。改门者不能自己放宽审判自己的门。

**审查强度与测试范围分开选择：** 验证按影响面选 targeted / full；审查来源按
风险选本地 / context-blind / 元风险。相关失败先解决；已证实无关的失败交原
owner，不要求所有消费者等它修完。

## 4. 车道

stage 是告示牌，不是必须串行的状态机。`required` 表示“必须处置”，不表示
“必须按顺序全部执行”；跳过的 stage 必须记录“跳过了什么、为什么”。

| 车道 | 适用 | 关键动作 |
|---|---|---|
| kickoff / Design Gate | 新 feature、UX / 架构方向未定、价值取舍 | feature doc、BACKLOG 行、Design Gate |
| plan | 跨组件、状态对象、依赖或顺序不清 | `superagentteam-writing-plans` |
| impl | 代码 / skill / 脚本 / 执行面 | worktree、TDD、debugging |
| quality_gate | 所有交付 | 命令 + 输出 + 愿景覆盖 |
| review | 代码改动至少一个非作者 review；来源按风险选 | 独立 verdict、exact HEAD、finding stance |
| merge | 进入受保护分支 | PR、风险轴、验证、review / fast lane 证据 |
| completion | feature close / acceptance / 真相同步 | AC 证据、BACKLOG、独立守护 |

**例外车道：**

- **docs fast lane**：纯文档、可逆、无已知冲突、单 commit 回滚 → direct push 或短
  PR，跳过 worktree / full gate；治理面 / SOP / skill / 架构契约文档仍需非作者
  review。W0a 保护生效后默认短 PR，除非 operator 明确授权 direct docs push。
- **机械 fast lane**：确定性生成物 / 格式化 / 机械改写，有精确机器检查证明无行为
  变化；不能用于行为、契约、数据、安全或 SOP / skill / 门禁自身。
- **hotfix**：fix/hotfix/quick fix/minimal fix/band-aid/temp/workaround → 必须
  非作者 review，不允许 self-merge；合入后两周内做 keep / tune / rollback 升级
  review。
- **meta-risk**：改 SOP 定义、skill catalog、gate / harness、风险 classifier 自身
  → high-assurance，非作者 reviewer 覆盖最终实质内容。
- **kernel gap**：改 pi kernel 前必须在 `KERNEL_GAPS.md` 记录可复现失败与最小
  补丁理由；改 upstream 文件必须在 `UPSTREAM.md` 记录 divergence。
- **reuse**：复用 Clowder 能力前读 `docs/reuse/REUSE-MATRIX.md` 与对应卡片，记录
  intentional divergence。
- **external contribution**：外部 PR / issue 走 `superagentteam-opensource-ops`；
  先做 author / custody grounding。

`fresh_context` 是可选 skill / lane（`superagentteam-fresh-context-review`），不是
stage，也不是 approval authority。运行时把当前 stage 记录在 thread 的 stage 告示牌
（`sop_binding_json.bulletin`），用 `superagentteam_update_workflow_stage` 更新；
它只是给下一棒看的告示牌，不改变球权、gate 或 SOP 绑定 revision。

## 5. 开发流程

### 5.1 Kickoff

1. 回读原始诉求、已有设计与约束。
2. 写清约定的可验证结果、AC、需求 checklist、不在范围内的内容。
3. 分配下一个 `Fxxx`，创建 `docs/features/Fxxx-*.md`，加 `BACKLOG.md` 行。
4. 涉及行为 / 前端 / API / 集成面的 feature，architect 必须同时产出测试设计：
   测试层级（unit / integration / E2E）、真实入口、前后端 E2E 覆盖、数据与环境、
   失败判据、AC 覆盖映射；不能只写架构。
5. 设置主架构师（thread 创建或绑定时）；关键设计按 §1.1 决定是否多架构师讨论。
6. 方向未定时先过 Design Gate；设计通过前不做实现。

### 5.2 Plan

- 计划让接手者能按原始愿景实施与验收，不是填模板。
- 关键依赖、状态对象、契约、工作单元与验证方式要清楚。
- 计划必须承接 architect 的测试设计：明确哪些 AC 由 unit / integration / E2E /
  真实入口覆盖，哪些留给 quality gate / acceptance，避免实现完再补测试。
- 涉及生命周期对象时，写清 owner、状态变化、恢复 / 删除 / 并发边界。
- 写清方案让谁多付出什么、换来什么；说不出一层防住的真实问题，就不加这一层。

### 5.3 Impl

- 非 trivial 改动在隔离 worktree；分支 target `superagentteam-work`。
- 行为变化按 TDD：先看到可信 RED，再写最少实现，再重构。
- 未知根因先 debugging：复现 / 证据 / 假设实验 / 修复验证；不用猜测代替根因。
- 安全、数据、契约、不可逆面不因“已有测试”降级其他门禁。
- 只使用隔离开发 / 测试数据；不指向生产用户数据。
- 同一文件新增 ≥3 层 fallback 时做坐标系自检：评估替代方案，并解释每层为什么
  不能去掉。

### 5.4 Quality gate

- 完成声明前回读原始需求，逐项对照 AC 与完整旅程。
- 每条 claim 有本次真实命令、cwd、exit code、输出摘要与 gap。
- targeted 能覆盖风险时不机械跑全量；targeted 覆盖不了跨包 / 门禁链时才跑全量。
- 用户可见交付在真实入口走关键交互；未合入改动用当前工位独立端口，不拿
  runtime 的 `3005/3014` 冒充开发证据。
- 核对同根低价值测试的处置（保留修正 / 合并 / 降层 / 删除），附承接覆盖与
  检测力证据。

### 5.5 Review

- **SAT 代码改动至少一个非作者 review（DP-SOP-1）**；review 的**来源与强度**按
  风险选择，不因“开了 PR”自动把 local + cloud + full gate 全拉满。作者不能审自己。
- 默认只选**一个合适的独立验证源**：
  - 本地 peer：项目 / 治理 / SOP / skill 语义、stateful 实现判断；
  - context-blind：安全、数据或契约风险的盲扫（DP-SOP-3：GitHub Actions 自建；
    未配置前用本地独立 reviewer / 外部扫描 fallback）；
  - 愿景守护：只在 feature close 触发。
- 只有两个风险面确实需要不同的人时才加第二只，并分别写明理由。
- reviewer 选择遵循 §1.1 的模型多样性排序并硬排除本次 author；reviewer 可自行
  运行 targeted tests / 验证命令。
- verdict 覆盖 exact HEAD 或可机械证明的 continuity；旧 approval 不批准新实质
  HEAD。P1/P2 修复只回提出 finding 的 active source 覆盖真实 delta；不因
  SHA-only / 机械变化重开 reviewer。
- 每个 finding 有 severity（P1/P2 blocking，P3 non-blocking）与 stance
  （修 / 不修 + 理由）；“修不修都行”不是 review。
- `superagentteam-fresh-context-review` 是 finding generator，不是 verdict 或
  approval；review report 不进被审分支，用 PR comment / thread 消息承载。
- **Sol 测试：** 每条存活的 `must` 规则都要能回答“一只完美遵从的 agent 100%
  执行后，系统是否仍然更好”；不能稳定回答“是”的条款应删除或降为建议。

### 5.6 Merge

- 合入前五条同时成立：风险与验证 / review 来源写清；**代码 / 第一方执行面
  改动至少一个非作者 review verdict 覆盖本次变更**（docs / 机械 fast lane 按
  规则并记录理由）；P1/P2 全关闭；feature / backlog 真相不过度声称；验证与影响面
  匹配。
- Feature 分支 target `superagentteam-work`；合入 `main` 是单独 release PR。
- routine merge 由 gate 后的 merge owner（当次 coder）执行；operator 只守硬门：
  第三方 PR、不可逆 Git、close feature、生产数据边界、runtime 生命周期、凭证 /
  secret、外部发布。
- 不 force push，不改写受保护分支，不绕过 hooks；用 `gh pr merge --merge`（不做
  本地 squash + push + close）。
- `main` ≠ `live`；激活 runtime 需明确授权，不把 merged 当 live。
- 合入后在隔离验收环境验证；未合入改动在 feature checkout 验证。

### 5.7 Acceptance / completion

- 在隔离验收环境验证真实入口与约定结果；不用生产用户数据做第一次测试。
- acceptor 独立于实现 coder；每条 AC 有证据与处置；未满足项当轮补、明确删除或
  operator 签字。
- 用户可见 / 愿景变化的 feature 需要独立愿景守护；acceptor 唯一 accountable。
- 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`。
- 同步 feature doc、BACKLOG、架构 / 报告真相；不以 PR merged 代替 close。
  `BACKLOG` 的 done 行保留并更新状态，不删除（本项目 override）。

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

## 7. 约定面改动预检（SAT 版，DP-SOP-13）

SAT 暂不接 Clowder 的 convention graph 工具链（单独 future feature 推进）；改 MCP
tool、skill manifest、route、workflow callback、SOP 定义等约定面前，先用仓库可用
的 consumer census：

- 用 `rg` / LSP / check scripts 找受影响 consumer 与测试，不凭记忆；
- 自动扫描无法表达语义边界时，列出显式 references 并解释原因；
- 记录 `canonical source`（path#symbol / doc#anchor）、`consumer evidence`
  （可重跑命令 + 输出，或显式引用）、`claim guard`（claim → test / lint / guard →
  什么条件下变红）；
- 证据缺失就停在 Design Gate，不把第一次验证转嫁给 reviewer。

## 8. 安全与数据

- 用隔离开发 / 测试数据；不把本地实验指向生产用户数据。
- 不删除持久化存储、不改 runtime 配置，除非明确授权。
- 不访问分配边界之外的服务或端口。
- 不可逆操作需要明确 operator 授权；机器门禁照常。
- 不读生产凭证；不把 secret 写进 repo / skill / 日志。
- 用自己的身份，不冒充其他 agent。
- 用户可见、可恢复的状态默认持久化；TTL 需要明确 opt-in。

## 9. 证据与汇报

- 没有 fresh command run + output，不作完成声明。
- 记录 command、cwd、commit SHA、base、result 和 gap。
- 区分 `implemented`、`verified locally`、`merged`、`live`、`accepted`。
- 没验证就说没验证；plan 或无关 passing test 不是 proof。
- UI 工作要打开真实入口，记录 URL、操作与结果；读代码不等于看效果。
- Handoff 包含：goal、scope、why、current state、evidence、risks / unknowns，
  以及下一棒 owner 和 action。
- 外部数字 / benchmark / 因果 / 趋势等 claim 进文档或决策前先做 source audit
  （`superagentteam-source-audit`），写清 provenance 与适用性。

## 10. 与其他 SOP / 平台的边界

- 本文是 `development` SOP 的人类叙事；其他领域 SOP 使用各自的
  `sop-definitions/<slug>.yaml`、`docs/sop/<slug>.md` 与 `sop-assets/<slug>/`。
- 同一 thread 只绑定一个 active SOP；跨 SOP 协作新开 thread（`sop.import` 留 v2）。
- Agent 先绑 SOP（`AgentConfig.sopDefinitionId + roleId`）；generic agent 只拿
  base 协作层。thread 显式绑定 SOP 后，system prompt 注入 `sop.md`、role prompt
  与本 SOP 的 skills；role 决定责任 / gate，不按 role 收窄 skill 集。
- `roleDescription` 是 role 之上的 agent overlay，不能削弱 role 约束或授予 gate /
  工具权限。
- base skill 不能被 SOP 覆盖；SOP 不能放宽身份、安全、review、不可逆边界。

## 11. 维护与 Clowder 隔离边界

- 机器定义变化时同步本文与 `sop-assets/develop-sop/workflow-triggers.yaml`；
  `npm run check:sop-definitions` 校验引用、secret、revision 与 workflow，
  `npm run check:doc-index` 校验 feature / 文档索引。
- 本文解释“为什么 / 怎么判断”，不重复定义 id 集合；id 冲突以机器定义为准。
  发现叙事与机器定义漂移时先修真相源，再继续实现。
- 调研来源：Clowder AI `docs/SOP.md`（2026-10-23 的 553 行版本）与本仓迁移时快照
  `docs/SOP.md`（208 行）。`docs/sop/develop-sop.md` 是 SAT 运行时叙事；Clowder
  仓库专属机制（Alpha 验收通道、Runtime 单实例、F303、F242 convention graph、
  Artifact-only PR、Full Sync / Release Provenance、社区 issue 运营、env-registry、
  pnpm 工具链）明确不采用，逐项理由与 SAT 新增项见
  `docs/features/F089/clowder-sop-isolation-mapping.md`。
- 隔离映射是可维护决策：Clowder SOP 有实质变化时重跑映射评审；改判要更新映射
  文档与对应设计记录。
