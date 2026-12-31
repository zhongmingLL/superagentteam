---
title: "Turn context assembly — hook-based unified plan"
doc_kind: architecture
status: active
created: 2026-12-13
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089, F093]
source_decision: "operator 2026-12-13：先按 Clowder 的 hook 思路设计 SAT 的统一 turn-context 组装层，同时把 plan.ts 改名"
---

# Turn context assembly — hook-based unified plan

## 0. 结论

- **采用 hook 思路，但不复制 Clowder 的 45 个 hook。** SAT v1 做 **2 个 stage、14 个 hook** 的最小统一层。
- **daemon 统一产出 `TurnContextPlan`**：system prompt 片段（可选）、user prompt、skill plan、逐 hook trace。
- **pi kernel 保持只读。** 不把 identity / roster / MCP / skills 再复制进 daemon；pi 自己的 system prompt 与 skills XML 仍由 pi 负责；SAT 的 A2A 花名册查询走只读 `superagentteam_list_agents`（F093.3），不塞进 L0 或每轮全量 roster。
- **先改名、再迁移。** `plan.ts` → `sop-turn-plan.ts`，它只负责 SOP slice；统一层另建 `domains/turn-context/`。
- **行为不变优先。** 迁移期用 golden prompt 对比，要求现有 fixture 的 prompt 字节级一致；不借重构顺手改 prompt 顺序。
- **F093.2 as-built（2026-12-15）：** `domains/turn-context/{types,hooks,pipeline}.ts` 已按 typed hook registry 落地；S1/S2 + T1–T10 + X1 全部有 trace；`f093-turn-context-pipeline` 与 `f018-r2-session-history` golden 守卫 byte-level 兼容。v1 不引入 YAML manifest/DSL，见 §3.2。
- **F093.3 as-built（2026-12-15）：** T2 只渲染当前 thread roster（participants + acting agent + active binding lead/pins；`human:*` 与 detached binding 排除），并指向只读 `superagentteam_list_agents`（按 `sopDefinitionId` / `roleId` / `capabilityTier` 过滤，默认 20 / 上限 50）；每轮 prompt 不再注入全量 enabled agents。
- **F095.5 as-built（2026-12-16）：** T10 在 turn prompt 注入当前 thread 的任务快照（doing > blocked > todo > done；最多 8 open + 2 done；blocked 提醒 + why；title/why 截断与 sanitize）；无任务时 skipped（`no_tasks`），既有无任务 prompt 字节不变。任务读取失败只记 `task_snapshot_unavailable` warning，不阻塞本轮。**F095.7：** 在 blocked 提醒之外增加 `⏳` ≥3 天未更新的 doing / blocked 滞留提醒（todo / done 不提醒）。**F096：** T10 只渲染 `kind=work` 任务，`pr_tracking` 任务不进入 agent prompt。
- **F109.3 as-built（2026-12-21）：** T11 在 turn prompt 注入有界 `### Memory cues (indexed scope only)` 指针块（≤6 条 / ≤1536 bytes；排除当前 thread 窗口；owner/未删过滤；无索引/异常 skipped，不失败）；`MemoryCueService` 复用 7 个 retrieval trigger，由 SOP stage/task/feature/window 生成 query。

## 1. 当前真相（as-built，F093.3 后）

当前一轮 prompt 由以下几处拼成（F091/F093 后）：

| 层 | 当前 owner | 来源 |
|---|---|---|
| system prompt shell | pi coding-agent | 默认 system prompt + `<available_skills>`（SKILL.md frontmatter） |
| SAT L0 | `domains/system-prompt/builder.ts`（F091/F093）+ `assets/l0/*.md` 模板（F094；见 0024） | per `(thread, agent)` identity / handles / agent profile / active SOP role + invariants / lead+pins / governance / A2A + optional stage；经 `--append-system-prompt` |
| SOP slice | `domains/sop-platform/sop-turn-plan.ts` → turn hooks T4–T7 | SOP header + stage bulletin + `docs/sop/<slug>.md` + workflow hints；F093.1 起 role base prompt / agent overlay 上移 L0，不再重复 |
| thread prompt | `domains/context/assembler.ts` → turn hooks T1/T2/T3/T8/T15 | `buildThreadPromptSections` 输出 header / thread roster（participants + lead/pins）/ goal / history 块 / 末尾 `## Current turn` 块（F135：trigger 消息不进 history） |
| task snapshot | `domains/tasks/snapshot.ts` → turn hook T10 | 当前 thread 的持久任务摘要（F095.5）；仅做只读上下文，不触达 gate / 球权 / 调度 |
| memory cues | `domains/memory/turn-cues.ts` → turn hook T11 | 有界历史证据指针（F109.3）；只读 memory.db + control 过滤；不自动下结论 |
| prior responses / skill plan | turn hooks T9 / X1 | T9 渲染同轮串行前序回复；X1 是 skill plan side output，不占正文 |
| 统一组装 | `domains/turn-context/pipeline.ts` | 校验 hooks → 执行 session/turn stages → 生成 prompt/sections/trace/planHash |
| L0 historical | `superagentteam-pi-adapter` | `src/l0/compiler.ts` 是未接线历史实现，不是 daemon 生产真相 |

最终 user prompt（`domains/turn-context/pipeline.ts`，`route.ts` 只做数据查询与附件收集）：

```text
turn prompt blocks (T4–T7 → T1/T2/T3/T10/T11/T12/T13/T8 → T9 → T15) joined by "\n\n" + trailing "\n"
```

> **F135 note（2026-12-31）：** `T15 Current turn`（order 950）把本轮 trigger 消息
> （`HistoryWindow.source`）渲染成 prompt 最后一个块；`## Recent messages` 只放
> history rows（最近窗口），顶部可带省略 tombstone。无 source 时 T15 skipped，prompt
> 字节与 F093.2 布局一致。

历史缺口（F093.2 前）与处置：

1. ~~`plan.ts` 名字既像工作规划，又只覆盖 SOP~~：已在 F089.4 改名为 `sop-turn-plan.ts`。
2. ~~没有单一 `TurnContextPlan` 或逐段 trace~~：F093.2 已落。
3. `superagentteam-pi-adapter` 的旧 `compileL0()` 仍未接线；daemon 生产真相是 F091/F093 的 `domains/system-prompt/`。
4. `docs/sop/develop-sop.md` 约 23KB，每轮 prepend 到 user prompt；F093.2 不改变 narrative 语义，section budget 留后续。
5. ~~新增上下文来源只能改 TS~~：F093.2 用 typed registry，新增 hook 只改 `hooks.ts`，不改 pipeline 主代码；YAML manifest 暂缓。

## 2. Goals / non-goals

### Goals

1. 一个 turn 只产出一份 `TurnContextPlan`，包含 prompt sections、skill plan、trace、warnings。
2. 显式区分 **session-static** 与 **turn-dynamic** 两类 hook。
3. hook 由声明式 typed registry 声明，resolver 与 pipeline 分离；新增一段上下文不必改 pipeline 主代码。
4. 每个 hook 有 fired / skipped / disabled、content hash、token estimate。
5. required hook 缺失 / disabled / skipped / failed 均 fail-closed；optional hook 缺失只产生 skipped trace（显式 warning 时记录）。
6. 迁移期行为不变，golden prompt 字节级对比。

### Non-goals

- 不复制 Clowder 的 45 个 hook、48 个模板、prompt overlay 体系。
- 不把 identity / teammate roster / MCP tool docs / skills 从 pi 手里抢过来重做。
- 不新增第二套 skill registry 或第二套 system prompt。
- 不借这次重构改变模型、prompt 文案或 SOP 语义。
- 不做运行时 hook override UI；v1 不引入 YAML manifest/DSL（typed registry 见 §3.2）。

## 3. 架构

### 3.1 两个 stage

| stage | 频率 | 产物 | 典型 hook |
|---|---|---|---|
| `session` | 每 session 一次 | system prompt 片段（可选） | L0 role / governance |
| `turn` | 每轮 | user prompt 片段 + skill plan | thread / SOP / history / prior responses |

`session` stage 已在 F091/F093 接线：pipeline 消费现有 `buildSystemPrompt`，而不是再编译一套 L0；F093.2 已落 turn stage。

> **F091 关系：** daemon-owned `domains/system-prompt/` 的 `SystemPromptBuilder` 是 SAT
> L0 / system prompt 的 canonical 实现，通过 `--append-system-prompt` 注入 pi。
> 本设计的 `session` stage 后续应消费该 builder，而不是再编译一套 L0；`superagentteam-pi-adapter`
> 的旧 `compileL0()` 仍保留为未接线的历史实现，不作为 daemon 生产真相。

### 3.2 目录与 typed registry（F093.2 as-built）

```text
packages/superagentteam-daemon/src/domains/turn-context/
  types.ts        # TurnContextInput / Plan / Section / Trace / Hook
  hooks.ts        # V1 typed hook registry（13 hooks）+ 纯只读 resolvers
  pipeline.ts     # 校验 registry → 执行 session/turn stages → trace/planHash
```

> **F093.2 intentional divergence：** v1 不扫描 `assets/turn-context/hooks/*/hook.yaml`，而使用 code-owned typed registry。原因：13 个平台固定 hook 不需要运行时 DSL/manifest 解析；typed registry 仍保留 `id / stage / order / required / enabled / kind / classification` 与逐 hook trace，新增 hook 只改 `hooks.ts`，不改 `pipeline.ts`。若未来需要 owner/repo 可配置 hook，再把 manifest 编译成同一 `TurnContextHook` 形状。

`pipeline.ts` 校验：

- `id` 唯一，stage 内 `order` 唯一；
- `stage` 必须是 `session` / `turn`，resolver 必须存在；
- baseline required hooks（`S1` / `S2` / `T1` / `T8`）缺失或非 required → `invalid_hook_registry` fail-closed；
- `enabled: false` 产生 disabled trace；required hook disabled/跳过/失败 → fail-closed。

### 3.3 v1 初始 hook 集

先做能覆盖当前 prompt 的最小集，不追求 Clowder 的 45 个：

| id | stage | order | 作用 | required |
|---|---:|---:|---|---|
| `S1` | session | 100 | F091/F093 L0（identity / profile / active SOP role / thread anchor） | true |
| `S2` | session | 200 | L0 governance + A2A digest（F091/F093 builder 内已有） | true |
| `T4` | turn | 100 | SOP header + version | false |
| `T5` | turn | 200 | SOP stage bulletin | false |
| `T6` | turn | 300 | SOP narrative | false |
| `T7` | turn | 400 | workflow hints（role prompt / agent overlay 已在 F093.1 上移 L0） | false |
| `T1` | turn | 500 | thread header / participants / self | true |
| `T2` | turn | 600 | thread roster（participants + lead/pins；全量经 `superagentteam_list_agents`） | false |
| `T3` | turn | 700 | thread goal | false |
| `T10` | turn | 750 | current thread task snapshot（F095.5 / F095.7 / F096；仅 work 任务；blocked + ≥3d stale 提醒；无任务时 skipped `no_tasks`） | false |
| `T8` | turn | 800 | thread history window | true |
| `T9` | turn | 900 | prior serial responses | false |
| `T15` | turn | 950 | current turn trigger（F135：`## Current turn`，prompt 最后一块；无 source 时 skipped `no_current_turn`） | false |
| `X1` | turn | 1000 | skill plan（side output，不渲染正文） | false |

排序理由：

1. 保持 F093.1 之前的 prompt 字节顺序：SOP slice → thread header/roster/goal →（有任务时）task snapshot → history → prior responses；
2. 不借 F093.2 重构改变模型看到的顺序；如未来要改为 thread-first，单独 PR + golden review；
3. skill plan 是结构化 side output，不占 prompt 正文；无 planner 配置时 X1 skipped（`skill_plan_unavailable`）。

> **F093.1 note：** `S1` / `S2` 不再另建模板，而是消费 F091/F093 的 canonical
> `buildSystemPrompt`；`T7` 只保留 turn 侧的 workflow hints，role base prompt 与
> agent profile 已在 L0。完整 SOP narrative 仍是 turn hook（后续按 stage 预算治理）。

> **F093.2 note：** `S1`/`S2` 是 audit hook，只计算 L0 角色段 / 治理段的 hash 与 token estimate，不重写 system prompt；turn hooks 才渲染 user prompt 块。hook 层只读上下文，不承载 gate authority、球权或流程控制。

> **F093.3 note：** T2 的输入仍是 `knownAgents`（enabled catalog 仅作名字 / handle 查找），但渲染集合由 `threadRosterIds(thread, participants, selfAgentId)` 限定为 thread participants + acting agent + active SOP binding 的 lead/pins；`human:*` 与 detached binding 不计入。需要 thread 外 agent 时，模型调用只读 `superagentteam_list_agents`，不把全量目录每轮注入上下文。

不放进 hook 的内容：

- pi 默认 system prompt；
- pi 的 `<available_skills>` XML；
- MCP tool 文档（pi 已有自己的 surface）；
- 身份 / roster 的二次复制（thread header 只给当前 thread 所需事实）。

### 3.4 输入 / 输出契约

```ts
export interface TurnContextInput {
  thread: Thread;
  agent: AgentConfig;
  window: HistoryWindow;
  participants: readonly string[];
  knownAgents: readonly PromptAgent[];
  priorResponses: readonly TurnPriorResponse[];
  sopTurnPlan: SopTurnPlan | null;
  maxChars?: number;
  systemPromptBuilder?: (agent: AgentConfig, options?: SystemPromptOptions) => SystemPromptBuildResult;
}

export interface TurnContextSection {
  hookId: string;
  stage: "session" | "turn";
  content: string;
  order: number;
  contentHash: string;
  tokenEstimate: number;
}

export interface TurnContextPlan {
  systemPrompt: string;
  systemPromptRevision: string;
  prompt: string;
  skillPaths: readonly string[];
  sections: readonly TurnContextSection[];
  trace: TurnContextTrace;
  warnings: readonly string[];
  sopTrace?: SopTurnTrace;
}
```

`sop-turn-plan.ts` 保留为 **SOP hook bundle**：输入 thread + agent，输出 `sopPromptPrefix` / `turnSections` / `l0` / skill paths / SOP trace。`turn-context/pipeline.ts` 消费它、thread sections 与 prior responses，产出唯一 `TurnContextPlan`。`sections` 只包含实际渲染进 user prompt 的 turn 块；session hooks 只在 `trace.stages` 里做 audit，不重写 system prompt。

### 3.5 Trace

```ts
export interface TurnContextTrace {
  planHash: string;
  stages: Array<{
    stage: "session" | "turn";
    hooks: Array<{
      hookId: string;
      status: "fired" | "skipped" | "disabled";
      contentHash?: string;
      tokenEstimate?: number;
      reasonCode?: string;
    }>;
  }>;
}
```

兼容策略：

- `SopTurnTrace` 暂不删除、不改字段；它继续作为 SOP 审计 payload 持久化。
- `TurnContextTrace` 当前由 `TurnContext` 携带，并在 `route_context_assembled` 日志写 `turn_context_plan_hash` / `turn_context_hooks_fired` / 紧凑 `turn_context_hooks`（stage + hookId + status + reasonCode）；暂不写入 DB，等形状稳定后再决定是否并入 `SopTurnTrace` 或新表。
- 顶层 `planHash` 覆盖 `systemPromptRevision` + 最终 prompt + `skillPaths` + `skillContentHashes`，避免只 hash prompt 文本。

### 3.6 失败语义

| 情况 | 行为 |
|---|---|
| registry 非法 / 重复 id / 重复 order / 缺少 baseline required hook | `invalid_hook_registry` fail-closed |
| required hook disabled / skipped / resolver 抛错 | `required_hook_disabled` / `required_hook_skipped` / `required_hook_failed` fail-closed，不调用 provider |
| optional hook 缺失或返回 skip | skipped trace（带 `reasonCode`）；显式 warning 时记录 warning |
| optional hook disabled | disabled trace，不静默消失 |
| catalog 有 error | 该轮 fail-closed（沿用当前 `skill_plan_invalid`） |
| SOP binding 与 agent 绑定冲突 | 该轮 fail-closed（沿用当前错误） |

## 4. 迁移计划

### Phase 0（本 PR）：改名 + 设计

- `domains/sop-platform/plan.ts` → `sop-turn-plan.ts`
- `SopPlan` → `SopTurnPlan`
- `SopPlanner` → `SopTurnPlanner`
- `createSopPlanner` → `createSopTurnPlanner`
- `sopPlanner` → `sopTurnPlanner`
- `promptPrefix` → `sopPromptPrefix`
- 测试文件同步改名；只改命名与模块注释，不改行为。

### Phase 1：pipeline 骨架 + golden 对比（F093.2 已落地）

- 新增 `domains/turn-context/types.ts` / `registry.ts` / `pipeline.ts`。
- 用 hook 复现当前 prompt 顺序；`route.ts` 暂时继续走旧路径。
- 新增 golden test：同一 fixture 下旧 `sopPromptPrefix + threadPrompt` 与新 pipeline 输出字节级一致。
- 失败：pipeline 不接管生产。

### Phase 2：thread prompt 迁入 hook（F093.2 已落地）

- `T1` / `T2` / `T3` / `T8` 接管 `buildThreadPrompt`。
- `renderSender` / `visibleTo` / truncation 语义保持不变；golden test 继续保护。
- `assembler.ts` 保留数据查询（`loadHistory`），只把“渲染”移到 hook。

### Phase 3：SOP sections 迁入 hook（F093.2 已落地）

- `T4`–`T7` 调用 `sop-turn-plan.ts` 作为 resolver。
- `X1` 接管 `skillPaths`。
- `SopTurnTrace` 继续输出；`TurnContextTrace` 增加 hook 级事件。

> **F093.2 as-built（2026-12-15）：** Phase 1–3 合并落地，使用 typed registry（§3.2）而不是 YAML manifest；`buildThreadPromptSections` 提供 T1/T2/T3/T8 块，`SopTurnPlan.turnSections` 提供 T4–T7 块，T9 处理 prior responses，X1 处理 skill plan side output。顺序保持 F093.1 前的字节布局，由 `f018-r2-session-history` + `f093-turn-context-pipeline` golden 守卫。

### Phase 4（已由 F091/F093 落地）：L0 接线

- F091 已把 `buildSystemPrompt` 通过 `--append-system-prompt` 接入 pi worker；
  F093.1 扩展为 per-session 宪章并移出 turn prompt 的 role/overlay 重复。
- `session` stage 直接消费 `buildSystemPrompt`；不引入 pi-adapter 的第二套 L0。
- 真实 worker provider request 断言见 `f089-sop-runtime` / `f091-system-prompt`。

### Phase 5（可选）：per-hook trace 持久化

- 先落日志 / trace artifact，再评估是否进 DB。
- trace 只存 hash / token estimate / reason code，不存 prompt 正文。

## 5. 验收

- 现有 `f089-sop-turn-plan` 测试全过；`route` / `assembler` 行为不变。
- golden prompt：迁移前后字节级一致（允许显式声明的顺序变更单独 review）。
- required hook 缺失 fail-closed；optional hook skip 有 trace。
- 一轮 A2A 实际运行后，trace 能看到每个 hook 的 fired/skipped/disabled。
- `SopTurnTrace` 字段兼容；旧 trace 可读。
- 不改 pi kernel；不改 skills manifest 语义。
- `npm run check:sop-definitions` / `check:doc-index` / daemon tests 通过。

> **F093.2 verification（2026-12-15）：** `f093-turn-context-pipeline` + `f018-r2-session-history` golden + `f089-sop-turn-plan` + `f091-system-prompt` + `f089-sop-runtime`（real worker）共 65 tests passed；daemon full 852 passed / 5 skipped。

> **F093.3 verification（2026-12-15）：** `f093-agent-roster` + `f093-turn-context-pipeline` + `f018-r2-session-history` golden + `f018-r5-a-tool-bridge` + `f018-r3-b-multi-mention` + `f025-tool-schema` 共 78 tests passed；`f018-r4-loop-guard` 6 passed；real-worker `f089-sop-runtime` + `f089-sop-turn-plan` + `f091-system-prompt` 23 passed；daemon full 136 files / 860 passed（5 skipped）。

## 6. 风险

| 风险 | 处置 |
|---|---|
| 过度工程：为十几段 prompt 建一套 hook 框架 | 先做 13 个 hooks；用 typed registry + 约 200 行 pipeline；不引入 YAML DSL / 运行时 override |
| prompt 顺序变化改变模型行为 | golden prompt 字节级对比；顺序变更单独 PR + review |
| 与 pi system prompt / skills 重复注入 | 明确 non-goal；hook 只渲染 daemon-owned 部分 |
| trace 过大 | 只存 hash / token / reason code，不存正文 |
| SOP narrative 每轮约 23KB | F093.2 暂不改语义；后续按 stage/section budget 测量后决定摘要或裁剪 |
| L0 “有实现但未接线”继续误导 | 已在 F091/F093.1 接线并写入文档；pi-adapter 旧 compiler 明确标注为历史 |

## 7. 命名

| 旧 | 新 | 说明 |
|---|---|---|
| `plan.ts` | `sop-turn-plan.ts` | 只负责 SOP slice，不再冒充全量 plan |
| `SopPlan` | `SopTurnPlan` | 与 `SopTurnTrace` 对齐 |
| `SopPlanner` | `SopTurnPlanner` | 动词 / 名词一致 |
| `createSopPlanner` | `createSopTurnPlanner` | 同上 |
| `sopPlanner` | `sopTurnPlanner` | 注入点命名一致 |
| `promptPrefix` | `sopPromptPrefix` | 明确它只是 SOP 前缀，不是最终 prompt |

统一层命名：`runTurnContextPipeline` / `TurnContextPlan` / `TurnContextTrace`。
避免 `context.ts`：会和 `domains/context/assembler.ts` 冲突。

## 8. 与 0022 的关系

- `0022-sop-platform.md` 继续定义 SOP 定义、角色、skill 分层与 thread 绑定。
- 0023 只定义 **一轮上下文如何组装**；不改变 SOP 定义格式，不新增 stage / gate。
- F093.2 已回写 `0022` 的 “每轮 prompt plan” / turn context 说明，指向本文的 as-built。
- F093.3 新增只读 `superagentteam_list_agents` 并精简 T2 roster；`0005` §3.3 工具表与 `0022` §2.7.5 同步。
