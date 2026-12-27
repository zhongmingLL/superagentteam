---
title: "F123 实施计划 — 开发 SOP 外部项目化（ProjectProfile + overlay）"
status: done
created: 2026-12-24
updated: 2026-12-27
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F123
related_features: [superagentteam/F123, superagentteam/F089, superagentteam/F093, superagentteam/F107, superagentteam/F121]
---

# F123 实施计划 — 开发 SOP 外部项目化（ProjectProfile + overlay）

来源：operator 2026-12-23「建两个任务，依次开始实现」；目标与范围见
`docs/features/F123-external-project-sop-overlay.md`。

> F123.1（2026-12-24）已合入 PR #613 并部署；本文件上半部分（契约 / W1–W4 / Closeout）为
> F123.1 历史计划；2026-12-26 operator 重开 F123.2，当前执行计划见文末「F123.2 重开计划」。

Architecture cell: `sop-platform`（project overlay / prompt / workflow read model）
Map delta: none（无表 / migration / web / 外部 provider；只读项目文件）
Why: development SOP 的规则和 skill 带 SAT 项目假设；外部项目需要 zero-write overlay，
让 runtime 带方法、repo 提供项目真相，不向外部 repo 写治理文件。

## 关键契约

- `ProjectProfile`：可选 `superagentteam.project.yaml` + auto 探测；fields：`artifacts` /
  `commands` / `worktree` / `vcs` / `review` / `source` / `warnings`；只读、path-contained。
- `artifacts.model`：`sat-feature-index`（有 BACKLOG+docs/features）或 `external`；决定 Fxxx /
  BACKLOG / docs/features 规则是否适用。
- Prompt section：`project-overlay`（`SopTurnSectionKind` + hook `T14` order 250）；projectPath
  不可用时不注入、不阻断；外部项目不假设 SAT worktree / npm 命令。
- `getWorkflowSop.projectProfile?` additive，active binding + 可用 profile 时才返回。
- `develop-sop.yaml` v0.12.0：SAT-specific rules 改为 project overlay 条件；规则总数/分布不变
  （50 = 49 manual_only + 1 command_pattern）。
- zero-write：fixture 前后文件列表 / mtime 不变。

## 工作单元

### W1 — ProjectProfile resolver
改动：`packages/superagentteam-daemon/src/domains/sop-platform/project-profile.ts`
（+ shared type `workflow-sop.ts` 如需）。
行为：optional `superagentteam.project.yaml` 解析/校验、auto 探测 artifacts/commands/worktree/
vcs、warning 与 fallback、path containment。
验证：F123 resolver tests（auto / profile override / invalid profile / denied / zero-write）。

### W2 — SOP prompt + hook + workflow board
改动：`sop-turn-plan.ts`、`turn-context/hooks.ts`、`tool-service.ts`（`getWorkflowSop`）、
`workflow-sop.ts`。
行为：注入 project-overlay section（T14 order 250）；`getWorkflowSop` 返回 additive profile；
更新 hooks/planner 既有断言。
验证：F123 integration tests + f093/f107/f089 targeted。

### W3 — SOP definition v0.12.0 规则项目化
改动：`sop-definitions/develop-sop.yaml`、`scripts/sop-definitions.generated`（实际
`packages/superagentteam-shared/src/types/sop-definition.generated.ts`）、相关版本断言测试。
行为：SAT-specific 规则改为 project overlay 条件；分布保持 49/1；generated revision 重算。
验证：`check:sop-definitions`、`sop-definitions.test.mjs`、F123 / 既有测试。

### W4 — 文档、验证、review、merge、closeout
改动：`docs/architecture/0022-sop-platform.md`、`docs/sop/develop-sop.md`、
`docs/features/F089/clowder-dev-sop-action-gap.md`、F123/BACKLOG/README/plan。
验证：targeted + daemon full + `npm run check` + `build:offline` + `check:sop-doc-sync` +
`check:doc-index`；请求砚砚 non-author review；CI 全绿后 merge；closeout 与 worktree release。

## 状态

- W1–W3：完成。
- W4：完成（review / merge / deploy / closeout 见下）。

## Closeout (2026-12-24)

- PR #613 reviewed exact HEAD `dd0f48cead18e84c6208538924b81f4a3261dd71`（砚砚 non-author
  approve，无 P1/P2，3 条非阻塞 P3）；merged `514b015f812bfb6e6aff9fda133352a6a939fc82`。
- PR CI run `51396457350` 7/7 pass；post-merge push CI run `51398254149` success。
- runtime 已部署 `514b015f812b`：bootSequence 316，health ready，web/threads 200，
  `--check-write` ok，definition v0.12.0 / 50 rules（49 `manual_only` + 1 `command_pattern`），
  无 migration；DB 备份 `f018.db.bak-f123-runtime-20261223T1756Z` integrity ok。
- F123 实现工位与 closeout 工位均按 F120 CLI released。

## F123.2 重开计划 (2026-12-27)

来源：operator 2026-12-26「外部项目和 SAT 项目对等，默认写入，装治理、生成文档；外部项目记忆
要考虑下怎么搞；充分考虑项目隔离」。

### W1 — Project identity & isolation foundation
- `domains/workspace/project-identity.ts`：git 逻辑 projectId（worktree 共享 / monorepo 子目录分离 /
  同路径换 repo 不复用）、logicalRoot、git 分支事实、`resolveProjectMemoryDbPath`。
- 验证：identity / worktree / monorepo / 同 basename 不同 repo 测试。

### W2 — Default governance & docs bootstrap
- `domains/sop-platform/project-bootstrap.ts`：active SOP 绑定/首次 dispatch 时自动幂等写入
  `superagentteam.project.yaml`、`AGENTS.md`（managed block）、`BACKLOG.md`、docs 模板；
  `bootstrap.mode auto|manual|off`、dry-run、已有文件 skip、失败回滚；`manual` 经
  `superagentteam project bootstrap <path>` CLI 触发；SAT 自身跳过。
- `project-profile.ts`：默认 `artifacts.model=sat-feature-index`；新增 `project` / `bootstrap` /
  `memory` 字段；external/none 仅显式 opt-out；overlay 改为 SAT-equal。
- `threads.ts` / `route.ts` / `a2a-runtime.ts`：bootstrap 接线；`develop-sop.yaml` v0.13.0。

### W3 — Per-project memory
- `memory/project-scope.ts`：当前 thread / projectPath 解析项目 memory.db（安装自身项目沿用
  `dataDir/memory.db`，外部项目 `dataDir/projects/<projectId>/memory.db`）；`listProjectThreadIds`。
- `MemoryIndexer.threadIds` 过滤 message/session；文件 source 增加 BACKLOG.md。
- `MemoryToolService` / `MemoryCueService` / `MemoryStatusService` / API / CLI `--project-path` /
  `--installation-root` / `ProjectMemoryRefreshManager` 全部项目化；无项目上下文保留
  `dataDir/memory.db` 兼容。
- 记忆索引根：home 项目取 `installationRoot` 当前 checkout（refresh runner 透传
  `--installation-root`）；外部项目取主 checkout（`logicalRoot`），保证每项目 DB 单 workspace。
- 验证：三项目（SAT + A + B）F001 同号不冲突、docs/messages/anchors/recent 不串、跨项目 read
  不命中、CLI 项目隔离、refresh manager 每项目 DB。

### W4 — 文档、验证、review、merge、deploy、closeout
- 更新 F123 / plan / 0022 / develop-sop / F089 gap / BACKLOG / README。
- 验证：F123.2 targeted、daemon full、`test:scripts`、`npm run check`、`build:offline`；
  请求砚砚 non-author review；CI 全绿后 merge；runtime 部署与 closeout。

## Closeout (2026-12-27)

- **Review**：PR #620 exact HEAD `deb18c706` 砚砚 approve（无 P1/P2，3 条非阻塞 P3）；PR #621
  `877df2ebf` approve；PR #622 `c61e0dcd5` approve。
- **Merge / CI**：PR #620 merged `be7c142ac211`（PR CI `51987058008` 7/7、post-merge `51989089313`
  7/7）；PR #621 merged `2d4494610626`（PR CI `51990645187` 7/7、post-merge `51991168490` 7/7）；
  PR #622 merged `b8f196f1afa7`（PR CI `51991843347` 7/7、post-merge `51992362895` 7/7）。
- **运行态**：runtime 部署 `b8f196f1afa76529494571a0d72c19f41094ff4a`（bootSequence 320，health
  ready，web/threads 200，`--check-write` ok，definition v0.13.0 / 50 rules，memory.db 单 workspace
  root `/home/ming/agent/superagentteam-runtime`，890 evidence）。
- **备份**：`f018.db.bak-f1232-runtime-20261226T1830Z`（integrity ok）；
  `memory.db.bak-f1232-workspace-mix-20261226T1843Z`、`memory.db.bak-f1232-pre-rebuild-20261226T1852Z`。
