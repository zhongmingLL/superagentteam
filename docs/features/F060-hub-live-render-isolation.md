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
- `MarkdownContent` / `MessageContent` 再加一层 `memo`，`remarkPlugins` 提为
  模块常量。`MessageRow` memo 保证流式 token 不重渲染行；内层 memo 保证已挂载
  的行因父级/状态变化重渲染时，内容未变也不重新解析 Markdown。它不覆盖
  thread 切换/组件 remount 的首次解析——那需要 F062 的 thread cache。
- `liveInvocations` / `liveExecutions` 空值改为模块常量；
  `liveParentIds` / `messagesById` 改为 `useMemo`。
- `ThreadPage` 的标签与动作回调改为 `useCallback`。
- 新增 `message-list-live-memo.test.tsx` 覆盖“历史行不重渲染、live 行仍更新”。

## 证据

- PR #292 merged `9b8edaee4`；reviewed HEAD `520dff69d`；砚砚 approve，
  无 P1/P2；CI 5/5。
- E2E 级回归：`thread-page-live-stream-isolation.test.tsx` 用真实 ThreadPage +
  88 条历史消息 + 20 个流式 token；修复前 RED（历史内容被重渲染），修复后
  GREEN。web full **35 files / 163 tests** + tsc/vite build。
- Markdown 内层回归：`markdown-content-memo.test.tsx` 证明父级重渲染时内容未变
  不重新解析；去掉 `MarkdownContent` memo 时 RED，补上后 GREEN。web full
  **36 files / 165 tests** + tsc/vite build。
- 报告：`docs/reports/2026-11-29-hub-live-stream-render.md`。
- F064d 真实浏览器回归：`packages/superagentteam-web/e2e/tests/f060-live-stream.spec.ts`
  （40 个 SSE token 流式期间历史行 DOM 稳定、composer 可输入；mock SSE transport）。
- Post-close fix：`/api/threads/:id/live` 返回 `response_drafts`，web
  `useExecutionStore.hydrate()` 恢复刷新后的 live text/thinking/tool events；
  E2E 新增 draft hydration 用例。详见 `docs/reports/2026-11-30-steer-live-draft.md`。
- runtime web 源码已更新到 `9b8edaee4`（Vite dev 服务直接读取源码，
  `MessageList.tsx` 已含 `EMPTY_LIVE_INVOCATIONS`，`/` 200）；本次无 daemon
  代码变更，daemon 仍为 `306b9fb99`，未重启以避免中断线上运行中的 agent。

## E2E 覆盖缺口

F037/F056 做过功能 E2E，但没有覆盖“长 thread + 流式 token + 用户交互”的组合：
浏览器 E2E 是 Playwright MCP 人工驱动、短 thread、状态稳定后验收；web 单测跑在
jsdom，没有主线程渲染成本。因此“功能全对、但流式期间整页卡死”没有被当时的用例
抓住。本 feature 补的是页面级渲染隔离自动回归；真实浏览器帧率/长任务仍需在
operator 实机复测时观察，二者不能互相替代。

## 非目标

- 虚拟滚动/消息窗口化；Markdown 渲染器替换；执行事件协议变更。
- 后端/DDL/状态迁移；agent 调度或队列语义。

## 风险与边界

- `messages` 数组本身变化（例如新消息落库、历史刷新）仍会让列表重渲染一次；
  这是数据变化，不是流式 token 放大。
- 若 `a2aLive` 在服务端按 token 变化，`liveParentIds` 仍会更新；当前
  `live` change topic 只在执行状态迁移时刷新，不在 token 级。

[宪宪/deepseek-flash🐾]
