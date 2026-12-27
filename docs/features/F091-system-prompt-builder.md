---
feature_ids: [superagentteam/F091]
related_features: [superagentteam/F018, superagentteam/F089, superagentteam/F093]
topics: [system-prompt, l0, a2a, prompt-assembly, governance]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-13
updated: 2026-12-15
source_decision: "operator 2026-12-13：SAT 没有明确的 SystemPromptBuilder；参考 Clowder 统一实现 SAT 层面的 L0 prompt / system prompt（含 A2A 规则等），作为新 feature"
---

# F091: SAT SystemPromptBuilder — L0 / system prompt 统一组装

> **F093.1 follow-up（2026-12-15）：** L0 已扩展为 per `(thread, agent)`
> session 宪章：新增 agent profile（roleDescription / strengths / restrictions /
> capabilityTier）、active SOP role base prompt、精简 SOP invariants、lead
> architect / 显式 pins；role prompt / overlay 不再在 turn prompt 重复。本文下方
> 保留 F091 初始切片的边界描述，当前 as-built 以 F093 与 `0022`/`0023` 为准。
>
> **F128 follow-up（2026-12-27）：** L0 改为中文；tool 用法归 per-tool guidelines，
> `## A2A 协作` 只保留 A2A 工具直接相关条目，其余收敛到 base tool guideline。见 F128。

## Why

当前 SAT 没有明确的 system prompt builder：

- pi worker 使用 pi 默认 system prompt + `<available_skills>`；
- `SuperAgentTeam` 的 A2A 规则主要藏在工具 `promptGuidelines` 里；
- `superagentteam-pi-adapter` 的 `compileL0()` 有实现，但 daemon 生产链没有调用点；
- SOP prompt 是 user prompt 的 per-turn slice，不是 system prompt；
- agent 的身份、角色、A2A 协作纪律、治理边界没有一个统一的 SAT-level system prompt。

Clowder 的 `SystemPromptBuilder` 是兼容门面，真正组装在 hook pipeline + L0 compiler；本 feature 不复制它的 45 hooks，只补 SAT 真正缺的 **SAT-level system prompt / L0**，并保持 pi 自己的 system prompt、tools、skills 不被覆盖。

## What

1. **新增 daemon-owned `SystemPromptBuilder`**
   - 位置：`packages/superagentteam-daemon/src/domains/system-prompt/`
   - 纯函数：`buildSystemPrompt({ agent }) -> { text, revision, sections }`
   - 输出 SAT L0 段落：
     - identity：agent id / display name / role / operator attention
     - A2A collaboration：typed targets、text @ 不路由、final answer 自动提交、thread_context、hold 边界
     - governance：accepted task / AC、kernel read-only、no production data、fresh evidence
     - role contract：role 是 thread SOP 的 advisory identity；具体 role prompt / gates 仍在 SOP turn slice
     - optional SOP stage signboard：thread 有 active `bulletin.stage` 时，增加一行 `Current SOP stage`；只是告示牌
     - stage 必须命中编译后的 SOP stage 枚举；未知 / 超长值 typed abort（`sop_stage_unknown`），不静默插入 system prompt
   - 不包含：SOP narrative、SOP gates、thread history、skills XML、MCP tool docs、team roster（这些各有 owner）
   - 模板放 `src/domains/system-prompt/templates/*.md`，build 时复制到 dist。（F094 起迁至 `assets/l0/*.md`，见 `0024-prompt-assets.md`）

2. **worker 注入**
   - `pi-spawn` 把编译结果写入 worker agent dir 的 `system-prompt.md`；
   - 启动参数使用 `--append-system-prompt <path>`；
   - 不替代 pi 默认 preamble，不改变 tools / rules / skills / cwd sections。

3. **可观测**
   - `SopTurnTrace.systemPromptRevision` 记录 worker spawn 时**实际注入**的 revision；
     本轮构建值另存 `builtSystemPromptRevision` 作对照；
   - system prompt revision 变化时 pool 不复用旧 worker（pi 只在 spawn 读 append 文件），
     避免 trace 与实际注入不一致；
   - store 解析器与 builder sink 都对 stage 做枚举校验，持久化的非法 bulletin 会被丢弃，
     不进入 trace / system prompt；
   - `route_context_assembled` 日志记录 revision；
   - 不把 system prompt 正文写入日志或 trace。

4. **测试**
   - builder：known roles / generic、A2A 规则、governance、无 SOP narrative、确定性 revision；
   - stage hint：无 bulletin 时无 `## SOP stage`；有 `bulletin.stage` 时只有一行 signboard；
   - worker args：包含 `--append-system-prompt`，不包含 `--system-prompt`；
   - 现有 daemon / skills / SOP 测试全过。

## Non-goals

- 不替换 pi 默认 system prompt；不整体接管 tools/rules/skills sections。
- 不把 SOP narrative / role prompt / gates 搬进 system prompt；只允许一行 stage signboard，SOP 主体仍是 turn slice。
- 不复制 Clowder 45 hooks / 48 templates / runtime override UI。
- 不新增第二套 skill registry、MCP surface 或 team roster。
- 不做多 provider 的 native system channel；v1 只走 pi 的 append 通道。

## AC

- **AC-1**：`buildSystemPrompt` 对 architect / coder / reviewer / acceptor / generic 都产出确定文本与 `sha256-` revision。
- **AC-2**：输出包含 identity、A2A collaboration、governance、role contract 四段；thread 有 active bulletin 时额外一行 `Current SOP stage`；不包含 SOP narrative、SOP gates 或 thread history。
- **AC-3**：worker 启动参数包含 `--append-system-prompt <path>`，不包含 `--system-prompt`；文件内容等于 builder 输出。
- **AC-4**：`SopTurnTrace.systemPromptRevision` 与 worker spawn 时实际注入 revision 一致，`builtSystemPromptRevision` 记录本轮构建值；日志不包含 prompt 正文。
- **AC-5**：现有 `f089-sop-turn-plan` / `f089-sop-thread-binding` / daemon tests 全过；pi kernel 零改动。
- **AC-6**：同一 thread 的第二次 turn（session reuse）provider request 仍包含 L0；如未来 provider 行为不支持，记录为 gap，不假装生效。
- **AC-7**：real-worker `f089-sop-runtime` 的 provider request 能看到 SAT L0 / A2A 段；`SopTurnTrace.systemPromptRevision` 与注入 revision 一致，且 audit 可区分 built / injected。
- **AC-8**：thread 有 active `bulletin.stage` 时，system prompt 只有一行 `## SOP stage` signboard（stage 值正确）；无 bulletin 时没有该段；`systemPromptRevision` 覆盖该行。
- **AC-9**：`sopStageHint` 只接受编译后的 SOP stage 枚举；非枚举、含换行或超长值 → `SystemPromptError`（`sop_stage_unknown`），不得插入 system prompt；store parser 对持久化 bulletin 同样丢弃非枚举 stage；负路径测试覆盖。

## Risks

| 风险 | 处置 |
|---|---|
| 与 pi 工具 `promptGuidelines` 重复 | system prompt 只写高层 A2A 纪律；per-tool 细节留在 tool guidelines |
| system prompt 过长 | L0 控制在 ~1–2KB；不塞 SOP narrative / roster / skills |
| resume 后 system prompt 丢失 | 依赖 pi loader 每轮 rebuild；E2E 验证；不假设原生缓存 |
| roleId 任意 | 已知 SOP role 用对应 role contract；未知 role 用 generic，不 fail closed |
| prompt 正文进日志 | 只记录 revision / section hash；日志 redaction 保持 |
| 与 0023 turn-context 重叠 | F091 只做 system prompt / L0；0023 负责 turn user prompt + skill plan |

## Verification

- `npm test --workspace @superagentteam/daemon -- f091-system-prompt`
- `npm test --workspace @superagentteam/daemon -- f089-sop-runtime`
- `npm test --workspace @superagentteam/daemon -- f089-sop-turn-plan`
- `npm test --workspace @superagentteam/daemon -- f089-sop-thread-binding`
- `npm run check:doc-index`
- `git diff --check`

## Implementation record（2026-12-13）

- PR **#491** merged `bc2f62c70`（head `ba2335916`；reviewed code head `d65738bbd` +
  docs-only AC-E2E continuity `ba2335916`）。
- 实现：daemon `domains/system-prompt/` builder + 4 个模板；worker `--append-system-prompt`
  文件注入（0600）；`SopTurnTrace.systemPromptRevision`；F079 fixtures 补齐 agentConfig。
- 验证：daemon 全量 128 files / 806 tests passed；`f091-system-prompt` 4/4；
  `f089-sop-runtime` 1/1（real worker 两轮 request 含 L0/A2A，trace revision 一致）；
  `f044-route-fullstack-e2e` 15/15；doc-index 101/91；ts-imports / biome / diff clean。
- 未部署 runtime：本 feature 只改 daemon/worker prompt 组装；release / 3005/3014 部署仍按
  operator 硬门另行处理。

### F091.1 follow-up — SOP stage signboard（2026-12-14）

- Operator 确认：Clowder 的 D14 阶段提示是 per-turn system prompt 的一行 signboard；SAT 同意在 system prompt 也增加一行。
- 实现：`SystemPromptOptions.sopStageHint` + `## SOP stage` 可选段；`route.ts` 从 `SopTurnPlan.trace.stageHint` 传入；无 bulletin 时不生成；不包含 SOP narrative / gates。
- 审计修复（2026-12-14 review P2）：worker handle 携带 spawn-time revision；pool 在 revision 变化时重开 worker；`SopTurnTrace.systemPromptRevision` 记录实际注入值，`builtSystemPromptRevision` 记录本轮构建值。`f089-sop-runtime` 增加第三轮验证 stage=review 的新 snapshot；pool 单测覆盖不同 revision 不复用。
- 注入防护（2026-12-14 review P2）：stage 是闭集，不是自由文本。builder 对 `sopStageHint` 做编译后枚举校验 + 64 字符上限，未知值抛 `SystemPromptError(sop_stage_unknown)`；store parser 丢弃非枚举 bulletin，store write 返回 `stage_unknown` 而不落库。负路径测试覆盖换行注入、未知 stage、超长 stage。
- 验证：`f091-system-prompt` 覆盖有/无 stage 与 built/injected 分离；`f089-sop-runtime` real-worker 前两轮 provider system prompt 为 turn 起点 `impl`，stage 变为 `review` 后的下一轮 provider prompt 含 `Current SOP stage: review`；trace actual = built。
- 边界：这只是 signboard；stage 不控制 flow / custody / gate；完整 SOP 仍由 turn slice + gates 承担。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented `packages/superagentteam-daemon/test/f089-sop-runtime.test.ts` — real worker + mock provider;
  the first two turns' provider requests contain `SAT L0` / `A2A collaboration` /
  the turn-start `Current SOP stage: impl`; after the stage changes to review, the next turn's
  request contains `Current SOP stage: review`; `SopTurnTrace.systemPromptRevision` matches the
  injected spawn-time revision and `builtSystemPromptRevision` records the same build.
- U: n/a — this feature does not add a Hub page or user-visible control; the effect is
  observed through the provider request and runtime trace.
- P: n/a — isolated temp stack + mock Anthropic provider; no external provider or release path.
