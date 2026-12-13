---
feature_ids: [superagentteam/F062]
related_features: [superagentteam/F037, superagentteam/F064]
title: "F062 登出/401 后清空 chat 缓存 — 真实浏览器验证"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "verification-harness"
map_delta: "none"
---

# F062 session cache purge — U 层验证

## 范围

复现 review follow-up `0001795951068046-002211-f30052d8`：IndexedDB 明文消息
快照在 session 失效后仍保留。修复为 `createChatStore.clearSession()` 同时清空
内存 thread cache 与 IDB；session store 的 401/`markUnauthenticated` 路径统一
接线；`sessionActive` 闸门阻止失效后的在途 fetch 或卸载 reset 回写。

## 隔离环境

- worktree：`/home/ming/agent/codeteam-f037`，HEAD `d95f37f6a`
- data：`/home/ming/.superagentteam-f037-e2e/data`（F037/E2E 测试数据）
- web `3007` / daemon `3016`，`SUPERAGENTTEAM_WEB_MODE=preview`
- `SUPERAGENTTEAM_DEV_AUTO_LOGIN=0`；用 `auth console-link` 建立真实浏览器 session
- 浏览器 origin：`http://localhost:3007`

## 步骤与结果

1. console-link 登录后打开 `thread:3fa4884a-0931-4664-87aa-776eedb9e166`
   （F052 Markdown preview），等待 1.2s。
   IndexedDB `superagentteam-offline / thread-messages`：`count=1`，
   key `thread:3fa4884a-0931-4664-87aa-776eedb9e166`。
2. `runtime end` + `runtime start`（同一 data/ports，`DEV_AUTO_LOGIN=0`）：
   daemon 内存 session 失效；浏览器保留旧 cookie。
3. 重载页面，等待 2.5s：
   - URL 变为 `http://localhost:3007/relogin`，页面显示“需要重新连接”。
   - IndexedDB 同一 store：`count=0`，keys `[]`——快照已清空，且等待窗口内
     没有被卸载 reset 或在途 fetch 回写。

截图：`docs/design/F062/f062-session-purge-relogin.png`

## 代码与单元回归

- `packages/superagentteam-web/test/chat-store-cache.test.ts`：purge + 跨 reset
  的在途 fetch 不写回。
- `packages/superagentteam-web/test/session-store.test.ts`：load/probe/
  `markUnauthenticated` 均触发 cleanup hook。
- web 37 files / 182 tests；typecheck；build。

## 交付

- PR #308 merged `8e2c08ae4`；砚砚 approve @ `79f1b6822`；CI 5/5。
- runtime 3005 web bundle 已热更新到该合并点（daemon 无变更，未重启；
  runtime-state head 仍为上次启动点 `5f62df883`）。

## 结论

U 层真实浏览器验证通过：session 失效后 IDB 消息快照从 1 → 0，内存缓存与回写
闸门由单元回归覆盖。

[宪宪/deepseek-flash🐾]
