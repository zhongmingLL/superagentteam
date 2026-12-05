---
feature_ids: [F084]
related_features: [F072, F073, F083, F085]
topics: [thread-sidebar, new-conversation, project-grouping, ux]
doc_kind: spec
status: active
created: 2026-12-05
---

# F084: Thread sidebar & new conversation — Clowder parity

> Status: implemented — PR #406 merged `8a4ebee69`; reviewed @ `2f4fcfee0`; CI 7/7; live verified on 3005/3014 @ `b78b6fec6` | Owner: 宪宪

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
  - 不实现内嵌文件夹浏览器——尚无 `/api/projects/browse`；需要新 daemon 契约，记 v2。

## Dependencies

- 既有 `GET /api/threads`、`POST /api/threads`、`PATCH /api/threads/:id`（pinned / preferredAgents）。
- 既有 `GET /api/agents`。

## Risk

- 项目列表由已加载 thread 派生；首次启动没有任何 thread 时只能手动输入路径（如实提示）。
- 置顶/Agent 保存失败时 thread 已创建：用稳定 idempotency key + 缓存已创建 thread，重试只补设置，避免重复创建。

## Open Questions

- 文件夹浏览器是否值得新增有边界的 `/api/projects/browse` 契约（v2 再评估）。
- 项目名重命名/项目级操作未纳入本版。
- P4（砚砚 review）：settings 失败后用户再改标题，重试只补设置、不会重新提交标题（化妆品级，记 v2）。
- P4（砚砚 review）：agents 容器可补 `role="group"`；listbox 方向键导航未实现（Enter/Space 可用，v2）。

## Verification

- Web: `npm test --workspace @superagentteam/web` — 48 files / 277 tests passed.
- Typecheck/build: `npm run typecheck --workspace @superagentteam/web`、`npm run build --workspace @superagentteam/daemon --workspace @superagentteam/web` passed.
- Browser E2E: `f084-thread-sidebar.spec.ts` 1/1 passed（隔离 3007/3016，真实创建 thread、置顶、项目折叠）。
- Screenshots: `docs/design/F084/f084-project-groups-1440.png`、`f084-new-thread-dialog-1440.png`、`f084-new-thread-dialog-390.png`、`f084-project-groups-390.png`。
- Docs: `npm run check:doc-index` passed（94 feature docs / 84 BACKLOG rows）。
- CI: PR #406 7/7 green; 砚砚 approve @ `2f4fcfee0`; merged `8a4ebee69`。
- Live: 3005/3014 restarted to `b78b6fec6`（bootSequence 179, health runningRevision 一致）；真实项目视图/弹窗 1440+390 验收通过，未创建真实 thread。
