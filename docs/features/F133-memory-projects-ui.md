---
feature_ids: [superagentteam/F133]
related_features: [superagentteam/F110, superagentteam/F123, superagentteam/F109]
topics: [memory, hub-ui, project-scope, memory-hub]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-31
updated: 2026-12-31
source_decision: "operator 2026-12-30：有外部项目 memory？我没有看到 → 「可以」（同意开 F133 把外部项目记忆接入 Hub Memory 页）"
---

# F133: Memory Hub 外部项目记忆切换 — 项目选择器 + projectPath 透传

> **Status: implemented — PR #655 merged `41c2cae7`（reviewed exact HEAD `fadb3554`，砚砚 approve；
> PR CI run `52807434673` 7/7 绿；post-merge CI run `52808293828` 7/7 绿）；runtime 部署
> `41c2cae7`（bootSequence 355，health ready）。** 2026-12-31 立项。关联：F110（Memory Hub 页）、
> F123（外部项目记忆隔离）、F109（证据记忆索引）。

## Why

F123 起外部项目记忆物理隔离在 `<dataDir>/projects/<projectId>/memory.db`（如 SuperFinaceTeam：
547 evidence / 3990 passages，`indexStatus: fresh`，`/api/memory/status?projectPath=…` 实测可用）。

但 Hub 的 Memory 页（F110）四个请求 `status/search/recent/items` **都不带 `projectPath`**，页面也没有项目
选择器 → 后端总是解析到 home 库 `dataDir/memory.db`（只有 `superagentteam-runtime` 集合）。结果：外部
项目记忆在 Hub 里**不可见**（operator 反馈「我没有看到」）。

## What

1. **daemon：`GET /api/memory/projects`** — 枚举可见记忆库：
   - home 库（`<dataDir>/memory.db`）→ `collections` 行，`isHome: true`；
   - 外部项目库（`<dataDir>/projects/*/memory.db`）→ `collections` 行，`isHome: false`；
   - 响应 `{ projects: [{ collectionId, displayName, root, isHome }] }`（home 在前，其余按 displayName 排序；
     单个坏库跳过不影响其它）。
2. **web：`memoryApi` 支持 `projectPath` + `projects()`**：
   - `status(projectPath?)` / `search({..., projectPath?})` / `recent({..., projectPath?})` / `read(anchor, projectPath?)`；
   - `projects()` → `/api/memory/projects`。
3. **web：Memory 页项目选择器**：
   - `memory/store`：`projects` 状态 + `loadProjects()`；`loadStatus/loadResults/loadDetail/refresh` 接受 `projectPath`；
   - `MemoryPage`：header 增加「记忆项目」选择器（Home + 外部项目）；选择写入 URL `?project=<root>`
     （home 无参数），驱动 status/results/detail 重载；刷新按钮同带 `projectPath`；切项目时清空 detail/anchor。

## AC

- [x] AC-1：daemon `GET /api/memory/projects` 返回 home 库 + 所有外部项目 memory.db 的
      `{ collectionId, displayName, root, isHome }`（home 在前）。
- [x] AC-2：无 `projectPath` 时 Memory 页行为与现状一致（home 库）。
- [x] AC-3：Memory 页可选外部项目（URL `?project=<root>` 记录）；选择后 status/search/recent/items 均带
      `projectPath`，显示该项目的 evidence 与索引状态。
- [x] AC-4：切换项目时清空上一项目的 detail / anchor，不串数据。
- [x] AC-5：daemon/web targeted 测试 + 全量回归 + `check:doc-index` + `check-e2e-trigger` + biome 绿；
      非作者 exact-HEAD review 通过。

## AC-E2E (0021)

- B: `packages/superagentteam-daemon/test/f133-memory-projects.test.ts`
- U: `packages/superagentteam-web/test/f133-memory-projects.test.tsx`
- P: n/a（现有 Memory 页行为增强，无新页面）

## Non-goals / Risks

- 只读；不新增写接口、不触发索引重建；不改 F123 隔离模型。
- 不改 memory.db schema / 不新增 migration。

## Evidence（2026-12-31）

- 部署后实测（runtime `41c2cae7`，boot 355）：`GET /api/memory/projects` 返回
  `[{displayName:"superagentteam-runtime", root:"/home/ming/agent/superagentteam-runtime", isHome:true},
  {displayName:"SuperFinaceTeam", root:"/home/ming/agent/SuperFinaceTeam", isHome:false}]`（home 在前）。
- 前端 dist 已含「记忆项目」选择器；`GET /api/memory/status?projectPath=/home/ming/agent/SuperFinaceTeam`
  返回 547 evidence / `indexStatus: fresh`；`/api/memory/search?projectPath=…&q=ledger` 有命中。
- 测试：daemon 3 tests；web 3 tests；daemon memory 系列 18/18；web 全量 454/454；`check:doc-index` PASS；
  `check-e2e-trigger` PASS；biome 通过。review P2（readdir 顺序不确定）→ 双层排序修复，砚砚 delta approve。
