---
title: "F062 报告：Thread cache & reading position"
doc_kind: report
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F062-thread-cache-reading-position.md"
commit: "5a1fd5c8e"
---

# F062：Thread cache & reading position

## 实现

- **内存缓存**：`createChatStore` 内 `Map<threadId, {messages, hasMore,
  followingLatest, updatedAt}>`，上限 10；切走/`reset()` 前快照当前 thread；
  切回缓存命中时同步恢复 `status=ready`，不经过空列表。
- **revalidate 策略**：缓存命中且 `followingLatest=true` 时后台 `fetchLatest`；
  滚在历史里（`followingLatest=false`）不强制拉回最新；API 失败保留本地数据并
  标记 `offlineSnapshot`。
- **IndexedDB**：`domains/chat/offline-store.ts`，DB `superagentteam-offline` v1，
  `thread-messages` keyPath `threadId`；最多 50 条/thread、10 个 thread；
  过滤 `lifecycle.status=processing` 的占位；F5 先渲染快照，API 成功后覆盖并
  清除离线标记。
- **固定“到最新”**：`MessageList` 外层 `.st-message-shell` + 绝对定位
  `.st-latest-fab`（`aria-label="到最新"`），滚离底部或 `followingLatest=false`
  时出现；点击复用 `scrollToLatest()` 的 resume 逻辑。
- **离线标记**：`.st-offline-note` 固定在消息滚动区上方，滚在历史里也可见。

## 单元验证

- `web full` **37 files / 174 tests** + typecheck + vite build 通过。
- `chat-store-cache.test.ts`：缓存命中同步恢复、scrolled-up 不强制刷新、
  IDB 快照先渲染、API 失败保留快照、切走前写 offline store、F5 snapshot 不拉回最新。
- `message-list.test.tsx`：滚离底部出现固定按钮、`followingLatest=false` 出现、
  点击调用 `onResumeLatest`、底部隐藏、离线快照提示。

## 真实浏览器验证

隔离栈：worktree `/home/ming/agent/codeteam-f037`，test ports `3007/3016`，
data `/tmp/f062-e2e.5mQ1yT`（F037 数据副本），web source 为 commit `5a1fd5c8e`。

### 1. 二次进入缓存

- thread `F037 Hub E2E Renamed`，37 条消息；Playwright route 把
  `/api/messages` 延迟 1500ms。
- 从 Threads 切回 thread：**83ms** 恢复 37 条消息；`scrollTop=800` 保持；
  无离线标记（内存缓存，后台 revalidate）。

### 2. F5 冷启动 IDB

- 同 thread，API 延迟 1500ms 后 reload。
- **245ms** 渲染 37 条快照；显示 `本地快照`；滚动位置恢复到 4588（底部）。
- API 成功后离线标记消失，消息保持 37 条。
- 截图：`docs/design/F062/f062-cold-snapshot-1440.png`。

### 3. 固定“到最新”

- 1440×900：滚到 `scrollTop=600`，按钮出现，`right=1398 < 1440`；
  点击后 `scrollTop=max`，按钮消失。
- 390×844：按钮出现，`right=364 < 390`，`scrollWidth=390` 无横向滚动。
- 截图：`docs/design/F062/f062-thread-1440-scrolled.png`、
  `docs/design/F062/f062-thread-390-scrolled.png`。

## 边界与已知限制

- 滚动位置仍用现有 per-thread `sessionStorage` 像素值，不是消息锚点；内容高度
  变化可能有少量漂移（F062 v2 候选）。
- IDB 只保留最近 50 条/10 个 thread；更早历史仍由 `loadOlder()` 按需拉取。
- 不做 Markdown AST/解析结果缓存；F060/#297 的 memo 已覆盖 mounted re-render。
- 尚未接登出清理（`chatOfflineStore.clear()` 已预留）；follow-up task
  `0001795951068046-002211-f30052d8`。
- 多标签页同 thread 写 IDB 为 last-writer-wins；单 operator 本地实例接受。

## 合入与部署

- PR #298 merged `95eefaac6`；reviewed HEAD `5e7889ff7`；砚砚 approve，无 P1/P2；
  CI 5/5。
- runtime web 已热更新到 `95eefaac6`：`offline-store.ts` 含
  `superagentteam-offline`，`MessageList` 含 `st-latest-fab`，thread 页 200。
- 本次无 daemon 代码变更，未重启 3005/3014。

## 后续修复：刷新落点与按钮样式

- **现象**：刷新后进入 thread，有时在最新，有时不在。
- **根因**：sessionStorage 只存裸 `scrollTop`；IDB/API 内容高度变化后，原本
  “在底部”的像素可能不再等于最新，effect 会把它当 offset。
- **修复**：存 `{top, atBottom}`；bottom 锚点强制滚到
  `scrollHeight - clientHeight`，offset 锚点恢复原 top；旧裸数字按 offset 兼容。
- **样式**：`.st-latest-fab` 背景与阴影改为透明，仅保留边框/文字。
- **回归**：`message-list.test.tsx` 覆盖 bottom/offset remount；web
  **37 files / 177 tests** + typecheck/build。

### Race hotfix：ResizeObserver / 后续消息更新

- 第一版 offset 锚点上线后，真实 F5 仍偶发回到最新：恢复 offset 后，
  ResizeObserver 或后续 messages 更新在 `pinned` state 尚未提交时看到
  stale `pinned=true`，把页面拉到底并覆盖锚点。
- 修复：所有自动到底/保存路径要求
  `positionedThread === current thread`；effect 使用 `pinnedRef.current`
  而不是 render 里的 stale `pinned`；移除 render 顶部的 ref 同步。
- 真实浏览器复验：offset 500 → reload 后仍 500（FAB 可见、背景
  `rgba(0, 0, 0, 0)`、shadow `none`）；bottom 锚点 → reload 后仍在
  `scrollHeight - clientHeight`（FAB 隐藏）。
- 回归：`message-list.test.tsx` 新增“新消息到达不把 offset 跳到底”；web
  **37 files / 178 tests** + typecheck/build。

### 合入与线上复验

- PR #305 merged `bf0c92c12`（bottom/offset 锚点 + 透明 FAB）；
  PR #306 merged `5f62df883`（ResizeObserver/stale pinned race）。
- runtime 3005 preview 已部署到 `5f62df883`；health/revision 一致。
- 线上隧道（清 IDB/sessionStorage 后）：
  - offset 500 → F5 → **top 500**、FAB 可见、背景 `rgba(0, 0, 0, 0)`、
    shadow `none`；
  - bottom → F5 → **top 13160 / max 13160**、FAB 隐藏；
  - 390 视口 `scrollWidth=390`，FAB 背景透明。
- 截图：`docs/design/F062/f062-transparent-fab-1440.png`、
  `f062-transparent-fab-390.png`。

## E2E 归属

- B: n/a — 纯 web/IndexedDB，无 daemon/DDL。
- U: required — 以上真实 Hub 浏览器证据。
- P: n/a — 不涉及模型/provider 成功路径。

[宪宪/deepseek-flash🐾]
