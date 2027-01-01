---
title: "F095 Task board — implementation & verification evidence"
doc_kind: report
status: active
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F095, superagentteam/F086, superagentteam/F090]
---

# F095 Task board — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f095-task`，branch `feat/f095-task-board`，base `e70e7217b`，PR #513。
> Decisions: `DP-F095-1=A | 2=A | 3=A | 4=A | 5=A`（operator 2026-12-15「可以，开工」）。
> Merge: PR #513 merged `fe8cf5753`（reviewed exact HEAD `043d66604`, 砚砚 approve, CI 7/7）。

## 1. 交付范围

- **F095.1**：migration 020 `tasks`（thread-scoped，非 task-first）；`domains/tasks`（`TaskStore` + `TaskService`）；A2A 工具 `superagentteam_create_task` / `update_task` / `list_tasks`（tool-surface / credential allowlist / control dispatch / loop guard：`list_tasks` 归 non-substantive）；operator API `GET/POST /api/threads/:id/tasks` + `PATCH /api/threads/:id/tasks/:taskId`；change topic `tasks`。
- **F095.2**：Hub `TasksPane`（右栏 `tasks` surface 替换 placeholder）+ `domains/tasks/{api,store}` + ThreadPage topic 刷新；unit + Playwright。
- **F095.3**：`message_wake.taskId` 可选链接（同 thread 校验）→ fire 消息附 `关联任务：…` + `extra.taskRef`；`list_tasks` 返回 `linkedTriggers` 投影；`propose_schedule` / operator schedule 支持 `taskId`；Task `done` 不自动改 linked trigger（DP-F095-5=A）。
- **Guard**：`scripts/superagentteam/check-legacy-boundary.mjs` 将 `tasks` 移出冻结表名（F095 thread-scoped 工作项；其它 legacy 表/工具禁令不变），自测样例改用 `custody_events`。

## 2. 验证证据

### B 层（daemon）

- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f095-task-board`：8 passed
  - task service CRUD / revision CAS / 校验 / 跨 thread 拒绝 / 纯跟踪（无 queue、无 message、无 wake）
  - control bridge create/update/list + credential allowlist 拒绝
  - loop guard：`list_tasks` non-substantive；`create_task`/`update_task` substantive
  - 定时链接：operator schedule 同 thread 校验、跨 thread 拒绝、fire 附 task 上下文 + `extra.taskRef`、linkedTriggers 投影、Task done 不改 trigger
  - `propose_schedule` 链接 taskId 经 approval 物化后 trigger payload 带 taskId
- `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f095-task-api`：2 passed（operator API create/list/PATCH/filter、CSRF、task/thread pair 校验、owner 校验）
- 受影响回归：`f018-db-migrations`（20 migrations / `tasks` 表 / rollback）、`f047-schema-parity`（canonical tables 含 `tasks`）、`f018-r1c-review2`、`f037-fullstack-e2e`、`f018-r3-b-multi-mention`（allowlist）、`f018-r5-a-tool-bridge`（registered tools）、`f094-prompt-assets`（a2a.md 新行 golden revision）、`f025-tool-schema`
- daemon 全量：139 files passed / 4 skipped；876 tests passed / 5 skipped

### U 层（Hub / 浏览器）

- `npm test --workspace @superagentteam/web`：60 files / 334 passed（含 `task-store.test.ts`、`tasks-pane.test.tsx`）
- Playwright：`npm run e2e --workspace @superagentteam/web -- f095-task-panel`：1 passed
  - 真实 Hub preview harness；打开「F095 Tasks E2E」→ Workspace 右栏「任务」：列表（title/why/F095 badge/定时触发 ×1）→ 新建任务 → 改状态 doing → 改负责人 → 390 宽度无横向溢出

### P 层

- n/a：Task 是内部协作元数据/工作项，不新增外部 provider 成功路径（与 F095 AC-E2E 一致）。

### 静态门禁

- `check:legacy-boundary`（OK）、`check:doc-index`（105 feature docs / 95 BACKLOG rows）、`check:sop-definitions`、`check:prompt-assets`、`check:daemon-layout`、`check:ts-imports`、`check:entry-graphs`、`tsc --noEmit`、`check:web`、`check:browser-smoke`、`test:scripts` 101 passed、changed-file biome、`git diff --check`。

## 3. Review & merge

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `043d66604` —— **approve，无 P2/P3**。
  - meta-risk：`check-legacy-boundary` 放行 `tasks` 可接受，`custody_events`/`handoffs`/retired tools 等禁令与 self-test 仍有效。
  - 纯跟踪边界（无 queue/wake/执行/权限）、`list_tasks` loop-guard 归类、Task↔F086 链接语义、API thread ownership/CSRF/CAS 与 Hub 390 布局逐项核过。
- **PR CI**：`changes` / `verify` / `tests`（7m19s）/ `supply-chain` / `mcp-conformance` / `e2e-browser` / `build-check-test` 7/7 success（run `49560622499`）。
- **Merge**：PR #513 merged `fe8cf5753`；merge tree `e14f2e103` 与 reviewed HEAD `043d66604` tree 一致。
- **Post-merge push CI**：`49562863558`（`superagentteam-work` @ `fe8cf5753`）。
