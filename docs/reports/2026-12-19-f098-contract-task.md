---
title: "F098 contract task — entrustedWork lifecycle (create / update / evidence close)"
doc_kind: report
status: active
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F098, superagentteam/F097, superagentteam/F095]
---

# F098 contract task — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f098-contract-task`, branch `feat/f098-contract-task`, base `ef7f8e6c5` (F097 closeout).
> Direction: operator 2026-12-19「继续下一个feature」— 按 `docs/plans/0076-taskitem-v2-sequence.md` 顺序做 F098（契约任务）。
> Merge: PR #542 merged `d251731e0`（reviewed exact HEAD `90746d2a2`, 砚砚 approve 无 P2/P3, CI 7/7）。

## 1. 交付（W1–W6）

- **W1 shared / validation**（`packages/superagentteam-shared/src/types/task.ts`、
  `packages/superagentteam-daemon/src/domains/tasks/contract.ts`）：
  - `EntrustedWorkDispositionV1`（`kind` + `actorKind: agent|operator|system` + refs + `disposedAt` + `reason?`）；
    `progress.sourceRef` 可选（按 F098 spec）。
  - `parseEntrustedWorkCreate`：仅 `explicit_entrustment`；`sourceRefs` 每条必须是同 thread 真实用户消息
    （`message:<id>`，`from.kind=user`）；`sourceMessageId` 与 `sourceRefs[0]` 对齐；`intendedOutcome` /
    `closure.condition` / `closure.expectedSignal` 必填；`closure.state=open` + `evidenceRefs=[]`；
    `developmentScope` 五项校验（`featureRef=feature:F\d+`、`acceptedRevision` 40-hex、`relatedFeatureId` 必须等于
    feature 号）；`time` 每项 `{value, sourceRef}`；`artifactRefs` 去重排序 ≤64；
    `subjectKey=entrusted:<sha256>`、`receiptRef=task:receipt:entrusted:<sha256>:1`。
  - `parseEntrustedWorkPatch`：仅 `progress` / `time` / `artifactRefs`；`developmentScope` 及其他字段拒绝（immutable）。
  - `parseContractClosureInput`：`satisfied` 需 `evidenceRefs≥1` 且不接受 `disposition`；`cancelled`/`abandoned`
    需 `disposition`（`kind` 服务端按 state 填）。
- **W2 store / service**（`store.ts`、`service.ts`）：
  - `TaskStore`：`UpdateTaskRecordPatch.entrustedWork`；`list` / `listGlobal` 的 `contract?: boolean` 过滤
    （`entrusted_work_json IS [NOT] NULL`）。
  - `TaskService.createContract`：幂等（同 idempotencyKey 返回已有任务）、`created` 事件 `contract:true`。
  - `TaskService.update`：合同 patch（CAS 必填、`entrustedWork.revision+1`、任务 `revision+1`、`edited` fields
    `entrustedWork.progress/time/artifactRefs`）；open 契约普通 `status=done` → `409 contract_requires_close`；
    closed 契约不允许普通 status 改回。
  - `TaskService.closeContract`：CAS + `closure.state` 终态；`satisfied` 写 `entrustedWork.completion.recordedAt` +
    `completion`（operator → `operator_confirmed`；agent → `pr:` evidence 对应同 thread PR 任务状态 →
    `pr_merged`/`pr_closed`，或 approved SOP gate → `gate_approved`，否则 `unverified`）；`cancelled`/`abandoned`
    → `status=done` + `completion.method=none`；重复关闭 → `409 contract_already_closed`；取消 active wait、暂停
    active linked triggers、`completed` 事件带 `closureState`。
- **W3 API**（`api/routes/tasks.ts`）：新增 `POST /api/threads/:id/tasks/:taskId/close-contract`（CSRF + thread/task 匹配）；
  `GET .../tasks` 与 `/api/global-tasks` 支持 `contract=true|false`。
- **W4 A2A / L0**（`tool-surface.ts`、`tool-service.ts`、`control.ts`、`assets/l0/a2a.md`）：
  - 新工具 `superagentteam_close_contract_task`（schema + dispatch + service）；`create_task` / `update_task` 增
    `entrustedWork`；`list_tasks` 增 `contract`；`A2A_PROMPT_GUIDELINES` 与 L0 `a2a.md` 同步（golden 更新）。
- **W5 Web**（`ContractDetails.tsx`、`TasksPane.tsx`、`TasksPage.tsx`、`api.ts`、`global-store.ts`、`labels.ts`、
  `global.css`）：任务卡 + 全局页契约标识（`契约任务`）/详情（状态、Feature·Phase、交付、验收、进度、产物、证据、处置）；
  线程面板客户端筛选 + 全局页 `contract` 服务端筛选。
- **W6 文档 / 验证**：F098 spec（Open Questions → Implementation decisions）、`docs/plans/0078-f098-contract-task.md`、
  BACKLOG、docs/README、本报告。

## 2. Verification

- daemon targeted：16 files / 128 tests（`f098-contract-task` 12 新测试 + `f097-taskitem-v2`、`f018-db-migrations`、
  `f018-r1c-review2`、`f047-schema-parity`、`f094-prompt-assets`、`f025-tool-schema`、`f093-agent-roster`、
  `f095-task-*`、`f095-global-tasks`、`f096-pr-tracking`）— 全绿。
- daemon full：147 passed | 4 skipped（151 files）；949 passed | 5 skipped（954 tests）— 全绿（需先 build:offline，
  full-stack e2e 才可跑）。
- web unit：64 files / 370 passed；`tsc -p tsconfig.json --noEmit` OK。
- Playwright：`f098-contract-task.spec.ts` 通过；全量 67 passed（1.6m）。
- 静态门禁：root `tsc --noEmit`、`check:doc-index`、`check:sop-definitions`、`check:prompt-assets`、
  `check:daemon-layout`、`check:ts-imports`、`check:legacy-boundary`、`check:entry-graphs`、changed-file biome、
  `git diff --check` — 全绿。

## 3. Rollback

- 无 migration（复用 F097 `tasks.entrusted_work_json` 列）；回滚 = revert F098 commit。
- 回滚后已写入的 `entrusted_work_json` 行按普通 `work` 任务读取，旧逻辑不受影响。

## 4. Review, merge & deployment

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `90746d2a2` —— **approve，无 P2/P3**：sourceRefs 三层防伪造（格式 + 同 thread 真实用户消息 + receiptRef 语义）、双 409 反绕过（`contract_requires_close` / closed 不可 reopen）、closeContract 证据链（satisfied/evidence/verification + cancelled·abandoned disposition + method none + CAS + wait/trigger 收尾 + `closureState` 事件）、developmentScope immutable + 双 revision 计数、`contract` 过滤、A2A surface、UI、L0 golden；f098 12/12 本地复现。观察（不阻塞）：`basis` v1 仅 `explicit_entrustment`，另两个枚举保留未启用。
- **PR CI**：7/7 success（run `50463042227`：changes / verify / tests / supply-chain / mcp-conformance / e2e-browser / build-check-test）。
- **Merge**：PR #542 merged `d251731e0`（2026-12-19T08:14:47Z）；merge tree `87360360e` 与 PR head tree 一致。
- **post-merge push CI**：`50464109747` success（7/7）。
- **Runtime**：`superagentteam-runtime` 已更新到 `d251731e0`（`build:offline`），重启后 running / health ready（bootSequence 261）/ `--check-write` ok / web 200 / `/api/threads` 200；无新 migration（schema 保持 25 `taskitem-v2`）；部署前备份 `f018.db.bak-f098-runtime-20261219T0815Z`（0600，integrity_check ok）。
