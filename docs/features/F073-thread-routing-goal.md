---
feature_ids: [superagentteam/F073]
related_features: [superagentteam/F072, superagentteam/F018]
title: "F073: Thread P1 — 默认 agent 路由 + local-only 对话目标"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-01
updated: 2026-12-02
architecture_cell: "thread-navigation"
map_delta: "add: threads.preferred_agents_json, threads.goal_json"
source_decision: "operator 2026-12-01：P0 后继续 P1（默认 agent + local goal）。"
---

# F073: Thread P1 — 默认 agent + local goal

## Why

P0 补齐了 thread 管理；P1 让 thread 具备两项运行时语义：

1. **默认 agent**：没有显式 @ 时，thread 可以指定优先接手的 agent，
   而不是每次都按「最近回复者/第一个 participant」兜底。
2. **对话目标**：thread 上持久化一个 objective（+ 状态/预算），
   跨 compaction/session 保留，并注入 agent 上下文。

## 范围

- `threads.preferred_agents_json` + `threads.goal_json`（migration 010/011）。
- 隐式路由链新增 preferredAgents 优先层（在 recent replier/participant 之前）。
  > F138（2027-01-01）对齐 Clowder：preferredAgents 下移到 previous explicit mention /
  > recent replier 之后，并在其后新增 SOP lead 层；见 F138。
- 设置 drawer 新增：
  - 默认 agent 多选（来自 agent catalog）
  - 对话目标：objective / status / tokenBudget，保存与清除
- `buildThreadPrompt` 注入 goal（仅当存在）。
- API：PATCH thread 支持 `preferredAgents`；新增 `GET/PUT/DELETE /api/threads/:id/goal`。

## 非目标

- Codex App Server native goal 双向同步（SAT 无此依赖）。
- token budget 强约束/自动中断；只保存与展示。
- threadMetadata（worktrees/PRs/issues/features/notes）留给后续。

## 验收标准

- [x] AC1：设置默认 agent 后，无 @ 的用户消息优先路由到该 agent（可路由时）；
      全部不可路由则回落到现有链。
- [x] AC2：默认 agent 持久化，刷新后仍在；设置 drawer 可多选/清除。
- [x] AC3：goal 持久化 objective/status/tokenBudget/revision；drawer 可保存/清除；
      刷新后仍在。
- [x] AC4：goal 存在时注入 agent prompt；清除后不再注入；不跨 thread 泄漏。
- [x] AC5：CSRF + owner 校验；非法 agent/status/budget 返回 4xx。
- [x] AC6：daemon 路由/API/prompt 测试 + web store/UI 测试 + E2E。

## AC-E2E（0021）

- B: `packages/superagentteam-daemon/test/f073-thread-routing-goal.test.ts`
  （preferredAgents 路由、goal API、prompt 注入）。
- U: `packages/superagentteam-web/e2e/tests/f073-thread-routing-goal.spec.ts`
  （设置默认 agent、保存 goal、刷新后仍在、清除）。
- P: n/a — 无调度队列/写路径变更（仅路由候选顺序与 prompt 内容）。

## 实现与验证（本地，待合并）

- migration 010/011：`threads.preferred_agents_json`（JSON array CHECK）+
  `threads.goal_json`（JSON object CHECK）。
- 路由：`resolveImplicitTargets` 在 recent replier/participant 之前插入
  preferredAgents 层（`reason=thread_preferred`）。
- Goal：`GET/PUT/DELETE /api/threads/:id/goal`，owner/CSRF/400/422 校验；
  本地 revision 递增，无 Codex native sync。
- Prompt：`buildThreadPrompt` 在 goal 存在时注入 `## Thread goal`（status+objective）。
- Web：设置 drawer 新增「默认 agent」多选与「对话目标」编辑/清除；store 同步
  threads/detail。
- 验证：daemon 636/636、web 231/231、E2E 25/25、`npm run check` 绿。
- 截图：`docs/design/F073/f073-settings-1440.png`、
  `f073-settings-390.png`。

## 合入与部署

- PR #340 merged `cfe9bc073`；reviewed HEAD `e31c84157`；砚砚 approve
  （preferred-first 语义 / JSON 容错 / prompt 注入 / goal 写链 / drawer
  失败处理五重点）；CI 6/6。
- runtime worktree ff-only 到 `cfe9bc073`；daemon+web 重建并重启；migration
  010 应用（10/10）；3005 200。
- 实机可逆验收（a2a-测试 thread）：默认 agent Agent A 勾选/取消；保存 goal
  后显示 revision 1，清除后 goal 为空；最终状态还原。
- 截图：`docs/design/F073/f073-settings-1440.png`、
  `f073-settings-390.png`。
