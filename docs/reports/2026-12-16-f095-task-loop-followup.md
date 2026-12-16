---
title: "F095.4–F095.6 — task usage loop follow-up & verification evidence"
doc_kind: report
status: active
created: 2026-12-16
updated: 2026-12-16
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F095, superagentteam/F093]
---

# F095.4–F095.6 — task usage loop follow-up

> Worktree: `/home/ming/agent/codeteam-f095-task`, branch `feat/f095-task-usage-loop`, base `62ba71760`.
> Direction: operator 2026-12-15 —（1）给 operator 一个手动创建任务入口（借鉴 Clowder）；（2）P0-1；（3）P0-2 先只改 skill；不建新 feature，在 F095 上继续做。
> Merge: PR #515 merged `78d2bb5ca`（reviewed exact HEAD `4cd2424d1`, 砚砚 approve, CI 7/7）。

## 1. 交付

- **F095.4 operator 顶栏入口**：`ThreadTasksButton` 接入 `AppShell` 顶栏——图标 +「任务」+ 当前 thread 未完成任务数；点击 `openFor(threadId, "tasks")` 直达 Workspace 任务面板，面板内既有 inline「新建任务」表单（标题 / 说明 / 负责人）即手动创建入口；390 宽隐藏文字标签，保留图标与计数。
- **F095.5 task snapshot into turn context（P0-1）**：新增 `domains/tasks/snapshot.ts` 与 turn hook `T10`（order 750，readonly prompt hook）；有界（8 open + 2 done）、doing > blocked > todo > done 排序、blocked 顶部提醒 + why、title/why 截断与 sanitize；`createContextAssembler` 读取 `taskStore.list({ threadId, limit: 200 })`，无任务 skipped（`no_tasks`，既有 prompt 字节不变），读取失败仅记 `task_snapshot_unavailable` warning 不阻塞本轮。
- **F095.6 skill 引导（P0-2，先只改 skill）**：`feat-lifecycle` 立项建任务 / close 同步 done；`receive-review` P1/P2 修复任务 → done。明确口径：skill 文案是软引导，不宣称保证执行；保证“看得见”的是 F095.5 的系统注入。
- **文档**：`docs/architecture/0023-turn-context-assembly.md`（13 hooks + T10）、`0024` / `docs/README.md` 计数同步、F095 spec/plan、F089 缺口清单注记。

## 2. 验证证据

- daemon targeted：`f095-task-snapshot f093-turn-context-pipeline f095-task-board f095-task-api f091-system-prompt f089-sop-runtime f094-prompt-assets` — 7 files / 45 passed。
- daemon full：140 files passed / 4 skipped；884 tests passed / 5 skipped。
- web unit：61 files / 337 passed（含 `thread-tasks-button.test.tsx`、`tasks-pane.test.tsx`）。
- Playwright：`f095-task-panel` 1 passed——顶栏 `任务，1 项未完成` 入口 → 任务面板 → 新建 / 改状态 / 改负责人 / 390 无横向溢出。
- skills：2 files / 18 passed。
- 静态门禁：`check:doc-index`（105 / 95）、`check:sop-definitions`、`check:prompt-assets`、`check:legacy-boundary`、`check:daemon-layout`、`check:ts-imports`、`check:entry-graphs`、`tsc --noEmit`、web typecheck、changed-file biome、`git diff --check`。

## 3. Review & merge

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `4cd2424d1` —— **approve，无 P2/P3**。
  - T10 注入安全：caps / 七层 sanitize（含 `[Task Snapshot…]` 自引用剥离防伪造）/ 排序确定性 / 无任务字节兼容 / 读取失败降级均核过。
  - 顶栏入口 + 计数语义 + 390、skill 软引导口径、0023 13 hooks 同步核过。
- **PR CI**：`changes` / `verify` / `tests` / `supply-chain` / `mcp-conformance` / `e2e-browser` / `build-check-test` 7/7 success（run `49601337287`）。
- **Merge**：PR #515 merged `78d2bb5ca`；merge tree `b2960143` 与 reviewed HEAD `4cd2424d1` tree 一致。
- **Post-merge push CI**：`49601996382`（`superagentteam-work` @ `78d2bb5ca`）。

## 4. Runtime deployment（2026-12-16）

- **部署目标**：runtime `/home/ming/agent/superagentteam-runtime`（web `3005` / daemon `3014`，data `~/.superagentteam-runtime/data`，env `~/.config/superagentteam/runtime.env`）更新到 `superagentteam-work` @ `603e987ad`（含 F089.4–F095，100 commits；此前为 Dec 13 的 `main@3bf4116a7` 发布基线）。
- **步骤**：`git checkout 603e987ad` → `NODE_ENV=development npm run build:offline` → `env -u NODE_ENV npm run build --workspace @superagentteam/web`（production bundle `831.68 kB`，避免 `NODE_ENV=development` 产出 1.2MB dev bundle）→ `runtime end` → 备份 `f018.db` → `runtime start --worktree ... --web-port 3005 --daemon-port 3014 --env-file ...`。
- **验证**：`runtime status` = `running`（daemon/web pid alive + identity verified）；`--check-write` = `ok`（400 校验响应）；`/health` = `ready`、`runningRevision=603e987ad…`、`bootSequence=237`；web `3005` = 200、`/api/threads` = 200；DB migration 020 已应用（`tasks` 表 + 11 列）；Playwright 实机确认对话顶栏「任务」入口 → Workspace 任务面板「新建任务」/空态可见。
- **数据备份**：`~/.superagentteam-runtime/data/f018.db.bak-f095-runtime-20261216T091436`（0600）。
