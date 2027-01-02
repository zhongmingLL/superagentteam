---
feature_ids: [superagentteam/F150]
related_features: [superagentteam/F056, superagentteam/F146, superagentteam/F031]
topics: [rich-block, interactive, decision, group-submit]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-02
source_decision: "operator 2027-01-02（四期复盘 Q1）：两个拍板 block 要点两次、触发两次 architect；应像 Claude Code 一样所有待拍板项一个一个选好后再点提交，才触发下一次回答。"
---

# F150: 拍板批量提交 — interactive `groupId` 同组一次提交

> **Status: implemented — PR #700 merged `204ee32fb`（reviewed exact HEAD `8a97105c2`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53275058754` 7/7 绿、post-merge CI run `53276263372` success；runtime 部署 `204ee32fb`（boot 391，health ready）。live 复验（临时 thread 2 个同 groupId interactive block）：一组渲染 + 共享「提交拍板（还有 N 题未选）」（未选完禁用）→ 选完启用 → customInput 空提交内联报错（不发请求）→ 填字提交 `POST /api/messages/:id/rich-block-groups/:groupId/respond` 202 → 一条用户消息（`\n` 拼接）+ 全组 block disabled 持久化 ✓。**

## Why

- operator 2027-01-02 四期复盘 Q1：architect kickoff 附了 2 个 interactive 拍板 block，operator 点了两次 → 两条用户消息（seq 9 / 10）→ 两次 architect turn（179s + 35s）；第二条还晚于 boundary，把 design_gate 逼到下一轮才签。
- SAT F056 的 interactive 契约是「一 block 一题一提交」（无 groupId / 批量提交）；Clowder 的交互是「所有待拍板项逐题选好后，一次提交再触发下一次回答」（groupId 批量）。
- operator 拍板：把拍板交互做成同组一次提交（Q1）。

## What

1. shared `RichInteractiveBlock` 加 `groupId?: string`；`parseInteractiveBlock` 透传 `groupId`。
2. daemon 新路由 `POST /api/messages/:messageId/rich-block-groups/:groupId/respond`，body `{ answers: [{ blockId, selectedIds, customInput? }] }`：
   - answers 必须恰好覆盖该 group 的全部 interactive block（缺答 / 重复 / 外来 block → 422 `selection_invalid`；group 不存在 → 404）；
   - 逐 block 复用 `validateInteractiveSelection` + `buildInteractiveResponseText`，按块 `\n` 拼成**一条**用户消息 → 一次 `ingress.submit`（一次 wake）；确定性 message id 以 `group:<groupId>` + 各 block 选择派生；
   - 提交后 `updateRichBlockStates` 一次写入把组内所有 block 置 `disabled: true` + selectedIds；
   - 已答 block → 409 `block_disabled`；CSRF / 其它错误映射同 single respond（抽出 `failForIngressError` 共用）。
3. `MessageStore.updateRichBlockStates`（单次写多条 block 状态）。
4. web：`RichBlocks` 识别同 `groupId` 的 interactive block → `BlockInteractiveGroup`（每题一题卡 + 一个共享「提交拍板」按钮；缺题时禁用并显示「提交拍板（还有 N 题未选）」；customInput 必填校验；成功后「已提交选择」）；`onRespondGroup` 经 `RichBlocks → MessageRow → MessageList → ThreadPage → chat store → messageApi.respondToRichBlockGroup` 接线；本地状态一次把所有组内 block 置 disabled。
5. SOP 0.18.0 → 0.19.0：`kickoff-operator-decision-interactive` 规则补「同一次拍板的多个问题用相同 groupId 归组，operator 一组选完后一次提交（一条用户消息 / 一次唤醒）」；`superagentteam-decision` / `rich-messaging` skill + architect base_prompt 同步；`gen:sop-definitions` 重生成 + 版本断言更新。
6. `superagentteam_create_rich_block` tool description 补 groupId 说明。

## Acceptance Criteria

- [x] AC-1：同 groupId 多题一次提交 → 只产生**一条**用户消息（各题文本 `\n` 拼接）→ 只触发一次 wake；组内 block 全部 disabled + selectedIds 持久化。
- [x] AC-2：group 校验：缺答 / 重复 / 外来 block → 422；未知 group → 404；已答 → 409；无 CSRF → 403。
- [x] AC-3：web 同组只显示一个「提交拍板」按钮（不出现逐题确认按钮）；未选完禁用；customInput 必填；成功后「已提交选择」。
- [x] AC-4：非分组 interactive（无 groupId）行为不变（既有 F056 测试全绿）。
- [x] AC-5：SOP 0.19.0 + decision / rich-messaging skill + architect prompt + generated 同步；check:sop-definitions / check:sop-doc-sync / check:prompt-assets 绿。
- [x] AC-6：daemon 定向测试 + web 定向测试 + `npm run check` + `build:offline`。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f150-rich-block-group-respond.test.ts`
- U: `packages/superagentteam-web/test/rich-blocks-interactive.test.tsx`
- P: n/a — 无外部 provider 调用

## Dependencies

- F056 interactive rich block response；F146 拍板流程；F031 rich block producer。

## Risk

- 契约面：`RichInteractiveBlock` 增 optional `groupId`（additive）；新 group 路由 additive；single respond 不变。
- 行为面：无 groupId 的 block 渲染/提交行为不变（既有测试回归）；group 内 confirm 也可（选择后由组提交按钮一起交）。
- 数据面 / 安全面 / 不可逆：无（沿用 CSRF + 同源 + 校验）。

## Open Questions

- 无（operator 已拍板 Q1）。
