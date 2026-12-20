---
title: "F107 workflow board — get_workflow_sop + checks + feature link"
doc_kind: report
status: active
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F107, superagentteam/F089, superagentteam/F106]
---

# F107 workflow board — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f107-workflow-board`, branch `feat/f107-workflow-board`,
> base `79ebfa72e`（F106 closeout）。
> Direction: operator 2026-12-21「建三个任务 1）Feature index 2）Workflow board 读取 + checks
> 3）Review 工具化，按照顺序依次开发完成」。
> PR / merge 记录合入后 closeout 补。

## 1. 交付（W1–W7）

- **W1 shared types**：`SopCheckStatus` / `SopWorkflowChecks` /
  `ThreadSopStageBulletin.checks` + `.featureId` / `WorkflowSopView` /
  `WorkflowGateDecisionView` / `ThreadContextWorkflow`（`workflow-sop.ts` + 导出）。
- **W2 thread store**：`UpdateSopStageBulletinInput` 增 `checks` / `featureId`；
  `updateSopBulletin` 合并 checks / featureId（旧 bulletin 不写默认值）；`parseSopStageBulletin`
  清洗 / 校验新字段（非法 checks / featureId 丢弃 bulletin）。
- **W3 tool service**：
  - `update_workflow_stage` 接受 partial `checks`（仅 `attested` / `unknown`；`verified`
    → `invalid_input`）与 `featureId`（F 号或 null；经 F106 index 校验存在）；
    CAS `expectedVersion` 保持。
  - 新只读 `get_workflow_sop`：sop（id/version/revision/status + stages/gates）、
    bulletin、materialized checks、feature（F106 join）、latestGates（最近 200 条消息按
    gateId 取最新 `extra.sopGate`，最多 20，按 recordedAt 倒序）；默认当前 thread，显式
    threadId 校验同 user。
- **W4 thread context + prompt**：`ThreadContextService.read` 在有 active SOP binding 时
  附带 `workflow` 摘要（stage / baton / nextSkill / resumeCapsule / checks / featureId /
  bulletinVersion）；`sop-turn-plan` bulletin 段在有值时追加 `feature:` / `checks:` 行。
- **W5 tool surface**：`superagentteam_get_workflow_sop` 注册（names / credential /
  spec / control dispatch / guideline / L0 + golden）；`update_workflow_stage` schema 扩展
  `checks` / `featureId`。
- **W6 tests**：`packages/superagentteam-daemon/test/f107-workflow-board.test.ts`（6 tests：
  checks/featureId/CAS + read model + thread_context + prompt + surface + sanitize）；
  f018/f025/f094 精确清单与 golden 同步。
- **W7 docs**：F107 spec、`0088` plan、本报告、BACKLOG、docs/README、`develop-sop.md`
  stage bulletin 段。

## 2. Verification

- targeted（daemon）：`f107-workflow-board` / `f025-tool-schema` /
  `f018-r3-b-multi-mention` / `f018-r5-a-tool-bridge` / `f094-prompt-assets` /
  `f089-sop-runtime` / `f089-sop-turn-plan` / `f091-sop-stage-guard` /
  `f091-system-prompt` / `f093-turn-context-pipeline` / `f018-r4-thread-context` /
  `f104.2-lease-return-custody` / `f106-feature-index` **13 files / 100 tests passed**。
- daemon 全量：**156 files passed / 4 skipped；1038 tests passed / 5 skipped**。
- 类型 / 构建：`tsc --noEmit`、`superagentteam-shared` / `superagentteam-daemon` build 通过。
- 静态门禁：`check:doc-index`（117 feature docs / 107 BACKLOG rows）、
  `check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、
  `check:ts-imports`、`check:legacy-boundary`、`git diff --check`、biome 通过。

## 3. Rollback

- 回滚 = revert F107 commit；bulletin 新字段均为可选，无 migration。

## 4. Review / merge

- Review：砚砚（缅因猫 glm5.3f）approve，exact HEAD `f7746dfc8`，无 P1/P2（3 条非阻塞 P3；其中 `verified` 的 daemon 写入方留待 F108 review verdict → checks 兑现）。
- CI：PR #563 7/7 全绿（run `50659864507`）。
- Merge：PR #563 merged `5fbba53a3`（merge tree `7ac46c7e` 与 PR head tree 一致）；post-merge push CI `50660780397` success。
- Runtime：已部署 `5fbba53a3`（bootSequence 281，health ready，web 200，write path ok；无新 migration；备份 `f018.db.bak-f107-runtime-20261220T1806Z`）。
