---
feature: F062
status: active
created: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
---

# Plan 0060: F062 thread cache & reading position

## 目标

对齐 Clowder 的 thread 切换体验：内存缓存即时恢复、IndexedDB 冷启动快照、
固定右下角“到最新”，同时保持 API 为权威真相。

## 切片

### S1 · chat store per-thread cache

- `createChatStore` 内维护 `Map<threadId, {messages, hasMore, followingLatest, updatedAt}>`，
  上限 10；切换/`reset()` 时快照当前 thread。
- `loadLatest(threadId)`：命中缓存立即 set `status=ready` 并返回；后台
  `fetchLatest` 仅在 `followingLatest=true` 时 revalidate。
- `fetchLatest` 成功：按 message id 保留未变化对象引用，更新缓存 + IDB。
- `reset()`：先快照当前 thread，再清空 flat view。
- 新增 `offlineSnapshot` 状态；API 成功清除，失败且仍有本地数据时置 true。

### S2 · IndexedDB snapshot

- `domains/chat/offline-store.ts`：DB `superagentteam-offline` v1，
  store `thread-messages` keyPath `threadId`。
- 保存：过滤 `lifecycle.status === "processing"`，保留最近 50 条；最多 10 个 thread
  （按 updatedAt LRU 删除）。
- 读取：返回 `{messages, hasMore, updatedAt}`；无 IndexedDB 时 no-op/null。
- `ChatStoreDeps` 注入 `offline`，测试用 fake；默认接真实 IDB。
- `MessageList` 顶部显示“本地快照 · 正在同步…”（`offlineSnapshot`）。

### S3 · 固定“到最新”

- `MessageList` 外层加 `.st-message-shell`（relative/flex），滚动容器保持原布局。
- `showLatest` 时渲染 `.st-latest-fab`（absolute right/bottom，`aria-label="到最新"`）；
  点击 `scrollToLatest()` 复用现有 resume 逻辑。
- 移除消息流末尾的重复按钮，保留空 sentinel；CSS 适配 1440/390，不遮 composer。

### S4 · 验证

- store 单测：缓存命中即时 ready、切换恢复、followingLatest=false 不强制刷新、
  IDB snapshot 先渲染、API 成功覆盖、失败保留快照。
- MessageList 单测：滚动离开底部出现按钮、点击调用 resume、底部隐藏。
- 浏览器 E2E：首次/二次进入请求数与渲染、F5 冷启动快照、滚历史按钮、1440/390。
- 证据：命令、HEAD、隔离坐标、截图；F061 guard 写 `E2E-U`。

## 边界

- 不改 backend/DDL；只消费现有 `/api/messages`。
- 不做 parsed Markdown AST 缓存；F060/#297 的 memo 已覆盖 mounted re-render。
- 不做消息锚点滚动（v2 视漂移情况）。

[宪宪/deepseek-flash🐾]
