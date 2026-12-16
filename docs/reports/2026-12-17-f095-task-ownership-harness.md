---
title: "F095.11 task ownership + system harness — claim/permissions, stale nudges, completion verification"
doc_kind: report
status: active
created: 2026-12-17
updated: 2026-12-17
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F095, superagentteam/F093]
---

# F095.11 task ownership + system harness — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f095.11-task-ownership`, branch `feat/f095.11-task-ownership`, base `260f32b0d`.
> Direction: operator 2026-12-16 —「任务的『领取 + 归属权限』可以做，同时系统要有 harness 进行辅助，更新状态还是交给 agent，系统主动催，不等自觉：后台定时扫 doing/blocked 长期没更新，唤醒 agent；agent 标 done 时记，系统需要校验」。
> Merge: PR #531 merged `5ce567072`（reviewed exact HEAD `9e1992fcf`, 砚砚 approve, CI 7/7）。

## 1. 交付

- **任务领取 + 归属权限**：
  - 未分配任务：thread 内任何 agent 可编辑；agent 把 `status` 改 `doing` 且未显式传 `ownerAgentId` 时自动认领（owner = 调用方）。
  - 已分配任务：仅当前负责人或 operator 可更新（title / why / status / ownerAgentId / relatedFeatureId / trackingStopped）；其他 agent 返回 403 `task_not_owner`（message 提示当前负责人）。
  - 负责人可显式转派 `ownerAgentId` 给另一 enabled agent 或 `null` 释放；operator 全权；删除仍仅 operator；`expectedRevision` CAS 不变。
  - A2A 工具按 `actor.agentId` 判定；operator API（无 agentId）不受限。
- **系统 harness：长期未更新主动唤醒（`TaskNudgeService`）**：
  - daemon 后台扫 `kind=work` 的 `doing`/`blocked` 且有 owner 的任务；默认每 60s 一次（`taskNudgeIntervalMs` 可注入）。
  - 默认阈值：`doing` ≥24h 未更新、`blocked` ≥72h；同任务冷却 24h；最多 2 次 owner 催办。
  - 催办写 `[任务催办]` system 消息 + `message_wake` 给 owner；不改 status / revision / updatedAt（`last_nudge_at` / `nudge_count` 单独记录）。
  - 升级：`nudgeCount >= 2` 后下一次 stale 检查写 `[任务催办·升级]`；有 active SOP binding 且主架构师 ≠ owner → wake 主架构师；否则 `mentionsUser: true`；升级后不再重复，直到任务被更新（手工 update 重置催办计数）。
- **完成记录 + 系统校验**：
  - 非 done → done 记录 `completion = { completedBy, completedAt, verification }`；reopen 清空；done→done 保留。
  - 校验：operator → `verified/operator_confirmed`；`pr_tracking` → 观测 PR `merged`/`closed` 为 `verified`（`pr_merged`/`pr_closed`），否则 `unverified`；`work` → 同 thread 且 `recordedAt >= task.createdAt` 的 approved 完成类 SOP gate（quality/review/merge/acceptance/completion）→ `gate_approved`，否则 `unverified`。
  - 不阻塞 done；Hub 任务卡与全局 `/tasks` 显示「✓ 系统确认」/「未验证（agent 自报）」；A2A 工具说明 + L0 `a2a.md` 指引同步（golden revision 更新）。
- **数据/迁移**：migration 022 `completion_json` / `last_nudge_at` / `nudge_count`；`MessageStore.listSopGates` 读取 `messages.extra.sopGate`。

## 2. 验证证据

- daemon targeted：`f095-task-harness`（9 新测试：ownership/claim/CAS、completion 记录与校验、nudge 阈值/冷却/升级/SOP 主架构师/未分配跳过）+ `f095-task-board` / `f095-task-api` / `f095-global-tasks` / `f095-task-snapshot` / `f096-pr-tracking` / `f018-db-migrations` / `f018-r1c-review2` / `f094-prompt-assets` 全绿。
- daemon full：143 files passed / 4 skipped；913 tests passed / 5 skipped。
- web unit：64 files / 364 passed（新增 TasksPane completion 徽标测试）。
- 静态门禁：root `tsc --noEmit`、`check:web`、changed-file biome、`git diff --check`、`check:doc-index`。

## 3. Review, merge & deployment

- **Review**：砚砚（缅因猫 glm5.3f）@ exact HEAD `9e1992fcf` —— **approve，无 P2/P3**：ownership（仅 agent actor 受限、403 `task_not_owner`、auto-claim 三条件、转派/释放、CAS）、TaskNudgeService（阈值/冷却/升级/不改 status/revision/updatedAt/unassigned 跳过）、done 校验（`recordedAt >= createdAt`、COMPLETION_GATES 白名单、PR 实际状态、operator_confirmed、reopen 清空、不阻塞）、migration 022 + Hub 徽标 + L0 golden 逐项核过。
- **PR CI**：7/7 success（`changes` / `verify` / `tests` / `supply-chain` / `mcp-conformance` / `e2e-browser` / `build-check-test`）。
- **Merge**：PR #531 merged `5ce567072`；merge tree `486b4002a` 与 reviewed HEAD `9e1992fcf` tree 一致。
- **post-merge push CI**：`49866182181`（`superagentteam-work` @ `5ce567072`）被紧随的 #532 docs push（`49868112051`，success）取代；PR #531 CI 7/7 已覆盖同一 tree（`486b4002a`）。
- **Runtime**：`superagentteam-runtime` 已更新到 `5ce567072`（`build:offline` + production web rebuild 854.59 kB），重启后 running / health ready（bootSequence 253）/ `--check-write` ok / web 200 / `/api/threads` 200；migration 022 已应用（`completion_json` / `last_nudge_at` / `nudge_count`）；部署前备份 `f018.db.bak-f095.11-runtime-20261216T180039Z`（0600）。
