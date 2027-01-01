---
title: "Clowder 开发 SOP 动作清单 → SAT 现状与待办"
doc_kind: note
status: active
created: 2026-12-15
updated: 2026-12-27
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F111, superagentteam/F113, superagentteam/F118, superagentteam/F119, superagentteam/F121, superagentteam/F122, superagentteam/F123]
topics: [sop, clowder-parity, dev-sop, gap-analysis, todo]
---

# Clowder 开发 SOP 动作清单 → SAT 现状与待办

> 用途：operator 2026-12-15 要求「调研 Clowder 整个开发 SOP 会做什么事情（例如创建任务），
> 当前 SAT 还缺哪些动作」；2026-12-24 基于已落地项（F089–F123）更新。
> 本文把 Clowder 开发 SOP 的动作面逐项列出、对照 SAT 现状，并把缺口整理成待办清单。
>
> **2026-12-27 F123.2 重开（已合入并部署：PR #620/#621/#622，runtime `b8f196f1a` boot 320）：** operator 2026-12-26
> 重新定调：**外部项目与 SAT 对等，默认写入治理与文档，外部项目需要自己的记忆并做好项目隔离**。
> F123.2 改默认 `artifacts.model=sat-feature-index`（`external/none` 仅显式 opt-out），active SOP
> 绑定 / 首次 dispatch 自动幂等 bootstrap `superagentteam.project.yaml` + `AGENTS.md` managed block +
> `BACKLOG.md` + docs 模板；项目身份由 git 逻辑 repo + 子路径推导（worktree 共享、monorepo 子目录
> 分离）；记忆按项目隔离（安装自身项目沿用 `dataDir/memory.db`，外部项目
> `dataDir/projects/<projectId>/memory.db`）；`develop-sop.yaml` 升 **v0.13.0**（50 规则 = 49
> `manual_only` + 1 `command_pattern` 不变）；runtime 已部署 `b8f196f1a`（bootSequence 320）。
>
> **2026-12-24 F123 更新（PR #613 merged `514b015f812b`）：** 开发 SOP 外部项目化：
> 新增只读 `superagentteam.project.yaml`（`superagentteam/project-profile@v1`）+ 自动探测的
> project overlay；`develop-sop.yaml` 升 **v0.12.0**（仍 50 规则 = 49 `manual_only` +
> 1 `command_pattern`）。外部项目不要求 SAT 的 Fxxx / `docs/features` / `BACKLOG.md` /
> `superagentteam-work` / `npm run worktree:new` / `UPSTREAM.md` / `KERNEL_GAPS.md`；
> 项目自身 `AGENTS.md` 与原生命令 / worktree / VCS / PR / review authority 优先。零写盘、
> 无 DB migration / Hub Web 改动；runtime 已部署 `514b015f812b`（bootSequence 316），
> `get_workflow_sop.projectProfile` / turn plan `project-overlay` 已生效。
>
> **2026-12-24 F122 更新（PR #611 merged `1c1c191b396a`）：** DP-SOP-3 GitHub Actions
> context-blind review 已落地：`cloud-review` label / workflow_dispatch 显式触发、只 checkout
> base 并核对 exact head / 冻结 diff、OpenAI-compatible provider typed verdict、幂等 bot PR
> comment（`sat-cloud-review@v1`）与 merge-gate 封板协议。repo-level 改动，无 runtime deploy；
> operator 配 `CLOUD_REVIEW_API_KEY` / `CLOUD_REVIEW_MODEL`（可选 `CLOUD_REVIEW_API_URL`）+
> `cloud-review` label 后首次 live dogfood。
>
> **2026-12-24 F121 更新（PR #609 merged `f4182885215f`，runtime bootSequence 314）：** 7 条 machine-shaped 规则收敛为
> **1 条真实 `command_pattern`（`quality-evidence`）+ 6 条 `manual_only`**，50 条规则 =
> 49 manual + 1 command；新增 `StoredToolEvent.isError`、最近 200 条 thread 消息的 bash/powershell
> 命令 trace、窄 evaluator 与 `get_workflow_sop.ruleEvaluation`（advisory，不阻断 gate）。
> changedFiles / gitState / env / handles / diff trace、完整 10 类 evaluator、v0.11.0 compliance eval
> 仍未实现；F089 / F093 close 双门仍待 operator 拍板。
>
> **2026-12-23 复核基准（历史）：** `superagentteam-work` @ `35bf1bb91`（F120 closeout；产品代码 merge
> `35bf1bb91`；runtime 运行 `35bf1bb91`，bootSequence 312）；SOP definition v0.10.0；
> skill catalog 40（27 base + 13 dev SOP）；A2A worker tools 38 + rich block = 39；
> 对照 `docs/architecture/0022-sop-platform.md`、`docs/features/F089/clowder-sop-isolation-mapping.md`
> 与当前代码；Clowder 参考 checkout @ `e30a5c696`。
> §1 保留 Clowder 动作参考；§2–§5 为本次复核更新。
>
> **2026-12-23 复核要点：**
> - **Agent 主动能力 5/6 已落地并部署**：F113 `workspace_navigate`（boot 300）、F114 `preview_open`（301）、
>   F115 `publish_image`（302）、F116 `propose_session_handoff`（303）、F117 `start_vote` / `cast_vote`（304）；
>   仅剩 `generate_document`（P3 暂缓，SAT 无 IM 通道、内部文档用 workspace Markdown 即可）。
> - **F118 对齐 Clowder session seal 语义**：session strategy + context health（migration 033）、auto-seal、
>   T13 bootstrap、unseal/restore、handoff 5 分钟 cooldown + 5/h 限流、resume circuit breaker（boot 306）。
> - **F119 迁移 8 个 Clowder 开发相关 skill 并重分层**：8 个迁为 SAT-native base；11 个跨领域通用方法论升 base；
>   catalog 40 = 27 base + 13 development SOP；`develop-sop.yaml` version `0.9.0 → 0.10.0`（base 全局注入 +
>   stage skills 只留 SOP 专属）。
> - **F120 补齐 worktree lifecycle 工具化**：`npm run worktree:new` / `bind-pr` / `inventory` / `finish` /
>   `trim`（base 同步、在飞 PR 文件重叠、端口 + dataDir 隔离、review TTL、released/retained 回执；
>   boot 312）；未登记 legacy 工位只报告不清理。
> - **P0 动作面维持清零**；剩余 P1 是 SOP 平台机器化（predicate evaluator / 复放 trace / lane 分类 /
>   feature-truth / 愿景守护 / eval-verdict-friction / cloud review），不是缺 agent 动作。
> - F089 / F093 close 双门仍待 operator 拍板；compliance eval 仍停在 v0.1.0，需按 v0.10.0 + 40 skills +
>   F095–F119 能力重跑。
>
> **2026-12-22 复核基准（历史）：** `superagentteam-work` @ `d9b3dcad8`（F112 Phase 2 closeout；
> 实现 merge `22e62a5a6`；runtime 运行 `22e62a5a6`，bootSequence 299）。
>
> **2026-12-22 复核要点（历史）：**
> - P0 动作面维持清零（F095–F112）；F112 Phase 2 后 `propose_thread` 已对齐 Clowder F128 核心语义，
>   当时 Agent 主动能力剩 6 项（`start_vote` / `workspace_navigate` / `preview_open` / `generate_document` /
>   `publish_image` / `propose_session_handoff`）。
> - **最大缺口从“缺动作”转向“SOP 平台机器化”**：SAT 有 50 条规则（43 `manual_only`），但无运行期
>   predicate evaluator，也没有可供复放的 trace；Clowder 已有 `evaluatePredicate`（10 类 predicate）+
>   `SopTrace`（命令 / 变更文件 / git / env / handles / diff）+ `eval-sop` verdict adapter，
>   但定时 `eval:sop` 域自 2026-10-01 起休眠，确定性规则改由 merge-gate / quality-gate / pre-commit 承担。
> - Clowder 的车道分类、worktree、feature-truth、co-creation 分类都有脚本执行；SAT 的 8 条 lane
>   目前是声明式（YAML + 文档），没有自动分类器 / 工位管理服务。
> - 新增规则级对照：Clowder 有 26 条规则、SAT 有 50 条，其中 4 个 rule id 同名，其余多为同义改写或
>   设计差异；真正值得补的规则缺口见 §3.1 / §3.3。
> - F089 / F093 close 双门（独立愿景守护 + operator 硬门）仍待 operator 拍板。
>
> **2026-12-21 F111 更新（PR #578 merged `ff7f7ecd1`；closeout PR #579 merged `cc479b282`）：** SOP 可观测面
> （trajectory `sopTrace`、Hub 展示、`sop.*` 日志事件、`check:sop-doc-sync`）与 022 口径对齐已合入并部署；predicate 运行期求值器与
> compliance eval 仍未实现（F111 时定义 v0.9.0，现定义 v0.10.0）。实现状态以 `docs/features/F111-sop-observability.md` 为准。
>
> **2026-12-21/22 F112 更新（Phase 1 PR #582 merged `4d6b62d`；Phase 2 PR #585 merged `22e62a5a6`）：**
> agent `propose_thread` 已合入并部署；Phase 2 对齐 Clowder F128 核心语义（approval-time edit / revision request /
> parentThreadId / reportingMode / declaredWorkMode / seed 主 Thread 回报头 / `#ideate` 并行 wake / pinned；
> migration 030），明确不照搬 Groups / task custody / text-@ fallback；A2A worker tools 当时为 32 + rich block = 33
> （F113–F117 后为 38 + rich block = 39）。
> 实现状态以 `docs/features/F112-propose-thread.md` 为准。
>
> **调研口径：**
> - Clowder（local reference @ `e30a5c696`，2026-12-05）：`docs/SOP.md`（553 行，7 stage + 风险路由 + Co-Creation Docs/Artifact-only/Hotfix/Full Sync 车道）、
>   `sop-definitions/development.yaml`（kickoff / impl / quality_gate / fresh_context / review / merge / completion）、
>   `cat-cafe-skills/{feat-lifecycle,worktree,tdd,quality-gate,request-review,receive-review,merge-gate,fresh-context-review}`、
>   `packages/mcp-server` 多 server 工具面（collab / memory / limb / finance / signals 等；开发 SOP 相关动作约 40）、
>   `packages/shared/src/types/task.ts`。
> - SAT：`docs/sop/develop-sop.md`、`sop-definitions/develop-sop.yaml`（v0.10.0：4 roles / 6 stages / 6 gates / 50 rules）、
>   `packages/superagentteam-skills`（40 skills：27 base + 13 dev SOP）、A2A 工具面（38 A2A + rich block = 39 worker tools）、
>   `packages/superagentteam-daemon/src/domains/`、`BACKLOG.md`。
>
> **图例：** ✅ SAT 已有等价能力；🟡 部分/仅文档约定/仅 CLI；❌ SAT 缺该动作；➖ 有意不采用（设计差异）。

## 1. Clowder 开发 SOP 会做什么

### 1.1 按 stage

| Stage | Clowder 动作（工具/脚本/产物） |
|---|---|
| **kickoff** | 开工前 Recall（`search_evidence` / `graph_resolve` / `list_recent`）→ 关联检测（`feat_index` / ROADMAP / features）→ 分配 F 号 → 创建 feature 聚合文档（AC、User Journey、需求 Checklist、Tips）→ 更新 `ROADMAP.md` / BACKLOG → commit；`create_task`（毛线球）；`update_workflow`（stage/baton/resumeCapsule/checks）；`resolve_development_work` / `development_work`（接活）；`multi_mention` / `propose_thread`；`retain_memory_callback`；Needs Me / proposal / rich-block 决策 |
| **impl** | `worktree:new`（main 同步、在飞 PR 文件重叠、Redis/端口隔离）；加载 skill（consumption）；RED→GREEN 测试；约定面预检（`convention-graph:code-consumers`，F242）；五轴风险判断选道；进展 `update_workflow` / `post_message` / `create_rich_block`；等外部条件 `hold_ball`（wakeWhen / wakeAfterMs）+ `get_hold_status`；长任务 `propose_session_handoff`；摩擦 `capture_paw_feel`；`preview_open` / `workspace_navigate`；`publish_image` / `generate_document` |
| **quality_gate** | 愿景覆盖 / AC 对照 / targeted 或 full gate 验证 / 证据收集；`check:architecture-ownership`、`check:capability-tips`、`git log --grep` + `gh pr list` 核实；真实入口 dogfood；质量报告；`update_task` / `update_workflow` checks |
| **fresh_context** | 触发 fresh-context subagent → findings list（非 verdict）；作者处理 findings |
| **review** | 选独立验证源（local peer / cloud）；review packet；`worktree:new --role review --policy ttl` 沙箱；发请求（`post_message` / `multi_mention`）；consumption 测量（`prepare/bind/record_request_review_consumption`）；reviewer 出 verdict（severity+stance、exact HEAD）；`localReviewVerdict` / `record_request_review_owner_fact`；receive-review（Red→Green、Push Back、fallback 层数检测） |
| **merge** | 风险路由 merge gate 5 条 + Evidence Manifest + HEAD 校验（`gh pr view`）；CI/PR 跟踪；`gh pr merge --squash`；合入后 feature/ROADMAP truth 同步；Alpha 验收；Artifact-only PR 专用 10 条车道；release provenance / full sync（Clowder 双仓特有） |
| **completion** | 独立愿景守护验收最终产品；operator 硬门 close；`close_entrusted_work` / `development_return`；文档/BACKLOG/ROADMAP 收口；`update_task done`；worktree 收尾；复盘 `self-evolution` / `publish_verdict` / `record_eval_lifecycle` |

### 1.2 横切动作面

| 类别 | Clowder 工具 / 能力 |
|---|---|
| 任务（毛线球） | `create_task` / `list_tasks` / `update_task`（thread 任务面板、跨 session 持久、`ownerCatId`、`status: todo\|doing\|blocked\|done`、`why`、`relatedFeatureId`、dispatch gate） |
| 记忆 | `search_evidence` / `graph_resolve` / `list_recent` / `session_search` / `read_file_slice` / `retain_memory_callback` |
| workflow 告示牌 | `get_workflow_sop` / `update_workflow`（stage、baton、resumeCapsule、4 项 checks） |
| 审批 / 决策 | Needs Me、`get_pending_decisions`、proposal cards（person/taste/schedule/entity）、rich-block `awaitResponseV1` |
| 协作 / 路由 | `post_message` / `cross_post_message` / `multi_mention` / `start_vote` / `propose_thread` / `hold_ball` |
| 派活 / 托管 | `resolve_development_work` / `development_work` / `admit_entrusted_work` / `close_entrusted_work` / `development_return`（F167 custody） |
| 运行态 / 产物 | `workspace_navigate` / `preview_open` / `publish_image` / `generate_document` / `create_rich_block` |
| PR / CI | CI/CD tracking（F133）、PR tracking（`register_pr_tracking` 文档/技能侧）、`gh` 流程 |
| 摩擦 / 评测 | `capture_paw_feel`、`publish_verdict`、`record_eval_lifecycle`、`code-as-harness` / `self-evolution` |

## 2. SAT 现状对照（2026-12-24）

> 基准：`superagentteam-work` @ `b8f196f1a`（F123.2 + 记忆索引根修复 #621/#622 closeout）；
> runtime 运行 `b8f196f1a`（bootSequence 320）。
> 下表按当前代码与文档复核，不沿用旧状态。

### 2.1 Clowder 动作面 → SAT 现状

| 动作 | SAT 现状 | 说明 |
|---|---|---|
| A2A 消息 / 唤醒 / 多猫 | ✅ | `post_message` / `cross_post_message` / `multi_mention` + 回执 F088 |
| Thread 上下文 / 花名册 | ✅ | `thread_context` + `list_agents`（F093.3）+ 精简 T2 roster |
| SOP 定义 / 角色 / 选人 | ✅ | `develop-sop.yaml` v0.13.0（4 roles / 6 stages / 6 gates / 50 rules = 49 `manual_only` + 1 `command_pattern`；F123.2 默认项目局部 Fxxx/BACKLOG/docs + pi-downstream 条件）+ F089 + F092 动态选人 + 多架构师讨论 |
| 外部项目对等 / 默认治理 | ✅ | F123.2（PR #620 merged `be7c142ac211`，runtime boot 320）：默认 `artifacts.model=sat-feature-index`（`external/none` 仅 opt-out）；active SOP 绑定 / 首次 dispatch 自动幂等 bootstrap `superagentteam.project.yaml`、`AGENTS.md` managed block、`BACKLOG.md`、docs 模板（`bootstrap.mode off|manual`、dry-run、失败回滚、symlink 拒绝）；`project-overlay`（T14）+ `get_workflow_sop.projectProfile` 保留；无 Hub Web 改动。F123.1 历史：PR #613 merged `514b015f812b`（bootSequence 316）只读 overlay / v0.12.0 |
| 项目记忆 / 隔离 | ✅ | 稳定 projectId（git 逻辑 repo + 子路径；worktree 共享、monorepo 子目录分离、同路径换 repo 不复用）；安装自身项目沿用 `dataDir/memory.db`，外部项目 `dataDir/projects/<projectId>/memory.db`；记忆索引根 home=installationRoot checkout / 外部=主 checkout（PR #621/#622）；`search_evidence` / `memory_read` / `list_recent` / cues / API `?projectPath=` / CLI `--project-path` 按项目解析，跨项目 anchor 不可读；message/session source 按项目 thread 过滤；按项目独立 refresh |
| Skill catalog / 分层注入 | ✅ | F119：40 skills（27 base + 13 development SOP）；base 由 `createSopTurnPlanner` 始终注入，开发 SOP stage `skills[]` 只引用 13 个 SOP 专属 skill；8 个 Clowder 开发相关 skill 迁为 SAT-native base，11 个跨领域方法论升 base |
| SOP 阶段告示牌 | ✅ | F107：`update_workflow_stage`（stage / baton / nextSkill / resumeCapsule / 4 项 checks / featureId）+ 只读 `get_workflow_sop`（binding + stages/gates + bulletin + materialized checks + feature/BACKLOG join + latestGates）；`thread_context` 附 `workflow` 摘要 |
| Gate 记录 | 🟡 | `record_sop_gate`（单点签 + evidenceRefs + exactRevision）+ F108 `record_review_verdict`（exact HEAD + severity/stance + immutable）；`get_workflow_sop` 读 latestGates。仍无 merge Evidence Manifest 聚合 / 跨源证据对账工具，merge 前仍靠 PR body + 人工 / CI |
| SOP 规则求值 / 复放 trace | 🟡 窄命令求值已补（F121）；完整 trace 仍缺 | F121：`StoredToolEvent.isError` + 最近 200 条 thread 消息的 bash/powershell 命令 trace；`evaluateSopRules` 对 `quality-evidence` 输出 `pass` / `violation` / `unknown`，经 `get_workflow_sop.ruleEvaluation` 作为 advisory 读模型（不阻断 gate）。50 条规则 = **49 `manual_only` + 1 `command_pattern`**；6 条无真实证据的规则已降级 manual 并写 `future_candidate`。F111 `SopTurnTrace` 仍是 prompt / skill plan trace；changedFiles / gitState / env / handles / diff 自动采集与完整 10 类 evaluator 仍未实现。Clowder 有 `evaluatePredicate`（10 类 predicate）+ 复放 `SopTrace` + `eval-sop` verdict adapter，但定时 `eval:sop` 自 2026-10-01 休眠。 |
| 车道 / 风险分类自动化 | 🟡 声明式 | `develop-sop.yaml` 8 条 lane（docs_fast_lane / mechanical_fast_lane / hotfix / kernel_gap / reuse / external_contribution / fresh_context / meta_risk）+ `develop-sop.md` §5 五轴风险表；没有自动 classifier。Clowder 有 `classify-gate-route` / `co-creation-docs-lane` / `pre-merge-gate-guard` / `check-design-gate-claim-evidence` 等脚本在 merge / docs / design gate 入口判定。 |
| Feature 文档真值检查 | 🟡 | SAT `check:doc-index` 校验索引 / 链接 / 重复 F 号；`check:sop-doc-sync` 校验 SOP 文档与 YAML 对齐。缺 Clowder `check:feature-truth` 对 changed feature docs 的 `## User Journey` / status / truth 检查（SAT 的 User Journey 目前只是 skill / 模板约定）。 |
| 审批 / Needs Me | ✅ | F090 `request/get/withdraw_approval` + Needs Me |
| 等待 / 定时唤醒 | ✅ | F087 `hold_ball`（wakeWhen/wakeAfterMs）+ F086 `scheduled_triggers` + `propose_schedule` |
| 任务板（毛线球） | ✅ | F095–F105：`TaskItem` 四类任务（F097）、契约任务（F098）、PR/Issue 跟踪（F096/F099/F101）、统一等待（F100）、执行绑定/交接（F102）、`dispatchGate`（F103）、Action Lease + return/release + 全局 Custody 页（F104/F104.2）、`superagentteam-task` base skill（F105） |
| 记忆检索（agent-facing） | ✅ v1（只读派生索引） | F109.1 三源索引（docs / messages / sealed sessions）+ F109.2 A2A 三工具（`search_evidence` / `memory_read` / `list_recent`）+ F109.3 T11 turn-context cues + eval；F110 Memory Hub 只读页（`/memory` + 4 个 `GET /api/memory/*`，覆盖度 / 检索 / drill-down / 索引状态）。**边界**：v1 无 `graph_resolve` / embeddings / collections（F109.4 v2）；`retain_memory_callback` 按 F109 决策**不做**（持久知识写 `docs/lessons/` 或 thread message，由索引回读） |
| Feature 索引 / 追踪链 | ✅ | `superagentteam_feat_index`（F106）：按 F 号 / 关键词 / 短状态查 `BACKLOG.md` + `docs/features/**` + `docs/plans/*.md`；只读、有界、无第二份索引（ROADMAP 冷热层仍不做） |
| Worktree / review 沙箱 | ✅ | F120：`npm run worktree:new` / `bind-pr` / `inventory` / `finish` / `trim`（base 同步、在飞 PR 重叠、3200+ 端口对 + 独立 dataDir、gitdir metadata + ledger、review TTL、released/retained 回执）；未登记 legacy 工位只报告不清理 |
| Review 工具化 | ✅ 核心闭环；🟡 子集缺口 | F108：`request_review`（非自审 packet + wake + 重置 reviewApproved）/ `ack_review_request`（reviewer consumption）/ `record_review_verdict`（exact HEAD + severity/stance findings + immutable + 复审新 request）；`approved` → `reviewApproved = verified`；`get_workflow_sop.review` 读模型；另保留 `record_sop_gate`。**缺** Clowder 的 `localReviewVerdict` 路由、`record_request_review_owner_fact`、通用 skill-consumption 测量（P3 / 后续 eval） |
| Fresh-context 扫描 | 🟡 | `superagentteam-fresh-context-review` skill 已迁移为 finding generator（非 verdict）；无 Clowder 的专门 fresh-context subagent / tool，靠新 session 或非作者猫手动触发 |
| PR / CI 跟踪 | ✅ | F096 + F101：`kind=pr_tracking` + daemon `gh pr view` 轮询 + 变化唤醒 owner + Hub 状态卡 + PR 评论游标（含 inline review comments / 评论分页 / 停止恢复） |
| 约定面预检（convention graph） | ❌ | F089 已决定推迟（`rg`/LSP + 显式 references） |
| Entrusted work / custody | ➖ | SAT v1 明确无 custody（0005）；task-first custody 冻结，动作执行权由 F104 Action Lease 承接（不是 Clowder custody 迁移） |
| 愿景守护 / feature close | 🟡 | SOP 有 acceptance/completion gate + acceptor；无独立愿景守护流程/工具，close 靠 operator |
| Eval / verdict / friction | ❌ | 无运行时 `publish_verdict` / `record_eval_lifecycle` / `capture_paw_feel` 闭环；F014 eval 属 task-first 旧 runtime，已随 F032 退役 |
| 文档导出 / 图片发布 | 🟡 图片发布已补（F115）；导出仍缺 | F115 `superagentteam_publish_image`：workspace 内 PNG/JPEG/WebP/GIF ≤8MB，魔数校验 + `AttachmentStore` + `media_gallery` + tool-call 幂等；`generate_document`（PDF/DOCX/MD + IM 投递）仍缺，SAT 无 IM 通道，P3 暂缓 |
| 预览 / 工作区打开 | ✅ | F113 `superagentteam_workspace_navigate`（open/reveal + path containment + SSE 四态 ack）；F114 `superagentteam_preview_open`（Hub preview panel + localhost/loopback 白名单 + blocked 服务端口 + iframe 无 top-navigation）；Hub Workspace/预览面板（F057/F065/F070/F071）已有 |
| Session handoff | ✅ | F116 `superagentteam_propose_session_handoff`（F090 审批 + `cat_initiated_handoff` + migration 031 + 五件套 T12 注入下一段 session）+ F118 session seal 对齐（strategy/context health migration 033、auto-seal、T13 bootstrap、unseal/restore、handoff 5 分钟 cooldown + 5/h 限流、resume circuit breaker） |
| Thread 提议 / 投票 | ✅ | F112 Phase 1 + Phase 2 `propose_thread`（审批卡、approval-time edit / revision request、parentThreadId / reportingMode / declaredWorkMode / pinned、`#ideate` 并行 wake）+ F117 `start_vote` / `cast_vote`（每 thread 一个 active、question/options/voters 校验、匿名隐藏 ballots、全员/超时收口、migration 032、timeout sweep） |
| SOP 观测 / 评测 | 🟡 观测已补（F111）+ 窄求值已补（F121），完整评测仍缺 | F111：`SopTurnTrace` 已由 `/api/thread-trajectory` / `/api/invocation-trajectory` 暴露并在 Hub `TrajectoryPane` 展示；`sop.binding_resolved` / `sop.plan_resolved` / `sop.plan_invalid` / `sop.drift_detected` / `sop.rebound` 经既有 `A2ALog` 写本地 JSONL 日志；`check:sop-doc-sync` 已纳入 `npm run check`。F121 补 `quality-evidence` advisory 命令求值；完整 predicate evaluator 与 v0.13.0 compliance eval 未重跑（现有记录仅 v0.1.0） |

### 2.2 022 原缺口清单（G1–G8）复核

| 022 缺口 | 2026-12-24 状态 | 证据 |
|---|---|---|
| G1 机器可读 SOP 定义 | ✅ 已补 | `sop-definitions/develop-sop.yaml`（v0.13.0：4 role / 6 stage / 6 gate / 50 rule = 49 `manual_only` + 1 `command_pattern`）+ `check:sop-definitions` + `gen:sop-definitions` + `sop-definition.generated.ts`（含 `rules` 投影） |
| G2 base vs SOP 分层 | ✅ 已补 | `packages/superagentteam-skills` 40 skills（27 base + 13 dev SOP；`layer/sops/load`）；F119 迁移 8 个开发相关 skill + 11 个跨领域方法论升 base；F105 补了 `superagentteam-task` |
| G3 thread 级 SOP 绑定 | ✅ 已补 | `ThreadSopBinding`（`POST /api/threads` + 重绑/版本 pin + session seal）；`NewThreadDialog` 主架构师下拉（F089.3/F092.4） |
| G4 skill plan 解析 + worker 注入 | ✅ 已补 | `sop-turn-plan.ts` → 显式 `--skill` 路径 + `SopTurnTrace`（planHash / skillContentHashes / degraded） |
| G5 隔离矩阵 | ✅ 主体已落；部分 v2 | session seal/rebind（F118 auto-seal + T13 bootstrap + unseal/restore + handoff 限流 + resume breaker）、role binding、artifacts、schedule 已落；memory 命名空间与 `tool_policy.deny` 仍是 v2 |
| G6 SOP 观测与评测 | 🟡 观测面已补（F111）+ 窄命令求值已补（F121）；完整评测未补 | F111 补齐 trajectory API + Hub 读模型、`sop.*` 本地 JSONL 日志事件、`check:sop-doc-sync`；F121 补 `quality-evidence` 的 command-evidence advisory 求值与 `get_workflow_sop.ruleEvaluation`。仍缺完整 predicate evaluator / 复放 trace 与覆盖 v0.13.0 的 compliance eval（现有一次性文档仅 v0.1.0） |
| G7 role 定义 / role prompt 运行点 | ✅ 已补 | `develop-sop.yaml` roles + `workflow-triggers.yaml` + F091 prompt builder + F092 动态选人 |
| G8 SOP assets 加载 | ✅ 已补 | `assets/sop-assets/develop-sop/` + F094 `check:prompt-assets` |

### 2.3 022 口径对齐记录（F111）

2026-12-21 F111 已把 022 与当前代码对齐；以下为对齐结果与唯一残留缺口：

1. **predicate 运行期求值器缺失（F111 时残留）。** F111 时 022 §2.3 口径为：`command_pattern` / `changed_files_require_command` / `git_state_predicate` / `path_exists` 只有 `scripts/superagentteam/sop-definitions-lib.mjs` 的编译期 schema 校验，运行期 evaluator 未实现；`develop-sop.yaml` 当时 50 条规则为 43 `manual_only` / 3 `command_pattern` / 3 `changed_files_require_command` / 1 `git_state_predicate` / 0 `path_exists`。F121 已把口径更新为 49 `manual_only` + 1 条窄求值 `command_pattern`（见 §2.3.1）。
2. **SOP 观测读模型 / 事件已补（F111）。** `TrajectoryAgentSummary.sopTrace` 已进入 thread / invocation trajectory；Hub `TrajectoryPane` 展示 SOP scope / role / stage / hashes / skills；`sop.binding_resolved` / `sop.plan_resolved` / `sop.plan_invalid` / `sop.drift_detected` / `sop.rebound` 经既有 `A2ALog` 写本地 JSONL 日志（strict allowlist）。
3. **`check:sop-doc-sync` 已实现（F111）。** `scripts/superagentteam/check-sop-doc-sync.mjs` 已加入 `npm run check`，校验 `docs/sop/develop-sop.md` 覆盖 YAML stages、gate id 与 catalog skill token；语义一致性仍交 review。

### 2.3.1 F121 规则体检与窄求值（2026-12-24）

1. **规则体检。** `develop-sop.yaml` 升 v0.11.0：保留 `quality-evidence` 为唯一
   `command_pattern`，其余 6 条 machine-shaped 规则降级 `manual_only` 并补 reason /
   `future_candidate`（`impl-branch-target`、`impl-kernel-readonly`、`impl-upstream-divergence`、
   `impl-kernel-patch-without-record`、`quality-claim-without-evidence`、`merge-canonical`）。
   其中 changed_files 规则原先误把文件名填进命令 regex，git_state 规则的 `branch_matches` /
   `not_protected_branch` 也不是已实现 check；F121 不在没有 trace 时假装求值。
2. **最小复放 trace。** `StoredToolEvent` 增加 additive `isError`（`ResponseEventSink` 从 pi
   `tool_execution_end` 写入）；`extractCommandTrace` 从 `get_workflow_sop` 最近 200 条 thread
   消息提取完成的 bash/powershell 命令（最多 200 条），不建表、不复制原文、不碰 secret。
3. **窄 evaluator + consumer。** `evaluateSopRules` 只评估非 `manual_only` 规则，未实现 predicate
   返回 `unknown`；`quality-evidence` 三态为 `pass`（成功匹配）/ `violation`（匹配失败或有命令
   无匹配）/ `unknown`（无命令或匹配缺 `isError`）。`get_workflow_sop` 在 active binding 时返回
   advisory `ruleEvaluation`，不改 gate / checks / tool 权限。
4. **仍缺。** changedFiles / gitState / env / handles / diff trace、完整 10 类 evaluator、
   阻断式机器 gate 与 v0.11.0 compliance eval；这些不得由本 feature 结果冒充完成。

### 2.4 Clowder SOP 平台底座复核（2026-12-22）

> 直接读 Clowder 参考 checkout @ `e30a5c696` 的 `docs/SOP.md`、`sop-definitions/development.yaml`、
> `scripts/sop-definitions.mjs`、`packages/api/src/infrastructure/harness-eval/sop/`、`scripts/` 与 `cat-cafe-skills/`。

Clowder 的“SOP 平台”不是单靠 YAML，而是四层组合：

1. **定义层**：`sop-definitions/development.yaml` — 7 stage（kickoff / impl / quality_gate / fresh_context / review / merge / completion）+ 26 rule（17 hard_rules + 9 pitfalls；12 `manual_only` / 3 `command_pattern` / 1 `changed_files_require_command` / 1 `git_state_predicate` / 1 `env_check` / 1 `co_creation_docs_lane` / 1 `design_gate_evidence` / 2 `handle_check` / 1 `sha_dedup` / 3 `command_sequence`）；`scripts/sop-definitions.mjs` 做编译期 schema 校验 + codegen 到 `sop-definition.generated.ts`。
2. **运行期求值层**：`packages/api/src/infrastructure/harness-eval/sop/sop-predicate-evaluator.ts` 的 `evaluatePredicate` 支持 10 类 predicate（`manual_only` 记 skipped；其余含 `command_pattern` / `command_sequence` / `changed_files_require_command` / `co_creation_docs_lane` / `design_gate_evidence` / `sha_dedup` / `env_check` / `git_state_predicate` / `handle_check`）；输入是 `sop-trace-adapter.ts` 构建的复放 `SopTrace`（命令、变更文件事件、git 状态、env 快照、handles、diff context / design-gate evidence）；`eval-sop-adapter.ts` 把违规转成 verdict handoff。**但定时 `eval:sop` 域在 `docs/harness-feedback/eval-domains/eval-sop.yaml` 中 `enabled: false`（2026-10-01 起休眠）**，理由：确定性违规已由 merge-gate / quality-gate / pre-commit 覆盖，SOP 精神合规没有持续 consumer。
3. **执行 / 门禁层（脚本 + CI）**：`classify-gate-route.mjs`、`co-creation-docs-lane.mjs`、`pre-merge-gate-guard.mjs`、`check-feature-truth.mjs`（`check:features`，含 User Journey / feature doc 真值）、`check-design-gate-claim-evidence.mjs`、`worktree-new/trim/finish/bind-pr/inventory/reaper`、`convention-graph` 等。SOP 规则的“牙”主要在这里，而不在 `eval:sop`。
4. **技能 / 动作层**：60 个 skill 目录 + MCP 多 server；开发 SOP 直接相关的包括 `worktree`（带 `pnpm worktree:new/trim/finish` 工位管理）、`request-review` / `receive-review` / `merge-gate` / `fresh-context-review` / `quality-gate` / `feat-lifecycle`、`convention-graph-discovery`、`receive-handoff-grounding`、`thread-orchestration`、`cross-thread-sync`、`cross-cat-handoff`、`memory-navigation`、`workspace-navigator`、`schedule-tasks` 等。

**对 SAT 的结论**：

- SAT 的**定义 / 角色 / gate / 观测**比 Clowder 更正式（4 role / 6 gate / 8 lane / 50 rule + `SopTurnTrace` + `sop.*` 事件 + `check:sop-doc-sync`），这部分不是缺口。
- SAT 真正落后的是 **运行期求值 + 复放 trace + 脚本化门禁**：Clowder 有 `evaluatePredicate` + `SopTrace`（虽然 `eval:sop` 休眠），SAT 只有编译期 schema 校验；Clowder 有 worktree / lane / feature-truth 脚本，SAT 只有文档与 skill 约定。
- 因此“是否做 SAT predicate evaluator”应先做一次决策：若做，需要同时补 **复放 trace 捕获**（命令、变更文件、git 状态、env、handles、diff），不是只加一个 switch；若不做，应把 7 条 machine-shaped predicate 明确降级为 `manual_only` 并删掉“机器门禁”措辞。
- **2026-12-23 复核**：F118 已补 session seal 对齐，F119 已补 8 个开发相关 skill + base/SOP 重分层，动作/技能层缺口基本收口；上述“运行期求值 + 复放 trace + 脚本化门禁”仍是最大缺口。
- **2026-12-24 F121 决策**：采用窄路线——1 条 `quality-evidence` 做真实 command 求值，6 条无稳定证据的 machine-shaped 规则降级 `manual_only`；完整 trace / evaluator 仍待后续。

## 3. 仍缺的缺口（按优先级）

### 3.1 动作面

> **P0 动作面已清零**（2026-12-21 F110 收官；F111–F119 维持）：F106 Feature index → F107 Workflow board →
> F108 Review 工具化 → F109 Memory A2A 工具 + cues → F110 Memory Hub 页面 → F112 propose_thread →
> F113 workspace_navigate → F114 preview_open → F115 publish_image → F116 propose_session_handoff →
> F117 start_vote / cast_vote 全部合入并部署；F118 补 session seal 对齐，F119 补 skill migration + base 分层。
> 下表为剩余 P1 / P2 / P3 及非动作面缺口。

| 级别 | 缺口 | 当前状态 |
|---|---|---|
| P1（部分收口） | SOP 规则求值 + 复放 trace | F121（PR #609 merged `f4182885215f`；runtime boot 314）已把 7 条 machine-shaped 收敛为 **1 条真实 `quality-evidence` command_pattern + 6 条 manual_only**；新增 `StoredToolEvent.isError`、最近 200 条消息命令 trace、窄 evaluator 与 advisory `get_workflow_sop.ruleEvaluation`。仍缺 changedFiles / gitState / env / handles / diff trace、完整 10 类 evaluator 与 v0.13.0 compliance eval |
| P1 | 车道分类 / feature-truth 门禁 | 8 条 lane 仅声明式（YAML + 文档），无 `classify-gate-route` / `co-creation-docs-lane` / `check-feature-truth` 等价检查；SAT `check:doc-index` 只校验索引 / 链接 / 重复 F 号，不查 `## User Journey` 与 feature doc 真值 |
| ✅ | Worktree / sandbox 工具化 | ✅ F120 已补（PR #607 merged `35bf1bb91`；runtime boot 312）：`npm run worktree:new` / `bind-pr` / `inventory` / `finish` / `trim`；base 同步、在飞 PR 文件重叠、端口 + dataDir 隔离、review TTL、released/retained 回执；未登记 legacy 工位只报告不清理；auto reaper / archive ignored 文件留后续 |
| P1 | 约定面预检（F242） | convention graph 按 F089 后置；当前靠 `rg` / LSP + 显式 references |
| P1 | 愿景守护 / feature close 工具化 | 目前靠 F090 approval + 人工；无独立愿景守护 verdict 记录 + operator 硬门 receipt |
| P1 | Eval / verdict / friction 闭环 | 无 `publish_verdict` / `record_eval_lifecycle` / `capture_paw_feel` 等价；F014 eval 已随 F032 退役 |
| ✅ | Cloud context-blind review（DP-SOP-3） | ✅ F122 已补（PR #611 merged `1c1c191b396a`，reviewed exact HEAD `91654eddd5d1`，砚砚 approve 无 P1/P2；CI 7/7 run `51389256569`）；GitHub Actions `cloud-review` 显式触发 + 只读冻结 diff + OpenAI-compatible provider typed verdict + 幂等 bot PR comment + merge-gate 封板协议；repo-level，无 runtime deploy；未配置 secret/vars / 失败仍回退本地 reviewer |
| ✅ | 开发 SOP 外部项目对等（F123.2） | F123.1（PR #613 merged `514b015f812b`，bootSequence 316）完成只读 `ProjectProfile` + `project-overlay`（T14）+ `get_workflow_sop.projectProfile`（v0.12.0）。F123.2（PR #620 merged `be7c142ac211`；记忆索引根修复 #621 `2d4494610626` / #622 `b8f196f1afa7`；runtime boot 320）改为**默认对等**：默认 `sat-feature-index`（`external/none` 仅 opt-out）+ 默认幂等写入治理/docs（`superagentteam.project.yaml` / `AGENTS.md` managed block / `BACKLOG.md` / docs 模板）+ 项目身份与记忆隔离（home `dataDir/memory.db` / 外部 `projects/<projectId>/memory.db`）；`develop-sop.yaml` v0.13.0；无关系表 migration / Hub Web 改动 |
| P2 | Merge evidence manifest / 跨源对账 | merge-gate 证据目前靠 PR body + 人工 / CI；无结构化 Evidence Manifest 聚合与跨源证据对账工具 |
| P2 | 规则级补齐 | Clowder 有而 SAT 语义未覆盖的规则：`impl-main-sync-before-worktree`、`impl-risk-route-before-action`、`impl-user-journey-missing`（机器检查）、`review-original-requirements`、`merge-feature-doc-truth`（部分）、`completion-pr-merged-feature-check`（缺 `check:features`）、`impl-co-creation-docs-lane`（分类器）；同义改写 / N/A / 设计差异见 §3.3 |
| P3 | Review / eval 子集 | 无 `localReviewVerdict` / `record_request_review_owner_fact` / 通用 skill-consumption 测量；fresh-context 仅 skill，无专用 subagent |
| P3 | 开发相关 skill 缺口 | ✅ F119 已补核心链：`receive-handoff-grounding` / `thread-orchestration` / `cross-thread-sync` / `cross-cat-handoff` / `memory-navigation` / `memory-search-best-practices` / `workspace-navigator` / `schedule-tasks` 迁为 SAT-native base；通用方法论同步升 base（27 base + 13 SOP）；核心链缺口清零。剩余支撑/工具 skill：`convention-graph-discovery` / `context-self-management` / `browser-preview` / `browser-automation`（后两者工具已由 F113/F114 落地，skill 待迁）；`expert-panel` / `custody-recognition` 需 re-scope（custody 为 task-first，不适用） |
| P3 | Agent 主动能力（仅剩导出） | F113–F117 已补 5 项（`workspace_navigate` / `preview_open` / `publish_image` / `propose_session_handoff` / `start_vote` + `cast_vote`）；仅剩 `generate_document`（P3 暂缓，SAT 无 IM 通道；内部文档用 workspace Markdown + `workspace_navigate` 即可） |
| P3 | 跨 thread 发现 / roster 工具 | SAT 无 `list_threads` / `get_thread_cats`；F119 `cross-thread-sync` skill 用 `feat_index` / 已知 threadId / `list_agents` 适配；dogfood 出现摩擦再补 A2A 工具 |

#### 3.1.1 Agent 主动能力排序与落地状态（2026-12-23）

> 排序依据：dev SOP 直接收益 × 复用现有基建的程度 × 依赖 / 成本。F113–F117 已把 1–5 全部落地并部署；
> F118 另补 session seal Clowder 对齐（auto-seal / T13 bootstrap / unseal-restore / handoff 限频 / resume breaker）。

| 顺序 | 能力 | 优先级 | 状态 | 落地 / 说明 |
|---|---|---|---|---|
| 1 | `workspace_navigate` | P1 | ✅ F113 | `superagentteam_workspace_navigate`（open/reveal；realpath containment + denied segment；SSE 四态 ack）；boot 300 |
| 2 | `preview_open` | P1 | ✅ F114 | `superagentteam_preview_open`（Hub preview panel；loopback host 白名单 + blocked 服务端口；iframe 无 top-navigation）；boot 301 |
| 3 | `publish_image` | P1 | ✅ F115 | `superagentteam_publish_image`（AttachmentStore + 魔数校验 + media_gallery + 幂等）；boot 302 |
| 4 | `propose_session_handoff` | P2 | ✅ F116 | `superagentteam_propose_session_handoff`（F090 审批 + `cat_initiated_handoff` + 五件套 T12 注入）；F118 补 5 分钟 cooldown + 5/h 限流；boot 303 |
| 5 | `start_vote` | P2 | ✅ F117 | `superagentteam_start_vote` / `superagentteam_cast_vote`（每 thread 一个 active、匿名隐藏 ballots、全员/超时收口、timeout sweep）；boot 304 |
| 6 | `generate_document` | P3 | ⏸ 暂缓 | Clowder 的 PDF/DOCX + IM 投递需求；SAT 无 IM 通道，内部文档用 workspace Markdown + `workspace_navigate` 即可交付；等明确外部交付需求再做 |

**结论**：1–5 已全部完成；仅剩 `generate_document` 暂缓。

### 3.2 收口与验证

- **SOP 平台验证（P1/P2）**：F121 只实现 `quality-evidence` 的 command-evidence advisory 求值；49 条规则保持 `manual_only`，changedFiles / gitState / path 规则全部降级 manual；完整 predicate evaluator 与 v0.13.0 compliance eval 未完成，F092 动态选人 / F095–F123 能力未进评测。
- **外部项目对等（F123.2，已合入并部署）**：默认 `sat-feature-index` + 自动幂等 governance/docs bootstrap + 项目身份 / 项目级记忆隔离；验证覆盖默认写入幂等、opt-out、bootstrap.mode、symlink 拒绝、worktree/monorepo projectId、三项目同 F001 隔离、跨项目 anchor 不可读、CLI `--project-path` / refresh manager。无关系表 / Hub UI 改动；runtime `b8f196f1afa7`（bootSequence 320），记忆库单 workspace（root `/home/ming/agent/superagentteam-runtime`，890 evidence）。F123.1 历史：PR #613 merged `514b015f812b`（bootSequence 316），只读 overlay / v0.12.0。
- **Cloud context-blind review（DP-SOP-3）**：F122 已补 GitHub Actions 显式触发 workflow + repo script + typed PR comment + merge-gate 消费协议；repo-level 无 runtime deploy；operator 配置 secret/vars + `cloud-review` label 后首次 live dogfood（未配置 / 失败 fail closed）。
- **evaluator 决策（P1，已拍板窄路线）**：Clowder 的 `eval:sop` 已休眠，SAT 不做无语义 consumer 的定时 eval；F121 先修规则语义 + 保留 1 条有稳定命令证据的 `command_pattern`，其余 6 条诚实降级 `manual_only` 并写 `future_candidate`。后续只有在补出 changedFiles / gitState / env / handles / diff trace 后，才逐条重新机器化。
- **F089 close 双门未过**（独立愿景守护需非作者非 reviewer + operator 硬门）；**F093 close 同样 pending**。
- **Dogfood / compliance eval 过期**：只覆盖 v0.1.0 一个 docs-only thread；之后 v0.2.0–v0.13.0 的 50 条规则、40 skills（27 base + 13 SOP）、F092 动态选人、F095–F123（task / review / memory / Hub / observability / propose_thread / workspace / preview / publish_image / session handoff / vote / session seal / skill layering / worktree / SOP command evaluation / external project equality + project memory）能力都没进过评测。
- **平台只验证了 1 个 SOP**（`development`）；第二份 SOP 未实测。
- **动作面已基本齐**：F113–F117 补齐 5 项主动能力，F118/F119 对齐 session seal 与 skill 分层；当前主要缺口是上列机器化 / 门禁 / eval 面。

### 3.3 明确 v2 / 设计差异（不是缺口）

- **F109.4 memory v2 预留**：`graph_resolve`、hybrid embeddings、SOP memory namespace、collections / library、lifecycle metrics、Perspective（F110 已承接 v1 的只读 Hub 页面）。
- **022 SOP platform v2 预留**：`load: stage`（stage-scoped skill plan）、task skills、`sop.import`（同 thread 多 SOP）、`tool_policy.deny`、strict content pin、`stages/` hint assets、多 role / agent。
- **Clowder 额外 predicate 词汇**：Clowder 求值器支持 10 类（`manual_only` / `command_pattern` / `command_sequence` / `changed_files_require_command` / `co_creation_docs_lane` / `design_gate_evidence` / `sha_dedup` / `env_check` / `git_state_predicate` / `handle_check`）；SAT `develop-sop.yaml` 当前只使用 2 类（49 `manual_only` + 1 `command_pattern`），运行期只对 `command_pattern` 做窄求值；schema 仍保留 changed_files / git_state / path 等词汇，但未实现 predicate 运行期返回 `unknown`（§2.3 / §3.2）。
- **Fresh-context 承载方式**：Clowder 把 `fresh_context` 做成 optional stage；SAT 作为 optional lane + skill，功能等价，不是缺口。
- **Merge 策略**：Clowder 强制 `gh pr merge --squash`；SAT 按项目规则用 merge commit（`gh pr merge --merge`），属设计差异。
- **Session seal（F118）**：SAT 保持单事务原子 full seal，不做 Clowder 的异步 `sealing` 中间态 / stuck reaper / external runtime reaper / 生成式 digest / native compact / 跨 agent handoff。
- **Skill 分层（F119）**：SAT 明确 base = 与开发 SOP 无关的通用能力（27），development SOP = 13 个开发流程专属 skill；不要求与 Clowder 目录划分逐项一致，也不引入第二套 catalog。
- **Redis 隔离**：Clowder `impl-redis-6398-only` 是项目专属；SAT 无 Redis，N/A。
- **F303 三 trigger**：不设 `consumer_delta` / `authority_delta` / `preservation_boundary_delta` 自动 admission；保留 SAT §9 的 `canonical source / consumer evidence / claim guard` 通用证据模板。
- **明确不采用**：`retain_memory_callback`（F109 决策：持久知识写 `docs/lessons/` / feature doc / thread message，由索引回读）、Clowder Full Sync / Release Provenance / 社区 issue triage / Artifact-only PR / Co-Creation classifier 脚本 / 产品快车道跳 review（DP-SOP-1）/ task-first custody（SAT 改用 Action Lease）/ env-registry + Console 环境页（Clowder 项目专属）。

## 4. 建议优先级

1. **022 口径对齐 + SOP 可观测（F111）→ propose_thread（F112）→ 主动能力（F113–F117）→ session seal（F118）→ skill migration / base 分层（F119）→ worktree lifecycle（F120）→ 规则体检 + 窄命令求值（F121）→ Cloud context-blind review（F122）→ 开发 SOP 外部项目化（F123.1）→ 外部项目对等 + 默认治理 + 项目记忆（F123.2）**（F111–F121 / F123.1 / F123.2 已部署；F122 repo-level 合入、无需 runtime deploy）：F111 PR #578 `ff7f7ecd1`；F112 Phase 1 #582 `4d6b62d` / Phase 2 #585 `22e62a5a6` + closeout #587 `d9b3dcad8`；F113 #590 `828ff4e16`；F114 #591 `777f573de`；F115 #593 `5aef53368`；F116 #595 `da8d34b8c`；F117 #598 `29e8b0bb2`；F118 #600 `a0f705624`；F119 #604 `a959d12ae` + closeout #605 `dceebb372`；F120 #607 `35bf1bb91` + closeout #608；F121 #609 `f4182885215f`（runtime bootSequence 314）；F122 #611 `1c1c191b396a`；F123 #613 `514b015f812b`（bootSequence 316）；F123.2 #620 `be7c142ac211` + 记忆索引根修复 #621 `2d4494610626` / #622 `b8f196f1afa7`（runtime bootSequence 320）。完整 predicate evaluator / v0.13.0 compliance eval 归入 #2。
2. **完整 predicate evaluator + 复放 trace + v0.13.0 compliance eval**（P1/P2，中→大）：F121 已完成规则体检和第一条真实规则（`quality-evidence`）的窄命令求值；后续若要机器化更多规则，先补对应复放 trace（changedFiles / gitState / env / handles / diff）并明确 consumer，再重新评估 49 条 `manual_only` 的 `future_candidate`。然后覆盖 50 条规则、40 skills（27 base + 13 SOP）、F092 动态选人、F095–F123（task / review / memory / Hub / observability / propose_thread / workspace / preview / publish_image / session handoff / vote / session seal / skill layering / worktree / SOP command evaluation / external project equality + project memory）。否则 F089 close 的 G6 证据仍停在 v0.1.0。
3. **F089（及 F093）close 双门需要 operator 拍板**（不可逆）：独立愿景守护（非作者、非 reviewer）+ operator 硬门；P0 动作面已清零，具备以「SOP 平台 + 开发 SOP + v0.13.0 真跑一遍」收口的条件（剩余自动求值拆后续 feature）。不拍板则 F089 保持 in-progress。
4. **P1 平台 / 门禁面按 dogfood 摩擦再排**：车道分类器 + feature-truth 检查、愿景守护 / feature close 工具化、eval / verdict / friction 闭环（`publish_verdict` / `record_eval_lifecycle` / `capture_paw_feel`）、convention graph（F242）；Agent 主动能力仅剩 `generate_document`（P3 暂缓）。
5. **P2/P3 子集与规则级补齐**：merge evidence manifest；`localReviewVerdict` / `record_request_review_owner_fact` / 通用 skill-consumption / fresh-context 专用触发；main-sync-before-worktree、五轴风险路由、User Journey 检查、原始需求摘录等规则缺口；支撑 skill `convention-graph-discovery` / `context-self-management` / `browser-preview` / `browser-automation`（后两者工具已落）；`list_threads` / `get_thread_cats` 工具（dogfood 出现摩擦再补）；`expert-panel` / `custody-recognition` 需 re-scope。
6. v2 项按需立项（F109.4 memory graph/embeddings、stage-scoped / task skills / `sop.import` / `tool_policy.deny`）。

## 5. 后续

- 2026-12-15 首次调研：F095 PR #513 合入，P0 #1 任务板补齐。
- 2026-12-20 F095–F105（含 F104.2）收口：任务全家桶、Action Lease、全局 Custody 页、`superagentteam-task` base skill 已合入 `superagentteam-work` @ `1f03075aa`。
- 2026-12-21 F106 Feature index 收口：只读 `superagentteam_feat_index` 合入 `627682dbe`（PR #561）；P0 动作缺口剩 workflow board / memory 工具 / review 工具化（F107 / F108 进行中）。
- 2026-12-21 F107 Workflow board 收口：`get_workflow_sop` + 4 项 checks + featureId 关联合入 `5fbba53a3`（PR #563）；P0 动作缺口剩 memory 工具 / review 工具化（F108 进行中）。
- 2026-12-21 F108 Review 工具化收口：`request_review` / `ack_review_request` / `record_review_verdict` + `reviewApproved=verified` daemon 写入合入 `0d178b02b`（PR #565）；operator 三项任务（F106 → F107 → F108）全部收官；P0 动作面仅剩 memory 工具。
- 2026-12-21 F109.1–.3 Memory 收口：`memory.db` v2 三源索引 + A2A 三工具 + T11 turn-context cues + eval 合入 `8895600fb`（PR #568 / #570 / #572）；runtime bootSequence 286。
- 2026-12-21 F110 Memory Hub 收口：只读 `/memory` 页面 + 4 个 `GET /api/memory/*` 合入 `0f7260ae6`（PR #575，reviewed HEAD `c9504a665`，砚砚 approve 无 P1/P2）；runtime bootSequence 288；closeout PR #576 merged `36020b550`。**P0 动作面清零**，Memory 线四段闭环（F109.1 索引 → F109.2 工具 → F109.3 cues → F110 Hub）。
- 2026-12-21 F089 gap 复核刷新：PR #577 merged `e724b3ae4`。
- 2026-12-21 F111 SOP 可观测 + 022 口径对齐收口：PR #578 merged `ff7f7ecd1`（reviewed exact HEAD `0d7fade50`，砚砚 approve 无 P1/P2；CI 7/7 run `50811199986`）；post-merge push CI `50813035714` attempt 2 success；runtime 已部署 `ff7f7ecd1`（bootSequence 290，health ready，web 200，`--check-write` ok；备份 `f018.db.bak-f111-runtime-20261221T1338Z`）；不把 predicate evaluator / v0.9.0 compliance eval 算入本次交付。
- 2026-12-21 F111 后复核：基准更新到 `cc479b282`；修正 A2A worker tools 为 31 A2A + rich block = 32；补充 memory graph/`retain_memory_callback`、review owner-fact / skill-consumption、fresh-context subagent、F303 / Clowder 额外 predicate 边界。
- 2026-12-21 F112 Thread 提议收口：`superagentteam_propose_thread` 合入 PR #582（merge `4d6b62d`，reviewed exact HEAD `46a726408`，砚砚 approve 无 P1/P2；CI 7/7 run `50823910887`；post-merge push CI `50825024157` success）；runtime 已部署 `4d6b62d66`（bootSequence 292；备份 `f018.db.bak-f112-runtime-20261221T1442Z`）；P1 Agent 主动能力剩 `start_vote` / `workspace_navigate` / `preview_open` / `generate_document` / `publish_image` / `propose_session_handoff`。
- 2026-12-22 F112 Phase 2（重开）收口：`propose_thread` 对齐 Clowder F128 核心语义（approval-time edit / revision request / parentThreadId / reportingMode / declaredWorkMode / 主 Thread 回报头 / #ideate / pinned）；PR #585 merged `22e62a5a6`（reviewed exact HEAD `2c6fa6ec4`，砚砚 approve 无 P1/P2；CI 7/7 run `50846312845`；post-merge push CI `50847044311` success）；migration 030；runtime bootSequence 298；备份 `f018.db.bak-f112p2-runtime-20261221T1632Z`。
- 2026-12-22 gap 复核对齐（本文件）：基准 `d9b3dcad8`（F112 Phase 2 closeout）；确认 Clowder 有 `evaluatePredicate` + 复放 `SopTrace`（`eval:sop` 休眠）与脚本化门禁（worktree / lane classifier / feature-truth）；确认 SAT 缺运行期求值 / 复放 trace / lane 分类器 / feature-truth 检查；P0 动作面维持清零，Agent 主动能力剩 6 项。
- 2026-12-22 Agent 主动能力排序（§3.1.1）：P1 `workspace_navigate` → `preview_open` → `publish_image`（展示闭环）；P2 `propose_session_handoff` → `start_vote`；P3 `generate_document` 暂缓。
- 2026-12-22 F113 workspace_navigate 收口：`superagentteam_workspace_navigate`（open/reveal + path containment + 四态 ack + SSE）PR #590 merged `828ff4e16`（reviewed exact HEAD `ff739fc8f`，砚砚 approve 无 P1/P2；CI 7/7 run `50858818351`）；runtime bootSequence 300（无 migration）。
- 2026-12-22 F114 preview_open 收口：`superagentteam_preview_open` + Hub preview panel（loopback 白名单 / blocked ports / iframe 无 top-navigation）PR #591 merged `777f573de`（reviewed exact HEAD `82148b7aa`；CI 7/7 run `50863357963` attempt 2）；runtime bootSequence 301。
- 2026-12-22 F115 publish_image 收口：`superagentteam_publish_image`（AttachmentStore + 魔数校验 + media_gallery + 幂等）PR #593 merged `5aef53368`（reviewed exact HEAD `fac08f4188`）；runtime bootSequence 302。
- 2026-12-22 F116 propose_session_handoff 收口：`superagentteam_propose_session_handoff` + 审批 materialize + `cat_initiated_handoff` + 五件套 T12 注入（migration 031）PR #595 merged `da8d34b8c`（reviewed exact HEAD `4d503d5a3`）；runtime bootSequence 303。
- 2026-12-22 F117 start_vote / cast_vote 收口：`superagentteam_start_vote` / `superagentteam_cast_vote` + 匿名隐藏 + 全员/超时收口 + timeout sweep（migration 032）PR #598 merged `29e8b0bb2`（reviewed exact HEAD `5a6348c2e`）；runtime bootSequence 304。
- 2026-12-22 F118 session seal Clowder 对齐收口：session strategy + context health（migration 033）、auto-seal、T13 bootstrap、unseal/restore、handoff cooldown/rate limit、resume circuit breaker；PR #600 merged `a0f705624`（reviewed exact HEAD `efd41d147`）；runtime bootSequence 306。
- 2026-12-22 F119 skill migration + base/SOP 重分层收口：8 个 Clowder 开发相关 skill 迁为 SAT-native base；11 个跨领域方法论升 base；catalog 40 = 27 base + 13 SOP；`develop-sop.yaml` v0.10.0（stage skills 收敛 + base 注入语义变化）；PR #604 merged `a959d12ae`（reviewed exact HEAD `6bc491f1a`；round 1 changes_requested P2 → delta 升 0.10.0）；runtime bootSequence 310；closeout PR #605 merged `dceebb372`。
- 2026-12-23 SOP gap 复核刷新（本文件）：基准 `dceebb372`（产品代码 `a959d12ae`，bootSequence 310）；更新主动能力 5/6 落地、session seal 对齐、skill 40/27/13 与 SOP v0.10.0 口径；剩余 P1 为 predicate evaluator / 复放 trace / lane 分类 / feature-truth / worktree / 愿景守护 / eval-verdict-friction / cloud review，仅 `generate_document` 与若干支撑 skill / 工具为后续 P3。
- 2026-12-23 F120 worktree lifecycle 收口：`npm run worktree:new` / `bind-pr` / `inventory` / `finish` / `trim` + `superagentteam-worktree` skill 更新；PR #607 merged `35bf1bb91`（reviewed exact HEAD `af1d2f7a8`，砚砚 approve 无 P1/P2；CI 7/7 run `51327819119`）；post-merge push CI `51330019399` success；runtime 已部署 `35bf1bb91`（bootSequence 312，health ready，web 200，`--check-write` ok；无 migration；备份 `f018.db.bak-f120-runtime-20261223T1225Z` integrity ok）。F089 gap P1 worktree 工具化闭环。
- 2026-12-24 F121 规则体检 + command-evidence 窄求值收口：`develop-sop.yaml` v0.11.0（50 = 49 `manual_only` + 1 `quality-evidence` `command_pattern`）；`StoredToolEvent.isError` + 最近 200 条消息命令 trace + `evaluateSopRules` + `get_workflow_sop.ruleEvaluation` advisory；6 条无真实证据规则降级 manual 并写 `future_candidate`。PR #609 merged `f4182885215f`（reviewed exact HEAD `69a222dafc2`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；CI 7/7 run `51377773204`）；post-merge push CI `51379928486` success；runtime 已部署 `f4182885215f`（bootSequence 314，health ready，web/threads 200，`--check-write` ok；备份 `f018.db.bak-f121-runtime-20261223T1630Z` integrity ok）；不宣称完整 predicate evaluator / v0.11.0 compliance eval 完成。
- 2026-12-24 F122 Cloud context-blind review（DP-SOP-3）收口：PR #611 merged `1c1c191b396a`（reviewed exact HEAD `91654eddd5d1`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；CI 7/7 run `51389256569`）；post-merge push CI `51391680842` success；`.github/workflows/cloud-review.yml` + `scripts/superagentteam/cloud-review.mjs` + request-review / merge-gate 消费协议；repo-level 无 runtime deploy；未配置 operator secret/vars 前不 live。
- 2026-12-24 F123 开发 SOP 外部项目化收口：PR #613 merged `514b015f812b`（reviewed exact HEAD `dd0f48cead18`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；CI 7/7 run `51396457350`）；post-merge push CI `51398254149` success；runtime 已部署 `514b015f812b`（bootSequence 316，health ready，web/threads 200，`--check-write` ok，definition v0.12.0 / 50 rules = 49 manual + 1 command；无 migration；备份 `f018.db.bak-f123-runtime-20261223T1756Z` integrity ok）；`superagentteam.project.yaml` 只读 `ProjectProfile` + `project-overlay`（T14）+ `get_workflow_sop.projectProfile`；外部项目不要求 SAT Fxxx / BACKLOG / docs/features / worktree CLI；zero-write、无 DB migration / Hub Web 改动；不宣称真实外部 repo dogfood 或 v0.12.0 compliance eval 完成。
- 2026-12-27 F123.2 外部项目对等 + 默认治理 + 项目记忆收口：PR #620 merged `be7c142ac211`（reviewed exact HEAD `deb18c706`，砚砚 approve 无 P1/P2；PR CI `51987058008` 7/7、post-merge `51989089313` 7/7）；部署验证发现记忆索引根/workspace 冲突后补 #621 merged `2d4494610626`（reviewed `877df2ebf`；PR CI `51990645187` 7/7、post-merge `51991168490` 7/7）与 #622 merged `b8f196f1afa7`（reviewed `c61e0dcd5`；PR CI `51991843347` 7/7、post-merge `51992362895` 7/7）。runtime 已部署 `b8f196f1afa76529494571a0d72c19f41094ff4a`（bootSequence 320，health ready，web/threads 200，`--check-write` ok，definition v0.13.0 / 50 rules = 49 manual + 1 command；memory.db 单 workspace root `/home/ming/agent/superagentteam-runtime`，890 evidence = 463 file + 426 message + 1 session，degraded 仅因 11 个既有高熵文档 `secret_redacted`）。备份 `f018.db.bak-f1232-runtime-20261226T1830Z`（integrity ok）、`memory.db.bak-f1232-workspace-mix-20261226T1843Z`、`memory.db.bak-f1232-pre-rebuild-20261226T1852Z`。不宣称真实外部 repo dogfood 或 v0.13.0 compliance eval 完成。
- 待 operator 拍板 §4 #3（F089 / F093 close 双门）后，按 §4 #2 → #4 推进，并把结果回写本文件与 `0022`。
