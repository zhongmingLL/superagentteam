---
feature_ids: [superagentteam/F127]
related_features: [superagentteam/F089, superagentteam/F123, superagentteam/F125, superagentteam/F126]
topics: [sop, external-project, onboarding, project-profile, memory, dogfood]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-27
updated: 2026-12-27
source_decision: "operator 2026-12-27 选 A：先补 SuperFinaceTeam onboarding dogfood findings 1/2/4，再落真实外部 repo"
---

# F127: 外部项目 onboarding 缺口修复 — git remote 探测 + 空仓初始 commit 引导 + 首次项目记忆刷新

> **Status: done** — 来源：F126 之后对真实外部 repo（`SuperFinaceTeam`，空 git 仓）的隔离
> onboarding dogfood（2026-12-27）暴露 3 个真实缺口；operator 选 **A**：先补 findings 1/2/4，
> 再把这套 bootstrap 落到真实 repo。PR #628 merged `da2ba8bec39a`（reviewed exact HEAD
> `19e403d88e46`，砚砚 approve 无 P1/P2）并部署 runtime（bootSequence 324）。

## Why

隔离 clone + 隔离 SAT 栈的 SuperFinaceTeam onboarding dogfood 证明 F123.2 默认治理写入
（7 个文件）、幂等、项目记忆物理隔离、SOP overlay 与 Mission Hub 投影都能工作；但也暴露
三个会在真实空仓 onboarding 立即踩到的缺口：

1. **GitHub remote 没进 profile**：auto 探测只读 `package.json.repository`，不读 git remote；
   空仓（无 `package.json`）虽然有 `origin=https://github.com/zhongmingLL/SuperFinaceTeam.git`，
   profile 仍写出 `vcs.provider=local` / `repository=null`，bootstrap 生成的项目配置因此失真。
2. **空仓无 HEAD，worktree 不可用**：profile 探测为 `git-worktree`，但真实仓是 unborn `main`
   （`git rev-parse --verify HEAD` 失败），首个 worktree 必须先有初始 commit；bootstrap 不自动
   commit，onboarding 也没有给出这一步引导。
3. **首次项目记忆未在 thread 创建时建立**：bootstrap 只在 `a2a` 首次 dispatch 的
   governance change / session seal / boot 触发记忆刷新；thread 创建（带 active SOP binding）
   之后项目记忆为空，需要手动 `memory index`。

## What

1. **Git remote URL fallback（findings 1）**
   - `resolveProjectIdentity` 暴露规范化后的 `remoteUrl`（`origin` URL）。
   - `detectAutoProfile` 在 `package.json.repository` 缺失/不可解析时回退到 git remote URL；
     `parseRepository` 支持 `https://`、`git@host:owner/repo.git`、`ssh://`、`git+https://`、
     `github:`/`gitlab:` shorthand（GitLab 子组路径保留）。
   - `package.json.repository` 仍是第一优先（保持既有行为）；仍解析不出的 remote 回退
     `provider=local`。
2. **Unborn HEAD 检测与初始 commit 引导（findings 2）**
   - `detectGitBranchFacts` 增加 `hasCommits`；`ProjectProfileView.vcs` 增加 additve
     `hasCommits: boolean | null`（git 仓无 commit=false；非 git=null）。
   - auto profile 在 git 仓无 commit 时给出 warning；`renderProjectOverlay` 输出 onboarding
     提示（先提交初始 commit 再开 worktree）；bootstrap 写出的 `AGENTS.md` managed block
     同步该提示（有 commit 后再次 bootstrap 自动移除）。
3. **Thread 创建 / SOP 绑定后触发项目记忆刷新（findings 4）**
   - `ThreadRoutes` 增加 `onProjectGovernanceEnsured` 回调：带 active SOP binding 的 thread
     创建或绑定 SOP 并完成 `ensureProjectGovernance` 后触发（无论 bootstrap created /
     updated / unchanged；`off`/`manual`/SAT 也刷新记忆，因为记忆是只读派生索引）。
   - `createBrowserApi` / `startDaemon` 接线到 `ProjectMemoryRefreshManager.schedule(path,
     "project_governance")`；`A2ADaemonControlPlaneOptions` 提供
     `memoryRefresh?: Omit<ProjectMemoryRefreshManagerOptions, "dataDir" | "installationRoot">`
     供测试注入 fake runner。
4. **版本**：不升 SOP definition / 规则分布（仍 v0.13.0、50 = 49+1）；`ProjectProfileView`
   新增字段为 additive（`hasCommits`）。

## Non-goals

- finding 3（无 `package.json` 时 commands 未知）不在本轮；首个任务或 profile 显式声明。
- finding 5（HTTP `sop-stage` 不接收 `featureId`）不属故障，不修。
- 不改项目身份 hash 公式 / projectId 语义；不改 memory DB 路径与隔离策略。
- 不改 web UI / Mission Hub / SOP definition / DB migration / A2A tool。
- 不自动 `git commit`、不自动落真实 repo；真实 repo bootstrap 由 operator 后续确认。

## Acceptance Criteria

- [x] AC-1：空 git 仓（有 GitHub remote、无 `package.json`）auto profile 解析
  `vcs.provider=github` / `repository=<owner>/<repo>` / `defaultBranch=main` /
  `hasCommits=false`，并带 unborn-HEAD warning；`superagentteam.project.yaml` 写出正确
  provider/repository；SSH / `git+https` remote 同样可解析；`package.json.repository` 优先。
- [x] AC-2：unborn git 仓的 SOP overlay、bootstrap `AGENTS.md` managed block 给出「先提交
  初始 commit 再开 worktree」引导；有 commit 后 `hasCommits=true` 且不再出现该引导；
  非 git 目录 `hasCommits=null` 且无该 warning。
- [x] AC-3：通过 HTTP `POST /api/threads`（带 active SOP binding）或 `PUT /sop-binding`
  绑定项目后，daemon 触发该项目的 `ProjectMemoryRefreshManager` 刷新（fake runner 收到
  `projectPath=<realpath(project)>`）；无 SOP binding 的 thread 创建不触发。
- [x] AC-4：F127 测试（RED→GREEN）、相关 F123 回归、daemon full、`npm run check`、
  `build:offline`、`test:scripts` / `check:doc-index` 全绿；非作者 exact-HEAD review；
  PR CI + post-merge CI；隔离 dogfood 复验（空仓 onboarding 无手动 memory index）。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f127-onboarding-gaps.test.ts`
  （git remote fallback / unborn guidance / bootstrap write）+
  `packages/superagentteam-daemon/test/f127-thread-bootstrap-memory.test.ts`
  （HTTP thread create/bind → refresh runner）。
- U: n/a — 不改 Hub Web；overlay 通过既有 SOP prompt / `get_workflow_sop` 暴露。
- P: n/a — 仅本地 git / 项目文件 / 独立 SQLite；不新增外部网络调用。

## Dependencies

- F123（ProjectProfile / bootstrap / 项目记忆隔离）
- F125（Mission Hub 只读投影）
- F126（外部项目 stage skills 项目化；真实外部 repo dogfood 前置）

## Risks

- **remote URL 凭据泄漏**：只解析 host 之后的 `owner/repo`，不把 `user:token@` 写进 profile；
  `superagentteam.project.yaml` 保持可提交。
- **unborn 误报**：非 git 目录不报；有 commit 的 git 仓 `hasCommits=true` 不报；bootstrap 写入
  的 managed block 在下次 bootstrap（有 commit 后）自动去掉引导行。
- **刷新风暴**：`ProjectMemoryRefreshManager` 按 projectId 去重 + debounce；thread 创建只
  调度一次，不会同步阻塞 HTTP 响应；runner 失败走既有 `onError`/loop error 记录。
- **SAT 自身 / 其它项目**：bootstrap skipped（mode off/manual/SAT）仍调度只读记忆刷新，按
  projectId 路由到既有 home / per-project DB，不跨项目。
- **契约兼容**：`ProjectProfileView.vcs.hasCommits` 为 additive 字段，既有 JSON caller
  不受影响；profile YAML 不写该探测字段（由 runtime 实时探测）。

## Open Questions

- 真实 repo `/home/ming/agent/SuperFinaceTeam` 的 bootstrap 落地与首个 F001 任务由 operator
  下一步指定（本轮只做 findings 1/2/4 修复与验证）。

## Implementation Notes

- `packages/superagentteam-daemon/src/domains/workspace/project-identity.ts`：
  `ProjectIdentity.remoteUrl`（规范化 `origin` URL，供 profile 解析）；`GitBranchFacts.hasCommits`
  （`git rev-parse --verify --quiet HEAD`；unborn=false，非 git=null）。
- `packages/superagentteam-daemon/src/domains/sop-platform/project-profile.ts`：
  `parseRepository` 支持 `https://`、`git@host:owner/repo`、`ssh://`、`git+https://`、
  `github:`/`gitlab:` shorthand、GitLab 子组与可选端口，只取 host 后的 `owner/repo`（不写凭据）；
  `detectAutoProfile` 先 `package.json.repository`，缺失/不可解析时回退 `identity.remoteUrl`；
  新增 `vcs.hasCommits`、unborn warning（`git repository has no commits yet...`）、overlay onboarding
  行；`mergeProfile` 保留 runtime 探测的 `hasCommits`。
- `packages/superagentteam-shared/src/types/workflow-sop.ts`：`ProjectProfileView.vcs.hasCommits`
  additive 字段（`boolean | null`）；不写入 `superagentteam.project.yaml`。
- `packages/superagentteam-daemon/src/domains/sop-platform/project-bootstrap.ts`：managed block
  在 `hasCommits=false` 时追加 onboarding 行（commit 后下次 bootstrap 自动移除）。
- `packages/superagentteam-daemon/src/api/routes/threads.ts` + `api/browser.ts` +
  `app/daemon.ts` + `app/daemon-a2a.ts`：thread 创建 / SOP 绑定执行 `ensureProjectGovernance`
  后调用 `onProjectGovernanceEnsured(result.root)`；daemon 接线到
  `ProjectMemoryRefreshManager.schedule(path, "project_governance")`；
  `A2ADaemonControlPlaneOptions.memoryRefresh` 提供测试/组合注入 seam（runner / debounce）。
- 测试：`f127-onboarding-gaps.test.ts`（4：remote fallback / ssh+git+https+package 优先 /
  非 git 与已提交仓 / bootstrap 写入与 commit 后移除引导）；
  `f127-thread-bootstrap-memory.test.ts`（2：HTTP 创建带 binding thread → refresh runner；
  无 binding 不触发、PUT binding 后触发）。

## Verification Evidence

- **F127 RED → GREEN**：`npx vitest run test/f127-onboarding-gaps.test.ts
  test/f127-thread-bootstrap-memory.test.ts`（cwd `packages/superagentteam-daemon`）—
  实现前 6/6 fail（provider=local、无 hasCommits/引导、无 refresh）；实现后 6/6 pass。
- **F123/F125 回归**：`f123-external-project-profile` / `f123-default-write-api` /
  `f123-memory-api-isolation` / `f123-project-isolation` / `f123-project-bootstrap-cli` /
  `f125-mission-hub` — 6 files / 25 tests pass（cwd `packages/superagentteam-daemon`）。
- **daemon full**：`npm test --workspace @superagentteam/daemon` — 185 files passed | 4 skipped；
  1206 tests passed | 5 skipped。
- **门禁**：`npm run test:scripts` 143/143；`npm run check` pass（biome / pinned-deps /
  runtime-deps / doc-index / sop-definitions / sop-doc-sync / prompt-assets / daemon-layout /
  runtime-ports / ts-imports / legacy-boundary / entry-graphs / tsc / web typecheck /
  browser-smoke）；`npm run build:offline` pass；`check:doc-index` 137 feature docs / 127
  BACKLOG rows；`check:sop-doc-sync` 6 stages / 6 gates / 40 skills；`check:sop-definitions`
  50 rules；`git diff --check` pass。
- **隔离 onboarding dogfood**（空仓 clone + 隔离栈 3220/3221 + 独立 dataDir；不碰真仓/生产
  runtime）：`git clone https://github.com/zhongmingLL/SuperFinaceTeam.git`（空仓，origin
  GitHub）→ `POST /api/threads`（active development SOP binding）→ 7 个 bootstrap 文件写入；
  `superagentteam.project.yaml` 写出 `provider: github` / `repository: zhongmingLL/SuperFinaceTeam`
  / `worktree.mode: git-worktree`；`AGENTS.md` 与 overlay 均含 unborn 初始 commit 引导；
  **无需手动 memory index**，`sat-data/projects/project-519a193f9a562c17/memory.db` 自动建立
  （`/api/memory/status`：fresh，6 file evidence）；home DB 469 条无 SuperFinaceTeam 泄漏；
  隔离 clone 首次 commit 后再跑 `project bootstrap` → `status: updated` 且 AGENTS 引导行移除；
  验证后停栈、清理 `/tmp`、真仓仍空、生产 runtime 仍 `95c470226`（未触碰）。

## Closeout Evidence

- **Review**：砚砚 (`cat-5djcf13b`) 非作者 exact-HEAD review **approve** @
  `19e403d88e46fbdee5685725d7d73ce3d61ec182`（typed fact
  `local-review:0001798365477102-005724-a9ecceb3:approved`；P1/P2 无；3 条非阻塞 P3：
  `parseRepository` host 边界、unborn 引导移除依赖下次 bootstrap、identity 目录防御；第一条已
  实测锚定 + 分隔符要求使 `github.com.evil.com` / `evil.github.com` / `evil.com/github.com`
  均不匹配）。
- **CI**：首轮 run `52091161446` 中 changes / tests / e2e-browser / supply-chain /
  mcp-conformance 全绿，仅 `verify` 的 E2E trigger guard 因 PR body `E2E-B` 写成叙述而非路径
  失败（非代码问题）；修正 PR body 后 close/reopen 以同一 HEAD `19e403d88e46` 触发 run
  `52091572436` → **7/7 全绿**；post-merge push CI `52092091244` 全绿。
- **合入**：PR #628 merged `da2ba8bec39ad20f8b7fa35ee3bd125815a70aa3`（2026-12-27）。
- **live**：runtime worktree ff 到 `da2ba8bec` + `build:offline` + `runtime` 进程切到新版本 →
  `bootSequence 324`、`head da2ba8bec`、health daemon/web true、`--check-write` ok、
  web 200 / daemon `/health` 200 / `/api/mission-hub` 200。
- **工位**：`/home/ming/agent/superagentteam-f127-onboarding` released（txn
  `9088c6ac-decc-41e0-82ab-d153d12e4cd5`）；closeout 工位 released（txn 见 closeout PR）。
- **诚实边界**：finding 3（无 `package.json` 时 commands 未知）与 finding 5（`sop-stage` 不接收
  `featureId`）不在本 feature；真实 repo bootstrap 落地与首个 F001 任务待 operator 定。
