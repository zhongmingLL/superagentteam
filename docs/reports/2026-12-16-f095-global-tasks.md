---
title: "F095.8 global Tasks overview — implementation & verification evidence"
doc_kind: report
status: active
created: 2026-12-16
updated: 2026-12-16
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F095, superagentteam/F096, superagentteam/F089]
---

# F095.8 global Tasks overview — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f095-global-tasks`, branch `feat/f095-global-tasks`, base `e6aaba88e`.
> Direction: operator 2026-12-16「task 相关的还有好多没有完成，先 task」；按 DP-F095-2 v2 做只读全局汇总。
> Merge: PR #523 merged `298bc525c`（reviewed exact HEAD `daffc8115`, 砚砚 approve, CI 7/7）。

## 1. 交付

- **Shared**：`GlobalTaskView`（`TaskView` + `threadTitle`）、`GlobalTaskListResult`。
- **Daemon Store/Service**：`TaskStore.listGlobal`（`tasks JOIN threads`，只取 `threads.created_by = actor.userId` 且
  `threads.deleted_at IS NULL`；`kind` / `status` / `ownerAgentId` 参数化过滤；`updated_at DESC, task_id ASC`）；
  `TaskService.listGlobal`（复用 `readKind/readStatus/readOwner/readLimit` 校验 + `linkedTriggers` 投影）。
- **Daemon API**：`GET /api/global-tasks`（operator session）——返回 `{ tasks, total }`；`limit` 1..200（默认 50）；
  非法 `status`/`kind`/`ownerAgentId`/`limit` → 400，未登录 → 401。
- **Web**：`TasksApi.listGlobal`、`useGlobalTasksStore`；`TasksPage`（`/tasks`，standalone）：
  - 状态 tab（全部/待办/进行中/阻塞/完成）+ 类型筛选（工作项/PR 跟踪）+ 负责人筛选；
  - 任务卡只读展示状态、标题、Feature、PR 状态/CI/review 徽标、说明、来源对话标题、负责人、定时触发数、更新时间；
  - 点对话标题跳 `/thread/<id>?pane=tasks`，ThreadPage 自动 `openFor(threadId, "tasks")` 并移除 `pane` 参数；
  - 空态（无任务 / 筛选无结果）、错误条、刷新按钮、390 响应式布局。
- **NavRail / AppShell**：启用左侧「Tasks」链接到 `/tasks`（active 状态），`/tasks` 作为 standalone 页面（隐藏 thread sidebar/topbar）。
- **边界**：只读总览，不改任务、不改 task 权限模型、不新增 A2A 工具；任务仍是 thread-scoped 账本。

## 2. 验证证据

- daemon targeted：`f095-global-tasks f095-task-api f095-task-board f095-task-snapshot f096-pr-tracking f018-db-migrations` — 6 files / 44 passed。
- daemon full：142 files passed / 4 skipped；897 tests passed / 5 skipped。
- web unit：63 files / 349 passed（新增 `tasks-page` 3、`global-tasks-store` 2、`task-store` 全局 query URL 1）。
- Playwright：全量 64 passed（1.2m），含新增 `f095-global-tasks`（跨 thread 聚合 + 筛选 + 跳回 thread 任务面板 + 390 无溢出）。
- scripts：101 passed；静态门禁：`check:doc-index`（106 / 96）、`check:sop-definitions`、`check:prompt-assets`、`check:legacy-boundary`、`check:daemon-layout`、`check:ts-imports`、`check:entry-graphs`、`check:browser-smoke`、root `tsc --noEmit`、`check:web`、changed-file biome、`git diff --check`。
- **冲突修正**：初版把聚合 API 放在 `GET /api/tasks`，全量回归触发 F016c legacy shell 守护（`/api/tasks` 是 task-first 夹具的 disabled 占位端点，预期返回 `{ disabled: true, tasks: [] }`）。已改为独立路径 **`GET /api/global-tasks`**，legacy 契约与测试保持原样。

## 3. Review, merge & deployment

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `daffc8115` —— **approve**。
  - ① API 作用域/权限：`threads.created_by = ?` + `threads.deleted_at IS NULL` 前置，过滤参数化，独立路径不碰 legacy `/api/tasks`；
  - ② 只读边界 + N+1：无写操作、无新 A2A 工具；`linkedTriggers` 逐 task 查询受 LIMIT 有界，可接受；
  - ③ 跳转链路：`?pane=tasks` 打开任务面板后清理 query；
  - ④ Hub 页面：筛选/空态/错误态/390（CI e2e 覆盖）。
  - **P3 复核**：砚砚称 `limit` 无上限；实读 `TaskService.listGlobal` → `readLimit(query.limit)`（`MAX_LIMIT = 200`，越界抛 `invalid_input` 400），daemon 测试已断言 `limit=201` → 400，P3 不成立，无需改代码。
- **PR CI**：7/7 success（`changes` / `verify` / `tests` / `supply-chain` / `mcp-conformance` / `e2e-browser` / `build-check-test`）。
- **Merge**：PR #523 merged `298bc525c`；merge tree `2be4848e3` 与 reviewed HEAD `daffc8115` tree 一致。
- **post-merge push CI**：`49793862166`（`superagentteam-work` @ `298bc525c`）。
- **Runtime**：`superagentteam-runtime` 已更新到 `298bc525c`（`build:offline` + production web rebuild），重启后 running / health ready（bootSequence 245）/ `--check-write` ok / web 200；web 产物含 `/api/global-tasks`；无新增 migration，未动 runtime data。
