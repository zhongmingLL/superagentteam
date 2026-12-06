---
feature_ids: [superagentteam/F074]
related_features: [superagentteam/F072, superagentteam/F073]
title: "F074: Settings UX 统一 + Agent 思考强度"
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM-5.3-Flash)"]
created: 2026-12-02
updated: 2026-12-06
architecture_cell: "identity-session"
map_delta: "add: agents.thinkingLevel; add: workers.thinking_level"
source_decision: "operator 2026-12-02：Settings 页三项问题——Agent 思考强度、Settings 栏宽度/拖动与品牌对齐、Accounts/Agents 字体位置统一。"
---

# F074: Settings UX 统一 + Agent 思考强度

## Why

Settings 页当前存在三类体验/能力缺口：

1. 新建/编辑 Agent 时没有思考强度（pi `--thinking`）设置，模型调用无法按 agent 调整 reasoning effort；
2. Settings 左栏宽度（220px）与 thread 侧栏（280px）不一致，右边界不可拖动，
   `SuperAgentTeam Settings` 与 thread 侧栏品牌位置不齐；
3. Accounts/Agents 页面字体大小、行高、行内对齐不统一，视觉忽大忽小/忽高忽低。

## 范围

### Phase A：Settings 布局与排版统一（web-only）

- Settings 左栏默认 280px，与 thread 侧栏一致；右边界可拖动（240–360px）
  并 localStorage 持久化；双击复位 280。
- 品牌区（SuperAgentTeam / Settings）位置与 thread 侧栏对齐。
- Accounts / Agents 统一字体、行高、行内对齐、section header 尺寸。
- 390 下保持横向导航，隐藏拖动 handle。

### Phase B：Agent 思考强度

- `AgentConfig.thinkingLevel?: "off"|"minimal"|"low"|"medium"|"high"|"xhigh"|"max"`。
- 新建/编辑 Agent 增加「思考强度」下拉：跟随默认 / 各档位。
- catalog/API/AgentView 持久化与展示。
- QueueProcessor 将 agent thinkingLevel 传入 PreparedDispatch / WorkerPoolKey；
  workers 表新增 `thinking_level`（migration 012）；worker 复用按 level 区分。
- PiWorkerSpawnPort 在 level 非空时传 `--thinking <level>`。

## 非目标

- thread 级 effort 覆盖（F073 之后的 thread effort/ speed 仍不做）。
- 模型能力矩阵/自动降级；由 pi CLI 校验非法 level。
- Accounts 凭据/表单功能变更。

## 验收标准

- [x] AC1：Settings 左栏默认 280px、可拖 240–360、复位 280、刷新保持；品牌位置与 thread 侧栏一致。
- [x] AC2：Accounts/Agents 标题、正文、meta、输入字号/行高/对齐统一；1440/390 无溢出。
- [x] AC3：Agent 新建/编辑可选择思考强度并持久化；列表/详情可见。
- [x] AC4：Agent 思考强度随 invocation 传入 worker，worker 启动参数含 `--thinking`；不同 level 不复用同一 worker。
- [x] AC5：daemon/web 测试 + E2E 覆盖设置、持久化、worker 参数。
- [x] AC6：`npm run check` 绿。

## AC-E2E（0021）

- B: `packages/superagentteam-daemon/test/f074-thinking-level.test.ts`
  （catalog/AgentView thinkingLevel、worker pool key、pi spawn 参数）。
- U: `packages/superagentteam-web/e2e/tests/f074-settings-ux.spec.ts`
  （Settings 栏拖动/复位、Agent 思考强度保存/回显）。
- P: n/a — 无调度/写路径变更（仅 worker 启动参数与配置字段）。

## 实现与验证

### Phase A — Settings 布局与排版（web-only）

- 左栏默认 280px（与 thread 侧栏一致），`240–360px` 可拖，双击复位；
  localStorage key `superagentteam:settings-nav-width`。
- 左侧 nav 与右侧内容各自滚动，拖动 handle 位于 nav 右边界（`role="separator"`），
  `900px` 以下切为单列并隐藏 handle。
- Accounts / Agents 的 section 标题、正文、meta、输入框与行内对齐通过统一 CSS 规则收敛，
  不再受各面板局部字号影响。

### Phase B — Agent 思考强度（shared + daemon + web）

- `AgentConfig.thinkingLevel`（`off|minimal|low|medium|high|xhigh|max`，缺省 = provider 默认）。
- catalog / `/api/agents` create+update 校验并持久化；`thinkingLevel: null` 清除。
- QueueProcessor → PreparedDispatch → WorkerPoolKey 全链传递；
  migration 012 为 `workers.thinking_level`（CHECK 约束），worker 复用按 level 区分。
- `buildPiWorkerArgs()` 在 level 非空时追加 `--thinking <level>`。
- Agent 编辑器新增「思考强度」下拉；列表项展示 `thinking:<level>`。

### 验证证据（2026-12-02）

- `npm test --workspace @superagentteam/daemon`：103 files / 640 passed（5 skipped）。
- `npm test --workspace @superagentteam/web`：44 files / 235 passed。
- 全量 E2E：26/26 passed（含 F074 拖动/复位、思考强度保存、reload 回显）。
- `NODE_ENV=development npm run check`：绿（biome、doc-index、daemon-layout、
  ts-imports、entry-graphs、tsc、check:web、browser-smoke）。
- 实机截图：`docs/design/F074/f074-settings-1440.png`、
  `docs/design/F074/f074-agent-thinking-1440.png`、`docs/design/F074/f074-settings-390.png`。
- PR [#345](https://github.com/zhongmingLL/superagentteam/pull/345)：reviewed HEAD
  `e3ad2ab50`，砚砚 approve，CI 6/6；merge commit `5f09c5f0e`。
- Runtime 部署 `5f09c5f0e`：`f018_schema_migrations` 12 条（含 `agent-thinking-level`），
  `workers.thinking_level` 存在，3005=200；实机只读验收 Settings 280px + 拖动柄 +
  `思考强度` 8 选项（跟随默认 + 7 档）。

## Follow-up — Settings 与 thread 共享列表栏（2026-12-06）

operator 2026-12-06 live 反馈：Settings 向 thread 设计靠齐；列表栏与内容栏两根分界线
合成一根；四栏结构保持一致；thread 列表栏与 Settings 列表栏宽度双向联动；手机端去掉
`Back to threads`。本 follow-up 归属 F074，不新开 feature。

### What

- 抽取 `useSharedSidebarWidth`（`src/lib/sidebar-width.ts`）：key
  `superagentteam:sidebar:width`，默认 260、范围 220–420、双击复位 260；ThreadSidebar
  与 SettingsPage 共用。拖动中只更新内存，mouseup 才写 localStorage；`storage` 事件
  支持跨 tab 同步。原 F074 AC1 的 280/240–360 由本 follow-up 更新。
- Settings 分界线：保留 nav `border-right: 1px`；resize handle 不再绘制伪线，hover/拖动
  时也不会出现蓝色提示线，只保留一条分界线。
- Settings 标题：移除 `SuperAgentTeam` eyebrow；移除 `Back to threads`（含手机端）。
- 四栏骨架保持一致：nav rail 72px 固定 + 列表栏共享宽度 + 内容区自适应；Settings 没有
  thread-scoped 右栏内容，右栏保持收起，不新增 Settings 专用右栏。
- 390：Settings 顶部 Accounts/Agents 导航 + 内容；无 eyebrow、无 back、无横向溢出。

### Acceptance

- [x] AC-F074-F1: Settings/Thread 列表栏共享默认 260、220–420、双击复位；双向持久化。
- [x] AC-F074-F2: Settings 列表/内容之间只显示一条 1px 分界线；hover/拖动不出现额外蓝线。
- [x] AC-F074-F3: Settings header 无 eyebrow、无 Back to threads；390 无溢出。
- [x] AC-F074-F4: 单测/E2E 覆盖共享宽度、单线、无 back/eyebrow、390。

### Verification

- Web: 50 files / 291 tests passed；typecheck + Vite build passed。
- Browser E2E: F074 2/2（拖动/复位、思考强度、Settings↔Thread 宽度联动）；full suite 50/50。
- Design screenshots: `docs/design/F074/f074-settings-before-1440.png`、
  `f074-settings-shared-260-1440.png`、`f074-settings-shared-320-1440.png`、
  `f074-thread-shared-320-1440.png`、`f074-settings-390.png`。
- PR #417 merged `a8aa77fca`（砚砚 approve @ `446400902`，CI 7/7）。
- PR #419 merged `b06d1c14a`（砚砚 approve @ `079e75069`，CI 7/7）：移除 resize
  handle 的 hover 伪线，拖动时不再出现蓝线。

### Live acceptance（2026-12-06）

- #417 runtime 3005/3014 updated to `a8aa77fca`（bootSequence 192）；#419 最终更新到
  `b06d1c14a`（bootSequence 194）；`runtime status --check-write`
  health/write path ok。
- Settings 初始 260px；nav 只有 1px border-right，resize 伪线 `rgba(0,0,0,0)`；无 eyebrow/back。
- 双向联动实测：Settings 拖到 300 → localStorage=300 → thread 侧栏读 300；thread 拖到
  320 → 回到 Settings 为 320。
- 390：无 Back to threads、无 eyebrow、无横向溢出。
- 拖动蓝线：Settings/Thread 两侧 handle 的 `::after` 均为 `content:none`、背景透明；
  hover 与拖动中实拍均无蓝线。
- Screenshots: `docs/design/F074/f074-live-settings-1440.png`、
  `f074-live-settings-320-1440.png`、`f074-live-thread-320-1440.png`、
  `f074-live-settings-390.png`、`f074-live-resize-drag-settings.png`、
  `f074-live-resize-drag-thread.png`。
- Closed 2026-12-06（thread close）：本 feature 全部 live 验收完成。
