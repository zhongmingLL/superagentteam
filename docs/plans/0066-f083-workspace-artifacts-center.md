---
title: "0066 F083 Workspace 产物中心实施计划"
doc_kind: plan
status: active
created: 2026-12-05
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F083]
---

# F083 实施计划

## 1. 契约与投影

- shared artifact 类型增加 `threadId`/`threadTitle`/`workspacePath`，view 增加 `scope`/`threadCount`。
- collector 为 diff/file 标注安全的相对 `workspacePath`。
- 全局 API 用 `runtime.threads.list({ createdBy, limit })` + 每 thread 最近消息聚合；
  上限：threads 100、每 thread 500 条、artifacts 500；返回 `truncated`。
- 当前 thread API 行为与 owner 校验保持不变。

## 2. Workspace 状态

- `WorkspaceSurface` 增加 `artifacts`；首页卡片 + RightRail 独立渲染。
- `WorkspacePanel` 删除 `mode`、产物刷新分支、内部 tab row 和 ArtifactsPane。
- store 增加：
  - `retarget(threadId)`：只换 threadId、保持 surfaces/activeSurface/open。
  - `artifactsScope` / `artifactsFilter` / `artifactsQuery` / `artifactsSelectedId` 及 setters。

## 3. 产物 UI

- 范围 tabs：当前会话 / 全局；切换时加载对应 API。
- 列表：类型筛选、搜索；全局行显示来源 thread 标题与时间。
- 详情动作：下载、跳源/打开来源、在文件系统打开（仅 workspacePath）。
- 跳源：
  - 当前 thread：`scrollIntoView` 到 `[data-message-id]`。
  - 跨 thread：`retarget(threadId)` + navigate `?message=`；保留 artifacts surface 与选中状态。
- 在文件系统打开：`retarget(targetThread)` + `openSurface("files")` + `requestOpen(path)`；产物 tab 保留。

## 4. 测试

- daemon：collector workspacePath/global merge；API global owner/truncation/current regression。
- web：ArtifactsPane scope/download/jump/open-in-files；Workspace store retarget 保 surface；移除 WorkspacePanel 产物 tab 测试。
- E2E：F058 迁移到独立产物 surface；新增 F083 跨 thread 跳转保状态、下载、在文件系统打开。

## 5. 交付

- 1440/390 截图；`docs/reports/2026-12-05-f083-workspace-artifacts.md`；F058/F070/F083/BACKLOG/README 更新。
- 非作者 review、CI、合入、runtime 3005 部署与 live 复验。
