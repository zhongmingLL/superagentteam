---
feature_ids: [superagentteam/F121]
related_features: [superagentteam/F089, superagentteam/F107, superagentteam/F111]
topics: [sop, predicate, evaluator, trace, rule-audit, command-evidence]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-24
updated: 2026-12-24
source_decision: "operator 2026-12-23：P1 SOP 规则求值 + 复放 trace —— 可以，开工（先规则体检 + 窄实现 1-2 条有稳定证据的规则）"
---

# F121: SOP 规则体检 + command evidence 窄求值

> **Status: implemented — PR #609 merged `f4182885215f`（reviewed exact HEAD `69a222dafc2`，
> 砚砚 approve 无 P1/P2，3 条非阻塞 P3；PR CI 7/7 run `51377773204`，post-merge push CI
> `51379928486` success）；runtime 已部署 `f4182885215f`（bootSequence 314，health ready，
> web/threads 200，`--check-write` ok，generated definition v0.11.0 / 49+1）。** —
> operator 2026-12-23 在 P1「SOP 规则求值 + 复放 trace」说明后拍板「可以，开工」：先做
> 7 条 machine-shaped 规则体检（修语义 / 去重 / 该降级降级），再只把有稳定证据的 1–2 条
> 机器化；不复刻完整 10 类 evaluator。

## Why

F089 gap P1 指出：`develop-sop.yaml` 50 条规则中 7 条写着 machine-shaped predicate，但只有
编译期 schema 校验，没有运行期 evaluator；`SopTurnTrace` 只是 prompt / skill plan 审计，
不含命令、变更文件、git 状态、env、handles、diff。逐条审计 7 条规则后还发现：

- 3 条 `changed_files_require_command` 的 `must_match` 填的是文件名（`KERNEL_GAPS.md` /
  `UPSTREAM.md`），而 Clowder 同名 predicate 把 `must_match` 当命令 regex——语义不匹配；
- `impl-branch-target` 的 `checks: [branch_matches, not_protected_branch]` 在 Clowder
  evaluator 中不存在，且 `branch` 字段在 Clowder 是“仅在指定分支上检查”的 scope；
- `quality-evidence` 与 `quality-claim-without-evidence`、`impl-kernel-readonly` 与
  `impl-kernel-patch-without-record` 是重复谓词；
- `merge-canonical` 的命令可能由 operator / 其他 cat / 终端执行，不在被评 turn 的工具记录里；
- Clowder 的 `eval:sop` 已休眠（2026-10-01），且它的 `SopTrace` 由 eval cat 预结构化提供，
  不是自动遥测采集；照搬完整 evaluator 会得到一个没有数据、没有 consumer 的空转报告。

SAT 已有可复用的执行证据：`StoredMessage.toolEvents` 已持久化 pi 的
`tool_execution_start/end`（bash 的 command、result），只是没有 `isError` 字段，也没有被
SOP 求值消费。F121 先把这个最小闭环做成，其余规则诚实降级为 manual 并写明未来条件。

## What

1. **规则体检（`develop-sop.yaml` v0.11.0）**：
   - 保留 **1 条 machine-evaluated 规则**：`quality-evidence`（`command_pattern`）。
   - 降级 6 条为 `manual_only`（保留 id / text / severity，补 reason / future_candidate）：
     `impl-branch-target`、`impl-kernel-readonly`、`impl-upstream-divergence`、
     `impl-kernel-patch-without-record`（与 kernel hard rule 重复）、
     `quality-claim-without-evidence`（与 quality-evidence 重复）、`merge-canonical`。
   - 50 条规则 = **49 `manual_only` + 1 `command_pattern`**；changed_files / git_state 规则
     数归零（schema 仍保留词汇供未来 SOP 使用）。
   - schema 语义收紧：`command_pattern.must_match` 必须能编译为 regex；
     `git_state_predicate.checks` 只接受已识别集合 `ahead_zero|behind_zero|clean_worktree`（运行期仍未求值）；
     `manual_only.future_candidate` 若存在必须是非空字符串。
   - `compileDefinitions` 把每条规则的紧凑投影（id / stage / kind / severity / predicate）
     编进 generated definition，运行期 evaluator 不再读 YAML。
2. **最小复放 trace（命令）**：
   - shared `StoredToolEvent` 增加 additive `isError?: boolean`；`ResponseEventSink` 从 pi
     `tool_execution_end` 写入。
   - `extractCommandTrace(messages)` 从 thread 最近 200 条消息的 `toolEvents` 提取
     `bash` / `powershell` 命令（command + isError + messageId + at），最多保留最后 200 条
     命令；不建新表、不存原文副本、不碰 secret。
3. **窄 evaluator**：
   - `domains/sop-platform/sop-rule-eval.ts`：`evaluateSopRules(rules, trace)` 只评估
     machine predicate；`manual_only` 不计入机器结果；未实现 predicate 返回 `unknown`，
     绝不静默 pass。结果状态为 `pass` / `violation` / `unknown`。
   - `command_pattern` 语义：有匹配且 `isError === false` → `pass`；匹配但 `isError === true`
     （或存在命令但无匹配）→ `violation`；无命令 / 匹配缺少 `isError` → `unknown`。
4. **consumer（只读 workflow board）**：
   - `get_workflow_sop` 在 active SOP binding 时返回 `ruleEvaluation: { evaluatedAt,
     commandCount, rules[] }`；agent / operator 在 quality_gate / merge 前能看到
     `quality-evidence` 是 pass / violation / unknown 及命令证据。
   - 不拦 gate、不新增定时 eval、不改 `record_sop_gate` 契约；这是 advisory 读模型。

## Non-goals

- 不做完整 10 类 predicate evaluator；不做 changedFiles / gitState / env / handles / diff
  context 的自动采集与求值（相关规则已诚实降级 manual，附 future_candidate）。
- 不新增表 / migration / 持久化 SOP trace store；trace 从 durable thread messages 按需推导。
- 不恢复 Clowder 式定时 `eval:sop`；不做 v0.11.0 compliance eval（仍以 v0.1.0 历史评估为准）。
- 不做阻断式机器门禁；`ruleEvaluation` 仅为 advisory，真实 merge/quality 门仍由既有脚本、
  CI、review 与 `sopGate` 负责。

## Acceptance Criteria

- [x] AC-1：`develop-sop.yaml` 升 v0.11.0；50 条规则分布 49 `manual_only` + 1
  `command_pattern`；generated definition 含 `rules` 投影；schema 拒绝非法 command regex、
  未知 git_state check、非法 future_candidate。
- [x] AC-2：`StoredToolEvent.isError` 持久化；`extractCommandTrace` 从最近消息的
  bash/powershell toolEvents 提取命令、isError、messageId、at；上限与 `get_workflow_sop`
  的 200 条消息窗口一致（并截留最后 200 条命令），不读 YAML、不引入新表。
- [x] AC-3：`evaluateSopRules` 对 `quality-evidence`：成功匹配 → pass；失败匹配 / 有命令无匹配
  → violation；无命令或匹配缺 isError → unknown；未实现 predicate → unknown；manual_only
  不产生机器结果。
- [x] AC-4：`get_workflow_sop` 在 active binding 时返回 `ruleEvaluation`（evaluatedAt /
  commandCount / rules），无 binding / 无 definition 时不返回；结果不阻断既有 gate 行为。
- [x] AC-5：022 / F089 gap / F121 / BACKLOG / README / tool guideline 更新；daemon 定向
  测试、`test:scripts`、`npm run check`、`build:offline` 全绿；非作者 review 通过。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts`（规则分布 /
  tool isError / trace 提取 / evaluator 三态与 manual 省略 / get_workflow_sop 集成）；
  schema 负例在 `scripts/superagentteam/sop-definitions.test.mjs`。
- U: n/a — 不改 Hub Web；读模型经既有 A2A tool JSON 返回。
- P: n/a — 无外部 provider / 网络调用。

## Implementation Notes (2026-12-24)

- 定义 / schema / codegen：`sop-definitions/develop-sop.yaml`、`scripts/superagentteam/sop-definitions-lib.mjs`、
  `packages/superagentteam-shared/src/types/sop-definition.generated.ts`。
- 执行证据：`StoredToolEvent.isError`（shared types + `ResponseEventSink`）。
- 窄求值：`packages/superagentteam-daemon/src/domains/sop-platform/sop-rule-eval.ts`。
- Consumer：`getWorkflowSop` 返回 advisory `ruleEvaluation`；tool description / guideline 同步。
- 测试：`scripts/superagentteam/sop-definitions.test.mjs` + `packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts`。

### Closeout Evidence

- **Implementation / review**：PR #609 opened from `feat/f121-sop-rule-eval`；reviewed exact HEAD
  `69a222dafc2db73c969803bb8e7c77fbe21d17bf`；砚砚（`cat-5djcf13b`）non-author approve，无
  P1/P2，3 条非阻塞 P3（200 条窗口截断可能误报、yaml regex ReDoS 面、结果不持久化现算）。
- **Merge**：`f4182885215fcec8f8046c8245fffb1a654813f7`（merge commit，PR #609），2026-12-23
  16:19 UTC。
- **CI**：PR #609 CI run `51377773204` 全绿（7/7）；post-merge push CI run `51379928486`
  success。
- **本地验证**：`node --test scripts/superagentteam/sop-definitions.test.mjs` 28/28；targeted vitest 4 files /
  28 tests；daemon 全量 176 files / 1162 tests（5 skipped）；`npm run test:scripts` 120/120；
  `npm run check`、`NODE_ENV=development npm run build:offline`、`check-e2e-trigger` pass。
- **Runtime 部署**：`f4182885215f`，bootSequence 314；`runtime status --check-write` ok，
  `/health` ready，web 200，`/api/threads` 200；runtime generated definition
  `0.11.0` / 50 rules = 49 `manual_only` + 1 `command_pattern`；备份
  `f018.db.bak-f121-runtime-20261223T1630Z`（integrity ok，9.5M）。
- **Worktree 收尾**：F121 实现工位 `superagentteam-f121-sop-rule-eval` 已用 F120
  `worktree:finish` 释放（txn `eded8fe8-71a0-434a-b93b-e7ff4b648482`）；closeout 文档工位
  `superagentteam-f121-closeout` / `docs/f121-closeout`。

## Dependencies

- F089（SOP 平台 / 规则定义 / gap）
- F107（`get_workflow_sop` workflow board 读模型）
- F111（SOP 观测口径 / 诚实边界）
- 现有 `StoredMessage.toolEvents` / `ResponseEventSink`（pi tool 执行记录）

## Risks

- **证据不完整**：只覆盖 worker 的 bash/powershell toolEvents；operator 终端 / CI / 其他
  cat 的命令不在内，因此 `unknown` 不伪装成 pass，且不阻断 gate。
- **新鲜度**：当前 trace 窗口是最近 200 条 thread 消息，不等于“本次 HEAD 的 fresh run”；
  只作为最低机械检查，语义仍由 coder / reviewer 判断（reason 保持此声明）。
- **降级观感**：machine-shaped 规则从 7 条降到 1 条，看似“少做了”，实际是把 6 条没有
  真实求值能力的规则改回诚实人工检查；未来有 trace 后可逐条重新机器化。
- **isError 历史缺失**：旧消息没有 `isError`，匹配命令会得到 `unknown` 而非假 pass；
  新 turn 起完整记录。

## Open Questions

无阻塞；changed-files/git-state trace、env/handles/diff replay、v0.11.0 compliance eval 留后续。
