---
cell: hub-action-surface
title: "P1 复用卡：Hub Action Surface — rich blocks 子面"
doc_kind: reuse-card
status: draft
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-24
updated: 2026-11-28
---

# P1 复用卡：Hub Action Surface — rich blocks 子面

## 结论

| 项 | 值 |
|---|---|
| decision | **R1 适配复用** |
| priority | **P1-active** |
| codeteam W | W7 |
| 一句话 | 复用 Clowder 的 rich block 形状与展示语义；只读展示与 F031 生产端已落地，F056 起 interactive 选择可返回；任意 callback action 仍未接入。 |

## Current truth

- SuperAgentTeam 已有富块**契约与持久化**：
  `RichBlockKind` / `RichMessageExtra` 在 shared types；`StoredMessage.extra.rich`；
  `/api/messages` 校验 `extra.rich = {v:1, blocks:[...]}`；A2A router 接受
  `extra.rich` 并写入 `messages.extra_json`。
- 缺的是 **Hub 展示层**：web 只 import 类型，没有 renderer；也缺 agent 侧
  生产工具（本 phase 不做）。
- 富块与 `contentBlocks`（LLM 原始 text/tool_call/tool_result）语义不同：
  `extra.rich` 是派生展示，不替代正文。
- **F056 interactive response（2026-11-28）**：`POST /api/messages/:id/
  rich-blocks/:blockId/respond` 接收 select / multi-select / card-grid /
  confirm 选择，按 block 的 `messageTemplate` / labels / title 生成确定性文本，
  走 F018 ingress 作为用户消息返回给 agent，并把 `disabled` / `selectedIds`
  持久化到 `extra.rich`；Hub 已渲染可交互控件。
  - 与 Clowder 的差异：Clowder 前端 send + PATCH block-state 两步；SAT 收成一个
    服务端 action，因为 message identity / 投递真相由服务端持有。
  - `OptionAction`（F155 直接 callback endpoint）仍 deferred；审批/权限块仍禁止。
- **F146 拍板流程（2027-01-01）**：operator 拍板（design_gate / Decision Packet）用
  `interactive` rich block 呈现（select/multi-select 选项含推荐 + 「其他（自行输入）」`customInput`
  选项 + `messageTemplate`）；SOP 规则 `kickoff-operator-decision-interactive` +
  `superagentteam-decision` skill。参考 Clowder F096 interactive rich blocks + F322 conversation decision。
- **F057 Workspace Explorer v1（2026-11-28）**：thread 右侧只读文件树 +
  Markdown/代码/图片/音频查看；root=thread.projectPath，客户端只传相对路径；
  realpath containment/traversal/symlink/denylist 拒绝；tree/file/file-raw
  GET API。写/搜索/diff/Git/browser/terminal/artifact 仍 deferred。
- **F058 Thread Artifacts（2026-11-28）**：从 thread 最近 500 条消息的
  `extra.rich` 聚合 file/media_gallery/audio/diff → `GET /api/thread-artifacts`；
  Workspace 面板「文件/产物」tabs、类型筛选/搜索/详情/跳回原消息。只读投影，
  无 artifact 存储；全局产物/PR/上传仍 deferred。
- **F059 Invocation Trajectory（2026-11-29）**：Workspace 第三 tab「轨迹」；
  `/api/thread-trajectory` 从 invocation/turn/attempt/messages canonical 账本
  投影 input→dispatch→turn→tool→terminal→response 人形时间线；只读、无第二存储。
  raw trace replay/prompt X-Ray/控制面/全局轨迹仍 deferred（F055 raw 保留）。
- **F125 Mission Hub（2026-12-27）**：新增只读 `GET /api/mission-hub` 与 `/mission-hub`
  standalone 页，把 thread-first 的项目 / feature / SOP stage bulletin / 待审批 /
  阻塞任务投影为跨项目总览（summary + attention + 项目 tabs + feature 行 + 活跃工作流）。
  只读、无第二套 backlog / workflow 表；Clowder Mission Hub 的 BacklogItem claim/lease/
  dispatch 写面与依赖 DAG 不进入 v1。

## 代码面

参考实现（只读）：

- `packages/shared/src/types/rich.ts`：8 种 block 的 shape。
- `packages/web/src/components/rich/RichBlocks.tsx`：kind 分派与 fallback。
- `packages/web/src/components/rich/CardBlock.tsx` / `DiffBlock.tsx` /
  `ChecklistBlock.tsx` / `MediaGalleryBlock.tsx` / `FileBlock.tsx` /
  `AudioBlock.tsx` / `HtmlWidgetBlock.tsx` / `InteractiveBlock.tsx`。

SuperAgentTeam 落点：

- `packages/superagentteam-shared/src/types/message.ts`：现有契约。
- `packages/superagentteam-web/src/components/chat/MessageList.tsx`：消息渲染入口。
- `packages/superagentteam-web/src/components/chat/RichBlocks.tsx`：新增展示层。

## codeteam mapping

- 保留 block shape 与 `v:1`；样式接 F027 的浅蓝 token，不复刻 Clowder 的
  per-cat OKLCH / breed font。
- `card` 的 body 复用 Hub 的 markdown 渲染；`html_widget` 用 sandbox iframe；
  `media_gallery` / `file` / `audio` 只读 URL；`interactive` 选择返回已落地
  （F056），`OptionAction` callback 仍未接入。
- Workspace 以 `thread.projectPath` 为唯一 root；不引入 Clowder 的
  worktreeId/linked-root 抽象，直到 SAT 真的有 worktree 需求。
- Thread Artifacts 只投影 `messages.extra.rich`，不写第二套 artifact store；
  file 产物的 URL 直接外链，不做 workspace 路径解析。
- 不引入 Clowder 的上传、TTS、任意 RichBlock action endpoint、转发与 recall
  管线；这些是后续独立决策。
- 未知 kind 必须显示 fallback，不静默丢弃；块数/媒体数/高度有边界。

## 风险与回滚

- **P1**：把富块当正文真相，覆盖 `content`。不采用；`extra.rich` 只做展示。
- **P2**：html_widget 逃逸或执行越权脚本。sandbox + 无 same-origin。
- **回滚**：纯展示层，≤1 commit；不影响已持久化的 `extra.rich`。
- **F056 回滚**：移除 respond route + Hub 交互层即回到只读；已写入的
  `disabled` / `selectedIds` 只是 `extra.rich` 字段，旧渲染器可忽略。
