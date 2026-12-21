---
feature_ids: [superagentteam/F113]
related_features: [superagentteam/F089, superagentteam/F057, superagentteam/F067]
topics: [workspace, navigation, a2a-tool, sse, agent-proactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：1-5 都做，建 5 个 task，连续完成开发（F113 workspace_navigate）"
---

# F113: Workspace 导航 — agent 主动打开/定位 Workspace 文件

> **Status: implemented — PR #590 merged `828ff4e16`（reviewed exact HEAD `ff739fc8f`，砚砚 approve 无 P1/P2；CI 7/7 run `50858818351`）；runtime 已部署 `828ff4e16`（bootSequence 300，无 migration）。** — 依赖 F089（Agent 主动能力 P1 #1）；Clowder 参考 F131（workspace_navigator）。

## Why

开发 SOP 要求「用户可见交付看真实入口」「证据与汇报带位置」。SAT 已有 Workspace 右栏文件面板
（F057/F067：文件树、多 tab、行高亮、inline 路径点击），但 agent 没有主动打开/定位的能力：
猫只能把路径写在回复里，operator 还得自己在文件树里一层层点开。

Clowder 的 `cat_cafe_workspace_navigate` 让猫在评审、验收、日志排查时直接把 Hub 右栏打开到
指定文件/目录，并返回 `applied/queued/blocked/unconfirmed` 诚实投递状态。SAT 缺这一动作。

## Current State / 现状基线

- `packages/superagentteam-web`：Workspace 右栏有 `files` surface、`pendingOpen`（F067：`requestOpen(path,line)`
  → `openTab` → 行高亮）、`revealInTree(path)`（展开祖先目录），但没有 `pendingReveal`。
- `packages/superagentteam-daemon`：per-thread SSE `/api/events` + `ChangeBus` 已支持 `change` / `stream`；
  `/api/workspace/tree|file|file/raw|search|edit-session|file(PUT)` 已有 session + owner 校验。
- A2A 工具面（32 tools）没有 workspace 导航工具；worker 无法触发 Hub 打开文件。

## What

新增 A2A 工具 `superagentteam_workspace_navigate`：

1. **输入**：`path`（相对 thread `projectPath`，或 workspace root 内的绝对路径）、
   `action`（`open` 默认 | `reveal`）、`line`（可选，仅 `open`，≥1）。
2. **路径安全**：复用 `domains/workspace/files.ts` 的 root realpath、deny segment / memory deny、
   traversal / symlink escape 校验；`open` 必须是文件，`reveal` 可文件或目录。
3. **投递**：daemon 发布 thread-scoped SSE `navigate` 事件（`requestId` / `action` / `path` / `line`），
   Hub 收到后打开 Workspace files 面板并执行 open/reveal；Hub 通过
   `POST /api/workspace/navigate/ack` 回报 `applied` / `blocked`。
4. **诚实状态**：`applied`（收到客户端 applied ack）/ `blocked`（客户端 blocked ack + reason）/
   `queued`（有 SSE 订阅者但超时未 ack）/ `unconfirmed`（无订阅者）；`ok:true` 不代表用户已看见。
5. **Web**：`parseNavigateEvent` + `useThreadEvents.onNavigate` + `ThreadPage` 接线；
   Workspace store 新增 `pendingReveal`；`WorkspacePanel` 支持 reveal 展开目录树并滚动高亮。

**明确不做**：跨 worktree / 跨项目导航（v1 只用当前 thread workspace root）；知识库 presentation lock；
自动路径解析（猫自己用 grep/glob 找到路径）；目录级 `open`。

## 范围

- 在范围内：daemon `ChangeBus` navigate 通道 + ack waiter、`domains/workspace` 目标解析、
  A2A tool surface / credential / control / guideline / L0、SSE + ack route、web events / store /
  WorkspacePanel / ThreadPage、测试与文档。
- 不在范围内：新 DB migration、跨 thread 导航、浏览器预览（F114）、图片发布（F115）。

## Acceptance Criteria

- [x] AC-1：`superagentteam_workspace_navigate` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / L0 guideline；
  worker credential 可调用。
- [x] AC-2：路径校验拒绝 traversal / workspace 外绝对路径 / symlink escape / denied segment /
  不存在路径；`open` 拒绝目录，`reveal` 接受文件或目录；`line` 只允许正整数且仅配 `open`。
- [x] AC-3：`open` 触发 Hub 打开 files 面板并定位文件/行；`reveal` 展开目录树并滚动定位，
  不打开文件 tab。
- [x] AC-4：投递状态四态诚实：无订阅者 `unconfirmed`、有订阅者无 ack `queued`、
  ack applied `applied`、ack blocked `blocked`；ack 需同 thread owner。
- [x] AC-5：SSE `navigate` 事件只投递到对应 thread；ack route 校验 thread owner，未知/stale requestId
  返回 `{ acked: false }` 不抛错。
- [x] AC-6：daemon / web 定向测试、`npm run check`、`build:offline` 全绿；非作者 review。

## AC-E2E

- B: covered — daemon tool validation + delivery ack 状态机 + SSE/ack route；web events/store/panel。
- U: covered — Workspace 面板 reveal/open 行为（React Testing Library）。
- P: n/a — 无外部 provider / 网络调用。

## Design decisions

1. **复用现有 SSE + Workspace 面板**：不新增 WebSocket；`ChangeBus` 增加 navigate 通道和 ack waiter，
   与已有 `change`/`stream` 隔离。
2. **投递状态以 ack 为准**：无客户端 ack 最多 `queued`，绝不声称 `applied`；无订阅者直接 `unconfirmed`。
3. **路径解析复用工作区安全策略**：不新写 containment；绝对路径先 realpath 再检查是否在 root 内。
4. **v1 不做跨 worktree**：thread 的 `projectPath` 就是 workspace root；多 worktree 留 v2。

## Dependencies

- F057（工作区文件树/读接口）、F067（`pendingOpen` / 行高亮）、F028（SSE invalidation bus）。

## Risk

- SSE 只覆盖当前打开的 thread 页面；不在该 thread 时返回 `unconfirmed`（诚实，不排队）。
- ack 超时后客户端才应用：工具已返回 `queued`；不反转状态（v1 无持久 ack 查询）。
- 大文件/目录：导航只定位，不读取内容；内容读取仍走现有 workspace 端点与上限。

## Open Questions

- 无阻塞项；跨 worktree / 排队消费留 v2。

## 实施记录

- 2026-12-22 实现：`ChangeBus` navigate 通道 + ack waiter（`infrastructure/events/bus.ts`）；工作区目标解析
  `resolveWorkspaceTarget`（`domains/workspace/files.ts`）；`domains/workspace/navigate.ts`；A2A 工具
  `superagentteam_workspace_navigate`（tool surface / credential / control dispatch / guideline / L0）；
  SSE `navigate` 事件与 `POST /api/workspace/navigate/ack`；Web `parseNavigateEvent` /
  `useThreadEvents.onNavigate` / `ThreadPage` 接线 / `pendingReveal` + `WorkspacePanel` reveal。
- 本地验证：`f113-workspace-navigate.test.ts`（8 tests：surface、路径校验、四态投递、SSE+ack 集成）；
  web `events-client` / `workspace-store` / `workspace-panel` / `use-thread-events` 全绿；
  daemon 166 files / 1112 tests、web 69 files / 413 tests、`npm run check`、`build:offline` 全绿。
- **Review**：砚砚 approve exact HEAD `ff739fc8f`（无 P1/P2；3 条非阻塞 P3：ack 超时窗口内重连误报 queued、
  指针语义不预检文件存在、unconfirmed 仍广播）。
- **合并与 CI**：PR #590 merged `828ff4e1605cf354884a682ccde8a196c27695da`；CI 7/7 run `50858818351`
  success；post-merge push CI `50860862310` success。
- **部署**：备份 `f018.db.bak-f113-runtime-20261221T1743Z`（integrity ok）→ `runtime end` → runtime
  worktree ff-only 到 `828ff4e16` → `build:offline` → `runtime start`（bootSequence 300，health ready，
  web 200，`--check-write` ok；无 migration；daemon dist 已含 `workspace_navigate`）。
