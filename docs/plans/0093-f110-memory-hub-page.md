---
title: "F110 implementation plan — Memory Hub 页面（只读证据记忆浏览）"
doc_kind: plan
status: done
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F110
related_features: [superagentteam/F110, superagentteam/F109, superagentteam/F020, superagentteam/F027]
---

# F110 implementation plan

来源：`docs/features/F110-memory-hub-page.md`；设计稿 `docs/design/F110/memory-hub-design.md`。
operator 2026-12-21「可以，开工」通过 Design Gate（默认全按推荐：只读 + CLI 提示、索引状态
独立 tab、文件详情面板、结果行显示 FTS/score）。

## 1. 目标与范围

- 启用 Hub 预留的 `Memory` 入口 → `/memory` standalone 页（与 Tasks/Custody/Schedule 同壳）。
- 证据检索：覆盖度条、搜索（scope / kind）、最近更新、结果列表、详情检查器（≤8KB 正文、
  provenance、脱敏/截断、stale、drill-down 跳 thread）。
- 索引状态：计数卡、索引概览、最近 5 次运行、最新 run 错误（≤20）、三源说明 + CLI 重建命令。
- 4 个只读 `GET /api/memory/status|search|recent|items`，复用 F109 `MemoryToolService`。
- 不做：任何写面 / retain / 重建按钮、graph / embeddings / collections / 个人记忆。

## 2. 关键契约

- API 全部 GET + browser session；owner 取 session，不接受客户端 userId/ownerId；
  message/session 结果按 `thread.createdBy = userId` 过滤；跨 owner/删除 → 404 `not_found`；
  缺库 → 200 + 空结果 + `coverage.reasons=["memory_db_absent"]`（status 返回 `available:false`）。
- F109 只增不改的 additive 字段：`MemorySearchHit.updatedAt`（结果行时间）、
  `MemoryReadItem.provenanceTier`（详情可信层级）——A2A 工具输出同步多这两个字段，不破坏既有契约。
- Web 状态：`domains/memory`（api / labels / store）；URL 深链 `?tab=&q=&scope=&kind=&anchor=`。

## 3. 工作单元

| W | 内容 | 出口 |
|---|---|---|
| W1 | shared `types/memory.ts`；daemon `memory/status.ts` + `api/routes/memory.ts` + `browser.ts` 注册 | 4 路由 + owner/absent/非法输入 |
| W2 | web `domains/memory/*` + `components/memory/*` + `app/MemoryPage.tsx` + 路由/NavRail/移动端导航 + `pane=sessions` | 页面可用、深链 |
| W3 | 空态 / 降级 / stale / 错误 + 390 / 深色 + typography 守卫 | 响应式验收 |
| W4 | e2e `f110-memory-hub.spec.ts` + 截图 + closeout docs | 1440/390/深色截图、CI |

## 4. 验证

- daemon：`test/f110-memory-api.test.ts`（status / search / recent / items / 404 / 400 / absent / 无写路由）；
  f109 四套回归。
- web：`test/memory-page.test.tsx`（覆盖度、recent、搜索、详情跳转、空态、索引状态、NavRail link）、
  `typography-standard.test.ts` 增 `.st-memory` 字号守卫。
- e2e：`e2e/tests/f110-memory-hub.spec.ts`（1440 检索+详情+状态、深色、390 无横向溢出、absent）。
- 门禁：daemon/web build、`tsc --noEmit`、biome、doc-index、ts-imports、daemon-layout、legacy-boundary。

## 5. 回滚

- revert 本 PR 即可：无 migration、无 control DB 变更、无 memory.db schema 变更；页面与路由为纯新增。

## 6. Outcome

- 实现完成：W1–W4 已落；daemon 全量 162 files / 1068 tests；web 全量 66 files / 392 tests；e2e
  `f110-memory-hub` 3 tests；证据见 `docs/features/F110-memory-hub-page.md` §13。
- PR #575 merged `0f7260ae6`（reviewed exact HEAD `c9504a665`，砚砚 approve 无 P1/P2；CI 7/7）；
  post-merge push CI `50792943093` success；runtime 已部署 `0f7260ae6`（bootSequence 288）。
