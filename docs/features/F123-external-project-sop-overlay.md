---
feature_ids: [superagentteam/F123]
related_features: [superagentteam/F089, superagentteam/F093, superagentteam/F107, superagentteam/F121]
topics: [sop, external-project, project-profile, overlay, knowledge-engineering, dogfood]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-24
updated: 2026-12-27
source_decision: "operator 2026-12-23：建两个任务，依次开始实现（F122 Cloud context-blind review → F123 开发 SOP 外部项目化）；2026-12-26 重开：外部项目与 SAT 对等、默认写入治理/文档、项目记忆与项目隔离"
---

# F123: 开发 SOP 外部项目化 — ProjectProfile + SOP overlay

> **Status: done（F123.2 重开，2026-12-27；已合入并部署）** — operator 2026-12-26 重新定调：
> SAT 是个人项目，不需要 Clowder 的多用户/社区安全复杂度；**外部项目与 SAT 项目对等，
> 默认写入、装治理、生成文档**，并补齐**外部项目记忆**与**项目隔离**。F123.1 的 zero-write
> 默认与「external 默认 N/A」被本节取代；只读 profile/overlay 继续作为项目真相解析与读模型保留。
> F123.2 实现 PR #620 merged `be7c142ac211`（reviewed `deb18c706`，砚砚 approve 无 P1/P2），
> 部署验证后补两个记忆索引根修复：PR #621 merged `2d4494610626`（reviewed `877df2ebf`）与
> PR #622 merged `b8f196f1afa7`（reviewed `c61e0dcd5`）；最终 runtime 部署
> `b8f196f1afa76529494571a0d72c19f41094ff4a`（bootSequence 320）。
>
> **Status: implemented — PR #613 merged `514b015f812b`（reviewed exact HEAD
> `dd0f48cead18e84c6208538924b81f4a3261dd71`，砚砚 approve 无 P1/P2，3 条非阻塞 P3；PR CI
> 7/7 run `51396457350`；post-merge push CI `51398254149` success；runtime 已部署
> `514b015f812b`，bootSequence 316）。** — operator 2026-12-23 要求依次实现两个后续需求；F122 收口后启动
> F123：让 development SOP 能用于外部项目开发，同时不把 SAT 自己的 F 编号 / BACKLOG /
> docs/features / npm 命令 / worktree 约定硬搬进外部 repo。

## F123.2 重开：外部项目对等化 + 默认写入 + 项目记忆隔离

operator 2026-12-26 原话：**「外部项目和 SAT 项目是对等的，默认写入，装治理、生成文档，外部项目
记忆要考虑下怎么搞；所以要充分考虑项目隔离问题」**。

### F123.2 Scope

1. **默认对等**：外部项目不再默认 `artifacts.model=external`；所有项目默认 `sat-feature-index`
   （项目内 Fxxx / BACKLOG / docs/features / docs/plans）。`external` / `none` 只作为 profile
   显式 opt-out；`project.kind` 决定 `sat` / `pi-downstream` / `general`，kernel/upstream 规则
   只对 `pi-downstream`（含 SAT 自身）适用。
2. **默认写入治理与文档**：thread 绑定 active development SOP 时，自动对项目执行幂等 bootstrap：
   生成/合并 `superagentteam.project.yaml`、`AGENTS.md`（已有文件用 managed block，不覆盖用户内容）、
   `BACKLOG.md`、`docs/features/TEMPLATE.md`、`docs/plans/README.md`、`docs/lessons/README.md`、
   `docs/sop/develop-sop.md`。尊重 `bootstrap.mode: auto|manual|off`、dry-run、已有文件 skip、
   写入失败回滚；SAT 项目自身已治理，bootstrap 跳过。
3. **Project identity & 隔离**：稳定 `projectId`（git repo 逻辑身份 + 子路径；worktree 共享、
   monorepo 子目录分离、同路径换 repo 不复用）；以 projectId 隔离记忆数据库、F 编号、docs 与
   runtime 项目状态。
4. **外部项目记忆**：项目级隔离——安装自身项目沿用 `dataDir/memory.db`（保留既有 F109 数据与
   Hub 记忆页连续性），外部项目使用 `dataDir/projects/<projectId>/memory.db`；索引项目 docs +
   归属该项目的 thread messages + sealed sessions；A2A
   memory 工具与 CLI 按当前 thread / `--project-path` 解析 DB，默认只查当前项目，跨项目 anchor
   读不到；message/session source 按项目 thread 过滤；支持增量 refresh。
5. **版本**：`develop-sop.yaml` 升 **v0.13.0**（默认项目局部 Fxxx/BACKLOG/docs；opt-out 仅显式；
   pi downstream 条件化）；规则分布保持 50 = 49 `manual_only` + 1 `command_pattern`。

## F123.1 历史基线（2026-12-24，PR #613；已被 F123.2 取代）

> 以下 Why / What / Non-goals / Acceptance Criteria / Verification / Closeout 记录 F123.1
> 的只读 overlay 实现，作为演进历史保留；当前行为以本节上方 F123.2 与 Implementation Notes 为准。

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

F123.1 最初采用 **zero-write runtime overlay**：runtime 带方法，repo 提供项目真相（对齐
Clowder F302 的“默认零写入出征”原则）。不向外部 repo 写治理文件；由只读 `ProjectProfile`
把项目真实约定注入 SOP prompt，并让 SAT 专属规则显式变成项目 overlay 条件。
**F123.2 已推翻这一默认**：外部项目与 SAT 对等、默认写入治理与文档（见上方 Scope）。

## What

1. **只读 ProjectProfile resolver**（`domains/sop-platform/project-profile.ts`；F123.2 保留读模型并改为默认 sat-feature-index）：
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

- F123.1 原非目标（不写治理文件、不做项目级 memory）已由 F123.2 取代。
- 仍不做：external PR truth 绑定、跨项目共享检索、`knowledge-engineering` skill 迁移、Hub Web UI
  改造、自动改写外部 repo 的 CI / branch protection。
- 不新增关系表 / migration / daemon scheduler；项目记忆为独立 SQLite 文件。

## F123.1 Acceptance Criteria（历史，已完成）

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

### F123.2 Acceptance Criteria（2026-12-27 重开）

- [x] AC-6：默认对等——所有项目默认 `sat-feature-index`；profile 显式 `external/none` 才 opt-out；
  `project.kind=pi-downstream` 才启用 kernel/upstream 规则；`develop-sop.yaml` v0.13.0 + generated
  类型 / 测试版本同步。
- [x] AC-7：默认写入——thread 绑定 active SOP 时自动幂等 bootstrap（profile / AGENTS managed block
  / BACKLOG / docs 模板）；已有文件不覆盖、bootstrap.mode off/manual、dry-run、失败回滚；SAT 自身跳过。
- [x] AC-8：项目身份与隔离——git 逻辑 projectId（worktree 共享、monorepo 子目录分离、同路径不同
  repo 不复用）；安装自身项目 `dataDir/memory.db` + 外部项目 `dataDir/projects/<projectId>/memory.db`
  路径隔离。
- [x] AC-9：项目记忆——per-project memory DB；docs + 项目 thread messages + sessions 过滤索引；
  memory A2A 工具 / cues / API `projectPath` / CLI `--project-path` 作用域；跨项目 anchor 读不到；
  相同 F001 在不同项目互不冲突；增量 refresh 按项目独立。
- [x] AC-10：F089 / 0022 / develop-sop / F123 / plan / BACKLOG / README 更新；F123.2 测试、daemon
  targeted/full、`npm run check`、`build:offline` 全绿；非作者 review / merge / runtime deploy。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f123-external-project-profile.test.ts`
  （同组证据：`f123-project-isolation.test.ts`、`f123-default-write-api.test.ts`、
  `f123-project-bootstrap-cli.test.ts`、`f123-memory-api-isolation.test.ts`）。
- U: n/a — 不改 Hub Web；overlay 通过已有 prompt / A2A tool JSON 暴露。
- P: n/a — 仅本地项目文件与独立 SQLite 文件，不新增外部 provider / 网络调用。

## Dependencies

- F089（SOP 平台 / development definition）
- F093（turn-context hook pipeline）
- F107（`get_workflow_sop` 读模型）
- F121（SOP rule audit / 窄求值；规则分布不回退）

## Risks

- **默认写入误伤**：已存在文件 skip-only；`AGENTS.md` 用 marker managed block 不覆盖用户正文；
  `bootstrap.mode: off|manual` 可关闭；写入失败回滚；SAT 自身跳过。
- **项目隔离**：projectId 由 git 逻辑身份 + 子路径推导；同 repo worktree 共享项目记忆，monorepo
  子目录独立；每个项目独立 memory.db，默认不跨项目查询；同路径换 repo 不复用旧记忆。
- **规则文本漂移**：规则语义变化升 SOP definition minor（0.12.0 → 0.13.0）并同步 generated /
  测试 / 文档；50 条规则分布不变。
- **安全边界**：写入与读取均走 project root containment；拒绝 symlink 逃逸；projectId 不使用
  用户输入拼接文件名；不把项目数据写入另一个项目或 SAT 自身数据目录之外。
- **外部项目权威**：项目自己的 AGENTS.md / profile / PR / CI / reviewer 仍是项目真相；SAT 默认
  治理是项目内可编辑文件，不是不可覆盖的外部强制。

## Open Questions

- 真实外部 repo 的 Phase 0 dogfood 仍建议 operator 给一个目标路径；当前用 disposable 外部
  repo fixture 验证默认写入 / 幂等 / 项目隔离行为。
- 项目级 memory 已在 F123.2 实现；external PR truth 绑定、跨项目显式共享检索仍留后续。

## Implementation Notes

- `packages/superagentteam-daemon/src/domains/workspace/project-identity.ts`：F123.2 新增。基于 git
  common dir / root commit / remote + 子路径生成稳定 `projectId`；linked worktree 共享逻辑项目，
  monorepo 子目录分离；非 git 目录按 realpath hash；治理 bootstrap 写入当前线程 checkout 的
  `root`（不写回 linked worktree 的主 checkout）；`logicalRoot` 作为外部项目的稳定记忆根。
- `packages/superagentteam-daemon/src/domains/sop-platform/project-bootstrap.ts`：F123.2 新增。
  默认写入 `superagentteam.project.yaml`、`AGENTS.md`（managed block）、`BACKLOG.md`、
  `docs/features/TEMPLATE.md`、`docs/plans/README.md`、`docs/lessons/README.md`、
  `docs/sop/develop-sop.md`；幂等、已有文件 skip、`bootstrap.mode off/manual`、dry-run、失败回滚；
  SAT 项目跳过。
- `packages/superagentteam-daemon/src/domains/sop-platform/project-profile.ts`：默认 `artifacts.model`
  改为 `sat-feature-index`；新增 `project`（id/name/kind）、`bootstrap`（mode/version）、
  `memory`（scope）；自动探测 git default/protected branches；`external/none` 仅显式 opt-out；
  overlay 改为 SAT-governed project 口径（Fxxx 项目局部、`project.kind=pi-downstream` 才启用
  kernel/upstream）。
- `packages/superagentteam-daemon/src/memory/project-scope.ts`：F123.2 新增。项目记忆作用域解析；
  安装自身项目沿用 `dataDir/memory.db`（保留既有 F109 记忆与 Hub 记忆页连续性），外部项目使用
  `dataDir/projects/<projectId>/memory.db`；记忆索引根：home 项目取 `installationRoot` 当前
  checkout（避免 runtime linked worktree 索引到陈旧主 checkout），外部项目取主 checkout
  （`logicalRoot`），保证每个项目 DB 单 workspace、anchor 不冲突；`listProjectThreadIds` 供
  索引/CLI 过滤。
- `memory/indexer.ts`：支持 `threadIds` 过滤（message/session source 按项目 thread 集合）；文件
  source 增加 `BACKLOG.md`。
- `memory/tools.ts` / `turn-cues.ts` / `memory/status.ts` / `api/routes/memory.ts` / `cli/memory.ts`：
  thread / `projectPath` / `--project-path` 解析到项目 DB；无项目上下文仍用 `dataDir/memory.db`
  兼容旧 API；CLI `--project-path` 未指定 `--installation-root` 时始终走独立项目 DB，显式
  `--installation-root` 匹配才落 home DB；每个项目独立 refresh（`ProjectMemoryRefreshManager`）。
- `api/routes/threads.ts` / `domains/a2a/routing/route.ts`：SOP binding（创建 / 绑定 / dispatch）
  时自动执行默认 governance bootstrap；失败记录 warning，不阻断对话。
- `cli/project.ts`：`superagentteam project bootstrap <project-path> [--dry-run] [--json]`
  作为 `bootstrap.mode=manual` 的显式入口。
- `sop-turn-plan.ts` 在 bulletin 与 narrative 之间注入 `project-overlay`；`turn-context/hooks.ts`
  新增 T14（order 250，`READONLY_CONTEXT`，required false）；`getWorkflowSop` 返回 additive
  `projectProfile`（active binding + 可读 projectPath）。
- `sop-definitions/develop-sop.yaml` 升 v0.13.0：默认项目局部 Fxxx/BACKLOG/docs（含外部项目）；
  `external/none` 为显式 opt-out；pi downstream 条件化；规则分布保持 50 = 49 `manual_only` +
  1 `command_pattern`。
- `project-bootstrap.ts` 写入路径逐段 lstat 检查，拒绝 symlink 目标 / 目录越界；失败回滚。
- 不新增关系表 / migration / Hub Web；项目记忆为独立 SQLite 文件，按 projectId 物理隔离。

## F123.1 Verification Evidence（历史）

- Targeted：`npx vitest run packages/superagentteam-daemon/test/f123-external-project-profile.test.ts
  packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts
  packages/superagentteam-daemon/test/f093-turn-context-pipeline.test.ts
  packages/superagentteam-daemon/test/f107-workflow-board.test.ts
  packages/superagentteam-daemon/test/f111-sop-observability.test.ts
  packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts` → 6 files / 45 tests passed
  （F123 8 + 既有 37）。
- Daemon full：`NODE_ENV=development npm --prefix packages/superagentteam-daemon test` →
  177 files passed, 4 skipped；1170 tests passed, 5 skipped。
- Scripts：`npm run test:scripts` → 129 passed；`node --test scripts/superagentteam/sop-definitions.test.mjs` → 28
  passed；`check:sop-definitions`（1 definition / 4 roles / 6 stages / 6 gates / 50 rules）、
  `check:sop-doc-sync`（6 stages / 6 gates / 40 catalog skills）、`check:doc-index`（133 feature
  docs / 123 BACKLOG rows）通过。
- 全量门禁：`npm run check` 通过（含 tsc、web typecheck、browser smoke 与全部 repo checks）；
  `NODE_ENV=development npm run build:offline` 通过。

## F123.1 Closeout Evidence（历史）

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

## F123.2 Verification Evidence

- Targeted：`npx vitest run` F123 5 files / 20 tests + 相关回归 8 files / 54 tests = 13 files /
  74 tests passed（f123 profile/isolation/default-write/bootstrap-CLI/memory-API 隔离、
  cli-memory、f089/f093/f107/f109/f110/f111/f121）。
- Daemon full：`NODE_ENV=development npm --prefix packages/superagentteam-daemon test` →
  182 files passed, 4 skipped；1194 tests passed, 5 skipped（全量负载下 1 次 f053 fullstack E2E 5s
  超时，单文件复跑 2/2 通过，连续第二次全量通过）。
- Scripts：`npm run test:scripts` → 136 passed；`check:sop-definitions`（1 definition / 4 roles /
  6 stages / 6 gates / 50 rules = 49 manual + 1 command_pattern）、`check:sop-doc-sync`（6 stages /
  6 gates / 40 catalog skills）、`check:doc-index`（134 feature docs / 124 BACKLOG rows）、
  `check:daemon-layout` 通过。
- 全量门禁：`npm run check` 通过（含 biome、tsc、web typecheck、browser smoke 与全部 repo checks）；
  `NODE_ENV=development npm run build:offline` 通过；`git diff --check` 干净。
- Follow-up fix #621/#622：F123 回归 8 files / 37 tests、daemon full 182 files / 1194 tests、
  `test:scripts` 136/136、`npm run check`、`build:offline` 全部通过；PR #621 CI `51990645187`
  7/7、post-merge CI `51991168490` 7/7；PR #622 CI `51991843347` 7/7、post-merge CI `51992362895`
  7/7。

## F123.2 Closeout Evidence

- **Review**：PR #620 reviewed exact HEAD `deb18c706729aca582839d0ff50f7832b9b97b57`（砚砚
  `cat-5djcf13b` non-author approve，无 P1/P2，3 条非阻塞 P3：best-effort rollback / non-greedy
  managed block regex / identity git spawn 开销）；PR #621 reviewed `877df2ebfce6dab4a467b5cb99837c0473c857bf`
  approve；PR #622 reviewed `c61e0dcd574dcd78568c17af19b2bee356d068ce` approve。
- **Merge / CI**：PR #620 merged `be7c142ac2117e0c844a723a561afa9b051ad919`（PR CI `51987058008`
  7/7、post-merge CI `51989089313` 7/7）；PR #621 merged `2d449461062689e3b800b01fa2108af4bbb322cd`
  （PR CI `51990645187` 7/7、post-merge CI `51991168490` 7/7）；PR #622 merged
  `b8f196f1afa76529494571a0d72c19f41094ff4a`（PR CI `51991843347` 7/7、post-merge CI
  `51992362895` 7/7）。
- **运行态**：runtime 已部署 `b8f196f1afa76529494571a0d72c19f41094ff4a`（bootSequence 320，
  health ready，web/threads 200，`--check-write` ok，definition v0.13.0 / 50 rules = 49
  `manual_only` + 1 `command_pattern`）；记忆库重建为单 workspace（collection root
  `/home/ming/agent/superagentteam-runtime`，890 evidence = 463 file + 426 message + 1 session；
  `index_degraded` 仅因 11 个既有高熵文档 `secret_redacted` 跳过，无索引失败）。
- **备份**：`f018.db.bak-f1232-runtime-20261226T1830Z`（integrity ok）；
  `memory.db.bak-f1232-workspace-mix-20261226T1843Z` 与
  `memory.db.bak-f1232-pre-rebuild-20261226T1852Z`（派生索引备份）。
- **Worktree**：实现工位 `superagentteam-f123-external-equal` 在 closeout PR 合入后按 F120 CLI
  released。
