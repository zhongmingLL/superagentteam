---
feature_ids: [F084]
related_features: [F072, F073, F083, F085]
topics: [thread-sidebar, new-conversation, project-grouping, ux]
doc_kind: spec
status: done
created: 2026-12-05
---

# F084: Thread sidebar & new conversation — Clowder parity

> Status: done — PR #406 merged `8a4ebee69`; follow-up #1 = F085 (#409/#410, live `c0ef41c8e`); follow-up #2 = 可拖拽侧栏 + Clowder 式顶栏 (#412 merged `c98bba01d`); follow-up #3 = 成员/时间行 + 顶栏单线（#414/#415/#419/#421, live `ddc8cd39a`）| Owner: 宪宪 | Closed 2026-12-06

## Why

operator 2026-12-05 反馈：新建对话弹窗太简陋；侧栏视图 tab 的蓝色底条不符合
Clowder 的视觉；项目视图把完整路径平铺成组标题、每行又重复一次路径，难扫读。
本 feature 复用 Clowder 的交互结构，落到 SuperAgentTeam 已有能力上。

## What

1. **新建对话弹窗**
   - 顶部是对话标题输入；项目选择列表来自已加载 thread 的去重项目路径。
   - 每个项目显示目录图标、项目名和完整路径，选中态用勾选圆圈表示。
   - 保留手动路径输入；项目列表与输入框共享同一个 selection。
   - 打开时默认选中最近活跃项目；支持「创建后置顶」。
   - 支持选择默认 Agent（`preferredAgents`），创建后保存。
   - 不再显示 Clowder 的「关联 Feature」和「大厅（无项目）」：SuperAgentTeam
     的 backlog API 当前为空桩，daemon 创建 thread 也要求真实绝对目录，不做假选项。
2. **侧栏视图 tab**
   - 去掉 active tab 的蓝色底部亮条，保留柔和 pill 背景 + 主色文字。
   - F085 follow-up 改为 1px 主色边框。
3. **项目视图**
   - 按项目分组，组头显示折叠箭头、目录图标、项目名（basename）、thread 数、
     快捷新建按钮；完整路径只放在 title tooltip。
   - group 内 thread 行不再重复完整路径。
   - F085 follow-up 将行内去路径扩展到所有视图。
   - group 可折叠；搜索时自动展开以显示命中项。

## Acceptance Criteria

- [x] AC-1: 新建对话弹窗展示已有项目列表；选择项目后创建使用该路径；手动路径输入仍可用。
- [x] AC-2: 新建对话支持标题、创建后置顶、默认 Agent，并在创建成功后保存。
- [x] AC-3: 项目视图组头显示项目名与 thread 数，组内行不重复完整路径；组可折叠，快捷新建预填项目路径。
- [x] AC-4: 侧栏 active tab 无蓝色底条；1440/390 实机无水平溢出。
- [x] AC-5: 新增/更新 web 单测与浏览器 E2E，截图归档到 `docs/design/F084/`。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-web/test/new-thread-dialog.test.tsx`、`thread-sidebar.test.tsx`、`projects.test.ts` 覆盖创建参数、项目分组、折叠、快捷新建 prefill。
- U: `packages/superagentteam-web/e2e/tests/f084-thread-sidebar.spec.ts` 在真实浏览器创建对话、切换项目视图、折叠/快捷新建，并截取 1440/390。
- P: 不涉及 runtime/A2A 数据面；项目列表由已加载 thread 派生，创建/置顶/Agent 走既有 API；无新增持久化或迁移。

## Reuse & divergence

- 参考实现：Clowder `ThreadSidebar/DirectoryPickerModal.tsx`、`ProjectOption.tsx`、`SectionGroup.tsx`。
- 复用契约：标题优先、项目列表主操作、选中态、创建后置顶、默认 Agent。
- 有意差异：
  - 不实现「大厅（无项目）」——SuperAgentTeam thread 必须有真实绝对项目路径。
  - 不实现「关联 Feature」——`/api/backlog/items` 当前是空桩。
  - 内嵌文件夹浏览器当时未做；已由 F084 follow-up #1（F085）通过
    `GET /api/projects/browse` 补上。

## Dependencies

- 既有 `GET /api/threads`、`POST /api/threads`、`PATCH /api/threads/:id`（pinned / preferredAgents）。
- 既有 `GET /api/agents`。

## Risk

- 项目列表由已加载 thread 派生；首次启动没有任何 thread 时只能手动输入路径（如实提示）。
- 置顶/Agent 保存失败时 thread 已创建：用稳定 idempotency key + 缓存已创建 thread，重试只补设置，避免重复创建。

## Open Questions

- 项目名重命名/项目级操作未纳入本版。
- P4（砚砚 review）：settings 失败后用户再改标题，重试只补设置、不会重新提交标题（化妆品级，记 v2）。
- P4（砚砚 review）：agents 容器可补 `role="group"`；listbox 方向键导航未实现（Enter/Space 可用，v2）。

## Follow-up #1 — F085（2026-12-05/06）

F085 是 F084 的 follow-up #1，不再作为独立产品 feature 叙述：

- 项目路径文件夹浏览（`GET /api/projects/browse`）、所有会话行去项目路径、
  视图 tab 细蓝边框、上滚自动加载历史。
- PR #409 merged `6d253cb4b`；follow-up #410 merged `c0ef41c8e`；live 3005/3014
  verified @ `c0ef41c8e`（bootSequence 183）。
- 细节与证据见 [`F085-thread-ui-follow-up.md`](F085-thread-ui-follow-up.md)。

## Follow-up #2 — 可拖拽侧栏 & Clowder 式顶栏（2026-12-06）

operator 2026-12-05 live 反馈：thread 列表栏右侧可拖动；变窄时导航项像 Clowder
一样横向滚动；thread 名前的图标去掉；thread 页顶部去掉项目路径和 Agents 按钮，
左侧加收起侧栏按钮，增加 SUPERAGENTTEAM，下面放 thread 名 + 项目名。

### What

- 侧栏宽度 220–420px 可拖拽，双击复位，localStorage 持久化；desktop 可通过顶栏
  按钮收起/打开。
- 视图 tabs 横向滚动；溢出时出现左右箭头，箭头占位不遮挡 tab。
- Thread 行去掉彩色头像，只保留标题/时间/状态。
- 顶栏改为两行：`SUPERAGENTTEAM` 品牌行（含收起侧栏按钮），下面是 thread 名 +
  项目 basename chip + workspace/theme；移除 Agents 按钮和 thread header 的完整路径。
- Agents 按钮移除后仍保留 agent store 的后台加载/轮询，避免 agent 显示名退化。

### Acceptance

- [x] AC-F2-1: 侧栏可拖拽 220–420px，双击复位，窄宽时 tabs 可横向滚动且有左右箭头。
- [x] AC-F2-2: thread 行无头像；所有视图不显示项目路径。
- [x] AC-F2-3: thread 页顶部显示 SUPERAGENTTEAM + thread 名 + 项目名，无完整路径/Agents；顶栏按钮可收起/打开侧栏。
- [x] AC-F2-4: 1440/390 E2E 与截图覆盖。

### Verification

- Web: 49 files / 284 tests passed；typecheck + Vite build passed。
- Browser E2E: `f084-followup-2-sidebar-header.spec.ts` 1/1；full suite 48/48。
- Screenshots: `docs/design/F084/f084-followup2-header-1440.png`、
  `f084-followup2-sidebar-narrow-1440.png`、`f084-followup2-header-390.png`、
  `f084-followup2-sidebar-390.png`。
- PR #412: CI 7/7 green；砚砚 approve @ `fef4882e7`；merged `c98bba01d`。

### Live acceptance（2026-12-06）

- Runtime 3005/3014 updated to `c98bba01d`（bootSequence 185）；`runtime status --check-write`
  health/write path ok。
- 1440：顶栏两行（`SUPERAGENTTEAM` + thread 名 + `codeteam` chip），完整路径只在 chip
  tooltip；无 Agents 按钮；thread 行无头像。
- 侧栏拖拽 280→220，localStorage `superagentteam:sidebar:width=220`；双击复位 280；
  收起后 `is-collapsed`/`display:none`，打开恢复 280。
- 220 宽 tabs `scrollLeft` 0→51，向右箭头可用且不遮挡文本。
- 390：收起侧栏后的顶栏布局正常；抽屉 320px 从左滑入，`关闭侧栏` 可关闭。
- Settings Accounts 正常加载（3 accounts / 4 agents），移除 Agents 按钮未影响
  accounts/agent 数据。
- Screenshots: `docs/design/F084/f084-live-3005-followup2-header-1440.png`、
  `f084-live-3005-followup2-sidebar-narrow-1440.png`、
  `f084-live-3005-followup2-header-390.png`、
  `f084-live-3005-followup2-sidebar-390.png`。

## Follow-up #3 — 两行 thread 行 & 统一顶栏（2026-12-06）

operator 2026-12-05/06 live 反馈：视图 tabs 箭头未出现时仍占位；项目视图要显示
项目数并提供展开全部/折叠全部；thread 行成员信息要像 Clowder 一样进入列表；
品牌与 thread 行间距、顶栏宽度/分隔线、首页未选 thread 的顶栏都要统一；时间改成
等长的 `1分前 / 1时前 / 1天前`。

### What

- 视图 tabs 箭头改为按需浮层：不溢出时不渲染，不占布局；滚动中左右箭头浮在
  tabs 上，不挤压内容。
- 项目视图 section 改为 `PROJECTS` + 展开全部/折叠全部 + 项目数；搜索时项目组
  自动全展开，两个按钮 disabled。
- Thread 行改为两行：
  - 第一行：`pin + 标题 + 更多操作`；
  - 第二行：participant 成员头像（20px 圆 + `--st-text-caption` initials，最多 4 个，
    超出 `+N`）+ 时间；
  - 两行左对齐；时间中心与更多操作中心对齐；无成员 thread 仍保留第二行时间。
  - typography：0.5/7/8.5/9px 等新字号全部收敛到 `--st-text-*` token；头像由 design
    原稿的 16px 放大到 20px，以满足 10.5px 可读下限（不设例外）。
  - 注：follow-up #2 删除的是 thread 自身彩色头像；本 follow-up 新增的是
    `thread.participants` 的成员头像，两者不同。
- 时间使用 compact formatter：`1分前 / N分前 / N时前 / N天前 / N月前 / N年前`；
  只用于 thread 行，不改全局消息时间。
- 顶栏统一：`SUPERAGENTTEAM`（17px 主色）+ 第二行 thread 名 · 项目名；未选 thread
  显示 `choose a thread`；移除 S logo；顶栏底部 1px 分隔线；1440 高 61px、
  390 高 53px；侧栏 `SuperAgentTeam` eyebrow 删除。
- 侧栏默认宽度 280 → 260（仍在 220–420 可拖拽范围内）。

### Acceptance

- [x] AC-F3-1: 箭头不占位；项目视图显示 PROJECTS 工具条，展开/折叠全部可用，搜索时禁用。
- [x] AC-F3-2: thread 行两行左对齐：pin+标题+更多 / 成员+时间；时间中心与更多操作中心一致。
- [x] AC-F3-3: 首页与 thread 页顶栏结构一致；首页第二行 `choose a thread`；顶栏有分隔线。
- [x] AC-F3-4: compact 时间 `N分前 / N时前 / N天前`，长度稳定。
- [x] AC-F3-5: 1440/390 E2E 与截图覆盖。

### Verification

- Web: 50 files / 290 tests passed；typecheck + Vite build passed。
- Browser E2E: `f084-followup-3-thread-header.spec.ts` 1/1；full suite 49/49。
- Screenshots: `docs/design/F084/f084-followup3f-thread-1440.png`、
  `f084-followup3f-sidebar-1440.png`、`f084-followup3f-home-1440.png`、
  `f084-followup3f-home-390.png`；E2E 截图 `f084-followup3-e2e-*.png`。
- PR #414 merged `12ffba607`（砚砚 approve @ `0c7d12d37`，CI 7/7）；follow-up fix #415
  merged `efd157c3f`（移除主 thread 页重复成员条）。

### Live acceptance（2026-12-06）

- Runtime 3005/3014 updated to `efd157c3f`（bootSequence 190）；`runtime status --check-write`
  health/write path ok。
- 首页：`SUPERAGENTTEAM` + `choose a thread`，无 topbar logo；1px 分隔线中心 = 新对话卡片
  中心（1440 实测 886 = 886）。
- 项目视图：`PROJECTS` + 展开全部/折叠全部 + 项目数 2；折叠后 0 行，展开后 7 行；
  260 宽下左箭头不渲染、右箭头浮层可用。
- thread 页：`queue-测试 · codeteam`；主页面成员条 0（不再重复）；列表 active 行
  成员头像 4 个、时间 `1天前`，时间中心与更多操作中心相差 2px。
- 390：顶栏 54px、无横向溢出、抽屉 320px；`PROJECTS` 工具条与项目数正常。
- Screenshots: `docs/design/F084/f084-live-3005-followup3-home-1440.png`、
  `f084-live-3005-followup3-thread-1440.png`、`f084-live-3005-followup3-home-390.png`、
  `f084-live-3005-followup3-sidebar-390.png`。

## Follow-up fix — Thread 顶栏单线（2026-12-06）

operator live 反馈：首页顶栏下是一条细线，thread 页顶栏下多了一条 `st-thread-divider`，
两条叠在一起不一致。修复：移除 ThreadPage 的额外 divider，统一只保留 topbar 的
1px `border-bottom`；E2E 断言 thread 页 `.st-thread-divider` 数量为 0。
PR #421 merged `ddc8cd39a`（砚砚 approve @ `76c4e668d`，CI 7/7）。

### Live acceptance（2026-12-06）

- Runtime 3005/3014 updated to `ddc8cd39a`；web preview rebuild + `runtime restart`。
- 首页与 thread 页顶栏均为单条 1px `border-bottom`（rgb(226, 232, 240)）；thread 页
  `.st-thread-divider` 数量 0，无第二条叠线。
- 390：无横向溢出，顶栏同样单线。
- Screenshots: `docs/design/F084/f084-live-3005-topbar-home-1440.png`、
  `f084-live-3005-topbar-thread-1440.png`、`f084-live-3005-topbar-thread-390.png`。

## Verification

- Web: `npm test --workspace @superagentteam/web` — 48 files / 277 tests passed.
- Typecheck/build: `npm run typecheck --workspace @superagentteam/web`、`npm run build --workspace @superagentteam/daemon --workspace @superagentteam/web` passed.
- Browser E2E: `f084-thread-sidebar.spec.ts` 1/1 passed（隔离 3007/3016，真实创建 thread、置顶、项目折叠）。
- Screenshots: `docs/design/F084/f084-project-groups-1440.png`、`f084-new-thread-dialog-1440.png`、`f084-new-thread-dialog-390.png`、`f084-project-groups-390.png`。
- Docs: `npm run check:doc-index` passed（94 feature docs / 84 BACKLOG rows）。
- CI: PR #406 7/7 green; 砚砚 approve @ `2f4fcfee0`; merged `8a4ebee69`。
- Live: 3005/3014 restarted to `b78b6fec6`（bootSequence 179, health runningRevision 一致）；真实项目视图/弹窗 1440+390 验收通过，未创建真实 thread。
