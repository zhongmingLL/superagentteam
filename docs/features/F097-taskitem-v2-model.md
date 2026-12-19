---
feature_ids: [superagentteam/F097]
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F096]
topics: [task, taskitem, schema, migration, clowder-parity]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-19
updated: 2026-12-19
source_decision: "operator 2026-12-19：直接采用 Clowder TaskItem 数据结构（可适配）；先做普通任务/契约任务/PR 跟踪任务/Issue 跟踪任务；名称确认（普通任务/契约任务）；需求拆 F097+。"
---

# F097: TaskItem v2 — 采用 Clowder TaskItem 的统一任务模型

> **Status: implemented — PR #540 merged `f52474490`（reviewed exact HEAD `95db4dc8d`，砚砚 approve 无 P2/P3，CI 7/7；review 后仅 docs-only `5381d8e96`，merge tree `e29a1ab8`）；runtime 已部署 `f52474490`（bootSequence 259，migration 025 applied）。** — 实施计划：`docs/plans/0077-f097-taskitem-v2.md`；
> 系列拆分与顺序：`docs/plans/0076-taskitem-v2-sequence.md`。
>
> **Mandatory pre-read：** `docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0019-a2a-runtime-chain-as-built.md`、`docs/architecture/0022-sop-platform.md`、
> `docs/features/F095-task-board.md`、`docs/features/F096-pr-ci-tracking.md`。
> 本 feature 不复活 task-first；Task 仍是**纯跟踪**（不授权、不绑执行、不建 queue/wake）。

## Why

- **现状问题**：SAT 的 `TaskItem` 只有 `kind=work|pr_tracking`；「需求/Feature 开发任务」与「普通任务」完全同形——
  `relatedFeatureId` 只是一个可选字符串，没有 phase/scope/acceptance/closure；没有 `entrustedWork`；
  没有 `issue_tracking`。两类任务无法区分，也无法按合同验收。
- **Clowder 已验证**：Clowder 的 `TaskItem` 用 `entrustedWork`（合同）区分契约型工作项，用 `automationState`
  表达 PR/Issue 跟踪器，用 F280 统一等待契约表达「等外部条件」；任务本体仍只有 3 个 `kind`。
- **operator 2026-12-19 决策**：
  1. 直接采用 Clowder `TaskItem` 数据结构（可适配）；
  2. 先做四类任务：**普通任务 / 契约任务 / PR 跟踪任务 / Issue 跟踪任务**；
  3. `executionRef`、`dispatchGate`、任务交接等排后续（F102/F103）。
- **命名定稿**：
  - 普通任务 = `kind="work"` 且无 `entrustedWork`
  - 契约任务 = `kind="work"` 且有 `entrustedWork`（需求开发、内容修改、插件托付等都归此类）
  - PR 跟踪任务 = `kind="pr_tracking"`
  - Issue 跟踪任务 = `kind="issue_tracking"`

## Goals

1. shared `TaskItem` 升级到 v2：采用 Clowder 字段（`entrustedWork`、`automationState`、`subjectKey`、
   `relatedFeatureId` 等），SAT 适配命名（`ownerAgentId`、`TaskCreator`），保留 SAT 已有字段
   （`revision`、`completion`、`archivedAt`），统一 `wait`（F280 形状）。
2. `TaskKind` 扩为 `work | pr_tracking | issue_tracking`。
3. migration 025：SQLite `tasks` 重建（改 `kind` CHECK）、新增 `user_id` / `entrusted_work_json`、
   `tracking_json → automation_state_json`、`wait_json` 形状迁移；保留全部旧数据与 `task_events`。
4. 现有 F095/F096 行为不回归（普通任务、PR 跟踪、等待、催办、完成校验、历史、归档、T10、全局列表）。
5. `userId` 加入并回填。

## Non-goals（v1 不做）

- 不引入 Clowder 的执行租约 / 球权 / ownerFence / action successor；
- 不做 `executionRef`、`dispatchGate`、`detectedFeatureIds`、`ownerRevision`、`ownerChangedAt`、
  `lastAppliedHandoffMessageRef`（F102/F103 再落；**v1 不进类型 / DB / API**）；
- 不做 `probe` / `resolveMode`、`deploymentWait`、`pluginWait`、`sourceSummaryId`（未排期）；
- 不做 `entrustedWork` 的业务流程（F098）、Issue 轮询（F099）、统一等待行为升级（F100）、PR 增强（F101）；
- 不合并 scheduled trigger / 内部 TaskSpec / hold-ball / TaskProgress。

## 四类任务

| 中文名 | 顶层 `kind` | 判定 | 说明 |
|---|---|---|---|
| 普通任务 | `work` | `entrustedWork == null` | 日常事项（修 bug、追文档、跟进等） |
| 契约任务 | `work` | `entrustedWork != null` | 需求/Feature 开发、内容修改、插件托付等；带合同 |
| PR 跟踪任务 | `pr_tracking` | `automationState.kind === "pr"`（派生一致） | 盯 PR |
| Issue 跟踪任务 | `issue_tracking` | `automationState.kind === "issue"`（派生一致） | 盯 Issue |

> 判定只看顶层 `kind`（+ `entrustedWork` 有无）；`automationState.kind` 是派生一致字段，不是第二真相源。

## 数据模型（TaskItem v2）

```ts
// ── 基础（直接复用 Clowder；TaskCreator 为 SAT 适配）────────
export type TaskStatus = "todo" | "doing" | "blocked" | "done";
export type TaskKind = "work" | "pr_tracking" | "issue_tracking";

export type TaskCreator =
  | { kind: "agent"; agentId: string }
  | { kind: "operator"; userId: string }
  | { kind: "system"; service: string };

export type TaskActor =
  | { kind: "agent"; agentId: string }
  | { kind: "operator"; userId: string }
  | { kind: "system"; service: string };

// ── TaskItem v2 ─────────────────────────────────────────────
export interface TaskItem {
  id: string;
  kind: TaskKind;
  threadId: string;
  subjectKey: string | null;        // pr:… | issue:… | 自定义 | null
  title: string;
  why: string;
  status: TaskStatus;

  ownerAgentId: string | null;      // 适配：Clowder ownerCatId
  createdBy: TaskCreator;           // 适配：Clowder CatId | 'user' | 'system'
  createdAt: number;
  updatedAt: number;
  userId?: string;                  // 新增：Clowder 也有；落库回填自 threads.created_by
  sourceMessageId?: string;
  relatedFeatureId?: string;

  entrustedWork?: EntrustedWorkV1;      // 直接复用 Clowder（有它 = 契约任务）
  automationState?: TaskAutomationState; // PR/Issue 跟踪（外层沿用 Clowder 名；内部 SAT 适配）
  wait?: TaskAwaitState | null;          // 适配：统一等待（F280 形状，SAT 单槽，去 ownerFence/lease）

  completion?: TaskCompletion | null;    // SAT 保留：谁标 done + 系统校验
  archivedAt?: number | null;            // SAT 保留：done-only 归档
  revision: number;                      // SAT 保留：全局 CAS
}
```

### 嵌套类型

```ts
// ── 契约任务：Clowder EntrustedWorkV1（v1 采用部分）───────────
export interface TaskTimeFact {
  value: number;
  sourceRef: string;
}

export interface EntrustedWorkV1 {
  revision: number;
  admission: {
    basis: "explicit_entrustment" | "accepted_offer" | "authorized_source";
    sourceRefs: string[];
    idempotencyKey: string;
    receiptRef: string;
    admittedAt: number;
    authorityRef?: string;
  };
  developmentScope?: {
    featureRef: string;          // "feature:F095"
    phaseKey: string;
    workUnitRef: string;
    acceptedSourceRef: string;
    acceptedRevision: string;
  };
  intendedOutcome: string;
  time: {
    businessDeadline?: TaskTimeFact;
    reviewBy?: TaskTimeFact;
    plannedStart?: TaskTimeFact;
    actualStart?: TaskTimeFact;
    estimatedCompletion?: TaskTimeFact;
  };
  progress?: { summary: string; nextStep?: string; blockerReason?: string; sourceRef: string };
  artifactRefs: string[];
  completion?: { recordedAt: number; artifactSnapshot?: unknown };
  closure: {
    condition: string;
    expectedSignal: string;
    state: "open" | "satisfied" | "cancelled" | "abandoned";
    evidenceRefs: string[];
    confirmation?: unknown;   // 人类确认（同 Clowder）
    disposition?: unknown;    // cancelled/abandoned 处置（同 Clowder）
  };
}

// ── PR / Issue 跟踪：自动化状态（SAT 适配形状）─────────────────
export type PrCiStatus = "success" | "failure" | "pending" | "none" | "unknown";
export type PrMergeableStatus = "mergeable" | "conflicting" | "unknown";
export type PrReviewDecision = "approved" | "changes_requested" | "review_required" | "none" | "unknown";
export type PrLifecycleState = "open" | "merged" | "closed" | "unknown";

export interface PrCommentSummary {
  author: string;
  body: string;
  createdAt: number;
  kind: "comment" | "review";
}

export interface PrAutomationState {
  kind: "pr";
  provider: "github";
  repo: string;
  number: number;
  url: string;
  state: PrLifecycleState;
  title?: string;
  headSha?: string;
  ciStatus: PrCiStatus;
  mergeable: PrMergeableStatus;
  reviewDecision: PrReviewDecision;
  fingerprint?: string;
  lastCheckedAt?: number;
  lastError?: string;
  lastNotifiedAt?: number;
  stoppedAt?: number | null;
  commentCount?: number;
  lastComment?: PrCommentSummary;
  commentCursorAt?: number;
  commentCursorId?: string;
  closedAt?: number;
}

export interface IssueAutomationState {
  kind: "issue";
  provider: "github";
  repo: string;
  number: number;
  url: string;
  state: "open" | "closed" | "unknown";
  title?: string;
  authorLogin?: string;
  lastCommentCursor?: number;
  lastDeliveredCursor?: number;
  lastCheckedAt?: number;
  lastError?: string;
  lastNotifiedAt?: number;
  stoppedAt?: number | null;
  closedAt?: number;
}

export type TaskAutomationState = PrAutomationState | IssueAutomationState;

// ── 统一等待（F280 形状；SAT 去 ownerFence/lease）────────────
export type TaskAwaitPredicate =
  | { kind: "github_pr"; pr: string; expect: "merged" | "closed" | "ci_success" | "review_approved" }
  | { kind: "deployment_revision"; revision: string };

export interface TaskAwaitBaseline {
  capturedAt: number;
  prHeadSha?: string;
  ciStatus?: PrCiStatus;
  mergeable?: PrMergeableStatus;
  reviewDecision?: PrReviewDecision;
  deploymentRevision?: string;
}

export interface TaskAwaitOutcome {
  v: 1;
  outcomeId: string;
  generation: number;
  reason: "matched" | "expired" | "cancelled";
  matched?: TaskAwaitPredicate;
  at: number;
  delivery: "pending" | "delivered" | "suppressed" | "not_needed";
  detail?: string;
}

export interface TaskAwaitState {
  v: 1;
  generation: number;
  subjectRef: string;                 // "task:<taskId>"
  baseline: TaskAwaitBaseline;
  continuation: { when: TaskAwaitPredicate[]; then: "wake_owner" };
  expiresAt?: number;
  autoRenew: false;
  createdAt: number;
  status: "active" | "satisfied" | "expired" | "cancelled";
  lastCheckedAt?: number;
  lastError?: string;
  outcome?: TaskAwaitOutcome;
}

// ── 完成校验（SAT 保留；method 加 issue_closed）────────────────
export type TaskCompletionMethod =
  | "pr_merged"
  | "pr_closed"
  | "issue_closed"
  | "gate_approved"
  | "operator_confirmed"
  | "none";

export interface TaskCompletionVerification {
  status: "verified" | "unverified";
  method: TaskCompletionMethod;
  checkedAt: number;
  detail?: string;
}

export interface TaskCompletion {
  completedBy: TaskActor;
  completedAt: number;
  verification: TaskCompletionVerification;
}
```

## 字段归类

### 直接复用 Clowder（同名同义）

`id`、`kind`、`threadId`、`subjectKey`、`title`、`why`、`status`、`createdAt`、`updatedAt`、
`sourceMessageId`、`relatedFeatureId`、`entrustedWork`、`automationState`（外层名）、`userId`。

### 适配

| Clowder | SAT | 说明 |
|---|---|---|
| `ownerCatId` | `ownerAgentId` | SAT 叫 agent，不叫 cat |
| `createdBy: CatId \| 'user' \| 'system'` | `TaskCreator` | SAT 结构化三态（agent / operator / system） |
| `automationState`（Clowder：`ci`/`conflict`/`review` 三块采集器） | `TaskAutomationState`（SAT：`kind:"pr"` 平铺快照 + `kind:"issue"` 评论游标） | 外层名沿用；内部按 SAT 现有 F096 跟踪能力收平 |
| `wait` 机制 | `wait: TaskAwaitState`（F280 形状，单槽） | Clowder **有** F280 统一等待契约，只是 TaskItem 按域分槽（`automationState.await` / `deploymentWait` / `pluginWait`）；SAT v1 收敛为一个 `wait` |

### SAT 保留（Clowder 没有）

| 字段 | 作用 |
|---|---|
| `revision` | 全局 CAS 乐观锁 |
| `completion` | 标 done 时记录谁/何时 + 系统校验（operator / PR / SOP gate / issue closed） |
| `archivedAt` | done-only 归档（operator） |

### 暂不纳入 v1（后续 F102/F103 或未排期）

`executionRef`、`dispatchGate`、`detectedFeatureIds`、`ownerRevision`、`ownerChangedAt`、
`lastAppliedHandoffMessageRef`、`probe`、`resolveMode`、`deploymentWait`、`pluginWait`、
`sourceSummaryId`、`entrustedWork.executionAuthorityRevision`、`entrustedWork.dataController`、
`entrustedWork.parentTaskRef`、`entrustedWork.predecessorTaskRef`。

## 语义规则

- **普通任务 vs 契约任务**：`kind==="work"`；`entrustedWork == null` → 普通任务；`entrustedWork != null` → 契约任务。
- **四类不变量（单一真相源）**：`entrustedWork != null ⇒ kind === "work"`；
  `automationState != null ⇒ kind ∈ {"pr_tracking", "issue_tracking"}`，且
  `automationState.kind === "pr" ⇔ kind === "pr_tracking"`、`automationState.kind === "issue" ⇔ kind === "issue_tracking"`。
  （W1 helper + store 校验兜住；`automationState.kind` 只是派生一致字段。）
- **状态与合同**（F098 落地）：`status` 是粗粒度进度；`entrustedWork.closure.state` 是合同状态；
  `satisfied` → `status=done` + `completion` 记录（需证据）；`cancelled`/`abandoned` → 合同终止
  （`status=done`，`closure.state` 标明非完成，`completion.verification.method="none"`）。
- **等待**：`wait: TaskAwaitState`（字段可空；F100 v1 仅 `kind="work"` 可设置；`subjectRef` = 任务 id 本身，即 `task:<uuid>`）。
  旧 `TaskWaitState` 在 migration 025 中迁成新形状。
  **F097/F100 边界**：F097 负责形状迁移的消费适配（`store` / `service` / `wait.ts` / web `labels.ts` 单谓词读取与展示，
  行为等价、AC-4 不回归）；F100 负责多谓词 any-of / baseline 冻结 / generation 换代 / outcome-delivery 完整语义 / 等待 chip 增强。
- **跟踪**：`automationState`（`kind:"pr"` / `kind:"issue"`）；F097 迁移 PR 旧数据；Issue 行为在 F099。
- **合同回执**：`entrustedWork.admission.receiptRef` 在 SAT 无 custody 对应物；F098 必须定义 SAT 语义
  （建议 `task:receipt:entrusted:<sha256(idempotencyKey)>:1`，本地回执标识），作为 F098 立项前置条件。
- **通知 wire 载荷（`shared/types/message.ts extra.*`）**：`extra.prTracking` 是 PR 跟踪通知的专用键，**保持旧键名**
  （已持久化的消息可继续读取），载荷类型更新为 `PrAutomationState`（含 `kind:"pr"`）；`extra.taskWait` 保持
  `{status, source, detail}`，`source` 取当前谓词 `kind`（`github_pr` / `deployment_revision`）。
  二者是消息通知载荷，不是 `TaskItem` 字段的第二真相源。
- **userId**：migration 025 从 `threads.created_by` 回填；新任务来自认证/thread 归属。
- **revision**：沿用 SAT 全局 CAS（每次更新 +1）；不改用 Clowder 的 `ownerRevision`。
- **字段可选性（实现记录）**：新增 Clowder 字段（`userId?` / `entrustedWork?` / `automationState?`）缺失时省略；
  既有 SAT 字段（`sourceMessageId` / `relatedFeatureId` / `completion` / `archivedAt` / `wait`）沿用 `T | null`
  语义以保持 API JSON 与现有消费方兼容（等价覆盖设计稿的 `?` 语义）。

## Migration 025 草案

文件路径（实现时）：`packages/superagentteam-daemon/src/infrastructure/db/migrations/025-taskitem-v2.ts`。

### 关键约束：重建 `tasks` 需要临时关闭外键

- `task_events.task_id` 有 `FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE`；
- SQLite 修改 `kind` CHECK 必须重建 `tasks`；若 `PRAGMA foreign_keys=ON`，`DROP TABLE tasks` 会触发级联删除 `task_events`；
- 因此 migration 025 需要 runner 支持：**在事务外 `PRAGMA foreign_keys=OFF`** → `BEGIN IMMEDIATE` → 重建 → `PRAGMA foreign_key_check` 必须为空 → `COMMIT` → `PRAGMA foreign_keys=ON`。
  - `ControlMigration` 增可选 `foreignKeysOff?: boolean`；`F018Database.migrateUp/Down` 在 `foreignKeysOff` 时在事务外切换 pragma，并在提交前执行 `PRAGMA foreign_key_check`（非空则 rollback/抛错）。

### Up（SQL 草图，已用 node:sqlite 验证 JSON 转换与 FK 行为）

```sql
-- 1) 新表：新增 user_id / entrusted_work_json；tracking_json 改名 automation_state_json；kind 加 issue_tracking
CREATE TABLE tasks_025_new (
  task_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  title TEXT NOT NULL,
  why TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'blocked', 'done')),
  owner_agent_id TEXT,
  created_by_json TEXT NOT NULL CHECK (json_valid(created_by_json) AND json_type(created_by_json) = 'object'),
  source_message_id TEXT,
  related_feature_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'pr_tracking', 'issue_tracking')),
  subject_key TEXT,
  automation_state_json TEXT CHECK (automation_state_json IS NULL OR (json_valid(automation_state_json) AND json_type(automation_state_json) = 'object')),
  completion_json TEXT CHECK (completion_json IS NULL OR (json_valid(completion_json) AND json_type(completion_json) = 'object')),
  last_nudge_at INTEGER,
  nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
  wait_json TEXT CHECK (wait_json IS NULL OR (json_valid(wait_json) AND json_type(wait_json) = 'object')),
  entrusted_work_json TEXT CHECK (entrusted_work_json IS NULL OR (json_valid(entrusted_work_json) AND json_type(entrusted_work_json) = 'object')),
  archived_at INTEGER,
  user_id TEXT,
  FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
) STRICT;

-- 2) 拷贝 + 迁移
INSERT INTO tasks_025_new (
  task_id, thread_id, title, why, status, owner_agent_id, created_by_json,
  source_message_id, related_feature_id, revision, created_at, updated_at,
  kind, subject_key, automation_state_json, completion_json, last_nudge_at,
  nudge_count, wait_json, entrusted_work_json, archived_at, user_id
)
SELECT
  t.task_id, t.thread_id, t.title, t.why, t.status, t.owner_agent_id, t.created_by_json,
  t.source_message_id, t.related_feature_id, t.revision, t.created_at, t.updated_at,
  t.kind, t.subject_key,
  -- 旧 tracking_json（PrTrackingState）包上 kind:"pr"
  CASE WHEN t.kind = 'pr_tracking' AND t.tracking_json IS NOT NULL
       THEN json_set(t.tracking_json, '$.kind', 'pr') ELSE NULL END,
  t.completion_json, t.last_nudge_at, t.nudge_count,
  -- 旧 TaskWaitState → 新 TaskAwaitState（单谓词；一次性 outcome 映射）
  CASE WHEN t.wait_json IS NULL THEN NULL ELSE json_object(
    'v', 1,
    'generation', 1,
    'subjectRef', t.task_id,                  -- SAT task_id 本身已是 "task:<uuid>"，不要再加前缀
    'baseline', json_object('capturedAt', json_extract(t.wait_json, '$.createdAt')),
    'continuation', json_object(
      'when', json_array(
        CASE json_extract(t.wait_json, '$.condition.source')
          WHEN 'github_pr' THEN json_object(
            'kind', 'github_pr',
            'pr', json_extract(t.wait_json, '$.condition.pr'),
            'expect', COALESCE(json_extract(t.wait_json, '$.condition.expect'), 'merged')
          )
          WHEN 'deployment_revision' THEN json_object(
            'kind', 'deployment_revision',
            'revision', json_extract(t.wait_json, '$.condition.revision')
          )
        END
      ),
      'then', 'wake_owner'
    ),
    'expiresAt', json_extract(t.wait_json, '$.expiresAt'),
    'autoRenew', json('false'),
    'createdAt', json_extract(t.wait_json, '$.createdAt'),
    'status', json_extract(t.wait_json, '$.status'),
    'lastCheckedAt', json_extract(t.wait_json, '$.lastCheckedAt'),
    'lastError', json_extract(t.wait_json, '$.lastError'),
    'outcome', CASE json_extract(t.wait_json, '$.status')
      WHEN 'satisfied' THEN json_object('v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
        'reason', 'matched', 'at', COALESCE(json_extract(t.wait_json, '$.satisfiedAt'), t.updated_at),
        'delivery', 'delivered', 'detail', json_extract(t.wait_json, '$.detail'))
      WHEN 'expired' THEN json_object('v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
        'reason', 'expired', 'at', COALESCE(json_extract(t.wait_json, '$.lastCheckedAt'), t.updated_at),
        'delivery', 'delivered', 'detail', json_extract(t.wait_json, '$.detail'))
      WHEN 'cancelled' THEN json_object('v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
        'reason', 'cancelled', 'at', COALESCE(json_extract(t.wait_json, '$.cancelledAt'), t.updated_at),
        'delivery', 'not_needed', 'detail', json_extract(t.wait_json, '$.detail'))
    END
  ) END,
  NULL,                                   -- entrusted_work_json（F098 起写入）
  t.archived_at,
  (SELECT th.created_by FROM threads th WHERE th.id = t.thread_id)  -- user_id 回填
FROM tasks t;

-- 3) 换表 + 重建索引（外键 OFF 期间；task_events 不受级联影响）
DROP TABLE tasks;
ALTER TABLE tasks_025_new RENAME TO tasks;
CREATE INDEX tasks_thread_status ON tasks(thread_id, status, updated_at DESC);
CREATE INDEX tasks_owner ON tasks(thread_id, owner_agent_id, updated_at DESC);
CREATE UNIQUE INDEX tasks_thread_subject ON tasks(thread_id, subject_key) WHERE subject_key IS NOT NULL;
CREATE INDEX tasks_kind ON tasks(kind, updated_at DESC);
-- COMMIT 前：PRAGMA foreign_key_check 必须为空
```

实现注意（实现记录随 F097 落地）：

- `json_object` 对可选键会写入 `null`（如 `lastCheckedAt`/`expiresAt`/`detail`/`outcome`）；实现用条件 `json_remove`
  （按「值为 null 才传真实路径，否则传不存在的 `$.__keep`」）精确去掉 null 可选键，测试逐字段断言无残留 null。
- 非法旧 wait（source 非法 / 缺 pr 或 revision / expect 非法）用临时 `CHECK (bad = 0)` guard 表 fail-closed，
  失败时整个 025 事务回滚、`PRAGMA foreign_keys` 恢复 ON。
- `subjectRef` 直接取 `t.task_id`（SAT `task_id` 已经是 `task:<uuid>` 形状，`'task:' || task_id` 会变成 `task:task:…`）。
- 旧 `wait_json` 的 `condition.expect` 缺省值 → `merged`；`condition.source` 非法时该行迁移应 fail-closed（不要静默生成空 `when`）。
- `tracking_json` 仅对 `kind='pr_tracking'` 迁移为 `automation_state_json`；work 任务若有残留 `tracking_json` 丢弃（记录到迁移测试断言）。
- `task_events` 表不改；迁移后 `PRAGMA foreign_key_check` 为空，且删除任务仍触发 `task_events` 级联。

### Down（回滚）

- 仅在 F097/F098 新写入之前安全（已有 `issue_tracking` / `entrustedWork` / 新 `wait` 数据时 fail-closed，先备份恢复）；
- 按 024 结构重建：`kind` CHECK 回到 `work|pr_tracking`；`tracking_json = json_remove(automation_state_json, '$.kind')`（仅 `pr_tracking`）；`wait_json` 反向转回旧 `TaskWaitState`；丢弃 `user_id` / `entrusted_work_json`；重建索引。同样需要 `foreignKeysOff` + `foreign_key_check`。

## Acceptance Criteria

- [ ] AC-1：`TaskKind` = `work | pr_tracking | issue_tracking`；DB `kind` CHECK 支持三者；既有任务 kind 不变。
- [ ] AC-2：shared `TaskItem` v2 落地（`entrustedWork?`、`automationState?`、`wait?`、`userId?`、`completion?`、`archivedAt?`、`revision`；`ownerAgentId` / `TaskCreator` 适配；**不包含** `executionRef` / `dispatchGate` / `ownerRevision` 等 deferred 字段）；强制四类不变量（`entrustedWork ⇒ work`；`automationState ⇒ tracking` 且 `automationState.kind` 与 `kind` 匹配）。
- [ ] AC-3：migration 025 无损迁移：work/pr_tracking 行保留 id/thread/status/owner/revision/completion/archivedAt；`tracking_json` → `automation_state_json`（加 `kind:"pr"`）；旧 `wait_json` → `TaskAwaitState`；`user_id` 回填；`task_events` 不丢失；`PRAGMA foreign_key_check` 为空。
- [ ] AC-4：现有 F095/F096 行为不回归（daemon targeted/full；web；e2e）：PR 跟踪、wait、completion、nudge、task_events、archive、T10、global tasks。
- [ ] AC-5：新任务写入 `userId`；旧任务回填为 `threads.created_by`。
- [ ] AC-6：`issue_tracking` kind 被类型 / store / service / API / tool 过滤接受（无轮询行为，F099 落地）。
- [ ] AC-7：migration down / backup-restore 路径有测试或文档；新数据存在时 down fail-closed。
- [ ] AC-8：docs（`docs/README.md` / `BACKLOG.md` / 本 spec / 0076 / 0077）一致；`check:doc-index` 等静态门禁通过。

## AC-E2E

- B: planned — `packages/superagentteam-daemon/test/f097-taskitem-v2.test.ts`（模型/迁移/兼容）+ `f018-db-migrations.test.ts` + 既有 `f095-*` / `f096-*` 回归。
- U: planned — web 类型/组件适配（若 API 返回字段变化）：`tasks-pane` / `tasks-page` / `task-store` 测试 + e2e 回归。
- P: n/a — 不新增外部 provider 写入。

## Dependencies / Risk

- 依赖：F095（Task 板）、F096（PR 跟踪）、F089（SOP 平台）。
- 风险：① `tasks` 重建 + `task_events` 级联 → 必须 `foreignKeysOff` + `foreign_key_check`，并有备份与回滚测试；② 旧 `wait_json` 形状迁移出错 → SQL 归一化 + 测试覆盖 active/satisfied/expired/cancelled；③ 字段改名（`prTracking` → `automationState`）影响 API/web → 类型与消费方同步；④ 范围蔓延（把 F098–F103 的字段提前塞进 v1）→ 明确 non-goal；⑤ 不把 `entrustedWork` 误做成 custody/lease（本 feature 只做数据形状，F098 才做合同行为）。
- 上线前：备份 runtime DB（`sqlite3 .backup`）；部署后检查 `PRAGMA foreign_key_check` 与关键表行数。

## Open Questions

- `tracking_json` 是否保留旧列名不重命名（草案推荐重建时改名 `automation_state_json`，语义与 `TaskItem.automationState` 对齐）。
- `userId` 类型取 `string` 还是 `string | undefined`（草案取可选以对齐 Clowder；DB 回填后实际必填）。
- PR `automationState` 内部是否保留 SAT 平铺字段（草案：保留，UI/poller 迁移成本最低）。
- `entrustedWork.admission.receiptRef` 的 SAT 语义（F098 落地前必须定；建议 `task:receipt:entrusted:<sha256(idempotencyKey)>:1`）。
