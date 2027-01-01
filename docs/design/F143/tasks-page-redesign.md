# F143 Tasks 页面重设计 — 设计稿

Status: design approved（operator 2027-01-01「可以」）· 宪宪

- Feature spec：`docs/features/F143-tasks-page-redesign.md`
- 可交互 HTML 稿：`docs/design/F143/tasks-page-mockup.html`（可点组头折叠/展开、点 `+ 新建任务` 展开表单；`?dark=1` / `?composer=1`）
- 截图（1440，Playwright）：
  - `f143-tasks-page-1440.png`（浅色：状态折叠分组 + 搜索 + 筛选 + 新建任务）
  - `f143-tasks-page-composer-1440.png`（「+ 新建任务」展开态）
  - `f143-tasks-page-dark-1440.png`（暗色）

## 0. 一句话

`/tasks` 从「状态 tabs + 平铺列表」改为**按状态折叠分组**的账本：先看状态分布（进行中/阻塞中/待办/已完成），
再搜索 / 按类型与负责人筛选，最后可在页内直接创建任务。

## 1. 参考与现状

- Clowder `TaskBoardPanel`：状态分组（进行中 ◉ / 阻塞中 ⊘ / 待办 ○ / 已完成 ●）+ 数量 pill +
  折叠时「N 项已折叠」；阻塞组浅红底带；折叠态存 localStorage；`+ 新任务` composer（标题 + 说明）。
- SAT 现状：`/tasks` 顶部状态 tabs（未完成/全部/待办/进行中/阻塞/完成）+ 任务类型/负责人/已归档筛选
  + 平铺列表（无分组、无搜索、无页内创建）；`GET /api/global-tasks` 支持 status/kind/contract/
  ownerAgentId/limit(≤200)/includeArchived（默认 limit 50 → 100）。

## 2. 页面结构

```
Tasks · 跨对话查看所有任务。按状态分组折叠；点对话可回到原 thread 的任务面板处理。   [刷新] [+ 新建任务]

[ 🔍 搜索任务：标题 / 说明 / 对话 / F 号 / 负责人 ]  [任务类型 ▾]  [负责人 ▾]  ☐ 显示已归档
共 N 项 · 按状态分组

┌ ◉ 进行中  2  ▾ ────────────────────────────────────────────────────────────┐
│ [任务卡]                                                                   │
│ [任务卡]                                                                   │
└────────────────────────────────────────────────────────────────────────────┘
┌ ⊘ 阻塞中  1  ▾  （浅 danger 底带）──────────────────────────────────────────┐
│ [任务卡]                                                                   │
└────────────────────────────────────────────────────────────────────────────┘
┌ ○ 待办    5  ▸  5 项已折叠 ─────────────────────────────────────────────────┐
└────────────────────────────────────────────────────────────────────────────┘
┌ ● 已完成 30  ▸  30 项已折叠 ────────────────────────────────────────────────┐
└────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 状态折叠组

- 固定顺序：进行中（doing）→ 阻塞中（blocked）→ 待办（todo）→ 已完成（done）；
  勾「显示已归档」时置底多一个「已归档」组（`archivedAt != null`）。
- 组头：状态 icon + 状态名 + 数量 pill +（折叠且有内容时）「N 项已折叠」+ 右侧 chevron
  （展开 ▾ / 折叠 ▸）；整行 button（`aria-expanded`）。
- 默认折叠态：进行中 / 阻塞中 展开；待办 / 已完成 / 已归档 折叠；折叠态写
  localStorage `sat-tasks-collapsed-v1`（跨刷新保持）。
- 空组也显示 header（count 0）；展开空组显示一行「暂无进行中任务」。
- 阻塞组用浅 danger 底带与边框强调。
- 取消顶部状态 tabs（分组已覆盖状态）；请求不带 `status`（一次拉全量，limit 200）。

### 2.2 搜索 + 筛选

- 搜索框：匹配 标题 / why / 对话标题 / relatedFeatureId / 负责人显示名（含类型标签）；
  即时过滤（本地，作用在已加载的 ≤200 条上）。
- 任务类型：F142 的单 select（全部类型 / 普通任务 / 契约任务 / PR 跟踪 / Issue 跟踪）→
  `kind=work&contract=false|true` 映射不变。
- 负责人 select、显示已归档 checkbox 保留。
- 命中时：自动临时展开有命中的组（不改 localStorage）；summary 显示「匹配 M 项（共 N 项）」；
  无结果 → 「没有匹配的任务」+「清除筛选」按钮。

### 2.3 创建任务

- 头部 `+ 新建任务`（主按钮）→ 展开 inline composer（在工具栏之上）：
  - 归属对话 *（`useThreadStore` 的 threads 列表，可搜索 select；默认选第一个）
  - 关联 Feature（可选，`F\d+` 校验）、负责人（可选 agent select）
  - 标题 *（≤200）、说明 why（可选，≤1000）
  - 类型：普通任务（契约任务带 `entrustedWork`，由 SOP / agent 流程创建）
- 提交：`POST /api/threads/:threadId/tasks` → 成功后 `refresh()` 全局列表、展开「待办」组、
  高亮新任务并提示「已创建任务：<title>」。

### 2.4 卡片

- 沿用 F142 卡片（`.st-global-task`）：标题行（`.st-global-task-main`）+ badges 行
  （类型 chip / F 号 / dispatch / custody / 执行中 / 已归档 / completion）+ why + meta（thread 链接 / 负责人 / 时间）。
- 组内不再渲染状态 pill（组头已示状态）。

## 3. 边界

- 不做：看板拖拽、/tasks 页内改状态或内联编辑（仍回原 thread 任务面板）、服务端全文搜索
  （v1 本地搜索；`total > 已加载` 时 summary 提示「显示前 N 项」）、契约任务页内创建。
- tokens：全部用 `tokens.css` 变量（light/dark 自动）。

## 4. 代码落点

- `packages/superagentteam-web/src/app/TasksPage.tsx`：分组 + 折叠 + 搜索 + 筛选 + 创建
- `packages/superagentteam-web/src/domains/tasks/global-store.ts`：limit 100 → 200
- `packages/superagentteam-web/src/styles/global.css`：F143 段（group / composer / search）
- 测试：`f143-tasks-page.test.tsx` + 既有 `tasks-page.test.tsx` 适配 + e2e（f095-global-tasks 等组展开适配）

## 5. 复用到 workspace 任务面板（TasksPane）

- 共用：`components/tasks/taskBoard.tsx`（分组定义 / `TaskGroupHead` / `GroupGlyph` / 折叠态
  读写 / 搜索匹配 / 五类任务类型匹配 / 类型筛选选项）。
- pane 适配：
  - 默认折叠态：进行中 / 阻塞中 / 待办 展开，已完成 / 已归档 折叠（打开即可见待办）；
    折叠态 localStorage 独立键 `sat-tasks-pane-collapsed-v1`（与 `/tasks` 的
    `sat-tasks-collapsed-v1` 分开）。
  - 工具栏：搜索框（标题 / 说明 / F 号 / 负责人 / 类型标签）+ 任务类型（5 选项）+ 负责人筛选 +
    显示已归档（勾选后置底出现「已归档」组）；搜索/筛选命中自动展开组 + 「匹配 M 项 · 当前共 N 项」；
    无结果「清除筛选」。
  - 旧 3 选项「契约任务筛选」被 5 选项「任务类型筛选」取代；旧「已完成 ×N / 已归档 ×N」折叠
    按钮被状态组头取代。
  - 创建（新建任务 / 跟踪 PR / 跟踪 Issue）成功 → `notice` + `is-flash` 高亮新任务 + 展开「待办」。
  - 保留 pane 既有能力：任务状态/负责人 select、编辑、交接、删除、历史、PR/Issue/等待、
    定时触发、来源消息跳转。
- 截图：`docs/design/F143/f143-pane-1440.png`（e2e `f143-tasks-pane.spec.ts` 生成）。
