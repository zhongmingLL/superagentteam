---
feature_ids: [superagentteam/F062]
related_features: [superagentteam/F020, superagentteam/F021, superagentteam/F022, superagentteam/F052, superagentteam/F060, superagentteam/F061]
title: "F062: Thread cache & reading position — 二次进入瞬间恢复、冷启动快照、固定到最新"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "hub-thread-surface"
map_delta: "none"
source_decision: "operator 2026-11-29: F062 per-thread 内存缓存 + IndexedDB + 固定“到最新” + 滚动翻看历史时右下提供“到最新”按钮，建议多参考 clowder"
---

# F062: Thread cache & reading position

## Why

SAT 当前每次进入 thread 都会清空 chat store 并重新请求 50 条消息；二次进入没有
缓存，F5 冷启动也没有本地快照，Markdown 与滚动位置都要重新建立。Clowder 用
per-thread `threadStates` + IndexedDB + 固定的“到最新”按钮解决了这三件事：
二次进入瞬间恢复、冷启动先渲染快照再 revalidate、滚在历史里时右下角始终有返回
最新的入口。SAT 需要对齐这套用户可感知行为。

## 用户结果

- 同一 session 内切走再切回 thread，消息立即出现，不再白屏/loading 闪烁。
- F5 / 新标签冷启动时，先用本地快照渲染上次窗口与滚动位置，再由 API 覆盖为权威数据。
- 滚在历史里时，右下角始终有“到最新”按钮；点击回到最新并恢复跟随。
- API 失败/离线时，可读本地快照，但 UI 明确标记“本地快照/离线”，不假装最新。

## 验收标准

- [x] AC-1：per-thread 内存缓存（最多 10 个 thread）；切回已访问 thread 立即恢复
      messages/hasMore/followingLatest，不经过空列表状态。
- [x] AC-2：缓存命中且 `followingLatest=true` 时后台 revalidate；`followingLatest=false`
      时保留当前窗口，不强制拉回最新；API 失败保留缓存并显示本地快照标记。
- [x] AC-3：IndexedDB 快照（最多 50 条/thread、10 个 thread；不持久化 processing
      占位）；F5 冷启动先渲染快照，API 成功后原子覆盖并清除离线标记。
- [x] AC-4：固定右下角“到最新”按钮（`aria-label="到最新"`）在滚离底部或
      `followingLatest=false` 时出现；点击调用 `resumeLatest()` 并滚到底；1440/390 可用。
- [x] AC-5：原有 per-thread 滚动位置恢复保持；固定按钮不遮挡 composer/消息内容。
- [x] AC-6：store 缓存/IDB、MessageList 按钮、真实 Hub 二次进入/F5 冷启动均有证据；
      缓存关键路径有 RED→GREEN 回归。

## AC-E2E

- B: n/a — 纯 Hub 前端状态与本地存储，无 daemon/DDL 变更。
- U: required — 真实 Hub：二次进入、F5 冷启动、滚历史时按钮、1440/390 截图。
- P: n/a — 不涉及模型/provider 成功路径。

## 非目标

- 后端消息搜索、全量消息镜像、虚拟滚动/窗口化。
- 本地存储加密/多用户隔离协议；只做同源浏览器本地快照，沿用现有 session 边界。
- 消息锚点级滚动精确定位（v1 用 bottom/offset 锚点；具体消息 anchor 留 v2）。

## 风险

- **陈旧快照**：必须 API 权威覆盖，并有本地/离线标记；不把快照当最新。
- **本地数据**：消息含用户内容，IDB 仅存最近窗口；需要登出清理/容量上限。
- **重复请求**：缓存命中后仍可能后台 revalidate；以 UI 即时为先，避免阻塞。
- **滚动漂移**：已用 `{top, atBottom}` 锚点保证“之前在最底部”刷新后仍回最新；
  offset 内部的具体消息 anchor 仍留 v2。
- **登出清理已接线**：401/`markUnauthenticated` 会调用 `clearSession()`，同时清空
  chat 内存 thread cache 与 IDB 快照；`sessionActive` 闸门阻止 session 失效后
  的 in-flight fetch 或卸载 reset 再把消息写回。
- **多标签页竞争**：同一 thread 的两个 tab 均写 IDB，last-writer-wins；
  单 operator 本地实例接受，记录为 known limitation。

## 证据

- 报告：`docs/reports/2026-11-29-f062-thread-cache-reading-position.md`
- commit `5a1fd5c8e`；web **37 files / 174 tests** + typecheck/build
- PR #298 merged `95eefaac6`；砚砚 approve @ `5e7889ff7`；CI 5/5；
  runtime web 已热更新到 `95eefaac6`
- PR #302 merged `b12ce02ff`：同 thread 并发 latest fetch 共享 in-flight
  promise；首条 thread 的 `/api/messages` 从 3 次降到 1 次
- 后续修复：刷新后有时不在最新 → sessionStorage 从裸 `scrollTop` 改为
  `{top, atBottom}` 锚点；bottom 锚点强制回最新，offset 保持原位置。
  同时固定“到最新”按钮背景改为透明。回归 `message-list.test.tsx`。
- Race hotfix：恢复 offset 后 ResizeObserver/后续 messages 更新在 pinned
  state 提交前把页面拉到底；所有自动到底路径加
  `positionedThread === current thread` 闸门，effect 改用 `pinnedRef`。
  浏览器复验 offset 500 跨 F5 保持、bottom 仍回最新。
- 登出清理：`createChatStore.clearSession()` 清空内存 thread cache + IDB；
  session store 的 401/`markUnauthenticated` 路径统一接线；回归
  `chat-store-cache.test.ts`（含 in-flight fetch 跨 reset 竞态）+
  `session-store.test.ts`；真实浏览器复验 IDB `count 1 → 0` 后进入 `/relogin`，
  见 `docs/reports/2026-11-29-f062-session-cache-purge.md` 与
  `docs/design/F062/f062-session-purge-relogin.png`。
- PR #305 merged `bf0c92c12`、PR #306 merged `5f62df883`；runtime 3005
  preview 已到 `5f62df883`；线上 offset/bottom F5 复验通过；透明 FAB 截图
  `docs/design/F062/f062-transparent-fab-{1440,390}.png`。
- PR #308 merged `8e2c08ae4`：session 401 清理内存 thread cache + IDB；runtime
  3005 web bundle 已热更新到该合并点（daemon 无变更，未重启；runtime-state
  head 仍为上次启动点 `5f62df883`）。
- 真实 Hub：二次进入 83ms（API 延迟 1500ms）、F5 冷启动 245ms、滚动位置恢复、
  固定按钮 1440/390；截图 `docs/design/F062/`
- 测试：`chat-store-cache.test.ts`、`message-list.test.tsx`

[宪宪/deepseek-flash🐾]
