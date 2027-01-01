---
feature_ids: [superagentteam/F143]
related_features: [superagentteam/F095, superagentteam/F142, superagentteam/F098, superagentteam/F104]
topics: [tasks, design, ui]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：任务页面重新设计，首先按照任务状态折叠呈现；其次支持任务搜索，支持任务类型筛选；最后，支持创建任务；设计一版，给出设计方案 → 看 HTML 稿后「可以」。"
---

# F143: Tasks 页面重设计 — 状态折叠分组 + 搜索 + 类型筛选 + 页内创建

> 设计稿：`docs/design/F143/tasks-page-redesign.md`（含 HTML 稿与 3 张 1440 截图）。

> **Status: implemented — PR #675 merged `7685d7ca7`（reviewed exact HEAD `d101fa4fbb`，砚砚
> approve，P1/P2 零，3 条 P3 放行）；PR CI run `53141932487` 7/7 绿、post-merge CI run
> `53142337650` success；runtime 部署 `7685d7ca7`（boot 374，health ready）；Playwright
> 真实页面实测：分组折叠 + 搜索 + 筛选 + 页内创建（浅色/暗色）。**

## Why

- 现 `/tasks` 是「状态 tabs + 平铺列表」：看不到状态分布，任务多了要来回切 tab；无搜索、无页内创建
  （创建只能进 thread 任务面板）。
- operator 要求：按任务状态折叠呈现；支持任务搜索与任务类型筛选；支持创建任务。

## What

1. **状态折叠分组**（对齐 Clowder TaskBoardPanel）：进行中 ◉ / 阻塞中 ⊘（浅 danger 底带）/
   待办 ○ / 已完成 ●（+ 显示已归档时的「已归档」置底组）；组头 = icon + 名称 + 数量 pill +
   折叠提示「N 项已折叠」+ chevron；默认 进行中/阻塞中 展开，待办/已完成/已归档 折叠；
   折叠态 localStorage `sat-tasks-collapsed-v1`；去掉状态 tabs（请求不带 status，limit → 200）。
2. **搜索 + 筛选**：搜索框匹配 标题 / why / 对话 / F 号 / 负责人；任务类型（F142 5 选项）+
   负责人 + 显示已归档；命中时临时展开对应组 + 「匹配 M 项（共 N 项）」；无结果「清除筛选」。
3. **页内创建任务**：`+ 新建任务` → inline composer（归属对话* / 关联 Feature / 负责人 /
   标题* / 说明 why）→ `POST /api/threads/:threadId/tasks` → 刷新、展开「待办」、高亮新任务。
4. **复用到 workspace 任务面板（延伸，不新开 feature）**：thread 内 Workspace 任务面板
   （`TasksPane`）复用同一套设计——状态折叠分组 + 搜索 + 任务类型（5 选项）/负责人筛选 +
   显示已归档 + 创建后展开「待办」/高亮/notice；分组/检索/折叠逻辑抽到
   `components/tasks/taskBoard.tsx` 与 `/tasks` 共用（折叠态 `sat-tasks-pane-collapsed-v1`）。
5. Docs：design doc + HTML 稿 + 3 张截图 + feature doc + BACKLOG + docs/README。

## Acceptance Criteria

- [x] AC-1：`/tasks` 按 进行中/阻塞中/待办/已完成 分组，组头可折叠/展开（展开 ▾ / 折叠 ▸），
      折叠显示「N 项已折叠」；默认 进行中/阻塞中 展开、待办/已完成 折叠；折叠态持久化 localStorage；
      空组显示 0；勾「显示已归档」多「已归档」组。
- [x] AC-2：搜索框按 标题/why/对话/F 号/负责人 即时过滤；任务类型（5 选项）、负责人、
      显示已归档筛选生效；命中自动展开对应组；无结果有「清除筛选」；summary 显示匹配数。
- [x] AC-3：`+ 新建任务` 可展开 composer（归属对话* / 标题* / 说明 / F 号 / 负责人），
      校验（标题必填、F 号格式、需选对话）→ 成功后刷新列表、展开「待办」组并高亮新任务。
- [x] AC-4：web 测试（新 `f143-tasks-page` + 既有 `tasks-page` 适配）+ e2e 适配全绿；
      `npm run check` + `build:offline` 绿；非作者 exact-HEAD review。
- [x] AC-5：部署后真实页面复验（浅色 + 暗色，分组折叠、搜索、筛选、创建）+ 截图。
- [x] AC-6：thread Workspace 任务面板（`TasksPane`）复用同款设计：五组折叠分组（待办默认展开、
      已完成/已归档默认折叠，折叠态 `sat-tasks-pane-collapsed-v1`）、搜索、任务类型（5 选项）+
      负责人筛选、显示已归档、创建后展开待办 + 高亮 + notice；pane 既有卡片操作（状态/负责人/
      编辑/交接/删除/历史、PR·Issue/等待/定时触发）与表单保留；`f143-tasks-pane` 单测 +
      `f143-tasks-pane.spec.ts` e2e + 既有 e2e 适配全绿。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — 纯前端页面改动（无 daemon/shared src 变化）；e2e 覆盖见 P/U
- U: `packages/superagentteam-web/test/f143-tasks-page.test.tsx`（+ `tasks-page` / `f142-task-ui` 回归）
- P: 部署后 Playwright 真实页面（/tasks 分组折叠 + 搜索 + 筛选 + 创建）+ 截图
- U（延伸）: `packages/superagentteam-web/test/f143-tasks-pane.test.tsx`（+ `tasks-pane` / `f142-task-ui` 适配）
- P（延伸）: e2e `packages/superagentteam-web/e2e/tests/f143-tasks-pane.spec.ts`（pane 折叠/搜索/筛选/归档/创建）

## Dependencies

- F095（/tasks 全局任务页）、F142（任务类型 chip / 单类型筛选）、F098（契约任务）

## Risk

- 行为面：/tasks 页面重写（只读视图 + 创建入口）；不改 daemon / 数据模型。
- 数据面：无 migration。
- 安全面：创建走既有 `POST /api/threads/:threadId/tasks`（同 thread 权限）。
- 不可逆：无。

## Open Questions

- 无。

## 合入与部署

- PR #675 merged `7685d7ca77ce1034c91a2796b15bd1f244d04f66`（reviewed exact HEAD
  `d101fa4fbb75d55e8dae52cacb65bcf052e0cc48`，砚砚 approve，P1/P2 零，3 条 P3 放行）。
- PR CI run `53141932487` 7/7 绿；post-merge CI run `53142337650` success。
- runtime 部署 `7685d7ca7`（boot 374，health ready）；Playwright 真实页面（`localhost:3005/tasks`）：
  - 分组折叠：进行中 0 / 阻塞中 0 展开（空组提示），待办 2 / 已完成 29 折叠（「N 项已折叠」）；
    展开待办后刷新仍保持（localStorage `sat-tasks-collapsed-v1`）；
  - 搜索：输入 `F013` → 「匹配 3 项 · 当前共 31 项」，命中组自动展开（待办 1 + 已完成 2）；
  - 筛选：任务类型「契约任务」→「没有匹配的任务」+「清除筛选」；「普通任务」→ 匹配 30 项；
    负责人「Acceptor Agent」→ 匹配 3 项；
  - 创建：`+ 新建任务` → 空标题校验「请填写任务标题」→ 填标题创建 →「已创建任务：…」notice、
    共 32 项、待办组展开为 3 且新任务高亮（`is-flash`）→ 经
    `DELETE /api/threads/:threadId/tasks/:taskId` 删除临时任务，列表回到 31 项，无残留。
  - 截图：`f143-runtime-tasks-1440.png`（浅色）/ `f143-runtime-tasks-created-1440.png`（创建态）/
    `f143-runtime-tasks-dark-1440.png`（暗色）。

## 复用到 workspace 任务面板（延伸）

- 共用模块：`packages/superagentteam-web/src/components/tasks/taskBoard.tsx` —— 分组定义
  （`STATUS_GROUPS` / `ARCHIVED_GROUP`）、`GroupGlyph` / `TaskGroupHead`、折叠态读写
  （`readCollapsed` / `writeCollapsed`）、搜索匹配 `matchesTaskQuery`、五类任务类型匹配
  `matchesTaskTypeFilter`、`TASK_TYPE_FILTER_OPTIONS`；`TasksPage` 与 `TasksPane` 共用同一份。
- `TasksPane` 适配：pane 是 thread-scoped 窄栏 → 默认折叠态为 进行中/阻塞中/待办 展开、
  已完成/已归档 折叠（打开即可见待办）；折叠态独立 localStorage `sat-tasks-pane-collapsed-v1`；
  无「归属对话」字段（当前 thread）；旧 3 选项「契约任务筛选」换成 5 选项「任务类型筛选」；
  新增搜索框、负责人筛选、「显示已归档」勾选（归档组默认隐藏）；创建（新建任务 / 跟踪 PR /
  跟踪 Issue）后展开「待办」+ `is-flash` 高亮 + notice「已创建任务：…」。
- 保留：pane 既有卡片操作（状态/负责人 select、编辑、交接、删除、历史、PR/Issue/等待、
  定时触发、来源消息）与「跟踪 PR / 跟踪 Issue」表单。
- PR #677 merged `85f4121ab`（reviewed exact HEAD `971f5521c`，砚砚 approve，P1/P2 零，
  2 条 P3 放行）；PR CI run `53145356591` 7/7 绿、post-merge CI run `53145860243` success；
  runtime 部署 `85f4121ab`（boot 376，health ready）。
- Playwright 真实页面（`localhost:3005/thread/thread:5b31fd4bd77066ece8aa6da3ad6f7692?pane=tasks`）：
  - 任务 26：进行中 0 / 阻塞中 0 展开（空组提示）、待办 2 展开、已完成 24 折叠
    （「24 项已折叠」）；勾「显示已归档」出现「已归档 0」组；
  - 搜索 `F013` → 「匹配 3 项 · 当前共 26 项」，命中组自动展开（待办 1 + 已完成 2）；
  - 任务类型「契约任务」→「没有匹配的任务」+「清除筛选」，点清除后恢复；
  - 创建：`新建任务` → 填标题创建 → notice「已创建任务：…」+ 任务 27 + 待办 3 展开 +
    新任务 `is-flash`；用 DELETE 删除临时任务后回到 26 项无残留；
  - 折叠：点「已完成」组头展开 24 项并写 `sat-tasks-pane-collapsed-v1`（`done:false`）。
  - 截图：`f143-pane-live-1440.png` / `f143-pane-live-created-1440.png`。
