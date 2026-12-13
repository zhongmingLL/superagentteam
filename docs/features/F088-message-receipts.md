---
feature_ids: [F088]
related_features: [F018, F029, F075, F080]
topics: [message-receipt, dispatch, lifecycle, hub, clowder-parity]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-08
updated: 2026-12-08
source_decision: "operator 2026-12-08: 下一个，做一下消息回执功能，参考 clowder；截图指向消息下方的「收到，已回复」与引用块的「跳到原文」"
---

# F088: Message receipts — Clowder-style delivery / reply receipts

## Why

SuperAgentTeam 已经有 durable 投递真相：input message 的
`lifecycle.input.dispatchRefs` 记录每个 target 的 `dispatched` → `settled`，
response message 记录 `processing` / `completed` / `failed` / `interrupted` /
`canceled`。F029 目前只在 **agent-authored** 消息上显示「发送给 X · 已送达/已回复」，
用户消息没有回执；也没有「收到，正在回…」「收到，回复失败」等 Clowder 式逐 target
状态和跳转到回复的入口。

operator 的截图明确指向 Clowder 的两处交互：

1. 用户消息下方的 `布偶猫 收到，已回复`（以及 agent 消息下方的
   `交给 缅因猫 22:45 收到，已回复`）。
2. 引用回复块里的 `跳到原文`。

## Clowder 参考结论

- `MessageDispatchAvatars.tsx` 从 `lifecycle.dispatchRefs` +
  `lifecycle.response` + active runs 投影每个 target 的 receipt：
  - `收到，正在回…`（processing）
  - `收到，已回复`（completed）
  - `收到，回复失败` / `已取消` / `回复中断`
  - `已送达`（dispatched，尚无 response）
  - `排队交给…` / `发送中…`（queue）
- 用户消息回执无 `交给` 前缀；agent 消息回执有 `交给` / `同时交给` 前缀。
- receipt 显示 target avatar、名字、必要时的时间（超过 60s 才显示），并链接到
  exact linked response（`看回复 ↓`）。
- 引用块显示 `跳到原文`，跳回被引用消息。

## 用户结果

- 用户发出消息后，消息下方显示接收 agent 的逐 target 回执：
  `F064 Agent 收到，已回复`；处理中显示 `收到，正在回…`；失败/取消/中断如实显示。
- agent 发给另一个 agent 的消息显示 `交给 F064 Agent 收到，已回复`，并保留
  「私人消息 / A2A」归属。
- 有回复时显示 `看回复 ↓`，点击滚动到 exact response 并短暂高亮。
- 引用回复块显示 `跳到原文`，点击回到被引用消息。
- 没有 target / dispatchRef 的消息不显示空回执行；multi-mention 汇总卡保持原样。

## 范围

### Phase 1（本 feature）

- F088.1：新增 `MessageReceipts` 投影组件，消费现有
  `lifecycle.input.dispatchRefs` + `lifecycle.response`，逐 target 渲染状态。
- F088.2：用户消息回执（右对齐、无 `交给` 前缀）；agent 消息回执（左对齐、
  `交给` / `同时交给` 前缀）；private A2A footer 改为同一回执语义。
- F088.3：`看回复 ↓` + `跳到原文` 的消息跳转与短暂高亮。
- F088.4：单元测试 + Playwright E2E + 1440/390 截图 + 文档同步。

### 非目标

- 不新增 per-message「已读」状态；`agent_read_state` 是 thread/agent delivery cursor，
  不是本 feature 的 message read receipt。
- 不改 `messages` / `dispatchRefs` schema，不改 queue/route/settlement 语义。
- 不重做 multi-mention 汇总卡；它已有 per-target 状态。
- 不新增 i18n；沿用现有中文 UI。

## 数据与状态映射

唯一真相仍是 message lifecycle；Hub 只做投影：

| 数据 | 状态文案 |
|---|---|
| `extra.targetAgentIds` 有 target，但尚无 dispatchRef | `等待送达` |
| dispatchRef `phase=dispatched`，无 response | `已送达` |
| dispatchRef `phase=dispatched`，response `processing` | `收到，正在回…` |
| dispatchRef `phase=settled`，response `completed` | `收到，已回复` |
| dispatchRef `phase=settled`，response `failed` | `收到，回复失败` |
| dispatchRef `phase=settled`，response `canceled` | `收到，已取消` |
| dispatchRef `phase=settled`，response `interrupted` | `收到，回复中断` |
| dispatchRef `phase=settled`，response 不可见 | `已回复` |

同一 target 多次 attempt 时取最新 dispatchRef；response 优先按
`dispatchRef.responseMessageId` 匹配，回退 `turnExecutionId` + target 精确匹配。

## 验收标准

- [x] AC-1：用户消息带 settled dispatchRef + completed response 时，消息下方显示
  `<Agent> 收到，已回复`，且 `看回复 ↓` 滚动到 exact response。
- [x] AC-2：dispatched/processing 显示 `收到，正在回…`；failed/canceled/interrupted
  分别显示对应文案；无 response 的 dispatched 显示 `已送达`；无 ref 显示 `等待送达`。
- [x] AC-3：agent-authored A2A 消息显示 `交给 <Agent>` 回执；private A2A 气泡保留
  「私人消息」归属，不冒充公开回复。
- [x] AC-4：引用回复块显示 `跳到原文`，点击滚动到被引用消息；不存在的引用仍显示
  `原消息不可见`。
- [x] AC-5：无 target / 无 dispatchRef 的普通消息不显示空回执行；multi-mention 汇总卡
  和现有消息操作不回归。
- [x] AC-6：web typecheck / unit / build 全绿；Playwright E2E 覆盖用户回执 + 跳转；
  1440/390 截图存 `docs/design/F088/`。
- [x] AC-7：同 thread 的 agent response 若产生 `post_message`，handoff 回执显示在
  源 agent response 下方（`extra.producerTurnExecutionId` 链接）；源 response 在当前
  窗口时 private A2A 气泡不重复显示；cross-thread `cross_post` 保留自身回执。
- [x] AC-8：agent response 在头部显示来源 pill（`回复 <sender>: <snippet>`），
  位于 name/time 之后、操作工具栏之前；点击展开为气泡上方的完整来源块，右侧
  `跳到原文`，再点来源块收起。新 response 写 `reply_to`，历史 response 由 migration
  016 从 `invocation_records.source_record_id` 回填。
- [x] AC-E2E：Playwright 在当前 worktree 的隔离 stack 跑真实 thread 页面，断言 receipt
  文案、`看回复` 跳转和 `跳到原文` 跳转；unit 只作补充。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented: `packages/superagentteam-daemon/test/f018-r3-a-post-cross-post.test.ts`（A2A `producerTurnExecutionId` 链接）。
- U: implemented: `packages/superagentteam-web/e2e/tests/f088-message-receipts.spec.ts` + `packages/superagentteam-web/test/message-list.test.tsx`（receipt + 跳转；1440/390）。
- P: n/a — 无 provider/worker 链路；E2E 使用隔离 test stack。

## Post-done follow-up 2026-12-08 — agent response handoff receipt

co-creator 指出 Clowder 参考截图里的回执位于**源 agent 消息**下方；第一版只在独立的
A2A input 气泡上显示回执。follow-up：

- A2A `post_message` / `cross_post_message` 在 input message 的 `extra` 写入
  `producerTurnExecutionId`（caller turn execution）。
- Hub 对同一 thread、由某个 response turn 产出的 A2A input，把 handoff 回执渲染在
  源 response 下方；源 response 可见时 private A2A 气泡抑制重复回执，源 response
  不在窗口时仍回退到 A2A 气泡。
- cross-thread `cross_post` 的源 response 在另一个 thread，保留 cross-post 气泡自身
  回执（跨 thread 聚合留后续）。
- 验证：daemon A2A 8/8、web message-list 40/40、E2E `f088-message-receipts` 1/1；
  截图 `f088-receipts-1440.png` 已显示源 agent response 下方的 `交给 ...`。

## Post-done follow-up #2 2026-12-08 — agent response source pill/block

co-creator 要求 agent 消息显示「回复了谁的消息」，形态对齐 Clowder：

- 收起态：agent 头部 name/time 后、操作工具栏前显示来源 pill `↩ <sender>: <snippet>`；
  点击 pill 展开。
- 展开态：完整来源块出现在头部下方、气泡上方，右侧 `跳到原文`；点击来源块收起。
- 数据：Phase B 创建 response 时写 `replyTo: prepared.sourceMessageId ?? prepared.sourceRecordId`；
  migration 016 用 `invocation_records.source_record_id` 回填历史 response。
- 验证：daemon migration/response 测试 42/42；web 56 files / 319 tests；E2E F080 6/6 +
  F088 1/1；截图 `f088-agent-source-collapsed-1440.png` / `f088-agent-source-expanded-1440.png`。
- PR #453 merged `5c5e13cc1`；runtime 3005/3014 部署 `5c5e13cc1`（bootSequence 226，
  health `runningRevision` 一致）。实机 `a2a-测试2` 验证：46 条 agent response 显示来源 pill；
  收起态 `↪ operator @agentB ...` 在头部、操作工具栏前；点击展开完整来源块；`跳到原文`
  命中源消息并出现 `is-jump-highlight`；点击来源块可收回。
- 实机 390 发现来源 pill 挤压 sender/time 换行；follow-up #3（PR #454 merged `8ab86c582`）加
  `.st-message-sender` / `.st-message-meta time` 不收缩规则，390 收起态名称与时间保持单行。
  runtime 3005/3014 部署 `8ab86c582`（bootSequence 227，`runningRevision` 一致）；
  390 实机 computed style 确认 sender/time `white-space: nowrap; flex: none`，
  snippet `overflow:hidden / text-overflow:ellipsis`，最终部署包截图已更新。
  实机截图：`f088-live-3005-agent-source-collapsed-1440.png`、
  `f088-live-3005-agent-source-expanded-1440.png`、
  `f088-live-3005-agent-source-collapsed-390.png`（修复后，修复前对照
  `f088-live-3005-agent-source-collapsed-390-before.png`）。
- review P3：migration 016 down 会清空 live Phase B 已写的 `reply_to`；已在 migration
  头注释记录 down 只与旧 revision 配套使用的边界。

## 风险与回滚

- **呈现变更**：只改 Hub 投影层，不改 message / dispatchRefs / settlement 真相；
  回滚 ≤1 commit。
- **链接列**：response 可能不在当前分页窗口；找不到时不显示 `看回复`，不伪造跳转。
- **兼容性**：旧消息没有 dispatchRefs 或 targetAgentIds 时保持不显示，不影响现有气泡。
- **性能**：回执投影只遍历当前窗口消息；每个消息最多一个 target（multi-mention 走汇总卡），
  不做额外请求。

## 验证计划

- `packages/superagentteam-web`: `npx tsc -p tsconfig.json --noEmit`、`npx vitest run`、
  `npm run build`。
- `packages/superagentteam-web/e2e`: 新增 `tests/f088-message-receipts.spec.ts`，
  使用 harness 的隔离 thread + seeded user/response messages。
- 实机：runtime 部署后，用真实 thread 验证用户消息回执、agent A2A 回执、`看回复` 和
  `跳到原文`；保存 1440/390 截图。

## 进展

- 2026-12-08：立项；确认复用现有 `dispatchRefs` / response lifecycle，不新增后端状态。
- 2026-12-08：实现 `MessageReceipts` 投影 + 组件；用户消息右对齐回执、agent A2A
  `交给` 回执、private A2A 保留「私人消息」；`看回复 ↓` / `跳到原文` 滚动并高亮。
- 验证：web typecheck pass；56 files / 317 tests pass；production build pass；
  Playwright `f088-message-receipts.spec.ts` 1/1 + F080 回归 6/6；
  截图 `docs/design/F088/f088-receipts-1440.png`、`f088-receipts-390.png`。
- 2026-12-08：runtime `3270d69dc` 部署；真实 thread `hold ball测试` 实机显示
  3 条 `收到，已回复` + 1 条 `已送达`（截图 `f088-live-3005-receipts-1440.png`）。
  实机点 `看回复` 发现 imperatively 加的 highlight 会被 `setPinned(false)` 触发的
  React re-render 清掉；改为 React state 驱动 `is-jump-highlight`，unit/E2E 复验。
- 2026-12-08：PR #447 merged `3270d69dc`；follow-up #448 merged `ec7a2abab`。
  runtime 部署 `ec7a2abab`（bootSequence 222）；真实 thread `hold ball测试`
  3× `收到，已回复` + 1× `已送达`；实机点击 `看回复` 后 DOM 确认
  `is-jump-highlight` 命中 exact response。F088 done。
- 2026-12-08：co-creator 指出 agent 消息回执应显示在源 agent response 下方
  （Clowder 截图）。follow-up：A2A input 写 `extra.producerTurnExecutionId`；
  Hub 在源 response 下渲染 handoff 回执并抑制 private 气泡重复；daemon A2A 8/8、
  web message-list 40/40、E2E F088 1/1。PR #450 merged `bdd8c3e72`；runtime
  部署 `bdd8c3e72`（bootSequence 224）；真实 `a2a-测试2` 新 post_message 验证：
  源 Agent B response 下方显示 `交给 Agent A 收到，已回复`，private A2A 气泡不重复；
  截图 `f088-live-agent-handoff-receipt-1440.png`。
- 2026-12-08：co-creator 要求 agent 消息显示「回复了谁」，按 Clowder 两态实现：
  头部来源 pill → 点击展开为气泡上方完整来源块；Phase B 写 response `reply_to`，
  migration 016 回填历史 response；daemon 42/42 + web 319 + E2E 7/7。待 PR/部署。
- 2026-12-08：PR #453 merged `5c5e13cc1`；runtime 部署（bootSequence 226）；真实
  `a2a-测试2` 46 pills，展开/收起/跳到原文/highlight 全部 verified。实机 390 发现
  sender/time 被 pill 挤压换行，follow-up #3（PR pending）修复并补 down migration 边界注释。
- 2026-12-08：follow-up #3 PR #454 merged `8ab86c582`；runtime 部署（bootSequence 227）；
  390 最终部署包复验：名称/时间单行、pill 摘要 ellipsis；1440 展开/跳转/highlight 回归通过。
