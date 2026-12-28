---
feature_ids: [superagentteam/F128]
related_features: [superagentteam/F091, superagentteam/F093, superagentteam/F119, superagentteam/F089, superagentteam/F082]
topics: [system-prompt, l0, skills, tools, sop, token-budget, prompt-assembly]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-27
updated: 2026-12-28
source_decision: "operator 2026-12-27：当前 System prompt 三个问题——1) skills 里有些属于开发 SOP skill 要拿出去；2) SAT tools 按 base / SOP 特有分类，不要全部都加载；3) SAT L0 和 rules 大量重复。可以开个新 feature。"
---

# F128: System prompt 精简 — skills 重分层 / SAT tools base✕SOP 按需加载 / L0 与 rules 去重

> **Status: implemented — PR #643 merged `c86ec39bc`（reviewed exact HEAD `7e5c6bfc` +
> delta `7a6ec0e1`，砚砚 approve；CI run `52143236155` 7/7 绿）；runtime 部署 `c86ec39bc`
> （bootSequence 332，health 双绿，check-write ok）。** 2026-12-27 立项；Design Gate 决议见文末。
>
> **F128.1（2026-12-28，operator：`feat_index` 也是开发 SOP 工具）：** PR #645 merged
> `5055cd4f`（reviewed `d2e8e2df` + delta `6b0a7c6b`；CI `52225935416` 7/7 绿）；runtime 部署
> `5055cd4f`（bootSequence 335，health 双绿，check-write ok）；`feat_index` 移 development SOP，
> unbound tools 35 → 34。
> 基线 = live 轨迹实测（`hold ball测试` / Agent A / invocation `msg:0014a2d1…` /
> `kimi-for-coding` / 2026-12-27 21:44 CST）；token 用同一 Kimi API `prompt_tokens`
> 减基线 99 实测（非 chars/4 估算）。
> 关联：F091/F093（L0 builder）、F119（skill 分层）、F089（SOP platform）、F082（轨迹观察）。

## Why

operator 2026-12-27 对着 live 轨迹的「系统提示词」看到三个问题：

1. **skills 要重新审视**：27 个 base skill 全部进 `<skills>`，其中一部分本质是开发 SOP /
   工程方法论（如 `code-as-harness`、`writing-skills`、`self-evolution`、`eval-design`），
   未绑定 SOP 的 thread 也每轮带着。
2. **SAT tools 全部加载**：39 个 SAT tool 不区分 base 与 SOP 特有；一个未绑定 SOP 的测试
   thread（`sopTrace.sopDefinitionId=null`）也拿到 `record_sop_gate` / `request_review` /
   `update_workflow_stage` 等只在 SOP 流程才有意义的工具声明（约 2,072 tokens）。
3. **SAT L0 与 rules 大量重复**：L0 `## A2A collaboration`（8,477 字符）几乎是 `<rules>` 里
   A2A guidelines（10,651 字符）的缩写重述，同一份工具使用说明占了两份 token（约 1,957）。

结果：这条 unbound 轨迹的 system prompt 共 34,901 字符 / **8,554 tokens**，工具声明 43 个 /
**12,496 tokens**；system 侧合计 21,050 tokens，占该轮 64,387 prompt tokens 的 32.7%
（实际线路含 system 更新补丁 23,071 tokens / 35.8%）。每轮都带、每轮都付。

## Current State / 现状基线

### 组装链路

- pi `buildSystemPromptSections` 产 `preamble / tools / rules / docs / skills / cwd` 六段，加
  `--append-system-prompt` → `addendum`。
- `rules` = pi 默认 8 条 + 每个 active tool 的 `promptGuidelines`（pi 去重）+ extension
  `promptGuidelines`。
- `skills` = `--skill` 传入的 skill 描述列表（name + description + location）。daemon
  `createSopTurnPlanner` 始终传 27 个 base skill；13 个 development SOP skill 只在 thread
  有 active SOP 绑定且 agent 绑定该 SOP 时才传（`sop-turn-plan.ts`）。
- `addendum` = `domains/system-prompt/builder.ts` 编译 `assets/l0/*.md` 9 个模板（F091/F093/F094）。
- `tools` = 4 个 pi 内置（`read/bash/edit/write`）+ 39 个 SAT tool（38 个 `A2A_V1_TOOL_NAMES` +
  `superagentteam_create_rich_block`），由 worker `a2a-extension.ts` 全量注册；
  `A2A_PROMPT_GUIDELINES` 整组挂在**每一个** A2A tool 上（pi 渲染时去重成一份）。
- credential：`WORKER_CREDENTIAL_TOOL_NAMES` = 全部 39 个 SAT tool，每轮无差别 mint
  （`invoke-single-agent.ts`）。

### 实测基线（2026-12-27 21:44 CST / `hold ball测试` / Agent A / kimi-for-coding）

| 段 | 字符 | tokens | 来源 |
|---|---:|---:|---|
| preamble | 169 | 32 | pi 默认 |
| tools（说明段） | 339 | 75 | pi 默认（只列 4 个内置） |
| rules | 12,034 | 2,550 | pi 默认 8 + A2A guidelines 32 条 + rich block 3 条 |
| docs | 1,325 | 298 | pi 默认 |
| skills | 10,868 | 3,268 | 27 个 base skill |
| cwd | 38 | 14 | pi 默认 |
| addendum（L0） | 10,116 | 2,311 | daemon L0 builder（7 段） |
| **system prompt 合计** | **34,901** | **8,554** | |
| 工具声明 43 个（4 pi + 39 SAT） | 54,674 | 12,496 | request `tools` |
| **system 侧合计（有效）** | | **21,050** | |

该轮 usage：input 63,875 + cacheRead 512 = **64,387 prompt tokens**（output 156 / reasoning 31）。

### 三处问题的量化

1. **skills**：27 base 里 9 个开发/工程方法论候选 = 3,045 字符 / **879 tokens**
   （skills 10,868 → 7,823 字符、3,268 → 2,389 tokens 实测）。
2. **tools**：8 个 SOP-specific（`get_workflow_sop` / `update_workflow_stage` /
   `record_sop_gate` / `request_review` / `ack_review_request` / `record_review_verdict` /
   `track_pr` / `track_issue`）= 8,853 字符 / **2,072 tokens**（实测；base 部分 31 SAT + 4 pi
   = 10,461 tokens）。其中 `update_workflow_stage` / `record_sop_gate` 在 daemon 里**必须**有
   active SOP binding（`sop_binding_not_active`）；`get_workflow_sop` 与 review 三件套只在
   SOP 工作流里有实际语义（review 的 checks 更新只在 active binding 下生效）。
3. **L0 ↔ rules 重复**：L0 `## A2A collaboration` = 8,477 字符 / ~1,957 tokens，25 条 bullet
   与 rules 的 30 条 SAT guideline 基本一一对应；去掉该段后 L0 只剩 1,639 字符 / 354 tokens
   （实测）。另有 identity 里 `@operator` attention 句与 rules 重复。

## What

### 1. Skills 重分层（把开发 SOP skill 拿出去）

从 27 base 移出到 `layer: sop` / `sops: [development]` 的**Design Gate 确定清单（8 个）**
（`superagentteam-writing-skills` 按 operator 决议保留 base）：

| skill | 为什么不是常驻 base |
|---|---|
| `superagentteam-code-as-harness` | 证据确认重复摩擦后修 harness —— SAT 工程流程 |
| `superagentteam-self-evolution` | 复盘沉淀 Evolution Proposal / Method/Skill |
| `superagentteam-eval-design` | eval 设计 / 校准 / 干预证 |
| `superagentteam-vision-rescue` | 任务反复失败的绝境反转方法论 |
| `superagentteam-incident-response` | 不可逆事故应急响应 |
| `superagentteam-source-audit` | 外部高风险 claim 审计（docs/ADR/PPT）*边界* |
| `superagentteam-tech-writing` | 对外技术文章写作 *边界：不是开发 SOP，但也不是每轮协作必需* |
| `superagentteam-opensource-ops` | 外部 PR/issue 运营 |

**保留 base（19）**：`rich-messaging`、`identity`、`a2a`、`task`、`decision`、`evidence`、
`safety`、`context`、`memory-navigation`、`memory-search-best-practices`、
`workspace-navigator`、`schedule-tasks`、`cross-thread-sync`、`cross-cat-handoff`、
`receive-handoff-grounding`、`thread-orchestration`、`collaborative-thinking`、
`plain-language`、`writing-skills`。

实施：`manifest.yaml` 改 `layer`/`sops`；把 8 个 ID 加进 `develop-sop.yaml` 对应 stage 的
`skills[]`（`sopSkills()` 只加载 `definition.skills`，不引用就不会注入）；重生成
`sop-definition.generated.ts`，`version` 升 minor（0.13.0 → 0.14.0）；同步 F089 inventory /
base-vs-sop 与 0022 口径（catalog 40 = 19 base + 21 dev SOP）。

结果：unbound thread `<skills>` 27 → 19（10,868 → 8,160 字符 / 3,268 → 2,484 tokens，−784）；
development SOP thread 加载 19 base + 21 SOP。

### 2. SAT tools base × SOP 分类 + 按需 loadout

- **单一真相源**：`tool-surface.ts` 每个 tool spec 增 `layer: "base" | "sop"`（+ `sops`，
  可选后续 `roles`）；credential allowlist、worker loadout、rules guidelines 三处共用同一份
  分类，不各写一套清单。
- **建议分类（39 SAT；含 F128.1 `feat_index` 修正）**：
  - **base（30）**：A2A 核心 `post_message` / `cross_post_message` / `multi_mention` /
    `thread_context` / `list_agents`；`create_rich_block`；memory 3；tasks 8（含
    `close_contract_task`）；approvals 3；holds 2；`propose_thread` /
    `propose_session_handoff`；`propose_schedule`；`start_vote` / `cast_vote`；
    `workspace_navigate` / `preview_open` / `publish_image`。
  - **development SOP（9，Design Gate 确认 + F128.1）**：`get_workflow_sop`、`update_workflow_stage`、
    `record_sop_gate`、`request_review`、`ack_review_request`、`record_review_verdict`、
    `track_pr`、`track_issue`（operator 确认归 SOP）、`feat_index`（operator 2026-12-28：
    也是开发 SOP 相关工具）。
- **loadout 规则**：turn loadout = base ∪ active SOP 绑定的 SOP tools；worker 只注册/激活
  loadout 内工具；credential 的 `allowedTools` 按同一 loadout mint（未加载 tool 调用 →
  `tool_not_allowed`）。
- **worker 接线**：`pi-spawn` 传 loadout（同 F091 `systemPromptRevision` 处理：loadout 变化
  不复用旧 worker，或 pool key 包含 loadout hash）；extension 用 pi 的
  `defaultActive` / `setActiveTools` / `prepareLoadout` 表达 loadout，不新建 transport。
- **rules 跟随 loadout**：`A2A_PROMPT_GUIDELINES` 拆成 per-tool `guidelines`（跨工具不变量
  挂 base 核心工具）；pi `buildRules` 只收 active 工具的 guideline，未加载 SOP tool 的
  guideline 自动从 `<rules>` 消失。
- 结果（unbound）：tools 43 → 34（4 pi + 30 base），12,496 → 10,244 tokens（−2,252）。

### 3. L0 ↔ rules 去重（单一来源 + 中文 L0）

- 原则（Design Gate）：**tool 用法归 per-tool guidelines（`<rules>`，随 loadout 渲染）；
  L0 只保留身份 / profile / governance / role boundary；`## A2A 协作` 只保留 A2A 工具直接
  相关的条目，其他全部收敛到 base tool guideline；L0 全部改中文。**
- `assets/l0/*.md`（9 个模板）+ builder 标题/变量文案全部中文化；`## A2A 协作` 收敛为 4 条
  （typed targets / text `@` 不路由；SOP role target + `multi_mention` 设计讨论；普通最终
  回复自动提交 + `post_message` 用途；`thread_context` / `list_agents`）。
- 其余 21 条工具用法（tasks / dispatch gate / action lease / hold / approval / review /
  workflow / PR tracking / memory / vote / media / schedule / thread / handoff / feat_index）
  移入 `A2A_TOOL_POLICY` 的 per-tool `guidelines`；`@operator` attention 只在 L0 identity
  保留一份，rules 不再重复。
- 守卫：`f128-system-prompt-loadout.test.ts` 断言 L0 为中文、A2A 段只含 4 类 A2A 事实、
  L0 不含任何 per-tool guideline 原文；`f094` 中文 golden 锁定 L0 字节与 revision。
- 结果：addendum 10,116 字符 / 2,311 tokens → **1,337 字符 / 559 tokens**（−1,752）。

### 目标与实测（2026-12-28 live，`hold ball测试` / Agent A / kimi-for-coding）

| 指标 | 改前（unbound） | 改后（unbound live） |
|---|---:|---:|
| system prompt 字符 / tokens | 34,901 / 8,554 | **20,085 / 5,316（−37.8%）** |
| `<skills>` 数量 / tokens | 27 / 3,268 | 19 / 2,484（−784） |
| rules tokens | 2,550 | 1,822（−728） |
| L0 addendum 字符 / tokens | 10,116 / 2,311 | 1,411（含 `<addendum>`）/ 585（−1,726） |
| SAT tools 数量 / 声明 tokens | 39 / 12,496（含 4 内置共 43） | 30 / 10,244（含 4 内置共 34；−2,252） |
| system 侧合计 tokens（有效） | 21,050 | **15,560（−26.1%）** |
| L0 × rules 重复 | ~1,957 tokens | 0 |

（改后整段 = 部署后 live 轨迹 detail 的 `systemPrompt.text` 用同一 Kimi API `prompt_tokens` 实测；
tools = live detail `tools` 35 个声明实测。**注意**：这是既有 session 续聊；pi 会把每一版
system 更新作为 mid-conversation system 消息保留在 transcript 里，所以该轮 wire 仍含旧版
system 更新（6 条 system 消息 / 62,813 字符 / 15,569 tokens，该轮 usage input 67,258 +
cacheRead 512 = 67,770）。新 session / seal 后的 session 才会只带当前版本。旧版 F082.1
已存在同款行为，不是 F128 引入的回归。）

### 明确不做（Non-goals）

- 不改 pi kernel / `buildSystemPromptSections`；只用 pi 已有机制。
- 不做 role / stage 级工具或 skill 过滤（v1 只 base × SOP；role 过滤留后续）。
- 不改 `docs` section / pi 默认 preamble / 4 个内置工具（另立 follow-up）。
- 不删 skill 正文；不改 SOP 的 stage/gate/role 模型；不放宽 L0 身份 / 安全 / 治理铁律。
- 不做 Hub UI 改动（轨迹页展示 token 数如需要另立 follow-up）。
- 不翻译 pi-adapter 未接线的 `compileL0`（非 A2A daemon 主路径）。

## Acceptance Criteria

- [x] AC-1（skills）：8 个 skill 移 `layer: sop`（`writing-skills` 保留 base）并完成
  `develop-sop.yaml` stage `skills[]` 接线；unbound thread `<skills>` 只含 19 个 base；
  development SOP thread 含 19 base + 21 SOP；`check:sop-definitions` / `check:sop-doc-sync` /
  F119 分层测试同步更新并绿。
- [x] AC-2（tools 分类）：`tool-surface.ts` 为 39 个 SAT tool 标注 `layer`（+ `sops`）；
  base 30 / development SOP 9（含 F128.1 `feat_index`）；unbound worker 请求的 `tools` 只剩 4 pi + 30 base；
  SOP-bound worker 恢复 39；credential `allowedTools` 与 loadout 一致；调用未加载 tool 返回
  `tool_not_allowed`；loadout 变化（绑定 / 解绑 SOP）后不残留旧 worker 工具面。
- [x] AC-3（rules 跟随 loadout）：`A2A_PROMPT_GUIDELINES` 按工具拆分；unbound thread
  `<rules>` 不含 8 个 SOP tool 的 guideline；loaded tool 的 guideline 与全局不变量完整；
  pi 去重后无重复。
- [x] AC-4（L0 去重 + 中文化）：`assets/l0/*.md` 与 builder 文案全中文；`## A2A 协作` 只留
  A2A 工具直接相关条目，其他收敛到 base tool guideline；L0 无与 guidelines 重复的 bullet；
  addendum ≤ 2,400 字符（实测 1,337 字符 / 559 tokens）。
- [x] AC-5（测量与回归）：同一 live 场景重新测量并记录前后对比（system prompt / skills /
  tools / addendum tokens）；unbound / development SOP / 各角色 real-worker 请求断言；
  daemon + skills 定向测试、`npm run check`、`build:offline` 全绿；非作者 review 通过。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f128-system-prompt-loadout.test.ts`
  （skills 分层 / tool loadout / L0-rules 去重 / real-worker 请求断言）
- U: n/a — 不改 Hub Web 源码；轨迹详情沿用 F082 的 tools / systemPrompt 投影
- P: n/a — 纯本地 prompt 组装与测试；不改外部 provider 行为（token 复测只读 usage）

## Dependencies

- F089（SOP platform / skill catalog / base-vs-sop 分层）
- F091 / F093 / F094（L0 builder / per-session L0 / prompt assets）
- F119（skill 迁移与 base 分层口径）
- F082 / F082.1（轨迹 system prompt / tools 观察，测量口径）
- pi v1.4.0 既有能力：`promptGuidelines`、tool `defaultActive` / `setActiveTools` /
  `prepareLoadout`、`--append-system-prompt`、`--skill`

## Risks

| 风险 | 处置 |
|---|---|
| unbound thread 拿不到原本可用的 SOP tool（如用户让它 track 一个 PR） | base 保留通用协作工具；track_pr / track_issue 可由 operator 决定留 base；未加载时返回明确 `tool_not_allowed` |
| worker 复用导致 stale loadout | loadout 进入 pool key 或变更即回收（与 F091 `systemPromptRevision` 同款），测试覆盖绑定/解绑 |
| 移出 SOP 的 skill 没被 stage 引用导致不加载 | 同步 `develop-sop.yaml` stage `skills[]` + 重生成 + 分层测试断言 |
| 去重丢失唯一说明 | 逐条对账表 + 组合 prompt 断言（关键事实恰好一次） |
| 工具过滤后 agent 忘记规则 | guidelines 仍随 loaded tool 渲染；不删关键守卫 |
| 目标 token 不达预期 | AC 用前后实测对比，数字作为目标而非硬承诺 |

## Design Gate 决议（operator 2026-12-27 16:46 UTC）

1. **`writing-skills` 保留为 base** —— 其余 8 个按建议清单移 `layer: sop`。
2. **`track_pr` / `track_issue` 归 SOP** —— 与 workflow / gate / review 五件套共 8 个 SOP tool。
3. **v1 采用推荐默认：只做 base × SOP 两级**（不做 role / stage 级过滤）。
4. **L0**：tool 用法归 guidelines；L0 只留身份 / profile / governance / role boundary；
   `## A2A collaboration` 保留 A2A 工具直接相关的内容，其他收敛到 base tool guideline；
   L0 改中文。

## Implementation record（2026-12-27/28）

- **PR #643**（`feat/f128-system-prompt-slimming`）merged `c86ec39bce28bd1a1ea172d022060c8f6c72756d`；
  reviewed exact HEAD `7e5c6bfce683ce5fdd3df4713b6d85d88f021800`（砚砚 approve；唯一 P2 = PR
  body 的 `E2E-B` 路径前缀，已修）+ test-only delta `7a6ec0e1c68727c073ec6ffc999dd69a1818ebac`
  复审 approve；CI run `52143236155` 7/7 绿（changes / verify / tests / supply-chain /
  mcp-conformance / e2e-browser / build-check-test）。
- 代码面：`tool-surface.ts`（`A2A_TOOL_POLICY` 29 base + 9 dev SOP、per-tool guidelines、
  `resolveA2AToolLoadout`）；`workers/tool-loadout.ts`（`resolveWorkerToolLoadout` /
  `resolveThreadToolLoadout` / `credentialToolNamesFromWorkerNames`）；`pi-spawn` `--tools`；
  `pool` toolLoadout 复用门 + 回收；`turn-context` plan 记录 toolLoadout 并入 planHash；
  `turn.ts` 以 loadout 派生 credential `allowedTools`；`a2a-extension` 按 tool 注册
  guidelines；`assets/l0/*.md` + `builder.ts` 中文化；`manifest.yaml` 8 skill 移 sop +
  `develop-sop.yaml` stage skills 接线 + `v0.14.0` 重生成。
- 验证：daemon 186 files / 1220 passed（5 skipped）；skills 18；scripts 143；pi-adapter 15；
  web 442；`npm run check` 全绿；`build:offline` 全绿。
- 新增测试：`f128-system-prompt-loadout.test.ts`（策略 / loadout / `--tools` / guidelines
  scoping / L0 中文去重 / credential 推导 lockstep）；`f018-r2b` pool loadout 回收；
  `f037` unbound real-worker 请求断言 tools=35 + 无 SOP guideline；`f089-sop-runtime`
  SOP-bound real-worker 请求断言 tools=43。
- **Runtime 部署**：`c86ec39bc`，bootSequence **332**，health daemon/web true，check-write ok，
  web 200 / `/api/threads` 200；备份 `f018.db.bak-f128-runtime-20261227T1725Z`（integrity ok）。
- **Live 复测**（`hold ball测试` / Agent A / invocation `msg:…1798392361577:iovhvu` /
  kimi-for-coding）：tools **35**（无 SOP tool）；skills 8,160 字符 / 2,484 tokens；rules
  8,631 字符 / 1,822 tokens；addendum 1,411 字符 / 585 tokens；system prompt 20,085 字符 /
  **5,316 tokens**（改前 34,901 / 8,554）；system 侧合计 15,560 tokens（改前 21,050）。
  既有 session 的 wire 仍保留旧版 system 更新（见「目标与实测」注）。
- **F128.1**（operator 2026-12-28：`superagentteam_feat_index` 也是开发 SOP 相关工具）：
  PR #645 merged `5055cd4f`（reviewed `d2e8e2df` + delta `6b0a7c6b`，砚砚 approve；CI run
  `52225935416` 7/7 绿）；`tool-surface.ts` 策略 1 行（29 base + 9 dev SOP A2A）；4 个 base skill
  补 `feat_index` 的 SOP 范围说明 + 表格结构修正；runtime 部署 `5055cd4f` bootSequence 335
  （health 双绿，check-write ok；备份 `f018.db.bak-f128.1-runtime-20261228T0445Z`）；live 复核
  unbound tools=**34** / 无 feat_index，system prompt 20,085 字符 / **5,316 tokens**（−37.8%）。
- **未做 / follow-up**：fresh session 的 wire 全量复测（需 seal 或新 session）；role/stage
  级 tool 过滤；`docs` section 精简；轨迹页显示 token 数；pi-adapter 未接线的 `compileL0`。
