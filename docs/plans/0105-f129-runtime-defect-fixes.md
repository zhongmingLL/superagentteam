---
title: "F129 实施计划 — SOP 测试暴露运行时缺陷修复"
status: done
created: 2026-12-29
updated: 2026-12-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F129
related_features: [superagentteam/F018, superagentteam/F078, superagentteam/F120, superagentteam/F089]
---

# F129 实施计划 — SOP 测试暴露运行时缺陷修复

来源：SuperFinaceTeam SOP 全场景测试（S1–S9）findings F-01/F-02/F-03/F-04；
operator 2026-12-29 拍板「开 F129，先集中修复 bug，后续测试等指令」。目标与契约见
`docs/features/F129-runtime-defect-fixes.md`。

Architecture cell: 无新增 cell；改动落在 `queue`（ledger/processor）、`invocation/recovery`
（reaper）、`pi-worker/rpc-client`（prompt timeout）、`execution/turn`、`app/daemon-a2a`
（env + bounded shutdown）、`infrastructure/supervisor`（end grace）。无 migration /
A2A tool / web / SOP definition 变化。

Why: 四个缺陷互相放大 —— claim 60s 过期导致 provider-phase 收敛回滚、自动重试失效，
超时只能靠 reaper 300s grace 兜底（线程卡 ~10min）；`runtime end` 又把 in-flight
drain 当成无限等待，长 turn 必 degraded。

## 关键契约

- **claim 续租**：`renewClaim` 仅当前 holder 可续；`QueueProcessor` 在飞期间每
  `claimTtlMs/3` 续租（默认 TTL 60s），`finally` 停止。
- **prompt timeout = inactivity**：worker 任意事件重置 timer；静默 `timeoutMs` 超时；
  默认 `600_000`，env `SUPERAGENTTEAM_PROMPT_TIMEOUT_MS` 可配（`A2ADaemonControlPlane`）。
- **自动重试边界不变**：post-prompt-delivery 失败不自动重试（F078）；provider-phase
  失败按 `MAX_PROVIDER_AUTO_RETRIES=3`（1+3 attempts）自动重试。
- **anchor TTL**：failed/partial_failed parent 的 `queued + targets=[]` anchor 超过
  30d 由 reaper 清理（`retryAnchorTtlMs` 可注入）；`requestRetry` 边界不变。
- **runtime end bounded shutdown**：daemon close 先等 `shutdownDrainMs`（2s），仍在飞
  → `pool.closeAll` 中断 provider（可重试 provider 失败 → target 回队列），再等
  `shutdownConvergeMs`（5s）；`RuntimeService.DEFAULT_END_GRACE_MS` 8s → 15s。

## 工作单元

### W1 — 立项 + RED 测试
- 新建 feature doc / plan 0105，BACKLOG / docs README 登记。
- 新增 `packages/superagentteam-daemon/test/f129-runtime-defect-fixes.test.ts`：
  claim 续租（>TTL turn 后失败仍可 restore + 自动重试）、renewClaim 权限栅栏、
  anchor 30d TTL 清理、env prompt timeout 解析、inactivity timer 行为（fake worker）、
  daemon close 有界中断。
- 预期先 RED。

### W2 — 实现（GREEN）
- `domains/queue/ledger/store.ts`：`renewClaim` + `deleteExpiredRetryAnchors`。
- `domains/queue/processor/index.ts`：claim 续租 timer + `claimTtlMs` dep +
  convergence 失败日志。
- `pi-worker/rpc-client.ts`：inactivity timer reset。
- `domains/execution/turn.ts`：`DEFAULT_PROMPT_TIMEOUT_MS = 600_000`。
- `app/daemon-a2a.ts`：`SUPERAGENTTEAM_PROMPT_TIMEOUT_MS` 解析 + bounded `close()`。
- `app/a2a-runtime.ts`：`claimTtlMs` / `retryAnchorTtlMs` 透传。
- `domains/invocation/recovery/index.ts`：reaper 调 `deleteExpiredRetryAnchors` +
  `expiredAnchorsDeleted`。
- `infrastructure/supervisor/service.ts`：`DEFAULT_END_GRACE_MS = 15_000`。

### W3 — 验证
- `f129-*` targeted + `f044b` / `f018-r2a` / `f018-r2d` / `f018-queue-ledger` /
  `runtime-service` / `f018-r5-b-daemon` 回归。
- daemon full（`npm test --workspace @superagentteam/daemon`）、`npm run check`、
  `build:offline`、`git diff --check`。
- 隔离栈复验（可选）：长 turn 中断/重试 + `runtime end` 在飞返回 stopped。

## 状态

- W1：完成（feature doc / plan 0105 / BACKLOG / docs README；RED 确认）。
- W2：完成（`renewClaim` + 心跳续租、inactivity prompt timeout + env 600s 默认、
  convergence 失败日志、30d anchor TTL、bounded close + end grace 15s、`claimTtlMs` /
  `retryAnchorTtlMs` 注入 seam；GREEN 7/7）。
- W3：完成（targeted 8 files / 83 tests 绿；daemon full 187 files / 1228 tests 绿；
  `npm run check` / `build:offline` / `test:scripts` 143/143 绿）。
- W4：完成（砚砚 exact-HEAD `/ delta` approve `469b8fb4a` → PR #647 CI 7/7 绿 →
  merged `d7b49f19c` → post-merge CI attempt 2 7/7 绿 → runtime 部署 `d7b49f19c`
  boot 343 → closeout 文档 + worktree cleanup）。

### W4 — Review / merge / 收口
- 非作者 exact-HEAD review（砚砚）→ PR CI → merge → post-merge CI →
  部署 runtime → closeout 文档（AC 勾选 + Evidence）+ 工位释放。
