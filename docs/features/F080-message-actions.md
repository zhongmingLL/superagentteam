---
title: "F080: Message actions — select / reply / branch / delete / more"
doc_kind: feature
status: implemented
created: 2026-12-04
updated: 2026-12-04
owner: 宪宪
topics: [message, actions, reply, branch, delete, selection]
---

# F080: Message actions

## 背景

operator 2026-12-04 要求实现 Clowder 式消息操作。参考截图（Clowder Hub mobile）：
消息操作底部面板含图标：多选消息、引用回复、从这里分支、删除、更多。

参考实现（本地只读）：`/home/ming/agent/clowder-ai/packages/web/src/components/MessageActions.tsx`、
`message-v2/message-actions-copy.ts`、`message-v2/MessageActionsDock.tsx`。

## 用户结果

- 桌面端 hover/focus 消息时，操作条内联在消息 meta 中（agent 在时间后、user 在 meta 左侧），上移避免压住气泡，背景透明；移动端通过“…”打开底部 sheet，展开全部 6 个动作，每行 3 个；更多动作时纵向滚动。
- 多选：进入选择模式，勾选消息，可导出文档（Markdown）、文本（TXT）、长图（PNG），转发到可搜索的 thread 并指定接收 agent，或取消。
- 引用回复：引用目标消息，composer 显示引用条，发送后消息带 `replyTo`，历史中显示被引用内容。
- 从这里分支：以当前 thread 到该消息为止的历史创建新 thread，并导航到分支。
- 删除：操作条触发后弹窗确认，确认后软删除消息；只允许 thread owner；有 active queue source / processing response 时拒绝。
- 复制：操作条直接提供复制消息 ID、复制消息文本。

## 验收标准

- AC-1：桌面端 hover/focus 消息显示内联在 meta 的操作条，移开隐藏；6 个图标带文字说明；操作条上移不重叠气泡、背景透明且保留边框；删除走弹窗确认（Esc/backdrop 关闭）；移动端为底部 sheet，全部动作展开，每行 3 个。
- AC-2：多选模式有勾选框、计数、文档、文本、长图、转发、取消；导出可下载对应文件；转发可搜索目标 thread 并选择接收 agent 后发送；取消退出选择模式。
- AC-3：引用回复写入 `replyTo`；composer 可清除引用；发送后 `MessageView.replyTo` 可解析并显示引用块；被引用消息删除时显示占位。
- AC-4：分支 API 复制源 thread 到目标消息为止的消息（文本 + 附件），新 thread 归当前 operator；重复请求幂等；前端创建后刷新并导航。
- AC-5：删除 API 软删除并广播；active queue source 或 processing response 返回 409；无权限 403；重复删除幂等/404。
- AC-6：操作条直接复制消息 ID/文本；兼容无 clipboard 的环境（fallback）。
- AC-7：web/daemon 定向测试、typecheck/build、CI 全绿；3005 真机完成操作面板、引用回复、删除、分支验收；独立 review 覆盖最终 HEAD。

## 设计

- Daemon：
  - `QueueLedgerStore.hasActiveSource(threadId, sourceRecordId)` 用于删除保护。
  - `DELETE /api/messages/:id`：owner + active-source/processing 检查 + `softDelete`。
  - `POST /api/threads/:id/branch {messageId, idempotencyKey, title?}`：创建新 thread、复制 participants、复制到目标 seq 的消息；附件按新 thread 重新落盘；`replyTo` 重映射；最多 2000 条。
- Web：
  - `MessageList` 增加桌面 hover 操作条 + 移动端 sheet + selection mode；`MessageHoverActions` 管理 6 个直接动作、tooltip、删除确认弹窗和复制反馈；`MessageActions` 继续承载移动端 sheet。
  - `MessageSelectionBar` 承载 Clowder 式多选动作；`message-selection-export` 负责 Markdown/TXT/PNG 长图导出；`ForwardSelectionDialog` 提供 thread 搜索、接收 agent 选择和转发留言。`MessageList` 的消息间距从 12px 调到 28px，操作条内联在 meta 槽位、上移 10px 并保持透明背景和可见边框；移动端动作网格每行 3 个。
  - `Composer` 增加 reply 引用条并发送 `replyTo`；`chat/store` 增加 `replyTo` 状态与 `deleteMessage`。
  - `ThreadPage` 提供 delete/branch/reply 回调；branch 成功后 `refresh` threads 并导航。

## 非目标

- 不做消息编辑（Clowder `edit (branch from here)` 的编辑前文本；本版 branch 直接复制原文）。
- 转发以一条格式化消息发送到目标 thread，并指定一个接收 agent（可能触发该 agent）；多 agent 同时转发需要 multi_mention 路径，记 v2。不是 Clowder 的 message-bundle 卡片；长图是选中消息的文字排版，rich blocks/附件不进入长图。不做消息内标注、完整文本选择引用、永久删除。
- 朗读（TTS）本轮不做，记 v2；不接服务端或浏览器语音。
- 不做跨 thread 批量移动。
- 分支复制只保留正文、作者、replyTo、附件；rich blocks/toolEvents 不复制。
- 删除为软删除；附件文件与已 retired 队列行的 orphan 清理记 v2。

## 风险与验证

- 数据：删除为软删除；分支复制消息/附件但保留源 thread 不变；分支最多 2000 条历史。
- 安全：delete/branch 都要求 thread owner；删除保护 active queue source/processing response；附件复制仍走 owner 校验的 store。
- 契约：新增 DELETE message 与 POST thread branch 路由；`MessageView.replyTo` 现有字段开始使用。
- 验证：daemon delete/branch store+API tests；web action sheet/reply/selection tests；f080 Playwright；3005 live。

## AC-E2E

- B: packages/superagentteam-daemon/test/f080-message-actions.test.ts
- U: packages/superagentteam-web/test/message-actions.test.tsx, test/message-selection-export.test.ts, test/forward-selection-dialog.test.tsx
- P: docs/design/F080/f080-live-3005-branch-actions-1440.png

## 实施记录

- 2026-12-04：范围确认——朗读按 operator 指示暂不做，记 v2；本轮交付多选、引用回复、分支、删除、更多。
- Daemon：
  - `QueueLedgerStore.hasActiveSource` + `DELETE /api/messages/:id` 软删除；processing response / queued-claimed source 返回 409。
  - `POST /api/threads/:id/branch` 复制到目标消息为止的历史（最多 2000 条），复制 participants、replyTo 映射和附件；processing placeholder 跳过；幂等。
- Web：
  - 消息 meta 行的 `⋯` 打开消息操作；移动端底部 sheet、桌面居中面板；Esc/backdrop 关闭。
  - 多选模式：勾选、计数、复制、二次确认删除；引用回复写入 composer 引用条并发送 `replyTo`；消息气泡显示引用块。
  - 分支成功后刷新 thread 列表并导航；删除成功后本地移除并刷新。
  - 更多：复制消息 ID / 文本（clipboard + fallback）。
- 验证：daemon 677 passed / 5 skipped；web 248 passed；`npm run check`；f080 Playwright 3/3（操作面板、引用回复、分支、多选删除）。
- 视觉：`docs/design/F080/`（isolated 3007：1440 操作面板/引用条/多选，390 底部 sheet）。
- 2026-12-04 post-close：消息操作改为 Clowder 式桌面 hover 工具条（6 图标：复制 ID/复制文本/引用回复/多选/分支/删除；图标 tooltip；删除弹窗确认），移动端保留底部 sheet。新增 `MessageHoverActions`、共享 clipboard helper；F060 历史消息 memo 通过 stable callback wrapper 保持不回归。验证：web 250/250、f080 e2e 4/4、typecheck/build；截图 `docs/design/F080/f080-hover-bar-1440.png`、`f080-hover-tooltip-1440.png`、`f080-hover-delete-modal-1440.png`。补充：贴顶消息上方空间不足时操作条翻转到气泡内顶部，f080 e2e 增至 5/5（含贴顶回归）。3005 实机验收（bootSequence 153、revision `5fedbba83`）：贴顶工具条翻转可见、hover/tooltip、删除弹窗取消、移动端 sheet；截图 `docs/design/F080/f080-live-3005-hover-top-fixed-1440.png`、`f080-live-3005-hover-tooltip-1440.png`、`f080-live-3005-delete-modal-1440.png`、`f080-live-3005-hover-mobile-390.png`。
- 2026-12-04 post-close #2（operator 反馈）：多选动作对齐 Clowder —— 文档（Markdown）、文本（TXT）、长图（PNG）、转发、取消；导出为客户端生成下载，转发弹窗选择目标 thread 后按格式化消息发送。hover 工具条从气泡右上方移到消息 meta 内联槽位（agent 在时间后、user 在 meta 左侧），消息间距 12px → 28px，工具条背景提高到 96% 不透明。验证：web 254/254、f080 e2e 5/5（含文本导出、长图 PNG 校验、转发选择器、贴顶翻转）、typecheck/build。PR #375 merged `468094b5b`；砚砚 approve；CI 5/5。3005 实机（bootSequence 155、revision `468094b5b`）：agent 时间后内联、user meta 左侧、间距实测 28px、背景 `0.96`、文本/长图下载、转发弹窗，console 0 error；截图 `docs/design/F080/f080-live-3005-hover-agent-inline-1440.png`、`f080-live-3005-hover-user-inline-1440.png`、`f080-live-3005-selection-bar-1440.png`、`f080-live-3005-forward-dialog-1440.png`、`f080-live-3005-long-image.png`。
- 2026-12-04 post-close #3（operator 反馈）：手机 sheet 去掉「更多」，6 个动作全部展开、横向滑动；hover 工具条上移 10px 不再压气泡、背景改为透明；转发支持 thread 搜索并选择单个接收 agent。验证：web 254/254、f080 e2e 5/5（含搜索 thread、选择 agent、贴顶可见性）、typecheck/build。
- 2026-12-05 post-close #4（live 收尾）：PR #377 merged `91662a9cd`；砚砚 approve；CI 5/5。3005 实机（bootSequence 157、revision `91662a9cd`）：手机 sheet 无「更多」、6 动作每行 3 个；hover 工具条背景 transparent、保留可见边框、底部不超过气泡顶部；转发搜索 thread + 选择单个接收 agent；console 0 error。截图 `docs/design/F080/f080-live-3005-hover-raised-1440.png`、`f080-live-3005-mobile-sheet-all-390.png`、`f080-live-3005-mobile-sheet-scrolled-390.png`、`f080-live-3005-forward-search-1440.png`、`f080-live-3005-forward-agent-1440.png`。
- 2026-12-05 post-close #5（operator 反馈）：PR #379 merged `27e495a22` 恢复透明工具条的可见边框；PR #380 merged `c2162befd` 手机动作改 3 列两行（未来更多动作纵向滚动）；砚砚 approve，CI 全绿。3005 实机（bootSequence 159、revision `c2162befd`）：computed border `1px` + background `rgba(0,0,0,0)`；手机 6 动作 3+3 行对齐；console 0 error。截图 `docs/design/F080/f080-live-3005-hover-border-1440.png`、`f080-live-3005-mobile-3col-390.png`。

## 验收证据

- 交付：PR #369 merged `0145c611b5d7ba2fb8945eea542cb5949b642acf`；reviewed HEAD
  `2bc16d0b2b46564af0f01ebe63146272330136c2`；砚砚 approve；CI 5/5
  （e2e-browser 首轮命中 F079 断言竞态，修复后全绿）。
- Post-close：PR #370 merged `b3b9a721ecaa26e219f2374d41e249558eb84e68`；修复空文本
  agent response 在操作面板/引用块中被误标为「图片消息」的 fallback；砚砚 approve。
- Runtime：3005/3014 部署 `b3b9a721e`，bootSequence 150；health 双绿、write path ok。
- 实机（3005）：
  - `F080 实机验收` thread（`thread:f4ded21c-af06-47ca-b2b9-17f8d647a169`）发送
    `@agentA 只回复：收到`，Agent A 回复「收到，引用回复测试已看到。我在线，可以继续验收测试。」
  - 引用回复写入 `replyTo` 并显示引用块；
  - 从第一条消息创建 `F080 实机验收 · 分支`，历史消息复制成功；
  - 在分支 thread 删除复制消息后剩余消息数 = 0；
  - 操作面板 1440/390、引用条、多选栏均实拍。
- 截图：`docs/design/F080/f080-live-3005-actions-1440.png`、
  `f080-live-3005-reply-composer-1440.png`、`f080-live-3005-reply-quote-1440.png`、
  `f080-live-3005-branch-1440.png`、`f080-live-3005-branch-actions-1440.png`、
  `f080-live-3005-after-delete-1440.png`、`f080-live-3005-actions-390.png`。

## v2（deferred）

- 朗读（TTS）按 operator 指示暂不做。
- 删除消息的附件文件与 retired queue row orphan 清理。
- 分支复制只保留正文/作者/replyTo/附件，rich blocks/toolEvents 不复制；最多 2000 条。
- 消息操作目前只挂在普通消息行；cross-post / private A2A / multi-mention 特殊卡片未接入。
