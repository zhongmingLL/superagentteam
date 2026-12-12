---
title: "F090 Approval Hub / Needs Me — Clowder 调研报告"
doc_kind: research
status: draft-for-review
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-11
sources: [clowder-ai e30a5c6963a3, superagentteam fc39d202cece]
---

# F090 Approval Hub / Needs Me — Clowder 调研报告

> **范围。** 本报告只读调研 Clowder AI 的 Approval Hub（F246）、Needs Me（F310）、
> conversation decision（F322/F306）与共享 Approval / Needs Me 呈现 pattern（F305），
> 并映射到 SuperAgentTeam 的 thread-first runtime。Clowder 只读；不引入其包、数据、
> 凭据或 task-first/custody 语义。
>
> **编号提醒。** Clowder 的 F090 是无关的“像素猫猫大作战”游戏；本报告的 F090 是
> SuperAgentTeam 编号，调研对象是 Clowder F246/F310/F322/F305/F306。

## 0. 结论先行

1. **Approval Hub 不是一张 approval 总表。** Clowder 的真实形状是
   `producer catalog + publication/provenance + read-through adapter + operator decision +
   decision receipt`；每个 producer 继续拥有自己的业务状态，Hub 只做统一投影和导航。
2. **双锚是核心不变量。** `originRef`（什么触发了它）与 `approvalCardRef`（在哪里审批）
   必须分开；用一个 optional `sourceMessageId` 兼任两职已被明确废止。
3. **卡片是可见性的 commit point。** proposal 可以先在 producer store 里 staged，但只有
   审批卡持久化并回写 messageId 后才可被 Hub 投影为 pending；失败必须 tombstone/abort，
   不能留下 Hub-visible orphan。
4. **决定 ≠ 副作用已执行。** Clowder 把 `Resolution` 与 `Materialization` 分开；
   `accepted` 只是决定事实，只有 producer 的 owner-backed effect proof 才能升级为
   `succeeded`。
5. **决策回执是“投影 + 投递”，不是第二状态层。** 回执从 producer 的 canonical reader
   回读终态，再以 idempotent system message 写回原卡 thread；outbox 只存 delivery intent，
   不复制 proposal 状态机。
6. **Needs Me 是 producer-owned truth 的全局读投影。** 它负责 eligibility receipt、
   dedupe、coverage、exact return；不拥有业务资格、salience、时间、Task、Artifact 或
   第二套 attention store。
7. **F306/F322 的 conversation decision 提供了很好的 CAS/idempotency 参考**（revision +
   operationId + owner auth + deadline + withdraw），但 SAT v1 不需要 provider-native
   question/elicitation；只需要审批这种 binary operator decision。
8. **F305 的呈现 pattern 可直接借用**：标题与“为什么需要我”、系统建议/默认值、一个
   当前决定、必要上下文、工程细节默认折叠；Approval 与 Needs Me 共享 placement，
   不共享 count/ownership truth。
9. **对 SAT 的建议：v1 只接一个 producer——通用“agent 请求 operator 批准一个具体
   动作/方案”**。不要一次接 scheduler/thread proposal/hold/mention；先把
   `approval request → Needs Me → operator decision → receipt → requester wake` 闭环
   做真。

## 1. 调研方法与基线

- Clowder 本地只读 checkout：`e30a5c6963a3`（2026-12-05）。
- SAT 基线：`origin/superagentteam-work` @ `fc39d202cece`。
- 主要阅读：
  - `docs/features/F246-approval-hub.md`
  - `docs/features/F310-growing-real-delegation.md`
  - `docs/architecture/ownership/cells/hub-action-surface.md`
  - `docs/features/F322-everyday-work-experience.md`
  - `docs/features/F305-ui-design-gate-closure.md`
  - `packages/shared/src/types/approval-hub.ts`
  - `packages/shared/src/types/approval-lifecycle.ts`
  - `packages/shared/src/approval-producer-catalog.ts`
  - `packages/api/src/domains/approval-hub/*`
  - `packages/api/src/domains/growing/NeedsMeProducer*.ts`
  - `packages/api/src/routes/companion-decision-*`
  - `packages/api/src/domains/runtime-interaction/RuntimeConversationDecisionService.ts`
  - `packages/web/src/components/ApprovalItemCard.tsx` / `GenericApprovalItemCard.tsx` /
    `ApprovalProvenanceLinks.tsx` / `AttentionRailButtons.tsx`
  - `packages/mcp-server/src/tools/callback-tools.ts`（`cat_cafe_get_pending_decisions`）

## 2. Clowder Approval Hub（F246）的真实形状

### 2.1 Producer catalog，不是中央 proposal store

`packages/shared/src/approval-producer-catalog.ts` 是静态 producer 真相源。当前 11 个
producer（F128/F139/F193/F221/F225/F231/F260/F266/F276/F306/F321）各自声明：

- `lifecycleVersion`：统一 lifecycle 契约版本；
- `decisionEndpointBase` / `decisionSurface`：决定由 Hub 路由还是原卡承担；
- `sourcePolicy`：`message-required` 或 `message-or-event`；
- `systemOriginExemption`：是否允许 system-authored origin，且必须显式声明；
- `history`：是否支持历史；
- `decisionReceipt.mode`：终态回执写回原卡 thread；
- `humanDispositionReasonCodes`：是否支持结构化拒绝理由。

关键结论：**Hub 的“统一”发生在发布、注册、来源和副作用门禁，不在业务状态。**
各 producer 继续单写自己的 canonical store；Hub adapter 只读并归一化。

### 2.2 Envelope 与双锚

`packages/shared/src/types/approval-hub.ts` 定义：

```ts
interface ApprovalEnvelope {
  canonicalProposalId: string;
  sourceFeatureId: ApprovalProducerId;
  ownerUserId: string;
  requesterCatId: string;
  originRef: ApprovalOriginRef;      // message 或 event
  approvalCardRef: ApprovalCardRef;  // threadId + messageId
  createdAt: number;
}
```

- `originRef` 回答“什么触发了它”；`kind=message` 时精确到 thread+message，
  `kind=event` 时必须带 anchor+summary；没有 message 型来源时 UI 明示“事件来源”，
  不伪装成消息跳转。
- `approvalCardRef` 回答“在哪里审批”；Hub 的“查看审批卡”必须精确定位到它，
  不能用 thread 根部跳转冒充原文。
- `ApprovalNavigation` 把 anchored 与 `legacy_unanchored` 分开；历史数据没有可靠锚点时
  不伪造 approval，只显示 legacy 状态。

### 2.3 Publication：卡片是可见性 commit point

`packages/api/src/domains/approval-hub/ApprovalIngress.ts` 的 `publish()`：

1. producer 先在自己的 store 里 staged proposal；
2. ingress 校验 origin（message 必须存在且未删除）；
3. 生成审批卡 rich block 并以 idempotency key 追加到 card thread；
4. 卡片持久化后，提交 `ApprovalEnvelope`；
5. 卡片提交失败抛 `ApprovalCardCommittedError`，调用方不能 abort staged publication；
   staged + persisted card 是幂等恢复路径；
6. envelope committed 后再 best-effort fan-out（room broadcast + user `proposal_created`）。

`ApprovalPublication` 的状态：

```text
staged -> anchored
       -> tombstoned
       -> legacy_unanchored
```

`staged/anchored/tombstoned/legacy_unanchored` 是同一 producer proposal 的可见性/provenance
子状态，不是第二套 business lifecycle。

### 2.4 Canonical lifecycle：Resolution × Materialization

`packages/shared/src/types/approval-lifecycle.ts`：

```text
Resolution = open | accepted | rejected | closed_without_decision
Materialization = not_started | outcome_unknown
                | in_progress(attemptRef)
                | succeeded(effectProofRef)
                | failed(failureRef, retryable)
```

- 只有 `accepted` 可以进入非 `not_started` 的 materialization；
- `accepted` 是决议事实，不是副作用成功；只有 canonical owner receipt 才能把它提升为
  `succeeded`；
- `withdrawn / superseded / stale / expired` 只在 adapter 边界归一为
  `closed_without_decision`，不泄漏到 Hub renderer；
- legacy `approved` 没有 owner-backed effect proof 时只能是
  `accepted + outcome_unknown`。

`ApprovalProducerRegistry` 是唯一归一化边界：把 producer 的 legacy status 转成
`ApprovalLifecycleProjection`，并校验 adapter 的 `featureId`、history、receipt binding 和
lifecycle contract version。

### 2.5 决定回执：读 canonical 终态，再幂等写回原 thread

`ApprovalDecisionReceiptService`：

1. 原决定 handler 运行前，向 outbox 登记仅含 owner/producer/proposal ID 的 delivery intent；
2. 业务决议仍由原 producer store 提交；
3. 按 proposal ID 回读 producer 的 canonical decision（`adapter.readDecision`）；
4. 用 `appendIdempotent` 向原卡 thread 追加 system message，幂等键绑定
   `producerId + canonicalProposalId + terminal resolution`；
5. 消息提交后才删除 outbox 项；响应丢失/并发/中途退出均可重试；
6. 如果提卡猫正在该 thread 工作，再通过既有 provider Append 通道把同一回执送进当前 run；
   不另发 invocation 或补唤醒。

关键结论：**回执不是第二套决定状态。** 它只存 delivery intent，终态永远回读 producer。

### 2.6 Hub UI

- `ApprovalItemCard` → `GenericApprovalItemCard` 是共享呈现入口；
- `ApprovalProvenanceLinks` 分别渲染 `approvalCardRef`（查看审批卡）与 `originRef`
  （查看触发原文 / 事件来源）；
- `AttentionRailButtons` 里 Approval 与 Needs Me 共享 placement，但**不共享 count 或
  ownership truth**；Approval 是 approval bell，Needs Me 是 sibling Workspace destination；
- `decisionSurface: origin_card` 的 producer（如 F306）在 Hub 里 pending 时是
  navigation-only；真正决定仍在原卡。

## 3. Clowder Needs Me（F310）的真实形状

### 3.1 Producer-owned eligibility receipt

`NeedsMeProducerAdapter` 的读取边界：

```ts
interface NeedsMeProducerAdapter {
  readonly producerId: NeedsMeProducerId;
  listCurrentReceipts(ownerUserId): Promise<ProducerAttentionReceiptV1[]>;
  readCurrentReceipt(input): Promise<ProducerAttentionReceiptV1 | null>;
  reEvaluate(input): Promise<NeedsMeProducerReevaluationResult>;
}
```

`ProducerAttentionReceiptV1` 的关键字段：

- `eligible`：显式 eligibility；不是从消息正文猜；
- `producer { producerId, ownerRef, subjectRef, revision }`：producer 坐标与 CAS revision；
- `taskRef { subjectRef, observedRevision }`：关联工作项坐标（SAT v1 不需要 Task）；
- `kind`：`judgment | repair`；
- `reasonCode` / `recommendation` / `salience`；
- `action { actionRef, expectedProducerRevision }`：exact return / 动作坐标；
- `reEvaluateActionRef`：producer 自己的重新评估入口。

`NeedsMeProducerCatalog.readCurrentReceipts()` 用 `Promise.allSettled` 读所有 producer：
健康 producer 的 receipt 继续返回，失败 producer 进入
`coverage = { state: 'partial', unavailableSources: [...] }`；重复的
`(producer, subjectRef, taskRef)` 直接报错。**不可用 ≠ 空。**

### 3.2 F246 adapter：审批只是 Needs Me 的一个 producer

`F246NeedsMeProducerAdapter`：

- `listCurrentReceipts` 遍历 `ApprovalProducerRegistry` 的 adapters，读 pending；
- 只有带 `entrustedWorkTaskRef` 的 approval 才进入 Needs Me；
- subjectRef 形状：`approval:Fxxx:<proposalId>`；
- pending + anchored 时生成 `kind=judgment` receipt，`actionRef` 是 producer 的决定 endpoint
  或 exact message/block；
- settled 时生成 `eligible=false` receipt，用于关闭 attention。

这说明：**Needs Me 不是 Approval Hub 的第二份列表**；它是更大的全局注意力投影，
F246 只是其中一个 producer。

### 3.3 F306 adapter：runtime interaction 是另一个 producer

`F306NeedsMeProducerAdapter` 从 `RuntimeInteractionStore.listPendingByUser` 读 pending
record；只有带 `entrustedWorkTaskRef` 的记录进入 Needs Me；`actionRef` 精确到
`message:<threadId>:<messageId>#<blockId>`。status 非 pending 或没有 cardRef 时
`eligible=false`。这再次确认：Needs Me 只读 producer，不复制交互状态。

### 3.4 Unified attention 的 coverage/exhaustiveness

`packages/shared/src/types/unified-attention.ts` 把 approvals、owner reads、choice requests、
user mentions、personal ignored items 组合成统一 attention envelope；每个 source 有：

```ts
type UnifiedAttentionSourceRead = {
  status: 'available' | 'unavailable' | 'unauthenticated' | 'forbidden' | 'invalid';
  coverage: 'all_registered_F246_producers' | ...;
  exhaustiveness: 'complete' | 'partial' | 'unknown';
  startedAt: number;
  observedAt: number;
};
```

`cat_cafe_get_pending_decisions` 的工具描述明确：

- owner-scoped、paged、source-backed；
- exact counts 只在 coverage complete 时出现；
- partial coverage 保留健康 source 的 items，但不给 exact total；
- partial coverage 不是 empty result；
- inlineApprovable card 不是 voice authorization，也不是 decision receipt。

### 3.5 Needs Me UI

- `AttentionRailButtons`：Approval bell 与 Needs Me 按钮共享位置；Needs Me badge 读
  `useEntrustedWorkProjection('needs-me')`；
- `workspace-modes.ts` 有独立 `needs-me` mode；
- `selectNeedsMeItems` 从 projection 选 items；
- 空态/不可用态如实显示：`Needs Me 正在读取` / `Needs Me 暂时不可用` /
  `Needs Me · N 项待处理`。

## 4. Conversation decision（F322/F306）的可借鉴点

`RuntimeConversationDecisionService` 的关键机制：

- `create` 创建 canonical record + 原卡；
- `respond` 要求 `interactionId + ownerUserId + cardRef + expectedRevision + operationId`；
- `sameConversationOperation` 对重复 operation 做 replay；
- `requirePendingRevision` 做单调 CAS；
- deadline 到点后拒绝；
- `settleFromOwnerMessage` 要求 strict owner auth + exact origin trigger message；
- `withdraw` 由 requester 发起；
- 一个 canonical record 拥有 liveness 和 return，不允许第二个 pending store 或第二个
  decision endpoint。

SAT v1 不需要 provider-native question/elicitation，但应借用：

- `revision + operationId` 的幂等/CAS；
- owner-only decision；
- exact origin/card 双锚；
- withdraw/expiry 的终态归一化。

## 5. 共享 Approval / Needs Me 呈现 pattern（F305）

F305 的 Product Contract 给出一个窄 pattern：

1. 标题与“为什么需要我”；
2. 系统建议或默认值；
3. 一个清晰的当前决定；
4. 作决定必需的上下文；
5. 工程细节与 Raw 默认折叠。

并且：

- Approval / Needs Me 共享 placement，不共享 count/ownership；
- 长摘要默认三行，仅真实溢出时展开，全文不丢；
- 审批是 pattern 的第一个生产验证点，不让 F305 获得 attention lifecycle ownership；
- UI 变更要“先看真页面”：真实产品壳中的主旅程、默认状态、窄屏状态，operator 确认后
  才进入正式实现/合入。

## 6. SAT 现状与历史决定

- `docs/reuse/approval-index.md` 当前写的是 **deferred / not-in-v1**：v1 没有 approvals 表，
  审批走 operator/human 流程，`approval` rich block 明确禁止（F031）。
- `packages/superagentteam-daemon/src/api/routes/legacy.ts` 对
  `/api/approval-hub/pending|settled` 返回诚实空读；`/api/approvals` 写操作返回 501。
- `packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts` 的 rich-block prompt
  明确告诉 agent：“Never create approval or permission cards; use text and ask the operator
  instead.”
- `docs/reports/2026-10-31-clowder-hub-api-compat.md` 已记录：让 SAT approval 进入
  classic Clowder Hub 需要 Clowder 侧注册/容错改动；这不是 W7a 的承诺。
- SAT 已有：thread/user owner、messages + `extra`、rich interactive block、A2A tools、
  `invocation_queue`、`thread_read_state`、operator session + CSRF、change bus、
  `?message=` focus/highlight。

因此 F090 是 **native SAT surface 的重新立项**，不是 classic Hub 兼容，也不是复活
task-first approvals 表。

## 7. 映射到 SAT

| Clowder 概念 | SAT v1 设计 | 说明 |
|---|---|---|
| producer catalog（11 producers） | `NeedsMeCatalog` + 一个 v1 producer `approval.request` | 先接一类；接口留 seam，不做插件系统 |
| 各 producer canonical store | `approval_requests` 是 v1 producer 自己的 canonical store | 不是“Hub 总表”；未来 producer 可自建 store + adapter |
| ApprovalEnvelope + 双锚 | `approval_requests` 行 + `card_message_id` + `source_message_id` | 卡片消息与 approval 行同事务提交 |
| ApprovalIngress publication | `ApprovalService.request()` 单 SQLite 事务 | 卡片是 commit point；失败整体回滚 |
| Resolution × Materialization | v1 只落 `resolution`；UI 明示“决定 ≠ 已执行” | 不建 effect engine；后续 producer 可扩展 materialization |
| Decision receipt outbox | 决定行 + deterministic system receipt message 同事务 | SAT 单 SQLite，无需 outbox |
| Needs Me producer adapter | `NeedsMeProducer` 接口 + `ApprovalNeedsMeProducer` | only explicit requests enter；no text inference |
| Unified attention coverage | `coverage: complete|partial` + 503 on unavailable | 不可用不返回空 |
| F306 runtime interaction | 不接 | v1 是审批，不是通用 question broker |
| F310 Task `entrustedWorkTaskRef` | 不接 Task；用 thread/message 坐标 | SAT 没有 TaskItem |
| F305 共享卡片 pattern | `ApprovalCard` + `NeedsMePage` 共用同一 presentation contract | 业务状态仍归 approval producer |
| classic Hub compat | 不做 | native Hub 是目标；classic 兼容另立 |

## 8. 不照搬 / 明确边界

- **不复制 Clowder proposal store。** `approval_requests` 只服务 v1 generic producer；
  不是所有未来审批的中央表。
- **不引入 TaskItem / custody / action lease。** SAT 的审批不创建 Task，不转移球权。
- **不做 approval rich block。** 使用 typed message extra + 独立 ApprovalCard；
  `kind:"approval"` 继续禁止。
- **不做自动执行。** 批准只记录决定；副作用由 requester 在后续 turn 自己执行。
- **不做通用 question broker。** 非审批问题继续留在 thread 里用普通消息/交互块。
- **不做 classic Clowder Hub 兼容。** 需要 Clowder 侧改动，超出本 feature。
- **不建第二注意力 store。** Needs Me 无表；unread 复用 `thread_read_state`。
- **不把正文 mention 当审批。** 只有显式 tool call 创建的 approval 进入 Needs Me。

## 9. 风险与建议

| 风险 | 证据/来源 | 建议 |
|---|---|---|
| 审批变成第二套 task 系统 | Clowder 明确“不是 F168 Decision Queue / 不是 Task” | v1 只做 binary operator decision；不建 Task/lease |
| Needs Me 变成 unread 克隆 | F310 明确 producer-owned eligibility | v1 只收显式 approval request；mention/hold/scheduler 不进 |
| agent 刷审批 | 工具面可被循环调用 | 每 thread/agent open cap + subjectRef 去重 |
| 批准后无 wake，动作停摆 | SAT turn-based runtime | receipt 持久化 + best-effort wake；wake 失败不改决定 |
| stale UI 重复决定 | 多 tab/手机 | revision CAS + operationId 幂等 |
| proposal 里带 secret | agent 可能贴 token | 高置信 secret 检测 + 拒绝；payload 有界 |
| 过度设计 producer 框架 | 只有一个 producer | 只定义窄接口 + 一个实现；不建动态 registry/MCP 管理面 |
| classic Hub 误以为已兼容 | legacy 空读路由 | 文档明确 native surface；legacy 保持诚实空读/移除占位 |

## 10. 对 F090 的建议

v1 做一条完整、可验证的闭环：

```text
agent 在 thread 中调用 superagentteam_request_approval
  -> approval_requests 行 + ApprovalCard 消息（同事务）
  -> Needs Me 读投影（全局、owner-scoped、exact return）
  -> operator 在 Needs Me / thread card approve/reject（CSRF + revision CAS）
  -> 决定行 + system receipt message（同事务）
  -> best-effort wake requester agent
  -> agent 下一次 turn 读到 receipt，自己决定是否执行
```

不做：自动执行、Task/custody、通用 question broker、classic Hub 兼容、第二注意力表。

---

**调研签名**：[宪宪/deepseek-flash🐾]
