---
feature_ids: [superagentteam/F072]
related_features: [superagentteam/F018, superagentteam/F057]
title: "F072: Thread 设置 P0 — 设置面板 / 置顶收藏 / 软删除回收站 / 标签"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-01
updated: 2026-12-02
architecture_cell: "thread-navigation"
map_delta: "add: threads.pinned_at, threads.favorited_at, labels, thread_labels"
source_decision: "operator 2026-12-01：按 Clowder thread 设置分析先做 P0（设置面板 + 置顶/收藏 + 软删除/回收站 + 标签 + 重命名/路径展示）。"
---

# F072: Thread 设置 P0

## Why

SAT 当前 thread 只有创建、列表、详情、重命名、已读/未读；operator 无法像
Clowder 那样管理对话：不能置顶、收藏、打标签、软删除后恢复，也没有一个集中
的对话设置入口。F072 P0 补齐日常 thread 管理的最小闭环。

## 范围（P0）

1. **Thread 设置面板**：从对话行菜单打开右侧 drawer；展示项目路径（只读）、
   对话名编辑、置顶/收藏开关、标签管理、删除入口。
2. **置顶 / 收藏**：持久化 `pinned_at` / `favorited_at`；侧栏置顶对话排在最前，
   收藏与置顶有可见标记。
3. **标签**：用户级标签 CRUD（名称 + 颜色）；thread 可多选标签；侧栏显示标签
   chips 并可按标签过滤。
4. **软删除 / 回收站**：删除只写 `deleted_at`；回收站列出已删除对话并可恢复。
5. **重命名 / 项目路径展示**：复用现有重命名；设置面板展示只读 projectPath。

## 非目标（P0）

- 项目路径修改（影响 worker cwd，另立 feature）。
- 对话目标（goal）、思考/速度档位、默认 agent（F073 已实现）、threadMetadata。
- 导出图片、回放剧场、整理 Group、批量操作。
- 永久硬删除。

## 验收标准

- [ ] AC1：行菜单「对话设置」打开 drawer，展示 projectPath 且可改标题。
- [ ] AC2：置顶/收藏即时生效并持久化；刷新后仍在；置顶排在最前。
- [ ] AC3：可创建/删除标签、给 thread 绑定/解绑；侧栏显示标签 chips，
      点击标签只显示绑定了该标签的对话。
- [x] AC4：删除对话前弹出 Clowder 风格确认 dialog；取消不发 DELETE；确认后从正常列表消失、进入回收站；恢复后回到正常列表。
- [ ] AC5：所有写操作校验 CSRF 与 owner；跨用户访问返回 403/404。
- [ ] AC6：daemon API 测试 + web store/组件测试 + E2E 覆盖上述路径。

## 风险

- **数据面**：新增 migration（threads 两列 + 两张表），必须可重复启动、
  不影响已有数据；用隔离 data dir 验证。
- **UI 面**：drawer/标签/回收站涉及侧栏交互；需要 1440/390 实机验收。
- **范围**：P0 不碰 goal/effort/speed，避免引入 provider 能力依赖。

## AC-E2E（0021）

- B: `packages/superagentteam-daemon/test/f072-thread-settings.test.ts`
  （pin/favorite/labels、软删除/回收站/恢复、CSRF/非法输入/无部分写入）。
- U: `packages/superagentteam-web/e2e/tests/f072-thread-settings.spec.ts`
  （设置 drawer → 置顶/收藏 → 新建标签 → 删除 → 回收站恢复）；视觉证据
  `docs/design/F072/`。
- P: n/a — 无调度/写路径变更。

## 实现与验证（本地，待合并）

- migration 009：`threads.pinned_at/favorited_at` + `labels/thread_labels`。
- API：`PATCH /api/threads/:id` 扩展 title/pinned/favorited/labels；
  `DELETE /api/threads/:id` 软删除；`POST /api/threads/:id/restore`；
  `GET /api/threads?deleted=true` 回收站；`GET/POST /api/labels`、
  `DELETE /api/labels/:id`（owner 隔离 + CSRF）。
- Web：对话设置 drawer（portal 到 body，390 可用）、行菜单置顶/收藏/删除、
  标签 chips + 侧栏筛选、回收站恢复；置顶对话排在列表最前。
- 验证：daemon 632/632、web 229/229、E2E 24/24、`npm run check` 绿。
- 截图：`docs/design/F072/f072-settings-1440.png`、
  `f072-settings-390.png`。

## 合入与部署

- PR #339 merged `d7bd90dbd`；reviewed HEAD `f79219b40`；砚砚 approve
  （migration 009 / PATCH 边界 / 软删除链 / Web 级联 / 测试真实性五重点）；
  CI 6/6。
- runtime worktree ff-only 到 `d7bd90dbd`；daemon+web 重建并重启；migration
  009 应用（9/9）；3005 200。
- 实机可逆验收（a2a-测试 thread）：设置 drawer 打开、pin/unpin、
  favorite/unfavorite、创建/删除临时标签，最终状态还原。
- 截图：`docs/design/F072/f072-settings-1440.png`、
  `f072-settings-390.png`。

## Follow-up（2026-12-02：侧栏 UI 重排）

operator 实机反馈 3 点：

1. **回收站移到底部**：从 THREADS 标题右侧移到 thread 列表最下方的固定 row，
   显示已删除数量（与 Clowder 一致）。
2. **搜索下增加视图导航**：置顶 / 最近 / 项目 / 收藏 / 标签；项目视图按
   `projectPath` 分组，标签视图显示标签 chips。
3. **行左侧 hover pin 快捷按钮**：默认隐藏，hover/focus 出现；已置顶对话
   常显；点击直接 pin/unpin，不触发导航；标题旁的 pin 标记移除。
4. **移除底部 operator/local dev 档案条**：侧栏底部只保留回收站入口。

验证：web 233/233、E2E 25/25、`npm run check` 绿；截图
`docs/design/F072/f072-sidebar-ui-1440.png`、
`f072-sidebar-ui-390.png`。

## Follow-up（2026-12-02：删除确认弹窗）

operator 实机反馈删除入口仍是 inline 两段式，不像 Clowder。改为共享
`DeleteThreadDialog`：

- 行菜单「删除对话」和设置 drawer 的删除按钮都打开同一个 modal；标题
  「确认删除对话」、对话名、回收站说明、取消 / 移入回收站。
- 取消、Esc、点击遮罩都不发 DELETE；确认后才软删除；失败在 dialog 内显示错误。
- 打开时 focus 取消按钮；`aria-modal` / `aria-labelledby`；dialog z-index 高于设置 drawer。

验证：web 44 files / 238 passed；`f072-thread-settings.spec.ts` 覆盖取消/确认；
`npm run check` 绿。
- PR [#355](https://github.com/zhongmingLL/superagentteam/pull/355) merged `9900dde3`；
  墨墨 approve @ `d706071bf`，CI 6/6。
- runtime 3005 部署 `9900dde3`（bootSequence 132）；实机打开「queue-测试」删除弹窗并取消，
  弹窗关闭、thread 未删。
