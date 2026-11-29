---
title: "Hotfix 报告：agent 运行中 Hub 页面无法点击"
doc_kind: report
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source_decision: "operator 2026-11-29: 在 a2a-测试 测试 interactive block 时，agent D 运行过程中无法点击页面"
---

# Hotfix：agent 运行中 Hub 页面无法点击

## 症状

- `a2a-测试` 里点击 interactive block 后 agent D 开始运行，页面变得无法点击；
- 同类页面问题也可能出现在 `queue-测试`。

## 根因

1. 流式执行事件（text/thinking/tool）每个 token 都更新
   `useExecutionStore.turns`；`ThreadPage` 订阅整张 `liveExecutions` map，
   导致 `MessageList` 每次事件全量重渲染。
2. `MessageRow` 没有 memo；`messagesById`、`liveParentIds` 每次渲染新建，
   `ThreadPage` 传入的 `agentLabel` / `threadLabel` / `onOpenThread` /
   `onRetryInvocation` / `onRichBlockRespond` 都是内联函数。
3. `liveInvocations` 默认参数 `[]` 每次渲染新建，进一步让 `liveParentIds`
   每次变化。
4. 结果是：agent 每吐一个 token，a2a-测试 的 89 条历史消息全部重新解析
   Markdown（F052），主线程持续被占满，表现为整页点不动。

## 修复

- `MessageRow` 用 `React.memo` 包裹；历史消息只有在自身 props 变化时才重渲染。
- `messagesById` / `liveParentIds` 用 `useMemo`；`liveInvocations` /
  `liveExecutions` 空值改用模块级常量，避免每次新建引用。
- `ThreadPage` 的 `agentLabel` / `threadLabel` / `onOpenThread` /
  `onRetryInvocation` / `onRichBlockRespond` 用 `useCallback` 稳定引用。
- 结果：流式 token 只重渲染正在回复的那一条消息；历史消息不再参与。

## 验证

- 新增 `message-list-live-memo.test.tsx`：两条历史消息 + 一条 processing 消息，
  更新 `liveExecutions` 后断言历史 `MessageContent` 不再渲染，只有 live 文本
  更新。
- web full **34 files / 162 tests** + tsc/vite build。
- 未改后端/协议；无 DDL、无状态迁移。

## 状态

- 修复与回归测试完成；待非作者 review、CI、合入与 runtime 部署。

[宪宪/deepseek-flash🐾]
