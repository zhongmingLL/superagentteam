---
feature_ids: [superagentteam/F064]
related_features: [superagentteam/F057, superagentteam/F058, superagentteam/F059]
title: "F064b: F057/F058/F059 真实浏览器 E2E"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "verification-harness"
map_delta: "none"
---

# F064b：Workspace / Artifacts / Trajectory

## 范围

在 F064a 的 Playwright harness 上补齐三条真实浏览器回归：

- F057：Workspace tree、Markdown/code/image viewer、denylist、大文件 typed error。
- F058：`message.extra.rich` → 产物聚合、类型筛选、搜索、详情。
- F059：canonical invocation/turn/attempt 账本 → 人形轨迹、preview、跳回消息。

## Seed 设计（全部隔离）

- 每次运行 `mkdtemp` data dir；runtime preview `3007/3016`；结束停栈并删除。
- F057：在 data dir 下建 `workspace-fixture/`（README、docs、src、image.png、
  700KB big.txt、node_modules/.git），thread 的 `projectPath` 指向该目录。
- F058：向隔离 DB 的 `messages.extra_json` 写入 file/media_gallery/audio/diff
  rich blocks；API 按 `extra.rich` 派生产物。
- F059：写入 user/agent 消息 + `invocation_records` / `turn_executions` /
  `invocation_attempts` 各一行（completed/appended），由投影读取。
- 不使用真实 provider/worker；这些 spec 只覆盖读路径投影，invocation 执行链由
  F044–F046 fullstack 另行覆盖。

## 结果

命令：`npm run e2e --workspace @superagentteam/web`

```text
✓ F052 renders GFM table, code, task list, and mention (472ms)
✓ F057 browses workspace markdown, code, image, and guards denied paths (929ms)
✓ F058 aggregates rich-block artifacts and filters/search/details them (677ms)
✓ F059 shows the canonical invocation timeline and jumps to the source message (551ms)
✓ F062 renders the IndexedDB snapshot while the messages API is slow (4.9s)
✓ F062 shows 到最新 after scrolling up and returns to the bottom (549ms)
✓ F062 restores a scrolled-up reading position across reload (858ms)
7 passed (12.2s)
```

退出后 `3007/3016` 已释放。既有 `e2e-browser` CI job 会自动跑这 7 条，
无需新增 CI 配置。

## 证据

- `packages/superagentteam-web/e2e/harness/stack.mjs`
- `packages/superagentteam-web/e2e/tests/f057-workspace.spec.ts`
- `packages/superagentteam-web/e2e/tests/f058-artifacts.spec.ts`
- `packages/superagentteam-web/e2e/tests/f059-trajectory.spec.ts`

[宪宪/deepseek-flash🐾]
