---
title: "F127 实施计划 — 外部项目 onboarding 缺口修复"
status: done
created: 2026-12-27
updated: 2026-12-27
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F127
related_features: [superagentteam/F089, superagentteam/F123, superagentteam/F125, superagentteam/F126]
---

# F127 实施计划 — 外部项目 onboarding 缺口修复

来源：SuperFinaceTeam 空仓 onboarding dogfood（隔离 clone + 隔离 SAT 栈）暴露 findings 1/2/4；
operator 2026-12-27 选 A：先补 findings 1/2/4，再落真实外部 repo。目标见
`docs/features/F127-external-project-onboarding-gaps.md`。

Architecture cell: 无新增 cell；改动落在 `workspace`（project identity）、`sop-platform`
（project profile / bootstrap）、`memory`（refresh 调度）与 `api/routes/threads` 接线。
Map delta: `ProjectProfileView.vcs.hasCommits` additive；无 DB / migration / A2A tool / Web。
Why: 空仓是外部项目 onboarding 的常见起点；不修这三点，真实 repo 首个 thread 会写出错误
profile、卡在 worktree 前置、且项目记忆为空。

## 关键契约

- VCS 探测优先级：`package.json.repository` → git `origin` remote URL → `local`（git 仓）/
  `unknown`（非 git）。
- `parseRepository` 支持 `https://`、`git@host:owner/repo.git`、`ssh://`、`git+https://`、
  `github:` / `gitlab:` shorthand；不回写凭据。
- `vcs.hasCommits`：git 仓无 commit（unborn HEAD）= `false`；git 仓有 commit = `true`；
  非 git = `null`。
- unborn 引导：profile warning + SOP overlay bullet + bootstrap `AGENTS.md` managed block
  bullet（有 commit 后下次 bootstrap 自动移除）。
- thread 创建/绑定 active SOP 后：`ensureProjectGovernance` 完成即调用
  `onProjectGovernanceEnsured(result.root)`，daemon 接线到
  `ProjectMemoryRefreshManager.schedule(path, "project_governance")`；无 binding 不触发。
- 不改 `projectId` 公式、memory DB 路径、`develop-sop.yaml`（仍 v0.13.0 / 50 = 49+1）。

## 工作单元

### W1 — 立项 + RED 测试
- 新建 feature doc / plan 0104，BACKLOG / docs README 登记。
- 新增 `packages/superagentteam-daemon/test/f127-onboarding-gaps.test.ts`
  （remote fallback / unborn guidance / bootstrap profile+AGENTS）。
- 新增 `packages/superagentteam-daemon/test/f127-thread-bootstrap-memory.test.ts`
  （HTTP thread create + bind → fake memory refresh runner）。
- 预期先 RED（现状 provider=local、无 hasCommits/引导、thread route 不 schedule）。

### W2 — 实现（GREEN）
- `domains/workspace/project-identity.ts`：`ProjectIdentity.remoteUrl`；`GitBranchFacts.hasCommits`。
- `domains/sop-platform/project-profile.ts`：remote fallback、`vcs.hasCommits`、unborn warning、
  overlay 引导行；`packages/superagentteam-shared/src/types/workflow-sop.ts` additive 字段。
- `domains/sop-platform/project-bootstrap.ts`：managed block 的 unborn onboarding 行。
- `api/routes/threads.ts` + `api/browser.ts` + `app/daemon.ts` + `app/daemon-a2a.ts`：
  `onProjectGovernanceEnsured` 接线与 `memoryRefresh` 测试注入 seam。

### W3 — 验证与收口
- 运行：`f127-*` targeted、`f123-*` 回归、daemon full、`npm run check`、`build:offline`、
  `test:scripts`；`git diff --check`。
- 隔离 dogfood 复验（空仓 clone + 隔离栈）：自动 git remote profile、unborn 引导、thread
  创建后项目记忆 DB 自动建立（无需手动 `memory index`）；不碰生产 runtime / 真仓。
- 非作者 exact-HEAD review（砚砚）→ PR CI → merge → post-merge CI → runtime 部署 →
  closeout 文档 + 工位释放。

## 状态

- W1：完成（feature doc / plan 0104 / BACKLOG / docs README；RED 6/6）。
- W2：完成（identity remoteUrl + hasCommits、profile remote fallback / unborn warning / overlay、
  shared type additive、bootstrap AGENTS 引导、thread route + browser + daemon memory refresh 接线、
  fake runner 注入 seam；GREEN 6/6）。
- W3：完成 — 砚砚 exact-HEAD approve（`19e403d88e46`）；PR #628 CI run `52091572436` 7/7 绿
  （首轮 `52091161446` 仅 E2E-B PR body 格式失败，修正 body 后同 HEAD 重触发）；merged
  `da2ba8bec39a`；post-merge CI `52092091244` 绿；runtime 部署 `da2ba8bec`（bootSequence 324，
  health / check-write / mission-hub 200）；实现工位 released（txn `9088c6ac`）；closeout 文档
  已同步。
