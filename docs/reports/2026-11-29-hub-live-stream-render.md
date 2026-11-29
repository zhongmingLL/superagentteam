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
- `MarkdownContent` / `MessageContent` 再加一层 `memo`，`remarkPlugins` 提为
  模块常量；已挂载的行因父级/状态变化重渲染时，内容未变也不重新解析 Markdown。
  它不覆盖 thread 切换/组件 remount 的首次解析——那需要 F062 的 thread cache。
- `messagesById` / `liveParentIds` 用 `useMemo`；`liveInvocations` /
  `liveExecutions` 空值改用模块级常量，避免每次新建引用。
- `ThreadPage` 的 `agentLabel` / `threadLabel` / `onOpenThread` /
  `onRetryInvocation` / `onRichBlockRespond` 用 `useCallback` 稳定引用。
- 结果：流式 token 只重渲染正在回复的那一条消息；历史消息不再参与。

## 验证

- 新增 `message-list-live-memo.test.tsx`：两条历史消息 + 一条 processing 消息，
  更新 `liveExecutions` 后断言历史 `MessageContent` 不再渲染，只有 live 文本
  更新。
- 新增 `markdown-content-memo.test.tsx`：父级重渲染但 content 未变时不重新解析；
  去掉 `MarkdownContent` memo 时 RED，补上后 GREEN。
- web full **36 files / 165 tests** + tsc/vite build。
- 未改后端/协议；无 DDL、无状态迁移。

## Bug 编号

### BUG-F037-006（P1，Hub）— agent 运行中整页无法点击

- **现象**：`a2a-测试` 点 interactive block 后 agent D 开始运行，页面整页不可点击；
  `queue-测试` 的同类页面问题可能相关。
- **复现**：在消息较多的 thread（89 条）触发一次 agent 流式回复，运行期间点击
  导航/消息区域无响应。
- **期望**：agent 流式输出期间页面保持可操作。
- **根因**：每个 token 更新 `liveExecutions` → `MessageList` 全量重渲染；
  `MessageRow` 无 memo、`messagesById`/`liveParentIds` 每次新建、ThreadPage 回调
  为内联函数、`liveInvocations` 默认 `[]` 每次新建，导致 89 条历史 Markdown
  反复解析，主线程饱和。
- **修复 commit**：`520dff69d`（PR #292 merged `9b8edaee4`）。
- **回归**：`message-list-live-memo.test.tsx`（历史行不重渲染 + live 行仍更新）。
- **状态**：fixed / verified。

## 合入与部署

- 非作者 review：砚砚 approve @ `520dff69d`，无 P1/P2。
- PR #292 merged `9b8edaee4`（base `superagentteam-work`）；CI 5/5。
- runtime：`/home/ming/agent/superagentteam-runtime` checkout 到 `9b8edaee4`；
  Vite dev 服务直接读取源码，`MessageList.tsx` 已含 `EMPTY_LIVE_INVOCATIONS`，
  `/` 200。本次 diff 不含 daemon 文件，daemon 仍为 `306b9fb99`，未重启以避免
  中断线上运行中的 agent。

## E2E 覆盖缺口

F037/F056 做过 E2E，但没有覆盖“长 thread + 流式 token + 用户交互”的组合：

- F037 的 Hub 浏览器 E2E 由 Playwright MCP 人工驱动，仓库没有自动化浏览器回归；
  用例在短 thread、状态稳定后验证功能，不测流式期间的点击延迟。
- web 单测运行在 jsdom，没有真实主线程渲染成本；它能证明功能正确，但不能暴露
  89 条历史 Markdown 每 token 重解析造成的长任务。
- 因此这个 bug 是“功能 E2E 全绿、真实使用仍卡死”的覆盖缺口，不是单测断言写错。

新增 `thread-page-live-stream-isolation.test.tsx`：真实 `ThreadPage` + 88 条历史
消息 + 20 个流式 token，断言历史 `MessageContent` 不参与重渲染。修复前 RED
（`history-*` 出现在流式后的渲染输出），修复后 GREEN；web full
**35 files / 163 tests** + typecheck 通过。该测试补的是页面级渲染隔离，不替代
真实浏览器帧率验收。

## 状态

- 修复合入、review、CI 与 runtime web 更新完成；E2E 级回归已补（RED→GREEN）；
  待 operator 在 `a2a-测试` 重试 interactive block 流程确认体感。

[宪宪/deepseek-flash🐾]
