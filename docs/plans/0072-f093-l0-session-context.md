---
title: "F093 implementation plan — per-session L0 layering"
doc_kind: plan
status: implemented
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F093
related_features: [superagentteam/F089, superagentteam/F091, superagentteam/F092]
---

# F093 implementation plan

## 1. Goal

把 SAT 当前「通用 L0 + 每轮 user prompt 重复 role/overlay」升级为
**per `(thread, agent)` session 稳定 L0 + 动态 turn slice**，同时不复制
Clowder 45 hooks、不改 pi kernel、不新增状态机。

## 2. Scope

- F093.1（本片）：L0 扩容、去重、trace/revision 保护、B 层验证。
- F093.2（已合入 PR #507 / `ed8a91060`）：`0023` 最小 2-stage hook pipeline + golden prompt。
- F093.3（已合入 PR #508 / `2fde3a2d6`）：只读 `superagentteam_list_agents` + 精简 thread roster。

## 3. Work units

### W1 — machine definition invariants

- `scripts/superagentteam/sop-definitions-lib.mjs` 编译 `gateOperatorHardGates`（从 gate
  `operator_hard_gates` 派生，按 gate id 排序；空 gate 不输出）。
- `npm run gen:sop-definitions` 更新
  `packages/superagentteam-shared/src/types/sop-definition.generated.ts`。
- 更新 `scripts/superagentteam/sop-definitions-lib.test.mjs` 或既有校验测试，验证 determinism。

### W2 — SOP L0 context

- `packages/superagentteam-daemon/src/domains/sop-platform/sop-turn-plan.ts`
  在 `SopTurnPlan` 增加结构化 L0 context：active SOP id/version/revision、
  acting role、role base prompt + hash、lead architect、显式 pins、gate
  authorities、human-only authorities、operator hard gates。
- `sopPromptPrefix` 去掉 `### SOP role:` 与 `### Agent overlay`，保留 SOP
  header / stage bulletin / narrative / workflow hints。
- `SopTurnTrace` 继续记录 `roleBasePromptHash` / `roleOverlayHash`；不改 DB schema。

### W3 — System prompt builder

- `packages/superagentteam-daemon/src/domains/system-prompt/builder.ts`
  接受完整 `AgentConfig` + `SystemPromptOptions.sop`（来自 `SopTurnPlan`）。
- 新增/更新模板：
  - identity：displayName / id / role / handles；
  - profile：roleDescription / strengths / restrictions / capabilityTier；
  - sop-role：active SOP role base prompt + SOP invariants，或 generic boundary；
  - sop-thread：active SOP id@version / lead architect / pins；
  - 保留 a2a / governance / 可选 sop-stage signboard。
- 清洗元数据换行、限制长度、声明元数据是数据；不输出 secret / accountRef。
- `systemPromptRevision` 覆盖新 L0 段；revision 在 profile / SOP / lead / pin /
  stage 变化时变化，在其他 agent catalog 改动时不变。

### W4 — route wiring + tests

- `domains/a2a/routing/route.ts` 把 `sopTurnPlan.l0` 传入 system prompt builder；
  更新 builder 测试 seam 签名。
- 更新 `f091-system-prompt.test.ts`：新增 L0 role/profile/invariants/generic/
  sanitization/revision 用例。
- 更新 `f089-sop-turn-plan.test.ts`：断言 L0 context 与 prefix 去重。
- 更新 `f089-sop-runtime.test.ts`：真实 daemon + pi worker + mock provider
  system prompt 断言新 L0，user prompt 不含重复 role/overlay。

### W5 — truth sync

- 更新 `docs/architecture/0022-sop-platform.md` 与 `0023` 的 L0 split 说明
  （F093.1–F093.3 已落地；SOP narrative 按 stage 切片仍留后续）。
- 更新 `docs/README.md`、`BACKLOG.md` 与 F093 status。

## 4. Key decisions

| 决定 | 选择 | 理由 |
|---|---|---|
| L0 作用域 | per `(thread, agent)` session | SAT SOP 绑定在 thread；session 天然隔离 A/B thread |
| roster | 不进入 L0；F093.3 用只读工具 | 避免 catalog 变更触发全量 L0 revision 抖动与 token 爆炸 |
| SOP narrative | 暂留在 turn slice | 23KB 稳定长文不适合 L0；F093.2 再按 hook/stage 治理 |
| stage signboard | 保留 F091.1 一行 system 行 | 延续 operator 已确认的 D14 语义；其余动态内容走 turn |
| profile 长度 | 有界 + inline 清洗 | operator 可控元数据仍需防注入与预算失控 |

## 5. Verification

- `NODE_ENV=development npm install --ignore-scripts`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f091-system-prompt f089-sop-turn-plan f089-sop-runtime`
- `npm run check:sop-definitions`
- `npm run check:doc-index`
- `node scripts/check-ts-relative-imports.mjs`
- `git diff --check`
- 生成物：`npm run gen:sop-definitions` 后 `git diff --exit-code` 对账。

## 6. Review routing

- 改 system prompt / SOP prompt plan / generated SOP contract：runtime + governance
  meta-risk；作者不自审。默认请砚砚（GLM 5.3 Flash）做非作者 review，覆盖 exact
  HEAD；若需要 prompt 语义视角再加墨墨，但默认只选一个独立验证源。

## 7. Rollback

- `F093.1` 无 DB migration；回退 builder 输入/模板和 route 传参即可回到 F091
  行为。生成类型新增可选字段向后兼容，可随代码一起回退。
- F093.2 / F093.3 均已落地且无 DB migration，分别可独立回退：回退 F093.3
  即撤掉 `superagentteam_list_agents` 并恢复全量 roster；回退 F093.2 即恢复
  F093.1 的旧组装路径。

## 8. F093.1 implementation record（2026-12-15）

- W1–W5 已落地：`gateOperatorHardGates` codegen；`SopTurnPlan.l0`；扩展
  `SystemPromptBuilder`；route 接线；0022/0023/F091/F093/README/BACKLOG 同步。
- 验证：daemon targeted 23/23、daemon full 843 passed / 5 skipped、scripts
  101 passed、静态门禁 + tsc + web typecheck + browser smoke 全绿、L0 约 682
  tokens。
- 下一步：F093.2 接 `0023` 最小 2-stage TurnContextPlan（session 消费 F091/F093
  builder，turn hooks 接管 thread/goal/stage/history/prior/skill plan）；F093.3
  加只读 `superagentteam_list_agents` 并精简 roster。

## 9. F093.2 implementation record（2026-12-15）

- 工位：`/home/ming/agent/codeteam-f093-hooks`，分支 `feat/f093.2-turn-context-hooks`，base `1f523981b`。
- 落地：`domains/turn-context/{types,hooks,pipeline}.ts`（2-stage typed registry，12 hooks）；`buildThreadPromptSections`；`SopTurnPlan.turnSections`；`createContextAssembler` 接入 pipeline 并记录 plan hash/fired count；`0023` 更新为 active as-built（typed registry 替代 YAML）。
- 验证：targeted 5 files / 65 tests；daemon full 135 files / 852 passed（5 skipped）；scripts 101 passed；静态门禁 + tsc + web + browser-smoke + diff-check 全绿。
- 下一步：F093.3 只读 `superagentteam_list_agents` + 精简 thread roster；SOP narrative stage budget 仍留后续。

## 10. F093.3 implementation record（2026-12-15）

- 工位：`/home/ming/agent/codeteam-f093-roster`，分支 `feat/f093.3-agent-roster`，base `ed8a91060`，PR #508 merged `2fde3a2d6`。
- 落地：`A2A_V1_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / `A2A_PROMPT_GUIDELINES` 增加只读 `superagentteam_list_agents`；`tool-service.ts` 增加 `listAgentsFromRegistry`（enabled/minimal fields/deterministic sort/limit 20–50）与 `list_agents` allowlist；`control.ts` 接通 dispatch；`context/assembler.ts` 的 `threadRosterIds` 把 T2 裁剪为 participants + acting agent + active binding lead/pins（`human:*` 与 detached 排除）并指向 `list_agents`；`a2a.md` / T2 hook 名称同步。
- 验证：`f093-agent-roster` 6 例、`f093-turn-context-pipeline` 9 例、`f018-r2-session-history` golden 等 targeted 6 files / 78 tests；`f018-r4-loop-guard` 6 passed；real-worker `f089-sop-runtime`（含 T2 不含无关 enabled agent 的断言）等 3 files / 23 tests；daemon full 136 files / 860 passed（5 skipped）；scripts 101 passed；静态门禁 + tsc + web + browser-smoke + diff-check 全绿。
- 收口：PR #508 已合入 `2fde3a2d6`，F093 AC-1..AC-8 全部通过；SOP narrative stage budget 与 feature close（独立愿景守护 + operator 硬门）留后续。

