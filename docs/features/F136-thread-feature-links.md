---
feature_ids: [superagentteam/F136]
related_features: [superagentteam/F125, superagentteam/F107, superagentteam/F089]
topics: [mission-hub, thread, feature, association, sop]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2026-12-31：选 A 方案（对齐 Clowder 语义）——加持久 thread↔feature 关联（thread 可带 featureIds，允许多 feature 共用 thread），Mission Hub 按它显示。"
---

# F136: 持久 thread↔feature 关联 — thread.featureIds + Mission Hub 按它显示

> **Status: implemented — PR #661 merged `8b56e5f30`（reviewed exact HEAD `c8c227627`）；PR CI
> run `53013046226` 全绿、post-merge CI run `53013672268` success；runtime 部署 `8b56e5f30`
> （boot 361，health ready / check-write ok）；SuperFinaceTeam thread 已回填
> `featureIds = F001..F017`（Mission Hub 17/17 feature 关联）。** 来源：operator 2026-12-31
> 指出 SuperFinaceTeam 在 Mission Hub 的 feature 没有关联 thread；确认根因是 SAT 只有
> active `sopBinding.bulletin.featureId`（单值、会被下一 feature 覆盖），没有持久
> thread↔feature 关系。operator 拍板 A 方案（对齐 Clowder 0..N 语义）。
> 关联：F125（Mission Hub）、F107（stage bulletin / featureId）、F089（SOP binding）。

## Why

- Mission Hub 的 feature 列表来自项目 `readFeatureIndex(projectPath)`（BACKLOG +
  docs/features + plans），但 feature↔thread 关联只读 active `sopBinding.bulletin.featureId`
  ——一个随 workflow 移动的单值：SuperFinaceTeam 17 个 feature 里只有当前 F017 关联，
  F001–F016 全空；下一个 feature 开始后 F017 的关联也会消失。
- Clowder 的 feature↔thread 是 0..N：`thread.backlogItemId` → backlog item feature tag
  （`feature-thread-resolver`）与标题 F 号匹配（F058）都按 feature → thread 列表聚合，
  一个 feature 可关联多个 thread；也允许 thread 覆盖多个 feature。
- SAT 需要**持久**的 thread↔feature 关联（thread 可带多个 featureIds），Mission Hub 按它
  显示；一个 thread 可服务多个 feature，一个 feature 也可有多个 thread。

## What

1. **Thread.featureIds（持久字段）**：`threads.feature_ids_json`（migration 034，JSON 数组
   约束），`Thread.featureIds?: string[]`（normalized F 号，去重、稳定排序）。
2. **自动累积**：`threads.updateSopBulletin` 当 `featureId` 写入 bulletin 时，在同一事务把
   normalized featureId 追加进 `thread.featureIds`（幂等、append-only）；清 bulletin 的
   `featureId=null` 不删除持久关联。
3. **显式设置**：`PATCH /api/threads/:id` 接受 `featureIds: string[]`（≤50；`normalizeFeatureId`
   校验；去重；替换集合；`[]` 清空）；与现有 title/pinned/favorited/labels/preferredAgents 同级。
4. **Mission Hub**：
   - `MissionHubWorkflowThread.featureIds: string[]` = thread.featureIds ∪ active bulletin.featureId；
   - `readProjectFeatures` 按 `thread.featureIds` 分组 → 一个 feature 多个 thread、一个 thread
     多个 feature 都显示；
   - legacy fallback：无 `featureIds` 的旧数据/测试仍用 bulletin.featureId；
   - `unlinkedWorkflowThreads` 按 `featureIds` 是否命中已表示 feature 判定。
5. **Web**：`MissionHubWorkflowList` 的「未关联 feature」判定改用 `featureIds`。

## AC

- [x] AC-1：`Thread.featureIds` 持久化（migration 034）；`ThreadStore.setThreadFeatureIds`
      规范化/去重/排序并持久化；`get`/`list` 返回 `featureIds`。
- [x] AC-2：`updateSopBulletin` 设置 `featureId` 时自动追加到 `thread.featureIds`；切到下一个
      feature 后两个 feature 都在 `featureIds` 里；`featureId: null` 不清空 featureIds。
- [x] AC-3：`PATCH /api/threads/:id` 接受 `featureIds`（≤50、normalize、去重、替换、`[]` 清空；
      非法值 400）。
- [x] AC-4：Mission Hub 按 `thread.featureIds` 显示：多 feature 共用 thread → 每个 feature 都
      显示该 thread；一个 feature 多 thread → 都显示；legacy bulletin-only 仍兼容；
      `unlinkedWorkflowThreads` 不含已关联 thread。
- [x] AC-5：Web MissionHubWorkflowList「未关联」判定用 featureIds；既有 web 测试绿。
- [x] AC-6：无 API 破坏性变化（新增可选字段）；migration 可 up/down；targeted + daemon 全量 +
      `npm run check` + `build:offline` 绿；非作者 exact-HEAD review 通过。

## AC-E2E

- B: `packages/superagentteam-daemon/test/f136-thread-feature-links.test.ts`
- U: web MissionHubWorkflowList 判定（`packages/superagentteam-web` 现有测试 + 新用例）
- P: Mission Hub 页面显示关联 thread（部署后实测 SuperFinaceTeam）

## Non-goals / Risks

- 不做 Clowder 的标题 F 号模糊匹配，也不引入 backlogItemId 绑定；关联只由持久
  `thread.featureIds`（自动累积 + 显式 PATCH）驱动。
- 不改 `sopBinding.bulletin.featureId` 语义（仍是当前 stage 关联的 feature 告示牌）。
- 历史数据（如 SuperFinaceTeam F001–F016）不会被自动推断，需一次显式 `PATCH featureIds`
  回填（由 operator / agent 执行）。

## 需求点 Checklist

- [x] 立项文档 + BACKLOG 行 + docs/README 索引
- [x] migration 034 + Thread 类型 + ThreadStore
- [x] updateSopBulletin 自动累积 featureIds
- [x] PATCH /api/threads/:id featureIds
- [x] Mission Hub overview/features 按 featureIds 分组 + legacy fallback + web
- [x] 测试 RED→GREEN；回归；`check` + `build:offline`
- [x] 非作者 exact-HEAD review、merge、部署、回填 SuperFinaceTeam、closeout

## Evidence

- **实现位置**：
  - `packages/superagentteam-daemon/src/infrastructure/db/migrations/034-thread-feature-links.ts`
    （`threads.feature_ids_json` JSON array 列）
  - `packages/superagentteam-shared/src/types/thread.ts`（`Thread.featureIds?`）、
    `packages/superagentteam-shared/src/types/mission-hub.ts`（`MissionHubWorkflowThread.featureIds`）
  - `packages/superagentteam-daemon/src/domains/threads/store.ts`
    （`parseFeatureIds`、`setThreadFeatureIds`、`updateSopBulletin` 自动累积 featureId）
  - `packages/superagentteam-daemon/src/api/routes/threads.ts`
    （`ThreadView.featureIds`、`PATCH /api/threads/:id` 的 `featureIds` 校验/规范化）
  - `packages/superagentteam-daemon/src/domains/mission-hub/overview.ts`（`toWorkflowThread`
    featureIds = thread.featureIds ∪ bulletin.featureId；`unlinkedWorkflowThreads` 按 featureIds）
  - `packages/superagentteam-daemon/src/domains/mission-hub/features.ts`
    （按 thread.featureIds 分组 + legacy bulletin.featureId fallback）
  - `packages/superagentteam-web/src/components/mission-hub/MissionHubWorkflowList.tsx`
    （未关联判定用 featureIds）
- **TDD RED**：实现前 `f136-thread-feature-links` 4/4 失败（`setThreadFeatureIds` 缺失、
  PATCH featureIds 400、分组缺多 feature 关联）。
- **TDD GREEN**：`NODE_ENV=development npm test --workspace @superagentteam/daemon --
  f136-thread-feature-links` → 4 tests 通过。
- **受影响回归**：f136-thread-feature-links、f125-mission-hub、f107-workflow-board、
  f089-sop-runtime、f072-thread-settings、f018-db-migrations、f018-r1c-stores → 7 files /
  43 tests 通过；migration 相关测试（f018-db-migrations、f018-r1c-review2、f097-taskitem-v2、
  f103-dispatch-gate、f104-action-lease、f104.2-lease-return-custody、f112-clowder-parity、
  f117-start-vote）随 migration 34 更新并通过（7 files / 81 tests）；web `mission-hub-page`
  5/5 通过。
- **daemon 全量**：`NODE_ENV=development npm test --workspace @superagentteam/daemon` →
  194 files passed / 4 skipped，1266 tests passed / 5 skipped，exit 0。
- **工程检查**：`NODE_ENV=development npm run check` exit 0（biome 顺手改到的 6 个无关文件
  已恢复）；`NODE_ENV=development npm run build:offline` exit 0。
- **Review**：砚砚 exact-HEAD `c8c227627af7830bdf93efea7b33cec71a38b06b` approve
  （P1/P2 零；3 条 P3 放行：PATCH 与 bulletin append 并发无互斥、feature 多 thread 未上限、
  PATCH 不校验 feature index 存在性）。
- **PR / CI**：PR #661 merged `8b56e5f30a939565ab5e89700575849bcec716d6`；PR CI run
  `53013046226`（changes / verify / tests / supply-chain / mcp-conformance / e2e-browser /
  build-check-test）全绿；post-merge CI run `53013672268` success。注：首次 PR CI
  `53012782208` 的 verify 用了创建时旧 PR body（E2E-U 带注释）；修正 body 后 close/reopen
  触发 `53013046226` 全绿。
- **部署与回填**：runtime 更新到 `8b56e5f30`，bootSequence 361；`/health` ready，
  `runtime status --check-write` ok；migration 034 已应用（`f018_schema_migrations` v34）。
  `PATCH /api/threads/thread:5b31fd4bd77066ece8aa6da3ad6f7692 {featureIds: F001..F017}` → 200；
  Mission Hub 实测 `SuperFinaceTeam`：17/17 feature 均关联该 thread，`unlinkedWorkflowThreads`
  为空。
