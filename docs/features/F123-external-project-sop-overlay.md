---
feature_ids: [superagentteam/F123]
related_features: [superagentteam/F089, superagentteam/F093, superagentteam/F107, superagentteam/F121]
topics: [sop, external-project, project-profile, overlay, knowledge-engineering, dogfood]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-24
updated: 2026-12-24
source_decision: "operator 2026-12-23：建两个任务，依次开始实现（F122 Cloud context-blind review → F123 开发 SOP 外部项目化）"
---

# F123: 开发 SOP 外部项目化 — ProjectProfile + SOP overlay

> **Status: implemented — PR #613 merged `514b015f812b`（reviewed exact HEAD
> `dd0f48cead18e84c6208538924b81f4a3261dd71`，砚砚 approve 无 P1/P2，3 条非阻塞 P3；PR CI
> 7/7 run `51396457350`；post-merge push CI `51398254149` success；runtime 已部署
> `514b015f812b`，bootSequence 316）。** — operator 2026-12-23 要求依次实现两个后续需求；F122 收口后启动
> F123：让 development SOP 能用于外部项目开发，同时不把 SAT 自己的 F 编号 / BACKLOG /
> docs/features / npm 命令 / worktree 约定硬搬进外部 repo。

## Why

SAT 的 `thread.projectPath` 已经可以指向任意绝对目录，worker cwd 也会切到目标项目，pi 还会
自动读取目标项目的 `AGENTS.md`；但 development SOP 的机器定义、narrative 和 skill 仍带 SAT
项目假设：

- `kickoff-f-number` / `kickoff-skip-backlog` 要求分配 F 编号、写 `docs/features`、加
  `BACKLOG.md`；
- `impl-branch-target` / `impl-worktree` 写死 `superagentteam-work` / SAT worktree 约定；
- `kickoff-reuse-card`、`impl-kernel-*`、`impl-upstream-*`、`completion-backlog-*` 等规则
  默认项目是 SAT / pi downstream；
- 外部项目往往已有自己的 issue / doc / command / branch / PR / review authority，不能要求
  它为了用 SOP 先复制一套 SAT 文档。

F123 采用 **zero-write runtime overlay**：runtime 带方法，repo 提供项目真相（对齐 Clowder
F302 的“默认零写入出征”原则）。不向外部 repo 写治理文件；由只读 `ProjectProfile` 把项目
真实约定注入 SOP prompt，并让 SAT 专属规则显式变成项目 overlay 条件。

## What

1. **只读 ProjectProfile resolver**（`domains/sop-platform/project-profile.ts`）：
   - 读取可选的 `superagentteam.project.yaml`（项目根，schema
     `superagentteam/project-profile@v1`）；文件不存在则自动探测，不写任何文件。
   - 自动探测：`BACKLOG.md` + `docs/features` 是否存在（`artifacts.model` =
     `sat-feature-index` / `external`）；`package.json` scripts + lockfile → `test` / `check` /
     `build` 命令；SAT worktree CLI 是否存在，否则有 `.git` 则为 `git-worktree`；
     `package.json.repository` / profile 提供 provider/repository；review 默认按 profile 或
     `unknown`。
   - 所有路径走 workspace containment；profile 非法 / 类型不符时退回 auto 并带 warning；
     profile 解析失败不影响 worker 启动。
   - 显式字段：`artifacts`（model / featureDocGlob / backlogFile）、`commands`（test / check /
     build）、`worktree`（mode / command）、`vcs`（provider / repository / defaultBranch /
     protectedBranches）、`review`（mode），以及 `source: profile|auto`、`warnings`。
2. **SOP prompt overlay**：
   - `sop-turn-plan` 在 active SOP binding 且 projectPath 可读时追加 `project-overlay` 段
     （新 `SopTurnSectionKind` + turn-context hook `T14`，order 250，位于 bulletin 和 narrative
     之间）。
   - 外部项目明确：`artifacts.model=external` 时使用项目原生 issue/doc 约定，不要求 Fxxx /
     `docs/features` / `BACKLOG.md`；命令只引用 profile/package.json 探测到的项目命令；worktree
     使用 `git-worktree` / 项目原生命令，不假设 SAT `npm run worktree:new`；项目 `AGENTS.md` /
     profile 优先。
   - SAT 项目（`sat-feature-index`）继续使用 Fxxx / feature doc / BACKLOG / SAT worktree。
   - projectPath 不可用（不存在 / denied）时不注入 overlay，不阻断 worker（resolver 返回
     `available: false` + warning，planner 跳过）。
3. **Workflow board 读模型**：
   - `getWorkflowSop` 在 active binding 且 profile 可用时返回 additive `projectProfile`
     （`source` / `artifacts` / `commands` / `worktree` / `vcs` / `review` / `warnings`）；
     无 binding / 不可用时不返回，旧 caller 兼容。
   - 不新增表 / migration / 写路径；每次读请求按需解析。
4. **SOP 定义项目化（`develop-sop.yaml` v0.12.0）**：
   - 把 SAT-specific 规则的 text / reason 改为 project overlay 条件：`kickoff-f-number`、
     `kickoff-skip-backlog`、`kickoff-reuse-card`、`impl-worktree`、`impl-branch-target`、
     `completion-backlog-row`、`completion-remove-backlog`、`completion-truth-sync`、
     `impl-kernel-*` / `impl-upstream-*`（明示 SAT/pi downstream only）。
   - 50 条规则数量与 `49 manual_only + 1 command_pattern` 分布不变；生成类型重算并同步版本断言。
5. **Dogfood / 验收**：
   - 用 disposable 外部 git repo fixture（`package.json` scripts、无 `BACKLOG.md`/`docs/features`）
     验证 planner 输出 external overlay、项目命令、`git-worktree` 与无 Fxxx 强制；可选
     `superagentteam.project.yaml` 覆盖验证；SAT-like fixture 继续走 sat-feature-index。
   - 验证不向外部 repo 写任何文件（fixture 前后文件列表 / mtime 对比）。

## Non-goals

- 不写 `superagentteam.project.yaml` 或任何治理文件到外部 repo；不做 portable bootstrap。
- 不做项目级 memory 索引 / external PR truth 绑定（留 F123 Phase 2；当前只做 prompt overlay +
  workflow board 读模型）。
- 不新增 skill catalog 条目（`knowledge-engineering` 迁移留后续）；不改 Hub Web。
- 不新增表 / migration / daemon scheduler；不自动改写外部 repo 的 CI / branch protection。

## Acceptance Criteria

- [x] AC-1：ProjectProfile resolver 只读、path-contained；auto 探测 artifacts / commands /
  worktree / vcs；profile 覆盖并校验；非法 profile 退回 auto + warning；不写外部 repo。
- [x] AC-2：active SOP + 可读 projectPath 注入 `project-overlay`（T14 order 250）；external
  项目明确不要求 Fxxx/BACKLOG/docs-features 与 SAT worktree；SAT 项目保留 SAT 约定；
  projectPath 不可用时不注入且不阻断。
- [x] AC-3：`getWorkflowSop` active binding 返回 additive `projectProfile`；unbound / 不可用
  不返回，旧 caller 兼容。
- [x] AC-4：`develop-sop.yaml` v0.12.0 规则项目化；50 条规则仍 = 49 manual + 1 command_pattern；
  generated definition 与版本断言同步。
- [x] AC-5：0022 / develop-sop / F089 gap / F123 / plan / BACKLOG / README 更新；F123 测试、
  daemon targeted/full、`npm run check`、`build:offline` 全绿；非作者 review 通过。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f123-external-project-profile.test.ts`
  （profile auto/override、planner prompt、workflow board、zero-write fixture）。
- U: n/a — 不改 Hub Web；overlay 通过已有 prompt / A2A tool JSON 暴露。
- P: n/a — 只读本地项目文件，不新增外部 provider / 网络调用。

## Dependencies

- F089（SOP 平台 / development definition）
- F093（turn-context hook pipeline）
- F107（`get_workflow_sop` 读模型）
- F121（SOP rule audit / 窄求值；规则分布不回退）

## Risks

- **自动探测误判**：`package.json` scripts / SAT worktree 脚本存在不代表项目意愿；profile 明确
  覆盖优先，未探测到的值保持 `unknown`，不猜。
- **规则文本漂移**：规则项目化会改 SOP definition semver；版本升 0.12.0 并同步 generated /
  测试 / 文档。
- **安全边界**：profile 与项目文件只通过 workspace containment 读取；不跟随外部 path / symlink
  逃逸；不读取 `.git` 内容，只读非敏感项目文件。
- **外部项目权威**：项目自己的 AGENTS.md / PR / CI / reviewer 仍是项目真相；SAT SOP overlay 是
  工作流辅助，不替代外部仓库治理。

## Open Questions

- 真实外部 repo 的 Phase 0 dogfood 仍建议 operator 给一个目标路径；当前用 disposable 外部
  repo fixture 验证零写入与 overlay 行为。
- 项目级 memory / external PR truth 绑定留下一阶段。

## Implementation Notes

- `packages/superagentteam-daemon/src/domains/sop-platform/project-profile.ts`：只读
  `superagentteam.project.yaml` + 自动探测。部分覆盖按模型一致性合并：改 `artifacts.model`
  或 `worktree.mode` 时清掉另一模式的自动探测值（feature glob / backlog / SAT 分支 / review /
  worktree 命令），避免残留 SAT 约定。非法 schema / 字段或 symlink 逃逸回退 auto 并带 warning。
- `sop-turn-plan.ts` 在 bulletin 与 narrative 之间注入 `project-overlay`；`turn-context/hooks.ts`
  新增 T14（order 250，`READONLY_CONTEXT`，required false）；`getWorkflowSop` 返回 additive
  `projectProfile`（active binding + 可读 projectPath）。
- `sop-definitions/develop-sop.yaml` 升 v0.12.0：SAT 专属规则改为 project overlay 条件，pi
  downstream 规则显式标 `[SAT/pi downstream only]`；规则分布保持 50 = 49 `manual_only` +
  1 `command_pattern`。
- `ProjectProfile` 不落库、不写项目文件、不新增 API 路由 / migration / Hub Web 改动。

## Verification Evidence

- Targeted：`npx vitest run packages/superagentteam-daemon/test/f123-external-project-profile.test.ts
  packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts
  packages/superagentteam-daemon/test/f093-turn-context-pipeline.test.ts
  packages/superagentteam-daemon/test/f107-workflow-board.test.ts
  packages/superagentteam-daemon/test/f111-sop-observability.test.ts
  packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts` → 6 files / 45 tests passed
  （F123 8 + 既有 37）。
- Daemon full：`NODE_ENV=development npm --prefix packages/superagentteam-daemon test` →
  177 files passed, 4 skipped；1170 tests passed, 5 skipped。
- Scripts：`npm run test:scripts` → 129 passed；`node --test scripts/sop-definitions.test.mjs` → 28
  passed；`check:sop-definitions`（1 definition / 4 roles / 6 stages / 6 gates / 50 rules）、
  `check:sop-doc-sync`（6 stages / 6 gates / 40 catalog skills）、`check:doc-index`（133 feature
  docs / 123 BACKLOG rows）通过。
- 全量门禁：`npm run check` 通过（含 tsc、web typecheck、browser smoke 与全部 repo checks）；
  `NODE_ENV=development npm run build:offline` 通过。

## Closeout Evidence

- **Review**：reviewed exact HEAD `dd0f48cead18e84c6208538924b81f4a3261dd71`；砚砚
  （`cat-5djcf13b`）non-author approve，无 P1/P2，3 条非阻塞 P3（`BACKLOG.md + docs/features`
  自动判定可能误判外部项目、`commands` 浅合并需显式 null 清空、lockfile 探测未覆盖 pnpm
  workspace 子包）。
- **Merge / CI**：PR #613 merged `514b015f812bfb6e6aff9fda133352a6a939fc82`；PR CI run
  `51396457350` 7/7 pass；post-merge push CI run `51398254149` success。
- **本地验证**：targeted 6 files / 45 tests；daemon full 177 files / 1170 tests（4 files / 5
  tests skipped）；`test:scripts` 129/129；sop-definitions 28/28；`npm run check`；`build:offline`；
  doc-index 133/123；sop-doc-sync 6 stages / 6 gates / 40 skills。
- **运行态**：runtime 已部署 `514b015f812bfb6e6aff9fda133352a6a939fc82`（bootSequence 316，
  health ready，web/threads 200，`--check-write` ok，definition v0.12.0 / 50 rules = 49
  `manual_only` + 1 `command_pattern`，无 migration；备份
  `f018.db.bak-f123-runtime-20261223T1756Z` integrity ok）。
- **Worktree**：F123 实现工位已 released（F120 CLI txn
  `bba97470-ee02-4180-b106-8290f2a1209d`，`dataDisposition: kept`）；closeout 工位
  `superagentteam-f123-closeout` 在 closeout PR 合入后 released。
