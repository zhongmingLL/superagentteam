---
title: "F107 implementation plan — Workflow board 读取 + checks"
doc_kind: plan
status: planned
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F107
related_features: [superagentteam/F089, superagentteam/F106]
---

# F107 implementation plan

## 1. 开工决定

- 读模型：`superagentteam_get_workflow_sop`（当前/同 user thread）+ `thread_context.workflow`
  摘要；不建新表、不做 UI。
- 4 项 checks：`qualityGatePassed` / `reviewApproved` / `visionGuardDone` /
  `branchSynced`；状态 `unknown | attested | verified`；agent 只能写 `attested` / `unknown`。
- feature 关联：bulletin `featureId` → F106 `readFeatureIndex` 校验 + join。
- 写入侧：`superagentteam_update_workflow_stage` 扩展 `checks` / `featureId`；CAS 不变。
- `latestGates`：最近 200 条消息 `extra.sopGate`，按 gateId 取最新。

## 2. 工作单元

- **W1 shared types**：`SopCheckStatus` / `SopWorkflowChecks` /
  `ThreadSopStageBulletin.checks/featureId` / `WorkflowSopView` / `ThreadContextWorkflow`。
- **W2 thread store**：`UpdateSopStageBulletinInput` 扩展；`updateSopBulletin` 合并 checks /
  featureId；`parseSopStageBulletin` 解析并清洗新字段（旧数据安全）。
- **W3 tool service**：`updateWorkflowStage` 校验 checks / featureId（F106）；
  `getWorkflowSop` 读模型（sop / stages / gates / bulletin / checks / feature / latestGates）。
- **W4 thread context + prompt**：`ThreadContextService.read` 附带 workflow 摘要；
  `sop-turn-plan` 渲染 checks / feature 行。
- **W5 tool surface**：`superagentteam_get_workflow_sop` 注册（names / credential / spec /
  control dispatch / guideline / L0 + golden）；`update_workflow_stage` schema 扩展。
- **W6 tests**：`f107-workflow-board.test.ts`；f018/f025/f094 同步。
- **W7 docs**：F107 spec / 本计划 / report、BACKLOG、docs/README、`develop-sop.md` stage
  bulletin 段、F089 gap doc。

## 3. 验证

- `NODE_ENV=development npx vitest --run test/f107-workflow-board.test.ts`（daemon）
- targeted：`f089-sop-runtime` / `f089-sop-turn-plan` / `f091-sop-stage-guard` /
  `f093-turn-context-pipeline` / `f018-r4-thread-context` / `f018-r3-b-multi-mention` /
  `f018-r5-a-tool-bridge` / `f025-tool-schema` / `f094-prompt-assets` / `f104.2-lease-return-custody` / `f106-feature-index`
- daemon 全量、`tsc --noEmit`、`build:offline`、`check:doc-index`、`check:prompt-assets`、
  `check:sop-definitions`、`check:daemon-layout`、`check:ts-imports`、
  `check:legacy-boundary`、`git diff --check`、biome
- 非作者 review：砚砚（代码 / 安全 / 测试覆盖）

## 4. 回滚

- 回滚 = revert F107 commit；bulletin 新字段为可选，旧数据无 migration。

## 5. Outcome

- 实现完成：W1–W7 已落；targeted 13 files / 100 passed；daemon 全量 156 files / 1038 passed；`tsc --noEmit`、shared/daemon build、`check:doc-index`（117/107）、`check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、biome 全绿；证据见 `docs/reports/2026-12-21-f107-workflow-board.md`。
- PR #563 merged `5fbba53a3`（reviewed exact HEAD `f7746dfc8`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `7ac46c7e` 与 PR head tree 一致）；post-merge push CI `50660780397` success；runtime 已部署 `5fbba53a3`（bootSequence 281，无新 migration）。
