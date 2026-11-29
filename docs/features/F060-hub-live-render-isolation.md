---
feature_ids: [superagentteam/F060]
related_features: [superagentteam/F037, superagentteam/F052, superagentteam/F059]
title: "F060: Hub live-stream render isolation — 流式期间历史消息不重渲染"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-29 实机反馈：a2a-测试 点 interactive block 后 agent D 运行期间整页无法点击；queue-测试 同类页面问题可能相关"
---

# F060: Hub live-stream render isolation

> 这是 F037 E2E 验收线上的一个 P1 UX 缺陷修复（BUG-F037-006），
> 不新增产品能力，只恢复“agent 运行时 Hub 仍可操作”的约定行为。

## Why

operator 在 `a2a-测试` 触发 interactive block 后，agent D 开始流式输出，
页面随即整页不可点击；`queue-测试` 的同类页面问题也可能来自同一渲染路径。
根因不是 overlay 遮挡，而是流式 token 触发了整个消息列表的全量重渲染：
每条历史消息的 Markdown 都在每个 token 上重新解析，主线程持续饱和。

## 用户结果

- agent 流式输出期间，页面滚动、点击、导航保持可用；
- 只有正在回复的那一条消息随 token 更新，历史消息不参与重渲染；
- 不改变消息内容、A2A 归属、rich block 或停止/重试行为。

## 验收标准

- [x] AC-1：`MessageRow` 用 `React.memo`；历史行的 memo props 在流式 token
      更新时保持引用稳定。
- [x] AC-2：`liveInvocations` / `liveExecutions` 空值使用模块级常量；
      `liveParentIds` / `messagesById` 用 `useMemo`。
- [x] AC-3：`ThreadPage` 传入的 `agentLabel` / `threadLabel` / `onOpenThread` /
      `onRetryInvocation` / `onRichBlockRespond` 用 `useCallback` 稳定引用。
- [x] AC-4：回归测试证明 live 文本更新时历史 `MessageContent` 不再渲染，
      同时 live 文本仍更新。
- [x] AC-5：web 全量测试、typecheck、vite build 与 CI 5/5 通过。

## 根因

1. 流式执行事件（text/thinking/tool）每个 token 都更新
   `useExecutionStore.turns`；`ThreadPage` 订阅整张 `liveExecutions` map。
2. `MessageRow` 没有 memo；`messagesById`、`liveParentIds` 每次渲染新建；
   `ThreadPage` 传入的回调都是内联函数。
3. `liveInvocations` 默认参数 `[]` 每次渲染新建，进一步击穿 memo。
4. 结果是 a2a-测试 的 89 条历史消息在每个 token 上全部重新解析 Markdown
   （F052），主线程被占满，表现为整页点不动。

## 修复

- `MessageRow` 以 `React.memo` 包裹；只让正在回复的行接收变化的 `live` 对象。
- `liveInvocations` / `liveExecutions` 空值改为模块常量；
  `liveParentIds` / `messagesById` 改为 `useMemo`。
- `ThreadPage` 的标签与动作回调改为 `useCallback`。
- 新增 `message-list-live-memo.test.tsx` 覆盖“历史行不重渲染、live 行仍更新”。

## 证据

- PR #292 merged `9b8edaee4`；reviewed HEAD `520dff69d`；砚砚 approve，
  无 P1/P2；CI 5/5。
- web full **34 files / 162 tests** + tsc/vite build。
- 报告：`docs/reports/2026-11-29-hub-live-stream-render.md`。
- runtime web 源码已更新到 `9b8edaee4`（Vite dev 服务直接读取源码，
  `MessageList.tsx` 已含 `EMPTY_LIVE_INVOCATIONS`，`/` 200）；本次无 daemon
  代码变更，daemon 仍为 `306b9fb99`，未重启以避免中断线上运行中的 agent。

## 非目标

- 虚拟滚动/消息窗口化；Markdown 渲染器替换；执行事件协议变更。
- 后端/DDL/状态迁移；agent 调度或队列语义。

## 风险与边界

- `messages` 数组本身变化（例如新消息落库、历史刷新）仍会让列表重渲染一次；
  这是数据变化，不是流式 token 放大。
- 若 `a2aLive` 在服务端按 token 变化，`liveParentIds` 仍会更新；当前
  `live` change topic 只在执行状态迁移时刷新，不在 token 级。

[宪宪/deepseek-flash🐾]
