# F082 Trajectory v3 — delivery evidence

Date: 2026-12-05
Owner: 宪宪 (Ragdoll/DeepSeek Flash)
Branch: `feat/f082-trajectory-semantic`
Base: `origin/superagentteam-work` @ `0c354489d`

## Goal

operator 2026-12-05：轨迹列表每一项太简略；需要 Session chain 编号/ID、耗时、工具/消息/异常、token；
单 agent 轨迹需要 `user → 模型输出 → 工具调用（输入/结果/来源/耗时，可折叠）→ 模型输出 → 结束`，
连续工具调用可折叠为 `N 条 · TOOL N`。

## Data sources

- `invocation_attempts.usage_json`：input/output/cacheRead/cacheWrite/reasoning/totalTokens/cost。
- `agent_sessions`：seq、pi_session_id、pi_session_file、message_count、status。
- pi session JSONL：assistant `thinking/text/toolCall`、`toolResult`、usage、timestamp、durationMs。
- canonical invocation/turn/attempt/message ledgers：fallback and raw record.

No new table, migration, execution path or second store.

## Changes

### Backend

- shared types: `TrajectoryUsage`, agent session summary, `model` step, tool source/outcome, `InvocationTrajectoryDetail`.
- `domains/trajectory/pi-session.ts`:
  - path must resolve under `<dataDir>/pi-sessions`;
  - max 8MB / 5000 lines / bounded strings and JSON;
  - sensitive keys redacted;
  - unknown JSONL shapes ignored.
- `domains/trajectory/project.ts`: list summaries now include agents/sessionId/seq/messageCount/usage/toolCount/errorCount.
- `domains/trajectory/semantic.ts`: per-agent semantic steps:
  - assistant thinking/text → `model` steps;
  - toolCall/toolResult → `tool` steps with args/result/source/outcome/duration;
  - model output and tools interleaved by timestamp;
  - ledger fallback when pi session file is missing/unreadable.
- `GET /api/invocation-trajectory?threadId&invocationId`: detail API with owner/thread checks.
- `GET /api/thread-trajectory`: enriched summary; no API contract removal.

### Frontend

- `TrajectoryPane` list: Session #N, full session id, duration, `N tools · N messages · N errors`, invocation id, reply preview. List intentionally omits tokens: `invocation_attempts.usage_json` is the last model call, not the turn total.
- Detail: cat/session summary, token total tiles, trigger message, model-output cards with thinking/details, tool cards with `本机/MCP/A2A/来源未知`, `通道未知`, ok/error/running, duration, expandable args/result. Detail token totals sum the per-assistant-message usage from the pi transcript (incremental); attempt usage is only the fallback when the transcript is unavailable.
- Consecutive tool steps collapse into `工具调用 N 条 · TOOL N`; click expands.
- `原始记录` tab shows canonical ledger steps.
- Fallback note when pi transcript is unavailable.

## Security / bounds

- Owner-scoped route and thread/record identity check.
- Realpath containment under `dataDir/pi-sessions`.
- 8MB file cap, 5000-line scan cap, 12k content clip, 6k JSON clip, 24-item/depth sanitization.
- Sensitive keys redacted before response.

## Verification

Worktree: `/home/ming/agent/codeteam-f037`

- `NODE_ENV=development npm run test --workspace=@superagentteam/daemon` → **681 passed / 5 skipped**.
- `NODE_ENV=development npm run test --workspace=@superagentteam/web` → **46 files / 259 tests passed**.
- `npm run typecheck --workspace=@superagentteam/web` → passed.
- `npm run build --workspace=@superagentteam/web` → passed.
- `npm run build --workspace=@superagentteam/daemon` → passed.
- `npm run check:doc-index` → 92 feature docs / 82 BACKLOG rows passed.
- Biome check on all changed TS files → passed.
- Full browser E2E → **42 passed** (isolated 3007/3016).
  - New `tests/f082-trajectory-semantic.spec.ts` 1/1 verifies session/token/list + interleaved model/tool detail + group expand + args/result + raw tab.
  - F055/F059/F081 updated for the new detail surface; F081 mobile action sheet still passes.

## Unit coverage

- `f082-trajectory-semantic.test.ts`:
  - interleaved model/tool steps from pi JSONL;
  - token/session summary;
  - args/result sanitization (`token`/`apiKey` redacted);
  - tool source/outcome/duration;
  - fallback ledger when file missing/outside;
  - outside-pi-sessions path rejected;
  - event window excludes out-of-turn messages;
  - no-ledger-usage + text/toolCall mixed assistant message counts usage once (pi usage is incremental per model call).

## API semantic note

`InvocationTrajectoryDetail.invocation.agents[].usage` remains the ledger summary usage
(last attempt call), while `InvocationTrajectoryDetail.agents[].usage` is the
transcript-aggregated turn total. The Hub detail intentionally renders the latter after
the detail request succeeds; the loading fallback shows the summary until then.
- `f059-trajectory-api.test.ts`: real worker turn list summary + detail endpoint 200/400/404 auth cases.

## Live

- PR #385 merged `c4b51f06b`; follow-up PR #387 merged `081cef3c`.
- runtime 3005/3014 deployed `081cef3c`; daemonBootId
  `692da5b8-b5fc-49b5-8e36-4d41780bcf2a`; web/session/trajectory 200; health true; write path ok.
- Live sample: `queue-测试` `thread:a77639866403233ee6ba42f39dc04cae`,
  `inv:thread:a77639866403233ee6ba42f39dc04cae:msg:890dfdf2b267304467f0e68178de9edb`.
  Agent A Session #2, 17 tools, 36 messages, 5 model segments; transcript token totals
  input 6,622 / output 3,968 / cacheRead 547,089 / reasoning 1,077 / total 557,679.
- Screenshots:
  `docs/design/F082/f082-live-3005-trajectory-list-1440.png`,
  `...detail-1440.png`, `...tools-1440.png`, `...raw-1440.png`,
  `...detail-390.png`, `...tools-390.png`.

## Visual follow-up (2026-12-05)

operator 第二轮反馈：列表回复内容置底；详情 `猫 / 会话` 改为 `会话`；工具卡去掉“跳回消息”和
“通道未知”；卡片统一白底，只有思考块保留浅蓝；恢复左侧小图标但不要图标间连线。

- TrajectoryPane list: session/duration/tools/messages/errors -> one meta line; IDs -> footer;
  reply preview -> last block.
- TrajectoryPane detail: `会话` label; brain/wrench/check left icon rail without connectors;
  no tool-card jump action or hardcoded channel chip; white card surfaces; light-blue thinking.
- Tests: web 259/259; two structural guards (reply preview is the last card child; one icon per
  semantic row) with independent red checks against the previous structure.
- PR #390 merged `3904b3c7a` (reviewed `53a6c0f4c`); CI 5/5.
- Live: runtime 3005/3014 at `3904b3c7a`; `queue-测试` 17-tool invocation verified.
  Screenshots: `docs/design/F082/f082-live-3005-v3-list-1440.png`,
  `...detail-1440.png`, `...tools-1440.png`, `...detail-390.png`.

## Font-scale follow-up (2026-12-05)

operator: some trajectory fonts were too small to read; the surface still used 8–9.5px for
meta, session/token labels, tool source/outcome and raw records.

- List: meta 11px, ID footer 10.5px, reply body 13px.
- Detail: summary labels 10.5px / values 12px; session id 10.5px; summary line 12px;
  model content 13px; tool title 12px; usage/source/outcome/duration 10.5px;
  thinking and tool args/result 11px; raw records 11px.
- Verification: web 259/259, trajectory-pane 7/7, typecheck/build; 1440/390 screenshots
  show no overflow.
- PR #392 merged `e3317d294` (reviewed `528af5913`); CI 5/5.
- Live: runtime 3005/3014 at `e3317d294`; screenshots
  `docs/design/F082/f082-live-3005-v4-list-1440.png`, `...detail-1440.png`,
  `...tools-1440.png`, `...detail-390.png`.

## Review

砚砚 approved:

- #385 final HEAD `f26958688` + delta `12473ac45` (token semantics and list/detail usage).
- #387 final HEAD `e9a997d1c` (summary token line uses detail agents; regression test proven red before fix).

## v2 follow-ups

- nested `toolResult.message.usage` is not yet included in transcript usage (conservative undercount).
- tool channel remains unknown because `StoredToolEvent` does not persist it.
- API semantic difference between `detail.invocation.agents[].usage` (ledger) and
  `detail.agents[].usage` (transcript total) is documented; consumers should use the latter.
