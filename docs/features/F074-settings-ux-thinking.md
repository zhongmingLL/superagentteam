---
feature_ids: [superagentteam/F074]
related_features: [superagentteam/F072, superagentteam/F073]
title: "F074: Settings UX 统一 + Agent 思考强度"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM-5.3-Flash)"]
created: 2026-12-02
updated: 2026-12-02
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
