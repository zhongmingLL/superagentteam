---
title: "F094 implementation plan — unified prompt assets (assets/l0 + assets/sop-assets)"
doc_kind: plan
status: implemented
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F094
related_features: [superagentteam/F089, superagentteam/F091, superagentteam/F093]
---

# F094 implementation plan

## 1. Goal

把 SAT prompt 资产收拢到单一顶层 `assets/`：

- `assets/l0/`：平台 L0 模板（SOP 无关，不可被 SOP 覆盖）。
- `assets/sop-assets/<slug>/`：per-SOP 资产（原 `sop-assets/` 迁入）。
- `docs/architecture/0024-prompt-assets.md`：唯一资产总表 + 变量表 + 新增资产 checklist。

## 2. Work units

### W1 — `assets/sop-assets` migration

- `git mv sop-assets assets/sop-assets`。
- 更新 `sop-turn-plan.ts` / `scripts/superagentteam/sop-definitions-lib.mjs` / `check-sop-definitions.mjs` /
  `scripts/superagentteam/sop-definitions.test.mjs` / `f089-sop-turn-plan.test.ts` 路径。

### W2 — L0 templates → `assets/l0`

- 迁 `templates/{identity,role,a2a,governance}.md` 到 `assets/l0/`。
- 新增 `profile.md` / `sop-role.md` / `sop-participant.md` / `sop-thread.md` / `sop-stage.md`；
  `role.md` 增加 `{{?CATALOG_BINDING_NOTICE}}`。
- `builder.ts`：`resolveL0TemplateRoot()`（仓库根/`assets/l0`）+ `templateRoot` option +
  可选行渲染；所有 L0 段改为模板渲染；`L0_TEMPLATE_FILES` / `L0_TEMPLATE_VARIABLES` 导出。
- daemon `package.json` build 去掉模板拷贝。

### W3 — 资产总表 + 漂移守卫

- `docs/architecture/0024-prompt-assets.md` + `assets/README.md`。
- `scripts/superagentteam/check-prompt-assets.mjs`（`package.json` 加 `check:prompt-assets` 并接入 `check`）。
- `f094-prompt-assets.test.ts`：golden L0 + 可选行语义 + 占位符白名单 + templateRoot + 总表覆盖。

### W4 — truth sync

- 0022 §2.8.3/§2.8.5、F091 模板路径注记、clowder-sop-isolation-mapping 路径、
  docs/README（F094 + 0024）、BACKLOG F094 行。

## 3. Verification

- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f094-prompt-assets f091-system-prompt f089-sop-turn-plan f089-sop-runtime f093-turn-context-pipeline`
- `NODE_ENV=development npm test --workspace @superagentteam/daemon`
- `npm run check:sop-definitions` / `npm run check:prompt-assets` / `npm run check:doc-index`
- `npm run test:scripts`、`npm run check`、`git diff --check`

## 4. Rollback

- 纯资产/加载路径重构，无 DB migration；`git revert` 单 PR 即可回到 F093 布局。

## 5. F094 implementation record（2026-12-15）

- 工位 `/home/ming/agent/codeteam-f094-assets`，分支 `feat/f094-prompt-assets`，base `495bc9a3c`，PR #510 merged `333b12e54`。
- W1–W4 全部落地：`assets/l0`（9 模板）+ `assets/sop-assets` + `0024` 资产总表 + `check:prompt-assets` + `f094-prompt-assets` 守卫；L0 golden 逐字节不变。
- 验证：targeted 6 files / 73 tests；daemon full 137 files / 866 passed（5 skipped）；scripts 101 passed；静态门禁 + tsc + web + browser-smoke + diff-check 全绿。
