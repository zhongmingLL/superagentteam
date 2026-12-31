---
feature_ids: [superagentteam/F137]
related_features: [superagentteam/F058, superagentteam/F083, superagentteam/F121]
topics: [workspace, git, diff, artifacts, changes]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2026-12-31（task 2）：SuperFinaceTeam 开发 thread 的 workspace 变更 / 产物 / Git 都是空的；检查有问题修复、未实现参考 Clowder 实现。"
---

# F137: Workspace「变更 / Git」面 + 产物补 PR 来源（参考 Clowder）

> **Status: implemented — PR #663 merged `0a363dcc9`（reviewed exact HEAD `6ae8a3379`）；PR CI
> run `53015482467` 全绿、post-merge CI run `53016119268` success；runtime 部署 `0a363dcc9`
> （boot 362，health ready / check-write ok）；实测 SuperFinaceTeam thread：git-status
> `main`（clean）、git-log 5 commits、产物 1 个 `pr` artifact。** 来源：operator 2026-12-31
> task 2。检查结论：
> - **变更 / Git**：Web `WorkspaceHome` 有卡片，但 `RightRail` 里只有占位符
>   （「工作区未提交变更（待接 git diff API）」/「分支、提交与仓库状态（待接入）」），
>   daemon 无 `/api/workspace/diff` / git 路由 → **未实现**，本次参考 Clowder 实现。
> - **产物**：已实现（`/api/thread-artifacts`，message rich-block 投影）；SuperFinaceTeam
>   thread 415 条消息 **0 个 rich block** → 空是数据原因不是 bug。对照 Clowder 产物聚合器
>   （rich blocks + PR tasks + file ledger），SAT 缺口 = **PR 任务来源** → 本次补上
>   （thread 有 1 个 `pr_tracking` 任务）。

## Why

- operator 打开 SuperFinaceTeam thread 的 Workspace：文件树正常（`/api/workspace/tree` 200），
  但「变更」「Git」是占位符、「产物」空。Git 面是仓库状态/提交的核心只读视图；变更面是
  agent 改了什么的一眼入口（Clowder 已有 `/api/workspace/diff` + `workspace-git` 路由）。
- 产物面只有 rich-block 来源，PR 关联（`pr_tracking` 任务）没有出现在产物列表里；
  Clowder 的 thread 产物聚合器包含 PR tasks。

## What

1. **Daemon workspace git/diff（参考 Clowder `workspace-diff.ts` / `workspace-git.ts`）**：
   - `GET /api/workspace/diff?threadId=&path=&view=files` → `{ threadId, changedFiles,
     diff, truncated }`：`git status --porcelain -uall` → 变更文件列表；`path` 限单个已变更
     文件；`view=files` 只返回列表；`git diff HEAD --unified=3`（失败回退 `--cached`）+
     untracked 文件 `git diff --no-index /dev/null <file>`。
   - `GET /api/workspace/git-status?threadId=` → `{ threadId, branch, staged, unstaged,
     untracked }`（`git status --porcelain -uall` + `git branch --show-current`）。
   - `GET /api/workspace/git-log?threadId=&limit=` → `{ threadId, commits: [{hash, short,
     author, date, subject}] }`（`git log -n <limit> --pretty=format:%H%x00%an%x00%aI%x00%s`，
     limit 1..200）。
   - `GET /api/workspace/git-show?threadId=&hash=` → `{ threadId, hash, files: [{path,
     summary}] }`（hash 必须 7-40 hex；`git show --stat --no-color`）。
   - **安全**：所有路径走 workspace 同一 deny 策略（`isDeniedWorkspaceEntry` +
     `evaluateMemoryPath`，diff pathspec 只用 allowlist 路径，防 `.env`/secret 泄漏）；
     thread owner 校验沿用 `authorizeThread`；非 git 仓库 409 `not_a_git_repo`。
2. **Web**：
   - `WorkspaceApi` 增 `diff/gitStatus/gitLog/gitShow`；新增 `ChangesPane`（变更文件列表 +
     单文件/全部 diff，复用 `DiffViewer`）与 `GitPane`（分支、staged/unstaged/untracked、
     提交列表 + 提交文件摘要）。
   - `RightRail` 用真实面板替换 `changes`/`git` 占位符。
3. **产物补 PR 任务来源（Clowder parity）**：
   - `ThreadArtifactType` 增 `"pr"`；`collectThreadArtifacts(messages, scanLimit, prTasks)`
     把 `pr_tracking` 任务（`subjectKey` 去掉 `pr:` 前缀 → text）加为产物；
     thread scope `/api/thread-artifacts` 传入。
   - Web `ArtifactsPane`：过滤器/标签/详情支持 `pr`。

## AC

- [x] AC-1：`/api/workspace/diff` 返回变更文件列表与 diff（含 untracked）；`view=files`
      只返回列表；`path` 限已变更的 allowlist 文件；deny 路径不进入列表与 diff。
- [x] AC-2：`/api/workspace/git-status|git-log|git-show` 返回 Clowder 形状；
      非 git 仓库 409 `not_a_git_repo`；非法 hash 400。
- [x] AC-3：Web ChangesPane 展示变更列表 + diff；GitPane 展示分支/status/commits/show；
      `RightRail` 不再显示 changes/git 占位符。
- [x] AC-4：thread 产物包含 `pr_tracking` 任务（type `pr`）；rich-block 既有行为不变；
      ArtifactsPane 支持 `pr` 过滤/展示。
- [x] AC-5：targeted + daemon 全量 + web 测试 + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review 通过；部署后实测 SuperFinaceTeam thread 三面非空。

## AC-E2E

- B: `packages/superagentteam-daemon/test/f137-workspace-git.test.ts`
- U: `packages/superagentteam-web/test/workspace-git-panes.test.tsx`
- P: 部署后实测 SuperFinaceTeam thread 的 变更 / Git / 产物（PR）面

## Non-goals / Risks

- 不做 git 写操作（commit/checkout/rebase）；只读投影。
- 不做 Clowder 的 `git-health`（stale branch / worktree / runtime drift）——SAT 没有
  worktree registry 与 RUNTIME_REPO_PATH 概念，留后续。
- 不引入 threadMemory file-ledger 产物来源（SAT 无该 ledger）。
- diff 用 allowlist pathspec（安全 P0：避免 `git diff` 泄漏 denylist 文件内容）。

## 需求点 Checklist

- [x] 立项文档 + BACKLOG 行 + docs/README 索引
- [x] daemon `domains/workspace/git.ts` + 4 条路由
- [x] 产物 PR 任务来源 + `ThreadArtifactType` `pr`
- [x] web ChangesPane / GitPane / RightRail / ArtifactsPane
- [x] 测试 RED→GREEN；回归；check + build
- [x] 非作者 review、merge、部署验收、closeout

## Evidence

- **实现位置**：
  - `packages/superagentteam-daemon/src/domains/workspace/git.ts`
    （`parseWorkspaceChangedFiles` / `parseGitStatus` / `parseGitLog` / `parseGitShowStat`；
    `collectWorkspaceDiff` / `collectWorkspaceGitStatus` / `collectWorkspaceGitLog` /
    `collectWorkspaceGitShow`；`isDeniedGitPath` 复用 workspace deny 策略）
  - `packages/superagentteam-daemon/src/api/routes/workspace.ts`
    （`/api/workspace/diff`、`/api/workspace/git-status`、`/api/workspace/git-log`、
    `/api/workspace/git-show`；`not_a_git_repo` 409 / `invalid_hash` 400）
  - `packages/superagentteam-daemon/src/domains/artifacts/collect.ts` +
    `packages/superagentteam-daemon/src/api/routes/artifacts.ts`
    （`pr_tracking` 任务 → `pr` 产物；thread scope + global scope）
  - `packages/superagentteam-shared/src/types/artifact.ts`（`ThreadArtifactType` + `"pr"`）
  - `packages/superagentteam-web/src/domains/workspace/api.ts`（`diff/gitStatus/gitLog/gitShow`）
  - `packages/superagentteam-web/src/components/workspace/ChangesPane.tsx`、
    `GitPane.tsx`；`RightRail.tsx`（替换 changes/git 占位符）；`ArtifactsPane.tsx`（`pr` 过滤/详情）
- **测试**：`NODE_ENV=development npm test --workspace @superagentteam/daemon --
  f137-workspace-git` → 7 tests 通过（parsers / 真实 git repo diff+deny 过滤 / status+log+show /
  非 git 仓库与非法 hash / HTTP 路由 / PR 产物）；web `workspace-git-panes` 3 tests 通过。
- **受影响回归**：daemon f137-workspace-git f057-workspace-api f058-artifacts-api
  f058-artifacts-collect f066-workspace-search f071-workspace-write f113-workspace-navigate →
  7 files / 46 tests；web artifacts-pane right-rail workspace-panel mission-hub-page → 4 files /
  44 tests。
- **全量**：daemon `195 files passed / 4 skipped`、`1273 tests passed / 5 skipped`，exit 0；
  web `457 passed`。
- **工程检查**：`NODE_ENV=development npm run check` exit 0（biome 顺手改到的 6 个无关文件
  已恢复）；`NODE_ENV=development npm run build:offline` exit 0。
- **Review**：砚砚 exact-HEAD `6ae8a337973dd7693d5ddde51098e599b0932b90` approve
  （P1/P2 零；3 条 P3 放行：rename 源路径不进列表但 diff 删除行可能含旧名、`git diff` 双段
  回退对 intent-to-add 可能双计、pr 产物用 task.updatedAt）。
- **PR / CI**：PR #663 merged `0a363dcc9c61138dca420974fc24a32485fac65f`；PR CI run
  `53015482467` 全绿；post-merge CI run `53016119268` success。
- **部署与实测**：runtime 更新到 `0a363dcc9`，bootSequence 362；`/health` ready，
  `runtime status --check-write` ok。线上探测 SuperFinaceTeam thread
  `thread:5b31fd4bd77066ece8aa6da3ad6f7692`：`git-status` branch=main（staged/unstaged/
  untracked 均 0——工作区确实 clean）、`git-log` 5 commits（最新 `8847894`）、
  `/api/thread-artifacts` 1 个 `pr` artifact（`pr:zhongmingLL/SuperFinaceTeam#2`）。
