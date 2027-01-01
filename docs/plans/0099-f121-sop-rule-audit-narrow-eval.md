---
title: "F121 实施计划 — SOP 规则体检 + command-evidence 窄求值"
status: implemented
created: 2026-12-24
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F121
related_features: [superagentteam/F121, superagentteam/F089, superagentteam/F107]
---

# F121 实施计划 — SOP 规则体检 + command-evidence 窄求值

来源：operator 2026-12-23「可以，开工」；目标与范围见
`docs/features/F121-sop-rule-audit-narrow-eval.md`。

Architecture cell: `sop-platform`（规则定义 / 编译 / 读模型；`docs/architecture/0022-sop-platform.md`）
Map delta: none（不新增表 / 定时任务 / 外部依赖）
Why: 将 7 条无法真实求值的 machine-shaped predicate 收敛为 1 条真实 command 求值 +
6 条诚实 manual；复用既有 toolEvents 与 `get_workflow_sop`，把“机器可查”变成可验证事实。

## 关键契约

- `sop-definitions/develop-sop.yaml` v0.11.0：50 条规则 = 49 `manual_only` + 1
  `command_pattern`（`quality-evidence`）；`compileDefinitions` 输出 `rules` 投影。
- `SOP_DEFINITIONS_BY_ID` 只从 generated 类型读取；运行期不读 YAML。
- `StoredToolEvent.isError` additive；`extractCommandTrace` 只认 `bash` / `powershell` 的
  `args.command`；窗口 = `get_workflow_sop` 现有最近 200 条消息，最多保留最后 200 条命令。
- 求值三态：`pass` / `violation` / `unknown`；`manual_only` 不入机器结果；缺证据不得静默 pass。
- `get_workflow_sop.ruleEvaluation` 为只读 advisory；不改变 `record_sop_gate` / tool 权限 /
  既有 checks 语义。

## 工作单元

### W1 — 规则定义 + schema 语义 + codegen
改动：`sop-definitions/develop-sop.yaml`、`scripts/superagentteam/sop-definitions-lib.mjs`、
`packages/superagentteam-shared/src/types/sop-definition.generated.ts`、
`scripts/superagentteam/sop-definitions.test.mjs`。
行为：降级 6 条 + 保留 `quality-evidence`；v0.11.0；校验 regex / git check allowlist /
future_candidate；生成 `rules` 投影。
验证：`npm run check:sop-definitions`、`npm run test:scripts`（sop tests）。

### W2 — tool isError 捕获 + 命令 trace + evaluator
改动：`packages/superagentteam-shared/src/types/message.ts`、
`packages/superagentteam-daemon/src/domains/streaming/sink.ts`、
`packages/superagentteam-shared/src/types/workflow-sop.ts`、
`packages/superagentteam-daemon/src/domains/sop-platform/sop-rule-eval.ts`。
行为：`isError` 落 `StoredToolEvent`；`extractCommandTrace`；`evaluateSopRules`。
验证：`f121-sop-rule-eval.test.ts` 单元测试 + sink 测试。

### W3 — workflow board consumer + tool guideline
改动：`packages/superagentteam-daemon/src/domains/a2a/tools/tool-service.ts`
（`getWorkflowSop` 返回 `ruleEvaluation`）、`tool-surface.ts` guideline。
行为：active binding 时挂 `ruleEvaluation`；unbound 不返回。
验证：F121 integration tests；既有 f107 workflow board 测试。

### W4 — 文档、验证、review、merge、closeout
改动：022 §2.3/§7.3、F089 gap doc、F121/BACKLOG/README/plan。
验证：daemon 定向 + 全量、skills tests、`npm run check`、`build:offline`；请求砚砚 review；
CI 全绿后 merge；按需部署 runtime（编译定义 + daemon 变更）；closeout 文档。

## 验证命令

- `node --test scripts/superagentteam/sop-definitions.test.mjs`
- `npx vitest run packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts packages/superagentteam-daemon/test/f107-workflow-board.test.ts packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts`
- `npm run test:scripts`
- `npm run check:sop-definitions && npm run check:sop-doc-sync && npm run check:doc-index`
- `NODE_ENV=development npm run build:offline` + `npm run check`

## 未决问题

无；完整 replay trace（changedFiles/gitState/env/handles/diff）与 compliance eval 留后续。

## Closeout (2026-12-24)

- PR #609 reviewed exact HEAD `69a222dafc2db73c969803bb8e7c77fbe21d17bf`（砚砚 non-author
  approve，无 P1/P2，3 条非阻塞 P3）；merged `f4182885215fcec8f8046c8245fffb1a654813f7`。
- PR CI run `51377773204` 7/7 pass；post-merge push CI run `51379928486` success。
- Runtime 已部署 `f4182885215f`（bootSequence 314，health ready，web/threads 200，
  `--check-write` ok，generated definition v0.11.0 / 49+1）；备份
  `f018.db.bak-f121-runtime-20261223T1630Z` integrity ok。
- 实现工位已 `worktree:finish` 释放（txn `eded8fe8-71a0-434a-b93b-e7ff4b648482`）。
