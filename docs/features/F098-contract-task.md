---
feature_ids: [superagentteam/F098]
related_features: [superagentteam/F097, superagentteam/F095, superagentteam/F089]
topics: [task, contract-task, entrusted-work, closure, evidence, acceptance]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19：SAT 直接采用 Clowder TaskItem；F098 落「契约任务」（entrustedWork 合同）行为——创建/进度/证据化关闭。"
---

# F098: 契约任务 — entrustedWork 合同行为

> **Status: implemented — PR #542 merged `d251731e0`（reviewed exact HEAD `90746d2a2`，砚砚 approve 无 P2/P3，CI 7/7；merge tree `87360360e` 与 PR head tree 一致）；runtime 已部署 `d251731e0`（bootSequence 261，无新 migration）。** — 依赖 F097（`TaskItem` v2 的 `entrustedWork` 字段与 migration 025）。
> 系列拆分：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/features/F097-taskitem-v2-model.md`、`docs/architecture/0005-thread-first-runtime.md`、
> `docs/features/F095-task-board.md`、`docs/sop/develop-sop.md`。
> 契约任务是**纯跟踪**：不做执行租约/球权/委托执行；合同只记录「要交付什么、怎么算完成、证据是什么」。

## Why

- F097 只把 `entrustedWork` 作为数据字段落进 `TaskItem`；没有创建/更新/关闭行为，需求/Feature 开发任务仍无法
  跟普通任务区分，也无法按合同验收。
- Clowder 的 `entrustedWork` 已验证一套可行的合同生命周期：
  `admission → developmentScope/intendedOutcome/closure(condition+expectedSignal) → progress/artifactRefs → 证据化关闭`。
- SAT 需要它：需求/Feature 开发任务要有 Feature/Phase scope、验收条件、证据化关闭；普通任务保持无合同。

## Goals

1. **创建契约任务**：在 `kind="work"` 上写入 `entrustedWork`（`admission` / `developmentScope?` /
   `intendedOutcome` / `closure.condition+expectedSignal` / `time` / `artifactRefs`），并带
   `relatedFeatureId`（有 `developmentScope` 时必填且与 `featureRef` 一致）。
2. **更新合同**：更新 `progress` / `time` / `artifactRefs`（受 `revision` CAS 保护；`entrustedWork.revision` +1）。
3. **证据化关闭**：`satisfied`（必须带 `evidenceRefs`）→ `status=done` + `completion`；
   `cancelled` / `abandoned`（必须带处置信息）→ 合同终止。
4. **完成校验**：复用 F095.11 的 `completion.verification`（operator / approved SOP gate / PR）；
   契约任务 `done` 只能走关闭流程（不能普通 `update_task status=done`）。
5. **可见性**：任务卡 / 全局页显示契约标识（`契约任务`）、Feature/Phase、验收条件、关闭状态/证据；
   可按普通/契约筛选（`entrustedWork` 有无）。

## Non-goals

- 不做执行绑定 / 租约 / 球权 / 委托执行 / child thread；
- 不做 `accepted_offer` / `authorized_source` 准入流程（类型保留；v1 只走 `explicit_entrustment`）；
- 不做 `parentTaskRef` / `predecessorTaskRef` / 子工作 / 接续任务；
- 不做插件数据控制（`dataController`）、`executionAuthorityRevision`；
- 不改普通任务语义（无 `entrustedWork` 时行为与现在一致）。

## 模型（复用 F097 的 `EntrustedWorkV1`）

```ts
interface EntrustedWorkV1 {
  revision: number;
  admission: {
    basis: "explicit_entrustment" | "accepted_offer" | "authorized_source";
    sourceRefs: string[];        // ["message:<sourceMessageId>"]
    idempotencyKey: string;
    receiptRef: string;
    admittedAt: number;
    authorityRef?: string;
  };
  developmentScope?: {
    featureRef: string;          // "feature:F098"
    phaseKey: string;
    workUnitRef: string;         // feature-phase:F098:<phaseKey>
    acceptedSourceRef: string;   // 已接受的 feature/plan 文档
    acceptedRevision: string;    // 40-hex
  };
  intendedOutcome: string;
  time: { businessDeadline?; reviewBy?; plannedStart?; actualStart?; estimatedCompletion? }; // 每项 { value, sourceRef }
  progress?: { summary: string; nextStep?: string; blockerReason?: string; sourceRef: string };
  artifactRefs: string[];
  closure: {
    condition: string;
    expectedSignal: string;
    state: "open" | "satisfied" | "cancelled" | "abandoned";
    evidenceRefs: string[];
    confirmation?: unknown;
    disposition?: unknown;
  };
}
```

## 行为规则

### 1. 创建

- 入口（推荐）：
  - A2A：`superagentteam_create_task` 新增可选 `entrustedWork` 入参（普通任务不传）；或专用
    `superagentteam_create_contract_task`（实现前二选一，倾向「扩展 create_task + 显式字段」避免两套创建工具）。
  - REST：`POST /api/threads/:id/tasks` 接受 `entrustedWork`。
- 校验：
  - 仅 `kind="work"`；`pr_tracking`/`issue_tracking` 拒绝；
  - `admission.basis` v1 只允许 `explicit_entrustment`；`sourceRefs` 必须引用**同 thread 的真实用户消息**；
    `sourceMessageId` 与 `sourceRefs[0]` 对齐；
  - `intendedOutcome`、`closure.condition`、`closure.expectedSignal` 必填（非空）；
  - `closure.state` 初始必须是 `open`，`evidenceRefs=[]`；
  - `developmentScope` 存在时：`featureRef` 形如 `feature:F\d+`、`phaseKey`、`workUnitRef`、
    `acceptedSourceRef`、`acceptedRevision`（40-hex）校验；`relatedFeatureId` 必填且等于 `featureRef` 的 `F` 号；
  - `time` 各事实必须带 `sourceRef`；未知时间留空（不猜）。
- 幂等：同一 `admission.idempotencyKey` 重试 → 返回同一任务（`subjectKey = entrusted:<sha256(idempotencyKey)>`），不重复建。
  - `receiptRef`：SAT 无 custody 回执；按 `task:receipt:entrusted:<sha256(idempotencyKey)>:1` 生成（本地合同回执标识）。
- 事件：`created`（detail 含 `contract: true`）。

### 2. 更新

- 允许更新：`progress`（`summary` 必填 + 可选 `nextStep`/`blockerReason`/`sourceRef`）、
  `time`（新增/修正事实，必须带 `sourceRef`）、`artifactRefs`（去重排序，≤64）。
- `developmentScope` **不可变**（改范围 = 新合同/新任务）。
- 每次合同更新：`entrustedWork.revision + 1` 且任务 `revision + 1`；必须带 `expectedRevision`。
- 事件：`edited`（detail 列出变更字段）。

### 3. 关闭（证据化）

- 入口：A2A `superagentteam_close_contract_task`（新工具）；REST `POST /api/threads/:id/tasks/:taskId/close-contract`
  （或 `PATCH` 专用动作；实现前定）。
- 请求：`{ taskId, expectedRevision, closure: { state, evidenceRefs?, disposition? } }`。
- 规则：
  - `satisfied`：`evidenceRefs` 至少 1 条（机器可核验的引用：`gate:` / `pr:` / `commit:` / `file:` / `message:` 等）；
    写入 `closure.state="satisfied"`、`status="done"`、`completion`（`completedBy/completedAt` + 系统校验）；
    系统校验复用 F095.11：operator → `operator_confirmed`；PR merged/closed → `pr_merged/pr_closed`；
    approved SOP gate → `gate_approved`；否则 `unverified`（不阻塞）。
  - `cancelled` / `abandoned`：必须带 `disposition`（actorKind/actorRef/authorityRef/dispositionRef/disposedAt/reason?）；
    合同终止；`status="done"`；`completion.verification.method="none"`（不冒充完成）；`closure.state` 说明结果。
  - 已关闭（非 open）再关闭 → 409/`contract_already_closed`。
  - 对契约任务调用普通 `update_task { status: "done" }` → 400/409 typed error（必须走 `close_contract_task`）。
- 事件：`completed`（detail 含 `closureState`）/`status_changed`。

### 4. 完成与校验

- 复用 `TaskService.resolveCompletion`（F095.11）；对契约任务额外接受：
  - `evidenceRefs` 里的 approved SOP gate 记录（`gate_approved`）；
  - operator 关闭 → `operator_confirmed`。
- `completion` 仍在顶层 `TaskItem.completion`；`entrustedWork.completion { recordedAt, artifactSnapshot? }`
  在 satisfied 时写入（Clowder 同形，可空）。

### 5. UI / 可见性

- TaskView / 任务卡显示「契约任务」标识；展开显示：`relatedFeatureId` + phase、`intendedOutcome`、
  `closure.condition/expectedSignal`、`closure.state`、`progress`、`artifactRefs`、证据引用。
- 全局 `/tasks` 与 thread 面板可筛选「普通任务 / 契约任务」（按 `entrustedWork` 有无）。
- T10 快照仍渲染 `kind=work`（契约任务作为 work 显示 title/status/owner）。

## Acceptance Criteria

- [x] AC-1：可通过 A2A + REST 创建契约任务（`kind="work"` + `entrustedWork`，`subjectKey=entrusted:<hash>`）；同 idempotencyKey 幂等。
- [x] AC-2：创建校验覆盖：仅 work、`explicit_entrustment`、同 thread 用户消息 sourceRef、必填字段、`developmentScope`/`relatedFeatureId` 一致性。
- [x] AC-3：可更新 `progress/time/artifactRefs`（CAS + 合同 revision）；`developmentScope` 不可变。
- [x] AC-4：`close_contract_task`：`satisfied` 需 `evidenceRefs` → `status=done` + `completion`（含校验）；`cancelled/abandoned` 需 disposition；重复关闭 fail-closed。
- [x] AC-5：契约任务普通 `update_task status=done` 被拒绝（typed error）。
- [x] AC-6：任务卡/全局页显示契约信息与筛选；普通任务行为不变。
- [x] AC-7：`task_events` 记录 created/edited/completed（含 closureState）；T10 正常显示契约任务。
- [x] AC-8：daemon/web 测试与 e2e 通过；文档与 BACKLOG 同步。

## AC-E2E

- B: delivered — `packages/superagentteam-daemon/test/f098-contract-task.test.ts`（12 用例：创建/校验/更新/关闭/拒绝普通 done/幂等/校验方法/过滤/A2A surface/REST API）。
- U: delivered — `packages/superagentteam-web/test/tasks-pane.test.tsx` / `tasks-page.test.tsx` + `e2e/tests/f098-contract-task.spec.ts`（契约标识、详情展示、契约/普通筛选）。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖 F097（`entrustedWork` 字段 + DB 列）与 F095.11（completion 校验）。
- 风险：关闭语义与 `status=done` 双重入口混乱 → 明确「契约任务只能 close 关闭」；`evidenceRefs` 可伪造 → 仅用于记录，
  系统校验仍按 operator/PR/SOP gate 判定；`developmentScope` 变更 → 明确不可变、需新任务。

## Implementation decisions（Open Questions 已定）

- 创建入口：扩展 `superagentteam_create_task`（可选 `entrustedWork`）+ REST `POST /api/threads/:id/tasks`；
  不新增 `create_contract_task`。
- 关闭入口：A2A `superagentteam_close_contract_task` + REST `POST /api/threads/:id/tasks/:taskId/close-contract`。
- `basis`：v1 只允许 `explicit_entrustment`；`accepted_offer` / `authorized_source` 类型保留、写入拒绝。
- `subjectKey = entrusted:<sha256(idempotencyKey)>`；`receiptRef = task:receipt:entrusted:<sha256(idempotencyKey)>:1`。
- `sourceMessageId` 取 `admission.sourceRefs[0]` 的 message id（REST 显式传则必须一致）；`sourceRefs` 每条都必须是
  同 thread 的真实用户消息。
- 关闭为终态：closed 契约任务不允许普通 `status` 改回（reopen 由新合同任务承担）；open 契约任务普通
  `update_task { status: "done" }` → `409 contract_requires_close`。
- `disposition`：`{ kind, actorKind: agent|operator|system, actorRef, authorityRef, dispositionRef, disposedAt, reason? }`
  （`kind` 由服务端按 closure.state 写入；无 `taskExecution`）。
- `progress.sourceRef` 可选（与本文行为规则一致；共享类型已放宽）。
- 契约关闭时会取消 active wait 并暂停 active linked scheduled triggers（与 done 语义一致）。
