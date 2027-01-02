---
feature_ids: [superagentteam/F153]
related_features: [superagentteam/F059, superagentteam/F082, superagentteam/F111, superagentteam/F131, superagentteam/F135]
topics: [trajectory, prompt, pi-session, hub-ui]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM 5.3 Flash)"]
created: 2027-01-03
updated: 2027-01-03
source_decision: "operator 2027-01-03：之前轨迹感觉还少了 prompt，每 turn 注入 prompt？"
---

# F153: 轨迹显示每 turn 注入的 prompt

> **Status: implemented** — PR #712 merged `af6683e1a`（reviewed exact HEAD `6ce0a175` /
> 基线合并 `efc8a065`，砚砚 approve，无 P1/P2）+ follow-up PR #714 merged `0459d0098`
> （reviewed exact HEAD `945936923`，砚砚 approve；head+tail 截断）；CI 全绿；runtime 部署
> `0459d0098`（boot 399，health 双绿，check-write ok）。2027-01-03 立项。关联：F059
> （trajectory 投影 / API）、F082/F082.1/F082.1b（轨迹详情重放）、F135（turn prompt 组装顺序）、
> F131（全量分页）。

## Why

operator 2027-01-03 看轨迹详情时发现少了 prompt：「之前轨迹感觉还少了 prompt，每 turn 注入 prompt？」

已核事实：

- **每 turn 都会向模型注入一份 prompt**：daemon `runTurnContextPipeline` 组装 turn prompt
  （SOP bulletin / project overlay / SOP narrative / workflow hints / thread 头 / memory cues /
  `## Recent messages` / `## Current turn`，F135 顺序）→ 作为 pi worker 的 `prompt` RPC 发给模型 →
  pi 把它持久化成 session JSONL 里的 `role:"user"` message。
- 轨迹详情已重放 **system prompt**（F082.1）与 **工具声明**（F082.1b），但
  `readPiTranscript` 只解析 `assistant` / `toolResult` / `system` 三种 role——`role:"user"`
  的每轮 prompt 没进 DTO；UI 里只有「触发消息」的 160 字预览。
- live 抽查（2027-01-02 runtime 数据）：turn prompt 约 22k–74k 字（p50 33k、20–44 个 H2 段）；
  1558 条 attempt 中 prompt 已交付的 100% 能在 `[turn.startedAt, turn.endedAt]` 内找到对应
  user message（4 条带 steer 追加，6 条窗口前 5 秒是上一轮的 user message）。
  2026-12（F135 历史窗口预算之前）的 152 条 prompt 里 95 条 >128k（p50 208k、max 338k）——
  超限不能只保留开头，否则末尾的 `## Current turn` / 触发消息会被切掉，故采用 head+tail。

## What

- **daemon**：`readPiTranscript` 额外重放 turn 窗口内的 `role:"user"` 消息（text part 拼接，
  总长 ≤128k，超限保留头 96k + 尾 32k、中段内联标记）；`projectInvocationDetail` 只取
  `[turn.startedAt, turn.endedAt]` 内的消息，按 `## ` H2 分段（fence 代码块内不切），
  段 ≤32k，超限标 `truncated`；返回
  `TrajectoryAgent.prompts`（第一条是本轮提示词，之后是 steer / 追加提示）。
- **Hub `TrajectoryPane`**：每个 agent 增「本轮提示词」折叠块（`N 段 · M 字`、段列表、
  `Current turn` 段默认展开、复制全文）；steer 追加提示另起「追加提示」块（默认展开）；
  transcript 无 user message 时不显示。
- **不重建历史 prompt**：只重放 pi transcript 的 user message；不改 prompt 组装、不新增存储、
  不写日志 / telemetry。

## 验收标准

- [x] AC-1：`GET /api/invocation-trajectory` 的 `agents[]` 返回 `prompts?: TrajectoryTurnPrompt[]`
      （`text` / `sections` / `capturedAt` / `contentHash` / `truncated?`）：从 pi session JSONL
      的 `role:"user"` 消息重放，只取该 turn 窗口内（排除 5s 预读里上一轮的 user message、
      排除 turn 结束后的下一轮 user message）；mid-turn steer 消息按时间顺序排在后面。
- [x] AC-2：分段按 markdown H2（`## `）切分，fence 代码块内的 `## ` 不切；段 ≤32k、总 ≤128k，
      超限 `truncated=true` 并在 UI 标「已截断」；超限保留头 96k + 尾 32k（中段内联标记，
      末尾 `Current turn` 不丢）。
- [x] AC-3：Hub `TrajectoryPane` 每个 agent 显示「本轮提示词」块（段列表、`Current turn`
      默认展开、复制）；追加提示显示为「追加提示」块；transcript 无 user message 时不显示、不伪造。
- [x] AC-4：daemon unit + web unit + `npm run check` + `build:offline` 全绿；独立 review 覆盖最终 HEAD。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f153-trajectory-turn-prompt.test.ts`
- U: covered — `packages/superagentteam-web/test/trajectory-pane.test.tsx`
- P: n/a — 纯本地 transcript / API / UI；无外部 provider 调用

## Implementation record（2027-01-03）

- **PR #712** `feat(F153): replay per-turn prompt into trajectory detail` — merged `af6683e1a`
  （base `90a3c9e30` + F152 基线 merge）；reviewed exact HEAD `6ce0a175`，砚砚 approve（无 P1/P2，
  3 条 info）；CI run `53327778187` 7/7 绿（基线合并后 run `53328895471` 7/7 绿）。
- **PR #714** `fix(F153): keep prompt tail when truncating oversized turn prompts` — merged
  `0459d0098`；reviewed exact HEAD `945936923`，砚砚 approve；CI run `53329736045` 全绿。
- **Live 复核**（runtime `0459d0098`，boot 399，health 双绿，check-write ok）：
  - `thread:5b31fd4bd77066ece8aa6da3ad6f7692` 的 338k prompt（`coder-agent`）→ `prompts[0]`
    128,028 字 / 29 段 / `truncated=true`，末段 `F016 派发…` 4,578 字，尾 = 原 prompt 结尾
    （`…F013 2 周升级 review（due 2027-01-12）。`）✓
  - 2027-01 正常 prompt（≤74k）不触界；2026-12 巨 prompt 保留头 96k + 尾 32k。

## Dependencies

- F059（trajectory 投影 / API）、F082 / F082.1 / F082.1b（轨迹详情重放）、F135（turn prompt 组装顺序）、
  F131（全量分页）

## Non-goals

- 不按当前 builder / 配置重建历史 prompt（会与当时实际注入不一致）。
- 不做工具结果全文 / raw JSONL 全文查看器。
- 不把 prompt 正文写进日志 / telemetry；只在 owner-scoped invocation detail 返回。

## Risk

- **隐私**：prompt 正文只在 owner-scoped 的 invocation detail 返回，沿用 F082 的鉴权与日志 allowlist。
- **大 payload**：单 prompt 可能 70k+ 字（历史 prompt 可达 338k）；有界截断（段 32k / 总 128k，
  超限头 96k + 尾 32k），列表 API 负载不变。
- **归因窗口**：user message 必须落在 turn 窗口内；live 验证（1558 attempts）无漏配，窗口前 5 秒
  的上一轮 user message 被排除。

## Open Questions

- 无。
