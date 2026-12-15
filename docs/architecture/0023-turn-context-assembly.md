---
title: "Turn context assembly — hook-based unified plan"
doc_kind: architecture
status: proposed
created: 2026-12-13
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
source_decision: "operator 2026-12-13：先按 Clowder 的 hook 思路设计 SAT 的统一 turn-context 组装层，同时把 plan.ts 改名"
---

# Turn context assembly — hook-based unified plan

## 0. 结论

- **采用 hook 思路，但不复制 Clowder 的 45 个 hook。** SAT v1 先做 **2 个 stage、约 12 个 hook** 的最小统一层。
- **daemon 统一产出 `TurnContextPlan`**：system prompt 片段（可选）、user prompt、skill plan、逐 hook trace。
- **pi kernel 保持只读。** 不把 identity / roster / MCP / skills 再复制进 daemon；pi 自己的 system prompt 与 skills XML 仍由 pi 负责。
- **先改名、再迁移。** `plan.ts` → `sop-turn-plan.ts`，它只负责 SOP slice；统一层另建 `domains/turn-context/`。
- **行为不变优先。** 迁移期用 golden prompt 对比，要求现有 fixture 的 prompt 字节级一致；不借重构顺手改 prompt 顺序。

## 1. 当前真相（as-built）

当前一轮 prompt 由以下几处拼成（F091/F093 后）：

| 层 | 当前 owner | 来源 |
|---|---|---|
| system prompt shell | pi coding-agent | 默认 system prompt + `<available_skills>`（SKILL.md frontmatter） |
| SAT L0 | `domains/system-prompt/builder.ts`（F091/F093） | per `(thread, agent)` identity / handles / agent profile / active SOP role + invariants / lead+pins / governance / A2A + optional stage；经 `--append-system-prompt` |
| SOP slice | `domains/sop-platform/sop-turn-plan.ts` | SOP header + stage bulletin + `docs/sop/<slug>.md` + workflow hints + skill plan；F093.1 起 role base prompt / agent overlay 上移 L0，不再重复 |
| thread prompt | `domains/context/assembler.ts` | thread header / participants / roster / goal / recent messages |
| L0 historical | `superagentteam-pi-adapter` | `src/l0/compiler.ts` 是未接线历史实现，不是 daemon 生产真相 |

最终 user prompt（`domains/a2a/routing/route.ts`）：

```text
sopPromptPrefix + "\n\n" + threadPrompt + priorResponses?
```

问题：

1. `plan.ts` 名字既像工作规划，又只覆盖 SOP；真正组装被拆在 3 个文件里。
2. 没有单一 `TurnContextPlan` 或逐段 trace；排查“哪段没注入”只能读代码。
3. `superagentteam-pi-adapter` 的旧 `compileL0()` 尚未接线；daemon 生产真相已是 F091/F093 的 `domains/system-prompt/`。
4. `docs/sop/develop-sop.md` 约 23KB，每轮 prepend 到 user prompt；没有 section budget。
5. 新增上下文来源只能改 TS；没有 manifest / template / resolver 的扩展点。

## 2. Goals / non-goals

### Goals

1. 一个 turn 只产出一份 `TurnContextPlan`，包含 prompt sections、skill plan、trace、warnings。
2. 显式区分 **session-static** 与 **turn-dynamic** 两类 hook。
3. hook 由 `hook.yaml` 声明，模板与 resolver 分离；新增一段上下文不必改 pipeline 主代码。
4. 每个 hook 有 fired / skipped / disabled、content hash、token estimate。
5. required hook 失败 fail-closed；optional hook 缺失只 warning + trace。
6. 迁移期行为不变，golden prompt 字节级对比。

### Non-goals

- 不复制 Clowder 的 45 个 hook、48 个模板、prompt overlay 体系。
- 不把 identity / teammate roster / MCP tool docs / skills 从 pi 手里抢过来重做。
- 不新增第二套 skill registry 或第二套 system prompt。
- 不借这次重构改变模型、prompt 文案或 SOP 语义。
- 不做运行时 hook override UI；v1 只支持 repo 内 manifest。

## 3. 架构

### 3.1 两个 stage

| stage | 频率 | 产物 | 典型 hook |
|---|---|---|---|
| `session` | 每 session 一次 | system prompt 片段（可选） | L0 role / governance |
| `turn` | 每轮 | user prompt 片段 + skill plan | thread / SOP / history / prior responses |

`session` stage 已在 F091/F093 接线：pipeline 应消费现有 `buildSystemPrompt`，而不是再编译一套 L0。

> **F091 关系：** daemon-owned `domains/system-prompt/` 的 `SystemPromptBuilder` 是 SAT
> L0 / system prompt 的 canonical 实现，通过 `--append-system-prompt` 注入 pi。
> 本设计的 `session` stage 后续应消费该 builder，而不是再编译一套 L0；`superagentteam-pi-adapter`
> 的旧 `compileL0()` 仍保留为未接线的历史实现，不作为 daemon 生产真相。

### 3.2 目录与 manifest

```text
assets/turn-context/hooks/
  s1-l0-role/
    hook.yaml
    l0-role.md
  t4-sop-role/
    hook.yaml
    sop-role.md

packages/superagentteam-daemon/src/domains/turn-context/
  types.ts        # TurnContextInput / Plan / Section / Trace
  registry.ts     # 扫描 hook.yaml，校验 id/stage/order/template/resolver
  pipeline.ts     # 执行 hook，render template，生成 trace
  resolvers.ts    # 纯函数；输入 TurnContextInput，输出 template vars
  trace.ts        # trace 序列化 / hash / token estimate
```

`hook.yaml` 最小 schema：

```yaml
id: T4
name: SOP role
stage: turn
order: 400
enabled: true
required: false
template: sop-role.md
resolver: SopRoleResolver
classification:
  safetyTier: readonly
  governanceTier: human-gated
```

校验规则：

- `id` 唯一，stage 内 `order` 唯一；
- 模板必须存在于 hook 目录或共享 templates 目录；
- `required: true` 的 resolver / template 缺失 → 该轮 fail-closed；
- `enabled: false` 只产生 disabled trace，不静默消失；
- 未知 resolver / 非法 stage → 启动期 fail-closed。

### 3.3 v1 初始 hook 集

先做能覆盖当前 prompt 的最小集，不追求 Clowder 的 45 个：

| id | stage | order | 作用 | required |
|---|---:|---:|---|---|
| `S1` | session | 100 | F091/F093 L0（identity / profile / active SOP role / thread anchor） | true |
| `S2` | session | 200 | L0 governance + A2A digest（F091/F093 builder 内已有） | true |
| `T1` | turn | 100 | thread header / participants / self | true |
| `T2` | turn | 200 | available agents roster | false |
| `T3` | turn | 300 | thread goal | false |
| `T4` | turn | 400 | SOP header + version | false |
| `T5` | turn | 500 | SOP stage bulletin | false |
| `T6` | turn | 600 | SOP narrative | false |
| `T7` | turn | 700 | workflow hints（role prompt / agent overlay 已在 F093.1 上移 L0） | false |
| `T8` | turn | 800 | thread history window | true |
| `T9` | turn | 900 | prior serial responses | false |
| `X1` | turn | — | skill plan（side output，不渲染正文） | true |

排序理由：

1. 先给“这是哪个 thread、你是谁、有哪些 agent”；
2. 再给 thread goal 与 SOP 身份 / 角色；
3. 最后放历史与 prior responses，方便按预算截断；
4. skill plan 是结构化输出，不占 prompt 正文。

> **F093.1 note：** `S1` / `S2` 不再另建模板，而是消费 F091/F093 的 canonical
> `buildSystemPrompt`；`T7` 只保留 turn 侧的 workflow hints，role base prompt 与
> agent profile 已在 L0。完整 SOP narrative 仍是 turn hook（后续按 stage 预算治理）。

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
  priorResponses: readonly PriorResponse[];
  catalog: ResolvedCatalog;
  repoRoot: string;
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
  systemPrompt: string | null;
  prompt: string;
  skillPaths: string[];
  sections: TurnContextSection[];
  trace: TurnContextTrace;
  warnings: string[];
}
```

`sop-turn-plan.ts` 保留为 **SOP hook bundle**：输入 thread + agent，输出 SOP sections / skill paths / SOP trace。`turn-context/pipeline.ts` 负责把它与 thread prompt、prior responses 合并。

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
- `TurnContextTrace` 先只进日志 / trace 文件；等形状稳定后再决定是否并入 `SopTurnTrace` 或新表。
- 顶层 `planHash` 覆盖最终 prompt + skill ids + skill hashes，避免只 hash prompt 文本。

### 3.6 失败语义

| 情况 | 行为 |
|---|---|
| manifest 非法 / 重复 id / 重复 order | 启动期 fail-closed |
| required hook 的 resolver 缺失 | 该轮 fail-closed，不调用 provider |
| required template 缺失 | 该轮 fail-closed |
| optional template 缺失 | skip + trace + warning |
| optional resolver 返回 skip | skip + trace，无 warning（预期分支） |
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

### Phase 1：pipeline 骨架 + golden 对比

- 新增 `domains/turn-context/types.ts` / `registry.ts` / `pipeline.ts`。
- 用 hook 复现当前 prompt 顺序；`route.ts` 暂时继续走旧路径。
- 新增 golden test：同一 fixture 下旧 `sopPromptPrefix + threadPrompt` 与新 pipeline 输出字节级一致。
- 失败：pipeline 不接管生产。

### Phase 2：thread prompt 迁入 hook

- `T1` / `T2` / `T3` / `T8` 接管 `buildThreadPrompt`。
- `renderSender` / `visibleTo` / truncation 语义保持不变；golden test 继续保护。
- `assembler.ts` 保留数据查询（`loadHistory`），只把“渲染”移到 hook。

### Phase 3：SOP sections 迁入 hook

- `T4`–`T7` 调用 `sop-turn-plan.ts` 作为 resolver。
- `X1` 接管 `skillPaths`。
- `SopTurnTrace` 继续输出；`TurnContextTrace` 增加 hook 级事件。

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

## 6. 风险

| 风险 | 处置 |
|---|---|
| 过度工程：为十几段 prompt 建一套 hook 框架 | 先做 12 个 hooks；pipeline 保持 200 行内；不引入 DSL / 运行时 override |
| prompt 顺序变化改变模型行为 | golden prompt 字节级对比；顺序变更单独 PR + review |
| 与 pi system prompt / skills 重复注入 | 明确 non-goal；hook 只渲染 daemon-owned 部分 |
| trace 过大 | 只存 hash / token / reason code，不存正文 |
| SOP narrative 每轮 12KB | Phase 3 加 section budget；先测量，再决定摘要或按 stage 裁剪 |
| L0 “有实现但未接线”继续误导 | 在 0023 和代码注释里明确标注；Phase 4 前不宣称 L0 生效 |

## 7. 命名

| 旧 | 新 | 说明 |
|---|---|---|
| `plan.ts` | `sop-turn-plan.ts` | 只负责 SOP slice，不再冒充全量 plan |
| `SopPlan` | `SopTurnPlan` | 与 `SopTurnTrace` 对齐 |
| `SopPlanner` | `SopTurnPlanner` | 动词 / 名词一致 |
| `createSopPlanner` | `createSopTurnPlanner` | 同上 |
| `sopPlanner` | `sopTurnPlanner` | 注入点命名一致 |
| `promptPrefix` | `sopPromptPrefix` | 明确它只是 SOP 前缀，不是最终 prompt |

统一层命名：`TurnContextAssembler` / `TurnContextPlan` / `TurnContextTrace`。  
避免 `context.ts`：会和 `domains/context/assembler.ts` 冲突。

## 8. 与 0022 的关系

- `0022-sop-platform.md` 继续定义 SOP 定义、角色、skill 分层与 thread 绑定。
- 0023 只定义 **一轮上下文如何组装**；不改变 SOP 定义格式，不新增 stage / gate。
- 0023 落地前，0022 的 prompt plan 描述仍是 as-built；落地后回写 0022 的 “每轮 prompt plan” 段，指向 0023。
