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

> **Status: implemented — PR #700 merged `204ee32fb`（reviewed exact HEAD `8a97105c2`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53275058754` 7/7 绿、post-merge CI run `53276263372` success；runtime 部署 `204ee32fb`（boot 391）。live 复验：四期 thread 6 处「协议记录 · N 条」折叠进 response 气泡 ✓；发现 SOP 页「查看签核消息」（`?message=`）不展开折叠记录的缺口 → 修复 PR #701 merged `e1bebbabd`（exact HEAD `439bc88b4`，砚砚 approve；PR CI run `53278645361` 7/7 绿、post-merge CI run `53279112064` success）；runtime 部署 `e1bebbabd`（boot 392，health ready）→ live 复验通过：SOP 页「查看签核消息」→ 折叠 details 自动展开 + 记录 `is-jump-highlight` 高亮 + 展开后滚动到记录（视口内）✓。**round 2（PR #703 merged `5342a322c`，exact HEAD `bb6e470ce`，砚砚 approve，P1/P2 零）：每条记录独立折叠（位于执行记录下面、默认收起）+ 具体命名（`sop gate · design_gate` / `post_message Architect Agent → Coder Agent` …）+ post_message 折叠；cross_post 投递卡片不变；PR CI run `53281979806` 7/7 绿、post-merge CI run `53282310670` success；runtime 部署 `5342a322c`（boot 393，health ready）；live 复验通过。**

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

### 补充（operator 2027-01-02 反馈）：记录正文去掉内层「展开」；长文本末尾给「收起」

> **Status: implemented — PR #705 merged `07c276845`（reviewed exact HEAD `30fb54cba`，砚砚 approve，P1/P2 零）；PR CI run `53285715328` 7/7 绿、post-merge CI run `53286177711` success；runtime 部署 `07c276845`（boot 394，health ready）。live 复验：post_message 折叠展开 = 全文（无内层「展开」/无 clip）；>20 行长记录（post_message / quality_gate）末尾出现 icon「收起」→ 点击收合折叠；短记录（design_gate）无收起按钮。**

- `TurnRecord` 正文直接渲染完整 `MessageContent`（不再套 `CollapsibleMarkdown`）：外层 `<details>` 折叠本身就是展开/收起，正文内不再出现「展开 / 收起」文字按钮。
- 正文过长（沿用 `shouldFoldMarkdown` 阈值：> 20 行）且已展开时：正文末尾给一个 icon-only「收起」按钮（chevron-up；`aria-label="收起"` + `title="收起"`）——点击收合该 `<details>`，并把 summary 滚回视口（`scrollIntoView` smooth/center）。
- 短记录（≤ 20 行）不显示「收起」按钮；`sop gate` 等长内容同样走该规则。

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

## 设计修订 · round 2（operator 2027-01-02 反馈，已实现）

> **Status: implemented — PR #703 merged `5342a322c`（reviewed exact HEAD `bb6e470ce`，砚砚 approve，P1/P2 零）；PR CI run `53281979806` 7/7 绿、post-merge CI run `53282310670` success；runtime 部署 `5342a322c`（boot 393，health ready）。live 复验：四期 thread 8 个 turn 按「执行记录 → 逐条折叠 → 正文」渲染（`sop gate · design_gate` / `post_message Architect Agent → Coder Agent` / `review verdict · approved` …，全部默认收起）；SOP 页「查看签核消息」→ 对应 fold 自动展开 + `is-jump-highlight` + 滚动到视口；回话回执保留；cross-post 卡片不变。**

> operator 2027-01-02 反馈（四期 thread 截图）：
> ① 折叠不要放气泡最底下 → 放「执行记录」下面；**每一条一个折叠**（默认收起）；不要写「协议记录」，写具体名称（例：`sop gate · design_gate`）；
> ② `post_message` 同处理，写 `post_message Architect Agent → Coder Agent`；`cross_post_message` 投递到其他 thread 的卡片**保持不变**（不折）——operator 2027-01-02 澄清。
> 设计稿：`docs/design/F151/turn-records-v2-mockup.html` + 截图 `docs/design/F151/f151-v2-turn-records-1280.png`。

### 布局（response 气泡内，从上到下）

1. meta（头像 / 名字 / 时间 / 引用 pill）
2. `Thinking` 行（折叠）
3. `执行记录 · N 次工具调用 · Xs` 行（折叠）
4. **本 turn 记录折叠行**（新位置 — 每条一个 `<details>`，默认收起）：
   - `▸ sop gate · design_gate` · `02:11`
   - `▸ post_message Architect Agent → Coder Agent` · `02:12`
5. 正文（`MessageContent` / 附件 / rich blocks）
6. 回话回执（保持现状，不折）

### 每记录一个折叠（默认收起）

- 一条记录 = 一个 `<details class="st-turn-record">`（替换现在「一个 `<details class="st-protocol-records">` 包全部记录」）。
- summary：chevron + **具体名称** + 右侧时间（`MM/DD HH:mm`，与消息时间格式一致）。
- 展开 = 该条记录的 `MessageContent`（原样；不再套一层「类型 + 时间」表头）。
- 界面不再出现「协议记录」文案 / 「协议记录 · N 条」summary。
- 内部命名：`ProtocolRecords` → `TurnRecords`、`foldProtocolRecords` → `foldTurnRecords`（用户不可见，纯内部）。

### summary 文案（具体名称）

| 记录 | summary |
|---|---|
| `extra.sopGate` | `sop gate · <gateId>`（例：`sop gate · design_gate`；不拼 decision，展开可见 approved / 证据） |
| `extra.targetAgentIds`（post_message） | `post_message <From> → <To>`（显示名用 `agentLabel`；多目标 `、` 连接；例：`post_message Architect Agent → Coder Agent`） |
| `extra.reviewVerdict` | `review verdict · <verdict>`（例：`review verdict · approved`） |
| `extra.reviewAck` | `review ack` |
| `extra.reviewRequest` | `review request` |
| `extra.taskDispatch` | `task dispatch` |

- 同时命中多个时优先级：`targetAgentIds`（post_message）→ `sopGate` → `reviewVerdict` → `reviewAck` → `reviewRequest` → `taskDispatch`。

### post_message 折叠（本轮新增）

- 折叠范围：agent 产出且 `extra.producerTurnExecutionId` 匹配窗口内 response `lifecycle.turnExecutionId` 的 `post_message`（`extra.targetAgentIds` 非空、非 `crossPost`/`multiMention`/`hold`）。
- **仍不折**（保持独立气泡）：`cross_post_message`（会投递到其他 thread——operator 2027-01-02 澄清：投递卡片保持不变）、`multi_mention`、`hold`、普通消息、无 `producerTurnExecutionId` / response 不在窗口内（fallback，同现在）。
- **回话回执**（「交给 Coder Agent · 收到，已回复 · 看回复 ↓」）保持现状不折叠——它是状态行不是气泡；`producedHandoffMessages` 逻辑不变（post_message 是 input + producerTurnExecutionId → 回执照常渲染）。
- post_message 折叠后不再渲染 `message-a2a-private` 独立卡片；`data-message-id` 移到折叠行（jump 仍可命中）。

### jump / 高亮（保持 & 适配）

- 每条折叠行元素带 `data-message-id`（= 记录消息 id）。
- `jumpToMessage` / `?message=`（F145 SOP 页「查看签核消息」等）命中折叠行 → 打开该条 details + `is-jump-highlight` 高亮 + 滚动到该行（F151 round 1 机制，适配单条 details）。
- 「看回复 ↓」等仍跳 response 消息本身。

### 不变

- 数据不动（纯 UI）；仍按 `producerTurnExecutionId ↔ lifecycle.turnExecutionId` 归组。
- 无 API/DB 变化；既有折叠对象（reviewVerdict / reviewAck / sopGate / reviewRequest / taskDispatch）不变。

### Acceptance Criteria（round 2）

- [x] AC-5：折叠记录渲染在「执行记录」下方、正文上方；每条记录独立折叠、默认收起；界面不再出现「协议记录」字样，summary 用具体名称（`sop gate · design_gate` 等）。
- [x] AC-6：`post_message` 同 turn 记录折叠（summary `post_message <From> → <To>`，例 `post_message Architect Agent → Coder Agent`）；`cross_post_message` 投递卡片保持不变（不折）；multi_mention / hold / 无 response fallback 仍独立；回话回执保持。
- [x] AC-7：jump（页内 + `?message=`）命中折叠记录 → 展开该条 + 高亮 + 滚动到记录。
- [x] AC-8：测试（message-folding / turn-records / message-list）+ web 全量 + `npm run check` + `build:offline` 绿；e2e 回归（f037 cross-post 卡片保持不变 / f088 / f095 / f143 / f145）。
- [x] AC-9：记录正文去掉内层「展开」（外层折叠即展开）；长内容（> 20 行）展开后正文末尾提供 icon「收起」按钮（点击收合折叠 + 滚动回 summary）；短记录无收起按钮。

## Open Questions

- 无（operator 已拍板 Q4）。
