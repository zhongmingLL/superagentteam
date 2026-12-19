---
title: "TaskItem v2 — feature 拆分与执行顺序（F097–F103）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F097
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F096]
---

# TaskItem v2 — feature 拆分与执行顺序（F097–F103）

> 来源：operator 2026-12-19 决定——**直接采用 Clowder `TaskItem` 数据结构（可适配）**，
> 当前先做四类任务：**普通任务 / 契约任务 / PR 跟踪任务 / Issue 跟踪任务**；
> 名称已确认；执行绑定与跨 thread 派活往后排。
>
> 本计划是 F097–F103 的拆分与顺序总览。F097 已有独立设计文档
> （`docs/features/F097-taskitem-v2-model.md`）与实施计划（`docs/plans/0077-f097-taskitem-v2.md`）；
> **F098–F103 是预留提议号（尚未在 BACKLOG 占位）**；每个 feature 立项时各自建 `docs/features/Fxxx-*.md` +
> BACKLOG 行 + docs 索引。若立项前某个号被其它 feature 占用，**以立项时 BACKLOG 实际分配为准**。

## 1. 已定决策

1. 直接采用 Clowder `TaskItem` 结构（字段对齐；SAT 适配见 F097）。
2. 任务名（中文）：
   - **普通任务** = `kind="work"` 且无 `entrustedWork`
   - **契约任务** = `kind="work"` 且有 `entrustedWork`
   - **PR 跟踪任务** = `kind="pr_tracking"`
   - **Issue 跟踪任务** = `kind="issue_tracking"`
   - 不新增 `requirement` / `contract` 之类的 `kind`。
3. 当前只做四类任务 + 统一等待；**执行绑定（`executionRef`）/ 跨 thread 派活（`dispatchGate`）往后的 feature 再做**。
4. `executionRef`、`dispatchGate`、`ownerRevision`、`ownerChangedAt`、`lastAppliedHandoffMessageRef`、
   `detectedFeatureIds` 等**不进入 v1 类型 / DB / API**；后续 feature 以 additive migration 加。
5. 保留 SAT 既有字段：`revision`（全局 CAS）、`completion`（done 校验）、`archivedAt`（归档）；
   新增 `userId`（从 thread owner / 认证回填）。
6. 统一等待：SAT 用一个 `wait: TaskAwaitState | null`（F280 形状，无 ownerFence/lease）；
   `automationState` 只存跟踪快照 / 游标。

## 2. Feature 拆分

| 顺序 | 编号（提议） | Feature | 交付内容 | 依赖 | 大小 |
|---|---|---|---|---|---|
| 1 | **F097** | TaskItem v2 基础模型与数据迁移 | `TaskKind` 加 `issue_tracking`；`TaskItem` v2（`entrustedWork` / `automationState` / 统一 `wait` / `userId`）；保留 `revision` / `completion` / `archivedAt`；migration 025（重建 `tasks` 改 CHECK、`tracking_json → automation_state_json`、`wait_json` 形状迁移、`user_id` 回填、`entrusted_work_json`）；API / A2A / UI 类型对齐；**现有普通任务、PR 跟踪、等待、催办、完成校验、历史、归档、T10 不回归** | — | 中 |
| 2 | **F098** | 契约任务 | `entrustedWork` 全生命周期：创建（`developmentScope` feature/phase/acceptedRevision、acceptance/expectedSignal、time、artifactRefs）、进度更新、**证据化关闭**（satisfied/cancelled/abandoned）；与 `completion` 校验打通；A2A 工具 / L0 / Hub（标识、筛选、时间线） | F097 | 中 |
| 3 | **F099** | Issue 跟踪任务 | 新 `kind=issue_tracking` 行为：`gh issue view` 轮询、评论采集游标 + 投递双游标、open/closed、唤醒 owner、停止/恢复、UI 筛选；`completion.method=issue_closed` | F097 | 中 |
| 4 | **F100** | 统一等待契约升级 | `TaskAwaitState` 行为：`baseline` + `continuation.when[]`（any-of）+ `then` + `expiresAt` + 一次性 `outcome` / `delivery`；`TaskWatcherService` 多谓词（`github_pr` merged/closed/ci_success/review_approved、`deployment_revision`）；work + tracking 共用 `wait`；UI 等待 chip | **F097**（基础行为）；**issue 等待谓词增量**才依赖 F099 | 中 |
| 5 | **F101** | PR 跟踪增强（可选） | F096 在新模型上的增强：inline review comments、评论分页、停止/恢复体验等；基础迁移已在 F097 完成，**不做也不阻塞** | F097 | 小-中 |
| 6 | **F102** | 执行绑定 + 任务交接（后续） | `executionRef`、`ownerRevision` / `ownerChangedAt` / `lastAppliedHandoffMessageRef`；执行绑定 / 交接语义（是否采用 Clowder ordinary handoff 消息机制届时评审）；与 `post_message` 派活衔接 | F097 | 中-大 |
| 7 | **F103** | 跨 thread 派活 + dispatchGate（后续） | `dispatchGate`、`detectedFeatureIds`；`post_message` / `cross_post_message` 支持派活（对齐 Clowder `action` / 派发语义，必要时引入 lease）；跨 thread 门禁 | F097 / F102 | 中-大 |

## 3. 依赖与顺序

```text
F097 TaskItem v2 基础模型 + migration 025
 ├─▶ F098 契约任务
 ├─▶ F099 Issue 跟踪任务
 ├─▶ F100 统一等待契约升级（基础行为只依赖 F097；issue 等待谓词增量另依赖 F099）
 ├─▶ F101 PR 跟踪增强（可选）
 └─▶ F102 执行绑定 + 任务交接（后续）
       └─▶ F103 跨 thread 派活 + dispatchGate（后续）
```

- F098 / F099 / F100（基础）/ F101 可并行评审与实现；四者都依赖 F097。F100 的 issue 等待谓词增量依赖 F099（可选）。
- F102 → F103 是后续链路（执行绑定先于跨 thread 派活；派活若引入 lease，依赖执行/租约设计）。
- **未排期**：`probe` / `resolveMode`、`deploymentWait`、`pluginWait`、`sourceSummaryId`
  （SAT 用统一 `wait`，暂不做域专属槽）。

## 4. 字段归属

| 字段 | 归属 feature | v1（F097） |
|---|---|---|
| `id` / `kind` / `threadId` / `subjectKey` / `title` / `why` / `status` / `createdAt` / `updatedAt` / `sourceMessageId` / `relatedFeatureId` | F097 | ✅ |
| `ownerAgentId`（适配自 `ownerCatId`）/ `createdBy`（SAT `TaskCreator`）/ `userId` | F097 | ✅ |
| `revision` / `completion` / `archivedAt` | F097（保留） | ✅ |
| `entrustedWork`（字段 F097；行为 F098） | F097 + F098 | ✅（字段） |
| `automationState`（PR 快照迁入 F097；Issue 行为 F099） | F097 + F099 | ✅（PR） |
| `wait`（字段/形状 F097；行为 F100） | F097 + F100 | ✅（形状） |
| `executionRef`、`ownerRevision`、`ownerChangedAt`、`lastAppliedHandoffMessageRef` | F102 | ❌ 不落 |
| `dispatchGate`、`detectedFeatureIds` | F103 | ❌ 不落 |
| `probe` / `resolveMode` / `deploymentWait` / `pluginWait` / `sourceSummaryId` | 未排期 | ❌ 不落 |

## 5. 每个 feature 的立项要求

- 各自建 `docs/features/Fxxx-*.md` + `BACKLOG.md` 行 + `docs/README.md` 索引；编号以立项时分配为准。
- 每个 feature 按 SAT SOP 写 AC + AC-E2E + 验证 + 回滚。
- 任何方案不得顺手复活 task-first / custody / task-scope auth（见 `docs/architecture/0005-thread-first-runtime.md`）。
