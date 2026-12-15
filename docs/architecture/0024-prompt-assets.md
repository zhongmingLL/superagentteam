---
title: "Prompt assets — 统一资产根（assets/l0 + assets/sop-assets）与总表"
doc_kind: architecture
status: active
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089, F091, F093, F094]
source_decision: "operator 2026-12-15：L0 内联段也模板化 + 一份资产总表（解决可发现性）；目录统一为 assets/sop-assets + assets/l0。"
---

# Prompt assets — 统一资产根与总表

## 0. 结论

- **单一资产根：`assets/`**（F094）。
  - `assets/l0/` — **平台 L0 模板**（SOP 无关；所有 thread / agent 共用；**不可被 SOP 覆盖**）。
  - `assets/sop-assets/<slug>/` — **per-SOP 资产**（原 `sop-assets/` 迁入；按 slug 隔离，不能跨 SOP 引用）。
- **机器定义与人类叙事位置不变**：`sop-definitions/<slug>.yaml`、`docs/sop/<slug>.md`；总表统一列出。
- **Turn-context hooks 仍是 code-owned typed registry**（`domains/turn-context/hooks.ts`，12 个），不是 `assets/` YAML manifest；这与 Clowder 45 hooks 的差异是 0023 §3.2 记录的 intentional divergence（v2 才考虑 manifest）。
- **本表是唯一资产总表**：新增/移动任何 prompt 资产时同步本表；`npm run check:prompt-assets` 校验总表与实物互相覆盖（防漂移）。

## 1. 资产总表（canonical inventory）

### 1.1 平台 L0 模板（`assets/l0/`，SOP 无关，不可覆盖）

| 资产 | 层 | 加载者 | 注入时机 | 校验 |
|---|---|---|---|---|
| `assets/l0/identity.md` | L0 identity | `buildSystemPrompt` | 每 session（`--append-system-prompt`） | `f091-system-prompt` / `f094-prompt-assets` |
| `assets/l0/profile.md` | L0 agent profile | `buildSystemPrompt` | 每 session | 同上 |
| `assets/l0/role.md` | L0 generic role boundary | `buildSystemPrompt` | 每 session（无 active SOP / 无 SOP 角色） | 同上 |
| `assets/l0/sop-role.md` | L0 active SOP role contract + invariants | `buildSystemPrompt` | 每 session（thread active binding + agent SOP 角色匹配） | 同上 |
| `assets/l0/sop-participant.md` | L0 generic participant boundary | `buildSystemPrompt` | 每 session（thread active SOP，agent 无匹配角色） | 同上 |
| `assets/l0/sop-thread.md` | L0 thread SOP anchor | `buildSystemPrompt` | 每 session（active SOP：`sop@version` / lead / pins） | 同上 |
| `assets/l0/sop-stage.md` | L0 stage signboard | `buildSystemPrompt` | 每 session（thread bulletin 存在时一行） | `F091.1` / `f091-system-prompt` |
| `assets/l0/a2a.md` | L0 A2A collaboration | `buildSystemPrompt` | 每 session | `f091-system-prompt` |
| `assets/l0/governance.md` | L0 governance | `buildSystemPrompt` | 每 session | `f091-system-prompt` |

### 1.2 per-SOP 资产（`assets/sop-assets/<slug>/`）

| 资产 | 层 | 加载者 | 注入时机 | 校验 |
|---|---|---|---|---|
| `assets/sop-assets/develop-sop/workflow-triggers.yaml` | SOP role base prompt / workflow / next_role | `createSopTurnPlanner`（`sop-turn-plan.ts`） | 每轮 turn（role base prompt 进 L0；workflow hints 进 `T7`） | `check:sop-definitions`（schema / 引用 / secret / realpath containment） |
| `assets/sop-assets/<slug>/roles/<role-id>.md` | 可选长文 role base prompt（`base_prompt_file`） | 同上 | 同上 | 同上 |
| `assets/sop-assets/<slug>/stages/<stage-id>.md` | 可选 stage hint（v2） | 预留 | 预留 | 预留 |

### 1.3 机器定义 / 叙事 / hook / 生成物（位置不变）

| 资产 | 层 | 加载者 | 注入时机 | 校验 |
|---|---|---|---|---|
| `sop-definitions/develop-sop.yaml` | SOP 机器真相（roles / stages / gates / rules / skills） | `sop-turn-plan.ts` + `sop-definition.generated.ts` | 绑定解析 / L0 invariants / turn SOP header | `check:sop-definitions`、`gen:sop-definitions` 漂移 |
| `docs/sop/develop-sop.md` | SOP 人类叙事 | `sop-turn-plan.ts` | 每轮 turn（`T6`，`sop-narrative`） | `check:sop-definitions`（存在性）/ `f089-sop-runtime` |
| `packages/superagentteam-daemon/src/domains/turn-context/hooks.ts` | turn-context hooks（12 个 typed registry） | `runTurnContextPipeline` | 每轮 turn | `f093-turn-context-pipeline`、0023 §3.3 |
| `packages/superagentteam-shared/src/types/sop-definition.generated.ts` | 编译后的 SOP 定义类型/常量 | daemon / shared | 编译期 | `gen:sop-definitions` 漂移 |

## 2. 分层规则（不可越级）

```text
L0（assets/l0/，平台宪章） > base skills > SOP（sop-definitions + assets/sop-assets + docs/sop） > task skills（v2）
```

- `assets/l0/` 是**平台层**：SOP 不能覆盖、不能替换、不能删除；`sop-assets/<slug>/` 只承载该 SOP 的 role prompt / workflow hints。
- `sop-assets` 的 slug 由 `sop-definitions/<slug>.yaml` 的 `slug` 决定；daemon 不硬编码 `develop-sop`。
- 所有路径解析都必须限制在对应根内（拒绝绝对路径 / symlink escape / 跨 SOP 引用）；缺失 fail-closed，不静默回退。

## 3. 模板语法与 L0 变量表

| 语法 | 语义 |
|---|---|
| `{{VAR}}` | 必需变量；缺失时保留原文 `{{VAR}}`（fail-loud，测试可拦截） |
| `{{?VAR}}` | 可选行变量；值为空/未提供时**整行删除**（不产生空行/残留占位符） |
| `{{?VAR}}` 出现在行内 | 该行只要有一个可选变量为空即删除整行；其余行内变量照常替换 |

| 模板 | 变量 |
|---|---|
| `assets/l0/identity.md` | `DISPLAY_NAME`、`AGENT_ID`、`ROLE_ID`、`HANDLES_LINE` |
| `assets/l0/profile.md` | `?CATALOG_SOP_BINDING`、`?CAPABILITY_TIER`、`?ROLE_DESCRIPTION`、`?STRENGTHS`、`?RESTRICTIONS` |
| `assets/l0/role.md` | `ROLE_ID`、`?CATALOG_BINDING_NOTICE` |
| `assets/l0/sop-role.md` | `ACTING_ROLE`、`SOP_REF`、`ROLE_BASE_PROMPT`、`INVARIANTS` |
| `assets/l0/sop-participant.md` | `SOP_REF` |
| `assets/l0/sop-thread.md` | `SOP_REF`、`?LEAD_ARCHITECT`、`?PINNED_ROLES` |
| `assets/l0/sop-stage.md` | `STAGE` |
| `assets/l0/a2a.md` / `assets/l0/governance.md` | — |

- 变量白名单由 `builder.ts` 的 `L0_TEMPLATE_VARIABLES` 声明；`f094-prompt-assets.test.ts` 校验模板占位符 ⊆ 白名单。
- L0 输出保持 F093 后的字节级一致（golden 测试 + `systemPromptRevision` 不变）。

## 4. 与 Clowder `assets/` 对照

| Clowder | SAT 对应 | 说明 |
|---|---|---|
| `assets/system-prompts/system-prompt-l0.md` + compile script | `assets/l0/*.md` + `builder.ts` | SAT L0 按 `(thread, agent)` 运行时渲染；模板只是文案，语义与变量在 builder |
| `assets/prompt-templates/workflow-triggers.yaml`（按 breedId） | `assets/sop-assets/<slug>/workflow-triggers.yaml` | 按 SOP slug 隔离，不按 breed |
| `assets/prompt-hooks/`（45 hooks，YAML manifest） | `domains/turn-context/hooks.ts`（12 hooks typed registry） | **不照搬**：v1 code-owned，见 0023 §3.2；`assets/` 里没有 hook manifest |
| `assets/prompt-templates/*.md`（D14 等） | `assets/l0/sop-stage.md` + `sop-turn-plan.ts` turn sections | stage 告示牌由 L0 模板渲染；SOP narrative / workflow hints 走 turn hooks |

## 5. 新增 / 修改资产 checklist

1. **改 L0 文案**：只改 `assets/l0/*.md`（需要新变量时同步 `builder.ts` 的 `L0_TEMPLATE_VARIABLES` + 本文 §3）。
2. **新增 L0 模板**：加文件到 `assets/l0/` → `builder.ts` `L0_TEMPLATE_FILES` / `L0_TEMPLATE_VARIABLES` → 本表 §1.1 + §3 → `f094-prompt-assets.test.ts`。
3. **新增 SOP**：`sop-definitions/<slug>.yaml` + `assets/sop-assets/<slug>/workflow-triggers.yaml` + `docs/sop/<slug>.md`；`check:sop-definitions` 校验。
4. **改 hook**：只改 `hooks.ts`；同步 0023 §3.3 与 `f093-turn-context-pipeline`（三处真值）。
5. 跑：`npm run check:prompt-assets`、`npm run check:sop-definitions`、`npm run check:doc-index`、daemon targeted/full tests。

## 6. 迁移注记（F094）

- `sop-assets/<slug>/...` → `assets/sop-assets/<slug>/...`（路径前缀迁移；F089 历史 feature/plan 文档保留当时路径，不再改写）。
- `packages/superagentteam-daemon/src/domains/system-prompt/templates/*.md` → `assets/l0/*.md`；daemon 通过仓库根解析，`SystemPromptOptions.templateRoot` 可覆盖（测试 seam）。
