---
title: "F126 实施计划 — 外部项目 SOP stage skills 项目化"
status: done
created: 2026-12-27
updated: 2026-12-27
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F126
related_features: [superagentteam/F089, superagentteam/F123, superagentteam/F125]
---

# F126 实施计划 — 外部项目 SOP stage skills 项目化

来源：operator 2026-12-27「可以跑 repo dogfood，但在跑之前需要确认哪些缺口还要进行补齐」→
“只补 stage skills 外部项目化”方案获确认（`可以`）。目标见
`docs/features/F126-external-project-stage-skills.md`。

Architecture cell: `identity-session` / `hub-action-surface` 不适用；本 feature 属于
`sop-bulletin` + `plugin`（skill surface）的文本条件化，无架构 cell 变更。
Map delta: none（不改运行时 / store / API）。
Why: F123.2 的 overlay 与规则已项目化，但 stage skills 仍硬编码 SAT 仓库假设；真实外部项目
dogfood 前必须消除这层冲突。

## 关键契约

- 所有 SOP stage skills 先读 `superagentteam.project.yaml` + `AGENTS.md`；项目 profile / 原生规则
  优先于 skill 内的 SAT 仓库默认值。
- `worktree.mode` 四态：`superagentteam-cli` / `git-worktree` / `project-native` / `unknown`。
- merge-gate 支持三种 merge 路径：SAT GitHub PR（`gh pr merge --merge`）/ 外部项目原生 PR 或项目
  canonical merge / local-only 本地 merge（local review verdict 覆盖 exact HEAD）。
- SAT 专用：`superagentteam-work` base、SAT 7 项 checks、SAT ports 3005/3014、Alpha 3007/3016、
  cloud-review workflow、`npm run worktree:*`；仅当项目 profile / AGENTS 表明是 SAT 仓库时使用。
- 不修改 `develop-sop.yaml`、不新增表 / migration / API / Web。

## 工作单元

### W1 — F126 立项 + 守卫测试（RED）
- 新建 feature doc / plan 0103，更新 BACKLOG / docs README。
- 新增 `scripts/superagentteam/external-project-skills.test.mjs`：锁定 project profile / AGENTS 头、worktree
  四模式、merge-gate local-only / 项目原生 / `vcs.defaultBranch`、console-dev 范围为 SAT Console、
  feat-lifecycle `artifacts.model` opt-out。
- 预期先 RED（现状 skills 未满足）。

### W2 — Stage skills 项目化（GREEN）
- `superagentteam-worktree`：项目边界头 + 四模式分支 + SAT-only 分区（CLI / 端口 / ledger / TTL）。
- `superagentteam-merge-gate`：项目 profile 优先 + local-only + 外部项目原生 PR/merge + SAT 默认值条件化
  + diff base 取 `vcs.defaultBranch`。
- `superagentteam-quality-gate` + vision ref：profile commands / default branch；SAT runtime 条件化。
- `superagentteam-co-creation-docs`：push 目标取 profile default branch；SAT `origin superagentteam-work`
  条件化。
- `superagentteam-console-dev`：明确 SAT Console / `superagentteam-web` 范围；外部项目不强制。
- `superagentteam-acceptance` / `debugging` / `receive-review` / `request-review` ref：端口/实例条件化；
  `artifacts.model=external|none` 时文档同步按项目原生约定。
- `superagentteam-feat-lifecycle`：project 边界头 + `sat-feature-index` 默认 / `external|none` opt-out。

### W3 — 验证与收口
- 运行：`node --test scripts/superagentteam/external-project-skills.test.mjs`、`npm run check:sop-doc-sync`、
  `npm run check:sop-definitions`、`npm run test:scripts`、`npm run check:doc-index`、
  `git diff --check`、`NODE_ENV=development npm run build:offline`。
- 非作者 exact-HEAD review（砚砚）；PR CI + post-merge CI；隔离 dogfood 栈构建验证（不碰生产
  dataDir）；closeout 文档与工位释放。

## 状态

- W1 / W2：完成（feature doc / plan / BACKLOG / README、守卫测试 RED→GREEN、13 个 skill/ref 文件
  项目化；`check:sop-doc-sync` / `check:sop-definitions` / `check:doc-index` / `test:scripts` 142 /
  skills 18 / `build:offline` 全绿）。
- W3：完成 — 砚砚 exact-HEAD approve（`c863e1052ebd`）；base 前进 PR #619 后按 merge-gate
  continuity 合并 base（`0ef03e65a444`，authored patch 同 hash、base delta 零交集、targeted 复验
  143/143），author 留痕 PR comment `#issuecomment-8116423118`；PR #626 merged
  `6fa2336cbe28`；PR CI `52083833047` / `52084854731` + post-merge CI `52085903704` 均 7/7 绿；
  隔离栈 3210/3211 health / web / mission-hub 200 并停止；F126 工位已释放；closeout 文档已同步。
