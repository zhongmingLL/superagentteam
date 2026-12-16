---
title: "F096 PR/CI tracking tasks — implementation & verification evidence"
doc_kind: report
status: active
created: 2026-12-16
updated: 2026-12-16
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F096, superagentteam/F095, superagentteam/F086]
---

# F096 PR/CI tracking tasks — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f095-task`, branch `feat/f096-pr-tracking`, base `a6faf7dce`.
> Decisions: DP-F096 1=A..5=A（spec `docs/features/F096-pr-ci-tracking.md`）。

## 1. 交付

- **数据**：migration 021（`tasks.kind` `work|pr_tracking`、`subject_key`、`tracking_json`、`(thread_id, subject_key)` 唯一索引、`kind` 索引）；shared `TaskKind` / `PrTrackingState` / `MessageExtra.prTracking`。
- **Service/Poller**：`domains/pr-tracking/`——PR URL/`owner/repo#123` 解析；`gh pr view --json` 只读 fetcher 与 CI/mergeable/review/state 归一；`PrTrackingService.pollOnce` 首次静默、fingerprint 变化时写 system 消息 + `message_wake` 队列项唤醒 owner、`gh` 失败记 `lastError`、merged/closed 终态停止轮询；不自动改 task status。
- **工具/API**：`superagentteam_track_pr`（tool surface / credential allowlist / control dispatch / pi extension）；`POST /api/threads/:id/tasks {pr}`；`GET /api/threads/:id/tasks?kind=pr_tracking`；L0 `a2a.md` 新指引（golden revision 同步）。
- **Hub**：TasksPane 新增「跟踪 PR」内联表单；PR 任务卡显示 `owner/repo#N` 链接 + state/CI/冲突/review 徽标 + 同步失败提示；T10 快照仅渲染 work 任务。

## 2. 验证证据

- daemon targeted：`f096-pr-tracking f095-task-snapshot f095-task-board f095-task-api f018-db-migrations f094-prompt-assets f018-r5-a-tool-bridge f025-tool-schema f093-agent-roster f018-r3-b-multi-mention` — 10 files / 82 passed。
- daemon full：141 files passed / 4 skipped；895 tests passed / 5 skipped。
- web unit：61 files / 343 passed（含 PR 状态卡与「跟踪 PR」表单用例）。
- Playwright：`f095-task-panel` + `f096-pr-tracking` 2 passed（PR 卡芯片/链接、跟踪 PR 表单 → 新卡、390 无溢出）。
- 静态门禁：`check:doc-index`（106 / 96）、`check:sop-definitions`、`check:prompt-assets`、`check:legacy-boundary`、`check:daemon-layout`、`check:ts-imports`、`check:entry-graphs`、`tsc --noEmit`、web typecheck、changed-file biome、`git diff --check`。
