---
title: "0063 F072 Thread 设置 P0 实施计划"
doc_kind: plan
status: active
created: 2026-12-01
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F072]
---

# F072 实施计划

## 数据层

- migration `009-thread-settings.ts`：
  - `ALTER TABLE threads ADD COLUMN pinned_at INTEGER`
  - `ALTER TABLE threads ADD COLUMN favorited_at INTEGER`
  - `labels(id, created_by, name, color, created_at)` + `UNIQUE(created_by, name)`
  - `thread_labels(thread_id, label_id)`，双 FK CASCADE
- `ThreadStore`：pinned/favorited 读写、label CRUD、thread-label 绑定、
  `listWithReadState` 支持 deletedOnly / pinned 排序。

## API

- `PATCH /api/threads/:id` 扩展：`title` / `pinned` / `favorited` / `labels[]`。
- `DELETE /api/threads/:id` → 软删除；`POST /api/threads/:id/restore`。
- `GET /api/threads?deleted=true` → 回收站列表。
- `GET/POST /api/labels`、`DELETE /api/labels/:id`（owner 隔离 + CSRF）。

## Web

- `domains/thread/api.ts`：updateSettings/delete/restore/listDeleted/labels CRUD。
- `domains/thread/store.ts`：pin/favorite/labels/delete/restore/trash/labelFilter；
  置顶优先排序。
- 新组件 `ThreadSettingsDrawer`；`ThreadRow` 菜单扩展；`ThreadSidebar` 标签
  filter + 回收站入口；`TrashDialog`。
- CSS：drawer、标签 chips、菜单项、回收站。

## 验证

- daemon：新增 `f072-thread-settings.test.ts`（创建→pin/favorite/labels→
  delete→trash→restore；owner/CSRF 负例）。
- web：`thread-store.test.ts` 扩展 + `thread-settings-drawer.test.tsx`。
- E2E：新增 `f072-thread-settings.spec.ts`（设置面板/置顶/标签/删除恢复）。
- `npm run check` + 全量 web 测试 + E2E。

## 顺序

1. migration + shared type + store
2. daemon routes + tests
3. web api/store + tests
4. UI drawer/sidebar/trash + CSS
5. E2E + docs/BACKLOG + review/merge
