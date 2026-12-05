---
title: "F084 thread sidebar & new conversation"
doc_kind: report
status: active
created: 2026-12-05
updated: 2026-12-06
related_features: [F084]
---

# F084 thread sidebar & new conversation

## Delivered

- 新建对话弹窗复用 Clowder 结构：标题、已有项目列表（名称 + 路径 + 选中态）、
  手动路径、创建后置顶、默认 Agent。
- 项目视图按项目分组：折叠箭头、目录图标、项目名、thread 数、快捷新建；
  组内行不再重复完整路径；搜索时自动展开命中组。
- 侧栏视图 tab 去掉蓝色底部亮条，改为柔和 pill + 主色文字。

## Evidence

- Web unit: 48 files / 277 tests passed.
- E2E: `packages/superagentteam-web/e2e/tests/f084-thread-sidebar.spec.ts` 1/1 passed.
- Typecheck/build: web typecheck + daemon/web production build passed.
- Screenshots: `docs/design/F084/`（1440/390）。
- Docs index: 94 feature docs / 84 BACKLOG rows.
- CI: PR #406 7/7 green; reviewed by 砚砚 @ `2f4fcfee0`; merged `8a4ebee69`.
- Live: 3005/3014 restarted to `b78b6fec6` (bootSequence 179); 1440/390 real-project acceptance passed without creating a live thread.

## Divergence / v2

- 未做「大厅（无项目）」：daemon 创建 thread 要求真实绝对目录。
- 未做「关联 Feature」：`/api/backlog/items` 当前是空桩。
- 未做内嵌文件夹浏览器：需要新增有边界的 `/api/projects/browse` 契约，记 v2。

## PR

- #406 merged `8a4ebee69`.
- Docs close-out #407 merged `b78b6fec6`.

## Live acceptance（2026-12-05）

- Runtime worktree updated to `b78b6fec6`; web preview rebuilt with the production
  build (no `NODE_ENV=development`; that produced a React dev bundle ~1.1MB vs
  ~755KB production).
- 运行时重启成功：health `runningRevision=b78b6fec6`，bootSequence 179；
  `runtime status --check-write` 返回 write path ok。
- Real 3005 project view: `codeteam` (4) and `codeteam-f037` (3) groups, collapse/expand,
  quick-create buttons, no per-row full paths, active tab has no inset underline.
- Real 3005 new-conversation dialog: project list, selection ↔ path sync, pin,
  default Agent (Agent A/B/C/D), 390 fits without horizontal overflow; closed without
  creating a live thread.
- Screenshots: `docs/design/F084/f084-live-3005-*.png`.

## Follow-up #2 live acceptance（2026-12-06）

- PR #412 merged `c98bba01d`（砚砚 approve @ `fef4882e7`；CI 7/7 green）。
- Runtime 3005/3014 updated to `c98bba01d`（bootSequence 185）；health/write path ok。
- Verified: sidebar drag 220–420 + double-click reset + localStorage, desktop
  collapse/reopen, tab arrow scroll, no row avatars, Clowder header
  brand/thread/project chip, no Agents button, 390 drawer/header, Settings Accounts
  (3 accounts / 4 agents).
- Screenshots: `docs/design/F084/f084-live-3005-followup2-*.png`.

## Follow-up #3（2026-12-06）

- 视图 tabs 箭头改为按需浮层，不占位；项目视图增加 `PROJECTS` + 展开全部/
  折叠全部 + 项目数。
- Thread 行改为两行左对齐：`pin + 标题 + 更多操作` / `成员头像 + 时间`；
  成员来自 `thread.participants`，时间与更多操作中心对齐。
- 时间使用 compact formatter：`1分前 / N分前 / N时前 / N天前`。
- 顶栏统一：`SUPERAGENTTEAM` + thread 名 · 项目名；首页显示 `choose a thread`；
  移除 S logo、增加底部分隔线；侧栏 eyebrow 删除；默认宽度 260。
- Typography: 新增/修改字号全部使用 `--st-text-*` token；成员头像放大到 20px 以承载
  `caption` initials；`typography-standard.test.ts` 扫描面扩展到 thread/header 新面板。
- Verification: web 50 files / 290 tests；full browser E2E 49/49；typecheck/build passed。
- Screenshots: `docs/design/F084/f084-followup3f-*.png`、`f084-followup3-e2e-*.png`。
- E2E evidence: `docs/design/F084/f084-followup3-e2e-thread-1440.png`（新 spec）、
  `f084-followup3-e2e-home-1440.png`、`f084-followup3-e2e-home-390.png`。
- PR #414 merged `12ffba607`（approve @ `0c7d12d37`）；follow-up fix #415 merged `efd157c3f`。

## Follow-up #3 live acceptance（2026-12-06）

- Runtime 3005/3014 updated to `efd157c3f`（bootSequence 190）；health/write ok。
- Home: `choose a thread`, 1px divider, center 886 = hero center 886, no topbar logo.
- Projects: `PROJECTS` count 2; collapse-all → 0 rows, expand-all → 7 rows; left arrow
  absent at 260, right arrow overlay usable.
- Thread: `queue-测试 · codeteam`; main member strip 0; active row 4 avatars + `1天前`;
  time/more-actions center diff 2px.
- 390: no horizontal overflow, header 54px, drawer 320px, PROJECTS count 2.
- Screenshots: `docs/design/F084/f084-live-3005-followup3-*.png`.
