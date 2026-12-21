---
feature_ids: [superagentteam/F110]
related_features: [superagentteam/F109, superagentteam/F020, superagentteam/F027, superagentteam/F065, superagentteam/F095]
topics: [memory, hub, ui, evidence, read-only, drill-down, typography]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21：hub 上预留 memory 页面，memory 前端页面设计下"
---

# F110: Memory Hub 页面 — 只读证据记忆浏览（覆盖度 / 检索 / drill-down / 索引健康）

> **Status: implemented — operator 2026-12-21「可以，开工」通过 Design Gate（默认全按推荐）；
> PR #575 merged `0f7260ae6`（reviewed exact HEAD `c9504a665`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；
> CI 7/7 run `50792203001`）；post-merge push CI `50792943093` success；runtime 已部署 `0f7260ae6`
> （bootSequence 288，health ready，web 200，`/api/threads` 200，`--check-write` ok；真机 memory API
> smoke：status / search / recent / items 全通，evidence 867 / file 440 / message 426 / session 1）。
> 实施计划：`docs/plans/0093-f110-memory-hub-page.md`。** 依赖 F109（memory.db v2 三源索引 +
> `search_evidence` / `memory_read` / `list_recent`）。
> 视觉与交互设计：`docs/design/F110/memory-hub-design.md`；mock：`docs/design/F110/memory-hub-mock.html`；
> 截图：`memory-hub-1440.png`、`memory-hub-status-1440.png`、`memory-hub-dark-1440.png`、`memory-hub-390.png`。
> 代码基线：`origin/superagentteam-work` @ `2daaea451`。

## 0. 结论先行

1. **Memory 页是「证据索引的只读窗口」，不是第二套知识库。** 只回答三件事：索引里有什么
   （覆盖度/健康）、找一条证据（检索/最近）、这条证据的原文在哪里（drill-down）。
2. **真相源不变**：docs / thread messages / sealed sessions 是真相；`memory.db` 是可删可重建的
   派生索引。页面始终声明 `indexed scope only`；`not_indexed` 明确不等于「源不存在」。
3. **Hub 预留位已存在**：NavRail 里已有 disabled 的 `Memory` 项（F027 起，`Memory 页面尚未实现`）。
   本 feature 把它启用为真实路由 `/memory`（standalone 页面，与 Tasks / Custody / Schedule 同壳），
   不新造入口。
4. **v1 只读**：不提供 retain / 编辑 / 删除 / 重建按钮；重建仍走 CLI（页面给可复制命令）。
   不引入 graph / embeddings / collections / SOP namespace（F109.4 v2）。
5. **数据面复用 F109，不另写一套 SQL**：新增 4 个只读 `GET /api/memory/*`，直接包
   `MemoryToolService`（owner 隔离、出口脱敏、有界输出、诚实降级全部复用）。
6. **两个视图**：`证据检索`（默认；无 query 时显示最近更新）与 `索引状态`
   （覆盖度 / 运行 / 错误 / 刷新方式）。

## 1. Why

F109 v1 已交付：三源索引（docs / thread messages / sealed sessions）→ A2A 三工具
（`search_evidence` / `memory_read` / `list_recent`）→ T11 turn-context cues + eval。
但 operator 在 Hub 上看不到这份记忆：

- 不知道索引当前覆盖什么、是否新鲜、有没有降级/错误；
- 无法在页面上检索并读原文、看 provenance、跳回 thread message；
- `NavRail` 的 `Memory` 位从 F027 起一直 disabled（`title="Memory 页面尚未实现"`）。

本 feature 补 operator 面：**可看、可搜、可 drill-down、可看健康度**；不改 memory 数据面。

## 2. Current State / 现状基线

- `memory.db` v2：`evidence_items`（file / message / session）、`evidence_passages`、`evidence_fts`、
  `index_runs`、`index_errors`、`index_cursors`；`MemoryRecall.coverage()` 给出 indexStatus /
  stale / degraded / reasons / 三源计数。
- `MemoryToolService`（F109.2）：`searchEvidence` / `memoryRead` / `listRecent`，已包含 owner 过滤
  （message/session 按 `threadOwnerId = 调用者`）、删除不返回、出口脱敏、上限
  （search 20 / recent 50 / content 8KB）。
- daemon 自动增量刷新：boot + session seal（`MemoryRefreshService`），失败隔离。
- **没有** `/api/memory/*` HTTP 路由；Hub 无 memory domain、无页面；NavRail `Memory` 是 disabled button。
- 真实 runtime 状态（2026-12-21）：file 437 / message 426 / session 1；最近 run `status=degraded`
  （4 条 `secret_redacted` 跳过）——页面必须如实显示，不藏。

## 3. 范围

### In scope（v1）

- 启用 NavRail `Memory` → `/memory`（standalone，`isStandalone`）；路由与 active 态；
  ThreadSidebar 移动端导航里的 disabled Memory 同步启用。
- `证据检索` 视图：覆盖度条、搜索框、scope（全部/Docs/Threads/Sessions）、kind、最近更新、
  结果列表、详情检查器、原文 drill-down、stale/degraded/无命中/空索引/错误态。
- `索引状态` 视图：覆盖度概览、最近 run（≤5）、索引错误（类型/路径，无 secret 值）、三源说明、
  重建命令提示。
- 只读 API：`/api/memory/status|search|recent|items`。
- 1440 / 390、浅色 / 深色；遵守 `docs/design/typography.md`（≥10.5px，只用 token）。

### Out of scope（不做）

- 写面：retain / 编辑 / 删除 / 触发重建 / 修改索引配置。
- graph / embeddings / hybrid 模式选择器 / collections / library / Perspective / 跨项目。
- 个人记忆面（person / relationship / diary / taste / profile / cue plane / event memory）。
- 页面内文件查看器（Hub 无独立文件路由；file 详情在面板读 content + 复制路径）。
- 召回指标 / 反馈账本 / 生命周期统计。

## 4. 信息架构与行为

路由 `/memory`；状态可深链：

- `?tab=evidence|status`（默认 `evidence`）
- `?q=<query>&scope=all|docs|threads|sessions&kind=<kind>&anchor=<anchor>`

### 4.1 证据检索（默认）

1. **Header**：`Memory` + 副标题（evidence-first / indexed scope only）+ `刷新`。
2. **Coverage strip**：状态 pill + 三源计数（点 Docs / Threads / Sessions 切 scope）+ 最近索引时间；
   degraded/stale 时显示原因行与 `查看索引状态 →`。
3. **Toolbar**：搜索框（Enter 提交 / 清空回最近）、scope 分段、kind 下拉。
4. **列表**：
   - 有 query → `search` 结果；无 query → `recent` 最近更新（默认 20）。
   - 结果行：kind chip + title + snippet（≤300，2 行）+ 来源 / 更新时间 /
     match（`FTS` | `LEXICAL`）/ stale。
5. **详情**（≥1180px 右栏常驻；以下为抽屉 / 全屏 sheet）：
   - title、kind/status、anchor（可复制）、来源、更新时间、provenance tier、脱敏/截断标记、
     stale 原因；
   - 正文（≤8KB，pre-wrap）；
   - 行动：message → `打开 thread 消息`（`/thread/<threadId>?message=<messageId>`）；
     session → `打开 thread`（`/thread/<threadId>?pane=sessions`，实现时扩展现有 `pane` 解析）；
     file → `复制路径`（+ 面板内读 content）；所有类型 `复制 anchor`。
6. **空态**：无索引（`memory_db_absent`）、无命中、请求错误（可重试）；文案都声明
   `not_indexed ≠ 不存在`。

### 4.2 索引状态（`?tab=status`）

- **概览**：indexStatus、indexedAt、indexRunId、stale/degraded + reasons、workspace/collection。
- **计数卡**：evidence / file / message / session。
- **最近运行**（≤5）：status pill、mode、sourceKind、开始时间、耗时、source/skipped/errors。
- **索引错误**（最新 run ≤20）：errorKind、sourcePath、detail、时间；说明「只记录路径与类型，
  不记录 secret 值」。
- **覆盖范围 + 刷新方式**：三源说明；daemon 自动增量（boot + session seal）；
  CLI 全量重建命令（可复制）。

## 5. 只读 API 契约

全部 `GET`、browser session（cookie）鉴权、不需要 CSRF；**不接受客户端 userId/ownerId**；
owner 取 session；message/session 结果限定 `thread.createdBy = session.userId`；
删除 thread/message 不返回；出口脱敏与上限沿用 F109。所有响应 `cache-control: no-store`。

| Endpoint | 输入 | 响应 | 复用 |
|---|---|---|---|
| `GET /api/memory/status` | — | `MemoryStatusResult` | 新查询 + `MemoryRecall.coverage()` |
| `GET /api/memory/search` | `q`（1–2000）、`scope`、`kind`（可重复）、`limit`（1–20，默认 8） | `MemorySearchResult` | `MemoryToolService.searchEvidence` |
| `GET /api/memory/recent` | `scope`、`since`（ISO 或 `24h`/`7d`）、`kind`、`limit`（1–50，默认 20） | `MemoryRecentResult` | `MemoryToolService.listRecent` |
| `GET /api/memory/items` | `anchor`（≤300 字符，`file:` / `message:` / `session:`） | `MemoryReadResult` | `MemoryToolService.memoryRead` |

### 5.1 `MemoryStatusResult`

```ts
interface MemoryStatusResult {
  available: boolean;                 // memory.db 可打开
  reason: "memory_db_absent" | null;
  coverage: Coverage;                 // F109 契约原样
  runs: IndexRunSummary[];            // 最近 5，startedAt desc
  errors: IndexErrorSummary[];        // 最新 run 的错误，≤20
  cursors: { messageThreads: number; sessions: number };
  refreshedAt: number;
}

interface IndexRunSummary {
  id: string;
  sourceKind: "file" | "control" | "message" | "session" | "mixed";
  mode: "incremental" | "full";
  status: "indexing" | "fresh" | "degraded" | "interrupted" | "failed";
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  sourceCount: number;
  skippedCount: number;
  errorCount: number;
}

interface IndexErrorSummary {
  runId: string;
  sourcePath: string | null;
  errorKind: string;
  detail: string | null;
  at: number;
}
```

- db 不存在：`200 { available: false, reason: "memory_db_absent", coverage: <never_run +
  reasons ["memory_db_absent"]>, runs: [], errors: [], cursors: { messageThreads: 0, sessions: 0 },
  refreshedAt }`。
- 只读：仅 SELECT；不触发 refresh。

### 5.2 错误映射

| 情况 | HTTP |
|---|---|
| 参数非法（q 空/过长、scope/kind/limit/since/anchor 非法） | 400 `invalid_input` |
| anchor 属于不存在 / 已删 / 他人 thread | 404 `not_found`（不泄漏存在性） |
| memory.db 缺失（search / recent / items） | 200 + 空结果 + `coverage.reasons=["memory_db_absent"]`（与 A2A 工具一致） |
| 未知错误 | 500 `internal_error`（不返回内部细节） |

## 6. 服务端实现

- 新 `packages/superagentteam-daemon/src/memory/status.ts`：`MemoryStatusService` 只读 status
  （`openMemoryDatabase({ create: false })`；缺库返回 absent）。
- `packages/superagentteam-daemon/src/api/routes/memory.ts`：`createMemoryRoutes({ runtime, clock })`；
  在 `api/browser.ts` 注册（与 tasks / scheduler / needs-me 同级）；`ApiRouteContext.session.userId`
  作为 ctx.userId。
- 搜索 / 最近 / 读取复用 `Runtime.memoryTools`（`MemoryToolService`）；不新增 SQL filters；
  `kinds` 从 `kind` query 参数收成数组；空 `q` 的 search 返回 400。
- 共享 DTO 按现有 custody / tasks 惯例放 `@superagentteam/shared`。

## 7. Web 实现

- `App.tsx`：`<Route path="memory" element={<MemoryPage />} />`；`AppShell` 的 `isStandalone` 加 `memory`。
- `NavRail.tsx`：disabled `RailButton` → `Link to="/memory"` + active 态；
  `ThreadSidebar` 移动端导航里 disabled Memory 同步启用。
- `domains/memory/api.ts`（status / search / recent / item）+ `domains/memory/store.ts`
  （请求状态、选中 anchor、query / scope / kind）。
- `app/MemoryPage.tsx`：两视图 + 覆盖度条 + 搜索结果 + 详情 + 索引状态。
- `components/memory/*`：`MemoryCoverageBar`、`MemoryResultList`、`MemoryDetail`、
  `MemoryStatusView`（拆小、可测）。
- URL 同步：`q` / `scope` / `kind` / `anchor` / `tab` 写回 search params（deep-link、刷新不丢）。
- 样式：`st-memory-*` 类 + 复用 `st-tasks-page*` / `st-scheduled-tabs`；只用 token 字号；深色自动。
- 响应式：≥1180 双栏；<1180 详情抽屉；≤760 单列、工具栏纵向、无横向溢出。

## 8. 实施工作单元

| W | 内容 | 出口 |
|---|---|---|
| W1 | daemon `MemoryStatusService` + `/api/memory/*` 路由 + tests | 4 路由、owner 隔离、缺库 / 非法输入 |
| W2 | web `domains/memory` + `MemoryPage` + 组件 + 路由 / NavRail | 页面可用、URL 深链 |
| W3 | 空态 / 降级 / stale / 错误 + 390 / 深色 + typography 守卫 | 响应式验收 |
| W4 | e2e `f110-memory-hub.spec.ts` + 截图 + docs closeout | 1440/390 截图、CI |

## 9. 验证

- daemon：`memory-api-routes.test.ts` — status（fresh / degraded / absent）、search（scope / kind /
  limit / owner 隔离 / 短查询 fallback）、recent（scope / since）、items（found / not_indexed /
  404 / 脱敏 / 8KB 截断）、参数校验；确认无写路由。
- web：`memory-page.test.tsx` — coverage 三态、默认 recent、搜索切换、详情 / 空态、not_indexed 文案、
  tab 切换；`typography-standard.test.ts` 扩展覆盖 `.st-memory-*`。
- e2e：`f110-memory-hub.spec.ts` — 1440/390 浅 / 深截图、搜索 → 详情 → 跳 thread message、
  无横向溢出、无 <10.5px 文字。
- 门禁：`tsc --noEmit`、daemon / web tests、`check:doc-index`、biome。

## 10. 风险与边界

- **只读边界**：无 POST / PUT / DELETE；重建靠 CLI；页面不缓存写。
- **诚实状态**：degraded / stale 原样展示，保留 reasons 与错误明细，不粉饰成 fresh。
- **owner 隔离**：复用 `MemoryToolService`，不另写 filters；`thread_access_denied` 对外统一 404。
- **性能**：search 20 / recent 50 / content 8KB / runs 5 / errors 20；不做无限列表。
- **大正文**：content 8KB 上限 + truncated 标记；不把整篇文档塞进 DOM。
- **深色 / 字号**：token ×2 主题；typography 守卫。

## 11. Design Gate（待 operator 确认）

1. **索引重建**：保持只读 + CLI 命令提示（推荐），还是加「重建索引」按钮（需新写面 / CSRF / 进度）？
2. **索引状态**：独立 tab（推荐，`?tab=status`）还是主页面底部折叠区？
3. **文件类证据**：详情面板读正文 + 复制路径（推荐），还是要求跳 Workspace（需 thread 上下文）？
4. **match / score**：结果行显示 `FTS|LEXICAL` + score（推荐，解释排序与降级），还是只留匹配类型？

## 12. Clowder 对照与隔离

- 借鉴：单一 Memory 入口 + `search / status` 分区；结果带来源类型 chip；degraded 横幅；
  索引状态 / 健康独立视图。
- 不采用：feed / recall ledger、graph / catalog / library、embedding service 面板、
  tool usage metrics、个人记忆（person / diary / taste / profile）与写面。
- SAT 差异：三源证据（docs / messages / sessions）、只读、无 embedding、无多 collection。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f110-memory-api.test.ts`（route + owner + absent）。
- U: covered — `packages/superagentteam-web/test/memory-page.test.tsx` + `f110-memory-hub.spec.ts`。
- P: n/a — 无外部 provider / 网络。

## Dependencies

- F109（memory.db v2 / MemoryToolService / coverage）
- F020 / F027（thin Hub 壳 / NavRail 预留位）
- F065 / F095（standalone 页样式与 `pane=` 约定）

## Open Questions

见 §11 Design Gate。

## 13. 实现记录（2026-12-21）

- **Shared**：`packages/superagentteam-shared/src/types/memory.ts`（F110 HTTP DTO：coverage / search /
  recent / read / status）；`types/index.ts` 导出。
- **Daemon**：`memory/status.ts` `MemoryStatusService`（只读 coverage + 最近 5 runs + 最新 run
  错误 ≤20 + cursors；缺库 `memory_db_absent`）；`api/routes/memory.ts` 4 个 GET 路由并在
  `api/browser.ts` 注册；复用 `MemoryToolService`（owner 隔离 / 脱敏 / 有界）。
  F109 additive：`MemorySearchHit.updatedAt`（recall hit 带 `updated_at`）+
  `MemoryReadItem.provenanceTier`。
- **Web**：`domains/memory/{api,labels,store}.ts`；`components/memory/{MemoryCoverageBar,MemoryResultList,MemoryDetail,MemoryStatusView}.tsx`；
  `app/MemoryPage.tsx`；`App.tsx` `/memory`；`AppShell` standalone；`NavRail` + `ThreadSidebar` 移动端
  启用 Memory；`ThreadPage` 支持 `?pane=sessions`（session anchor 跳转）；`global.css` `st-memory-*`。
- **验证**：daemon 全量 **162 files passed / 4 skipped；1068 tests passed / 5 skipped**（含
  `f110-memory-api` 3 tests + f109 四套 20 tests）；skills 2 files / 18 tests；pi-adapter 5 files /
  15 tests（1 skipped）；web 全量 **66 files / 392 tests**；e2e `f110-memory-hub` 3 tests
  （1440 / 深色 / 390 无横向溢出 / absent）；截图
  `docs/design/F110/f110-memory-{1440,status-1440,dark-1440,390}.png`；`tsc --noEmit`、
  `build:offline`、biome、doc-index / ts-imports / daemon-layout / prompt-assets /
  legacy-boundary / entry-graphs / sop-definitions 全绿。
- **Review**：砚砚（缅因猫 glm5.3f）approve，exact HEAD `2287bb62c`（无 P1/P2；3 条非阻塞 P3：
  search/recent 无 HTTP 缓存头、status 无 owner 维度、URL 参数解析与 A2A 层重复）；CI `verify/Check`
  因根 `tsc --noEmit` 覆盖 test 文件报两处 `EvidenceHit` fixture 缺 `updatedAt`（`f109-turn-cues` /
  `memory-triggers`）→ 修复 commit `c9504a665`（2 test files / +2 行 `updatedAt: 1`），砚砚 scoped delta
  review 确认（continuity 桥接，产品语义未变）。
- **合并与部署**：PR #575 merged `0f7260ae6`（merge tree 与 PR head tree 一致 `17070c601e`）；
  实现 PR CI 7/7 run `50792203001` success；post-merge push CI `50792943093` **7/7 success**；
  runtime ff-only 到 `0f7260ae6` + `build:offline` + `runtime start`（bootSequence 288，health ready，
  web 200，`/api/threads` 200，`--check-write` ok；部署前备份
  `f018.db.bak-f110-runtime-20261221T114240Z`，integrity ok）；真机 memory API smoke：
  status available=true（evidence 867 / file 440 / message 426 / session 1，indexStatus=degraded 因
  secret_redacted）、search `F110 memory` 3 hits、recent docs 3 items、read `file:docs/features/F110-memory-hub-page.md`
  found + authoritative；`/memory` SPA 路由 200，dist 含 Memory 页文案。
