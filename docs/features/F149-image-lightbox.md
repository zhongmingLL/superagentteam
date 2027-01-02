---
feature_ids: [superagentteam/F149]
related_features: [superagentteam/F031, superagentteam/F115, superagentteam/F056]
topics: [ui, chat, rich-block, media-gallery, lightbox]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-02
source_decision: "operator 2027-01-02：点击图片不能弹出放大看细节 → 聊天图片（media_gallery / 附件图片）点击弹出 lightbox 放大查看。"
---

# F149: 图片点击放大 — 聊天图片 lightbox

> **Status: implemented — PR #696 merged `ab9a32c3c`（reviewed exact HEAD `5ffa02d8e`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53253223352` 7/7 绿、post-merge CI run `53253540988` success；runtime 部署 `ab9a32c3c`（boot 388，health ready）。**

## Why

- operator 2027-01-02 反馈：聊天里的图片（`media_gallery` 截图）**点击不能弹出放大看细节**。
- 现状：`RichBlocks.BlockMediaGallery` 的 `<img>` 无点击行为，且 `.st-rich-gallery-item img` `max-height: 220px; object-fit: cover` 裁切内容；`MessageList.MessageAttachments` 图片只能 `target="_blank"` 新标签打开。
- 设计稿：`docs/design/F149/lightbox-mockup.html` + 3 张 Playwright 截图（`f149-01-gallery-default.png` 画廊默认态 / `f149-02-lightbox-open.png` 放大态 / `f149-03-lightbox-narrow-390.png` 390px 窄屏）。

## What

1. 新 `ImageLightbox` 组件（`components/chat/ImageLightbox.tsx`）：全屏遮罩（`createPortal`）——等比放大（`object-fit: contain`，`max-width: 96vw; max-height: 82vh`）+ caption + 「查看原图 ↗」（新标签）+ ✕ 关闭；点击背景 / ESC 关闭；`role="dialog"` `aria-modal` `aria-label="图片预览"`。
2. `RichBlocks.BlockMediaGallery`：缩略图包在 `<button type="button">`（`aria-label="放大查看：<alt>"`，`cursor: zoom-in`，右上 `⤢` 徽标），点击打开 lightbox。
3. `MessageList.MessageAttachments` 图片附件：点击打开同一 lightbox（保留 `<a href>`，修饰键 / 中键仍可新标签打开）。
4. CSS：lightbox 样式 + 窄屏媒体查询（390px 下 98vw / 78vh）。
5. 测试：web vitest（`rich-blocks-media-lightbox.test.tsx`）：点击缩略图打开、caption、✕ / ESC / 背景关闭；附件图片点击打开。

## Acceptance Criteria

- [x] AC-1：`media_gallery` 图片缩略图可点击（按钮语义 + aria-label），点击弹出 lightbox 放大显示原图（`object-fit: contain`，不裁切）。
- [x] AC-2：lightbox 显示 caption；提供「查看原图 ↗」新标签链接；✕ / ESC / 点击背景都关闭。
- [x] AC-3：消息图片附件点击同样打开 lightbox（保留 Ctrl/Cmd/中键新标签打开）。
- [x] AC-4：窄屏 390px 下 lightbox 可用。
- [x] AC-5：web 定向测试 + `npm run check` + `build:offline` 绿；非作者 review。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — 纯 web UI 改动
- U: `packages/superagentteam-web/test/rich-blocks-media-lightbox.test.tsx`
- P: n/a — 无外部 provider 调用

## Design

- 关闭方式：✕ 按钮 / ESC / 点击背景。
- 「查看原图 ↗」：`<a href={url} target="_blank" rel="noreferrer">`（100% 像素细节可用新标签看）。
- 焦点与滚动：打开时 `document.body.style.overflow = hidden`，关闭恢复；`role="dialog" aria-modal="true" aria-label="图片预览"`。

## 拍板记录

- operator 2027-01-02（interactive 拍板卡 + 3 张设计稿截图 review）：**1A + 2A 按推荐** —— 全屏 lightbox + 「查看原图 ↗」链接；`media_gallery` 与消息附件图片都支持。

## 实施记录

- `components/chat/ImageLightbox.tsx`：`createPortal` 全屏遮罩 + contain 放大 + caption + 「查看原图 ↗」+ ✕；ESC / 点击背景关闭；`role="dialog" aria-modal="true" aria-label="图片预览"`；打开时锁 body 滚动、关闭恢复。
- `RichBlocks.BlockMediaGallery`：缩略图改为 `<button type="button" aria-label="放大查看：<alt>">` + 右上 `⤢` 徽标（`cursor: zoom-in`）→ 点击打开 lightbox；点另一张切换。
- `MessageList.MessageAttachments`：图片附件点击打开同一 lightbox（保留 `<a href>`：Ctrl/Cmd/Shift/Alt/中键仍新标签打开）。
- `styles/global.css`：`.st-rich-gallery-open` / `.st-rich-gallery-zoom` / `.st-lightbox*` + `≤480px` 媒体查询（98vw / 78vh）。
- tests：`test/rich-blocks-media-lightbox.test.tsx`（打开 / caption / 查看原图 / ✕ / 背景 / ESC / 切换）；`test/message-list.test.tsx` 增附件图片点击 lightbox（修饰键保持新标签）。
- 验证：web 定向 2 files / 44 tests ✓；web 全量 496 tests ✓；`build:offline` ✓；`npm run check` ✓。
