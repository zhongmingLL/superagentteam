---
feature_ids: [superagentteam/F058]
related_features: [superagentteam/F031, superagentteam/F056, superagentteam/F057]
title: "F058: Thread Artifacts — thread 内 rich-block 产物聚合与查看"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-28
updated: 2026-11-28
architecture_cell: "hub-action-surface"
map_delta: "update required"
source_decision: "operator 2026-11-28: F232 Thread Artifacts → 可做（中等）：聚合本 thread 的 rich blocks/文件产物，点开复用 Explorer 的 viewer"
---

# F058: Thread Artifacts

> Runtime/A2A 强制预读：0005-thread-first-runtime、0009-thread-model、0019
> as-built、F031（rich block producer）、F057（Workspace Explorer）、
> `docs/reuse/hub-action-surface.md`。
> 本 feature 是 message `extra.rich` 的只读投影，不新增 artifact 存储或写路径。

## Why

thread 跑完会产出图片、文件、语音、diff 等 rich blocks，但它们散在消息流里；
operator 想回看时只能翻聊天记录。Clowder F232 的结论是“按 thread 聚合产物，
点一下就看到内容”。SAT 已有 rich blocks 持久化与 F057 的查看器/面板，v1 只需
把聚合投影接进 Workspace 面板的「产物」tab。

## 用户结果

- operator 在 thread 的 Workspace 面板切到「产物」，看到本 thread 的图片/文件/
  语音/代码 diff 聚合清单，可按类型筛选、按名字搜索。
- 点产物直接看内容（图/音频/文件链接/diff），并可跳回来源消息。

## 验收标准

- [x] AC-1：`GET /api/thread-artifacts?threadId` 从该 thread 最近 500 条消息的
      `extra.rich` 聚合 file / media_gallery / audio / diff，返回 sourceMessageId、
      createdAt、agentId、类型化 payload；owner auth、404/403/400 typed。
- [x] AC-2：Workspace 面板「产物」tab：类型筛选（全部/图片/文件/语音/代码/文本）
      与名字搜索；空/加载/错误/扫描截断状态。
- [x] AC-3：点击产物查看详情：图片 `<img>`、音频 `<audio>`、文件链接、diff 着色；
      可跳回来源消息；URL 经 http(s) 安全过滤。
- [x] AC-4：只读投影，不新增 artifact 存储/写路径；源消息删除后自然消失。
- [x] AC-5：1440/390 可用；daemon API/collector 测试、web 组件测试、隔离栈截图。

## 范围

### F058.1 聚合投影

- shared `ThreadArtifact` / `ThreadArtifactsView` 类型。
- daemon `collectThreadArtifacts(messages)`：
  - `file` → file artifact（url/fileName/mimeType/fileSize）；
  - `media_gallery` → 每个 item 一条 image artifact；
  - `audio` → audio artifact；
  - `diff` → code artifact（text=diff）；
  - card/checklist/interactive/html_widget 不计入 v1。
- 按 createdAt desc 排序；扫描上限 500 条消息，返回 scannedMessages/truncated。

### F058.2 API

- `GET /api/thread-artifacts?threadId`；session + thread owner；F055 span
  `superagentteam.artifacts.list`（thread/user/artifact.count）。
- 注：`/api/artifacts` 是 F016c legacy 占位路由，不复用该路径。

### F058.3 Hub

- Workspace 面板加「文件 / 产物」tabs；产物 tab = `ArtifactsPane`。
- 列表：类型筛选 chips、搜索、来源时间；详情：类型化 viewer + 跳回原消息。
- URL 安全过滤（仅 http/https）；无 URL/内容时给明确状态。

### F058.4 验证

- collector 单测；API 测试（聚合/auth/missing）；ArtifactsPane/Workspace tab 测试。
- daemon full + web tests/build；隔离栈 3007/3016 + 1440/390 截图。

## 非目标

- 跨 thread 全局产物中心、PR/code-file 产物、上传文件、workspace 文件路径解析。
- artifact 持久化/版本化/去重索引；后台扫描或 Redis。
- 全局搜索/分组/猫过滤（Clowder Phase B）。

## 风险

- **投影分叉**：只从 `extra.rich` 派生，不写第二套存储；源消息删除即消失。
- **大 thread**：最近 500 条消息扫描 + 截断提示；列表客户端筛选。
- **URL 注入**：仅 http(s)，`javascript:`/`data:` 拒绝。

## 证据

- 报告：`docs/reports/2026-11-28-f058-thread-artifacts.md`
- daemon collector 3/3 + API 2/2；full **604 passed / 5 skipped**
- web ArtifactsPane 5/5 + Workspace tab 切换；**32 files / 156 tests** + build
- 隔离栈 3007/3016：3 artifacts（file/image/code）、筛选/详情/390 截图
  `docs/design/F058/`
- 合入与部署：PR #288 merged `52ca52767`；砚砚 approve @ `7f0152a2c`，CI 5/5；
  runtime 3005/3014 已部署 `52ca52767`；`/api/thread-artifacts` 200、legacy
  `/api/artifacts` 仍 200、Web 模块已加载。
- v2：file artifact 指向 workspace 内路径时联动 F057 Explorer（当前仅外链）。
- F064b 真实浏览器回归：`packages/superagentteam-web/e2e/tests/f058-artifacts.spec.ts`
  （file/image/audio/code 聚合、筛选、搜索、详情）。

## F083 迁移（2026-12-05）

产物已从 `WorkspacePanel` 内部的「文件 / 产物」切换提升为 Workspace 独立
`artifacts` surface；文件页只保留文件树/预览。F083 继续在 F058 投影之上增加
当前会话/全局、下载、全局跳源保状态、在文件系统打开。见
[F083](F083-workspace-artifacts-center.md)。

[宪宪/deepseek-flash🐾]
