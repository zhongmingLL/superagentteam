---
title: "F097 implementation plan — TaskItem v2 (Clowder-aligned task model + migration 025)"
doc_kind: plan
status: planned
created: 2026-12-19
updated: 2026-12-19
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F097
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F096]
---

# F097 implementation plan

## 1. Goal

落地 `docs/features/F097-taskitem-v2-model.md`：把 SAT `TaskItem` 升级到 Clowder 对齐的 v2 形状
（`TaskKind` 加 `issue_tracking`、`entrustedWork`、`automationState`、统一 `wait`、`userId`，
保留 `revision` / `completion` / `archivedAt`），并通过 migration 025 无损迁移现有数据；
现有 F095/F096 行为不回归。四类任务：普通任务 / 契约任务 / PR 跟踪任务 / Issue 跟踪任务。

系列拆分与顺序见 `docs/plans/0076-taskitem-v2-sequence.md`（F098–F103 各自另立 feature）。

## 2. Work units

- **W1（shared 类型）**：`TaskKind` 加 `issue_tracking`；`TaskItem` v2 字段
  （`entrustedWork?`、`automationState?`、`wait?: TaskAwaitState | null`、`userId?`、
  `completion?`、`archivedAt?`、`revision`；`ownerAgentId` / `TaskCreator` 适配；既有 SAT 字段沿用 `| null` 语义）；
  嵌套类型 `EntrustedWorkV1`、`TaskAutomationState`（`PrAutomationState` / `IssueAutomationState`）、
  `TaskAwaitState`、`TaskCompletion`（method 加 `issue_closed`）；helper
  `isOrdinaryTask` / `isContractTask`（`kind==="work"` + `entrustedWork` 有无），并在 store/service 校验四类不变量
  （`entrustedWork ⇒ kind="work"`；`automationState ⇒ kind ∈ {pr_tracking, issue_tracking}` 且 `automationState.kind` 与 `kind` 匹配）。
  **不包含** deferred 字段（`executionRef` / `dispatchGate` / `ownerRevision` 等）。
  **`message.ts extra.*` 处置（review P2-2）**：`extra.prTracking` 保持旧键名（PR 跟踪通知专用载荷，已持久化消息可读），
  载荷类型改为 `PrAutomationState`（含 `kind:"pr"`）；`extra.taskWait` 保持 `{status, source, detail}`，`source` 取谓词 `kind`。
  在 `message.ts` 写注释 + F097 spec 记录，不做双真相源。
- **W2（migration 025 + runner）**：
  - `F018Database` / `ControlMigration` 支持 `foreignKeysOff?: boolean`：事务外 `PRAGMA foreign_keys=OFF`，
    事务内重建 + `PRAGMA foreign_key_check` 为空检查，提交后恢复 `PRAGMA foreign_keys=ON`（up/down 同）。
  - `025-taskitem-v2.ts`：重建 `tasks`（kind CHECK 加 `issue_tracking`；新增 `user_id` /
    `entrusted_work_json`；`tracking_json → automation_state_json` + `kind:"pr"`；
    `wait_json` 旧 `TaskWaitState` → `TaskAwaitState`（`subjectRef` 直接取 `task_id`，它已经是 `task:<uuid>`，不要再加 `task:` 前缀）；
    `user_id` 回填自 `threads.created_by`）；
    重建 4 个索引；`task_events` 保持不动；down（新数据存在时 fail-closed）。
  - 非法旧 wait（source 非法 / 缺 pr 或 revision / expect 非法）→ 临时 CHECK guard 表 fail-closed（事务回滚 + FK 恢复 ON）。
  - 测试：`f018-db-migrations`（版本/up/down）、新增 `f097-taskitem-v2`（seed v024 → 迁移 → 断言
    PR 任务 / wait 任务 / task_events / user_id / FK check / 级联删除仍生效 + 非法旧 wait fail-closed + down fail-closed
    + 仅 025 使用 `foreignKeysOff`、其它迁移不进入 OFF/ON 分支）。
  - 迁移前备份（部署时 `sqlite3 .backup`）；`foreign_key_check` 通过后才上线。
- **W3（store / service 适配）**：
  - `store.ts`：列名 `automation_state_json` / `user_id` / `entrusted_work_json`；行 hydration 返回
    `automationState` / `userId` / `entrustedWork` / `wait: TaskAwaitState`。
  - `TaskService`：`create` 写 `userId`（认证/线程归属）；kind 校验含 `issue_tracking`；
    `trackPr` 写 `automationState`（`kind:"pr"`）；`listByKind` 等查询适配。
  - `TaskWaitService`：读写新 `TaskAwaitState` 形状（行为保持：单谓词、满足/超时/取消；F100 再扩展多谓词/outcome 增强）。
  - `TaskNudgeService` / `TaskEventStore` / `completion`：行为不变（method 加 `issue_closed`）。
- **W4（API / A2A / L0）**：
  - REST：`/api/threads/:id/tasks`、`/api/global-tasks` 的 `kind` 过滤加 `issue_tracking`；
    create/update 出参返回 v2 字段（`automationState` 取代 `prTracking`；`userId`、`wait` 新形状）。
  - A2A：`superagentteam_list_tasks` / `track_pr` / `create_task` / `update_task` 的类型对齐
    （`track_pr` 仍写 PR 任务；issue 工具留给 F099）。
  - A2A `list_tasks` schema `kind` enum 加 `issue_tracking`（`create_task` 不开放 issue 创建，F099 提供 `track_issue`；
    `create` 对 `kind=issue_tracking` 显式拒绝至 F099）。
  - L0 `a2a.md`：kind 描述同步（golden 更新）。
  - `message.ts`：`extra.prTracking` 载荷类型 `PrAutomationState`（键保持 `prTracking`，见 W1）。
- **W5（Web 适配）**：
  - `domains/tasks`、`TasksPane`、`TasksPage`、`task-store`、`global-store`：
    `prTracking` → `automationState`（`kind:"pr"`）；kind 筛选加 `issue_tracking`（无轮询数据时为空）。
  - **wait 归属（review P2-1）**：F097 owns 单谓词形状迁移的消费适配——`labels.ts` 的 `waitConditionLabel` / `waitSummary`
    改读 `TaskAwaitState.continuation.when[0]` + `outcome?.detail`（行为等价，AC-4 不回归）；F100 owns 多谓词/换代/chip 增强。
  - **e2e fixtures（review P2-3）**：4 个本地 `MockTask` spec 同步（`f095-task-ux.spec.ts`、`f095-global-tasks.spec.ts`、
    `f095-task-polish.spec.ts`、`f096-pr-tracking.spec.ts`）——本地接口不走 tsc，必须点名更新否则运行期静默不渲染。
  - 不改任务面板信息架构；只保持现有行为与测试通过。
- **W6（文档 / 验证 / 收口）**：
  - `docs/README.md`、`BACKLOG.md` 行、`F097` 状态/报告；F095/F096 注记（如涉及字段改名）。
  - 实现报告：`docs/reports/2026-12-19-f097-taskitem-v2.md`。
  - e2e spec 清单（P2-3）：`f095-task-ux.spec.ts` / `f095-global-tasks.spec.ts` / `f095-task-polish.spec.ts` / `f096-pr-tracking.spec.ts`；
    全量 `npm run e2e --workspace @superagentteam/web` 兜底。

## 3. Migration 025 实现要点

- 完整 DDL / 数据转换 SQL / down 边界见 feature 文档「Migration 025 草案」。
- 已用 `node:sqlite` 验证：`foreign_keys=OFF` → 重建 → `foreign_key_check=0` →
  `task_events` 行保留、删除任务仍级联；`json_set(tracking_json,'$.kind','pr')` 与旧 `wait_json`
  → `TaskAwaitState` 的 SQL 可执行。
- 实现时必须清理 `json_object` 生成的 `null` 可选键（`json_remove` 或读取归一化）。
- 非法旧 wait（source 非法/缺 pr/revision）→ 迁移 fail-closed（抛错 rollback），不静默丢条件。
- 恢复 `PRAGMA foreign_keys=ON` 放在 `finally`，确保任何失败路径都恢复连接设置。

## 4. Verification

- 定向 daemon：
  `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f097-taskitem-v2 f018-db-migrations f018-r1c-review2 f047-schema-parity f095-task-board f095-task-api f095-task-harness f095-task-wait f095-task-history-archive f095-task-snapshot f095-global-tasks f096-pr-tracking`
- 全量 daemon：`NODE_ENV=development npm test --workspace @superagentteam/daemon`
- Web：`npm test --workspace @superagentteam/web`；E2E：`npm run e2e --workspace @superagentteam/web`（全量）
- 静态门禁：`tsc --noEmit`、`check:web`、changed-file biome、`git diff --check`、
  `check:doc-index`、`check:prompt-assets`、`check:legacy-boundary`、`check:ts-imports`、
  `check:entry-graphs`、`check:sop-definitions`、`check:daemon-layout`
- 迁移实机验证：备份 → 在隔离副本上跑 025 → `PRAGMA foreign_key_check`、行数对比、
  抽查 PR 任务 / wait 任务 / task_events / user_id；再按 rollout 流程应用。

## 5. Rollback

- 部署前：`sqlite3 <db> ".backup <bak>"`（0600）。
- 回滚选择：① 恢复备份（推荐，最干净）；② migration 025 down（仅 F097/F098 新写入之前；
  存在 `issue_tracking` / `entrustedWork` / 新 wait 数据时 fail-closed，不强行降级）。
- 代码回滚：revert F097 commit；数据层因已迁到 v2 形状，必须与备份/对应版本配套（文档写清）。**禁止只 revert 代码**（review P3-1）。

## 6. Risks / Out of scope

- 风险：SQLite 重建期间 FK 级联误删 `task_events`（→ `foreignKeysOff` + `foreign_key_check` + 测试）；
  旧 wait JSON 转换边界（→ active/satisfied/expired/cancelled 全测）；API 字段改名影响 web
  （→ 同 PR 同步类型/消费方）。
- Out of scope：`entrustedWork` 业务流程（F098）、Issue 轮询（F099）、统一等待行为升级（F100）、PR 增强（F101）、
  执行绑定/交接（F102）、跨 thread 派活/dispatchGate（F103）、`probe`/`deploymentWait`/`pluginWait`/`sourceSummaryId`（未排期）。

## 7. Outcome

- 实现完成（W1–W6）；验证证据见 `docs/reports/2026-12-19-f097-taskitem-v2.md`：
  - daemon targeted 13 files / 109 tests 全绿；daemon full 146 files（937 passed / 5 skipped）；
  - web unit 64 files / 368 passed；Playwright task specs 4/4（全量 65 + 1 已复跑通过的 f080 flake）；
  - 静态门禁全绿（tsc / doc-index / prompt-assets / legacy-boundary / ts-imports / entry-graphs / sop-definitions / daemon-layout / biome / diff-check）。
- PR #540 merged `f52474490`（reviewed exact HEAD `95db4dc8d`，砚砚 approve 无 P2/P3；CI 7/7；merge tree `e29a1ab8` 与 PR head tree 一致）；post-merge push CI `50460432669` success；runtime 已部署 `f52474490`（bootSequence 259，migration 025 applied，部署前备份 `f018.db.bak-f097-runtime-20261219T0740Z`）。
