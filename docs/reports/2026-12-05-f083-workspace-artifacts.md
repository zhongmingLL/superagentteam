---
title: "F083 Workspace Artifacts Center — implementation and acceptance"
doc_kind: report
status: active
created: 2026-12-05
updated: 2026-12-05
related_features: [superagentteam/F083, superagentteam/F058]
---

# F083 Workspace Artifacts Center

## 用户结果

- 产物从文件页内部的「文件 / 产物」切换提升为 Workspace 独立 surface；文件页只保留文件树与预览。
- 产物页有「当前会话 / 全局」范围；全局项显示来源 thread。
- URL/text/code 产物可下载；当前会话可跳回原消息，全局可打开来源 thread 并定位消息。
- 全局跨 thread 跳转时，Workspace tabs、active surface 与产物页 scope/筛选/选中项保持。
- diff/带相对路径的 file 产物可「在文件系统打开」，产物 tab 保留并切到文件页打开路径。

## 实现

### Shared / daemon

- `ThreadArtifact` 增加 `threadId` / `threadTitle` / `workspacePath`；`ThreadArtifactsView` 增加 `scope` / `threadCount`。
- collector 为 diff 和安全相对 file 路径标注 `workspacePath`（拒绝绝对路径与 `..`）。
- `GET /api/thread-artifacts?threadId=` 保持当前会话并补 scope/thread 来源。
- 新增 `GET /api/thread-artifacts?scope=global`：按 owner 聚合最近 100 个 thread、每 thread 最近 500 条消息、最多 500 条产物；返回 `threadCount`/`truncated`，span 带 scope/thread.count。

### Web

- `WorkspaceSurface` 新增 `artifacts`；首页卡片和 RightRail 独立入口。
- `WorkspacePanel` 删除内部 mode、产物刷新分支和「文件 / 产物」tab row；文件页只渲染文件。
- store 新增 `retarget(threadId)`（保留 surfaces/activeSurface）和产物 scope/filter/query/selected 持久状态。
- `ArtifactsPane`：范围 tabs、来源 thread、下载、跳源、在文件系统打开；复用 F055 字号 token。
- `ThreadPage` 卸载时只在 Workspace 仍属于旧 thread 时 close，跨 thread retarget 不会被旧页面清掉。

## 验证

- daemon：`f058-artifacts-collect.test.ts` + `f058-artifacts-api.test.ts` 8/8；full daemon **685 passed / 5 skipped**。
- web：47 files / **269 tests passed**；`typography-standard.test.ts` 同时护栏 Observability 与 artifacts 字号 token。
- E2E：F058 artifacts + F083 artifacts center **3/3 passed**（当前会话、全局、下载属性、跨 thread 跳源保状态、在文件系统打开并保留产物 tab）。
- typecheck + Vite build、daemon build、doc-index 全绿。
- 截图：`docs/design/F083/f083-artifacts-current-1440.png`、`f083-artifacts-global-1440.png`、`f083-artifacts-global-390.png`。

## Live acceptance（2026-12-05）

- PR #401 merged `2383d5d33`；选中态修复 PR #402 merged `234598b81`（reviewed `c1db964d4`，砚砚 approve，CI 5/5）。
- runtime 3005/3014 先部署 `2383d5d33`，随后部署 `234598b81`，health revision 一致。
- 部署核验：`/health` 返回 `runningRevision=2383d5d33dd6c4123b3a0e55433ef5fa2460f38e`、`bootSequence=176`；
  当前 live `/health` 为 `runningRevision=234598b8104a699a1e4d9f4c2a5bb4dcad2a0aa2`、`bootSequence=177`。
- 真实 3005 global API：`scope=global`、threadCount 6、scannedMessages 388、artifacts 6、truncated false；
  `F083 实机验收` thread 的 `docs/SOP.md` diff 正确带 `workspacePath`。
- 实机通过两条最险链路：
  1. 全局跨 thread「打开来源」后，产物 tab + 全局 scope 保持；
  2. 「在文件系统打开」后 Files surface 加载 `docs/SOP.md`，产物 tab 保留。
- live 验收发现选中态在 Files ↔ 产物切换时被加载空窗清掉；PR #402 仅在 `view` 已存在时校验选中项，
  并补 `artifacts-pane` remount 单测与 F083 E2E 往返断言。
- 部署 `234598b81` 后实机复验：全局选中 `docs/SOP.md` → 在文件系统打开 → 切回产物，
  Diff 详情与全局 scope 均保留。
- live 截图：`docs/design/F083/f083-live-3005-global-1440.png`、`...global-390.png`、`...open-files-1440.png`、
  `...selection-kept-1440.png`、`...selection-kept-390.png`。

## 已知边界

- 全局扫描有 thread/message/artifact 上限，UI 明示 truncated；不做全量历史分页。
- 跨域下载受浏览器 `download` 策略限制，保留原链接作为回退。
- 仅 diff 和带 `/` 的相对 file 路径提供「在文件系统打开」；上传文件不伪造 workspace 路径。
- 未新增 artifact 表/索引；源消息删除后产物自然消失。
- P3（F083 v2）：global scope 仍在请求线程内同步扫描最多 100×500 条消息（含 JSON parse）；
  本地单用户可接受，账号规模变大后需异步化/缓存，避免阻塞 event loop。
