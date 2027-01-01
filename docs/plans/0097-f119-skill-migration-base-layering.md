---
title: "F119 实施计划 — skill migration + base/SOP 重分层"
status: done
created: 2026-12-22
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F119
related_features: [superagentteam/F119, superagentteam/F089]
---

# F119 实施计划 — skill migration + base/SOP 重分层

来源：operator 2026-12-22「开；其次，和开发SOP不相关的skill都应该是base」。
目标与范围：见 `docs/features/F119-skill-migration-base-layering.md`。

Architecture cell: `sop-platform`（skill catalog + SOP turn plan；`docs/architecture/0022-sop-platform.md`）
Map delta: none
Why: 复用既有 `layer: base | sop` 机制与 `createSopTurnPlanner`；不改 ownership。

## 关键契约

- `packages/superagentteam-skills/manifest.yaml`：`layer: base` 的 `sops` 必须为空；
  `layer: sop` 必须声明 `sops`（`manifest.ts` 校验）。
- `scripts/superagentteam/sop-definitions-lib.mjs`：`develop-sop.yaml` stage `skills[]` 必须是
  catalog `layer: sop` 且声明 `sops: [development]`；否则 `check:sop-definitions` 红灯。
- `createSopTurnPlanner`：`baseSkillIds` = 所有 base（manifest 顺序）；`sopSkillIds` =
  definition.skills（仅 stage 专属）+ base 始终注入；`planHash` 使用两者。
- 迁移 skill 只引用 SAT `superagentteam_*` 工具名；不复制 Clowder MCP / 命令 /
  `sourceTier` / `actionFamily` 等不存在概念。

## 工作单元

### W1 — 新增 8 个 base skill + manifest 分组
改动：`packages/superagentteam-skills/skills/superagentteam-{receive-handoff-grounding,
thread-orchestration,cross-thread-sync,cross-cat-handoff,memory-navigation,
memory-search-best-practices,workspace-navigator,schedule-tasks}/SKILL.md`；
`packages/superagentteam-skills/manifest.yaml`。
行为：8 个 skill 以 SAT 工具面重写；manifest 重排为 base 27 + sop 13。
验证：`catalog.test.ts` 列表/层断言 + `f119-skill-layering.test.ts`。

### W2 — 既有 skill 重分层 + SOP 定义同步
改动：`manifest.yaml`（11 个 skill → base）；`sop-definitions/develop-sop.yaml`
（stage skills 移除 base 项）；`packages/superagentteam-shared/src/types/sop-definition.generated.ts`
（由 `npm run gen:sop-definitions` 生成）；`docs/sop/develop-sop.md` / `sop-definitions/README.md`
（如需同步说明）。
验证：`npm run check:sop-definitions`、`npm run check:sop-doc-sync`、daemon f089 planner/runtime tests。

### W3 — 测试 + 文档
改动：`packages/superagentteam-skills/test/catalog.test.ts`；
`packages/superagentteam-daemon/test/f119-skill-layering.test.ts`；
`packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts`；
`docs/features/F089/skill-inventory.md`、`docs/features/F089/base-vs-sop-skills.md`；
`packages/superagentteam-skills/README.md`；`BACKLOG.md`、`docs/README.md`。
验证：skills tests、daemon targeted + full、`npm run check`、`build:offline`。

### W4 — 非作者 review / merge / deploy / closeout
请求砚砚 review exact HEAD；CI 全绿后 merge；runtime 部署并验证 catalog 40 skills；
feature doc/ BACKLOG/README 回填 PR/CI/runtime。

## 验证命令

- `NODE_ENV=development npm test --workspace @superagentteam/skills`
- `NODE_ENV=development npx vitest run packages/superagentteam-daemon/test/f119-skill-layering.test.ts packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts`
- `npm run check:sop-definitions && npm run check:sop-doc-sync && npm run check:doc-index`
- `npx tsc --noEmit && npm run check && NODE_ENV=development npm run build:offline`
- daemon 全量 `NODE_ENV=development npm --prefix packages/superagentteam-daemon test`

## 未决问题

无；`list_threads` / `get_thread_cats` 等工具缺口明确不在本 feature。
