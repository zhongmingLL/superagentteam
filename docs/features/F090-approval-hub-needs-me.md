---
feature_ids: [F090]
related_features: [F018, F022, F031, F056, F080, F088]
topics: [approval, needs-me, operator-decision, thread-first, hub, exact-return]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-11
updated: 2026-12-22
source_decision: "operator 2026-12-10/11 mission: 调研 Clowder F246/F310，设计并在 SAT 实现 F090；设计 gate 通过后再写产品代码"
---

# F090: Approval Hub / Needs Me — operator 决策收件箱

> **Runtime/A2A feature mandatory pre-read（强制）**：实现前先读
> `docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0007-a2a-runtime-chain.md`、
> `docs/architecture/0013-idempotency-key-map.md`、
> `docs/architecture/0016-turn-terminal-and-settlement-design.md`、
> F018/F075/F080/F088 现状。
> 本 feature 不得与 0007 的 thread-first / InvocationQueue / TurnExecution 契约冲突；
> 若冲突，先改 0007 或本设计，不在代码里另造语义。
>
> **状态：design gate（draft-for-review）。** 本文件只做调研、设计和验收定义；
> 未写产品代码。operator 确认方向、范围与 UI 形状后，才进入隔离 worktree 实现。
> Clowder 只读；不引入其包/数据/凭据；不照搬 task-first/custody/action lease。
>
> **基线。** SAT `origin/superagentteam-work` @ `fc39d202cece`；
> Clowder 只读 checkout @ `e30a5c6963a3`。
>
> **Architecture cell:** A2A runtime v1 — Thread / Message / Invocation（0005/0007）。
> **Map delta:** none — 新增 `domains/approvals` 与 Needs Me 读投影，复用现有
> Thread/Message/Queue/thread_read_state；不改 runtime 执行链、ownership map 或
> legacy 边界。
> **Why:** 审批是 thread-scoped producer 的决定状态；Needs Me 是它的全局读投影，
> 不是新 runtime、不是 Task 层、不是第二套注意力账本。

## 0. 结论先行

1. **v1 只接一个 producer：通用“agent 请求 operator 批准一个具体动作/方案”**
   （`producer_id = "approval.request"`）。不一次接 scheduler、thread proposal、
   hold、mention、runtime interaction。
2. **一个 Needs Me 页面**承载 operator 的待决定/已处理收件箱；Approval Hub 是它的
   approvals section，不另开第二份列表。后续 producer 往同一页面加 item kind。
3. **ApprovalCard 是 typed message extra，不是 approval rich block。**
   `messages.extra.approval = { v:1, approvalId }`；`kind:"approval"` 继续禁止。
4. **卡片消息是可见性 commit point。** approval 行 + ApprovalCard 消息在同一个
   SQLite 事务里创建；失败整体回滚，不留下 Hub-visible orphan。
5. **Needs Me 不建表。** unread 派生自现有 `thread_read_state.last_read_seq` 与
   `card_message_seq`；count 从 open approvals 查询。没有第二注意力 store。
6. **决定只由 operator 做。** approve/reject 走 browser session + CSRF；agent 工具面
   没有 decide，只有 request/read/withdraw。`accepted` 只代表决定事实，不代表副作用已执行。
7. **决定回执与决定同事务。** receipt system message 写入 source thread；随后
   best-effort 唤醒 requester agent。wake 失败不回滚决定，UI 如实显示“通知失败”。
8. **exact return 复用现有 `?message=` focus/highlight。** Needs Me → 审批卡 /
   触发原文 → source thread 精确消息；不做 thread 根部跳转。
9. **不建 TaskItem / custody / action lease / proposal 总表 / classic Clowder Hub 兼容。**
   这些都会让“审批收件箱”膨胀成第二套工作系统。

## 1. Why

SAT 已有 thread、message、invocation、queue、scheduler、hold 和消息回执。agent 能主动
推进工作，但 operator 的“待批准 / 待决定 / 需要我看”仍散在聊天里：

- agent 在 thread 里用自然语言问“要不要我执行 X？”，operator 没看到就永远停住；
- 没有统一入口，operator 需要逐 thread 翻；
- 没有一个可审计的“谁请求、为什么、批准了什么、什么时候、回执到哪”；
- 没有把“决定”和“副作用已执行”分开，容易把 approved 误读成 done；
- 如果每类 agent gate 各自做一套卡片，最后会变成多套审批状态。

F090 要补的是 operator 的注意力/决定面，不是新的执行引擎。

## 2. Current State / 现状基线

- `docs/reuse/approval-index.md`：approval-index **deferred / not-in-v1**；v1 没有
  approvals 表；审批走 operator/human 流程；`approval` rich block 明确禁止（F031）。
- `packages/superagentteam-daemon/src/api/routes/legacy.ts`：
  `/api/approval-hub/pending|settled` 返回诚实空读；`/api/approvals` 写操作 501。
- `packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts`：rich-block prompt
  明确告诉 agent “Never create approval or permission cards; use text and ask the
  operator instead.”
- `docs/reports/2026-10-31-clowder-hub-api-compat.md`：让 SAT approval 进入 classic
  Clowder Hub 需要 Clowder 侧注册/容错改动；不是 SAT native surface 的承诺。
- SAT 已有可复用的真相：
  - `Thread.createdBy` / `Thread.participants` / `Thread.projectPath`；
  - `messages` + `extra` + `reply_to` + `lifecycle`；
  - `thread_read_state`（operator per-thread read cursor）；
  - `invocation_queue` / `message_wake` / `QueueLedgerStore.enqueue`；
  - operator browser session + CSRF + origin allowlist；
  - `ChangeBus`（thread-scoped invalidation）；
  - `ThreadPage ?message=<id>` focus/highlight；
  - F088 message receipts / source pill / exact jump。

## What

v1 交付一条完整闭环：

- agent 侧：`superagentteam_request_approval` / `get_approval` / `withdraw_approval`；
- 数据：migration 017 `approval_requests` + typed message extras；
- thread：ApprovalCard 消息 + decision receipt 消息；
- Needs Me：owner-scoped 读投影 + `/api/needs-me` + `/api/needs-me/summary`；
- decision：`POST /api/approvals/:id/decision`（operator-only + CSRF + revision CAS +
  operationId 幂等）；
- wake：决定后 best-effort `message_wake` requester；`notify` 可补偿；
- Hub：`/needs-me` 页面 + badge + thread 内 ApprovalCard + exact return；
- 验证：unit/API/tool/fullstack E2E + Playwright 1440/390 + 真实页面证据。

不做：auto-execution、Task/custody/action lease、通用 question broker、approval rich
block、classic Hub 兼容、第二套注意力/决定 store。

## 3. User Journey

### Scope unit

**一条由 agent 发起、需要 operator 二进制决定（approve/reject）的具体动作/方案请求。**
不是 thread、不是 Task、不是一次 invocation、不是所有 unread。

### Primary Journey — agent 请求批准，operator 在 Needs Me 决定

1. agent 在 thread 中需要一个 operator 决定。它调用
   `superagentteam_request_approval`，提交稳定的 `subjectRef`、标题、为什么需要决定、
   批准后的影响、动作类型/风险、可选计划。
2. source thread 立即出现一张 **ApprovalCard**（不是普通气泡）：显示请求者、标题、
   “为什么需要我”、影响、风险、当前状态“待决定”。agent 不能批准自己的请求。
3. operator 在顶部/侧栏看到 **Needs Me** 计数。打开 Needs Me：
   - 默认“待决定”，按来源 thread 分组；
   - 每条显示标题、请求者、来源 thread、风险、年龄、未读点；
   - 空态明确说“现在没有需要你决定的事”；
   - 来源不可用显示“暂时读不到审批来源”，不显示 0。
4. operator 打开详情：看到完整 summary/impact/plan、请求者、source thread 链接、
   触发原文/审批卡 exact return，以及 Approve / Reject。
5. operator 批准或拒绝（拒绝必须写理由；批准可写备注）。请求带 `expectedRevision` +
   `operationId`；stale 时提示刷新，不静默覆盖。
6. 决定写入 approval 行 + 一张 system **decision receipt** 消息（同事务），
   出现在 source thread；随后 best-effort 唤醒 requester agent。
7. requester 下一次 turn 读到 receipt，自行判断是否执行；**批准不代表已执行**。
8. 如果 operator 一直不决定：到期后 approval 关闭为
   `closed_without_decision(expired)`；requester 下次读到过期回执。agent 也可以主动
   withdraw 自己的 open request。

### Supporting Journeys

- **跨 thread**：approval 的 source thread 可能不是 operator 当前打开的 thread。
  Needs Me 是全局的；点击“查看审批卡”/“查看原消息”精确跳到 source thread 的消息。
- **重复请求**：同一 requester 对同一 `subjectRef` 的 open request 去重，只保留一张卡；
  需要替换时显式 `supersedesApprovalId`，旧 request 关闭为 `superseded`。
- **多 tab / 手机**：revision CAS 防止重复决定；手机详情以全宽 sheet 呈现，决定按钮
  无需滚动即可到达，390px 不横向溢出。
- **来源不可用**：source thread 被删除或审批卡被删除时，approval 关闭为
  `closed_without_decision(source_unavailable)`，Needs Me 如实显示，不伪造决定。

### Non-goals

- 不把普通 `@operator` mention、hold、scheduler run、失败重试都塞进 Needs Me v1。
- 不做通用 question broker / elicitation；非审批问题继续留在 thread。
- 不做 auto-execution、action lease、TaskItem、custody、handoff。
- 不做多 operator / 会签 / 角色权限。
- 不做 push/email/IM 通知。
- 不做 classic Clowder Hub 兼容。
- 不做 materialization/effect tracking engine；v1 只记录决定。
- 不做 approval rich block。

## 4. Product Contract / Key Decisions

| # | 决定 | 理由 |
|---|---|---|
| KD-1 | v1 producer 只有 `approval.request` | 先把一条闭环做真；不要一次接所有来源 |
| KD-2 | Needs Me 是一个全局 inbox，Approval Hub 是它的 approvals section | 避免两个几乎相同的列表；未来 producer 加 item kind |
| KD-3 | operator 是唯一 decide 身份；agent 只能 request/read/withdraw | 与 Clowder approval-index 一致；防 self-approve |
| KD-4 | `approval_requests` 是 v1 producer 的 canonical store，不是 Hub 总表 | 未来 producer 自建 store + adapter，或显式 adopt 本 producer |
| KD-5 | 卡片消息 + approval 行同事务；卡片是 commit point | 防 Hub-visible orphan；复用 Clowder publication 语义 |
| KD-6 | `origin`（触发原文）与 `card`（审批卡）双锚 | 精确回溯；不用 thread 根部冒充原文 |
| KD-7 | unread 复用 `thread_read_state`；Needs Me 不建表 | 不造第二注意力账本 |
| KD-8 | 决定用 `revision` CAS + `operationId` 幂等 | 多 tab/重试/断线安全 |
| KD-9 | accepted ≠ executed；receipt 明确写“决定，不代表已执行” | 防假完成；v1 不做 effect engine |
| KD-10 | 决定后 best-effort wake requester；wake 失败不改决定 | 让批准的动作能继续，同时保持决定真相 |
| KD-11 | reject 必须写理由；approve 备注可选 | 让 requester 能学习；避免无信息拒绝 |
| KD-12 | 默认 7 天过期，最长 30 天；过期不自动 reject | 防 stale inbox 无限增长；过期是 closed_without_decision |
| KD-13 | 同 `(owner, requester, subjectRef)` 只允许一个 open；同 subjectRef 去重 | 防 agent 刷重复卡；显式 supersede 才替换 |
| KD-14 | 风险有 server floor：destructive/external→high，write→medium，read_only→low；agent 只能抬高不能压低 | 防低报风险 |
| KD-15 | v1 只做 worker credential 的 request/read/withdraw；不暴露 decide | 保持 operator-only 决策面 |
| KD-16 | 不做 classic Hub 兼容；native Hub 是目标 | 需要 Clowder 侧改动，超出本 feature |
| KD-17 | 卡片是 typed message extra，不是 rich block | 审批有独立状态机/权限/回执，不能混进展示块 |

## 5. 数据模型

### 5.1 Migration 017 — `approval_requests`

> **归属声明。** 这张表是 v1 `approval.request` producer 自己的 canonical decision
> store，不是“所有未来审批的中央表”。未来 producer 若自己的 store 已拥有决定真相，
> 必须实现自己的 `NeedsMeProducer` + decide route，不得默认写这张表。
> 只有显式 adopt `approval.request` 的 producer 才写这里。

```sql
CREATE TABLE approval_requests (
  approval_id TEXT PRIMARY KEY,
  producer_id TEXT NOT NULL CHECK (producer_id = 'approval.request'),
  owner_user_id TEXT NOT NULL,
  requester_agent_id TEXT NOT NULL,
  source_thread_id TEXT NOT NULL,
  source_message_id TEXT,
  source_turn_execution_id TEXT,
  card_message_id TEXT NOT NULL UNIQUE,
  card_message_seq INTEGER NOT NULL CHECK (card_message_seq > 0),
  request_tool_call_id TEXT NOT NULL UNIQUE,
  subject_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  impact TEXT NOT NULL,
  request_kind TEXT NOT NULL CHECK (request_kind IN ('action','plan')),
  action_kind TEXT NOT NULL CHECK (action_kind IN ('read_only','write','destructive','external')),
  risk TEXT NOT NULL CHECK (risk IN ('low','medium','high')),
  plan_md TEXT,
  target_refs_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(target_refs_json) AND json_type(target_refs_json) = 'array'),
  resolution TEXT NOT NULL CHECK (resolution IN ('open','accepted','rejected','closed_without_decision')),
  closed_reason TEXT CHECK (closed_reason IN ('expired','withdrawn','superseded','source_unavailable')),
  terminal_at INTEGER,
  terminal_by TEXT,
  decision_reason TEXT,
  decision_operation_id TEXT,
  receipt_message_id TEXT UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((resolution = 'open') = (terminal_at IS NULL)),
  CHECK ((resolution = 'closed_without_decision') = (closed_reason IS NOT NULL)),
  CHECK (resolution IN ('accepted','rejected') OR decision_operation_id IS NULL),
  CHECK (resolution != 'open' OR receipt_message_id IS NULL)
) STRICT;

CREATE UNIQUE INDEX approval_requests_open_subject
  ON approval_requests(owner_user_id, requester_agent_id, subject_ref)
  WHERE resolution = 'open';

CREATE UNIQUE INDEX approval_requests_decision_operation
  ON approval_requests(approval_id, decision_operation_id)
  WHERE decision_operation_id IS NOT NULL;

CREATE INDEX approval_requests_owner_open
  ON approval_requests(owner_user_id, resolution, created_at);

CREATE INDEX approval_requests_thread
  ON approval_requests(source_thread_id, created_at);

CREATE INDEX approval_requests_expiry
  ON approval_requests(expires_at)
  WHERE resolution = 'open';
```

`producer_id` v1 固定为 `approval.request`，是防“中央总表”漂移的机械护栏；未来若出现
第二个 adopt 该 producer 的来源，再显式放宽 CHECK 并补 owner contract。

### 5.2 State machine

```text
open --approve-----------------------------> accepted
open --reject------------------------------> rejected
open --withdraw (requester)----------------> closed_without_decision(closedReason=withdrawn)
open --expire------------------------------> closed_without_decision(closedReason=expired)
open --supersede (new request)-------------> closed_without_decision(closedReason=superseded)
open --source unavailable------------------> closed_without_decision(closedReason=source_unavailable)

terminal --any event-----------------------> 409 conflict
```

- `accepted` / `rejected` 是 operator 决定终态；`closed_without_decision` 是没有决定的关闭。
- 只有 `open` 可以转终态；终态不可重开。
- `source_unavailable` 不写 receipt（source thread 已不可用），只更新 approval 行。
- `expired` / `withdrawn` / `superseded` 写一张 **不唤醒** 的 receipt；requester 下次
  读 thread 时看到。

### 5.3 Message extras

```ts
interface ApprovalCardExtra {
  v: 1;
  approvalId: string;
}

interface ApprovalDecisionExtra {
  v: 1;
  approvalId: string;
  resolution: 'accepted' | 'rejected' | 'closed_without_decision';
  closedReason?: 'expired' | 'withdrawn' | 'superseded';
  reason?: string;
  terminalAt: number;
  terminalBy: string;
}
```

`StoredMessage.extra` 增加：

```ts
approval?: ApprovalCardExtra;
approvalDecision?: ApprovalDecisionExtra;
```

- ApprovalCard 消息：agent 作者，`content` 是 title + summary + impact 的人类可读文本，
  `extra.approval = { v:1, approvalId }`，`replyTo = sourceMessageId`（若有）。
  不 target 任何 agent（卡片对 thread 广播），operator 和 agent 都能在时间线看到。
- Decision receipt 消息：system 作者（`service: "approval"`），
  `replyTo = cardMessageId`，`extra.approvalDecision = {...}`。它是 thread-level
  system message：SAT 的 history 读路径没有 per-agent 可见性过滤，所以 thread 参与者都能
  看到；wake 由 queue 单独定向 requester，不靠 message visibility 实现。
- 卡片消息是 `approvalCardRef`；`sourceMessageId` 是触发原文。两者都进 DTO。

### 5.4 Invariants

1. `owner_user_id` 必须等于 source thread 的 `created_by`；`requester_agent_id`
   必须是 enabled agent 且是 thread participant。
2. `approval` 行与 card message 同事务创建；不存在只有一边的成功状态。
3. `card_message_id` 指向的 message 必须存在、未删除、`thread_id = source_thread_id`。
4. 同一 `(owner_user_id, requester_agent_id, subject_ref)` 最多一个 `open`。
5. `resolution = 'open'` iff `terminal_at IS NULL`。
6. `resolution = 'closed_without_decision'` iff `closed_reason IS NOT NULL`。
7. `decision_operation_id` 只出现在 accepted/rejected；同一 approval 内唯一。
8. `receipt_message_id` 对 accepted/rejected/withdrawn/expired/superseded 必须存在；
   `source_unavailable` 例外。
9. `revision` 每次状态变化单调 +1；decide/withdraw 必须带 exact revision。
10. `expires_at` 只约束 open；过期投影为 closed，不自动 reject。
11. 任何终态都不可回到 open；重复 terminal 事件返回 409/幂等 replay。
12. `title/summary/impact/plan_md/target_refs` 有界；payload JSON < 32KB；不含 secret。

## 6. Producer / Needs Me Projection Contract

### 6.1 v1 catalog

```ts
interface NeedsMeProducer {
  readonly producerId: string;
  listOpen(ownerUserId: string, now: number): Promise<NeedsMeItem[]>;
  countOpen(ownerUserId: string, now: number): Promise<{ open: number; unread: number }>;
  get(ownerUserId: string, approvalId: string, now: number): Promise<NeedsMeItem | null>;
}
```

v1 只有一个实现：`ApprovalNeedsMeProducer`，读 `approval_requests`。
`NeedsMeCatalog` 只是一个窄组合（数组 + 逐个读 + coverage），不是动态插件系统，
不暴露 MCP 管理面。

v1 `NeedsMeItem` 只有 `kind:'approval'`。未来 producer 若拥有自己的决定真相，必须
扩展 union 并带自己的 `actionRef` / decide route；Hub 只投影和导航，不代理它的业务
决定，也不把它的 item 写进 `approval_requests`。

### 6.2 进入条件（显式 eligibility）

只有满足全部条件的 approval 进入 Needs Me：

- `producer_id = 'approval.request'`；
- `resolution = 'open'` 且未过期；
- `owner_user_id = operator`；
- card message 仍存在；
- approval 是通过显式 `superagentteam_request_approval` 创建的。

`sweep`（启动 + 周期 + 每次 list/get/decide 前）会关闭来源不可用的 open approval；
counts 和 list 使用同一 eligibility（thread 未删除 + card message 存在 + 未过期），
所以不会出现“列表看不到但 badge 还计数”的幽灵项。

**不进入**：普通 `@operator` mention、agent 普通消息、hold、scheduler run、failure retry、
runtime question/elicitation。v1 不从正文推断“可能需要你”。

### 6.3 Dedupe / grouping

- 同 `(owner, requester, subjectRef)` open 去重；返回已有 item，`deduped: true`。
- 同 subjectRef 的显式 `supersedesApprovalId`：旧 item 关闭为 `superseded`，新 item
  创建；两张卡都在时间线保留。
- Needs Me 列表按 source thread 分组；组内按 risk 降序、createdAt 升序（老的先处理）；
  settled 历史按 terminalAt 降序。
- 不做跨 producer 的语义去重；v1 只有一个 producer。

### 6.4 Unread / seen

- `unread = card_message_seq > COALESCE(thread_read_state.last_read_seq, 0)`。
- `POST /api/needs-me/:approvalId/seen` 调 `threads.markRead(userId, threadId, cardSeq, now)`；
  只推进现有 read cursor，不写新表。
- 打开 source thread 时，现有的 ThreadPage `markRead` 会自然覆盖；Needs Me 列表本身
  不标 seen（列表展示不等于看过详情）。
- `counts.open` 是 open item 数；`counts.unread` 是 open 且 unread 的数。badge 显示 open，
  unread 用点表示。

### 6.5 Coverage / unavailable

- `coverage = { state: 'complete' }` 当唯一 producer 读成功。
- 读失败返回 503 `approval_source_unavailable`，**不返回空列表**。
- 未来多 producer：健康 producer 的 items 可返回，失败 producer 进
  `coverage.state='partial'` + `unavailableSources`；partial 时不给 exact total。
- exact counts 只在 complete 时标注为 exact。

## 7. Agent tool surface（worker credential）

新增三个 A2A tools（`A2A_V1_TOOL_NAMES` + `A2A_CREDENTIAL_TOOL_NAMES`）：

### 7.1 `superagentteam_request_approval`

```ts
{
  subjectRef: string;          // 1-200，稳定去重键；同一提案重试必须复用
  title: string;               // 1-200
  summary: string;             // 1-2000，回答“为什么需要我”
  impact: string;              // 1-2000，批准后会发生什么 / 不会发生什么
  requestKind: 'action' | 'plan'; // 批准的是一个具体动作，还是一个方案
  actionKind: 'read_only' | 'write' | 'destructive' | 'external';
  risk?: 'low' | 'medium' | 'high'; // server floor 只会抬高
  planMd?: string;             // 1-16000，可折叠详情
  targetRefs?: string[];       // 最多 20 个，每个 500
  expiresInMs?: number;        // 5min-30d，默认 7d
  supersedesApprovalId?: string; // 可选；替换同 subjectRef 的 open request
}
```

返回：

```ts
{
  approvalId: string;
  status: 'open';
  revision: number;
  cardMessageId: string;
  expiresAt: number;
  deduped: boolean;
}
```

行为：

- 在 caller 的 thread/turn 内创建；`source_message_id = turn.causal.triggerMessageId`；
  `source_turn_execution_id = credential.turnExecutionId`；
- requester 必须是 enabled agent + thread participant；thread 必须属于 credential 的
  owner 且未删除；
- 生成 `approvalId = appr_<uuid>`，card message id =
  `msg:approval-card:<approvalId>`；
- 先 append card message，再 insert approval 行；同事务；
- `request_tool_call_id = piExtToolCallId` 唯一，重放返回已有 approval；
- 同一 `request_tool_call_id` 若携带不同 `subjectRef` → 409
  `approval_operation_conflict`，不静默改绑；
- 同一 `(owner, requester, subjectRef)` open 去重，返回已有 + `deduped: true`；
- 风险 floor：`read_only→low`，`write→medium`，`destructive/external→high`；
- secret 检测命中返回 `approval_secret_detected`，提示用名称而非值；
- 超 cap 返回 `approval_capacity`（每 thread 50 open，每 requester/thread 10 open）；
- 不 enqueue、不 wake（当前 turn 还在跑）。

### 7.2 `superagentteam_get_approval`

```ts
{ approvalId?: string; subjectRef?: string } // 二选一
```

返回 approval DTO（含 resolution/closedReason/reason/receiptMessageId/revision）。
只允许读 caller 所在 thread、同一 owner 的 approval。用于 wake 后确认状态，防止
盲目执行 stale 决定。

### 7.3 `superagentteam_withdraw_approval`

```ts
{ approvalId: string; expectedRevision: number }
```

只有 requester 本人、open 状态可 withdraw；关闭为
`closed_without_decision(closedReason=withdrawn)`；写不唤醒 receipt；返回更新后的 DTO。
不是 operator decide；operator 没有 withdraw tool。

### 7.4 工具面边界

- 没有 `approve_approval` / `reject_approval` / `decide_approval` agent tool。
- rich-block prompt 的“Never create approval or permission cards”改成
  “Use `superagentteam_request_approval` for a real operator decision; never fabricate
  approval cards with rich blocks.”
- tool description 明确：approval 不是 Task、不转移球权、批准不代表执行。

## 8. Browser API

所有 browser routes 走现有 `authenticate`（session + origin allowlist）与 CSRF
（写操作）。

### 8.1 `GET /api/needs-me`

Query: `limit` (1-100, default 50), `cursor`, `includeSettled` (default false),
`threadId` (optional filter)。

响应：

```ts
{
  items: NeedsMeItem[];
  counts: { open: number; unread: number; settled: number };
  coverage: { state: 'complete' | 'partial'; unavailableSources: string[] };
  nextCursor: string | null;
}
```

`NeedsMeItem`：

```ts
{
  kind: 'approval';
  approvalId: string;
  producerId: 'approval.request';
  requester: { agentId: string; displayName?: string };
  source: { threadId: string; threadTitle: string | null; messageId: string | null };
  card: { messageId: string; seq: number };
  title: string;
  summary: string;
  impact: string;
  requestKind: 'action' | 'plan';
  actionKind: 'read_only' | 'write' | 'destructive' | 'external';
  risk: 'low' | 'medium' | 'high';
  resolution: 'open' | 'accepted' | 'rejected' | 'closed_without_decision';
  closedReason?: 'expired' | 'withdrawn' | 'superseded' | 'source_unavailable';
  terminalAt?: number;
  terminalBy?: string;
  decisionReason?: string;
  unread: boolean;
  revision: number;
  createdAt: number;
  expiresAt?: number;
  navigation: { threadId: string; messageId: string; originMessageId?: string };
}
```

- `navigation.messageId` = card message ID；`originMessageId` = source message（若有）。
- owner-scoped：只返回 `owner_user_id = session.userId` 的 items。
- 读失败 503 `approval_source_unavailable`，不返回 `items: []`。

### 8.2 `GET /api/needs-me/summary`

轻量 badge：`{ open, unread, settled, coverage }`。v1 Web 用 15s polling；
thread 内卡片用现有 `messages` change topic 刷新。

### 8.3 `POST /api/needs-me/:approvalId/seen`

CSRF；owner-scoped；把 `thread_read_state` 推进到 `card_message_seq`。
返回 `{ approvalId, unread: false }`。不改变 decision 状态。

### 8.4 `GET /api/approvals/:approvalId`

返回完整 DTO + `navigation` + `cardMessage`/`receiptMessage` 的 bounded 状态。
用于 Needs Me 详情和 thread 卡片 join。

### 8.5 `GET /api/approvals?threadId=...&includeSettled=...`

ThreadPage 用：返回该 thread 的 approvals（open + 最近 settled），供 ApprovalCard
按 `extra.approval.approvalId` join。默认 limit 100。

### 8.6 `POST /api/approvals/:approvalId/decision`

```ts
{
  decision: 'accepted' | 'rejected';
  reason?: string;            // reject 必填；approve 可选；<=2000
  expectedRevision: number;
  operationId: string;        // 客户端每次决定生成；重试复用
}
```

响应：

```ts
{
  approval: NeedsMeItem;      // resolution/terminalAt/terminalBy/reason/revision
  receiptMessageId: string;
  wake: { state: 'enqueued'; queueEntryId: string }
      | { state: 'skipped'; reason: string };
}
```

- operator-only：session owner + CSRF；agent identity headers 被现有
  `hasForbiddenIdentityHeaders` 拒绝。
- `expectedRevision` 不匹配 → 409 `approval_stale`。
- 已终态 → 409 `approval_already_terminal`（同 operationId + 同 payload 走幂等 replay）。
- 过期 → 先持久化 expired，返回 409 `approval_expired`。
- 同 operationId 不同 decision/reason → 409 `approval_operation_conflict`。
- reject 无 reason → 422 `approval_reason_required`。
- source thread/card 不可用 → 关闭 `source_unavailable`，409 `approval_source_unavailable`。

### 8.7 `POST /api/approvals/:approvalId/notify`

仅 accepted/rejected 的已决定 item；重试把 receipt message 通过 `message_wake`
入队（幂等按 receiptMessageId 检查）。返回 `{ wake }`。不改变决定。
用于决定成功但 wake 失败（queue full / agent disabled）的显式补偿。

### 8.8 Legacy 路由

- classic Hub 的 `/api/approval-hub/pending|settled` **保持诚实空读/disabled**；
  不把 native approvals 伪装成 classic item，避免 classic Hub 因 shape/authority 不同
  而误渲染。native Hub 只走 `/api/needs-me` 与 `/api/approvals`。
- 新 approvals routes 在 `browser.ts` 中注册在 `legacyRoutes` 之前，先处理
  `/api/approvals`；`legacy.ts` 的 `LEGACY_WRITE_PREFIXES` 保留 `/api/approvals`
  作为未匹配路径的兜底 501。这比“移除前缀”更安全：已知 native 路径由新 route 命中，
  未知/不支持的方法仍诚实 501。
- classic Hub 的 producer 注册/UI 兼容不做；文档明确。

## 9. Decision / Receipt / Wake 语义

### 9.1 决定事务

`ApprovalService.decide()` 在一个 SQLite 事务内：

1. `sweep` 已在事务前关闭来源不可用/过期；事务内读 approval + thread + card message，
   owner/thread/deleted 检查；
2. 事务内若行已不是 open：返回 expired/terminal typed error；
3. 校验 `expectedRevision`、decision、reason、operationId；
4. CAS 更新 approval 行：resolution/terminal_at/terminal_by/decision_reason/
   decision_operation_id/receipt_message_id/revision+1；
5. append receipt system message（deterministic ID
   `msg:approval-receipt:<approvalId>:<resolution>`）；
6. commit。

事务外：

7. best-effort `queue.enqueue` 一条 `message_wake` 给 requester；检查
   `queue.getBySource(threadId, receiptMessageId, 1)` 防重；
8. 失败返回 `wake: skipped`，决定已提交，不回滚；
9. `ChangeBus.publish(threadId, ['messages','thread'])` + 全局 needs-me 轮询自然刷新。

### 9.2 Receipt 文案（必须区分决定与执行）

- accepted：
  `审批结果：已批准「<title>」。这只是 operator 的决定，不代表动作已执行；请 requester 自行核对后执行。`
- rejected：
  `审批结果：已拒绝「<title>」。拒绝理由：<reason>`
- expired：
  `审批已关闭：「<title>」（已过期，未作出决定）。`
- withdrawn：
  `审批已撤回：「<title>」（requester 主动撤回）。`
- superseded：
  `审批已关闭：「<title>」（已被新的请求替代）。`

receipt 带 `extra.approvalDecision`，UI 渲染为 system notice，不显示 Approve/Reject。

### 9.3 Idempotency / recovery

- request：`request_tool_call_id` 唯一；重放返回已有 approval；card message ID 确定性。
- decide：`(approval_id, decision_operation_id)` 唯一；同 operation + 同 payload 返回
  已有 decision + receipt；同 operation + 不同 payload 409。
- receipt：deterministic message ID；`append` 幂等；重复决定不会写第二张回执。
- withdraw：`piExtToolCallId` 幂等；同 revision 重复 withdraw 返回已有终态。
- crash：
  - 事务内崩溃 → 全部回滚；
  - 事务后、wake 前崩溃 → 决定 + receipt 已持久化，重试决定走 replay；notify 可补 wake；
  - 事务后、响应丢失 → 客户端用同 operationId 重试，拿到同一结果。
- sweep：启动 + 周期 + 每次 list/get/decide 前执行 `sweep(now)`；它同时检查
  `expiresAt` 和 source 可用性。来源不可用 → `source_unavailable`（无 receipt）；
  已过期 → `expired` + 不唤醒 receipt；投影/store 查询也按同一 eligibility 过滤。

### 9.4 No self-approve

- agent tool surface 没有 decide。
- browser decision route 要求 operator session + CSRF；`hasForbiddenIdentityHeaders`
  拒绝 agent/callback identity headers。
- service 层 `ApprovalDecider` 只接受 `{ kind: 'operator'; userId }`；测试覆盖
  “agent credential 不能 decide”。

### 9.5 事后撤销的边界

v1 的 “revoke” 只指 **requester 撤回 open request**（withdraw）。`accepted` /
`rejected` 是终态，不支持 operator 事后撤销已作出的决定：

- 批准后、执行前的停止仍走现有 thread message / agent cancel 机制；
- 如果 requester 已经执行，approval 也不声称副作用被回滚；
- 需要“决定后撤销”时另立 feature，先设计 effect/rollback 语义，不在 v1 偷加。

## 10. Hub UI

### 10.1 入口与路由

- `App.tsx` 新增 `/needs-me` route（AppShell 内）。
- AppShell 顶栏/侧栏新增 `Needs Me` 入口 + count badge（v1 15s polling summary；
  进入页面/窗口 focus 时立即刷新）；移动端 `ThreadSidebar` 抽屉导航同样提供
  `Needs Me` 入口 + count badge。
- `/needs-me?approval=<id>` 可直接选中某条 detail（Needs Me 内部跳转用）。
- ThreadPage 的 ApprovalCard “Open in Needs Me” → `/needs-me?approval=<id>`。

### 10.2 Needs Me 页面

**Desktop（>= 1024px）**

- 左列：标题 + counts + “待决定 / 已处理”切换 + 按 source thread 分组的列表。
- 右列：detail panel（选中项）；未选中显示引导空态。
- 列表行：风险 chip、标题、requester、thread title、age、unread dot、状态。
- 详情：标题、为什么需要我、影响、请求类型（动作/方案）、动作类型/风险、计划（折叠）、requester/source
  exact links、Approve/Reject + reason、decision history。
- 决定后：detail 原地更新为结果，列表项移到“已处理”；不整页刷新。

**Mobile（<= 600px）**

- 列表全宽；点击 item 打开全屏 detail sheet。
- detail 底部 sticky decision bar；Approve/Reject 无需滚动即可到达。
- 390px 无横向溢出；长标题/路径换行；计划折叠。
- Esc/返回关闭 sheet；焦点回到列表项。

**空态 / 错误态**

- 空态：`现在没有需要你决定的事` + `当 agent 需要你批准一个具体动作或方案时，会出现在这里。`
- 读失败：`暂时读不到审批来源` + retry；不显示 0。
- stale：`这条审批已变化，已刷新`；按钮用新 revision。
- 已过期/已撤回/来源不可用：状态 chip + 说明；无决定按钮。

### 10.3 ApprovalCard（thread 内）

- 触发：message 有 `extra.approval`。
- 替换普通气泡 body，保留 sender/time 头部；卡片有明显边框/左侧 accent 和
  `待批准` / `已批准` / `已拒绝` 标签。
- 内容：标题、为什么需要我（摘要，默认 3 行可展开）、影响、请求类型/风险/动作类型、
  requester、状态、`查看审批卡` / `在原 thread 打开`。
- open + operator：Approve / Reject 按钮；点击打开确认 popover/sheet（拒绝必须填理由）。
- terminal：状态 + 理由（若有）+ `查看回执`（跳到 receipt message）。
- 如果审批数据未加载：显示 message content + `打开 Needs Me` fallback；不显示可点的
  决定按钮。
- 卡片与普通消息的视觉区分：不显示普通 agent 气泡背景；使用 `st-approval-card` 容器。

### 10.4 Decision receipt message

- system notice 样式，区别于普通 system badge：`审批结果：已批准/已拒绝` + title +
  reason（若有）+ `查看审批卡`。
- 不显示 Approve/Reject；不显示“已执行”。
- 如果 receipt 在 thread 中，卡片与 receipt 互相可跳。

### 10.5 Exact return

- Needs Me detail “查看审批卡” → `/thread/<threadId>?message=<cardMessageId>`。
- “查看触发原文” → `/thread/<threadId>?message=<sourceMessageId>`（若有）。
- 复用 ThreadPage 现有 `?message=` focus + highlight；不新写滚动逻辑。
- 如果 source thread 已被删除：按钮禁用 + “来源 thread 已删除”。

### 10.6 视觉与文案原则（F305 pattern）

- 首屏只回答：发生了什么、为什么需要我、唯一当前决定、批准/拒绝后会怎样。
- 系统建议/默认值：v1 没有自动建议；用风险 chip + “批准不会自动执行”作为默认认知。
- 工程细节（approvalId、turnExecutionId、payload JSON）默认折叠在“详情”。
- 文案用用户语言：不把 `producer`、`resolution`、`revision`、`ActionKind` 暴露在主视图。
- 不用纯颜色表达风险；风险 chip 带文字。

## 11. Security & Data Safety

- **Auth**：browser session + CSRF + origin allowlist；decision 不接受 agent identity
  headers；agent tools 走 invocation credential，绑定 thread/user/agent/turn。
- **Owner scoping**：所有 browser 读写按 `session.userId`；approval.owner_user_id 必须
  等于 thread.created_by；跨 user 一律 403/404。
- **No secret**：title/summary/impact/planMd 做高置信 secret 检测（`sk-`、`ghp_`、
  `-----BEGIN ... PRIVATE KEY-----`、`Bearer ...` 等）；命中拒绝并提示引用名称。
- **Bounds**：title 200 / summary 2000 / impact 2000 / plan 16000 / refs 20×500 /
  payload 32KB / reason 2000；超限 422。
- **XSS**：Markdown 走现有 renderer；不启用 raw HTML；targetRefs 作为纯文本渲染，
  不自动变成可点击 URL。
- **Spam**：每 thread 50 open、每 requester/thread 10 open；subjectRef 去重。
- **No auto-execution**：decision route 只写决定 + receipt；不调用任何业务副作用。
- **No legacy**：不 import `legacy/task-first`，不读写 legacy task/custody/approval 表。
- **Audit**：approval 行 + card/receipt messages + operationId/turnExecutionId 构成审计链；
  不另建 audit store。
- **Data isolation**：本地 daemon SQLite；不接生产用户数据；E2E 用隔离 stack。

## 12. Implementation Plan

### Phase 1 — Backend truth（approval store + decision）

改动位置：

- `packages/superagentteam-shared/src/types/approval.ts`（DTO、state、bounds）
- `packages/superagentteam-daemon/src/infrastructure/db/migrations/017-approvals.ts`
- `packages/superagentteam-daemon/src/infrastructure/db/migrations/index.ts`
- `packages/superagentteam-daemon/src/domains/approvals/{store,service,errors,expiry}.ts`
- `packages/superagentteam-daemon/test/f090-approval-store.test.ts`
- `packages/superagentteam-daemon/test/f090-approval-service.test.ts`

工作：

- migration + store CRUD + partial unique indexes；
- request（dedupe/supersede/risk floor/secret guard/caps）；
- decide（CAS/idempotency/expiry/withdraw）；
- receipt message append + deterministic ID；
- state machine/invariants/expiry tests。

验证：

- `npm --workspace @superagentteam/daemon test -- f090-approval-store`
- `npm --workspace @superagentteam/daemon test -- f090-approval-service`
- `npm run check:ts-imports`

### Phase 2 — Agent tools + card message + wake

改动位置：

- `packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts`
- `packages/superagentteam-daemon/src/domains/a2a/tools/tool-service.ts`
- `packages/superagentteam-daemon/src/domains/a2a/tools/control.ts`
- `packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts`
- `packages/superagentteam-daemon/src/domains/rich-blocks/tool-surface.ts`
- `packages/superagentteam-daemon/src/app/a2a-runtime.ts`
- `packages/superagentteam-daemon/test/f090-approval-tool.test.ts`
- `packages/superagentteam-daemon/test/f090-approval-wake.test.ts`

工作：

- request/get/withdraw tool specs + credential allowlist + control dispatch；
- ApprovalCard message + `extra.approval`；
- receipt message + `extra.approvalDecision`；
- best-effort `message_wake` + notify retry；
- prompt guideline 更新；
- tool replay/forbidden/cap/secret tests。

验证：

- `npm --workspace @superagentteam/daemon test -- f090-approval-tool`
- `npm --workspace @superagentteam/daemon test -- f090-approval-wake`
- 真实 pi worker E2E（一个 agent 请求 → operator 决定 → agent 收到 wake）。

### Phase 3 — Needs Me API + Hub UI + thread card

改动位置：

- `packages/superagentteam-daemon/src/domains/approvals/needs-me.ts`
- `packages/superagentteam-daemon/src/api/routes/approvals.ts`
- `packages/superagentteam-daemon/src/api/routes/needs-me.ts`
- `packages/superagentteam-daemon/src/api/browser.ts`
- `packages/superagentteam-daemon/src/api/routes/legacy.ts`
- `packages/superagentteam-daemon/test/f090-approval-api.test.ts`
- `packages/superagentteam-web/src/domains/approvals/{api,store}.ts`
- `packages/superagentteam-web/src/app/NeedsMePage.tsx`
- `packages/superagentteam-web/src/components/approvals/{NeedsMeList,NeedsMeDetail,NeedsMeButton,ApprovalCard}.tsx`
- `packages/superagentteam-web/src/components/chat/MessageList.tsx`
- `packages/superagentteam-web/src/components/layout/AppShell.tsx`
- `packages/superagentteam-web/src/App.tsx`
- `packages/superagentteam-web/test/needs-me.test.tsx`
- `packages/superagentteam-web/test/approval-card.test.tsx`

工作：

- list/summary/seen/get/thread list/decision/notify；
- owner scoping/coverage/503/stale/terminal errors；
- Needs Me page/list/detail/empty/error/mobile；
- ApprovalCard + receipt rendering + exact return；
- badge polling + change topic refresh；
- legacy route removal/alias。

验证：

- `npm --workspace @superagentteam/daemon test -- f090-approval-api`
- `npm --workspace @superagentteam/web test`
- `npm --workspace @superagentteam/web run typecheck`

### Phase 4 — E2E + real page + docs

改动位置：

- `packages/superagentteam-web/e2e/tests/f090-needs-me.spec.ts`
- `packages/superagentteam-daemon/test/f090-approval-fullstack.test.ts`
- `docs/design/F090/`（1440/390 截图）
- `BACKLOG.md` status 更新
- `docs/reuse/approval-index.md` / `docs/reuse/REUSE-MATRIX.md` 状态更新

工作：

- 全栈：agent request → Needs Me → operator decision → receipt → wake；
- Playwright：桌面/手机审批列表、详情、approve/reject、exact return、空态/错误态；
- 真实页面证据（默认 + 窄屏）；
- 文档/backlog/reuse 真相同步。

验证：

- `npm --workspace @superagentteam/web run e2e -- f090-needs-me`
- `NODE_ENV=development ./test.sh`
- `npm run check`

## 13. Acceptance Criteria

- [x] AC-1：`superagentteam_request_approval` 在一个事务内创建 approval 行 + ApprovalCard
      消息；卡片带 `extra.approval`；不产生 approval rich block。
- [x] AC-2：同 `(owner, requester, subjectRef)` 只保留一个 open；重复请求返回已有 +
      `deduped: true`；显式 supersede 关闭旧 request。
- [x] AC-3：Needs Me 返回 owner-scoped open approvals + counts + coverage；unread 派生自
      `thread_read_state`；不新增 attention 表。
- [x] AC-4：读失败返回 503，不返回空列表；partial coverage 不给 exact total（未来多
      producer）。v1 单 producer 已测 503；partial coverage 只冻结 DTO/接口契约。
- [x] AC-5：operator approve/reject 必须带 session + CSRF + `expectedRevision` +
      `operationId`；agent 不能 decide；self-approve 不存在。
- [x] AC-6：reject 无 reason 返回 422；stale revision 返回 409；重复 operation 幂等；
      不同 payload 同 operation 409。
- [x] AC-7：决定 + receipt system message 同事务；receipt 明确写“决定，不代表已执行”；
      receipt deterministic ID；重复决定不写第二张回执。
- [x] AC-8：决定后 best-effort wake requester；wake 失败不回滚决定，UI 如实显示；
      notify 可补偿。
- [x] AC-9：expiry/withdraw/supersede/source_unavailable 都归一为
      `closed_without_decision` + closedReason；终态不可重开。
- [x] AC-10：Needs Me 页面有桌面列表+详情、手机 sheet、空态、错误态、计数 badge；
      390px 无横向溢出。
- [x] AC-11：ApprovalCard 与普通消息视觉区分；open 时 operator 可 Approve/Reject；
      terminal 显示状态/理由/回执；agent 视角没有决定按钮。
- [x] AC-12：exact return 使用 `?message=` 精确滚动/高亮审批卡或触发原文；不跳 thread 根部。
- [x] AC-13：secret 检测/大小限制/owner scoping/CSRF/forbidden identity headers 均有测试。
- [x] AC-14：不 import legacy task-first；不创建 Task/custody/action lease；不写 legacy
      approval 表。
- [x] AC-15：unit/API/tool/fullstack E2E + Playwright 1440/390 + 真实页面证据全绿；
      docs/BACKLOG/reuse 真相同步。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented `packages/superagentteam-daemon/test/f090-approval-fullstack.test.ts` —
  真实 worker/agent 调用 `superagentteam_request_approval`，operator API decide，
  断言 receipt message + wake + agent 下一 turn 读到 receipt（`APPROVAL_WAKE_ACK`）。
- U: implemented `packages/superagentteam-web/e2e/tests/f090-needs-me.spec.ts` +
  `packages/superagentteam-web/test/approval-card.test.tsx` +
  `packages/superagentteam-web/test/needs-me-page.test.tsx` +
  `packages/superagentteam-web/test/thread-sidebar.test.tsx` — 真实 thread/Needs Me 页面；
  approve、exact return、空态、页面壳与 tabs 一致性、移动抽屉入口；1440/390 截图在
  `docs/design/F090/`。
- P: n/a — isolated temp stack + mock Anthropic provider；没有外部 provider / 发布路径。

> U 层在“用户能在 Hub 看见/操作”时必填；`n/a` 必须写 reason。
> 机器门禁见 `scripts/superagentteam/check-e2e-trigger.mjs`。

### Local verification（2026-12-11）

- `npm --workspace @superagentteam/daemon test`：121 files passed / 4 skipped；
  771 tests passed / 5 skipped。
- `npm --workspace @superagentteam/web test`：57 files / 324 tests passed。
- `npm --workspace @superagentteam/web run e2e -- f090-needs-me`：1/1 passed；
  screenshots `docs/design/F090/f090-needs-me-1440.png` / `f090-needs-me-390.png` /
  `f090-approval-card-1440.png`。
- `npm --workspace @superagentteam/daemon run build`、
  `npm --workspace @superagentteam/web run build`、`NODE_ENV=development npm run build:offline`：pass。
- `npm run check:ts-imports`、`node scripts/superagentteam/check-legacy-boundary.mjs`、
  `node scripts/superagentteam/check-doc-index.mjs`、`git diff --check`：pass。
- 未跑：root full `npm run check` / 独立 review / merge。当前是本地实现证据，不是
  merged/live/accepted 声明。

### Post-merge record（2026-12-11）

- PR #456 merged `df0eb182b08e02a9c7750a6c073abd06c77b7fb1` into
  `superagentteam-work`；merge head `ccb4776a5`。
- CI 全绿：changes / verify / tests / build-check-test / e2e-browser /
  mcp-conformance / supply-chain。
- Post-merge baseline：`origin/superagentteam-work` @ `df0eb182b`。本 feature 未部署到
  runtime 3005/3014；live acceptance 仍未声明。
- 状态：implemented/merged；下一步是 operator 真机验收与 live 记录（如需）。

### Review findings（砚砚 pre-review, 2026-12-11）

- **R1（P3）已修**：§8.8 改为“新 routes 前置 + legacy 兜底”，与实现一致。
- **F1/F2（P2）已修**：`expireDue` 扩为 `sweep`，启动 + 周期 + list/get/decide 前同时
  检查 expiry 与 source；card/thread 不可用关闭为 `source_unavailable`（无 receipt）。
  counts/list 使用同一 eligibility（thread 未删除 + card message 存在），测试覆盖删卡/
  删 thread / supersede source_unavailable。
- **F3（P3）按 (a) 修文档**：receipt 是 thread-level system message；SAT 当前没有
  per-agent history 过滤，不声称“其他 agent 看不到”。wake 仍由 queue 定向 requester。
- **F4（P3）已补**：`supersedesApprovalId` 显式校验 owner/requester/subjectRef/open；
  跨 subject/他人/终态 → typed error；UNIQUE 冲突映射为 dedupe/ replay，不 500。
- 小项：decision route 在 legacy route 之前（API 测试覆盖）；`terminal_by` 系统值统一为
  `system:approval`；`counts.settled` 无界增长 v1 接受。

## 15. Dependencies

- F018 thread-first runtime（Thread/Message/Invocation/Queue）— 必须已合并。
- F022 `thread_read_state` — unread 派生。
- F031/F056 message extra + rich block 禁止 approval — 复用边界。
- F080 `?message=` focus/highlight — exact return。
- F088 message receipts / system notice 渲染 — 视觉与跳转参考。
- F086/F087 — 未来 producer（scheduler/hold），v1 不接。
- `QueueLedgerStore.enqueue` + `message_wake` — wake/notify。
- `ChangeBus` — thread 内卡片刷新；全局 badge v1 用 polling。

## 16. Risks

| 风险 | 等级 | 处置 |
|---|---|---|
| 审批膨胀成第二套 Task/工作系统 | P1 | 只做二进制 operator decision；不建 Task/lease/custody；文档/测试守边界 |
| Needs Me 变成 unread 克隆 | P1 | 只收显式 approval request；mention/hold/scheduler 不进 v1 |
| agent 刷审批 / 重复卡 | P2 | subjectRef 去重 + open caps + request tool idempotency |
| 批准后动作停摆 | P2 | receipt 持久化 + best-effort wake + notify 补偿 |
| 多 tab 重复决定 | P2 | revision CAS + operationId 幂等 |
| secret 进入 approval payload | P1 | secret 检测 + 拒绝 + 文案提示 |
| stale/不可用来源 | P2 | coverage 503、source_unavailable 关闭、UI 如实显示 |
| 卡片消息/row 不一致 | P1 | 同事务 + deterministic IDs + recovery tests |
| 过度设计 producer 框架 | P3 | 只定义窄接口 + 一个实现；不做动态 registry |
| classic Hub 误判兼容 | P3 | 文档明确 native surface；legacy 空读/alias 说明 |

## 17. Design Gate Decision Packet（operator review）

> 只列价值/体验取舍；技术实现细节已按 §4–§12 自决。
> 确认方式：回复“按推荐”或“改 D1/D2/D3 …”。

> **Operator decision 2026-12-11：全部按推荐推进。**
> D1 一个 Needs Me 页面（Approval Hub 作为 section）；D2 决定后 best-effort wake；
> D3 v1 只收显式 approval request；D4–D6 默认。mention / hold / scheduler 与独立
> Approval Hub 页面记入下方 Deferred，不进 v1 实现。

### 需要你拍板的 3 个核心题

#### D1. v1 的入口形状：一个 Needs Me 页面，还是 Approval Hub + Needs Me 两个页面？

- **推荐**：一个 Needs Me 页面；Approval Hub 作为其中的 approvals section
  （待决定 / 已处理）。
- **为什么**：v1 只有 approvals 一个 producer。两个页面会出现两份几乎相同的列表和
  计数，operator 还要判断“该看哪个”。一个页面先把“所有需要我决定的事”做成单一入口。
- **代价**：Approval Hub 作为独立品牌/入口的辨识度弱一些；未来 producer 多了以后，
  单页可能变长。
- **可逆性**：高。Needs Me 是读投影，拆成两个页面不需要数据迁移。
- **不选推荐**：可以先做两个页面，但 v1 的计数/去重/空态要维护两份，后续合并成本更高。

#### D2. 决定之后：best-effort 唤醒 requester agent，还是只写 receipt？

- **推荐**：best-effort 唤醒；receipt 持久化，wake 失败不回滚决定。
- **为什么**：SAT 是 turn-based；agent 提出审批后 turn 已结束。只写 receipt 而不唤醒，
  批准的动作可能一直停到 operator 下一次发消息。唤醒是“让 agent 读到决定”，不是自动执行。
- **代价**：可能多一次 agent turn；queue full / agent disabled 时要显示“通知失败”，
  并提供 notify 重试。
- **可逆性**：中。可以加开关/改为 receipt-only；不改决定真相。
- **不选推荐**：审批闭环在“批准后”断开，operator 需要手动回 thread 催一次。

#### D3. v1 的 Needs Me 来源：只收显式 approval request，还是同时收 mention/hold/scheduler？

- **推荐**：只收显式 approval request。
- **为什么**：先把“请求 → 决定 → 回执 → 唤醒”一条闭环做真；从正文推断 mention/hold
  会把 Needs Me 变成 unread 克隆，也会把不同 producer 的语义混在一起。
- **代价**：v1 的 Needs Me 不是“所有需要我看的事”，mention/hold 仍在 thread 里；
  operator 可能觉得覆盖不全。
- **可逆性**：高。后续加 producer 是 additive；不影响 approval 数据和 API。
- **不选推荐**：v1 范围更大，需要同时定义 mention/hold 的 eligibility 和 exact return，
  设计和测试成本明显上升。

### 默认项（不改也按推荐走）

| # | 默认 | 理由 | 可逆性 |
|---|---|---|---|
| D4 | reject 必填理由；approve 备注可选 | 让 requester 能学习；拒绝是负反馈，最需要解释 | 高（校验/文案） |
| D5 | thread 内 ApprovalCard 支持内联 Approve/Reject，带确认步骤 | 就近决定，少一次跳转；确认步骤防误点 | 高（UI） |
| D6 | 默认 7 天过期，最长 30 天；过期 = closed_without_decision，不自动 reject | 防 stale inbox 无限增长；过期不是拒绝 | 高（配置/文案） |

### 已自决（不需要你拍板）

- 不自动执行；批准只记录决定。
- 不建 Task/custody/action lease/第二套注意力/决定 store。
- operator 唯一 decide；agent 只能 request/read/withdraw。
- CSRF + owner scoping + revision CAS + operationId 幂等。
- 双锚 exact return；不跳 thread 根部。
- 不做 approval rich block；不做 classic Hub 兼容。
- `accepted` 是终态，不支持事后撤销；停止执行走 thread message / 现有 cancel。

### 决定结果（2026-12-11）

- D1：一个 Needs Me 页面；Approval Hub 作为其中的 approvals section。
  独立 Approval Hub 页面 deferred。
- D2：决定 + receipt 持久化后，best-effort 唤醒 requester；wake 失败不回滚决定，
  提供 `notify` 补偿。
- D3：v1 Needs Me 只收显式 `approval.request`；mention / hold / scheduler 不接。
- D4–D6：reject 必填理由；thread card 内联决定；默认 7 天、最长 30 天过期。
- 进入 Phase 1–4 实现；设计稿状态改为 `in-progress`。

### Deferred（遗留，非 v1）

| # | 遗留项 | 为什么现在不做 | 下一步触发条件 |
|---|---|---|---|
| L1 | mention producer（`@operator` 注意力） | 它不是 binary approval；需要定义 `viewed/replied/ignored` 与 exact reply 判定，避免把 Needs Me 变成 unread 克隆 | v1 approval 闭环稳定后，作为 additive producer；复用 messages + thread_read_state |
| L2 | hold attention/exception | hold 是 agent 自等待租约，不是审批；每个 active hold 进 inbox 会造成 CI/build 噪音 | 只考虑“stuck/expired/needs human”异常通知，仍不做 approve/reject |
| L3 | scheduler proposal（agent 创建/暂停/删除 schedule） | SAT scheduler 目前 operator-only；需要 agent 提案入口 + proposal store + materialization/effect proof | 出现真实“agent 想创建定时任务”需求时另立 feature |
| L4 | 独立 Approval Hub 页面 | v1 只有 approvals 一个 producer；独立页面会与 Needs Me 重复列表/计数 | producer 数 ≥ 3 或 operator 明确要分页时再拆；读投影无数据迁移 |
| L5 | post-accept revoke / effect tracking | accepted 是终态；事后撤销/回滚需要 effect/rollback 语义，v1 不做 | 出现“批准后要撤回/确认执行结果”的真实需求时另立 feature |

## 18. Open Questions / Non-goals

### Open Questions

- 是否为 operator 提供“dismiss without decision”？v1 不做；拒绝/过期覆盖。
- 是否把 approval 结果通知到 thread 之外（IM/email）？v1 不做。
- 是否给 Needs Me 加“忽略/稍后”presentation partition？v1 不做；避免第二注意力状态。
- 是否把 `targetRefs` 做成可点击文件/PR 链接？v1 纯文本，防 phishing/XSS；后续按类型白名单。
- 是否为 approval 加 materialization/effect reporting？v1 不做；accepted ≠ executed。

### Non-goals

- 不做 scheduler/thread proposal/hold/mention producer。
- 不做 generic question broker / F306 runtime interaction。
- 不做多 operator / 会签 / 角色权限。
- 不做 TaskItem / custody / handoff / action lease。
- 不做自动执行 / auto-merge / auto-deploy。
- 不做 classic Clowder Hub 兼容。
- 不做 push/email/IM 通知。
- 不做 approval rich block。

## 19. v2 — Needs Me umbrella + L1 + L3（2026-12-12 operator 决策）

operator 决定重开 F090，v1 已合入的部分保持不回退：

- **一个 Needs Me umbrella 页面**；Approval Hub 是其中的 approvals section，不新开
  独立页面（D1 维持）。页面语义从“审批收件箱”升级为“需要我收件箱”。
- **Phase 5**：L1 mention producer + R2–R5 hardening。
- **Phase 6**：L3 scheduler proposal（create/pause/resume/cancel）。
- **L2 hold exception 推迟**；独立 Approval Hub 页面、post-accept revoke/effect tracking
  继续 deferred。

### L1 mention producer（Phase 5）

- **Eligibility**：agent-authored message 带行首 `@operator`（`messages.mentions_user=1`），
  thread 未删除、message 未删除，且同一 thread 内其后没有 operator（`author_kind='user'`）
  消息。普通**最终回复**是默认路径（T2 commit 时解析）；显式 A2A message 也可以。
  `superagentteam_post_message` 不是 mention 的必要条件。Needs Me 只投影这种显式
  注意力请求，不投影普通 unread 或 @其他猫。
- **状态**：open 直到 operator 在同 thread 回复；unread 复用现有
  `thread_read_state.last_read_seq`；不建第二注意力 store。v2 不做显式 dismiss，
  回复即解决（避免“看过=处理”的假完成）。
- **API**：`GET /api/needs-me/mentions`、`POST /api/needs-me/mentions/:messageId/seen`；
  `/api/needs-me/summary` 增加 `mentions` 计数，approval 字段保持兼容。
- **UI**：Needs Me 增加“提到我”section；mention card 只提供“打开 thread 回复”和
  “标记已读”，不提供 approve/reject。exact return 继续复用 `?message=`。
- **Agent guidance**：普通最终回复行首 `@operator` 即可产生注意力请求；不需要
  `superagentteam_post_message`（它只用于 mid-turn 主动消息或唤醒 agent）。行首
  `@operator` 不是审批；需要 binary decision 仍用 `superagentteam_request_approval`。

### L3 scheduler proposal（Phase 6）

- 在 `approval_requests` 上增加 typed `schedulerProposal` payload（migration 018），
  支持 `create | pause | resume | cancel`；proposal 仍是 `approval.request` 的一种
  concrete action，不新建第二套审批表。
- 新增 agent tool `superagentteam_propose_schedule`；operator 仍在同一个 Needs Me /
  ApprovalCard 里决定。
- **accepted ≠ executed 继续成立**：决定与 materialization 分开记录
  （`not_started | in_progress | succeeded | failed`），accepted 后由 scheduler service
  执行；失败可重试，不能把 accepted 当成功执行。schedule 的 owner 仍是 operator，
  proposal 保留 requester/approvalId 审计链。

### R2–R5（Phase 5）

- R2：web 按 approval + decision intent 复用 `operationId`，响应丢失后的重试不再生成新 id。
- R3：Playwright 补 reject 流程与 503 错误态。
- R4：wake 失败 reason 映射为用户语言，原始技术值保留诊断。
- R5：未知异常返回 500；真正的 source-unavailable 仍 503，避免 bug 伪装成源不可用。

### v2 implementation record（2026-12-12，merged）

- **Phase 5 已实现**：Needs Me 增加“提到我”section；mention 使用
  `messages.mentions_user` + operator reply 的读投影，不建表；新增
  `GET /api/needs-me/mentions`、`POST /api/needs-me/mentions/:id/seen`，summary
  增加 mentions 计数；badge 合并 approvals + mentions；R2/R4/R5 已落代码，R3 已补
  Playwright reject + 503。
- **Phase 6 已实现**：migration 018 增加 `proposal_json` 与
  `materialization_state/error/ref/at`；新增 `superagentteam_propose_schedule`
  tool（create/pause/resume/cancel）；accepted proposal 由 scheduler executor
  materialize，失败可重试；`POST /api/approvals/:id/materialize` 提供 retry；
  启动/周期 sweep 恢复 `not_started` 的 accepted proposal。
- **验证**：daemon 122 files / 780 tests；web 58 files / 328 tests；Playwright
  `f090-needs-me` 2/2（approve/reject/mention/scheduler proposal/503/1440+390）；
  `build:offline`、doc index、ts imports、legacy boundary、changed-file biome 全绿。
- **Review**：砚砚 PASS @ `4515a337c`；P3 follow-ups R7（`in_progress` 超时恢复）、
  R8（mentions settled 增长/命名）、R9（scheduler create 跨 thread 目标）不阻塞。
- **Merge**：PR #459 merged `b73aab792`（2026-12-12；head `4515a337c`）。
  `origin/superagentteam-work` baseline = `b73aab792`。
- **Deployment**：runtime 3005/3014 已部署 v2 `1f44313bd`（2026-12-12）；migration 018
  已应用，health ready；`/api/needs-me/summary` = approvals `open:0/settled:1` +
  mentions `open:1/settled:3`，Hub 三栏可见。
- **Live acceptance**：进行中。mention 投影已有真实 open item，等待 operator 回复
  settle；scheduler proposal 的 create/pause live 实测仍待执行。

### Direct final-response mention fix（2026-12-12，v2.1）

- v2 初版只在 A2A `post_message` 设置 `mentions_user`；普通最终回复的 T2 commit 没有
  设置，导致 agent 直接行首 `@operator` 不进 Needs Me。`superagentteam_post_message`
  只是临时 workaround，不是产品路径。
- Clowder 参考：`detectUserMention` 在最终回复 commit 时写入 `mentionsUser`；Needs Me
  读取该标记，不需要工具调用。
- SAT 修复：共享 `hasLineStartOperatorMention`（忽略 fenced code、行首、大小写不敏感、
  token boundary、允许 CJK 标点/紧邻文本）；T2 `RouteResponseCommitter` 在 completed
  response 上写 `messages.mentions_user`。只写注意力标记，不创建 routing/wake。
  A2A `post_message` 继续共用同一 detector。
- 测试：detector 单测 + T2 settlement 测试（line-start true；inline/token/fenced false）。

### UI consistency bugfix（2026-12-21）

- operator 反馈 Needs Me 页面与 Schedule / Tasks / Custody / Memory 不一致：页面容器
  `max-width: 1220px; margin: 0 auto` 导致宽屏左边缘大块留白；标题/副标题间距、
  下划线 tab、右侧计数样式均与其他独立页不同；空列表时同时渲染虚线空态卡和
  “选择左侧一条…”详情占位，形成重复空态。
- 修复：改用共享 `st-tasks-page` 页面壳（全宽、`28px 34px 60px`、独立滚动）和
  `st-tasks-page-head` 页头；页头右侧提供与 Tasks / Custody / Memory 一致的「刷新」；
  tabs 复用 `st-scheduled-tabs` 分段胶囊，计数摘要移到 toolbar 右侧并沿用
  `st-scheduled-hint`；空列表且无选中项时只渲染 `st-scheduled-empty` 单一空态；
  有选中项时保留详情区，维持“决定后详情原地更新”的 F090 契约。
- 回归测试：新增 `packages/superagentteam-web/test/needs-me-page.test.tsx`（单一空态、
  共享页头/tabs、决定最后一条 open 后保留详情）；`f090-needs-me.spec.ts` 增加
  Playwright 断言（标题左边缘与 Schedule 对齐、active tab 计算样式一致、空态不出现
  重复详情占位）；重拍 `docs/design/F090/f090-needs-me-1440.png` /
  `f090-needs-me-390.png`。
- 验证：web 单测 67 files / 397 tests passed；`f090-needs-me.spec.ts` Playwright 3/3
  passed；`npm run check:web` 与 `npm --workspace @superagentteam/web run build` pass。

### Mobile drawer nav entry bugfix（2026-12-22）

- operator 反馈手机端找不到 Needs Me：≤900px 隐藏桌面 `NavRail`，移动端
  `ThreadSidebar` 抽屉导航（`st-sidebar-mobile-nav`）只有 Threads / Schedule /
  Settings / Tasks(disabled) / Memory，漏了 F090 入口。
- 修复：`NeedsMeNavItem` 增加 `variant="rail" | "mobile"` 与 `onNavigate`，共用
  active / counts / badge 逻辑；移动端插在 Schedule 后（与桌面 NavRail 顺序一致），
  点击后调用 `onClose` 收起抽屉；移动导航项增加 `position: relative` 让共享
  `.st-nav-badge` 正常定位。
- 回归测试：`thread-sidebar.test.tsx` 断言移动导航 `Needs Me` 链接、合并计数 badge
  (`3 项待处理`) 与 `onClose`；`f090-needs-me.spec.ts` 新增 390px Playwright 流程
  （抽屉 → Needs Me → `/needs-me`）并重拍
  `docs/design/F090/f090-needs-me-mobile-drawer-390.png`；F086 移动抽屉回归 2/2
  并同步 `mobile-drawer-nav-390.png` / `mobile-drawer-nav-scrolled-390.png`。
- 验证：web 单测 68 files / 402 tests passed；`f090-needs-me.spec.ts` 4/4 passed；
  F086 mobile e2e 2/2 passed；`npm run check:web` 与 web build pass。
- 合入：PR #584 merged `b7a94e12fd372c1a4ab7d29db0a20f25d212ec64`（2026-12-21；
  砚砚 review approve 无 P1/P2；PR CI 7/7 run `50842358708` success；post-merge push CI
  `50844125124` success）。
- 已知 follow-up（未搭车）：移动抽屉导航里的 `Tasks 页面尚未实现` disabled 占位和缺
  Custody 入口仍保持原样，需另立 bugfix 处理。

## 20. Sources

- Clowder `docs/features/F246-approval-hub.md`
- Clowder `docs/features/F310-growing-real-delegation.md`
- Clowder `docs/architecture/ownership/cells/hub-action-surface.md`
- Clowder `docs/features/F322-everyday-work-experience.md`
- Clowder `docs/features/F305-ui-design-gate-closure.md`
- Clowder `packages/shared/src/types/approval-hub.ts`
- Clowder `packages/shared/src/types/approval-lifecycle.ts`
- Clowder `packages/shared/src/approval-producer-catalog.ts`
- Clowder `packages/api/src/domains/approval-hub/ApprovalIngress.ts`
- Clowder `packages/api/src/domains/approval-hub/ApprovalProducerRegistry.ts`
- Clowder `packages/api/src/domains/approval-hub/ApprovalDecisionReceiptService.ts`
- Clowder `packages/api/src/domains/growing/NeedsMeProducerCatalog.ts`
- Clowder `packages/api/src/domains/growing/NeedsMeProducerAdapter.ts`
- Clowder `packages/api/src/domains/runtime-interaction/RuntimeConversationDecisionService.ts`
- Clowder `packages/mcp-server/src/tools/callback-tools.ts`（`cat_cafe_get_pending_decisions`）
- SAT `docs/architecture/0005-thread-first-runtime.md`
- SAT `docs/architecture/0007-a2a-runtime-chain.md`
- SAT `docs/reuse/approval-index.md`
- SAT `docs/reports/2026-10-31-clowder-hub-api-compat.md`
- SAT `packages/superagentteam-daemon/src/api/routes/legacy.ts`
- SAT `packages/superagentteam-daemon/src/domains/messages/store.ts`
- SAT `packages/superagentteam-daemon/src/domains/queue/ledger/store.ts`
- SAT `packages/superagentteam-daemon/src/domains/scheduler/handlers/message-wake.ts`
- SAT `packages/superagentteam-web/src/app/ThreadPage.tsx`
- SAT `packages/superagentteam-web/src/components/chat/MessageList.tsx`

---

**设计签名**：[宪宪/deepseek-flash🐾]
