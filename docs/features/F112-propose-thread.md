---
feature_ids: [superagentteam/F112]
related_features: [superagentteam/F090, superagentteam/F018, superagentteam/F073, superagentteam/F089]
topics: [thread, proposal, approval, agent-action, clowder-parity, hub]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-22
source_decision: "operator 2026-12-21：下一个实现 Thread 提议 agent propose_thread"
---

# F112: Thread 提议 — agent propose_thread（operator 审批后创建）

> **Status: implemented — operator 2026-12-21 点单「下一个实现 Thread 提议 agent propose_thread」；
> 采用推荐默认（见 §4）。** PR #582 merged `4d6b62d6608b494cce1f0699a2622842c3202fbc`
>（reviewed exact HEAD `46a72640807c87af2e3be4515d2db14a7e54a04d`，砚砚 approve 无 P1/P2；
> 3 条非阻塞 P3；CI 7/7 run `50823910887` success）；post-merge push CI `50825024157` success；
> runtime 已部署 `4d6b62d66`（bootSequence 292，health ready，web 200，`--check-write` ok；
> 部署前备份 `f018.db.bak-f112-runtime-20261221T1442Z`，integrity ok）。基线：
> `origin/superagentteam-work` @ `12f138e57`；Clowder 参考快照 `e30a5c696`（F128）。
> 实施计划：`docs/plans/0095-f112-propose-thread.md`。
>
> **Phase 2 重开并完成（2026-12-22）**：operator「不要建新feature，F112重开啊」；在 F112 内补齐
> Clowder F128 全量对齐（见 §9），不新建 F113。PR #585 merged `22e62a5a60516cec1d1576d88a56f1070259f0cf`
>（reviewed exact HEAD `2c6fa6ec4a1e20bf7cd823132bc8b67c3d026061`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；
> CI 7/7 run `50846312845` success；base 经 #584/#586 前进后 normal merge continuity 桥接；e2e-browser 首跑
> `f087-hold-message` 390 flake 复跑 attempt 2 绿）；post-merge push CI `50847044311` success；runtime 已部署
> `22e62a5a6`（bootSequence 298，health ready，web 200，`--check-write` ok；migration 030 applied；部署前备份
> `f018.db.bak-f112p2-runtime-20261221T1632Z`，integrity ok；`GET /api/needs-me` 真机只读 smoke 200）。

## 0. Mandatory pre-read（Runtime/A2A）

- `docs/architecture/0005-thread-first-runtime.md` — Thread 是 user-owned 聚合根，`projectPath` / `preferredAgents` 语义。
- `docs/architecture/0007-a2a-runtime-chain.md` / `0019-a2a-runtime-chain-as-built.md` — Tool → control → queue → turn 链路。
- `docs/architecture/0013-idempotency-key-map.md` — tool-call 幂等、approval key 与实体 ID 边界。
- `docs/architecture/0016-turn-terminal-and-settlement-design.md` — 决定与 materialization/副作用分层。
- `docs/features/F090-approval-hub-needs-me.md` — 审批卡、Needs Me、operator-only decision、`proposal_json` / materialization。
- `docs/features/F073-thread-routing-goal.md` — `preferredAgents` 隐式路由与 Thread settings。

本 feature 不改变 thread-first / InvocationQueue / TurnExecution 契约；只扩展既有
`approval.request` 的 typed proposal 与 A2A 工具面。

## 1. 结论先行

1. **agent 只能提议，不能直接创建 thread。** 新增 `superagentteam_propose_thread`，只创建
   source thread 的审批卡与 Needs Me item；operator 在浏览器中批准/拒绝，批准后才 materialize。
2. **复用 F090，不建第二套审批/提议表。** 复用 `approval_requests.proposal_json` +
   `materialization_state`：`proposal.kind="thread"`，现有 `ApprovalCard` / Needs Me /
   decision / withdraw / retry 全沿用。无 migration。
3. **operator 唯一决定者。** agent 只有 propose / get / withdraw；批准/拒绝仍走
   `POST /api/approvals/:id/decision`（session + CSRF + revision CAS + operationId）。
4. **创建是决定后的幂等 materialization。** 成功时创建 thread、写入 source-attributed seed
   message、设置 `preferredAgents`，并对第一位可路由 preferred agent 入队一次 seed wake；
   失败留在 `materialization_state=failed`，可由 Needs Me 重试，不重复建 thread。
5. **v1 不做审批时编辑。** operator 可批准/拒绝（拒绝必须写理由）；需要修改时 requester
   可撤回/重提。Clowder 的 approval-time edit、reportingMode、parent hierarchy、group/pin
   等留 v2。

## 2. Why

当前 agent 遇到需要独立上下文的工作（新 issue 调查、子任务、独立 feature/thread）时，
只能口头请求 operator 在前端手动创建 thread；agent 无法把 title / why / projectPath /
initialMessage / preferredAgents 准备好交给 operator 一键批准。

Thread 是 user-owned、持久化、会改变工作空间结构的对象，不能给 agent 直接
`create_thread`。Clowder F128 的 Proposal-First 解法是：agent 起草 proposal card，
operator 确认后由后端创建。SAT 已有 F090 的统一审批与 materialization 底座，本 feature
把 `propose_thread` 接入同一闭环，避免再造审批/卡片体系。

## 3. Current State / 现状基线

- Thread 只能由 `POST /api/threads`（browser/CLI，operator session + CSRF + idempotencyKey）
  或内部系统创建；A2A tool surface 没有 `propose_thread` / `propose_thread` credential。
- F090 `approval_requests` 已支持 generic approval、`proposal_json`、`materialization_*`、
  source thread ApprovalCard、Needs Me、operator-only decide、requester withdraw、失败重试；
  scheduler proposal 已使用同一机制。
- `Thread` 已有 `title` / `titleSource` / `projectPath` / `createdBy` / `preferredAgents`；
  `preferredAgents` 进入 `OperatorMessageIngress` 的隐式路由（第一位 routable agent）。
- `ApprovalItem.proposal` 当前只接受 `SchedulerProposal`；`ApprovalCard` 只渲染 scheduler
  proposal；`ApprovalService` 的 materialize 只分派 scheduler executor。
- 无 `parentThreadId` / 层级树字段；F128 的 parent hierarchy、reportingMode、declaredWorkMode、
  approval-time edit 属于后续能力，不伪装成已有能力。

## 4. Design Gate（推荐默认，已采用）

1. **存储**：复用 `approval_requests` 的 `proposal_json`（`kind:"thread"`）+ 现有
   materialization 字段；不建 `thread_proposals` 第二表，不做 migration。
2. **创建范围**：title / why / projectPath（省略继承 source）/ initialMessage（可选）/
   preferredAgents（省略默认 requester；显式 `[]` 表示不指定）/ expiresInMs /
   supersedesApprovalId。
3. **materialization 语义**：批准后创建 thread + 设置 preferredAgents + 写入 source-cat
   seed message（`extra.crossPost` 指向 source thread / trigger message）+ 对第一位可路由
   preferred agent 入队一次 seed wake；source thread 保持现有审批 receipt + 新增 materialization
   message（含新 threadId）。
4. **UI**：复用 ApprovalCard；thread proposal 显示 projectPath / preferredAgents /
   initialMessage / 来源；批准后显示“打开新 Thread”。v1 不在卡片上编辑 proposal 字段。
5. **可逆性**：不自动接受旧 proposal；requester 可 withdraw；operator reject 必须写理由；
   materialization 失败可重试。

## 5. 状态与契约

### 5.1 `ThreadProposal`（shared）

```ts
interface ThreadProposal {
  kind: "thread";
  /** Final workspace directory; resolved at propose time (source thread path if omitted). */
  projectPath: string;
  /** Ordered routing preferences; [] means no preferred agent. */
  preferredAgents: string[];
  /** Optional seed message body; source envelope is appended as provenance. */
  initialMessage?: string;
}

type ApprovalProposal = SchedulerProposal | ThreadProposal;
```

`ApprovalRequestInput.proposal` / `ApprovalItem.proposal` 扩展为 `ApprovalProposal`；旧
scheduler 响应保持兼容。

### 5.2 `superagentteam_propose_thread`

输入：

```ts
{
  title: string;                 // 1-200
  why: string;                   // 1-2000；为什么需要独立 thread
  projectPath?: string;          // 绝对目录；省略继承 source thread.projectPath
  initialMessage?: string;       // 1-4000
  preferredAgents?: string[];    // ≤10；省略默认 [callerAgentId]；[] 表示不指定
  expiresInMs?: number;          // 5min-30d，默认继承 F090 7d
  supersedesApprovalId?: string; // 同一 subjectRef 的 open request 可替换
}
```

返回：

```ts
{
  status: "open";
  approvalId: string;
  revision: number;
  cardMessageId: string;
  expiresAt: number | null;
  proposal: ThreadProposal;
  deduped: boolean;
  replayed: boolean;
}
```

校验与幂等：

- caller thread 存在、未删除、属于 caller user；requester agent enabled。
- `projectPath` 必须绝对且为存在目录；显式非法 fail loud，绝不静默 fallback；省略继承 source。
- `preferredAgents` 去重、≤10，每个 agent 必须存在且 enabled；显式 `[]` 合法。
- title / why / initialMessage / projectPath 做 F090 secret scan。
- `subjectRef` 由 source thread + title + projectPath 派生；同一 requester/source 的同内容 open
  request 去重；`piExtToolCallId` 重放返回已有 approval；同 tool call 不同输入 conflict。
- `supersedesApprovalId` 只能替换同 `subjectRef` 的 open approval（F090 现有语义）；不同
  title/projectPath 需新提议或先 withdraw。

### 5.3 审批与 materialization

- 审批卡仍由 F090 在 source thread 创建（`messages.extra.approval`），不进 source thread
  rich-block approval（F031/F090 禁止）。
- operator accept：进入 materialization；`materialization_state` 走
  `not_started → succeeded | failed`，失败可通过现有 `POST /api/approvals/:id/materialize` 或
  Needs Me 重试。
- 成功副作用（幂等）：
  - 确定性 `threadId = thread:<sha256("proposal\0"+approvalId).slice(0,32)>`；
    已存在则复用，不重复建。
  - `ThreadStore.create`：`createdBy=operatorUserId`、`title=approval.title`、
    `titleSource="agent"`、`projectPath=proposal.projectPath`。
  - `preferredAgents` 非空时 `setPreferredAgents`。
  - 确定性 seed message（`msg:proposal-seed:<approvalId>`）：
    - author = requester agent；
    - 内容 = `initialMessage`（若有）或 source envelope；source envelope 含
      `**来源**: <title>` + `<why>` + 可选 `**源消息**: <sourceMessageId>`；
    - `extra.crossPost = { sourceThreadId, sourceTriggerMessageId? }`。
  - 若 `preferredAgents` 有当前 routable agent（enabled + account 存在），对第一位入队一次
    seed wake（`sourceRecordId=seedMessageId`，同 source/attempt 幂等）；无可用 agent 时
    不阻止 thread 创建，只保留 seed 待 operator/后续消息路由。
  - source thread 的 approval materialization system message 记录 `createdThreadId`。
  - `ApprovalItem.materialization.ref = threadId`；UI 可“打开新 Thread”。
- 失败：`materialization_state=failed` + error；不产生半成品 thread/seed（事务顺序与确定性
  ID 保护重试）；operator 可在 Needs Me 重试。

### 5.4 权限 / 边界

- 没有 agent approve/decide tool；agent 只能 `propose_thread` / `get_approval` /
  `withdraw_approval`。
- `ApprovalCard` 只能由 operator session 决定；CSRF、revision CAS、operationId 幂等沿用 F090。
- 不新增 DB 表、migration 或第二套 attention store；Needs Me 读投影不变。
- seed wake 是“创建 thread 的启动消息”，不授予 approval / task / action lease 权限。

## 6. User Journey

### Primary Journey

1. agent 在当前 thread 判断某工作需要独立上下文，调用
   `superagentteam_propose_thread({ title, why, ... })`；它不会立即创建 thread。
2. 当前 thread 出现审批卡，Needs Me 出现一项：显示 title、why、项目归属、
   preferredAgents、initialMessage / 来源说明。
3. operator 打开审批卡/Needs Me：批准或写理由拒绝；批准后显示创建结果。
4. 成功时新 thread 出现在 sidebar，含来源 seed 与 `preferredAgents`；source thread
   保留审批卡 / receipt / materialization 回执；requester 可在 Needs Me 看到新 thread 入口。
5. 失败时卡片显示失败原因和重试按钮；不产生重复 thread。

### Supporting Journeys

- **拒绝 / 撤回**：operator reject（理由必填）不创建 thread；requester 可在决定前用
  `withdraw_approval` 撤回。
- **跨项目**：来自 default / 未分类 thread 的 repo 工作必须显式传 `projectPath`；tool 描述
  说明 GitHub target repo ≠ projectPath，避免把 PR 仓地址当作工作区。
- **重复提议**：同 requester/source 同 title+projectPath 的 open 提案去重；需要替换用
  `supersedesApprovalId`（同 subjectRef）或 withdraw 后重提。

## 7. Acceptance Criteria

- [x] AC-1：`superagentteam_propose_thread` 注册在 A2A surface / credential allowlist；调用只产生
  approval + ApprovalCard，不创建 thread。
- [x] AC-2：tool input 支持 title / why / projectPath / initialMessage / preferredAgents /
  expiresInMs / supersedesApprovalId；projectPath 非法 fail loud，省略继承 source；
  preferredAgents 校验 agent 存在且 enabled、≤10；secret 命中拒绝。
- [x] AC-3：operator accept 后 materialize 创建唯一 thread（确定性 ID）、设置 preferredAgents、
  写入 requester-authored seed + crossPost 来源；首位 routable preferred agent 收到一次 seed wake；
  source thread 回执含 threadId。
- [x] AC-4：operator reject（理由必填）/ requester withdraw / 过期不创建 thread；agent 无 decide
  tool；决策仍 operator-only + revision CAS + operationId 幂等。
- [x] AC-5：materialization 失败记录 error 且可重试；重试/重复点击不重复创建 thread/seed/wake。
- [x] AC-6：ApprovalCard 正确渲染 thread proposal（不渲染 scheduler 字段）并可打开已创建 thread；
  scheduler proposal 与 generic approval 回归不破。
- [x] AC-7：docs / BACKLOG / docs README / F089 gap（closeout 时）同步，验证命令全绿。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f112-propose-thread.test.ts`
- U: covered — `packages/superagentteam-web/test/approval-card-thread-proposal.test.tsx`
- P: n/a — no external provider or network path

## Dependencies

- F090（approval_requests / ApprovalCard / Needs Me / materialization / decision）
- F018（A2A tool surface / credential / queue / messages）
- F073（preferredAgents 隐式路由）
- F089（thread binding? 本 feature 不创建 SOP binding；仅 thread 基础字段）

## Risk / Out of scope

- 无 migration；`proposal_json` 已是开放 JSON 对象并有 CHECK。
- v1 不实现 approval-time edit、reportingMode、declaredWorkMode、parentThreadId 层级、
  suggested group/pin、requester revision request；需要时重新提议或后续 feature。
- 创建 thread 后的 seed wake 只启动首位 routable preferred agent；不自动 fan-out 多猫。

## 8. Implementation record（2026-12-21）

- **Shared**：`packages/superagentteam-shared/src/types/approval.ts` 增加 `ThreadProposal` 与
  `ApprovalProposal = SchedulerProposal | ThreadProposal`；`ApprovalRequestInput.proposal` /
  `ApprovalItem.proposal` 扩展为 union。
- **Daemon**：新增 `domains/threads/proposal.ts`（builder 校验 + `readThreadProposal` +
  `executeThreadProposal` + 确定性 `threadProposalThreadId` / `threadProposalSeedMessageId`）；
  `domains/approvals/service.ts` 按 `proposal.kind` 分派 scheduler / thread materialization，
  统一 secret scan 覆盖 `proposal.projectPath` / `initialMessage` / `preferredAgents`，receipt 与
  materialization 文案按 kind 区分；`domains/a2a/tools/{tool-surface,tool-service,control}.ts`
  注册 `superagentteam_propose_thread`（surface / credential allowlist / control / service）。
- **Web**：`components/approvals/ApprovalCard.tsx` 增加 thread proposal 分支（项目 / 首选 agent /
  来源 / initialMessage）与按 kind 的批准/执行/失败/重试文案，成功后「打开新 Thread」；
  `components/chat/MessageList.tsx` 与 `app/NeedsMePage.tsx` 接线 `onOpenThread`。
- **Tests**：`packages/superagentteam-daemon/test/f112-propose-thread.test.ts`（12 tests：control
  bridge 只建审批卡、builder 校验、materialization、幂等重试、失败重试、空/不可路由 preferredAgents、
  secret、dedupe/supersede、reject/withdraw/cross-user）；`packages/superagentteam-web/test/approval-card-thread-proposal.test.tsx`
  （4 tests）；同步 F018 tool allowlist 与 F090 union 窄化断言。
- **Docs**：本文件、`docs/plans/0095-f112-propose-thread.md`、`BACKLOG.md`、`docs/README.md`、
  `docs/features/F089/clowder-dev-sop-action-gap.md`（`propose_thread` 已补；A2A worker tools
  更新为 32 A2A + rich block = 33）。
- **Review**：砚砚（缅因猫 glm5.3f）approve，exact HEAD `46a726408`（无 P1/P2；3 条非阻塞 P3：
  部分成功后重试的 wake admission conflict 可后续视作幂等成功、wake 只发首位 routable preferred
  agent、seed `lifecycle: input` 计入上下文窗口）。
- **合并与部署**：PR #582 merged `4d6b62d6608b494cce1f0699a2622842c3202fbc`（reviewed exact HEAD
  `46a72640807c87af2e3be4515d2db14a7e54a04d`）；实现 PR CI 7/7 run `50823910887` success；
  post-merge push CI `50825024157` success；runtime ff-only → `4d6b62d66` + `build:offline` +
  `runtime start`（bootSequence 292，health ready，web 200，`--check-write` ok；部署前备份
  `f018.db.bak-f112-runtime-20261221T1442Z`，integrity ok）。真机只读 smoke：console session
  换取后 `GET /api/needs-me?limit=5` 200（open 0 / unread 0 / settled 1）。
- **验证**：daemon 164 passed / 4 skipped，1086 passed / 5 skipped；web 67 files / 397 tests；
  根 `tsc --noEmit`、`npm run check`、`NODE_ENV=development npm run build:offline`、
  `node scripts/superagentteam/check-e2e-trigger.mjs` 全绿。
- **状态**：已合入并部署；v1 out-of-scope（approval-time edit / reportingMode / declaredWorkMode /
  parentThreadId 层级 / suggested group-pin）已由 Phase 2（§9）补齐并部署。

## 9. Phase 2 — Clowder F128 全量对齐（2026-12-22 重开）

> operator 2026-12-22：「不要建新feature，F112重开啊」。Phase 1（§1–§8）保留不动；Phase 2 在 F112 内把
> `propose_thread` 的语义补齐到 Clowder F128，仅排除 SAT 没有对应物的概念。

### 9.1 对齐范围（SAT 可映射项）

1. **Proposal 字段**：`parentThreadId?`（默认 source thread，可指向本人其他 thread；projectPath 继承 effective parent）、
   `reportingMode?`（`none` / `final-only` / `state-transitions` / `blocking-ack`；省略时按 `declaredWorkMode`：
   parallel/standalone → `none`，否则 `final-only`）、`declaredWorkMode?`（`subtask` / `parallel` / `investigation` /
   `standalone`）、`suggestedPinned?`；`preferredAgents` 省略默认改为 `[]`（对齐 Clowder `preferredCats`）。
2. **Approval-time edit（overrides）**：operator 批准 thread proposal 时可覆盖 title / projectPath / parentThreadId /
   preferredAgents / initialMessage（可清空）/ reportingMode / declaredWorkMode / pinned；最终值写回 proposal 审计并用于
   materialization。
3. **Revision request**：operator 可对 open thread proposal 发送修改指示（写源 thread 并唤醒 requester）；requester 用
   `supersedesApprovalId` 重提，省略字段继承旧 proposal；允许不同 subjectRef 的修订 supersede（仅限有 revision request 且
   invocation source = 该 revision message）。
4. **Thread 创建字段**：threads 持久化 `parent_thread_id` / `reporting_mode` / `declared_work_mode`（migration 030）；
   preferredAgents 写入 thread 并加入 participants；pinned 写入 `pinned_at`。
5. **Seed 消息**：source agent 作者；server 生成 preferredAgents mention salutation（剥离 initialMessage 开头重复点名）；
   `## 主 Thread` 回报头（source thread id/title、declaredWorkMode、reportingMode + routing credentials 指向
   `superagentteam_cross_post_message({ threadId, targets: [{ kind: "agent", id }] })` + 串行接力说明）；source envelope + `extra.crossPost`；
   复制源消息 contentBlocks / attachments。
6. **Wake**：默认只唤醒首位当前 routable preferred agent；显式 `#ideate` 时并行唤醒所有 routable preferred agents
   （单条 `message_wake` 多 target）；空 preferred 时只留 seed。
7. **UI**：ApprovalCard 展示全部 proposal 字段，批准前可编辑（提交 overrides），支持「要求修改」；Thread 读模型/API 暴露
   parentThreadId / reportingMode / declaredWorkMode。

### 9.2 SAT 明确不对齐（无对应物，不伪造）

- Clowder attention groups / `suggestedGroupId`：SAT 无 Groups；labels 是 operator-only UI 标签且不暴露给 A2A。
- Clowder F167×F322 `subjectTaskId` / task custody binding：SAT 无 task-first custody，不授予跨 thread 任务授权。
- Clowder `#execute` + 文本 @ 解析 fallback：SAT A2A 只认 typed targets；`preferredAgents` 是唯一收件人来源。
- trusted auto-create settings：Clowder 亦未实现（默认关闭），不纳入。
- Sidebar 层级树：Clowder 自己已拒绝；SAT 只在 thread API 暴露 parentThreadId。

### 9.3 Phase 2 Acceptance Criteria

- [x] AC-P2-1：shared `ReportingMode` / `DeclaredWorkMode` + `Thread` 字段 + `ThreadProposal` 扩展；tool 输入与描述更新。
- [x] AC-P2-2：migration 030（threads 3 列 + 索引；approval_requests `decision_overrides_json` / `revision_request_json`）可 up/down。
- [x] AC-P2-3：builder 校验 parentThreadId 归属 / projectPath 继承 effective parent / reportingMode 默认 /
  preferredAgents 默认 `[]`。
- [x] AC-P2-4：materialization 创建 thread 字段、participants、preference、pinned、seed（salutation + 主 Thread 头 +
  routing credentials + reporting protocol + source envelope）、`#ideate` 多 target wake、重试幂等。
- [x] AC-P2-5：approval-time overrides：decision API/service 校验 + 持久化 + materialize 使用最终值；replay/conflict 语义正确。
- [x] AC-P2-6：revision request：operator 请求 → 唤醒 requester → 重新 propose 继承字段并 supersede；旧卡关闭 superseded。
- [x] AC-P2-7：ApprovalCard 展示/编辑 thread proposal + 要求修改；NeedsMe / ThreadPage 接线；scheduler/generic 不回归。
- [x] AC-P2-8：docs（F112 重开、plan 0095、BACKLOG/README、F089 gap）同步；daemon/web targeted + 全量 + build/check 绿。

### Phase 2 AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f112-clowder-parity.test.ts`
- U: covered — `packages/superagentteam-web/test/approval-card-thread-parity.test.tsx`
- P: n/a — no external provider or network path

### 9.4 Phase 2 Implementation record（2026-12-22）

- **Shared**：`Thread` 增加 `parentThreadId` / `reportingMode` / `declaredWorkMode`；`ThreadProposal` 扩展
  `parentThreadId` / `reportingMode` / `declaredWorkMode` / `suggestedPinned`；新增 `ThreadProposalOverrides`、
  `ThreadRevisionChoices`、`ApprovalRevisionRequest`、`ApprovalRevisionInput`，`ApprovalDecisionInput.overrides`，
  `ApprovalItem.appliedOverrides` / `revisionRequest`。
- **Daemon**：migration 030（threads `parent_thread_id` / `reporting_mode` / `declared_work_mode` + 索引；
  approval_requests `decision_overrides_json` / `revision_request_json`）；`threads/proposal.ts` 扩展 builder /
  `resolveThreadProposalOverrides` / `readRevisionInstruction` / `readRevisionChoices` / `executeThreadProposal`
  （salutation、`## 主 Thread` 回报头、routing credentials、serial chain、`#ideate` 并行 wake、participants、pin、
  contentBlocks/attachments）；`approvals/service.ts` 接入 overrides 校验/持久化/replay、revision request、
  thread revision supersede 与 source-message guard；`api/routes/approvals.ts` 增加 overrides 解析与
  `POST /api/approvals/:id/request-revision`；A2A tool schema/description 与 proposal 继承接线。
- **Web**：`ApprovalCard.tsx` 全字段展示 + 批准前编辑（overrides）+「要求修改」+ applied overrides / revisionRequest
  展示；`NeedsMePage.tsx` / `ThreadPage.tsx` / `MessageList.tsx` 接线；`domains/approvals/{api,store}.ts` 支持
  overrides / requestRevision；新增 `.st-approval-edit` / `.st-approval-notice` 样式。
- **Tests**：新增 `packages/superagentteam-daemon/test/f112-clowder-parity.test.ts`（migration 030、builder 默认值、
  overrides、revision、seed/wake）与 `packages/superagentteam-web/test/approval-card-thread-parity.test.tsx`；
  更新 `f112-propose-thread.test.ts`、`f090-approval-api.test.ts`、`needs-me-v2.test.tsx` 及 migration down 链断言。
- **Review**：砚砚（缅因猫 glm5.3f）approve exact HEAD `2c6fa6ec4`（无 P1/P2；3 条非阻塞 P3：`parent_thread_id`
  无 FK（SQLite ADD COLUMN 限制，应用层校验兜底）、revision choices 不回扫 registry、`#ideate` 为文本约定解析）。
- **合并与 continuity**：PR #585 merged `22e62a5a60516cec1d1576d88a56f1070259f0cf`；reviewed HEAD CI 7/7
  run `50843538288` success；base 经 #584（`b7a94e12f` mobile nav）与 #586（`313260bfd` docs closeout）前进，
  normal merge 两次（head `dd4af5192` → `7ec347075`），无 authored delta；base 变更路径与 F112 Phase 2 无
  语义交集（`global.css` 仅 mobile nav +1 行，与 approval CSS 区域不相交）；CI `50844687405` attempt 1
  `f087-hold-message` 390 flake → attempt 2 success，最终 CI `50846312845` 7/7 success；post-merge push CI
  `50847044311` success。
- **部署**：备份 `f018.db.bak-f112p2-runtime-20261221T1632Z`（integrity ok）→ `runtime end` → runtime worktree
  ff-only 到 `22e62a5a6` → `build:offline` → `runtime start`（bootSequence 298，health ready，web 200，
  `--check-write` ok；migration 030 applied：`30|thread-proposal-parity`，threads 新列存在）；真机只读 smoke
  `GET /api/needs-me?limit=5` 200（open 0 / unread 0 / settled 1）。
- **验证**：daemon 165 passed / 4 skipped，1104 passed / 5 skipped；web 69 files / 409 tests（含 #584 merge 后
  thread-sidebar 测试）；根 `tsc --noEmit`、`npm run check`、`NODE_ENV=development npm run build:offline`、
  `node scripts/superagentteam/check-e2e-trigger.mjs` 全绿。
- **状态**：Phase 1 + Phase 2 均已合入并部署；3 条 P3 留作后续观察项。
