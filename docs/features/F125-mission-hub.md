---
feature_ids: [superagentteam/F125]
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F106, superagentteam/F107, superagentteam/F110, superagentteam/F123]
topics: [mission-hub, project-overview, workflow, sop, read-only, hub-ui]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-27
updated: 2026-12-27
source_decision: "operator 2026-12-26：记个任务 把mission hub也实现下；2026-12-27：先实现SAT Mission Hub"
---

# F125: Mission Hub — 项目/工作流总览看板（只读投影）

> **Status: done（PR #624 merged `95c470226c8c`，runtime deployed `95c470226c` boot 322）** — 依赖 F089（SOP platform / stage bulletin）、F095（任务板）、
> F106（feature index）、F107（workflow board 读模型）、F110（Memory Hub 页面范式）、
> F123（项目身份 / 默认治理 / 项目记忆隔离）。
> 实施计划：`docs/plans/0102-f125-mission-hub.md`。

## Why

operator 2026-12-26 要求把 Mission Hub 也实现：SAT 已有 thread-first 工作流告示牌
（`update_workflow_stage` / `get_workflow_sop`）、F106 feature index、F095 任务板、
Needs Me 审批与 F110 Memory Hub，但**没有一个跨项目/跨 thread 的总览面**回答：

- 现在有哪些项目、哪些 feature 在推进；
- 每个 SOP-bound thread 在哪个 stage、谁持棒、四项 checks 到哪；
- 有哪些待处理审批（Needs Me）和阻塞任务需要 operator 出手。

Clowder 的 Mission Hub 是 Feature 列表 + Thread 下钻 + 工作流/审批 + 跨项目 Tab；
但它的数据面建在 `BacklogItem × WorkflowSop` 上，而 SAT 的 task-first legacy 已冻结，
v1 真相是 thread-first（`threads.sop_binding_json.bulletin` + repo docs/BACKLOG +
thread-scoped tasks/approvals）。本 feature 按 SAT 真相做**只读投影**，不建第二套
backlog / workflow 表，不复制 Clowder 的 claim / lease / dispatch 写面。

## Current State / 现状基线

- F107：`getWorkflowSop` 读模型（sop / bulletin / checks / feature / latestGates / review）
  目前只作为 A2A 工具与 `thread_context.workflow` 暴露；没有 HTTP 聚合读模型。
- F106：`readFeatureIndex(projectPath)` 可读项目 `BACKLOG.md` + `docs/features/**` +
  `docs/plans/*.md`；每项目默认上限 50。
- F095：`TaskService.listGlobal` 已有跨 thread 读（status/kind/owner/contract 过滤）；
  F090 Needs Me 已有 `/api/needs-me` 与 `approvals.summary` / `mentions.summary`。
- Web：NavRail 有 Threads / Schedule / Needs Me / Tasks / Custody / Memory / Settings；
  没有 Mission Hub 入口或页面。Hub 独立页范式见 F110 `MemoryPage`（standalone + store + API + tests）。
- 项目治理：F123.2 起外部项目与 SAT 默认对等（项目内 Fxxx / BACKLOG / docs），
  Mission Hub 的 feature 视图对 SAT 自身与外部项目一视同仁。

## What

### v1（只读总览）

1. **只读 HTTP 读模型** `GET /api/mission-hub`（owner session；仅返回当前用户
   `createdBy` 的 threads/tasks/approvals/mentions）：
   - `summary`：projects / threads / active workflow threads / features（total/active/done） /
     approvals（open/unread） / mentions（open/unread） / tasks（open/blocked）。
   - `attention`：待处理审批 Top 10（title / risk / thread / createdAt）、阻塞任务 Top 10
     （title / thread / owner / updatedAt）。
   - `projects`：按 `thread.projectPath` 分组的项目列表（最多 20 个，按最近活跃排序），每项含：
     - `threadCount` / `workflowThreadCount` / `lastActiveAt`；
     - `features`：项目 feature index（最多 50，active/linked 优先，含 status / backlogStatus /
       owner / docPath / relatedFeatures + 关联的 workflow threads）；
     - `featureCounts`（total / active / done / unknown）与 `featureError`（索引不可用时诚实降级）；
     - `unlinkedWorkflowThreads`：未关联 feature 或 linked feature 未在本次响应展示的活跃 SOP
       thread（含 stage / baton / checks / nextSkill），feature 索引不可用时也不丢；
     - `recentThreads`：最近活跃 thread 摘要（最多 5，含 stage / baton / unread）。
   - `truncated`：任一分页/上限触发时为 true，不把「没显示」演成「没有」。
2. **Hub 页面** `/mission-hub`（standalone，NavRail 新增 Mission Hub 入口，移动端
   ThreadSidebar 同步入口）：
   - Header：Mission Hub 标题 + 说明 + 刷新 + Needs Me / Tasks 快捷入口。
   - Summary cards：项目 / 活跃工作流 / 待审批 / 阻塞任务（可点击跳转）。
   - 需要关注区：待审批与阻塞任务列表（空态明确说明当前无待处理）。
   - 项目 tabs（全部项目 + 各项目）；feature 行列表 + inline 展开（linked threads / docPath /
     related features）；右侧或下方「活跃工作流」列表（unlinked threads + feature-linked threads）。
   - Loading / empty / partial（feature index 不可用）/ error 状态；1440 与 390；浅色 / 深色。
3. **复用现有真相**：不新增表 / migration；不写 thread / task / approval；不改 SOP 定义与
   workspace 文件。`MissionHubView` 为 shared additive DTO。

### 明确不做（v1 non-goals）

- 不做 Clowder 的 BacklogItem CRUD / claim / lease / self-claim / dispatch / 自动开 Thread。
- 不做写操作（审批、改 stage、改 check、编辑 feature doc 均回到原 thread / 原页面）。
- 不做依赖 DAG 拓扑图、Need Audit / Intent Card、外部项目导入、跨项目 Need Audit。
- 不做新存储 / 缓存 / 第二套 feature index；每次请求实时读现有 store + repo docs。
- 不复制 legacy task-first 的 `/api/backlog/*` 或 `workflow_sops` 表。

## User Journey

1. operator 在 Hub 左侧导航点 **Mission Hub** → 首屏看到 summary（项目数 / 活跃工作流 /
   待审批 / 阻塞任务）与「需要关注」列表。
2. 切换项目 tab（全部项目 / SAT / 外部项目）→ 看该项目的 feature 行：状态、关联的
   workflow thread（stage chip + 持棒 + checks 摘要）；点 feature 行展开看 linked threads 与
   docPath；点 thread 跳到 `/thread/:id`。
3. 看「活跃工作流」区：未关联 feature 的 SOP thread 也可见（stage / baton / checks /
   nextSkill / 最近活跃）；点任意行进入原 thread。
4. 待审批点击进入 `/needs-me`；阻塞任务点击进入 `/tasks` 或对应 thread 的 tasks pane。
5. 项目/feature 索引不可用或数据为空时，页面显示明确空态 / 降级提示，不白屏、不伪装成功。

## Acceptance Criteria

- [x] AC-1：`GET /api/mission-hub` 只读、owner-scoped、有界；返回 `summary` / `attention` /
  `projects`（features / unlinkedWorkflowThreads / recentThreads / featureError）/ `truncated`；
  metadata 不含消息正文、secret 或其他用户数据。
- [x] AC-2：项目按 `thread.projectPath` 分组（最多 20，按最近活跃）；feature 来自
  `readFeatureIndex`（最多 50，active/linked 优先），linked threads 按 `bulletin.featureId`
  精确关联，不按标题猜测；feature index 不可用时 `featureError` 降级而非 500，且关联该
  feature 的活跃工作流回退到 `unlinkedWorkflowThreads`，不从总览丢失。
- [x] AC-3：workflow thread 读模型来自 `sopBinding.bulletin`（stage / batonHolder / nextSkill /
  checks / featureId）与 thread 元数据；checks 缺席时 materialize 为全 `unknown`；
  `unlinkedWorkflowThreads` 承载未关联 feature 或 feature 未能在本次响应展示（索引不可用 /
  未命中）的活跃工作流，feature-linked threads 在 feature 行展开可见。
- [x] AC-4：`summary.attention` 复用 F090 审批 / F095 任务源：approvals 取 open Top 10、
  blocked tasks 取 Top 10；summary 计数与对应 store 一致；无待办时不返回伪造条目。
- [x] AC-5：Web `/mission-hub` 独立页 + NavRail / 移动端入口 + 路由；展示 summary、attention、
  项目 tabs、feature 行展开、活跃工作流；loading / empty / partial / error 状态齐全；
  1440 与 390 无横向溢出；浅色 / 深色可读。
- [x] AC-6：Web 组件测试（页面渲染 / 项目切换 / feature 展开 / 空态 / 降级）与 daemon API
  测试（owner 隔离 / 分组 / feature join / attention / bounds / 空数据）通过；`npm run check`、
  `build:offline`、web typecheck 通过。
- [x] AC-7：F125 feature doc / plan / BACKLOG / docs README / reuse card 更新；非作者 review /
  merge / post-merge CI / runtime deploy 与真机 200 + DOM 验证；closeout 更新。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f125-mission-hub.test.ts`
- U: covered — `packages/superagentteam-web/test/mission-hub-page.test.tsx`
- P: n/a — 仅本地 store 与项目文件读取，不新增外部 provider / 网络调用。

## Dependencies

- F089（SOP binding / stage bulletin / checks / gates）
- F095（TaskService.listGlobal / blocked 任务）
- F090（Needs Me approvals / mentions）
- F106（readFeatureIndex）
- F107（workflow board 读模型字段语义）
- F110（Hub standalone 页 / API / store / test 范式）
- F123（项目路径 / 默认治理 / feature 项目局部）

## Risks

- **真相漂移**：不与 `getWorkflowSop` 重复计算 gates/review；v1 只投影 bulletin + feature +
  thread 元数据，需要完整 workflow 读模型时回 `get_workflow_sop` / thread 页。
- **读性能**：按项目调用 `readFeatureIndex` 会扫 repo docs；项目数与每项目 limit 有界（20 / 50），
  每请求一次，不落缓存。
- **跨用户泄露**：所有列表以 `createdBy = session.userId` 为根；feature 读取只针对该用户 threads
  的 projectPath；不读其他用户 thread 标题或消息。
- **feature index 不可用**：项目目录移动 / 权限拒绝时返回 `featureError`，thread 仍展示。
- **方向回退**：纯只读投影，≤1 commit 可回滚（移除路由/页面/导航项）。

## Implementation Notes

- **Shared**：`packages/superagentteam-shared/src/types/mission-hub.ts`（`MissionHubView` /
  `MissionHubSummary` / `MissionHubProject` / `MissionHubFeature` / `MissionHubWorkflowThread` /
  `MissionHubThreadSummary` / `MissionHubApprovalItem` / `MissionHubTaskItem` / counts）；
  `types/index.ts` 导出。
- **Daemon**：`domains/mission-hub/overview.ts` `buildMissionHubView(deps, userId)`：
  threads → 项目分组（最多 20）；workflow thread 直接投影 `sopBinding.bulletin` +
  `materializeWorkflowChecks`；feature 读取与状态分桶拆在
  `domains/mission-hub/features.ts`（`readProjectFeatures`：`readFeatureIndex` limit 50 +
  linked feature 按 `featureId` 精确回填，索引异常写 `featureError`）；未在 feature 列表
  展示的活跃工作流回退到 `unlinkedWorkflowThreads`；
  `approvals.listNeedsMe` / `summary` + `mentions.summary` + `tasks.listGlobal`（open/blocked）；
  所有上限可注入，任一截断置 `truncated`。`api/routes/mission-hub.ts` `GET /api/mission-hub`
  注册到 `api/browser.ts`。
- **Web**：`domains/mission-hub/{api,store,labels}.ts`；`components/mission-hub/{MissionHubSummaryStrip,MissionHubAttention,MissionHubProjectSection,MissionHubFeatureRow,MissionHubWorkflowList}.tsx`；
  `app/MissionHubPage.tsx`；`App.tsx` `/mission-hub`；`AppShell` standalone；`NavRail`
  （`mission` 图标 + `aria-label="Mission Hub"`）与移动端 `ThreadSidebar` 入口；`global.css`
  `st-mission-*`（1440 / 390 / 浅色 / 深色）。
- **无表 / migration / 写路由 / 缓存**；所有数据请求时从现有 store 与 repo docs 读取。
- **截图**：`docs/design/F125/mission-hub-{1440,1440-expanded,390,dark-1440,dark-390}.png`。

## Verification Evidence

- **Daemon targeted**：`npx vitest run test/f125-mission-hub.test.ts` → 5 tests pass（owner 隔离 /
  项目分组 / feature join + linked 回填 / featureError 降级 / attention + summary / bounds +
  `truncated` / 空视图 / 401）；`features.ts` 拆分后复跑 5 tests pass + daemon build typecheck pass。
- **Web**：`npx vitest run test/mission-hub-page.test.tsx` → 5 tests pass；web 全量 74 files /
  435 tests pass；`npm run typecheck --workspace @superagentteam/web` pass。
- **Daemon full**：`NODE_ENV=development npm --prefix packages/superagentteam-daemon test` →
  183 files passed / 4 skipped；1199 tests passed / 5 skipped。
- **Repo 门禁**：`npm run check` pass（Biome 触及的 7 个无关基线文件已还原）；`build:offline` pass。
- **真机（隔离 demo 栈 web 3202 / daemon 3203，2 项目 / 3 threads / 2 工作流 / 1 blocked）**：
  `GET /api/mission-hub` 200（summary projects=2, threads=3, workflowThreads=2, features
  total=3/shown=3/active=2/done=1, tasks open=2/blocked=1）；浏览器打开
  `http://localhost:3202/mission-hub`：summary / attention / 项目 tabs / feature 展开（docPath +
  linked thread + 4 checks）/ recent threads / thread 跳转 `/thread/...` 均正常；1440 与 390
  无横向溢出（`scrollWidth=390`）；浅色 / 深色截图见 `docs/design/F125/`。
- **PR / CI**：PR #624（reviewed exact HEAD `b3c87a395e22df6c0b18a0aa73b5e1d3739735f2`）7/7
  checks pass（run `52050773048`：changes / verify / supply-chain / mcp-conformance /
  e2e-browser / tests / build-check-test）；merge commit `95c470226c8c806ff512b02c0bab66395d8056ad`；
  post-merge CI run `52051199035` 7/7 pass。
- **Runtime 部署（2026-12-27）**：`f018.db` 备份 `f018.db.bak-f125-runtime-20261227T0333Z`
  （integrity ok）→ runtime ff-merge 到 `95c470226c` → `build:offline` → 拉起新版本，bootSequence 322
  （bootId `ef4e2079-224b-41cc-83b1-f4447c91a290`），health ready，`runtime status --check-write`
  writePath ok；live `GET /api/mission-hub` 200（真实数据：projects=2 / threads=7 /
  workflowThreads=0 / features shown 79 of 124 / active=4 / done=75 / truncated=true）；live
  `/mission-hub` 页面 200 + DOM 验证（H1 Mission Hub、项目 tabs codeteam / codeteam-f037、
  summary cards、truncated 提示、无 error、1280 宽无横向溢出）。

## Closeout Evidence

- **Review**：砚砚 (`cat-5djcf13b`) 非作者 exact-HEAD review **approve** @
  `b3c87a395e22df6c0b18a0aa73b5e1d3739735f2`（typed fact
  `local-review:0001798342271595-005660-5d95bd97:approved`，reviewed 34 files / +2615；无 P1/P2；
  3 条非阻塞 P3：threads 100 上限的总览定位、featureError 全有或全无降级、mentions 经 deps 注入）。
- **合入**：PR #624 merged `95c470226c8c806ff512b02c0bab66395d8056ad`（2026-12-27T03:33:06Z）；
  PR CI `52050773048` 与 post-merge CI `52051199035` 均 7/7 绿。
- **部署**：runtime `/home/ming/agent/superagentteam-runtime` @ `95c470226c`，bootSequence 322；
  备份、构建、写路径、live API 与 live DOM 验证全部通过（见 Verification Evidence）。
- **工位**：`/home/ming/agent/superagentteam-f125-mission-hub` released（txn
  `d6023752-f056-4c08-a108-24428f4c4465`，data kept）。
- **v1 边界**：只读总览；无 BacklogItem / WorkflowSop 写面、无 claim / lease / dispatch、无新表 /
  migration / 缓存；后续如需写面另立 feature。
