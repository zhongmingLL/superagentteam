---
feature_ids: [superagentteam/F135]
related_features: [superagentteam/F018, superagentteam/F089, superagentteam/F093, superagentteam/F134]
topics: [context, prompt, history, cursor, sop, f-14]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2026-12-31：F-14 prompt 组装顺序问题非常大（缓存命中下降、费用上升）；立项，开工。"
---

# F135: 当前 turn 置尾 + 最近历史窗口 — F-14 prompt 组装顺序修复

> **Status: implemented — PR #659 merged `e6d7a40c6`（reviewed exact HEAD `8dff5d015`）；PR CI
> run `53009937356` 全绿、post-merge CI run `53010547069` success；runtime 部署 `e6d7a40c6`
> （boot 359，health ready / check-write ok）。** 来源：SuperFinaceTeam SOP 三轮 dogfood
> findings F-14（F012 / F014 / F016 复现 3 次）。operator 确认 prompt 组装顺序问题很大并
> 立项开工。关联：F018（A2A runtime / HistoryAssembler）、F093.2（turn-context hook
> pipeline）、F134（F-12 gate freshness）。

## Why

F-14 现象：operator 发新 feature kickoff 后，architect 首轮回复「上一个 feature 已 closed /
冷启动确认无在途工作」——完全忽略新 kickoff，要 operator 再发一条纠正消息才开始。

实测 F014 prompt 约 265KB：`## Recent messages` 里 `[seq 326] 开始 F014…` 位于 ~25KB 处，
后面跟着 ~240KB 旧历史（F004→F013，尾部是 F013 的 hotfix review）；SOP stage bulletin
还写着 `stage: completion / current focus: F011 正式 closed`。模型按「尾部旧历史 +
过期状态牌」作答。

根因（代码层）：

1. `HistoryAssembler.loadHistory`（`packages/superagentteam-daemon/src/domains/context/assembler.ts`）
   增量模式只取 cursor 之后**最早**的 200 条（`getByThreadAfter(cursor, BOOTSTRAP_WINDOW)`）。
   未读消息超过窗口时，本轮触发消息不在窗口里，`rows = [source, ...rows]` 把它 prepend
   到历史块最前——新 kickoff 成了 `## Recent messages` 的第一条，后面全是更旧的消息；
2. 触发消息嵌在 `## Recent messages` 里，不是 prompt 最后一块：prompt 以旧历史 / 前序回复
   结尾（Clowder 语义是当前用户消息固定在最后：`inc.contextText` → `explicitProjection.text`）；
3. `buildThreadPromptSections` 的 `maxChars` 截断从最旧往新加、溢出处截断——保留的是最旧
   的消息、丢掉最新的；且生产路径没有传 `maxChars`，历史大小没有预算；
4. `T5` stage bulletin 来自 `thread.sopBinding.bulletin`，是 agent 用
   `superagentteam_update_workflow_stage` 维护的告示牌，不随新 kickoff 自动刷新。

## What

1. **最近窗口（recent window）。** `loadHistory` 改为取 `(cursor, upToSeq]`（bootstrap 为
   `[1, upToSeq]`）里**最近** `windowSize` 条，而不是最早的 N 条；触发消息不再 prepend。
2. **当前 turn 置尾。** `includeSourceMessageId` 的触发消息从 history rows 中分离为
   `window.source`，新增 turn-context hook `T15`（order 950）渲染成 `## Current turn`，
   位于 prompt 最末尾（T9 prior responses 之后）。A2A wake 的旧 source（seq 低于 cursor）
   同样走 `## Current turn`，不 rewind cursor。
3. **显式省略标记（tombstone）。** 最近窗口跳过更早未读消息、或 prompt budget 截断时，
   在 `## Recent messages` 顶部写明省略了多少条、从哪条 seq 开始、用
   `superagentteam_thread_context(cursor: "seq:N")` 可读回。
4. **截断保最新。** `maxChars` 预算改为从最新消息往回纳入；省略的更旧消息计入 tombstone。
5. **生产历史预算。** `runTurnContextPipeline` 默认以 `agent.contextWindow` 推导历史字符预算
   （4 chars/token × 25% 窗口，下限 20k chars），避免 200 条历史无界膨胀。

## AC

- [x] AC-1：增量 / 引导加载取「最近 N 条」：`(cursor, upToSeq]` 中最后 `windowSize` 条；
      未读超窗口时触发消息在窗口内，不再出现在 history 顶部。
- [x] AC-2：触发消息（`includeSourceMessageId`）不进入 `## Recent messages`，单独渲染为
      `## Current turn`，位置在 prompt 最末（T9 之后）；无 source 时 prompt 与原来字节一致。
- [x] AC-3：窗口省略更早消息时，`## Recent messages` 顶部有显式省略标记（数量 + seq +
      `superagentteam_thread_context` 回读指引）；省略计数只算未删除消息。
- [x] AC-4：`maxChars` 截断保留最新消息、省略最旧消息，并在顶部标记；生产默认预算来自
      `agent.contextWindow`（`contextWindow` chars，下限 20k），不再无界。
- [x] AC-5：A2A wake / post_message 的旧 source（seq < cursor）仍作为 `## Current turn`
      注入且 `boundarySeq` 不回退；processing R boundary cap 语义不变。
- [x] AC-6：existing prompt golden guard（F093.2）与 API / tool schema 不变；无 migration。
- [x] AC-7：targeted tests + daemon 全量回归 + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review 通过（PR CI + post-merge CI 全绿）。

## AC-E2E

- B: `packages/superagentteam-daemon/test/f135-prompt-order.test.ts`
- U: n/a — 仅 daemon prompt 组装，无 Hub web 源码变化
- P: n/a — 无浏览器页面行为变化；B 层用真实 SQLite MessageStore / ReadState 覆盖

## Non-goals / Risks

- 不移植 Clowder 的完整 smart window（burst 检测、anchors、evidence recall、tool scrub）；
  本次只对齐 F-14 必需的三件事：最近窗口、tombstone 标记、当前 turn 置尾。
- 不改变 `seenCursor` / `mentionAck` 语义（仍是 v2）；delivery cursor 仍是唯一 cursor。
- 不自动改写 `sopBinding.bulletin`（告示牌仍由 agent 通过
  `superagentteam_update_workflow_stage` 维护）；本次只保证当前 turn 指令在 prompt 末尾。
- 最近窗口跳过的更早未读消息会被 ack 越过（与 Clowder smart window 一致），模型可通过
  `superagentteam_thread_context` 回读；如需全文回放可后续加 summary / anchor。
- 预算按字符估算（4 chars/token，与 `pipeline.ts` 现有 `tokenEstimate` 一致），中文场景
  为近似值。

## 需求点 Checklist

- [ ] 立项文档 + BACKLOG 行 + docs/README 索引先于实现
- [ ] `MessageStore.countByThreadRange`
- [ ] `HistoryAssembler.loadHistory` 最近窗口 + source 分离 + `omittedEarlier`
- [ ] `buildThreadPromptSections` 截断保最新 + 顶部 tombstone + currentTurn 段
- [ ] `T15 Current turn` hook + pipeline 预算默认值
- [ ] 测试：最近窗口 / F-14 复现 / A2A wake / 截断 / pipeline 末位 / count
- [ ] 回归：targeted + daemon full + `npm run check` + `build:offline`
- [x] 非作者 exact-HEAD review、merge、部署 / 验收、BACKLOG / README 真相同步

## Evidence

- **实现位置**：
  - `packages/superagentteam-daemon/src/domains/context/assembler.ts`
    （`loadHistory` 最近窗口 / `source` 分离 / `omittedEarlier`；`buildThreadPromptSections`
    截断保最新 + 顶部 tombstone + `currentTurn`；`historyPromptBudgetChars`）
  - `packages/superagentteam-daemon/src/domains/messages/store.ts`
    （`countByThreadRange`）
  - `packages/superagentteam-daemon/src/domains/turn-context/hooks.ts`（`T15 Current turn`）
  - `packages/superagentteam-daemon/src/domains/turn-context/pipeline.ts`
    （传递 `sourceMessage` / `omittedEarlier`；默认 `maxChars` 预算）
  - `packages/superagentteam-daemon/src/domains/a2a/routing/route.ts`
    （memory cues 补回 source；`row_count` 仍计本轮送达消息数）
- **TDD RED**：实现前 `f135-prompt-order` 10/11 失败（最近窗口、source 分离、
  `## Current turn`、T15、截断保留最新均缺失）。
- **TDD GREEN**：`NODE_ENV=development npm test --workspace @superagentteam/daemon --
  f135-prompt-order` 12 tests 通过（最近窗口 / F-14 复现 / bootstrap upToSeq /
  A2A wake 不回退 / 省略标记与计数 / 截断保最新 / T15 置尾 / golden 字节 / hook registry）。
- **受影响回归**：f018-r2-session-history、f093-turn-context-pipeline、
  f073-thread-routing-goal、f095-task-snapshot、f109-turn-cues、f111-sop-observability、
  f116-session-handoff → 7 files / 77 tests 通过；f045-context-history-e2e 2 tests 通过。
- **full-stack E2E**：f021-busy-live、f037-fullstack-e2e、f044-route-fullstack-e2e、
  f053-queue-steer-fullstack-e2e、f056-interactive-rich-block-fullstack、f059-trajectory-api、
  f086-scheduler-wake-e2e、f087-hold-command-e2e、f090-approval-fullstack → 9 files /
  26 tests 通过（需先 `build:offline` 生成 coding-agent dist）。
- **daemon 全量**：`NODE_ENV=development npm test --workspace @superagentteam/daemon` →
  193 files passed / 4 skipped，1262 tests passed / 5 skipped，exit 0。
- **工程检查**：`NODE_ENV=development npm run check` exit 0（biome 顺手改到的 6 个无关
  文件已恢复）；`NODE_ENV=development npm run build:offline` exit 0（pinned catalog
  hydrate from `nix/model-catalog.json`）。
- **Review**：砚砚 exact-HEAD `8dff5d01521aa3e89fed0d76481b550e07398266` approve
  （P1/P2 零，3 条 P3 放行：omitted 计数含 visibility 过滤、预算/窗口截断合并计数未单测、
  Current turn 无字节预算——均不阻塞）。
- **PR / CI**：PR #659 merged `e6d7a40c6d545c8c8f41bb1f53adcbd742f71172`；PR CI run
  `53009937356`（changes / verify / tests / supply-chain / mcp-conformance / e2e-browser /
  build-check-test）全绿；post-merge CI run `53010547069` success。
- **部署验证**：runtime 更新到 `e6d7a40c6`，bootSequence 359；`/health` ready，
  `runtime status --check-write` ok（daemon pid 2025610 / web pid 2025611）。
