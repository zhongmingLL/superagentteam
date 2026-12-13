---
title: "0058: Thread Artifacts plan"
doc_kind: plan
status: active
created: 2026-11-28
updated: 2026-11-28
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source_decision: "operator 2026-11-28: F232 Thread Artifacts 可做"
---

# 0058: Thread Artifacts plan

## 目标

把 thread 的 rich-block 产物聚合成一个只读清单，接进 F057 Workspace 面板的
「产物」tab，点开复用现有查看器能力。

## 现有契约

- `messages.extra.rich.blocks` 由 F031 T2/T4 写入；block shapes 见 shared
  `RichBlock`（file/media_gallery/audio/diff/...）。
- F057 Workspace 面板已有右栏、viewer 样式与图片/音频/代码渲染。
- `/api/artifacts` 是 F016c legacy 禁用占位；新路由必须避开。

## 工作单元

### W1 — shared + collector

1. `shared/types/artifact.ts`：ThreadArtifact/View。
2. `domains/artifacts/collect.ts`：rich block → artifact 投影；500 消息上限；
   test。

### W2 — API

1. `api/routes/artifacts.ts`：`GET /api/thread-artifacts?threadId`；owner auth；
   F055 span。
2. browser.ts 接线；trace allowlist `artifact.count`。
3. API test（聚合/auth/missing，避开 legacy `/api/artifacts`）。

### W3 — Hub

1. `domains/artifacts/api.ts`。
2. `ArtifactsPane`：筛选/搜索/详情/跳回原消息；URL http(s) 白名单。
3. WorkspacePanel 加 tabs（文件/产物），refresh 按 mode 分流。
4. 组件测试 + 面板 tab 测试。

### W4 — 验证与收口

daemon full + web tests/build；隔离栈 + 1440/390 截图；docs/review/CI/merge/部署。

## 风险与回滚

- 纯投影：移除 route + tab 即回到 F057 现状；无 DDL、无消息写路径。

[宪宪/deepseek-flash🐾]
