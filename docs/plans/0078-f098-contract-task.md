---
title: "F098 implementation plan — 契约任务（entrustedWork 合同行为）"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F098
related_features: [superagentteam/F097, superagentteam/F095, superagentteam/F089]
---

# F098 implementation plan

落地 `docs/features/F098-contract-task.md`：在 F097 的 `TaskItem.entrustedWork` 字段之上补齐
契约任务行为（创建 / 进度更新 / 证据化关闭 / 完成校验 / 可见性）。**无新 migration**（复用
`tasks.entrusted_work_json` 列，F097 已建）。

## 1. 开工决定（Open Questions 已定）

- **创建入口**：扩展 `superagentteam_create_task`（可选 `entrustedWork`）+ REST `POST /api/threads/:id/tasks`；
  不新增第二个创建工具。
- **关闭入口**：新 A2A 工具 `superagentteam_close_contract_task` + REST
  `POST /api/threads/:id/tasks/:taskId/close-contract`。
- **basis v1**：只允许 `explicit_entrustment`；`accepted_offer` / `authorized_source` 类型保留、写入拒绝。
- **幂等**：`subjectKey = entrusted:<sha256(idempotencyKey)>`；同 key 重试返回已有任务。
  `receiptRef = task:receipt:entrusted:<sha256(idempotencyKey)>:1`（SAT 本地合同回执标识，F097 设计定）。
- **sourceMessageId 对齐**：取 `admission.sourceRefs[0]`（`message:<id>` 的 id）；REST 若显式传
  `sourceMessageId` 必须与之相等；`sourceRefs` 每条都必须是同 thread 的真实用户消息。
- **关闭为终态**：`closure.state != open` 的任务不允许普通 `status` 改回（reopen 由新合同任务承担）；
  open 契约任务普通 `update_task { status: "done" }` → `409 contract_requires_close`。
- **disposition**：SAT-native `{ kind, actorKind: agent|operator|system, actorRef, authorityRef,
  dispositionRef, disposedAt, reason? }`（`kind` 服务端按 closure.state 写入；无 `taskExecution`）。
- **`progress.sourceRef`**：可选（按 F098 spec）；共享类型由必填放宽为可选。

## 2. Work units

- **W1 shared / validation**：
  - `tasks/contract.ts`：`parseEntrustedWorkCreate`（admission/developmentScope/intendedOutcome/time/
    artifactRefs/closure 校验 + sourceRefs 同 thread 用户消息校验 + 规范化）、`parseEntrustedWorkPatch`
    （仅 progress/time/artifactRefs；developmentScope immutable）、`parseContractClosureInput`
    （satisfied 需 evidenceRefs≥1；cancelled/abandoned 需 disposition）、`contractSubjectKey` /
    `contractReceiptRef`。
  - shared：`EntrustedWorkDispositionV1`；`progress.sourceRef?`。
- **W2 store / service**：
  - `TaskStore`：`UpdateTaskRecordPatch.entrustedWork`、`list`/`listGlobal` 的 `contract?: boolean` 过滤
    （`entrusted_work_json IS [NOT] NULL`）。
  - `TaskService.createContract`（幂等、sourceRefs 校验、developmentScope↔relatedFeatureId 一致、
    `created` 事件 `contract:true`）；`update`（合同 patch + CAS 必填 + revision+1 + `edited` fields；
    open 契约 done 拒绝；closed 契约 reopen 拒绝）；`closeContract`（CAS + satisfied/evidence/verification /
    cancelled·abandoned disposition + method none + `completed` 事件 `closureState` + pause linked triggers +
    cancel active wait）；`resolveContractCompletion`（operator_confirmed / observed `pr:` evidence 对应 PR 任务
    状态 → pr_merged·pr_closed / approved SOP gate → gate_approved / 否则 unverified）。
- **W3 API**：`POST .../tasks/:taskId/close-contract`（CSRF + thread/task 匹配）；
  `GET .../tasks` 与 `/api/global-tasks` 支持 `contract` 查询参数。
- **W4 A2A / L0**：`A2A_V1_TOOL_NAMES` + `superagentteam_close_contract_task` spec；`create_task` 加
  `entrustedWork`；`update_task` 加 `entrustedWork` patch；`list_tasks` 加 `contract`；`A2A_PROMPT_GUIDELINES`
  与 `assets/l0/a2a.md` 同步（golden 更新）；`tool-service.closeContractTask` + `control.ts` dispatch。
- **W5 Web**：`ContractDetails` 组件（标识/状态/Feature·Phase/交付/验收/进度/产物/证据/处置）；
  `TasksPane` 任务卡 + 契约/普通筛选；`TasksPage` 全局页 + `contract` 服务端筛选；`api.ts` / `global-store.ts`
  支持 `contract` query；`global.css` 样式。
- **W6 文档 / 验证**：F098 spec、本 plan、BACKLOG、README、report；daemon/web/e2e 测试。

## 3. Verification

- 定向 daemon：`f098-contract-task f097-taskitem-v2 f018-db-migrations f018-r1c-review2 f047-schema-parity f094-prompt-assets f025-tool-schema f093-agent-roster f095-task-* f095-global-tasks f096-pr-tracking`
- 全量 daemon（先 `build:offline` + hydrate pinned catalog）
- web unit：`npm test --workspace @superagentteam/web`；`tsc -p tsconfig.json --noEmit`
- Playwright：`f098-contract-task.spec.ts` + 全量
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:prompt-assets`、`check:legacy-boundary`、
  `check:ts-imports`、`check:entry-graphs`、`check:sop-definitions`、`check:daemon-layout`、biome、`git diff --check`

## 4. Rollback

- 无 migration：行为 + API/A2A/Web 增量；回滚 = revert F098 commit。
- 已写入的 `entrusted_work_json` 行在旧代码下视为未知字段（`TaskItem` 读回 `entrustedWork` 仅 F097 已支持）；
  回滚代码后这些行仍是普通 `work` 任务，不影响旧逻辑。

## 5. Outcome

- 实现完成（W1–W6）；验证记录见 `docs/reports/2026-12-19-f098-contract-task.md`：
  - daemon targeted 16 files / 128 tests 全绿；daemon full 147 files（949 passed / 5 skipped）；
  - web unit 64 files / 370 passed；Playwright 全量 67 passed（含 `f098-contract-task.spec.ts`）；
  - 静态门禁全绿（root tsc / doc-index / prompt-assets / legacy-boundary / ts-imports / entry-graphs / sop-definitions / daemon-layout / biome / diff-check）。
- PR #542 merged `d251731e0`（reviewed exact HEAD `90746d2a2`，砚砚 approve 无 P2/P3；CI 7/7；merge tree `87360360e` 与 PR head tree 一致）；post-merge push CI `50464109747` success；runtime 已部署 `d251731e0`（bootSequence 261，无新 migration，部署前备份 `f018.db.bak-f098-runtime-20261219T0815Z`）。
