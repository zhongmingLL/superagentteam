---
title: "开发 SOP — SuperAgentTeam"
doc_kind: sop
status: active
created: 2026-12-13
updated: 2026-12-24
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089, F091, F092, F121, F123]
---

# 开发 SOP — SuperAgentTeam

> **适用范围。** 这是 SuperAgentTeam 开发 agent 的领域工作流叙事。机器真相是
> `sop-definitions/develop-sop.yaml`；角色 prompt / workflow 提示在
> `assets/sop-assets/develop-sop/workflow-triggers.yaml`；本文解释“为什么 / 怎么判断”，
> 不重新定义 id 集合。
>
> **项目覆盖层。** 项目命令、分支、环境与约束在 `AGENTS.md` 和 `docs/plans/`。
> 如果本文与项目规则在“项目事实”上冲突，以项目规则为准；安全、身份、review
> 和不可逆操作边界不因此放宽。
>
> **Project overlay（F123）。** 外部项目与 SAT 项目对等：默认使用项目内 `Fxxx` /
> `BACKLOG.md` / `docs/features` / `docs/plans`，并在 active SOP 绑定或首次 dispatch
> 时默认写入 governance 与文档（`superagentteam.project.yaml`、`AGENTS.md` managed
> block、`BACKLOG.md`、docs 模板）。已有用户文件不覆盖；`bootstrap.mode: off|manual`
> 可关闭；`artifacts.model: external|none` 是显式 opt-out。项目自己的 `AGENTS.md` 与
> profile 优先于 runtime 默认。每个项目有稳定 projectId：F 编号、docs、thread 记忆
> 均项目局部，不跨项目混用。
>
> **运行时事实。** 本机 runtime 与 Alpha 验收栈的入口、端口、数据与恢复步骤见
> `docs/runbooks/F033-local-runtime.md`。

## 0. 愿景驱动（核心原则）

SuperAgentTeam 的开发是**愿景驱动**的。和 operator 确认 feature 愿景后：

- **没达成愿景 = 没完成**。不交半成品，不半路问“要不要继续”；能自决的直接推进，
  需要 operator 拍板的愿景、权限与不可逆边界照常升级。
- 停下来的正当理由只有两类：解决不了的阻塞（技术限制 / 外部依赖）→ 升级
  operator；方向存疑（坐标系警报、范围该砍、体验分叉）→ 停手重估。判断力允许停，
  惰性不允许。
- **约定的可验证结果**（DP-SOP-15）：用户可见结果走真实入口与真实交互；基础设施 /
  契约结果走 E2E、契约或行为验证。不要因为代码写完、测试通过、PR merged 或
  review approved 就宣布完成；`merged` ≠ `accepted`。
- 方向、范围或体验不清楚时，先澄清结果再动手；不要用一个方便的局部任务替换不清楚
  的结果。实现已经不再服务于原结果时，暂停并重新校准。

### 0.1 阶段进度与方向校准

- 阶段成果、用户实际得到的变化、剩余差距和下一步要可见；按真实 truth delta 同步，
  不用“计划完成度”代替真实变化。
- 已确认方向内自主推进；发现愿景、范围或体验解释分叉时及时校准，不等整项实现完才
  展示，也不在每次 Phase merge 后重复索要确认。
- 需要共创时先完成能自决的准备，再拿具体稿、推荐和明确待判断点请 operator 共创；
  既有确认在仍覆盖的范围内复用。
- 大 feature 用明确 Phase 与 close gate；小 feature（1–2 Phase）不需要碰头，直接
  做到底 → 独立愿景守护 → close。

## 1. 30 秒决策卡

| 情况 | 默认动作 |
|---|---|
| 纯文档 / 机械改动（可逆、无冲突、单 commit 回滚） | 跑受影响检查，走 docs / 机械 fast lane；治理 / SOP / skill / 契约文档仍需非作者 review。 |
| 普通 feature / 代码改动 | 隔离 worktree，按风险选验证，自检，**至少一个非作者 review**；SAT 项目合入 `superagentteam-work`，外部项目按 `superagentteam.project.yaml` 的 base / PR 约定。 |
| 数据 / 安全 / 契约 / 不可逆 | 专门验证 + 对应风险面的独立 reviewer；不可逆操作先拿授权。 |
| 用户可见 / 愿景变化 feature close | completion 内 acceptance + 独立愿景守护。 |
| 改 SOP 定义 / skill catalog / gate / harness | 元风险：非作者 reviewer 覆盖最终实质内容。 |
| 命令、依赖或环境不确定 | 先查仓库；仍不确定就写 `unknown`，不要猜。 |

> **Review 下限（DP-SOP-1）。** 代码 / 第一方执行面改动始终需要风险匹配的验证 +
> 至少一个非作者 review；docs / 机械改动可走 fast lane。

## 2. Runtime 单实例保护（P0）

正式 runtime 是本机唯一的受管运行栈，不是开发 / 测试靶子；入口、端口、数据与恢复
步骤以 `docs/runbooks/F033-local-runtime.md` 为准。

- **单实例**：一个 data dir 同一时间只运行一个 daemon。daemon 启动时获取
  `<data-dir>/daemon.lock` writer fence；已有存活实例时 fail `already_running`；
  `<data-dir>/boot-ledger.jsonl` 记录 started / ready / stopping / stopped / exited /
  failed 生命周期，`<data-dir>/runtime-state.json` 记录 stack identity。
- **统一入口**：只用 `superagentteam runtime <start|status|end|restart>`。`start` 幂等
  （已 running 返回 already running），启动前做端口 / env preflight；`status` 区分
  `not_started` / `running` / `degraded` / `stale` / `stopped` / `failed`；`end` 只对
  identity-verified 的本 stack（pid + startedAt + command）发信号，不按端口盲杀。
- **边界**：正式 runtime 在专用 `superagentteam-runtime` worktree（repo sibling）
  运行，只 ff-only 消费已合入代码，不手工改；未合入改动在 feature worktree /
  独立端口自测，不碰 runtime 端口（`3005/3014`）与 data（默认
  `~/.superagentteam-runtime/data`）。
- **授权**：runtime 重启 / 激活 / 停服、删除或迁移 runtime data 都是 operator 任务，
  先拿明确授权；不把 secret 写进仓库、日志或聊天；已合入改动的验收走 Alpha 栈，
  不拿 runtime 冒充验收。

## 3. Alpha 验收通道

已合入改动在隔离 Alpha 栈验收；runtime 不是验收靶子，用户也不承担首轮 QA。

| 角色 | checkout（repo sibling） | 端口（web / daemon） | 数据 / env |
|---|---|---|---|
| runtime（正式） | `superagentteam-runtime` | `3005` / `3014` | `~/.superagentteam-runtime/data` · `runtime.env` |
| Alpha（验收 / test） | `superagentteam-alpha` | `3007` / `3016` | `~/.superagentteam-alpha/data` · `alpha.env` |

- Alpha 栈只消费已合入代码；未合入改动在当前 feature worktree 的独立端口 / data dir
  自测，不读写 runtime 的端口与 data。
- 启动 / 状态 / 收尾都走同一 `runtime <start|status|end>` 入口；完整命令与故障处理见
  `docs/runbooks/F033-local-runtime.md`。
- 用户可见 / 愿景变化 / 集成改动在 Alpha 走真实入口与关键交互，并记录 URL、操作、
  结果与证据；feature close 的独立愿景守护与 operator 验收优先在 Alpha 完成。
- 已合入改动的验收用 Alpha（`3007/3016`）；不得用 runtime（`3005/3014`）冒充。

## 4. 四角色与动态选人

| role | 责任 |
|---|---|
| `architect` | 设计、架构、计划、AC、测试设计与设计真相；为行为 / 前端 / API / 集成面规划单元、集成、前后端 E2E 验证；kickoff / completion 输入 |
| `coder` | 实现、自检、测试、修复、merge 执行；impl / quality_gate / merge |
| `reviewer` | 非作者代码检视，可自行运行测试；findings 带 severity + stance |
| `acceptor` | 需求验收与 feature close；收集 coder / reviewer acceptance 证据 |

`operator` 是 human-only 硬门，不是第五个开发 role。角色是责任槽位，不授予工具权限，
也不能自批。一个 agent 只能按一个 SOP role 创建；generic agent 只拿 base 协作层。

### 4.1 主架构师与动态选人（F092）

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

## 5. 五轴风险路由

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

## 6. 车道

stage 是告示牌，不是必须串行的状态机。`required` 表示“必须处置”，不表示
“必须按顺序全部执行”；跳过的 stage 必须记录“跳过了什么、为什么”。

| 车道 | 适用 | 关键动作 |
|---|---|---|
| kickoff / Design Gate | 新 feature、UX / 架构方向未定、价值取舍 | 项目内工作项 / feature doc、BACKLOG 行、Design Gate |
| plan | 跨组件、状态对象、依赖或顺序不清 | `superagentteam-writing-plans` |
| impl | 代码 / skill / 脚本 / 执行面 | worktree、TDD、debugging |
| quality_gate | 所有交付 | 命令 + 输出 + 愿景覆盖 |
| review | 代码改动至少一个非作者 review；来源按风险选 | 独立 verdict、exact HEAD、finding stance |
| merge | 进入受保护分支 | PR、风险轴、验证、review / fast lane 证据 |
| completion | feature close / acceptance / 真相同步 | AC 证据、项目工作项 / BACKLOG、独立守护 |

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
- **reuse**：复用外部参考实现前先读 `docs/reuse/REUSE-MATRIX.md` 与对应卡片，记录
  intentional divergence。
- **external contribution**：外部 PR / issue 走 `superagentteam-opensource-ops`；
  先做 author / custody grounding。

`fresh_context` 是可选 skill / lane（`superagentteam-fresh-context-review`），不是
stage，也不是 approval authority。运行时把当前 stage 记录在 thread 的 stage 告示牌
（`sop_binding_json.bulletin`），用 `superagentteam_update_workflow_stage` 更新；
它只是给下一棒看的告示牌，不改变球权、gate 或 SOP 绑定 revision。告示牌可带四项
checks（`qualityGatePassed` / `reviewApproved` / `visionGuardDone` / `branchSynced`；
agent 只能写 `attested` / `unknown`，`verified` 保留给 daemon 机器证据）与
`featureId`（关联 F 号，校验 BACKLOG / feature 文档）；用
`superagentteam_get_workflow_sop` 读取完整 workflow board（含最近 gate 决策），
`thread_context` 也会附带 active SOP 的 stage/checks 摘要。Active binding 时
`get_workflow_sop` 还返回 advisory `ruleEvaluation`：目前只把 `quality-evidence`
的命令证据判为 `pass` / `violation` / `unknown`（来自最近 200 条 thread 消息中的
bash/powershell 记录）；它不阻断 gate、不替代人工 / review 语义核对，其余 51 条
规则保持 `manual_only`。

## 7. 开发流程

### 7.1 Kickoff

1. 回读原始诉求、已有设计与约束。
2. 写清约定的可验证结果、AC、需求 checklist、不在范围内的内容。
3. 默认登记项目内工作项：分配下一个项目局部 `Fxxx`、创建 `docs/features/Fxxx-*.md`、
   加 `BACKLOG.md` 行（SAT 与外部项目对等）。可用 `superagentteam_feat_index` 按 F 号 /
   关键词查当前项目的 feature、plan 与 BACKLOG；只有 profile 显式
   `artifacts.model: external|none` 时才改用项目原生约定。F 编号是项目内编号，不同项目
   可各自有 `F001`，不得跨项目复用。
   外部项目如设置 `bootstrap.mode: manual`，operator 可先运行
   `superagentteam project bootstrap <project-path>` 安装治理与文档模板。
4. 涉及行为 / 前端 / API / 集成面的 feature，architect 必须同时产出测试设计：
   测试层级（unit / integration / E2E）、真实入口、前后端 E2E 覆盖、数据与环境、
   失败判据、AC 覆盖映射；不能只写架构。
5. 设置主架构师（thread 创建或绑定时）；关键设计按 §4.1 决定是否多架构师讨论。
6. **Feature 开发建契约任务**：architect 用 `superagentteam_create_task` + `entrustedWork`
   建契约任务（`kind=work`；`admission.sourceRefs` 引用同 thread operator 消息，
   `developmentScope` 锁定 feature / phase / acceptedRevision，`intendedOutcome` +
   `closure.condition` / `expectedSignal`），不用普通任务（无 `entrustedWork`）。
7. 方向未定时先过 Design Gate；设计通过前不做实现。

### 7.2 Plan

- 计划让接手者能按原始愿景实施与验收，不是填模板。
- 关键依赖、状态对象、契约、工作单元与验证方式要清楚。
- 计划必须承接 architect 的测试设计：明确哪些 AC 由 unit / integration / E2E /
  真实入口覆盖，哪些留给 quality gate / acceptance，避免实现完再补测试。
- 涉及生命周期对象时，写清 owner、状态变化、恢复 / 删除 / 并发边界。
- 写清方案让谁多付出什么、换来什么；说不出一层防住的真实问题，就不加这一层。

### 7.3 Impl

- 非 trivial 改动在隔离 worktree；SAT 项目分支 target `superagentteam-work`；外部项目按
  `superagentteam.project.yaml` 的 worktree 模式（SAT worktree CLI / `git-worktree` /
  `project-native`）与 base 分支；默认不假设 SAT CLI 存在。
- 行为变化按 TDD：先看到可信 RED，再写最少实现，再重构。
- 未知根因先 debugging：复现 / 证据 / 假设实验 / 修复验证；不用猜测代替根因。
- 安全、数据、契约、不可逆面不因“已有测试”降级其他门禁。
- 只使用隔离开发 / 测试数据；不指向生产用户数据。
- 同一文件新增 ≥3 层 fallback 时做坐标系自检：评估替代方案，并解释每层为什么
  不能去掉。

### 7.4 Quality gate

- 完成声明前回读原始需求，逐项对照 AC 与完整旅程。
- 每条 claim 有本次真实命令、cwd、exit code、输出摘要与 gap。
- `get_workflow_sop.ruleEvaluation` 可作为 `quality-evidence` 的最低机械信号；
  `pass` 仍不等于风险匹配，`violation` / `unknown` 需补齐真实 fresh evidence。
- targeted 能覆盖风险时不机械跑全量；targeted 覆盖不了跨包 / 门禁链时才跑全量。
- 用户可见交付在真实入口走关键交互；未合入改动用当前工位独立端口，不拿
  runtime 的 `3005/3014` 冒充开发证据。
- 核对同根低价值测试的处置（保留修正 / 合并 / 降层 / 删除），附承接覆盖与
  检测力证据。

### 7.5 Review

- **SAT 代码改动至少一个非作者 review（DP-SOP-1）**；review 的**来源与强度**按
  风险选择，不因“开了 PR”自动把 local + cloud + full gate 全拉满。作者不能审自己。
- 默认只选**一个合适的独立验证源**：
  - 本地 peer：项目 / 治理 / SOP / skill 语义、stateful 实现判断；
  - context-blind：安全、数据或契约风险的盲扫（DP-SOP-3：GitHub Actions
    `Cloud context-blind review`，canonical 触发 `npm run cloud-review:trigger -- --pr N`
    + `Cloud Review` check；消费带 exact HEAD 的 `sat-cloud-review@v1` PR comment /
    `automationState.cloudReview`；D2=B 条件满足时可作独立源，见下；未配置 / 失败时回退
    本地独立 reviewer，不自动通过）；
  - 愿景守护：只在 feature close 触发。
- 只有两个风险面确实需要不同的人时才加第二只，并分别写明理由。
- reviewer 选择遵循 §4.1 的模型多样性排序并硬排除本次 author；reviewer 可自行
  运行 targeted tests / 验证命令。
- verdict 覆盖 exact HEAD 或可机械证明的 continuity；旧 approval 不批准新实质
  HEAD。P1/P2 修复只回提出 finding 的 active source 覆盖真实 delta；不因
  SHA-only / 机械变化重开 reviewer。
- Context-blind cloud review（DP-SOP-3）：显式运行
  `npm run cloud-review:trigger -- --pr N`（返回 `triggered` / `already_running` /
  `already_reviewed` / `blocked`；`Cloud Review` check 绿只表示 review 已产出，不是 approve）；
  PR tracking 解析 `github-actions[bot]` 的 `sat-cloud-review@v1` comment 为 PR task
  `automationState.cloudReview`（exact head / coverage / verdict / findings / round / sealed），
  等待用 `github_pr` wait 的 `cloud_review_result`（同 HEAD 新结果，旧 HEAD 不匹配）。
  D2=B（operator 2026-12-26）：exact HEAD + `coverage: complete` + `verdict: approved`（无
  blocking P1/P2）+ 未封板（round < 5）时 cloud 结果可满足独立 review 源；`partial` / 非 approved /
  封板（round ≥ 5）/ 不可用仍回本地有状态 reviewer final；`checks.reviewApproved` 仍只由本地
  F108 approved verdict 写入。
- 运行时 review 用 `superagentteam_request_review` 开 review packet（非作者
  reviewer + `subjectRef` + 完整 `reviewedHeadSha`）并唤醒 reviewer；reviewer 可
  `superagentteam_ack_review_request` 记 consumption，并用
  `superagentteam_record_review_verdict` 记录每个 request 唯一、不可变的 exact-HEAD
  verdict（findings 必带 severity + stance）；`approved` 由 daemon 写
  `checks.reviewApproved = verified`，`changes_requested` 回落 `unknown`，复审开新
  request（新 HEAD 不继承旧 approval）。
- review packet 由实现作者（coder）在 quality_gate 通过后直接开
  （`superagentteam_request_review`）；不经 architect 转交或代开。architect 仅在换
  reviewer、争议 / 结构变化、或 coder 无法继续时介入，并在 packet summary 写明原因。
- 每个 finding 有 severity（P1/P2 blocking，P3 non-blocking）与 stance
  （修 / 不修 + 理由）；“修不修都行”不是 review。
- `superagentteam-fresh-context-review` 是 finding generator，不是 verdict 或
  approval；review report 不进被审分支，用 PR comment / thread 消息承载。
- **Sol 测试：** 每条存活的 `must` 规则都要能回答“一只完美遵从的 agent 100%
  执行后，系统是否仍然更好”；不能稳定回答“是”的条款应删除或降为建议。

### 7.6 Merge

- 合入前五条同时成立：风险与验证 / review 来源写清；**代码 / 第一方执行面
  改动至少一个非作者 review verdict 覆盖本次变更**（docs / 机械 fast lane 按
  规则并记录理由）；P1/P2 全关闭；feature / backlog 真相不过度声称；验证与影响面
  匹配。
- SAT 项目 Feature 分支 target `superagentteam-work`，合入 `main` 是单独 release PR；
  外部项目按 project overlay / 项目自身 PR 与分支策略。
- routine merge 由 gate 后的 merge owner（当次 coder）执行；operator 只守硬门：
  第三方 PR、不可逆 Git、close feature、生产数据边界、runtime 生命周期、凭证 /
  secret、外部发布。
- 不 force push，不改写受保护分支，不绕过 hooks；用 `gh pr merge --merge`（不做
  本地 squash + push + close）。
- `main` ≠ `live`；激活 runtime 需明确授权，不把 merged 当 live。
- 合入后在 Alpha 验收栈验证（§3）；未合入改动在 feature checkout 验证。

### 7.7 Acceptance / completion

- 在 Alpha 验收栈（§3）或等价的隔离验收环境验证真实入口与约定结果；不用生产用户
  数据做第一次测试。
- acceptor 独立于实现 coder；每条 AC 有证据与处置；未满足项当轮补、明确删除或
  operator 签字。
- 用户可见 / 愿景变化的 feature 需要独立愿景守护；acceptor 唯一 accountable。
- 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`。
- 同步项目工作项 / feature doc / BACKLOG、架构 / 报告真相；不以 PR merged 代替 close。
  项目 BACKLOG 的 done 行保留并更新状态，不删除（默认项目结构）；显式 opt-out 项目按
  其原生工作项约定。
- 契约任务用 `superagentteam_close_contract_task` 证据化关闭（`satisfied` +
  `evidenceRefs`，如 `gate:<id>` / `pr:<owner/repo#n>` / `commit:<sha>`）；不要用
  `update_task status=done`（会被 `contract_requires_close` 拒绝）。

### 7.8 项目隔离与记忆

- 每个项目有稳定 projectId（git 逻辑身份 + 子路径；同一 repo 的 worktree 共享项目身份，
  monorepo 子目录各自独立；非 git 目录按 canonical path）。
- 每个项目使用独立记忆库：安装自身项目沿用 `dataDir/memory.db`（保留既有 F109 数据与
  Hub 记忆页连续性），外部项目使用 `dataDir/projects/<projectId>/memory.db`；索引当前
  项目 docs、归属该项目的 thread messages 与 sealed sessions。索引根：安装自身项目取
  `installationRoot` 当前 checkout；外部项目取项目主 checkout，避免 linked worktree 产生
  重复 workspace。
- `search_evidence` / `memory_read` / `list_recent` 默认只读当前 thread 所属项目；
  跨项目 anchor 不可读；没有「全局混搜」默认路径。Durable knowledge 写 `docs/lessons/`
  或 feature doc，由索引回读。
- 项目 F 编号、docs、记忆与 runtime 状态都按项目隔离；不得把项目 A 的文档、F 编号、
  thread 记忆或凭证带入项目 B。

## 8. 命令入口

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
node scripts/superagentteam/check-legacy-boundary.mjs

# Git
git status --short --branch
git diff --check
```

`build:offline` 需要按 `UPSTREAM.md` 先 hydrate pinned model data；WSL2 / 主机差异见
`docs/reports/2026-10-26-pi-v1.4.0-baseline.md`。

## 9. 约定面改动预检

本 SOP 暂不依赖 convention graph 工具链（单独 future feature 推进）；改 MCP tool、
skill manifest、route、workflow callback、SOP 定义等约定面前，先用仓库可用的
consumer census：

- 用 `rg` / LSP / check scripts 找受影响 consumer 与测试，不凭记忆；
- 自动扫描无法表达语义边界时，列出显式 references 并解释原因；
- 记录 `canonical source`（path#symbol / doc#anchor）、`consumer evidence`
  （可重跑命令 + 输出，或显式引用）、`claim guard`（claim → test / lint / guard →
  什么条件下变红）；
- 证据缺失就停在 Design Gate，不把第一次验证转嫁给 reviewer。

## 10. 安全与数据

- 用隔离开发 / 测试数据；不把本地实验指向生产用户数据。
- 不删除持久化存储、不改 runtime 配置，除非明确授权。
- 不访问分配边界之外的服务或端口。
- 不可逆操作需要明确 operator 授权；机器门禁照常。
- 不读生产凭证；不把 secret 写进 repo / skill / 日志。
- 用自己的身份，不冒充其他 agent。
- 用户可见、可恢复的状态默认持久化；TTL 需要明确 opt-in。

## 11. 证据与汇报

- 没有 fresh command run + output，不作完成声明。
- 记录 command、cwd、commit SHA、base、result 和 gap。
- 区分 `implemented`、`verified locally`、`merged`、`live`、`accepted`。
- 没验证就说没验证；plan 或无关 passing test 不是 proof。
- UI 工作要打开真实入口，记录 URL、操作与结果；读代码不等于看效果。
- 要 operator 看文件 / 日志 / diff 时用 `superagentteam_workspace_navigate` 打开 Hub Workspace；只有 `deliveryStatus=applied` 才能说“已打开看到”，`queued` / `unconfirmed` 要如实说明。
- Handoff 包含：goal、scope、why、current state、evidence、risks / unknowns，
  以及下一棒 owner 和 action。
- 外部数字 / benchmark / 因果 / 趋势等 claim 进文档或决策前先做 source audit
  （`superagentteam-source-audit`），写清 provenance 与适用性。

## 12. 与其他 SOP / 平台的边界

- 本文是 `development` SOP 的人类叙事；其他领域 SOP 使用各自的
  `sop-definitions/<slug>.yaml`、`docs/sop/<slug>.md` 与 `assets/sop-assets/<slug>/`。
- 同一 thread 只绑定一个 active SOP；跨 SOP 协作新开 thread（`sop.import` 留 v2）。
- Agent 先绑 SOP（`AgentConfig.sopDefinitionId + roleId`）；generic agent 只拿
  base 跨 SOP 层（F128 后 19 个）。thread 显式绑定 SOP 后，system prompt 注入
  `sop.md`、role prompt 与本 SOP 专属的 21 个 skills；role 决定责任 / gate，
  不按 role 收窄 skill 集；与开发 SOP 无关的通用 skill 不再挂在 SOP 层。
- `roleDescription` 是 role 之上的 agent overlay，不能削弱 role 约束或授予 gate /
  工具权限。
- base skill 不能被 SOP 覆盖；SOP 不能放宽身份、安全、review、不可逆边界。

## 13. 维护

- 机器定义变化时同步本文与 `assets/sop-assets/develop-sop/workflow-triggers.yaml`；
  `npm run check:sop-definitions` 校验引用、secret、revision 与 workflow，
  `npm run check:doc-index` 校验 feature / 文档索引。
- 本文解释“为什么 / 怎么判断”，不重复定义 id 集合；id 冲突以机器定义为准。
  发现叙事与机器定义漂移时先修真相源，再继续实现。
- 运行时入口 / 端口 / 数据与恢复细节以 `docs/runbooks/F033-local-runtime.md` 为准；
  本文不复制完整命令。
