---
title: "Clowder 开发 SOP 动作清单 → SAT 现状与待办"
doc_kind: note
status: active
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F089, superagentteam/F095]
topics: [sop, clowder-parity, dev-sop, gap-analysis, todo]
---

# Clowder 开发 SOP 动作清单 → SAT 现状与待办

> 用途：operator 2026-12-15 要求「调研 Clowder 整个开发 SOP 会做什么事情（例如创建任务），
> 当前 SAT 还缺哪些动作」。本文把 Clowder 开发 SOP 的动作面逐项列出、对照 SAT 现状，
> 并把缺口整理成待办清单。
>
> **调研口径：**
> - Clowder：`docs/SOP.md`（553 行，7 stage + 风险路由 + Co-Creation Docs/Artifact-only/Hotfix/Full Sync 车道）、
>   `sop-definitions/development.yaml`（kickoff / impl / quality_gate / fresh_context / review / merge / completion）、
>   `cat-cafe-skills/{feat-lifecycle,worktree,tdd,quality-gate,request-review,receive-review,merge-gate,fresh-context-review}`、
>   `packages/mcp-server` 工具面（179 工具，开发 SOP 相关 ~40）、`packages/shared/src/types/task.ts`。
> - SAT：`docs/sop/develop-sop.md`、`sop-definitions/develop-sop.yaml`（4 roles / 6 stages / 6 gates / 50 rules）、
>   A2A 工具面（14 工具：13 A2A + rich block）、`packages/superagentteam-daemon/src/domains/`、`BACKLOG.md`。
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

## 2. SAT 现状对照（缺口表）

| 动作 | SAT 现状 | 说明 |
|---|---|---|
| A2A 消息 / 唤醒 / 多猫 | ✅ | `post_message` / `cross_post_message` / `multi_mention` + 回执 F088 |
| Thread 上下文 / 花名册 | ✅ | `thread_context` + `list_agents`（F093.3）+ 精简 T2 roster |
| SOP 定义 / 角色 / 选人 | ✅ | `develop-sop.yaml`（4 roles / 6 stages / 6 gates / 50 rules）+ F089 + F092 动态选人 + 多架构师讨论 |
| SOP 阶段告示牌 | 🟡 | `update_workflow_stage`（stage / baton / resumeCapsule）；无 `get_workflow_sop` 等价物、无 4 项 checks、无 feature/backlog 关联 |
| Gate 记录 | 🟡 | `record_sop_gate`（单点签 + evidenceRefs + exactRevision）；无 evidence manifest / HEAD 校验工具 |
| 审批 / Needs Me | ✅ | F090 `request/get/withdraw_approval` + Needs Me |
| 等待 / 定时唤醒 | ✅ | F087 `hold_ball`（wakeWhen/wakeAfterMs）+ F086 `scheduled_triggers` + `propose_schedule` |
| 任务板（毛线球） | ✅ | F095：`tasks`（thread-scoped）+ A2A `create_task/update_task/list_tasks` + Hub 任务面板 + 与 F086 单向链接（PR #513 merged `fe8cf5753`） |
| 记忆检索（agent-facing） | 🟡 | `superagentteam memory index/status/recall/read/trigger` CLI + SOP triggers 已有（F012），但未暴露为 A2A 工具、未进 turn context |
| Feature 索引 / 追踪链 | 🟡 | `BACKLOG.md` / `docs/features/` + `check:doc-index`；无 `feat_index` 工具、无 ROADMAP 冷热层 |
| Worktree / review 沙箱 | 🟡 | SOP 文档约定 + agent 自行 `git worktree`；无固化脚本/工具与隔离回执 |
| Review 工具化 | 🟡 | reviewer/acceptor 角色 + role-target 派发 + `record_sop_gate`；无 review packet / verdict 工具、exact-HEAD 绑定、consumption 测量、receive-review 闭环 |
| PR / CI 跟踪 | ✅ | F096：`kind=pr_tracking` 任务 + daemon `gh pr view` 轮询（CI/冲突/review/state）+ fingerprint 变化唤醒 owner + Hub 状态卡 + PR 评论游标（新评论游标唤醒、上次检查时间/评论数展示；inline review comments 留后续） |
| 约定面预检（convention graph） | ❌ | F089 已决定推迟（`rg`/LSP + 显式 references） |
| Entrusted work / custody | ➖ | SAT v1 明确无 custody（0005）；由 SOP role binding + gate 部分替代 |
| 愿景守护 / feature close | 🟡 | SOP 有 acceptance/completion gate + acceptor；无独立愿景守护流程/工具，close 靠 operator |
| Eval / verdict / friction | ❌ | 无运行时 `publish_verdict` / `record_eval_lifecycle` / `capture_paw_feel` 闭环 |
| 文档导出 / 图片发布 | ❌ | 有 rich block / artifacts / workspace 文件；无文档导出 / 图片发布工具 |
| 预览 / 工作区打开 | 🟡 | Hub 有 Workspace / 预览（F057/F065/F070/F071）；agent 无主动打开/预览工具 |
| Session handoff | 🟡 | 系统自动 seal + continuation capsule；无 agent 主动 `propose_session_handoff` |
| Thread 提议 / 投票 | ❌ | agent 不能 `propose_thread`；无 `start_vote` |
| 摩擦上报 | ❌ | 无 `capture_paw_feel` 等价物 |

## 3. 待办清单

### P0 — 开发 SOP 真跑起来缺的运行时动作

- [x] **F095 Task（任务 / 工作项）**：`create_task` / `list_tasks` / `update_task` + thread 任务面板；与 F086 定时任务分离 + 可选链接（见 `docs/features/F095-task-board.md`；PR #513 merged `fe8cf5753`）；2026-12-16 F095.4–.6（顶栏 operator 入口 / 每轮任务快照 T10 / skill 引导）PR #515 merged `78d2bb5ca`；F095.7（来源跳转 / 删除 / 滞留提醒 / relatedFeatureId）PR #519 merged `fcccdee6e`。
- [ ] **Workflow board 补全**：`get_workflow_sop` 等价物（thread 级读取）+ checks（quality/review/vision/sync）+ feature/BACKLOG 关联；现有 `update_workflow_stage` 只覆盖 stage/baton/resumeCapsule。
- [ ] **Memory 工具化**：把 `superagentteam memory`（F012）暴露为 A2A 工具（`search_evidence`/`recall` 等价物）并按 SOP stage 的 trigger recall 接入 turn context。
- [ ] **Feature 索引 / 追踪链**：`feat_index` 等价物（按 F 号/关键词查 feature、plan、BACKLOG、状态），供 kickoff 关联检测与派活引用。
- [ ] **Review 工具化**：review packet、verdict（exact HEAD + severity/stance）、review consumption 记录、receive-review 闭环与复审 continuity。
- [x] **PR / CI 跟踪**：PR 状态模型（head/checks/mergeable/review/state）、变化唤醒（F096，system 消息 + `message_wake` 队列项；PR #521 merged `91470cdf2`）。

### P1 — 跑顺后再补

- [ ] **Worktree / sandbox 工具化**：`worktree:new/finish/trim` 等价物，端口/数据隔离与释放回执。
- [ ] **约定面预检（convention graph 或轻量闭包）**：至少 SAT 版 `rg`/LSP 影响面清单 + 证据格式。
- [ ] **愿景守护 / feature close 工具化**：独立守护 verdict 记录 + operator 硬门 receipt。
- [ ] **Eval / verdict / friction 闭环**：verdict 发布、eval 生命周期、friction 上报（`capture_paw_feel` 等价物）。
- [ ] **Agent 主动能力**：`propose_thread`、`start_vote`、`workspace_navigate` / `preview_open`、`generate_document` / `publish_image`、`propose_session_handoff`。

### ➖ 不采用（设计差异，不是缺口）

- **Entrusted work / custody（F167）**：SAT v1 thread-first 无球权/custody 模型（0005）；不复活 task-first。
- **Full Sync Gate / Release Provenance / 社区 issue triage / Co-Creation Docs Lane / Artifact-only PR lane**：Clowder 双仓/开源特有（F089 隔离映射已记录）。
- **Pack / 世界上下文 / Bootcamp / 个人记忆与品味 / 语音模式**：Clowder 产品面。

## 4. 后续

- P0 第 1 项已实现并合入：`docs/features/F095-task-board.md` +
  `docs/architecture/decision-packets/2026-12-15-dp-f095-task-vs-schedule.md`（DP-F095 5=A；PR #513 merged `fe8cf5753`）。
- 其余 P0 项待 operator 排期逐项立项（F097+）。
