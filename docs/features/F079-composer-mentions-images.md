---
title: "F079: Composer @ mention picker + image attachments"
doc_kind: feature
status: done
created: 2026-12-03
updated: 2026-12-06
owner: 宪宪
topics: [composer, mention, attachment, image, file]
---

# F079: Composer @ mention picker + image attachments

## 背景

operator 2026-12-03 要求输入框对齐 Clowder 的交互：

1. 直接输入 `@` 时系统检测并弹出成员选择器，选中后插入可路由的 mention。
2. `@` 是寻址语法，不属于猫猫名字；agent prompt 不能把 `@id` 当成自己的名字。
3. 输入框增加 `+` 按钮；参考 Clowder 的 composer 菜单，至少支持选择图片并随消息发送。

参考截图（Clowder Hub composer，本地只读参考）：
`/home/ming/agent/clowder-ai/packages/web/src/components/ChatInput.tsx`、
`chat-input-options.ts`、`ChatInputMenus.tsx`。

## 用户结果

- 在输入框输入 `@` 后出现成员列表；可继续输入过滤，↑/↓ 选择，Enter/Tab 或点击插入；Esc 关闭。
- 选中的成员插入其首个 `mentionPattern`（单层 `@`，不出现 `@@name`），并保留可继续输入的文本。
- agent 在 thread prompt 中看到的是“名字 + agent id + mention handles”，明确 `@` 只是寻址语法。
- `+` 按钮打开输入选项菜单；选择图片后出现缩略图，可删除；发送后消息内展示图片。
- 图片写入 daemon 数据目录并以 thread 归属校验后提供读取；agent 本轮通过 pi RPC `images` 真正看到图片内容。

## 验收标准

- AC-1：`@` 触发/过滤/键盘选择/点击选择/Esc 关闭全部可用；插入只含一个 `@` 前缀。
- AC-2：mention 路由仍由 daemon `parseOperatorMentions` 解析；`buildThreadPrompt` 不再输出 `You are @<agentId>` 或 `Participants: @id`。
- AC-3：`+` 菜单可选图片（PNG/JPEG/WebP/GIF，单张 ≤ 8MB，最多 4 张，总计 ≤ 16MB），支持预览、移除；也支持从剪贴板粘贴图片。
- AC-4：消息发送携带图片元数据；daemon 校验 magic bytes、大小、数量，保存到 `<dataDir>/attachments/`，消息历史返回附件元数据，图片按 thread owner 鉴权读取。
- AC-5：触发本轮消息的图片以 base64 `ImageContent` 传给 pi worker；无图片时行为不变。
- AC-6：web/daemon 定向测试、typecheck/build 通过；3005 实机完成 @ 选择、图片上传/发送/展示验收；独立 review 覆盖最终 HEAD。

## 设计

- Shared：新增 `MessageAttachment` / `MessageAttachmentInput` 和附件限制常量；`StoredMessage.extra.attachments` 保存消息附件元数据（不新增 DB migration）。
- Daemon：
  - `domains/attachments/store.ts`：magic-byte 校验、文件名清洗、thread 哈希目录、manifest + 文件读写、删除回滚。
  - `POST /api/messages` 接受 `attachments[]`（JSON base64）；先保存附件，再 ingress，失败回滚文件；允许“仅图片”消息。
  - `GET /api/attachments/:id?threadId=`：session + thread owner 校验后返回图片字节。
  - `HistoryAssembler` 读取触发消息的附件，放入 `TurnContext.images`；`RunAgentTurn` 传给 pi RPC `prompt` 的 `images`。
- Web：
  - `Composer` 新增 mention 状态机、成员 listbox、`+` 菜单、图片选择/粘贴/预览/移除。
  - `chat/api` / `chat/store` / `ThreadPage` 传递 `attachments`。
  - `MessageList` 渲染消息图片附件。

## 非目标

- 非图片任意文件、PDF、音频、视频上传。
- whisper / 引用对话 / 发送策略菜单（Clowder 截图中的其他 composer 选项）。
- 历史图片在每次后续 turn 重发；会话恢复后只保留文字引用，首轮图片内容进入 pi session。
- warm worker 复用（F018 独立设计）。

## 风险与验证

- 数据：附件目录与 manifest 写入；失败回滚；不触碰既有 DB schema。
- 安全：仅图片 magic bytes；文件名不参与路径；大小/数量上限；GET 必须 thread owner；无 public 目录。
- 契约：`/api/messages` 可选字段、`extra.attachments`、`AgentTurnInput.context.images`；旧调用不传时保持原行为。
- 验证：daemon 附件/assembler/RPC 测试 + web composer/message tests + typecheck/build；真实 3005 图片与 @ 选择截图。

## AC-E2E

- B: packages/superagentteam-daemon/test/f079-composer-attachments.test.ts
- U: packages/superagentteam-web/test/composer.test.tsx
- P: docs/design/F079/f079-live-3005-reply-1440.png

## 实施记录

- 2026-12-03：立项并开始实现。
- 2026-12-03：实现完成，进入验证：
  - Composer：`@` listbox（过滤/↑↓/Enter/Tab/点击/Esc）、单层 `@pattern` 插入；`+` 菜单“上传图片/提到成员”；图片选择/粘贴/预览/移除。
  - Daemon：`domains/attachments/store.ts`（magic bytes/数量/总大小/路径安全）、`POST /api/messages` 附件保存与失败回滚、`GET /api/attachments/:id` owner 校验读取。
  - Prompt：`buildThreadPrompt` 改为 displayName + agent id + mention handles，并明确 leading `@` 是寻址语法；触发消息图片经 `TurnContext.images` → pi RPC `prompt.images`。
  - 验证：daemon 673 passed/5 skipped；web 243 passed；`npm run check`；web typecheck/build；`f079-composer` Playwright 3/3（@ 选择、加号图片预览/移除、发送图片并渲染）。
  - 视觉：`docs/design/F079/` 记录 isolated 3007 stack 的 1440/390 @ 选择器、加号菜单、图片预览和消息图片；390 下修正 composer toolbar 换行。

## 验收证据

- 交付：PR #367 merged `7ef1e26b6f3fa574ff6da34c9b39bb1d6b782fbf`；reviewed HEAD
  `47dd9e2c14b992417498d2f94adf572554df375b`；砚砚 approve；CI 5/5（e2e-browser
  首轮 F072 thread-settings hover 抖动，单独本地复跑通过后 rerun 绿；F079 3/3）。
- Runtime：3005/3014 部署 `7ef1e26b6`，bootSequence 144；health 双绿、write path ok。
- 实机验收（3005）：新 thread `F079 实机验收`（`thread:f56c1ba7-f958-43ec-8f10-b808673f1593`）：
  输入 `@` 选中 Agent A（插入 `@agentA `），上传 `live-gradient.png` 并发送；Agent A
  回复准确描述了渐变色（顶部紫/蓝紫、左中红→橙红、右下绿、底部青绿），证明图片
  真正进入 provider 输入而非只做 UI 缩略图。
- 截图：`docs/design/F079/f079-live-3005-composer-1440.png`（composer 图片预览 +
  mention）、`f079-live-3005-reply-1440.png`（消息图片 + Agent A 回复）、
  `f079-live-3005-mention-picker-390.png`、`f079-live-3005-message-390.png`。

## v2（review P3 deferred）

- P3-1：`buildThreadPrompt` 同一行的 `self.mentionPatterns.join(", ")` 未做 CR/LF 归一；
  与 displayName 同属“粘贴文本”威胁模型，后续一行补齐 `map(promptText)`。
- P3-2：为 `promptText` 行注入防护补一条 `displayName` 含 `\n` 的回归断言。

## Follow-up — Composer 工具栏收敛 + 附件扩展（2026-12-06）

operator live 反馈：

1. 去掉 `@ / 发给 / 自动` 工具条；`+` 移到输入框外，参考 Clowder。
2. 空态输入框与 `+` 等高；换行变高时 `+` 始终垂直居中。
3. `+` 菜单只保留「上传附件」，支持图片、文档、压缩包，最多 5 个。

实现：

- Web Composer：移除 `@` 按钮、收件人 select、`发给/自动`、底部快捷键提示；
  `+` 独立为 38px 方按钮，`.st-composer-row` 垂直居中；空态 box 38px，
  textarea 从 28px 起随内容增长；发送按钮收进输入框右侧；菜单仅「上传附件」。
  占位文案改为「输入消息…（@ 选择成员）」；≤520px 时 composer/execution row
  统一 8px 边距，避免 `+` 挤压输入区。
- Shared：`MAX_MESSAGE_ATTACHMENTS` 4→5；新增文件 MIME 白名单（PDF、Office/OLE、
  OOXML、文本/JSON、zip/7z/gzip/tar）与 image/file 判定。
- Daemon：附件 store 扩展 magic-byte 校验（PDF/OLE/ZIP/7z/gzip/tar/UTF-8 文本）；
  文档/压缩包以 `attachment` disposition 下载，图片仍 inline；agent turn 只把
  图片放进 `TurnContext.images`，文档仅在 prompt 中以 `[attachments: ...]` 引用。
- Web 消息：图片仍渲染缩略图；文档/压缩包渲染文件卡片链接。
- 测试：`f076` execution row 对齐断言改为 composer group（`+` + 输入框）。
- 实机验收发现空态 box 为 74px：textarea 与发送行仍是上下兄弟节点；已把
  textarea 收进 `.st-composer-inputrow`，空态恢复 38px，并补 E2E 护栏
  （空态等高、多行时 `+` 中心对齐）。

验证：

- Web：50 files / 293 tests passed；typecheck + build passed。
- Daemon：692 passed / 5 skipped（含 PDF/ZIP/文本附件、拒绝 `text/html`、
  文档不进 ImageContent、文档下载 disposition）；E2E-B evidence：
  `packages/superagentteam-daemon/test/f079-composer-attachments.test.ts`。
- Browser E2E：51/51 passed（f079 4/4：mention、图片添加/移除、文档添加/移除、
  图片发送渲染；f076 2/2 对齐）。
- 设计稿：`docs/design/F079/f079-followup2-composer-default-1440.png`、
  `f079-followup2-composer-multiline-1440.png`、`f079-followup2-composer-menu-1440.png`、
  `f079-followup2-composer-attachments-1440.png`、`f079-followup2-composer-default-390.png`、
  `f079-followup2-composer-multiline-390.png`、`f079-followup2-composer-menu-390.png`。

### Live acceptance（2026-12-06）

- PR #423 merged `a951b86e9`；live 发现空态 74px，PR #424 merged `2281a3975` 修复；
  runtime 3005/3014 部署 `2281a3975`（web preview rebuild + runtime 重启）。
- 1440 空态：`+` 38px、box 38px、中心差 0；thread 页无 `发给/自动/@` 工具条。
- 多行：输入 3 行后 box 76px，`+` 中心差 0。
- `+` 菜单：仅 1 项「上传附件 / 图片、文档或压缩包，最多 5 个」，320px 浮层。
- 附件：上传 1 张 PNG + 1 个 PDF 后 box 138px、中心差 0；发送后消息渲染图片缩略图 +
  `f079-live.pdf` 文件卡片，composer 清空。
- 下载：`GET /api/attachments/...` 200，`application/pdf`，
  `attachment; filename*=UTF-8''f079-live.pdf`，69 bytes。
- 390：`+`/box 均 38px、中心差 0；execution row 与 composer row 同为 x=22；
  无横向溢出。
- Screenshots: `docs/design/F079/f079-live-menu-1440.png`、
  `f079-live-attachments-1440.png`、`f079-live-sent-1440.png`、
  `f079-live-composer-390.png`。
- Closed 2026-12-06（thread close）：本 feature 全部 live 验收完成。
