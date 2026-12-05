---
feature_ids: [superagentteam/F083]
related_features: [superagentteam/F058, superagentteam/F065, superagentteam/F070, superagentteam/F081]
title: "F083: Workspace Artifacts Center — 当前会话/全局产物、下载、跳源与文件打开"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-05
updated: 2026-12-05
architecture_cell: "hub-action-surface"
map_delta: "update required"
source_decision: "operator 2026-12-05: 产物竟然在文件系统页面；产物作为 Workspace 一项，原文件/产物导航栏删掉；产物分当前会话/全局，支持下载、跳转到相应位置（全局跨会话跳转时 Workspace 保持原状态）、在文件系统打开相应文件（产物栏不变，新增文件系统栏）。"
---

# F083: Workspace Artifacts Center

## Why

F058 把产物聚合放进了文件面板的「文件 / 产物」内部切换里。产物是跨消息、跨会话的
一等结果，不应藏在文件系统页面里；同时用户只能看当前 thread，无法查看全部会话的
产物，也没有下载与在文件系统定位源文件的能力。

operator 2026-12-05 明确要求把产物提升为 Workspace 独立项，并补齐当前会话/全局、
下载、跳源和文件系统打开。本 feature 只投影现有 `extra.rich` 与消息真相，不新增
artifact 存储或写路径。

## 用户结果

- Workspace 首页出现「产物」；打开后是一个独立 tab，文件页不再有「文件 / 产物」内部导航。
- 产物页可在「当前会话 / 全局」间切换；全局项带来源 thread，且扫描边界诚实可见。
- 每个可下载产物有下载动作；当前会话可跳回原消息，全局可打开来源 thread 并定位原消息。
- 全局跨 thread 跳转时 Workspace 的 tabs、当前 surface 和产物页状态保持原样。
- 带 workspace 路径的产物可在文件系统打开；产物 tab 保留，同时新增/激活文件 tab。

## 验收标准

- [x] AC-1：`WorkspaceSurface` 增加 `artifacts`；Workspace 首页有「产物」卡片；`WorkspacePanel` 删除内部 `files/artifacts` 切换，文件页只渲染文件。
- [x] AC-2：产物页提供「当前会话 / 全局」范围切换。当前会话复用 `threadId` 查询；全局聚合当前用户 thread，返回 `threadId`/`threadTitle`、`threadCount`、`scannedMessages`、`truncated`。
- [x] AC-3：图片/文件/音频有 URL 下载；code/text 以 Blob 下载。跨域 URL 使用 `download` 尽力而为，并在失败时保留原链接。
- [x] AC-4：当前会话「跳回原消息」滚动到源消息；全局「打开来源」导航到来源 thread 的 `?message=` 深链，同时保留 Workspace surfaces/activeSurface/产物 scope/筛选/选中项。
- [x] AC-5：diff 产物和带相对 workspace 路径的 file 产物提供「在文件系统打开」；切换到 Files surface 并打开该路径，产物 tab 不关闭。跨 thread 时在来源 thread 的文件系统打开。
- [x] AC-6：daemon collector/API、web 组件/store、E2E、typecheck/build、doc-index 全绿；1440/390 实机证据。

## AC-E2E（0021）

- B: `docs/reports/2026-12-05-f083-workspace-artifacts.md`（collector + API global scope）
- U: `packages/superagentteam-web/e2e/tests/f083-artifacts-center.spec.ts`；live 截图 `docs/design/F083/f083-live-3005-open-files-1440.png`
- P: n/a — 只读 rich-block 投影，不改 provider/model 行为。

## Live acceptance（2026-12-05）

- PR #401 merged `2383d5d33`；选中态修复 follow-up PR #402 merged `234598b81`（reviewed `c1db964d4`，砚砚 approve，CI 5/5）。
- runtime 3005/3014 先部署 `2383d5d33`，随后部署 `234598b81`（health `runningRevision` 一致，bootSequence 177）。
- `GET /api/thread-artifacts?scope=global` 在真实 3005 返回 `scope=global`、6 个 thread、388 条扫描、
  `truncated=false`；新增 `F083 实机验收` 测试 thread 的 `docs/SOP.md` diff 带 `workspacePath`。
- 实机流程：全局选中跨 thread 产物 →「打开来源」→ thread 切换后产物 tab + 全局 scope 保持；
  「在文件系统打开」→ Files surface 打开 `docs/SOP.md`，产物 tab 保留。
- live 验收发现切回产物 tab 时选中项被加载空窗清掉；PR #402 改为仅在 `view` 存在后校验 `selectedId`，
  并补 remount 单测 + E2E 往返断言；部署 `234598b81` 后实机复验「文件系统打开 → 切回产物」仍保留
  `docs/SOP.md` 详情与全局 scope。
- 截图：`f083-live-3005-global-1440.png`、`...global-390.png`、`...open-files-1440.png`、
  `...selection-kept-1440.png`、`...selection-kept-390.png`。

## 范围

### 后端

- shared `ThreadArtifact` 增加可选 `threadId` / `threadTitle` / `workspacePath`；`ThreadArtifactsView` 增加 `scope` / `threadCount`。
- collector 为 `diff` 和带相对路径的 `file` 产物标注 `workspacePath`（拒绝绝对路径与 `..`）。
- `GET /api/thread-artifacts?threadId=` 保持当前会话；`GET /api/thread-artifacts?scope=global` 聚合当前用户 thread（有界 threads/messages/artifacts，返回截断元数据）。
- telemetry span 增加 scope/thread.count；全局仍按 owner 过滤。

### 前端

- Workspace store：新增 `artifacts` surface、`retarget(threadId)`（保留 surfaces/activeSurface），产物 scope/filter/query/selected 状态持久化。
- `ArtifactsPane`：范围 tabs、全局来源 thread 展示、下载、跳源、在文件系统打开。
- `WorkspaceHome` / `RightRail` 接入独立产物 surface；`WorkspacePanel` 删除内部产物切换与刷新分支。
- 复用 F055 字号 token；新增样式使用 `--st-text-*`。

## 非目标

- 不新增 artifact 表、版本、去重索引或后台扫描。
- 不做全量历史分页、跨用户/跨安装、产物删除或上传。
- 不把非 rich-block 内容（card/checklist/interactive/html_widget）纳入产物。
- 不改变消息删除语义；源消息删除后产物自然消失。

## 风险

- **全局扫描成本**：限制 thread 数、每 thread 消息数与 artifact 总数，并在 UI 明示 truncated。
- **跨 thread 状态泄漏**：`retarget` 只改 threadId，保留 surface；文件路径只在目标 thread 的 projectPath 下解析。
- **下载安全**：URL 仅 http(s)；text/code Blob 下载使用安全文件名；workspacePath 拒绝绝对路径/`..`。
- **旧 E2E 依赖内部产物 tab**：同步迁移到独立 surface，避免留双重入口。
