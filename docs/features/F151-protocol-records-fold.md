---
feature_ids: [superagentteam/F151]
related_features: [superagentteam/F148, superagentteam/F056, superagentteam/F115]
topics: [ui, chat, protocol-record, folding, review]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-02
source_decision: "operator 2027-01-02（四期复盘 Q4）：review 答复为什么分成 3 个气泡显示 → 把同 turn 的协议记录（ack / verdict / gate）折叠进 response 气泡。"
---

# F151: 协议记录折叠 — 同 turn 的工具记录收进 response 气泡

> **Status: implemented — PR #700 merged `204ee32fb`（reviewed exact HEAD `8a97105c2`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53275058754` 7/7 绿、post-merge CI run `53276263372` success；runtime 部署 `204ee32fb`（boot 391）。live 复验：四期 thread 6 处「协议记录 · N 条」折叠进 response 气泡 ✓；发现 SOP 页「查看签核消息」（`?message=`）不展开折叠记录的缺口 → 修复 PR #701 merged `e1bebbabd`（exact HEAD `439bc88b4`，砚砚 approve；PR CI run `53278645361` 7/7 绿、post-merge CI run `53279112064` success）；runtime 部署 `e1bebbabd`（boot 392，health ready）→ live 复验通过：SOP 页「查看签核消息」→ 折叠 details 自动展开 + 记录 `is-jump-highlight` 高亮 + 展开后滚动到记录（视口内）✓。**

## Why

- operator 2027-01-02 四期复盘 Q4：review 的「答复」在聊天里显示成 3 个气泡（`Review verdict` + `review_gate 通过` + `[review approved → merge]` 交接卡）。
- 根因：reviewer 一个 turn 里，每个协议动作都写一条独立 durable 消息——`record_review_verdict` → verdict 记录、`record_sop_gate` → gate 记录、`ack_review_request` → ack、`post_message` → 交接卡；它们带 `extra.producerTurnExecutionId` 指向该 turn 的 response 消息（`lifecycle.turnExecutionId`）。F148 只合并了模型正文 + rich block，工具记录仍是独立气泡。
- operator 拍板做 Q4：同 turn 的协议记录折叠进 response 气泡（**数据不动**，纯 UI）。

## What

1. `lib/message-folding.ts`：`foldProtocolRecords(messages)` —— 按 `extra.producerTurnExecutionId` ↔ `lifecycle.turnExecutionId` 把协议记录归到对应 response；
   - 只折叠 typed 协议记录：`reviewVerdict` / `reviewAck` / `sopGate` / `reviewRequest` / `taskDispatch`；
   - **不折叠** A2A 私有卡片（`targetAgentIds` / `crossPost` / `multiMention` / `hold`——它们有 receipts 与专属卡片面）与普通消息；
   - response 不在当前窗口时，记录保持独立气泡（fallback）。
2. `components/chat/ProtocolRecords.tsx`：response 气泡内渲染 `<details class="st-protocol-records">`（summary `协议记录 · N 条`），每条记录：类型标签（review verdict / review ack / review request / sop gate · `<gateId>` / task dispatch / handoff）+ 时间 + `MessageContent`（可折叠）；记录上保留 `data-message-id`。
3. `MessageList.tsx`：`topLevelMessages = visibleMessages − folded.hiddenIds` 渲染；response 气泡传 `foldedRecords` + `highlightedRecordId`；`jumpToMessage` 命中折叠记录时自动展开 details、高亮（`is-jump-highlight`）并在展开后滚动到记录；`?message=` 导航（F145 SOP 页「查看签核消息」/ Observability / RightRail / Needs Me）通过 `focusMessageId` prop 触发同一条 jump 路径（live 复验发现的缺口修复）。
4. `global.css`：`.st-protocol-records` / `.st-protocol-record*` 样式 + 高亮。
5. tests：`message-folding.test.ts`（折叠 / 不折叠 handoff·plain / 无 response fallback）；`message-list.test.tsx` 断言折叠后 article 数量、details summary、`data-message-id`、handoff / standalone 保持独立。

## Acceptance Criteria

- [x] AC-1：同 turn 的协议记录（gate / verdict / ack）折叠进 response 气泡（`协议记录 · N 条` details），不再单独占气泡；数据不变。
- [x] AC-2：A2A 私有卡片（`targetAgentIds` / `crossPost` / `multiMention` / `hold`）与普通消息保持独立气泡；response 不在窗口内时记录保持独立（fallback）。
- [x] AC-3：`jumpToMessage` 命中折叠记录时自动展开 details、高亮并滚动到记录；`?message=` 导航（SOP 页「查看签核消息」）同样触发 jump（自动展开 + 高亮）。
- [x] AC-4：web 定向测试 + 全量 + `npm run check` + `build:offline` 绿。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — 纯 web 展示
- U: `packages/superagentteam-web/test/message-folding.test.ts` + `packages/superagentteam-web/test/message-list.test.tsx`
- P: n/a — 无外部 provider 调用

## Dependencies

- F148 单气泡（response 正文 / rich block 合并）；F145 SOP 页「跳签核消息」（jump 兼容）。

## Risk

- 行为面：协议记录不再独立气泡（收进 details，可展开）；a2a 卡片与普通消息不变。
- 契约面：无 API / 数据变化。
- 数据面 / 安全面 / 不可逆：无。

## Open Questions

- 无（operator 已拍板 Q4）。
