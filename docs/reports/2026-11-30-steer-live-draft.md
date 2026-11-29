---
feature_ids: [superagentteam/F053, superagentteam/F060]
related_features: [superagentteam/F018, superagentteam/F062]
title: "Steer 队列可见性 + live draft 刷新恢复"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
---

# Steer 队列可见性 + live draft 刷新恢复

## 现象

operator 实机：

1. Agent A 运行中发送新消息卡顿几秒（发送中）；发送完不显示队列，无法操作 steer。
2. 刷新后队列出现，但 Agent A 原有 thinking/正文变成空的“正在回复”——live 内容丢失。

## 根因

1. `POST /api/messages` 的 ingress admission 成功后没有 publish change event。
   实时会话下 A2A 轮询是 30s；`onSend` 又先 await 聊天消息 refresh，队列 strip
   只能等轮询/刷新才出现。
2. daemon 已把流式内容持久化到 `response_drafts`，但 `/api/threads/:id/live`
   只返回 invocation 列表，没有 draft；web 的 live 文本/thinking 只存在
   in-memory execution store，刷新后为空。Clowder 对应做法是在 messages 读取时
   把 DraftStore 合并进 response；SAT 采用等价但更轻的 live draft projection。

## 修复

- messages route 在 admission 成功/幂等重放后 publish
  `["messages","queue","thread"]`；browser wiring 传入 `changeBus`。SSE 订阅者
  立即 refresh queue/live，不再等 30s 轮询。
- `/api/threads/:id/live` 增加 `drafts`（turnExecutionId/agentId/content/
  thinking/toolEvents/createdAt/updatedAt），来源是 canonical
  `ResponseDraftStore`。
- web `LiveSnapshot`/A2A store 保存 drafts；`useExecutionStore.hydrate()` 用
  draft 初始化 live text/thinking/toolEvents，并带 `updatedAt` 闸门防止旧
  snapshot 覆盖更新后的 token。ThreadPage 在 A2A snapshot 到达时 hydrate。
- `chatStore.send()` 在 admission 后立即插入已接纳的用户消息并清 pending，
  `refresh()` 改为后台执行；onSend 可以马上 refresh A2A，队列 strip 不再被
  消息刷新阻塞。

## 验证

- daemon `api-messages` 9/9（新增 SSE change topic 集成测试）；
  `api-queue-live` 7/7（新增 live draft 投影断言）。
- web 183 tests（execution hydrate、optimistic send）。
- E2E 13/13，新增 F060 “hydrates the persisted in-flight draft after a refresh”
  （route mock live snapshot → 真实 MessageList 显示 draft text/thinking）。
- 现有 F053 queue snapshot UI + F060 40-token SSE 用例继续通过。

## 合入与部署

- PR #314（base `superagentteam-work`）reviewed HEAD `35b3db1e5`；
  砚砚 approve，无 P1/P2；CI 6/6（e2e-browser 1m29s 含新增 hydration spec，
  build-check-test 2m42s headSha 逐字 pin）。
- merge commit `efd16fddb`；runtime worktree 已 ff 到该 commit 并重建
  daemon/web dist；按 runbook 拉起后 `health.runningRevision=efd16fddb335dc…`，
  web 3005 返回 200。

## 实机复验（operator 场景，2026-11-30）

在 runtime 3005 的 `queue-测试` 线程用真实 agent A 复验两条 bug；截图
`docs/design/F053/f053-f060-verify-queue-draft-3005.png`。

1. **运行中发送 → 队列立即出现（未刷新）**：A 执行心跳任务期间发送第二条
   `@agentA` 消息，`消息队列` 区域立即出现，显示 `#2 Agent A 排队中` 与
   `处理这条` 入口；点击后出现 steer 对话框（「接进当前回复」/「停下并处理
   这条」）。A 的 turn 结束后排队消息被自动认领处理，队列清空。修复前需要
   刷新才能看到队列。
2. **刷新 → live draft 恢复**：A streaming 中（thinking
   `Run heartbeat task…` + 正文 `收到，心跳任务开始 🚀` + `正在回复…`）刷新页面，
   thinking/正文/`正在回复…`/执行中状态/操作入口/队列条全部恢复；draft 不再
   变回空壳「正在回复」。工具执行详情刷新后需等下一 SSE 事件才回到`运行中`，
   不影响正文/thinking 的恢复语义。

## 边界

- 本修复让刷新恢复 daemon 已持久化的 draft 快照；SSE 断线期间未 flush 的
  100ms/4KB 尾部 token 仍可能丢，下一次 draft flush 会补上。
- F053 browser 用例仍是 QueueSnapshot UI fixture；ingress→queue change 由
  daemon SSE 测试覆盖，steer action 语义由 fullstack 覆盖。

[宪宪/deepseek-flash🐾]
