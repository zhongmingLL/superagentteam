---
feature_ids: [superagentteam/F115]
related_features: [superagentteam/F089, superagentteam/F079, superagentteam/F058]
topics: [image, attachment, a2a-tool, artifacts, agent-proactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：1-5 都做，建 5 个 task，连续完成开发（F115 publish_image）"
---

# F115: 发布图片 — agent 把本地图片持久发布到 thread

> **Status: implemented** — 依赖 F089（Agent 主动能力 P1 #3）；Clowder 参考 `cat_cafe_publish_image`。
>
> **F148 变更（2027-01-02）**：`superagentteam_publish_image` 不再新建独立消息，改为把 `media_gallery` rich block
> `upsertRichBlock` 到**当前响应** draft（与 `create_rich_block` 同一挂载通道）——一次回复一个气泡（正文 + 拍板卡 + 截图）；
> block id = `img:<sha256(turnExecutionId:toolCallId)[:24]>`，返回 `messageId = resp:<turnExecutionId>`。见 [F148](F148-single-bubble-response.md)。

## Why

UI 验证 / 真实入口证据需要把截图或设计图直接放进 thread 给 operator 看。SAT 目前：
- `media_gallery` rich block 可渲染图片，但 `MAX_RICH_BLOCK_BYTES = 64KB` 放不下真实截图；
- workspace raw URL 依赖 worktree 路径，跨 session / worktree 清理后不稳定；
- `AttachmentStore` 只服务 operator 上传（`/api/messages` 附件），agent 没有发布图片的工具。

## Current State / 现状基线

- `AttachmentStore`（F079）：8MB 上限、png/jpeg/webp/gif 签名校验、thread 级持久存储、
  `GET /api/attachments/:id?threadId=` 同源鉴权读取。
- `MessageStore` + `RichBlocks`：`extra.rich.blocks` 的 `media_gallery` 渲染图片；
  `artifacts/collect.ts` 从 `media_gallery.items[].url` 投影 image artifact。
- A2A 工具面无图片发布工具。

## What

新增 A2A 工具 `superagentteam_publish_image`：

1. **输入**：`path`（workspace 相对路径或 root 内绝对路径）+ 可选 `alt` / `title`（≤200）。
2. **校验**：复用 `resolveWorkspaceTarget`（containment / denied segment / symlink）；必须是文件；
   仅允许 png/jpeg/webp/gif（按扩展名 + `AttachmentStore` 魔数签名校验）；≤8MB。
3. **持久化**：`AttachmentStore.save(threadId, userId, [...])` 写入 thread 附件存储。
4. **消息**：append 一条 agent 消息，`extra.rich.blocks` 含 `media_gallery`（url =
   `/api/attachments/<id>?threadId=<threadId>`）→ 消息内联显示 + `artifacts` 投影 image artifact。
5. **幂等**：message id 由 `callerTurnExecutionId + piExtToolCallId` 确定性派生；同 tool call 重放
   返回已有消息/附件（`replayed: true`），不重复写附件/消息。
6. **返回**：`{ messageId, attachment: { id, fileName, mimeType, size }, url, path, alt?, title?, replayed }`。

**明确不做**：AI 生成图片、SVG / 外部 URL 发布、截图采集、图片编辑、跨 thread 引用。

## 范围

- 在范围内：A2A tool surface / credential / control / guideline / L0、`domains/media/publish-image.ts`、
  消息 + rich block + artifact 投影接线、测试与文档。
- 不在范围内：Web UI 改动（MessageList / RichBlocks / ArtifactsPane 已支持）、新 DB migration。

## Acceptance Criteria

- [x] AC-1：`superagentteam_publish_image` 注册在 `A2A_V1_TOOL_NAMES` / `A2A_CREDENTIAL_TOOL_NAMES` /
  `A2A_V1_TOOL_SPECS` / control dispatch / guideline / L0；worker credential 可调用。
- [x] AC-2：workspace 路径 containment 校验（拒绝 traversal / 外部绝对路径 / symlink escape / 目录 / 缺失）。
- [x] AC-3：仅接受 png/jpeg/webp/gif 且通过魔数签名校验；≤8MB；伪造扩展名/非图片被拒。
- [x] AC-4：成功时消息含 `media_gallery`（`/api/attachments/<id>?threadId=<threadId>`），
  AttachmentStore 可读回原 bytes，thread artifacts 投影出 image artifact。
- [x] AC-5：同一 `piExtToolCallId` 重放返回 `replayed: true`，消息与附件不重复；changeBus 发布
  messages/thread。
- [x] AC-6：daemon 定向测试、`npm run check`、`build:offline` 全绿；非作者 review。

## AC-E2E

- B: covered — daemon 发布成功/校验/幂等/artifact 投影测试。
- U: n/a — 复用既有 MessageList `RichBlocks` media_gallery 渲染与 ArtifactsPane（不改 UI）。
- P: n/a — 无外部 provider / 网络调用。

## Design decisions

1. **用 media_gallery 而不是 extra.attachments**：两者都会渲染图片，同时用会显示两次；
   media_gallery 还驱动 artifact 投影。
2. **复用 AttachmentStore**：签名/大小/命名/鉴权读取全部复用；不新建图片存储。
3. **确定性 message id 幂等**：与 tool call 重放对齐，不新增表。
4. **不扩 MIME 白名单**：v1 坚持既有 4 种位图（png/jpeg/webp/gif），SVG 留后续。

## Dependencies

- F079（AttachmentStore）、F058（artifact 投影）、F113（`resolveWorkspaceTarget`）。

## Risk

- 大图 base64 内存开销：读文件前检查 ≤8MB；AttachmentStore 二次校验。
- 孤儿附件（保存成功但消息写入失败）：概率低；不阻塞 v1，后续可加清理。
- 图片内容安全：只存储与同源展示，不解析内容；`nosniff` + MIME 白名单。

## Open Questions

- 无阻塞项；外部 URL / SVG 留后续。

## 实施记录

- 2026-12-22 实现：shared `PublishedImageExtra`（`StoredMessage.extra.publishedImage`）；
  `domains/media/publish-image.ts`（path 校验 + 图片 MIME/大小 + AttachmentStore + 确定性 message id +
  media_gallery + artifact 投影）；`A2AToolService.publishImage` + `attachments` 注入；
  tool surface / credential / control / guideline / L0 全接线。
- 本地验证：`f115-publish-image.test.ts`（surface / 成功发布+artifact / 幂等 / 校验）；
  daemon 全量 168 files / 1122 tests、`npm run check`、`build:offline` 全绿。
- 非作者 review：PR #593 exact HEAD `fac08f41889563024b48d1d929a93e7d8c8478ea`，砚砚 approve，
  无 P1/P2；3 条非阻塞 P3（`readFileSync` 8MB 全量内存峰值；replay 元数据不校验源文件变更；
  `publishedImage.path` 为发布时快照）。
- CI：7/7 run `50869044434`（changes / verify / tests / supply-chain / mcp-conformance /
  e2e-browser / build-check-test）全绿；base 经 #594 前进后 normal merge `cb43ee1f5`（仅
  BACKLOG/README 邻近行冲突，双方保留，continuity comment 已留）。
- 合入：PR #593 merged `5aef533682efb9349a1b39f198eab0fb1a4bd046`；post-merge push CI `50871530991`。
- Runtime 部署：`5aef533682efb9349a1b39f198eab0fb1a4bd046`，bootSequence 302，health ready，
  web 200，`runtime status --check-write` ok；无 migration；部署前备份
  `f018.db.bak-f115-runtime-20261221T1840Z`，integrity ok。
