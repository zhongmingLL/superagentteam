---
feature_ids: [superagentteam/F126]
related_features: [superagentteam/F089, superagentteam/F123, superagentteam/F125]
topics: [sop, external-project, skills, project-profile, dogfood]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-27
updated: 2026-12-27
source_decision: "operator 2026-12-27：可以跑 repo dogfood，但在跑之前先补 stage skills 外部项目化"
---

# F126: 外部项目 SOP stage skills 项目化（去 SAT 硬编码）

> **Status: done（PR #626 merged `6fa2336cbe28`，post-merge CI `52085903704` 7/7 绿）** — 依赖 F123.2 的
> `ProjectProfile` / T14 `project-overlay` 与 `develop-sop.yaml` v0.13.0；F125 Mission Hub 已在位。
> 实施计划：`docs/plans/0103-f126-external-project-stage-skills.md`。

## Why

F123.2 已把外部项目升为与 SAT 对等的项目：默认写入治理/文档、项目局部 Fxxx/BACKLOG/docs、
稳定 `projectId`、项目级记忆隔离；`develop-sop.yaml` v0.13.0 的规则文本和 T14 `project-overlay`
也已经按项目 profile 条件化（`worktree.mode` / `vcs.defaultBranch` / `commands` 等）。

但 stage skills（impl / quality_gate / review / merge 阶段注入的工作方法）仍是静态 SAT 仓库假设：

- `superagentteam-worktree` 强制 `npm run worktree:new`、base `origin/superagentteam-work`、
  SAT 端口 3005/3014/3200+；
- `superagentteam-merge-gate` 要求 target `superagentteam-work`、SAT 7 项 checks、GitHub PR merge；
- `superagentteam-quality-gate` 用 `origin/superagentteam-work...HEAD` 做 diff、用 SAT script 命令；
- `superagentteam-co-creation-docs` 直接 push `origin superagentteam-work`；
- `superagentteam-console-dev` 把 SAT Console 的 `AppShell` / `NavRail` / `tokens.css` /
  `docs/design` 路径套到所有项目；
- `superagentteam-acceptance` / `debugging` / `receive-review` / `request-review` 引用 SAT runtime
  端口 3005/3014。

Clowder 的 `worktree` skill 明确先读项目 `AGENTS.md` / `CLAUDE.md` 并沿用项目自己的 worktree
约定，不假设 Clowder 自己的 CLI。按「Clowder 做、SAT 要做」标准，SAT 的 stage skills 必须同样
先服从项目 profile / AGENTS；否则真实外部 repo dogfood 会在 impl/merge 阶段同时读到
`project-overlay`（「用 git worktree / 项目命令」）和 skill（「必须 `npm run worktree:new` /
target `superagentteam-work`」）的冲突指令，dogfood 会把已知硬编码误当成产品发现。

## What

让 SOP stage skills 先读项目 profile / AGENTS，再决定是否使用 SAT 仓库默认值；SAT 仓库自身行为
保持不变。

1. **统一项目边界头**：所有 SOP stage skills 开头声明「先读 `superagentteam.project.yaml` 与
   `AGENTS.md`；项目 profile / AGENTS 的命令、分支、worktree、review/PR authority 优先于本 skill
   的 SAT 仓库默认值」。
2. **`superagentteam-worktree`**：按 `worktree.mode` 分支：
   - `superagentteam-cli`（SAT 仓库）→ 现有 `npm run worktree:new/finish/inventory/bind-pr/trim`；
   - `git-worktree` → `git worktree`，base 取 profile `vcs.defaultBranch` / 项目约定；
   - `project-native` → profile `worktree.command` / 项目 AGENTS 约定；
   - `unknown` → 先查项目规则 / 问用户，不假设 SAT CLI。
   SAT 端口、`superagentteam-worktree.json`、ledger、TTL 沙盒仅 SAT 仓库使用；外部项目不套用。
3. **`superagentteam-merge-gate`**：
   - base / protected / checks / merge command / review authority 以项目 profile / 原生 CI 为准；
     不再无条件要求 `superagentteam-work` 或 SAT 7 项 checks。
   - 新增 local-only 路径：本地分支 + local review verdict 覆盖 exact HEAD + 本地 merge（项目约定），
     不强制 `gh pr`。
   - 外部项目支持项目原生 PR / merge；SAT `gh pr merge --merge` / cloud review workflow 只在项目
     确实具备对应配置时使用。
   - Root artifact guard 的 diff base 改取 profile `vcs.defaultBranch`（SAT 仓库 = `superagentteam-work`）。
4. **`superagentteam-quality-gate` + vision ref**：验证命令用 profile `commands` / 项目 CI；
   diff base 取 profile `vcs.defaultBranch`；SAT runtime 3005/3014 / Alpha 3007/3016 仅 SAT 项目。
5. **`superagentteam-co-creation-docs`**：direct push 目标取 profile `vcs.defaultBranch`（SAT 仓库 =
   `origin superagentteam-work`）；外部项目按分支保护 / PR lane，不直接 push 受保护分支。
6. **`superagentteam-console-dev`**：明确只适用于 SAT Console / `superagentteam-web` 或项目
   AGENTS/profile 明确采用 SAT Console 规范的前端；外部项目按其自身框架/设计系统/验收约定。
7. **`superagentteam-acceptance` / `debugging` / `receive-review` / `request-review` ref**：
   SAT runtime/端口提示条件化为 SAT 项目；外部项目用项目自己的 dev / preview / acceptance 实例。
8. **`superagentteam-feat-lifecycle`**：保留 `artifacts.model=sat-feature-index` 默认（F123.2），
   增加 `artifacts.model=external|none` 显式 opt-out 时按项目原生 issue/doc 约定，不强制 SAT
   feature doc / BACKLOG。
9. **守卫测试**：新增 `scripts/superagentteam/external-project-skills.test.mjs`，锁定关键 stage skills 的项目
   profile / AGENTS 边界与 worktree / merge-gate / console-dev / feat-lifecycle 条件化语义。

### 明确不做（F126 非目标）

- 不改 daemon / shared / web 运行时代码；不新增 API、表、migration、缓存。
- 不实现 dogfood 后补的 Clowder parity 缺口：Project Setup / registry / import-backlog、memory
  cold-start / knowledge-engineering、项目级 skill/MCP 能力、governance reset/cleanup、external
  PR truth 绑定、Dispatch Mission Pack、支撑 skills、完整 SOP evaluator / lane classifier /
  feature-truth / evidence manifest。
- 不改 `sop-definitions/develop-sop.yaml` 规则文本，不升 SOP definition 版本（规则层已在 F123.2
  v0.13.0 条件化；本 feature 只改 skill 文本，skill hash 由 `SopTurnTrace` 自然记录）。
- 不改变 SAT 仓库自身流程：SAT profile 仍走 `superagentteam-cli` / `superagentteam-work` /
  SAT checks / `gh pr merge --merge`。

## User Journey

1. 外部项目 thread 进入 `impl`：worker 先读 `superagentteam.project.yaml` 与 `AGENTS.md`，按
   `worktree.mode=git-worktree` 用 `git worktree` 开隔离工位，base 用项目默认分支；不尝试
   `npm run worktree:new`。
2. 进入 `quality_gate`：worker 用 profile `commands.test/check/build` 与项目 CI；diff base 用
   项目默认分支；SAT runtime 3005/3014 不参与。
3. 进入 `review` / `merge`：local review verdict 覆盖 exact HEAD；local-only task 在本地分支
   按项目约定 merge；若项目有 GitHub PR/CI，则按项目原生 PR 流程与 checks。
4. SAT 仓库自身 thread：profile 显示 `superagentteam-cli` / `superagentteam-work`，行为与
   F123.2 / F125 完全一致。
5. opt-out 项目（`artifacts.model=external|none`）：feature lifecycle 不创建 SAT Fxxx / BACKLOG，
   仍按项目 profile 执行 worktree / quality / review / merge。

## Acceptance Criteria

- [x] AC-1：`superagentteam-worktree` 按 `worktree.mode`（`superagentteam-cli` / `git-worktree` /
  `project-native` / `unknown`）分支；SAT CLI / 端口 / ledger 仅 SAT 仓库；外部项目用 git worktree 或
  项目命令，不假设 SAT CLI / 分支。
- [x] AC-2：`superagentteam-merge-gate` 的 base / protected / checks / merge command / review
  authority 以项目 profile / AGENTS 为准；支持 local-only 与项目原生 PR/merge；SAT 默认值明确条件化。
- [x] AC-3：`superagentteam-quality-gate`、`superagentteam-co-creation-docs`、`superagentteam-acceptance`、
  `debugging`、`receive-review`、`request-review` ref、vision ref 的项目分支/命令/runtime 端口语义条件化。
- [x] AC-4：`superagentteam-console-dev` 明确只适用于 SAT Console / `superagentteam-web` 或项目显式采用；
  外部项目不被强制 SAT Console 路径与四道门。
- [x] AC-5：`superagentteam-feat-lifecycle` 保留 F123.2 默认 `sat-feature-index`，`external|none`
  opt-out 时按项目原生文档约定。
- [x] AC-6：`scripts/superagentteam/external-project-skills.test.mjs` 通过；`check:sop-doc-sync`、`check:sop-definitions`、
  `npm run test:scripts`、`NODE_ENV=development npm run build:offline` 通过。
- [x] AC-7：非作者 review / merge / post-merge CI / 隔离 dogfood 栈构建验证通过；closeout 文档同步。

## AC-E2E

- B: covered — `scripts/superagentteam/external-project-skills.test.mjs`
- U: n/a — 只改 skill prompt 文本与静态守卫测试，无 Hub Web 变更
- P: n/a — 无外部 provider / 网络调用变更

## Dependencies

- F123.2（`ProjectProfile` / project overlay / default governance / project memory / v0.13.0）
- F089（SOP stage skills / skill catalog / `SopTurnTrace`）
- F120（SAT worktree lifecycle；仅 SAT 仓库模式使用）
- F125（Mission Hub；dogfood 观察面）

## Risks

- **SAT 仓库行为回退**：把 SAT 默认值写清为 `superagentteam-cli` / `superagentteam-work` 条件分支，
  保留原有 SAT checks / worktree 命令；review 覆盖 SAT 与 external 两种 profile。
- **overlay 与 skill 再冲突**：统一在 skill 顶部声明 project profile / AGENTS 优先；不引入第二套
  profile 解析。
- **外部项目端口/实例假设**：所有 `3005/3014`、`3007/3016`、SAT script 命令加 SAT 项目条件；
  外部项目未给命令时写 unknown / 问用户，不编造。
- **范围膨胀**：只修 stage skills 的项目化；dogfood 后补的 parity 缺口不在本 feature 内。

## Implementation Notes

- 改动文件：`packages/superagentteam-skills/skills/superagentteam-{worktree,merge-gate,quality-gate,co-creation-docs,console-dev,acceptance,debugging,receive-review,feat-lifecycle}/SKILL.md`、
  `superagentteam-quality-gate/refs/vision-evidence-workflow.md`、`superagentteam-request-review/refs/review-request-template.md`。
- 新增守卫测试：`scripts/superagentteam/external-project-skills.test.mjs`。
- 不改 manifest / catalog / SOP definition / 运行时；skill 内容通过现有 `check:sop-doc-sync` 与
  `npm run test:scripts` 校验。

## Verification Evidence

- **守卫测试（RED → GREEN）**：`node --test scripts/superagentteam/external-project-skills.test.mjs` — 改 skill 前
  6/6 fail；改后 6/6 pass（project profile / AGENTS 边界、worktree 四模式、merge-gate local-only /
  `vcs.defaultBranch` / 项目原生、quality / co-creation-docs default branch、console-dev 范围、
  feat-lifecycle opt-out）。
- **SOP / 文档门禁**：`npm run check:sop-doc-sync` — 6 stages / 6 gates / 40 catalog skills pass；
  `npm run check:sop-definitions` — 1 definition / 4 roles / 6 stages / 6 gates / 50 rules pass；
  `npm run check:doc-index` — 136 feature docs / 126 BACKLOG rows pass；`git diff --check` pass。
- **脚本 / skills 测试**：`npm run test:scripts` — 142/142 pass（含新 6 条守卫测试）；
  `npm test --workspace @superagentteam/skills` — 2 files / 18 tests pass。
- **构建**：`NODE_ENV=development npm run build:offline` — pass（fresh worktree 安装依赖并从 runtime
  复制 pinned model data；生成物未纳入 git）。
- **范围**：无 daemon / shared / web 运行时代码改动；无 DB / migration / API / SOP definition 变更；
  `superagentteam-worktree` / `merge-gate` 等 SAT 仓库默认路径保留并明确条件化。
- **PR / CI**：PR #626 首轮 CI run `52083833047`（reviewed HEAD `c863e1052ebd`）7/7 pass；base
  前进 PR #619 后同步到 `0ef03e65a444`，CI run `52084854731` 7/7 pass；merge commit
  `6fa2336cbe2898187ac59fe1c1c905530dbc0bda`，post-merge CI run `52085903704` 7/7 pass。
- **隔离 dogfood 栈验证**：在 F126 HEAD `0ef03e65a`（与 merged `6fa2336c` 同树）用临时 dataDir /
  临时 env 启动隔离栈（web 3210 / daemon 3211，独立 `installationId`）— health ready 200、web 200、
  `/mission-hub` 200；构建后的 `dist/skills/superagentteam-worktree/SKILL.md` 含「项目边界 /
  worktree.mode / git-worktree / vcs.defaultBranch」；验证后已停止，未触碰生产 runtime/dataDir。

## Closeout Evidence

- **Review**：砚砚 (`cat-5djcf13b`) 非作者 exact-HEAD review **approve** @
  `c863e1052ebdca831c6ed0a6f77ba8737f32e490`（typed fact
  `local-review:0001798361529761-005687-d4823d00:approved`；无 P1/P2；2 条非阻塞 P3：worktree
  `unknown` 可加探测建议、merge-gate local-only 记录载体格式待 dogfood 暴露）。
- **合入**：review 后 base 前进 PR #619（F124 cloud-review hardening，与本 PR 文件零交集）；按
  merge-gate continuity 将 base merge 到分支（`0ef03e65a444`），authored diff sha256 前后完全相同
  `3472ac0cde193444cc31abf33bd1f61ee303f87cd91e9f8e707075d351543c52`，C1/C2/C3 满足，author 留痕
  PR comment `#issuecomment-8116423118`；PR #626 merged
  `6fa2336cbe2898187ac59fe1c1c905530dbc0bda`（2026-12-27T09:08:36Z）。
- **CI**：PR CI `52083833047` + 同步后 CI `52084854731` + post-merge CI `52085903704` 均 7/7 绿。
- **隔离栈**：`0ef03e65a` 隔离栈（3210/3211）health ready / web 200 / `/mission-hub` 200，验证后停止
  （见 Verification Evidence）。
- **工位**：`/home/ming/agent/superagentteam-f126-stage-skills` released（txn
  `3c4b1861-b987-4bd4-9bd5-6d02c328ceec`）。
- **诚实边界**：真实外部 repo dogfood（目标 repo clone + SOP binding 实操）尚未执行——本 feature
  闭环的是 dogfood 前置 #1；#2（目标 repo / 隔离 clone / local-only 执行边界）与 #3（原地真仓 /
  真 PR / 项目级 MCP 等条件项）按 operator 选择推进。
