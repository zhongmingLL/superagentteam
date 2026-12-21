---
feature_ids: [superagentteam/F114]
related_features: [superagentteam/F089, superagentteam/F113]
topics: [preview, hub, a2a-tool, sse, agent-proactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：1-5 都做，建 5 个 task，连续完成开发（F114 preview_open）"
---

# F114: 页面预览 — Hub 预览面板 + agent 主动打开 localhost 应用

> **Status: implemented — PR #591 merged `777f573de`（reviewed exact HEAD `82148b7aa`，砚砚 approve 无 P1/P2；CI 7/7 run `50863357963` attempt 2）；runtime 已部署 `777f573de`（bootSequence 301，无 migration）。** — 依赖 F089（Agent 主动能力 P1 #2）；Clowder 参考 F120（Hub embedded browser）。

## Why

开发 SOP 要求「用户可见交付走真实入口」「读代码不等于看效果」。SAT 的 Workspace 右栏
已有 `preview` surface 占位（`RightRail` 文案「待接入」），agent 没有工具把 worktree 里
刚跑起来的 dev server 展示给 operator；operator 只能自己切浏览器、手动输 localhost URL。

## Current State / 现状基线

- `packages/superagentteam-web`：`WorkspaceSurface` 已预留 `preview`（`WorkspaceHome` 卡片
  「打开当前 worktree 的 Browser」），但 `RightRail` 用 placeholder 渲染。
- `packages/superagentteam-daemon`：无 preview 路由 / 事件；per-thread SSE `/api/events` +
  `ChangeBus` 已支持 `change` / `stream` / F113 `navigate`。
- A2A 工具面（F113 后 33 tools）无页面预览工具。

## What

1. **A2A 工具 `superagentteam_preview_open`**：`port`（1024–65535）+ 可选 `path`（默认 `/`）+
   可选 `host`（`localhost` 默认 | `127.0.0.1`）。
2. **安全边界**：只允许 loopback host；拒绝 SAT/宿主服务端口（3003/3004/3005/3007/3014/3016/
   6379/6398/6399，避免 frame Hub / daemon 自身）；`path` 必须是以 `/` 开头的相对 URL 路径，
   拒绝 `//`、`://`、反斜杠、控制字符；不允许 URL credentials / 外部域名。
3. **投递**：daemon 通过 thread-scoped SSE 发 `preview` 事件；Hub 打开 Workspace `preview`
   surface 并加载 iframe；客户端经 `POST /api/preview/ack` 回报 `applied` / `blocked`。
   四态诚实：`applied` / `blocked` / `queued` / `unconfirmed`（同 F113，无 ack 不报 applied）。
4. **Hub PreviewPanel**：iframe + 工具栏（URL/端口输入、打开、刷新、新窗口、窄屏 390 切换）；
   手动输入同样走 loopback + 端口白名单校验；空态提供输入表单与说明。
5. **iframe 安全**：`sandbox="allow-scripts allow-forms allow-popups allow-downloads allow-same-origin"`
   （目标端口 ≠ Hub/daemon 端口 → 跨 origin，`allow-same-origin` 不暴露 Hub 存储）；
   `referrerPolicy="no-referrer"`；不允许 `allow-top-navigation`。

**明确不做（v1）**：反向代理 / 剥离 X-Frame-Options/CSP（直连 iframe 让 HMR 原生工作；
拒绝嵌入的目标用「新窗口打开」兜底）；端口自动发现；console 面板 / 截图；跨 origin 前进后退；
https 自签证书 dev server。

## 范围

- 在范围内：daemon `ChangeBus` preview 通道 + ack waiter、`domains/preview` 目标校验与投递、
  A2A tool surface / credential / control / guideline / L0、SSE + ack route、web preview 解析 /
  store / PreviewPanel / RightRail / ThreadPage 接线、测试与文档。
- 不在范围内：新 DB migration、反向代理网关、dev server 进程管理、端口发现。

## Acceptance Criteria

- [x] AC-1：`superagentteam_preview_open` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / guideline / L0；
  worker credential 可调用。
- [x] AC-2：目标校验拒绝非 loopback host、<1024 或 >65535 端口、blocked 端口、`//` / `://` /
  控制字符 / 反斜杠路径；接受合法 port + path。
- [x] AC-3：`applied` → Hub 打开 preview surface 并显示 iframe（src=目标 URL，sandbox 无
  allow-top-navigation，referrerPolicy=no-referrer）；`blocked` / `queued` / `unconfirmed` 诚实回报。
- [x] AC-4：SSE `preview` 事件只投递对应 thread；`POST /api/preview/ack` 校验 thread owner 与
  requestId/threadId 匹配；未知/stale 返回 `{acked:false}`。
- [x] AC-5：PreviewPanel 支持手动输入端口/URL 打开（同样校验）、刷新、新窗口、窄屏切换；
  `RightRail` preview surface 不再显示占位。
- [x] AC-6：daemon / web 定向测试、`npm run check`、`build:offline` 全绿；非作者 review。

## AC-E2E

- B: covered — daemon 目标校验 + 四态投递 + SSE/ack 集成测试。
- U: covered — PreviewPanel iframe/工具栏/手动校验 + store + events client（React Testing Library）。
- P: n/a — 无外部 provider / 网络调用（仅本机 loopback iframe）。

## Design decisions

1. **直连 iframe，不做反向代理**：SAT 是本地单机 Hub，目标端口 ≠ Hub 端口即天然跨 origin；
   直连保留 HMR WebSocket，无需代理层。不可嵌入的 dev server 由「新窗口打开」兜底。
2. **blocked 端口列表**：阻止把 Hub / daemon / runtime / alpha / Redis 端口嵌进 iframe，
   避免同源风险与递归展示。
3. **复用 F113 的投递模式**：独立 `preview` SSE 通道 + ack waiter；不混用 navigate 事件。
4. **iframe 不提供跨 origin 控制**：不声称前进/后退/console/截图；v1 只做打开 + 刷新 + 新窗口。

## Dependencies

- F113（SSE 投递 + ack 模式参考）、F057/F070（Workspace 右栏 panel）。

## Risk

- 目标 dev server 设置 `X-Frame-Options: DENY` / `frame-ancestors` → iframe 空白；面板给
  「新窗口打开」与提示，不伪装可用。
- `allow-same-origin` + `allow-scripts`：仅在目标与 Hub 跨 origin 时使用；blocked ports 排除 Hub
  与 daemon 端口。
- iframe 内页面可发网络请求：限定 loopback 目标；不代理、不注入凭证。

## Open Questions

- 无阻塞项；反向代理 / 端口发现 / console 留后续 feature。

## 实施记录

- 2026-12-22 实现：
  - daemon：`ChangeBus` preview 通道 + ack waiter；`domains/preview/{target,open}.ts`（loopback +
    端口白名单 + path 校验 + 四态投递）；`superagentteam_preview_open` 注册（tool surface /
    credential / control / guideline / L0）；`POST /api/preview/ack`（thread owner + request/thread
    绑定）；SSE `event: preview`。
  - web：`domains/preview/{url,api}.ts`；`parsePreviewEvent` + `useThreadEvents.onPreview` +
    `ThreadPage` 接线；`workspace/store` `previewTarget` / `openPreview` / `clearPreview`；
    `PreviewPanel`（iframe + URL 输入 + 刷新 + 新窗口 + 窄屏 390 切换）；`RightRail` preview surface
    替换占位；新增 `.st-preview-*` 样式。
- 本地验证：`f114-preview-open.test.ts`（tool surface / 目标校验 / 四态 / SSE+ack 集成）；
  web `preview-url` / `preview-panel` / `events-client` / `use-thread-events` / `workspace-store` /
  `right-rail` 全绿；daemon 167 files / 1118 tests、web 71 files / 422 tests、`npm run check`、
  `build:offline` 全绿。
- **Review**：砚砚 approve exact HEAD `82148b7aa`（无 P1/P2；3 条非阻塞 P3：`allow-same-origin + allow-scripts`
  在恶意目标前提下的理论风险、blocked ports 静态数组需手动同步、PreviewPanel 错误提示无 `aria-live`）。
- **合并与 CI**：PR #591 merged `777f573de6581ea159ba89c6f9517f2cd105bdfc`；base 经 F113 closeout
  （PR #592 `673078585`）前进，normal merge `4643a59e1`（无 authored delta；冲突仅 BACKLOG/README 邻行，
  保留 F113 implemented + F114 in-progress）；CI 7/7 run `50863357963`（e2e-browser attempt 1 因
  `packages.microsoft.com` 403 安装 Chromium 失败，rerun attempt 2 全绿）；post-merge push CI
  `50866270032` success。
- **部署**：备份 `f018.db.bak-f114-runtime-20261221T1810Z`（integrity ok）→ `runtime end` → runtime
  worktree ff-only 到 `777f573de` → `build:offline` → `runtime start`（bootSequence 301，health ready，
  web 200，`--check-write` ok；无 migration；daemon/web dist 已含 preview_open）。
