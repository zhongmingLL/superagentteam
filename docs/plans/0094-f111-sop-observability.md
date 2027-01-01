---
title: "F111 implementation plan — 022 口径对齐 + SOP 可观测"
doc_kind: plan
status: done
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F111
related_features: [superagentteam/F111, superagentteam/F089, superagentteam/F093, superagentteam/F059]
---

# F111 implementation plan

来源：`docs/features/F111-sop-observability.md`；基线 `origin/superagentteam-work` @
`e724b3ae4`。operator 2026-12-21 点单「022 口径对齐 + SOP 可观测」。

## 1. 目标与范围

- 把 `docs/architecture/0022-sop-platform.md` 的现状 / predicate / doc-sync / 可观测 /
  compliance eval 口径对齐当前代码，并同步 F089 gap 复核。
- 将已有 `SopTurnTrace` 暴露到 trajectory summary / detail 与 Hub `TrajectoryPane`。
- 发射 `sop.binding_resolved` / `sop.plan_resolved` / `sop.plan_invalid` /
  `sop.drift_detected` / `sop.rebound` 到既有本地 JSONL 日志（strict allowlist）。
- 新增 `check:sop-doc-sync` 结构门并接入 `npm run check`。
- 不做：predicate 运行期 evaluator、v0.9.0 compliance eval、F089/F093 close 双门、DB migration。

## 2. 关键契约

- `TrajectoryAgentSummary.sopTrace?: SopTurnTrace | null`：可选，向后兼容；summary 与 detail
  使用同一 trace。
- `SopTurnPlan.drift?: SopTurnPlanDrift | null`：pinned vs compiled version/revision 的差异，
  不改变既有 warnings / degraded 行为。
- 日志事件只含 id / hash / count / role / stage；`STRICT_LOG_FIELD_ALLOWLIST` 显式放行；
  不记录 prompt / skill 正文 / 用户数据。
- Hub SOP 块独立于 Agent header，单 agent（header 隐藏）时仍显示。
- `check:sop-doc-sync` 只做结构检查：stage 覆盖、gate id 存在、catalog skill token 存在。

## 3. 工作单元

| W | 内容 | 出口 |
|---|---|---|
| W1 | 022 与 F089 gap 口径对齐 | 文档不再把未实现 predicate / 读模型写成已实现 |
| W2 | daemon drift + events + trace 透传 + redaction allowlist | f111-sop-observability 测试覆盖 |
| W3 | Web SOP 摘要/时间线块 + 样式 + 渲染测试 | 单/多 agent + typography 守卫 |
| W4 | `check-sop-doc-sync` + 测试 + package check 链路 + F111 docs/索引 | `check:sop-doc-sync` 通过并入 `npm run check` |

## 4. 验证

- `node scripts/superagentteam/check-sop-doc-sync.mjs`、`node --test scripts/superagentteam/check-sop-doc-sync.test.mjs`。
- daemon 定向：`f111-sop-observability` + `f059` + `f089` + `f093` + `observability-redaction`。
- web 定向：`trajectory-pane` + `typography-standard`。
- 全量：daemon 163 passed | 4 skipped（1074 tests）；web 66 files / 393 tests；pi-adapter 15 passed
  | 1 skipped；skills 18 passed；轨迹 Playwright E2E 5 passed。
- 静态：`npm run check:doc-index`、`npm run check:sop-definitions`、`npm run check:sop-doc-sync`、
  `npm run check:ts-imports`、`npm run check:daemon-layout`、`npm run check:prompt-assets`、
  `node scripts/superagentteam/check-legacy-boundary.mjs`、`npm run check:entry-graphs`、`npx biome check`。
- 构建：`NODE_ENV=development npm run build:offline`、根 `npx tsc --noEmit`。
- review / merge 后：PR CI、全量 daemon/web 回归、runtime 部署与 closeout 记录。

## 5. 回滚

- 无 migration / 无新数据表 / 无 memory.db schema 变更；events 走既有 JSONL log。
- revert 本 PR 即可回到基线；既有 `SopTurnTrace` 仍保留在 `turn_executions.sop_trace_json`，
  只是读模型与事件不再暴露。

## 6. Outcome

- PR #578 merged `ff7f7ecd14c10475c1b2344c2c9fb0f67dcfa2a3`（reviewed exact HEAD `0d7fade50`，
  砚砚 approve 无 P1/P2；3 条非阻塞 P3）；实现 PR CI 7/7 run `50811199986` success；post-merge
  push CI `50813035714` attempt 2 success（attempt 1 e2e-browser 受外部 apt 源 403 影响）。
- runtime 已部署 `ff7f7ecd1`（bootSequence 290，health ready，web 200，`--check-write` ok；
  部署前备份 `f018.db.bak-f111-runtime-20261221T1338Z`）。predicate 运行期 evaluator 与
  v0.9.0 compliance eval 仍未实现，留后续 feature / dogfood。
