---
title: "F058 执行报告：Thread Artifacts"
doc_kind: report
status: active
created: 2026-11-28
updated: 2026-11-28
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F058-thread-artifacts.md"
---

# F058 执行报告：Thread Artifacts

## 需求

operator 2026-11-28：聚合本 thread 的 rich blocks/文件产物，点开复用 Explorer
的 viewer（Clowder F232 Phase A）。

## 实现

### 聚合投影

- shared `ThreadArtifact` / `ThreadArtifactsView`。
- `collectThreadArtifacts(messages)` 从最近 500 条消息的 `extra.rich` 派生：
  - `file` → file artifact（url/fileName/mimeType/fileSize）
  - `media_gallery` → 每个 item 一条 image
  - `audio` → audio
  - `diff` → code（text=diff，带 languageHint）
  - card/checklist/interactive/html_widget 不计入 v1
- 按 createdAt desc 排序；返回 scannedMessages/truncated。

### API

- `GET /api/thread-artifacts?threadId`（避开 F016c legacy `/api/artifacts`）；
  session + thread owner；F055 span `superagentteam.artifacts.list`。

### Hub

- Workspace 面板新增「文件 / 产物」tabs；产物 tab = `ArtifactsPane`。
- 类型筛选 chips（全部/图片/文件/语音/代码/文本）+ 名字搜索；空/加载/错误/
  扫描截断状态。
- 详情：图片 `<img>`、音频 `<audio>`、文件链接、diff 着色；URL 仅 http(s)；
  「跳回原消息」按 data-message-id 滚动定位。

## 验证

- collector：3/3；API：2/2；合计 F058 daemon 5/5。
- ArtifactsPane 5/5 + Workspace tab 切换 1 条；web full **32 files / 156 tests** +
  tsc/vite build。
- daemon full **604 passed / 5 skipped**。
- 隔离栈 3007/3016：产物 3 条（file/image/code）、筛选计数正确、图片/code 详情
  可看、390 `scrollWidth=390`。
- 截图：`docs/design/F058/f058-artifacts-{image,code}-1440.png`、
  `f058-artifacts-390.png`。

## 已知限制

- 只聚合 rich blocks：不含上传文件、PR、workspace 源文件、html_widget。
- 仅扫描最近 500 条消息；更早产物不可见（truncated 提示）。
- file artifact 只提供 URL 链接，不解析 workspace 路径；无版本/去重索引。
- 全局产物中心 / 分组 / 猫过滤（Clowder Phase B）未做。

## 合入与部署

- PR #288 merged `52ca527670c5c2d096498c1d1e826dd599978e08`；非作者 review：
  砚砚 approve @ `7f0152a2c`，CI run `46162161492` 5/5。
- 部署：runtime 3005/3014 已重启到 `52ca52767`；`/health.runningRevision` 一致。
- 部署核验（真实 runtime）：
  - `GET /api/thread-artifacts?threadId=...` → 200（`scannedMessages` 返回）；
  - legacy `GET /api/artifacts` 仍为 200 disabled 占位，未被新路由抢占；
  - Web 已加载 `thread-artifacts` API 模块。
- **v2 建议（砚砚 review 注，非阻塞）**：file artifact 的 URL 若指向 workspace
  内路径，可联动 F057 Explorer 直接打开文件；当前 v1 仅外链展示。

## 状态

- 实现、单测、全量、隔离栈、非作者 review、合入与 runtime 部署完成；
  待 operator 实机确认后标 `done`。

[宪宪/deepseek-flash🐾]
