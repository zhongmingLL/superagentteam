---
feature_ids: [superagentteam/F075]
related_features: [superagentteam/F037, superagentteam/F044, superagentteam/F046, superagentteam/F048]
title: "F075: A2A post_message parity — tool-time successor admission + reply semantics"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM-5.3-Flash)"]
created: 2026-12-02
updated: 2026-12-02
architecture_cell: "dispatch"
map_delta: "fix: post_message/cross_post_message successor queue admission returns to tool time; clarify final-reply semantics"
source_decision: "operator 2026-12-02：F037 A2A 实测发现 @agentB 的 dispatch 要等 agentA turn 结束（52s），且 agentA 误以为只有 post_message 才能让回复出现在 thread。"
---

# F075: A2A post_message parity — tool-time successor admission + reply semantics

## Why

operator 在 F037 的 A2A 实测中发现两处与 Clowder 的偏移：

1. **successor dispatch 被 caller turn 阻塞**：A 调 `post_message` 唤醒 B 后，B 的 queue entry
   要等 A 的 T2 response durable commit 才创建；A 还在跑 `sleep` 时 B 的 dispatch 排队
   52s。Clowder 在 tool-time 就 enqueue 并 `requestDrain`，其 drain 循环明确不等待
   provider turn。
2. **工具语义误导**：A 认为普通文本只是内部输出，必须调用 `post_message` 才能让回复
   出现在 thread；实际普通 final response 会由 route/T2 自动提交。工具描述缺少
   “最终回复已经自动成为消息”的明确说明。

根因：Clowder 有两条不同的 A2A successor 路径，F046b 把它们混用了：

- **route-level successor**（final-response 的 mentions/route outcome）：在 response
  durable commit 之后 admission（Clowder `route-serial.ts` / `commitCompletedRouteResponse`
  的 `admitWake`）。这是 0007/0050 之前纠正的约束，**仍然成立**。
- **explicit `post_message`/`cross_post_message` tool**：在 tool-time 直接
  `enqueueA2ATargets` + `requestDrain`，target 可以与 caller 并发（Clowder
  `callback-a2a-trigger.ts` / `InvocationQueue.onAdmitted`）。

F046b 把 route-level 的 durable-commit 规则套到了 explicit tool 路径，导致 B 等 A 的
T2。F075 只恢复 tool-level admission；route-level successor 的 T2 约束不变。

## 范围

- `post_message` / `cross_post_message`（targets 非空）：message + queue entry 同一事务
  创建，tool result 立即返回 `queueEntryId`。
- Tool 成功后立即触发 daemon queue drain（不等 250ms 轮询）。
- `post_message` 描述与 prompt guideline 明确：普通 final response 自动提交；
  `post_message` 只用于独立的 mid-turn 更新或唤醒。
- 旧 F046b `pendingSuccessor` claim：仍由 T2/T4 flush，作为升级兼容；新写入不再产生。

## 非目标

- 不改变 `routeSerial` / `routeParallel` 的 invocation 内语义。
- 不改变 route-level A2A successor（final-response mentions/route outcome）在 response
  durable commit 后 admission 的约束；本 feature 只修 explicit post/cross tool 路径。
- 不改变 multi_mention 的 fan-out/aggregate/callback 语义。
- 不引入新的 UI 或 thread 元数据。

## 验收标准

- [x] AC1：targeted `post_message` / `cross_post_message` 在 tool-time 创建 message + queue entry；
  result `queueEntryId` 非空；message-only 仍不建 queue。
- [x] AC2：A 的 turn 被延迟时，B 仍能在 A 结束前被 queue drain 启动并完成（无 52s 串行等待）。
- [x] AC3：`superagentteam_post_message` 描述与 prompt guideline 明确“普通 final response
  自动提交；不要仅为发布最终答案而调用 post_message”。
- [x] AC4：replay/idempotency、loop guard、cross-thread provenance、queue cap 行为保持。
- [x] AC5：F046b legacy `pendingSuccessor` 的 T2/T4 flush 仍通过现有测试。
- [x] AC6：daemon targeted + fullstack 测试、`npm run check` 绿；docs 同步。

## AC-E2E（0021）

- B: `packages/superagentteam-daemon/test/f044-route-fullstack-e2e.test.ts`
  （delayed A → B 在 A turn 结束前收到 provider 请求）。
- U: n/a — 无 web surface 变更。
- P: `packages/superagentteam-daemon/test/f044-route-fullstack-e2e.test.ts`
  （真实 pi worker + mock provider fullstack）。

## 调研结论（Clowder vs SAT）

- **explicit tool 路径**：Clowder 的 `enqueueA2ATargets` 在 `post_message` tool handler
  内直接 `enqueueExistingMessageDurable`，`InvocationQueue.onAdmitted` 立即
  `queueProcessor.requestDrain(threadId)`。
- Clowder `QueueProcessor.runDrain` 的注释明确：一个 drain 只拥有一个 source entry，
  durable handoff callback 触发下一次 drain；“without waiting for providers to finish
  their work”。因此 B 的 target slot 空闲时可以在 A turn 运行中启动。
- **route-level 路径**：Clowder `route-serial.ts` 明确 “A2A successors are admitted only
  after the current response is durably completed”，由 `commitCompletedRouteResponse`
  的 `admitWake` 在 response commit 后执行。这个约束与 explicit tool 路径不是同一层。
- SAT v1 不解析 final-response 正文 `@`，因此没有 route-level successor 的生产路径；
  F046b 把 route-level 的 T2 规则套到 explicit tool 路径，直接造成 A 运行中 @B 时
  B 等 A turn 结束（实测 52s）。
- 结论：**不是 `routeSerial` 本身的问题**；`routeSerial` 只负责单 invocation 内的
  target 顺序。偏移点是 explicit tool successor 的 admission 时机。F075 恢复
  tool-time admission，route/T2/T3/T4 owner 与 route-level durable-commit 约束不变。

## 实现

- `A2AToolService.admit`：targets 非空时同一事务内 `message.append` +
  `queue.enqueue`，并把 `queueEntryId` 写入 `toolCallClaims`；tool result 立即返回。
- `A2AToolServiceDeps.onQueueAdmitted`：tool 成功后立即触发 daemon `requestDrain()`，
  不依赖 250ms 轮询。
- `A2A_V1_TOOL_SPECS.post_message` / `cross_post_message` 描述与
  `A2A_PROMPT_GUIDELINES`、`buildThreadPrompt` 明确 final response 自动提交。
- F046b `pendingSuccessor` 保留为 legacy 兼容：新写入不再产生；旧 claim 仍由 T2/T4
  flush（与 route-level durable-commit 语义不冲突）。

## 验证

- daemon 全量：103 files / 641 passed（5 skipped）。
- F075 fullstack（`f044-route-fullstack-e2e.test.ts`）：A 的 response 延迟 1.5s，
  B 的 provider 请求在 A R terminal 前到达（`aCompletedWhenBRequested=false`）；
  绿灯前做过红证：临时禁用 tool-time enqueue → `successorQueue` 不存在，测试失败。
- `f018-r3-a-post-cross-post`：post/cross tool result 立即返回非空 `queueEntryId`，
  message + queue 同事务；message-only 仍为 null。
- `f025-tool-schema` + `f018-r2-session-history`：工具描述与 thread prompt 的
  final-response 语义有机械断言。
- `NODE_ENV=development npm run check`：绿（含 `check:doc-index`、`tsc`、web typecheck）。

## 收口记录（2026-12-02）

- PR [#347](https://github.com/zhongmingLL/superagentteam/pull/347) merged `e4de801fd`。
  review 链：`16c990ea24` 代码 approve → `065186e5b3` docs-only 边界校准 →
  `d9648ffb5` base 回灌；砚砚 approve，CI 6/6。
- 依赖阻塞由独立 hotfix PR [#348](https://github.com/zhongmingLL/superagentteam/pull/348)
  解除：`ws` 8.23.1 + `minimatch` 11.0.9，merged `803614979`；`npm ci` 干净安装、
  `npm audit`（prod）零 unaccepted advisories。
- Runtime 部署 `e4de801fd`：干净 `npm ci` + `build:offline` 后启动；3005=200，
  daemon/web health 正常，runtime `ws 8.23.1` / `minimatch 11.0.9`。
- 行为验证以 `f044-route-fullstack-e2e.test.ts` 的 F075 用例为准：A 延迟时 B 在 A
  response terminal 前收到 provider 请求；红/绿证据见上。
