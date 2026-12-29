---
feature_ids: [superagentteam/F129]
related_features: [superagentteam/F018, superagentteam/F078, superagentteam/F118, superagentteam/F120, superagentteam/F089]
topics: [runtime, queue, claim-lease, prompt-timeout, auto-retry, reaper, shutdown, runtime-end]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-29
updated: 2026-12-29
source_decision: "operator 2026-12-29：1) 开 F129；2) 现在先集中修复 bug，后续测试等指令。"
---

# F129: SOP 测试暴露运行时缺陷修复 — prompt timeout / claim 租约 / 自动重试 / 空 targets / runtime end

> **Status: implemented — PR #647 merged `d7b49f19c`（reviewed exact HEAD
> `469b8fb4a`，砚砚 approve 无 P1/P2，3 条 P3 非阻塞；PR CI run `52449379315` 7/7 绿，
> post-merge CI attempt 2 7/7 绿）；runtime 已部署 `d7b49f19c`（boot 343，health
> ready / check-write ok / mission-hub 200）。** 来源：SuperFinaceTeam SOP 全场景测试（S1–S9）发现
> `/home/ming/agent/sft-sop-test/findings.md` F-01/F-02/F-03/F-04；operator 2026-12-29
> 拍板开 F129 先修 bug。基线 `origin/superagentteam-work` @ `ccf8b3ae5`。
> 关联：F018（A2A runtime / queue / recovery）、F078（provider retry diagnostics）、
> F120（worktree/runtime lifecycle）、F089（SOP 平台化）。

## Why

S1–S9 全场景测试跑通了开发 SOP，但 SOP 自动化被四个运行时缺陷严重拖慢：

- **F-01（P1）300s prompt timeout 反复掐断多步 turn**（2 小时 10+ 次）：prompt 后 300s
  绝对超时 → worker 被 retire → invocation 仍 `running` → 等 reaper 300s grace 才标
  `failed: provider_exited_without_terminal` → 线程卡 ~10 分钟；`promptTimeoutMs` 只有
  代码默认 300_000，无 env/config 入口。
- **F-02（P2）provider-phase 失败没有自动重试**：超时/convergence 失败后队列里没有
  恢复的 target，需 operator nudge 才能继续（`MAX_PROVIDER_AUTO_RETRIES=3` 的预算从未
  真正跑到）。
- **F-03（P2）`targets: []` 的 queued 队列条目滞留**：测试期间累计 12 条；长 turn 中
  claim 过期，entry 翻回 `queued`（targets 已 retire）；failed parent 的 retry anchor
  也无上限留存（文档承诺 30d TTL，未实现）。
- **F-04（P2）`runtime end` 在长 turn 期间超时 → degraded**：web 已退、daemon 留在
  stopping 直到 in-flight 链跑完；state `degraded`（`runtime_end_timeout`），cron
  supervisor 重拉报 `runtime_already_running`。

## Current State / 根因

### F-01/F-02：claim 租约 60s 过期 → convergence 回滚 → 静默吞错

- `QueueProcessor.claimNext` 固定 `ttlMs: 60_000`，全程不续租（`0007 §3.2`）。
- 任何 >60s 的 turn：reaper `restoreExpiredClaims` 把 entry `claimed → queued`
  （`targets_json` 已 retire 为空）。
- prompt 超时后 `turn.run` 抛 `RpcTimeoutError` → `AgentRouter` 返回 route error →
  `QueueProcessor.convergeProviderFailure` 在单事务里走
  `queue.restoreTargets(claimId)`；claim 已过期 → `state_changed` → 抛
  `provider_phase_restore_state_changed` → 事务回滚 → `catch { convergenceFailed.push;
  void convergenceError; }` 静默吞掉。
- 结果：turn 留在 `running`，reaper 再等 300s grace → `interrupted /
  provider_exited_without_terminal` → parent `failed`；自动重试预算没机会运行。
- `promptAndWait` 的 timer 是从 prompt 开始计的**绝对 300s**（不是 inactivity），
  `promptTimeoutMs` 无 env/config 入口。

### F-03：空 targets 队列

- 长 turn 期间 claim 过期 → reaper `restoreExpiredClaims` → row `queued` + `targets: []`
  （parent 仍 running，`RETRY_ANCHOR_FILTER` 不排除它，`countQueued` 计入）。
- failed/partial_failed parent 的 retry anchor 文档承诺「显式 retry、operator abandon 或
  30d TTL」删除；30d TTL 清理未实现 → anchor 永久留存。

### F-04：runtime end 长 turn 超时

- `RuntimeService.end()` 的 daemon 停止 grace = `DEFAULT_END_GRACE_MS` 8s。
- `A2ADaemonControlPlane.close()` 先 `await Promise.allSettled(activeDrains)`（无上界），
  长 turn 要等 `promptTimeoutMs`（300s+）→ daemon 仍在 draining → `end()` 超时写
  `state: degraded` / `runtime_end_timeout`。

## Design / 修复

1. **claim 续租（F-01/F-02 根因）**
   - `QueueLedgerStore.renewClaim(threadId, queueEntryId, claimId, { ttlMs, now })`：
     仅当前 claim holder 可续期 `claim_expires_at`。
   - `QueueProcessor` 在 `processEntry` 在飞期间按 `claimTtlMs / 3` 心跳续租
     （`unref`，`finally` 停止）；`claimTtlMs` 默认 60_000，可注入。
   - 长 turn 不再丢 claim → provider-phase 失败时 `restoreTargets` 成功 → 自动重试
     （attempt 2..4）按 `RetryDeferrals` 退避运行。
2. **convergence 错误可见（F-01）**
   - `convergeProviderFailure` 的 catch 记录 `provider_phase_convergence_failed` warn 日志
     （thread/queue/attempt/agent/error），不再静默 `void`。
3. **prompt timeout 可配 + inactivity 语义（F-01）**
   - `RpcConnection.promptAndWait` 的 timer 改为 **inactivity**：收到任意 worker 事件即
     重置；静默 `timeoutMs` 才超时。避免活跃多步 turn 被 300s 绝对时长掐断。
   - `SUPERAGENTTEAM_PROMPT_TIMEOUT_MS` env 入口（`A2ADaemonControlPlane`：
     `options.promptTimeoutMs ?? env ?? DEFAULT_PROMPT_TIMEOUT_MS`），默认
     **600_000**（10 分钟），`turn.ts` 兜底同值。
4. **空 targets 清理（F-03）**
   - 续租消除 turn 中 `queued + targets: []` 的伪滞留。
   - 实现文档承诺的 **30d retry anchor TTL**：`QueueLedgerStore.deleteExpiredRetryAnchors
     (now, ttlMs)` 由 `InvocationOwnerReaper.runOnce` 调用（仅删 failed/partial_failed
     parent 的空 targets queued anchor；`retryAnchorTtlMs` 可注入，默认 30d），
     `RecoveryRunResult.expiredAnchorsDeleted` 上报数量。
5. **runtime end 有界关闭（F-04）**
   - `A2ADaemonControlPlane.close()`：先停 loop；等 `shutdownDrainMs`（默认 2s）让短
     turn 自然收尾；仍在飞 → `pool.closeAll("daemon-shutdown")` 中断 provider 调用
     （`RpcProcessExitError` → 可重试 provider 失败 → `restoreTargets` 回队列 → 重启后
     自动重试）；再等 `shutdownConvergeMs`（默认 5s）收敛，然后关闭 DB。
   - `RuntimeService.DEFAULT_END_GRACE_MS` 8s → 15s（覆盖 bounded shutdown）。
   - 结果：`runtime end` 在长 turn 期间也能在 grace 内返回 `stopped`，不再 degraded。

## Non-goals（边界）

- **post-prompt-delivery 失败仍不自动重试**（F078 决定：prompt 已接收后 provider 失败
  写 failed R + ack，不重放；operator 用 `requestRetry` 手动重试）。F129 修的是
  **provider-phase（未 terminal）** 自动重试路径。
- 不改 reaper `provider_exited_without_terminal` 的 300s grace 默认值（修好 claim 后
  只有真僵尸走这条路）。
- 不改 SOP definition / skill / web 行为；不新增 migration / A2A tool / API 契约。

## AC

- [x] AC-1：claim 在飞期间自动续租；>60s 的 turn 之后 provider-phase 失败仍能成功
      `restoreTargets` 并自动重试（attempt 2），不再掉进 reaper 300s grace。
- [x] AC-2：`promptAndWait` 的 timer 按 inactivity 重置（持续事件不超时；静默超时
      才触发），`SUPERAGENTTEAM_PROMPT_TIMEOUT_MS` 生效，默认 600_000。
- [x] AC-3：convergence 失败有 warn 日志（`provider_phase_convergence_failed`），不再静默。
- [x] AC-4：reaper 删除 >30d 的 failed/partial_failed 空 targets anchor，保留新鲜 anchor
      与普通 pending entry。
- [x] AC-5：`runtime end` 在长 turn（in-flight provider）期间在 grace 内回到 `stopped`；
      daemon 有界关闭并让被中断 target 可重试。
- [x] AC-6：targeted 测试 + daemon full + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review（砚砚）通过。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f129-runtime-defect-fixes.test.ts`
- U: n/a — 本 feature 无 Hub web 源码变化（仅 runtime daemon）
- P: n/a — 本 feature 无浏览器页面行为变化（daemon 层测试覆盖全部修复）

## Risk

- claim 续租 timer 在测试中必须 `unref` 并在 finally 清理，避免泄漏/挂起进程。
- inactivity 语义依赖 worker 持续发事件；长工具调用（无事件）仍受 `timeoutMs` 限制
  （默认 10 分钟，可 env 调整）。
- 关闭时中断 in-flight provider 会把 turn 标为 `provider_phase_failed` 并重试；
  若重启后 provider 仍不可用，会走完 3 次自动重试后失败（有界，不会无限循环）。
- 30d anchor 删除后 `requestRetry` 会返回 `retry_anchor_missing`（与文档 TTL 一致）。

## Evidence

- 测试发现：`/home/ming/agent/sft-sop-test/findings.md`（F-01..F-13）、
  `sop-test-log.md`（S1–S9）。
- 生产 DB 观察：12 条 `queued + targets=[]` 条目全部对应 failed parent（retry anchor）；
  15:11:11 coder turn 在 15:12:32（claim TTL 60s 到期）被 `restoreExpiredClaims` 翻回
  `queued`，15:21:32 由 reaper 标 `provider_exited_without_terminal`。
- 实现与本地验证（2026-12-29）：
  - 新增 `packages/superagentteam-daemon/test/f129-runtime-defect-fixes.test.ts`
    7 tests（claim 续租长 turn 收敛 + 自动重试 attempt 2、renewClaim CAS、anchor 30d TTL、
    env 解析与接线、inactivity timer trickle/silent、bounded close）。
  - 已验证 RED：无 claim heartbeat 时长 turn 测试失败；其余修复点在实现前失败。
  - targeted：`f129-*`、`f044b`、`f018-r2a`、`f018-r2d`、`f018-queue-ledger`、
    `runtime-service`、`f018-r5-b-daemon`、`control-worker-rpc`、`f018-r4-d2-restart`
    8 files / 83 tests 绿。
  - daemon full：187 files passed / 4 skipped，1228 tests passed / 5 skipped。
  - `npm run check`、`build:offline`、`test:scripts` 143/143 绿。
  - W4 收口（2026-12-29）：PR #647 opened → 砚砚 review `b00555a9d` approve +
    delta 复审 `92da983c5`（supply-chain node-forge 1.5.0）与 `469b8fb4a`（feature doc
    `## AC-E2E`）→ CI run `52449379315` 7/7 绿（changes / verify / tests /
    e2e-browser / mcp-conformance / supply-chain / build-check-test；generate run
    `52449379376` pass）→ merged `d7b49f19c` → post-merge CI `52450621611` attempt 2
    7/7 绿（attempt 1 仅 `f087-hold-message.spec.ts` 45s click timeout 已知 flake）→
    runtime 部署 `d7b49f19c`（boot 343，health ready、check-write ok、`/api/mission-hub`
    200；部署前 DB 备份 `f018.db.bak-f129-runtime-20261229T045455Z` integrity ok）。
