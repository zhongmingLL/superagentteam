---
title: "F106 implementation plan — Feature index（superagentteam_feat_index）"
doc_kind: plan
status: planned
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F106
related_features: [superagentteam/F089, superagentteam/F103]
---

# F106 implementation plan

## 1. 开工决定

- 只读 A2A 工具 `superagentteam_feat_index`；数据来自 `thread.projectPath` 下的
  `BACKLOG.md` / `docs/features` / `docs/plans`；无 DB / 无缓存。
- 参数：`featureId` / `query` / `status` / `limit`（1..50，默认 10）；结果含短 `status`
  与 `backlogStatus`。
- 工具面接入：`A2A_V1_TOOL_NAMES` → `A2A_CREDENTIAL_TOOL_NAMES`（credential 面）→
  `A2A_V1_TOOL_SPECS` → control dispatch → prompt guidelines + L0 `assets/l0/a2a.md`。
- 无 REST / UI（本次只做 agent 查询面）。

## 2. 工作单元

- **W1 shared types**：`packages/superagentteam-shared/src/types/feature-index.ts` + export。
- **W2 reader**：`packages/superagentteam-daemon/src/domains/feature-index/`（frontmatter /
  H1 / BACKLOG 解析、匹配排序、边界与 containment）。
- **W3 tool surface**：`tool-service.ts`（`featIndex` + 校验）、`tool-surface.ts`
  （name / spec / guideline）、`control.ts`（dispatch）、`A2A_CREDENTIAL_TOOL_NAMES`。
- **W4 L0 / prompt**：`assets/l0/a2a.md` 一行 + `f094-prompt-assets.test.ts` golden；
  f018 精确工具清单测试。
- **W5 tests**：`f106-feature-index.test.ts`（reader 单测 + tool surface +
  control/extension path）。
- **W6 docs**：F106 spec、本计划、report、BACKLOG、docs/README、F089 gap doc 状态同步。

## 3. 验证

- `NODE_ENV=development npx vitest --run test/f106-feature-index.test.ts`（daemon）
- targeted：`f025-tool-schema`、`f018-r3-b-multi-mention`、`f018-r5-a-tool-bridge`、
  `f094-prompt-assets`、`f093-agent-roster`、`f104.2-lease-return-custody`
- 根 `tsc --noEmit`、`npm run check:doc-index`、`git diff --check`、changed-file biome
- 非作者 review：砚砚（代码 / 安全 / 测试覆盖）

## 4. 回滚

- 回滚 = revert F106 commit；只读工具 + 文档，无 migration / 运行时状态。

## 5. Outcome

- 实现完成：W1–W6 已落；targeted 7 files / 62 passed；daemon 全量 155 files / 1032 passed（先按 pinned catalog hydrate + `build:offline`）；`tsc --noEmit`、`build:offline`、`check:doc-index`（116/106）、`check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、biome 全绿；证据见 `docs/reports/2026-12-21-f106-feature-index.md`。
- PR #561 merged `627682dbe`（reviewed exact HEAD `e58375edc`，砚砚 approve 无 P1/P2；CI 7/7，e2e-browser 已知无关 flake 重跑通过；merge tree `4b8f3f4f` 与 PR head tree 一致）；post-merge push CI `50658098964` success；runtime 已部署 `627682dbe`（bootSequence 279，无新 migration）。
