---
feature_ids: [superagentteam/F132]
related_features: [superagentteam/F016c, superagentteam/F053, superagentteam/F131, superagentteam/F111]
topics: [performance, messages-api, compression, lazy-detail, hub]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-30
updated: 2026-12-30
source_decision: "operator 2026-12-30：SuperFinaceTeam 开发 thread 经内网穿透进入加载 3 秒以上，分析并做性能优化。"
---

# F132: Thread 打开性能优化 — 消息列表响应压缩 + lean 视图 + 按需加载详情

> **Status: implemented — PR #653 merged `5b054050`（reviewed exact HEAD `2177a1e6`，砚砚
> approve；PR CI run `52684219244` 7/7 绿；post-merge CI run `52684811882` 7/7 绿）；runtime 部署
> `5b054050`（bootSequence 353，health ready）。** 2026-12-30 立项。关联：F016c（messages API）、
> F053（live/draft）、F131（trajectory 全历史分页）、F111（observability）。

## Why / 实测瓶颈

目标 thread `thread:5b31fd4bd77066ece8aa6da3ad6f7692`（SuperFinaceTeam 开发，415 条消息）经内网穿透打开 3 秒+。实测：

- `GET /api/messages?threadId=…&limit=50` 响应 **4.66 MB**（本地 73ms）；无 `content-encoding`（`sendJson` 不压缩）。
- 字节构成（最近 50 条）：`toolEvents` **3.53MB**（result 2.96MB / args 0.51MB / meta 0.06MB）、`thinking` **0.88MB**、`content` 0.15MB。
- 前端默认折叠 thinking（72 字预览）与工具列表（只显示「N 次工具调用 · 时长」摘要）；完整 thinking / 工具参数与结果只在用户展开时可见。
- 其余打开 thread 的请求很小（thread 2KB / tasks 53KB / approvals 8KB）；web 静态资源 ~1.3MB（一次性、可缓存）。
- 压缩潜力实测（同一 4.66MB JSON）：gzip 934KB，brotli(q5) 462KB（各 ~45ms）。

## What

### 1. daemon：JSON 响应压缩（br / gzip）

- `sendJson`（`packages/superagentteam-daemon/src/api/http.ts`）读 `response.req.headers["accept-encoding"]`：
  - 客户端接受 `br` → brotli，否则 `gzip`；payload ≥ 1KB 才压缩；响应头 `content-encoding` + `vary: Accept-Encoding` + `content-length`。
  - 已有 `content-encoding` 的响应不二次压缩；`HEAD`/无 body 不受影响。
  - 异步压缩（zlib 回调），不阻塞事件循环。

### 2. daemon：消息列表 lean 视图 + 单条详情

- `GET /api/messages?threadId&limit&before&lean=1`（opt-in；默认响应形状不变）：
  - `thinking` 截断为预览（`THINKING_PREVIEW_CHARS = 200`），截断时 `thinkingTruncated: true`；
  - `toolEvents` 去掉 `args`/`result`（保留 `toolCallId/name/status/at/endedAt/isError`），有省略时 `toolsTruncated: true`。
- 新增 `GET /api/messages/:id`：返回 `{ message: MessageView }`（完整 thinking / toolEvents）；鉴权/归属同列表（非本 thread owner → 403，不存在 → 404）。

### 3. web：列表走 lean + 展开时按需拉详情

- `chat-store` 拉消息（首屏 + 加载更早）带 `lean: true`；`messageApi.detail(id)` 调 `GET /api/messages/:id`。
- `MessageExecutionRecord` 展开 Thinking 或工具面板时，如该消息为 truncated，调用 `onLoadDetail` → 拉详情并替换本地消息的完整字段；失败不阻塞（继续显示已有预览/元数据）。

## AC

- [x] AC-1：`sendJson` 在客户端支持 br/gzip 且 payload ≥1KB 时压缩（br 优先），设置 `content-encoding` / `vary` / `content-length`；不支持或小 payload 保持原样。
- [x] AC-2：`GET /api/messages?lean=1` 返回截断 thinking（≤200 + `thinkingTruncated`）与 toolEvents 元数据（无 args/result + `toolsTruncated`）；无 lean 时响应与现状一致。
- [x] AC-3：`GET /api/messages/:id` 返回完整单条消息（含 thinking/toolEvents）；非 owner → 403 / 不存在 → 404。
- [x] AC-4：web 列表请求带 lean；展开 Thinking / 工具面板触发详情加载并显示完整内容（失败不阻塞）。
- [x] AC-5：实测同一 thread `limit=50`：raw 4.66MB → lean ~0.45MB → br 压缩 ~0.1MB 量级（记录实际数字）。
- [x] AC-6：daemon/web targeted 测试 + 全量回归 + `npm run check` + `build:offline` 绿；非作者 exact-HEAD review 通过。

## Evidence（实现期实测，2026-12-30）

- 同一 thread `GET /api/messages?limit=50` 实测体积：
  - 现状（全量 raw）：**4,663,082 B**
  - lean raw（thinking ≤200 字符 + toolEvents 去 args/result）：**335,024 B**（~14x）
  - lean + gzip(6)：**65,982 B**；lean + brotli(q5)：**54,407 B**（**~86x**）
- daemon 测试：`test/f132-thread-load-perf.test.ts` 4 tests（encoding 选择 / lean 截断与详情还原 / 归属 403+404 / gzip+br 压缩与阈值）；`api-messages` + CLI 相关 7 文件 44/44 通过。
- web 测试：`test/f132-thread-load-perf.test.tsx` 4 tests（lean 请求 / 懒加载详情 / 无截断跳过+失败降级 / 展开触发）；web 全量 75 文件 451/451 通过。
- 回归捕获：首版 `ThreadPage` 内联 `onLoadMessageDetail` 破坏 `MessageRow` memo（`thread-page-live-stream-isolation` 测试抓到）→ 改 `useCallback` 稳定引用后通过。
- `node scripts/biome-check.mjs`：改动文件均过（全仓仅剩 5 个既有无关文件报错）。
- **部署后实测（runtime `5b054050`，boot 353，同一 thread `limit=50`）**：
  - identity 全量 4,663,082 B（83ms）；gzip 全量 933,621 B；br 全量 461,585 B；
  - **lean + br 54,229 B（29ms）**；lean identity 327,998 B；
  - 经 3005 vite preview 代理：`Content-Encoding: br` + `Vary: Accept-Encoding` 透传成功（54,229 B）。
  - 真实数据：lean 50 条中 17 条 truncated（thinking 201 字符；toolEvents 仅 `toolCallId/name/status/at/endedAt/isError`）；`GET /api/messages/:id` 还原 thinking 106,992 字符 + args/result。

## AC-E2E (0021)

- B: `packages/superagentteam-daemon/test/f132-thread-load-perf.test.ts`
- U: `packages/superagentteam-web/test/f132-thread-load-perf.test.tsx`
- P: n/a（无新页面；现有 Hub thread 页加载优化）

## Non-goals / Risks

- 不改消息存储 schema、不改分页语义（limit/before 不变）；不新增 migration。
- 不做 WebSocket/SSE 协议改造。
- 压缩只对 `sendJson` JSON 响应生效；静态资源由 vite preview 服务，不在本 feature 范围。
