---
feature_ids: [superagentteam/F117]
related_features: [superagentteam/F089, superagentteam/F079]
topics: [vote, a2a-tool, collaboration, agent-proactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：1-5 都做，建 5 个 task，连续完成开发（F117 start_vote）"
---

# F117: 多猫投票 — `start_vote` / `cast_vote` + 全员/超时收口

> **Status: implemented** — 依赖 F089（Agent 主动能力 P2 #5）；Clowder 参考 F079 `cat_cafe_start_vote`。

## Why

多猫讨论需要把「多选一 / 排序 / 取舍」从无限 @ 往返收敛成一次有边界的集体决定。SAT 已有
`multi_mention` 并行征询与 `collaborative-thinking`，但缺一个结构化的投票工具：谁可以投、
投了什么、是否全员已投、何时超时、最终 tally 是什么，都没有可回放的状态。

## Current State / 现状基线

- Thread / Message / Queue：`MessageStore.extra` 可持久化 `rich` card，`QueueLedgerStore.enqueue`
  支持一次 `message_wake` 多 target 并行唤醒（multi_mention 已在用）。
- Daemon 已有启动 + 周期 sweep 循环（approvals / task watcher / scheduler），可承接超时收口。
- A2A 工具面无 `superagentteam_start_vote` / `superagentteam_cast_vote`，也无 vote 持久表。

## What

1. **持久 vote（migration 032 `votes`）**：`vote_id` / `thread_id` / `question` / `options_json` /
   `voters_json` / `ballots_json` / `anonymous` / `status` / `close_reason` / `initiator_agent_id` /
   `prompt_message_id` / `result_message_id` / `deadline_at` / timestamps；partial unique index
   保证每 thread 至多一个 `active` vote。
2. **`superagentteam_start_vote`**：校验 question（1–500）、options（2–20，去重、每条 1–100）、
   voters（1–20，enabled agent + account 有效）、`anonymous`（默认 false）、`timeoutSec`（10–600，默认 120）。
   创建 vote + prompt 消息（含 prompt rich card）+ 一条多 target `message_wake` 唤醒全部 voters；
   同 `piExtToolCallId` 重放幂等。
3. **`superagentteam_cast_vote`**：校验 `voteId` 属于当前 thread、`status=active`、未过期、caller 在
   voters 内、option 合法；写入/更新 ballot；同 tool call 重放幂等。
4. **收口**：
   - 全员已投 → 立即关闭（`close_reason=all_voted`），写 system result 消息 + result rich card；
   - 到期未全员 → daemon `VoteService.sweep(now)` 关闭（`close_reason=timeout`），写 result 消息 +
     result rich card；startup 也 sweep 一次，覆盖重启期间过期；
   - 关闭后 best-effort 唤醒 initiator（result 消息作为 source），失败不影响已提交的 ballot/结果。
5. **展示**：prompt/result 通过既有 `extra.rich.blocks` card 渲染（全部选项写进 `bodyMarkdown`，
   不被 `BlockCard` 的字段展示上限截断）；匿名 vote 隐藏 ballots / pending 身份，只展示
   tally + totalVotes。

**明确不做**：手动提前结束投票、多选/权重/排序投票、跨 thread 投票、独立投票历史页、实时逐票
推送 UI（v1 用 prompt + result 两张 card 与工具结果）。

## 范围

- 在范围内：shared `VoteView` / `VoteMessageExtra` 与 `StoredMessage.extra.vote`；migration 032；
  `domains/votes/{errors,store,service}.ts`；A2A 两工具 + deps 注入 + control/guideline/L0；
  daemon startup/sweep 接线；daemon 测试 + Web card 渲染测试。
- 不在范围内：自定义投票 UI 组件/API、手动关闭工具、operator 投票通道。

## Acceptance Criteria

- [x] AC-1：`superagentteam_start_vote` / `superagentteam_cast_vote` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / guideline / L0。
- [x] AC-2：`start_vote` 校验 question/options/voters/timeout/anonymous；无 active vote 时创建
  prompt 消息 + rich card + 一条多 target wake；同 thread 已有 active vote 返回 `vote_already_active`；
  同 tool call 重放幂等。
- [x] AC-3：`cast_vote` 校验 thread/active/deadline/voter/option；全员投完自动关闭并写 result
  message + rich card；非匿名含每票明细，匿名只含 tally；关闭后 best-effort 唤醒 initiator。
- [x] AC-4：`VoteService.sweep(now)` 将过期 active vote 关闭为 `timeout`、写 result message + card、
  best-effort 唤醒 initiator；已有关闭幂等，不重复发结果。
- [x] AC-5：migration 032 up/down 干净；`votes` 表进入 canonical schema 校验；JSON/状态 CHECK 与
  partial unique index 生效。
- [x] AC-6：daemon 定向测试、Web card 渲染测试、`npm run check`、`build:offline` 全绿；非作者 review。

## AC-E2E

- B: covered — daemon vote lifecycle / replay / timeout / migration 测试。
- U: covered — `packages/superagentteam-web/test/vote-card.test.tsx` 验证 prompt/result card 通过既有 RichBlocks 渲染。
- P: n/a — 无外部 provider / 网络调用。

## Design decisions

1. **一张表 + ballots JSON**：vote 是 thread 级短生命周期状态；单行 + BEGIN IMMEDIATE 序列化够用，
   避免为 20 人小投票新增 joint table。
2. **显式 `cast_vote` 而非 `[VOTE:x]` 文本拦截**：SAT 的子回合/并行路由不统一走文本拦截；
   显式 tool 带 voteId + option，可校验、可重放、可审计。
3. **一个多 target queue entry 唤醒所有 voters**：复用 QueueProcessor 的并行 fan-out，不新造
   fan-out 机制；queue_full 时整个事务回滚，不产生半截 vote。
4. **关闭后唤醒 initiator**：voter 投完只更新表；最后一方/超时写 system result card 并唤醒
   initiator，让决定能进入下一步。唤醒 best-effort，不因 queue_full 丢结果。
5. **匿名只藏在投影**：DB 仍保留 ballots 用于审计/审计性重算，但 `VoteView` 与 result card 不输出
   voter→option 映射或 pending 身份。

## Dependencies

- F018 Queue/Message/Agent registry、F079（rich cards 渲染）、F089（Agent 主动能力清单）。

## Risk

- 超时精度受 daemon sweep 间隔约束（≤ ~30s 延迟）；cast_vote 在 deadline 后也会主动关闭并返回
  `vote_expired`，不等 sweep。
- 并发 cast：SQLite `BEGIN IMMEDIATE` 串行化，关闭用 `WHERE status='active'` 二次守卫防止重复结果。
- result 唤醒失败：结果消息已持久化，initiator 下一次 turn 仍可在 thread 看到；不阻塞收口。

## Open Questions

- 手动提前结束 / 重开投票、UI 实时 tally、operator 投票通道留后续。

## 实施记录

- 2026-12-22 实现：shared `VoteView` / `VoteMessageExtra` + `StoredMessage.extra.vote`；migration 032
  `votes`（STRICT、state/close 一致性 CHECK、options/voters JSON 约束、每 thread 单 active partial
  unique index）；`domains/votes/{errors,store,format,service}`（start/cast/sweep + prompt/result
  rich card + 匿名投影）；A2A 两工具 + surface/credential/control/guideline/L0；daemon startup +
  sweep loop 调 `runtime.votes.sweep`；Web 复用既有 RichBlocks card（无 web/src 改动）。
- 本地验证：daemon 170 files / 1136 tests、web 73 files / 427 tests、`npm run check`、
  `build:offline` 全绿；`f117-start-vote.test.ts` 覆盖 surface / 校验 / one-active / replay /
  multi-target wake / invalid voter+option / all-voted close / timeout sweep / anonymous privacy /
  migration 约束与 round-trip；`vote-card.test.tsx` 覆盖 prompt/result card（含 14 options 不截断）。
- 非作者 review：PR #598 exact HEAD `5a6348c2eab47bf4bf1f594cc741e48cb4e75dd2`，砚砚 approve，
  无 P1/P2；3 条非阻塞 P3（匿名票 DB 仍保留原始 ballots 供发起者审计，view 已隐藏；改票需新
  toolCall，同 toolCall 改票 conflict；daemon 停机跨 deadline 的 vote 在重启后 sweep 关闭，期间
  cast 会触发 `VoteExpiredSignal` 即时关闭）。
- CI：7/7 run `50876295362`（changes / verify / tests 10m19s / supply-chain / mcp-conformance /
  e2e-browser / build-check-test）全绿；base 为 F116 closeout 后最新 `bce3988cd`。
- 合入：PR #598 merged `29e8b0bb25f4ca4916e7e50f94e4f1c314b27064`；post-merge push CI `50878478125`。
- Runtime 部署：`29e8b0bb25f4ca4916e7e50f94e4f1c314b27064`，bootSequence 304，health ready，
  web 200，`runtime status --check-write` ok；migration 032 applied；部署前备份
  `f018.db.bak-f117-runtime-20261221T1916Z`，integrity ok。

