---
cell: thread-chat-surface
title: "复用卡：Thread chat composer / timeline 子面（F079 适配记录）"
doc_kind: reuse-card
status: draft
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-03
updated: 2026-12-03
---

# 复用卡：Thread chat composer / timeline 子面

## 结论

| 项 | 值 |
|---|---|
| decision | **R1 适配复用** |
| priority | **P1-active** |
| 一句话 | 复用 Clowder composer 的 @ 成员选择器交互与“@ 只是寻址语法”的 prompt 语义；图片输入按 SuperAgentTeam 的 thread/message/pi worker 契约重写，不搬 Clowder 的上传/CDN/whisper/群 mention 运行时。 |

## Current truth

- F079 前 composer 只有“插入 @”按钮 + 收件人下拉；输入 `@` 不会弹出成员选择器。
- prompt 以 `You are @<agentId>` / `Participants: @id` 命名 agent，容易被模型当成名字的一部分。
- message v1 只有 text/tool blocks；图片/附件没有持久化与读取面。
- F079 已实现：输入 `@` 弹出成员 listbox、键盘/点击选择、单层 `@pattern` 插入；`+` 菜单支持图片选择/粘贴/预览；图片按 thread owner 存储与读取，并以 pi RPC `images` 传入本轮 prompt。

## 代码面

- Clowder（只读参考）：`packages/web/src/components/ChatInput.tsx`、`chat-input-options.ts`、`ChatInputMenus.tsx`；`packages/web/src/components/useComposerContextAttachments.ts`、`use-durable-composer-draft-images.ts`。
- SuperAgentTeam：`packages/superagentteam-web/src/components/chat/Composer.tsx`、`MessageList.tsx`；`packages/superagentteam-daemon/src/api/routes/messages.ts`、`attachments.ts`；`domains/attachments/store.ts`、`domains/context/assembler.ts`、`domains/execution/turn.ts`、`pi-worker/rpc-client.ts`。

## codeteam mapping

- @ 选择器：只列 enabled 且配置了 `mentionPatterns` 的 agent；插入首个 pattern，去掉已存在的 `@` 前缀，避免 `@@name`。
- prompt：`You are <displayName> (agent id <id>); your @-mention handles: ... A leading @ is addressing syntax, not part of your name.`；Participants 用 displayName，不再用 `@id`。
- 图片输入：只在消息发送时以 JSON base64 上传；daemon 校验 MIME/magic bytes/数量/总大小，写入 `<dataDir>/attachments/<sha256(threadId)>/` + manifest；消息 `extra.attachments` 只存元数据。
- 读取：`GET /api/attachments/:id?threadId=` 经 browser session + thread owner 校验；文件路径不使用用户文件名；`X-Content-Type-Options: nosniff`。
- agent 输入：assembler 读取触发消息附件，`TurnContext.images` → pi RPC `prompt.images`；pi 自带 resize/normalization。

## 明确不复用 / divergence

- 不搬 Clowder 的 `@thread` / `@all` / breed group mention、game menu、whisper、context attachment 面板、durable draft image recovery。
- 不支持任意文件/PDF/音频/视频；v1 只支持 PNG/JPEG/WebP/GIF。
- 不做独立上传 CDN / 对象存储；附件是 local runtime data 的一部分。
- 历史图片不在后续每个 turn 重发；首轮进入 pi session，恢复后保留文字引用。

## 风险与回滚

- **安全**：上传面只接受图片 magic bytes；读取必须 thread owner；文件名不入路径。已用 route 测试覆盖无 session 401、错误 magic 422、跨 thread 读取不可见。
- **数据**：附件文件 + manifest 无 DB migration；发送失败按 messageId 回滚未引用文件。
- **契约**：`attachments` 为可选字段；旧调用不传时行为不变。
- **回滚**：移除 composer 图片入口/route 即可退回文字消息；已存附件文件不影响消息读取（消息正文仍在）。
