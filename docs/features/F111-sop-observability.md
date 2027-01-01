---
feature_ids: [superagentteam/F111]
related_features: [superagentteam/F089, superagentteam/F093, superagentteam/F059, superagentteam/F110]
topics: [sop, observability, trajectory, events, doc-sync, hub]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21：022 口径对齐 + SOP 可观测"
---

# F111: 022 口径对齐 + SOP 可观测

> **Status: implemented — operator 2026-12-21 点单「022 口径对齐 + SOP 可观测」；
> PR #578 merged `ff7f7ecd14c10475c1b2344c2c9fb0f67dcfa2a3`（reviewed exact HEAD
> `0d7fade50d4bb7e21ecf1cb8e160338548072c09`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；
> CI 7/7 run `50811199986` success）；runtime 已部署 `ff7f7ecd1`（bootSequence 290，
> health ready，web 200，`--check-write` ok）。** 基线：`origin/superagentteam-work` @
> `e724b3ae4`（PR #577 F089 gap 复核）。实施计划：
> `docs/plans/0094-f111-sop-observability.md`。
>
> 关联：`docs/architecture/0022-sop-platform.md`（本次对齐对象）、
> `docs/features/F089/clowder-dev-sop-action-gap.md`（G6 现状）。

## 0. 结论先行

1. **先把 022 说真。** `develop-sop.yaml` 50 条规则中 43 条是 `manual_only`；其余
   predicate（3 `command_pattern` / 3 `changed_files_require_command` /
   1 `git_state_predicate` / 0 `path_exists`）目前只有编译期 schema 校验，**没有
   运行期 evaluator**。022 不再把它们写成已实现。
2. **把已有 trace 变成可读证据。** `SopTurnTrace` 已持久化在
   `turn_executions.sop_trace_json`；F111 在 `GET /api/thread-trajectory` 与
   `GET /api/invocation-trajectory` 暴露 `TrajectoryAgentSummary.sopTrace`，并在 Hub
   `TrajectoryPane` 展示 SOP scope、role、stage、degraded、hashes 与 skills。
3. **发射 SOP 生命周期日志，不建第二套审计表。** `sop.binding_resolved` /
   `sop.plan_resolved` / `sop.plan_invalid` / `sop.drift_detected` / `sop.rebound`
   经既有 `A2ALog` 写入本地 observability JSONL 日志（`dataDir/logs/daemon.log`，
   strict field allowlist，只含 id / hash / count / role / stage）。
4. **把 drift 变成结构化事件。** `SopTurnPlan` 新增可选 `drift`，记录 pinned 与
   compiled version / revision 的差异；`route.ts` 在 plan 解析时发 `sop.drift_detected`。
5. **给叙事加结构门。** `npm run check:sop-doc-sync` 校验 `docs/sop/develop-sop.md`
   覆盖全部 stage、只引用已定义 gate 与 catalog skill；语义一致性仍交 review。

## 1. Why

2026-12-20/21 的 F089 缺口复核暴露三类口径问题：

- 022 §1.1 仍停在 legacy orphan / 只有 `rich-messaging` 的旧事实；
- 022 §2.3 把未实现的 predicate 写成「实现」；
- 022 §5.5 声明了 `sop.*` 事件与 trajectory 读模型，但代码只把 `SopTurnTrace` 落库，
  API / Hub 未暴露、事件无发射点，`check:sop-doc-sync` 仍标「未来」。

如果不先对齐，后续 dogfood / compliance eval 会把「设计上写了」误当成「运行时已经做到」。
本 feature 的目标是：**文档说真 + 运行时观测可读 + 结构漂移可查**。

## 2. Current State / Drift

- `SopTurnTrace` 类型与持久化已存在（F089.3 / F093）；`turn_executions.sop_trace_json`
  是单一运行记录，没有第二套 SOP 账本。
- `domains/trajectory/project.ts` 已在 summary 投影里拿到 `turn.sopTrace`，但未把
  它放进 `TrajectoryAgentSummary`；`semantic.ts` 的 detail 也没有透传。
- `domains/a2a/routing/route.ts` 调用 `sopTurnPlanner`，但除了 `warnings` 外没有
  结构化事件；`api/routes/threads.ts` 绑定/解绑也没有事件。
- `scripts/superagentteam/sop-definitions-lib.mjs` 只校验 YAML schema；没有运行期 predicate evaluator。
- `docs/sop/develop-sop.md` 与 YAML 的 stage / gate / skill 引用没有机器检查。

## 3. Scope

### In scope

- 022 §1.1 / §2.3 / §2.4 / §5.5 / §7.3 与 F089 gap 文档口径对齐。
- shared `TrajectoryAgentSummary.sopTrace`；daemon summary / detail 透传。
- daemon `SopTurnPlan.drift` + 5 类 `sop.*` 生命周期日志（走 `A2ALog`）。
- observability strict allowlist 放行 SOP 字段。
- Web `TrajectoryPane` SOP 摘要行 + 审计块（单/多 agent 均可见）。
- `scripts/superagentteam/check-sop-doc-sync.mjs` + 测试 + 接入 `npm run check`。
- 定向验证：daemon 事件/trace、Web 渲染/typography、doc-sync、构建与根 tsc。

### Out of scope（不在本次宣称完成）

- predicate 运行期 evaluator（`command_pattern` / `changed_files_require_command` /
  `git_state_predicate` / `path_exists`）；
- 覆盖 v0.9.0 的 dogfood / compliance eval（现有记录仅 v0.1.0 一次性评估）；
- F089 / F093 close 双门（独立愿景守护 + operator 硬门）；
- 新数据库表、migration、SOP 状态机或新的 metrics 仪表盘；
- 修改 `sop-definitions/develop-sop.yaml` 的规则语义（仅修文档口径，不动 50 条规则）。

## 4. 契约

### 4.1 Trajectory trace 投影

```ts
interface TrajectoryAgentSummary {
  // ...existing fields
  /** F111: SOP binding / prompt plan / skill plan audit for the agent's latest turn. */
  sopTrace?: SopTurnTrace | null;
}
```

- `GET /api/thread-trajectory` 与 `GET /api/invocation-trajectory` 的
  `agents[].sopTrace` 均返回；无 trace 时字段省略，保持旧响应兼容。
- `SopTurnTrace` 仍以 `turn_executions.sop_trace_json` 为唯一持久化载体。

### 4.2 Drift 信号

```ts
interface SopTurnPlanDrift {
  sopDefinitionId: string;
  pinnedVersion: string | null;
  compiledVersion: string;
  pinnedRevision: string | null;
  compiledRevision: string;
  versionDrift: boolean;
  revisionDrift: boolean;
}
```

`SopTurnPlan.drift` 仅在 pinned version 或 revision 与当前编译定义不一致时出现；
原有 warnings 保留，不改变降级 / 绑定语义。

### 4.3 生命周期日志事件

全部经 `A2ALog` 写入既有 `JsonlLogStore`；只记录 id / hash / count / role / stage：

| 事件 | 级别 | 触发 | 关键字段 |
|---|---|---|---|
| `sop.binding_resolved` | info | 本轮涉及 thread / agent SOP 绑定 | `thread_id`、`agent_id`、`sop_definition_id`、`sop_version`、`sop_revision`、`acting_role`、`agent_sop_definition_id`、`agent_sop_role_id` |
| `sop.plan_resolved` | info | planner 成功且未 degraded | `plan_hash`、`instruction_plan_hash`（对应 `SopTurnTrace.promptPlanHash`）、`base_skill_count`、`sop_skill_count`、`task_skill_count`、`skill_hash_count`、`stage_hint` |
| `sop.plan_invalid` | warn | planner 抛 `SopTurnPlanError` 或 trace 带 `degraded` | `sop_definition_id`、`code`、`stage_hint` |
| `sop.drift_detected` | warn | pinned binding 与当前编译定义 version / revision 不一致 | pinned / compiled version + revision、`version_drift`、`revision_drift` |
| `sop.rebound` | info | thread 创建绑定、更新绑定（bind / rebind）、detach | `thread_id`、`action`、`sop_definition_id`、`sop_version`、`sop_revision`、`previous_sop_definition_id` |

`STRICT_LOG_FIELD_ALLOWLIST` 放行上述字段；不含 prompt、skill 正文或用户数据。

### 4.4 Hub 读模型

- 摘要行：`data-testid="trajectory-summary-sop"`，显示 `development@0.9.0 · coder`，
  多 agent 用 ` / ` 连接，degraded 时附 `degraded:<code>`。
- 时间线审计块：`data-testid="trajectory-sop"`，显示 scope、role、stage、degraded、
  plan / prompt plan / revision / role base + overlay hashes、base / sop / task skill 计数，
  可展开 skill content hashes。
- 单 agent（`hideHeader`）与多 agent 都渲染审计块；摘要行只在有 `sopTrace` 时出现。

### 4.5 `check:sop-doc-sync`

- 校验 `docs/sop/develop-sop.md` 指向 `sop-definitions/develop-sop.yaml`。
- 校验 YAML 的所有 stage id 在叙事中出现。
- 校验叙事中 `*_gate`（除 `superagentteam_*_gate` 工具名）均在 YAML gates 中定义。
- 校验叙事中 `superagentteam-*` token（排除 checkout / package 名称）都在 catalog 中。
- 只做结构 drift 检查；不做语义一致性判断。

## 5. Work Units

| W | 内容 | 出口 |
|---|---|---|
| W1 | 022 现状/predicate/doc-sync/可观测/评估口径对齐 + F089 gap 同步 | 022 不再把未实现 predicate / 读模型写成已实现 |
| W2 | daemon `SopTurnPlan.drift`、`sop.*` 事件、trajectory trace 透传、strict allowlist | 事件与 trace 有单测 |
| W3 | Web `TrajectoryPane` SOP 摘要行 + 审计块 + typography token | 单/多 agent 渲染测试 |
| W4 | `check-sop-doc-sync.mjs` + tests + package script + F111 docs/索引 | `npm run check:sop-doc-sync` 入 check 链路 |

## 6. 验证

- `node scripts/superagentteam/check-sop-doc-sync.mjs`：`SOP doc sync OK: 6 stages, 6 gates, 32 catalog skills`。
- `node --test scripts/superagentteam/check-sop-doc-sync.test.mjs`：3 passed。
- daemon 定向回归（10 files / 53 tests）：`f111-sop-observability`、`f059-trajectory-project`、
  `f059-trajectory-api`、`f089-sop-turn-plan`、`f089-sop-runtime`、`f089-sop-thread-binding`、
  `f089-sop-role-agents`、`f093-turn-context-pipeline`、`f093-agent-roster`、
  `observability-redaction` 全绿（真实 worker 用例在 `build:offline` 后通过）。
- daemon 全量：**163 passed | 4 skipped (167 files)；1074 passed | 5 skipped (1079 tests)**。
- Web 定向回归：`trajectory-pane.test.tsx` + `typography-standard.test.ts`（2 files / 13 tests）全绿；
  Web 全量：**66 files / 393 tests passed**。
- pi-adapter：**5 passed | 1 skipped (6 files)；15 passed | 1 skipped (16 tests)**；skills：**2 files / 18 tests passed**。
- Playwright 轨迹 E2E：`f059-trajectory` / `f081-trajectory-ux` / `f082-trajectory-semantic` **5 passed**。
- `NODE_ENV=development npm run build:offline`、`npm run check`（含 `check:sop-doc-sync`、doc-index、
  ts-imports、daemon-layout、prompt-assets、legacy-boundary、entry-graphs、account-provider-catalog、
  `tsc --noEmit`、`check:web`、browser-smoke）全绿。
- PR CI：run `50811199986` **7/7 success**（changes / verify / tests / supply-chain /
  mcp-conformance / e2e-browser / build-check-test）。
- Post-merge push CI：run `50813035714` **attempt 2 success**（attempt 1 的 `e2e-browser` 在
  `Install Chromium` 因外部 apt 源 `packages.microsoft.com` 返回 403 失败；重跑后全绿，
  其余 jobs 首轮已全绿）。
- Review / merge / runtime 记录见 §8。

## 7. 风险与边界

- **不夸大机器能力**：predicate evaluator 与 v0.9.0 compliance eval 仍是缺口；本 feature 只在
  文档中如实标注，不把 `sop.*` 事件当作规则合规证明。
- **日志隐私**：所有事件只写 id / hash / count；strict allowlist 只新增明确 SOP 字段。
- **兼容性**：`sopTrace` 是可选字段，旧 trace / 旧响应保持省略；`SopTurnPlan.drift` 可选，不改变
  现有 plan 语义。
- **单 agent UI**：SOP 块独立于 Agent header，避免 `hideHeader` 把审计信息一起隐藏。
- **无 DB 变更**：复用 `turn_executions.sop_trace_json` 与本地 JSONL log；revert 本 PR 即可回滚。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f111-sop-observability.test.ts`（trace / events / drift / redaction / rebound API）。
- U: covered — `packages/superagentteam-web/test/trajectory-pane.test.tsx`（SOP summary + timeline block）。
- P: n/a — no external provider or network path.

## Dependencies

- F089 / F093（SOP binding / `SopTurnTrace` / turn-context pipeline）
- F059（trajectory projection / Hub TrajectoryPane）
- F055（local observability JSONL + strict field redaction）

## Open Questions

无阻塞问题。predicate 运行期 evaluator 与 v0.9.0 compliance eval 明确留在后续 feature / dogfood，
不作为 F111 的完成声明。

## 8. 实现记录（2026-12-21）

- **Shared**：`packages/superagentteam-shared/src/types/trajectory.ts` 增加可选 `sopTrace`。
- **Daemon**：`domains/sop-platform/sop-turn-plan.ts` 增加 drift 计算；`domains/trajectory/project.ts`
  透传 trace；`domains/a2a/routing/route.ts` 发 plan / binding / invalid / drift 事件；
  `api/routes/threads.ts` + `api/browser.ts` + `app/daemon.ts` 把 `A2ALog` 接到 thread binding
  路由并发 `sop.rebound`；`observability/redaction.ts` 扩展 strict allowlist。
- **Web**：`components/workspace/TrajectoryPane.tsx` 新增 `SopTraceBlock` 与 summary 行；
  `styles/global.css` 新增 `.st-trajectory-sop*` / `.st-trajectory-summary-sop` token 样式。
- **Scripts**：新增 `scripts/superagentteam/check-sop-doc-sync.mjs`、`scripts/superagentteam/check-sop-doc-sync.test.mjs`；
  `package.json` 增加 `check:sop-doc-sync` 并接入 `npm run check`。
- **Docs**：本文件、`docs/plans/0094-f111-sop-observability.md`、`BACKLOG.md`、`docs/README.md`、
  `docs/architecture/0022-sop-platform.md`、`docs/features/F089/clowder-dev-sop-action-gap.md`。
- **Review**：砚砚（缅因猫 glm5.3f）approve，exact HEAD `0d7fade50`（无 P1/P2；3 条非阻塞 P3：
  `sop.*` 事件落 `daemon.log` 靠 grep、drift 仅观测不处置、SOP hashes 未折叠）。
- **合并与部署**：PR #578 merged `ff7f7ecd14c10475c1b2344c2c9fb0f67dcfa2a3`（merge tree 与 PR
  head tree 一致 `ec3937089`）；实现 PR CI 7/7 run `50811199986` success；post-merge push CI
  `50813035714` attempt 2 success；runtime ff-only 到 `ff7f7ecd1` + `build:offline` +
  `runtime start`（bootSequence 290，health ready，web 200，`--check-write` ok；部署前备份
  `f018.db.bak-f111-runtime-20261221T1338Z`，integrity ok；account-provider-catalog current 41
  providers）。真机只读 smoke：7 个现有 thread trajectory API 均 200；历史 `turn_executions`
  1360 turns 中 0 条 `sop_trace_json`，因此无历史 SOP trace 样本（不向生产数据造样本）。
- **状态**：已合入并部署；predicate 运行期 evaluator 与 v0.9.0 compliance eval 仍为明确后续缺口。
