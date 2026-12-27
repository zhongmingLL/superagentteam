---
feature_ids: [superagentteam/F119]
related_features: [superagentteam/F089, superagentteam/F086, superagentteam/F095, superagentteam/F104, superagentteam/F105, superagentteam/F109, superagentteam/F112, superagentteam/F113]
topics: [skill, sop, base, catalog, migration, collaboration, memory, schedule]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-22
updated: 2026-12-22
source_decision: "operator 2026-12-22：开 F119 迁移 8 个开发相关 skill；和开发 SOP 不相关的 skill 都应该是 base"
---

# F119: Skill migration — 8 个开发相关 skill + base/SOP 重分层

> **Status: implemented — PR #604 merged `a959d12ae`（reviewed exact HEAD `6bc491f1a`，砚砚 approve
> 无 P1/P2；CI 7/7 run `51096731424`）；runtime 已部署 `a959d12ae`（bootSequence 310，health ready，
> web 200，`--check-write` ok；catalog 40 skills / 27 base / 13 SOP，SOP definition v0.10.0）。**
> — operator 2026-12-22 审计后拍板：开 follow-up 迁移 8 个 Clowder 开发相关 skill，并把与开发
> SOP 不相关的 skill 全部归为 `layer: base`。
>
> **F128 follow-up（2026-12-27）：** operator 复审后把 8 个开发/方法论 skill 移回
> development SOP（`writing-skills` 保留 base）；现 40 = 19 base + 21 SOP。见
> `docs/features/F128-system-prompt-slimming.md`。

## Why

SAT 已有 F086 定时、F095–F105 任务/球权、F109 memory、F112 propose_thread、
F113 workspace_navigate 等能力，但 Clowder 的 8 个开发相关 skill 一直没有迁移：
`receive-handoff-grounding` / `thread-orchestration` / `cross-thread-sync` /
`cross-cat-handoff` / `memory-navigation` / `memory-search-best-practices` /
`workspace-navigator` / `schedule-tasks`。F089 把它们记为 P3 缺口 / 需 re-scope，
当时的部分阻塞（message-mode memory、Hub workspace、propose_thread、scheduler）
现已落地，但 skill catalog 没有回填。

同时，catalog 把一批跨领域通用方法论（如 source-audit / plain-language /
writing-skills / self-evolution）挂在 `layer: sop` / `sops: [development]`，使
未绑定开发 SOP 的 generic agent 拿不到这些能力；operator 明确要求：
**和开发 SOP 不相关的 skill 都应该是 base**。

## What

1. **迁移 8 个 Clowder skill 到 base**（全部按 SAT 工具面重写，不照搬 Clowder MCP / 命令）：
   - `superagentteam-receive-handoff-grounding`：接球前 claim → resolver → verdict；
     映射 task/lease/dispatchGate/review verdict/approval/hold waitFor。
   - `superagentteam-thread-orchestration`：拆解、`propose_thread`、依赖/并行、回报；
     适配 F112 Phase 2（parentThreadId / reportingMode / declaredWorkMode / #ideate）。
   - `superagentteam-cross-thread-sync`：发现、`cross_post_message`、争用与处置；
     明确 SAT 无 `list_threads`/`get_thread_cats`，用 `feat_index`/已知 threadId。
   - `superagentteam-cross-cat-handoff`：task handoff / dispatch / session handoff /
     review request 路由与交接包；不把通知当球权转移。
   - `superagentteam-memory-navigation`：`search_evidence` / `memory_read` /
     `list_recent` + `feat_index` / `thread_context` 的入口路由与噪音控制。
   - `superagentteam-memory-search-best-practices`：8 类题型、覆盖/absence/delta、
     单一 owner 闭环与证据边界。
   - `superagentteam-workspace-navigator`：模糊“打开/看看” → `workspace_navigate`，
     `applied/blocked/queued/unconfirmed` 真实投递语义。
   - `superagentteam-schedule-tasks`：SAT 审批式 `propose_schedule`（create/pause/
     resume/cancel）+ once/cron/timezone + `get_approval` 核对。
2. **base/SOP 重分层**：
   - `layer: base`（不声明 `sops`）：上述 8 个新 skill + 11 个跨领域通用 skill
     （`collaborative-thinking`、`source-audit`、`plain-language`、`tech-writing`、
     `code-as-harness`、`writing-skills`、`self-evolution`、`incident-response`、
     `vision-rescue`、`eval-design`、`opensource-ops`）。
   - `layer: sop` / `sops: [development]`：只保留开发 SOP 专属 13 个
     （`feat-lifecycle`、`writing-plans`、`worktree`、`tdd`、`debugging`、
     `quality-gate`、`request-review`、`receive-review`、`merge-gate`、
     `acceptance`、`fresh-context-review`、`co-creation-docs`、`console-dev`）。
   - `sop-definitions/develop-sop.yaml` 的 stage `skills[]` 只引用 SOP 专属 skill；
     重新生成 `sop-definition.generated.ts`（base 由 `createSopTurnPlanner` 始终注入）。
   - 注入语义变化按 022 约定把 `develop-sop.yaml` 的 `version` 升到 **0.10.0**
     （semver minor：roles/stages/gates/rules 结构不变，stage skills / base 注入策略改变）。
3. **回归与文档**：
   - catalog 40 skills（27 base + 13 SOP）与 base/SOP 分层测试；无 Clowder 专有工具名/
     命令泄漏进 new skills。
   - `createSopTurnPlanner` 测试：未绑定线程拿到全部 base（含 8 个新 skill 与通用方法论）；
     开发 SOP 线程的 `sopSkillIds` 只剩 13 个专属 skill。
   - 更新 F089 inventory / base-vs-sop、skills README、sop-definitions README、BACKLOG、
     docs/README 与 F119 实施记录。

**不迁移（明确边界）**：

- 不新增 A2A 工具（`list_threads` / `get_thread_cats` 等缺口用现有 `feat_index` /
  `thread_context` / `list_agents` 适配；需要时另立 feature）。
- 不照搬 Clowder 的 `sourceTier`/`actionFamily` 分类学、`pnpm worktree:*`、
  `register_pr_tracking`、schedule templates/preview 等不存在或语义不同的工具面。
- 不引入第二套 SOP catalog；不改 L0 权限/工具策略。

## Acceptance Criteria

- [x] AC-1：8 个新 skill 均在 `packages/superagentteam-skills/skills/` 与 `manifest.yaml` 中，
  `layer: base` / `sops: []`，frontmatter description 含 Use when / Not for / Output；
  catalog 40 skills / 0 diagnostics。
- [x] AC-2：11 个跨领域通用 skill 改为 `layer: base` / `sops: []`；13 个开发 SOP 专属
  skill 保持 `layer: sop` / `sops: [development]`；`develop-sop.yaml` stage skills 只引用
  sop 层并经 `check:sop-definitions` 校验，generated shared type 同步。
- [x] AC-3：`createSopTurnPlanner` 未绑定/generic 线程 baseSkillIds 含 27 个 base；绑定
  development 时 baseSkillIds=27、sopSkillIds=13，无 warning；planHash 正常。
- [x] AC-4：新 skill 不引用 Clowder 专有工具/命令（`cat_cafe_*`、`register_pr_tracking`、
  `pnpm worktree:*` 等），工具名与 SAT `tool-surface` 一致。
- [x] AC-5：F089 inventory / base-vs-sop / README / BACKLOG / docs 索引更新；skills 测试、
  daemon 全量、`npm run check`、`build:offline` 全绿；非作者 review 通过。

## 实施记录

- 2026-12-22 实现：新增 8 个 SAT-native base skill（`receive-handoff-grounding` /
  `thread-orchestration` / `cross-thread-sync` / `cross-cat-handoff` / `memory-navigation` /
  `memory-search-best-practices` / `workspace-navigator` / `schedule-tasks`）；11 个跨领域
  通用 skill 升为 base；13 个开发 SOP 专属保持 `layer: sop`；`develop-sop.yaml` stage
  `skills[]` 收敛至 SOP 专属 skill，`version` 升至 `0.10.0`，`sop-definition.generated.ts`
  重生成；022 同步 40/27/13 口径与升 version 触发条件；F089 inventory / base-vs-sop /
  skills README / BACKLOG / docs 索引更新。
- 本地验证：skills 2 files / 18 tests；daemon 全量 175 passed | 4 skipped files、1157
  passed | 5 skipped tests；定向 f119 + f089 + f107 + f111 等 8 files / 46 tests；全部
  check scripts（sop-definitions、sop-doc-sync 40 skills、doc-index 129/119、ts-imports、
  `tsc --noEmit`）+ `NODE_ENV=development npm run build:offline` 全绿。
- 非作者 review：PR #604 round 1 changes_requested @ `6bf991c1ceea0e534319dac6872bed283872900f`
  （P2：注入语义变化未升 version）；delta fix 升 `0.10.0` + 同步 f089 / f107 / f111 真实
  断言 + 022 现状引用（保留 2026-12-14 历史快照）；delta approve @
  `6bc491f1af536a47ae1a217f32fb50fc387dcdd0`（`headChangeCause: review-fix`）。
- CI：7/7 run `51096731424` 全绿；合入：PR #604 merged
  `a959d12ae3f1e1b8aa93eee3e84dccbcee5b2a74`；post-merge push CI `51098859881` 全绿。
- Runtime 部署：`a959d12ae3f1e1b8aa93eee3e84dccbcee5b2a74`，bootSequence 310，health ready，
  web 200，`/api/threads` 200，`runtime status --check-write` ok；runtime catalog 40 skills
  （27 base / 13 SOP），SOP definition v0.10.0；无 migration；部署前备份
  `f018.db.bak-f119-runtime-20261222T1552Z`（integrity ok）。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f119-skill-layering.test.ts`（真实
  catalog + SOP turn planner；验证 base/SOP 集合与无 Clowder 专有引用）。
- U: n/a — 不改 Hub Web 源码；skill 注入是 system prompt/worker 装配层，由 catalog +
  turn-plan daemon tests 与真实 pi spawn 参数回归覆盖。
- P: n/a — 无外部 provider/网络调用；skill 为本地静态资产。

## Dependencies

- F089（SOP platform / skill catalog / base-vs-sop）
- F086（scheduler / propose_schedule）
- F095–F105（task / dispatch / action lease / custody / task base skill）
- F109（memory A2A tools / cues / Memory Hub）
- F112（propose_thread）、F113（workspace_navigate）

## Risks

- **base 数量上升（27 个）**：未绑定线程也会注入全部 base skill 路径；需验证 pi 的
  skill 加载是可发现而非全量正文占用，且 base 组仍保持稳定顺序（manifest 顺序）。
- **SOP 定义 version + revision 变化**：移除 base skills 会改变 `develop-sop.yaml` 的
  definition version（0.9.0 → 0.10.0）与 revision / planHash；thread binding 的 drift
  检查按设计提示，不是数据破坏。部署后已有绑定可能提示 drift，需观察。
- **skill 内容与真实工具漂移**：8 个 skill 必须只写 SAT 现成工具；新增能力改变工具面时
  同步更新 skill 与本测试。

## Open Questions

无阻塞项；是否补 `list_threads` / `get_thread_cats`、是否把 `console-dev` 再降为
base 留后续 operator 判断。
