# F081 Trajectory UX v2 — delivery evidence

Date: 2026-12-05
Owner: 宪宪 (Ragdoll/DeepSeek Flash)
Branch: `feat/f081-trajectory-ux`
Base: `origin/superagentteam-work` @ `b5941a865`

## Goal

operator 2026-12-05：轨迹不要和文件挤在同一个 Workspace 面板；消息气泡要有轨迹入口；
Workspace 要有独立入口；轨迹内容要能让没看过实现的人看懂。

## Changes

- `WorkspaceSurface` 增加独立 `trajectory`；Workspace 首页新增「轨迹」卡片。
- `WorkspacePanel` 只保留「文件 / 产物」；不再有第三个「轨迹」tab。
- 消息 hover 工具条与手机底部操作面板新增「轨迹」动作；点击打开 Workspace
  trajectory surface，并按 `userMessageId` / `step.messageId` 定位 invocation。
- `TrajectoryPane` 重做为单列「调用卡片 → 详情」：
  - 列表用人话摘要（谁、状态、耗时、工具次数、回复预览）；
  - 详情有状态/耗时/工具/回复/开始摘要、触发消息卡、语义时间线、工具详情和跳回消息；
  - 中文状态、短 invocation id、复制调用 ID；focus 未命中时明确说明最近 50 轮窗口。

## Risk

- Web-only UX 重排；不改 `GET /api/thread-trajectory` 合同、投影语义或存储。
- 无新 API、无 DDL、无执行路径；入口只在 user/agent 消息出现，system 消息不显示。
- 右栏 420px 使用单列；390 由既有 RightRail 全屏覆盖承接。

## Verification

Worktree: `/home/ming/agent/codeteam-f037`

- `NODE_ENV=development npm run typecheck --workspace=@superagentteam/web` → passed.
- `NODE_ENV=development npm run test --workspace=@superagentteam/web` → **46 files / 258 tests passed**.
- `NODE_ENV=development npm run build --workspace=@superagentteam/web` → passed.
- `NODE_ENV=development npm run check:doc-index` → 91 feature docs / 81 BACKLOG rows passed.
- Targeted unit: `trajectory-pane`, `workspace-store`, `right-rail`, `message-actions`,
  `workspace-panel` → **44 tests passed**.

## Browser E2E

Command:

```bash
NODE_ENV=development \
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/ming/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
npm run e2e --workspace=@superagentteam/web
```

- Isolated stack: web `3007`, daemon `3016`, SSE `3099`, dataDir `/tmp/superagentteam-f064-*`.
- Full suite: **40 passed (56.1s)**.
- New `tests/f081-trajectory-ux.spec.ts` 2/2:
  - Workspace 独立「轨迹」入口 + 文件面板无轨迹 tab + 列表/详情/返回；
  - 消息 hover「查看这轮轨迹」直达 owning invocation。
- Existing F055 1/1、F059 1/1、F080 6/6 updated for the new standalone surface and
  seven-action mobile sheet.

## Live status

Pending merge and deployment to runtime 3005. Live screenshots will be added under
`docs/design/F081/` after the exact merged HEAD is deployed.

## Review

Pending non-author review (requested from 砚砚) covering the final HEAD.
