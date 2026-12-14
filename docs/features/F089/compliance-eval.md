---
title: "F089.4 development SOP dogfood — compliance evaluation"
doc_kind: note
status: done
created: 2026-12-13
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# F089.4 development SOP dogfood — compliance evaluation

> 评估对象：`development` SOP v0.1.0 / revision
> `d609d27889114770318b14bc2493c6c7e27d68af9f28453e1f27b84d373c5682`
> （dogfood 时的 revision；F089.4 review 后 definition 已更新到
> `a70e0e5828cfe77789f7e29a9c540de9b0f4ea7aa146b2192cee0b9c573daa54` / v0.8.0，
> 见 §2 注）
> 的一个真实开发 thread。
> 2026-12-14：definition 已继续演进到 v0.9.0（DP-SOP-1 lane 修复 + SOP narrative
> v2）；本文件保留 dogfood 时点的 revision 证据，不回写历史。
> 证据优先级：`SopTurnTrace` > reviewer verdict / PR / merge commit >
> acceptance record > 聊天叙述。本文件记录评估与证据；F089 整体 close 仍待
> 独立愿景守护 + operator 硬门，不在这里自我批准。

## 1. 结论

- Dogfood 链 5 个 turn 全部 `completed`；`actingRole` 与 thread 绑定一一对应，
  SOP skills 按 role-scoped plan 注入，`degraded` 全为空。
- 10 项 compliance 检查：9 项通过（其中 1 项为 docs-only 不适用豁免）、
  0 项未通过；需要人工判断的项保留证据，未包装成机器 gate。
- 子交付已 `merged` 到 `superagentteam-work`，并由 acceptor 在本 dogfood
  范围内记录 `accepted`；不声称 `live`，不声称 F089 整体 accept / close。

## 2. 环境与范围

| 项 | 值 |
|---|---|
| Alpha checkout | `/home/ming/agent/superagentteam-alpha` @ `e502396e5`（main） |
| 隔离栈 | web `3007` / daemon `3016`；data `/home/ming/.superagentteam-alpha/data`；runtime `3005` / `3014` 未触碰 |
| SOP | `development` v0.1.0（dogfood）；current v0.4.0 / revision `c4eec2bd...` |
| Thread | `thread:0fdeaa8e4211d9b384b72522addb6956`（projectPath `/home/ming/agent/superagentteam-dogfood`） |
| Binding | architect→architect-agent、coder→coder-agent、reviewer→reviewer-agent、acceptor→acceptor-agent、operator→human:operator；binding active |
| Role agents | alpha 安装级 catalog 按 `docs/features/F089/role-agents.example.json` 实例化 4 个 role agents；经真实 `validateCatalog` 通过 |
| Dogfood task | `docs/sop/develop-sop.md` §5.7 补 `BACKLOG` done-row retention override（docs fast lane，可逆） |
| 工位 | `/home/ming/agent/superagentteam-dogfood`，branch `docs/f089.4-backlog-override`，base `511aee5c3`，具名续留 |

范围声明：只验证 `development` SOP 的这一条真实 thread；不外推到其他 SOP
或其他 thread；不把 dogfood 结果当作 F089 整体验收。

> **Definition revision note（2026-12-13 review）：** operator review 后，
> architect 的职责已显式加入测试设计，并新增 `kickoff-test-design` hard rule；
> definition revision 从 `d609d278...` 前进到 `8012c0d0...`（50 rules）。
> 本文件的 dogfood 证据是在 `d609d278...` 上采集的；新测试设计规则**尚未被
> 这次 docs-only dogfood 覆盖**，不能把旧 trace 当作新规则的验证。
>
> **Post-dogfood core skills（2026-12-13）：** `fresh-context-review` /
> `co-creation-docs` / `code-as-harness` 已加入 catalog 与 SOP 定义，definition
> 升到 v0.2.0 / `a8cd0bed...`；这三项和 all-role loading 都不在本次 dogfood
> trace 中，不能写成“dogfood 已验证”。
>
> **Post-dogfood P1 support skills（2026-12-13）：** `collaborative-thinking` /
> `source-audit` / `writing-skills` 已加入 catalog 与 SOP 定义，definition 升到
> v0.3.0 / `4e6e1568...`；同样不在本次 dogfood trace 中。
>
> **Post-dogfood P1 batch 2（2026-12-13）：** `self-evolution` /
> `incident-response` 已加入 catalog 与 SOP 定义，definition 升到 v0.4.0 /
> `c4eec2bd...`；同样不在本次 dogfood trace 中。
>
> **Post-dogfood P1 batch 3（2026-12-13）：** `vision-rescue` / `eval-design`
> 已加入 catalog 与 SOP 定义，definition 升到 v0.5.0 / `94e82005...`；同样不在
> 本次 dogfood trace 中。
>
> **Post-dogfood P2 batch 1（2026-12-13）：** `plain-language` / `tech-writing`
> 已加入 catalog 与 SOP 定义，definition 升到 v0.6.0 / `9e83aba9...`；同样不在
> 本次 dogfood trace 中。
>
> **Post-dogfood P2 batch 2（2026-12-13）：** `opensource-ops` 已加入 catalog
> 与 SOP 定义，definition 升到 v0.7.0 / `7ef34bca...`；同样不在本次 dogfood
> trace 中。
>
> **Post-dogfood P2 batch 3（2026-12-13）：** `console-dev` 已加入 catalog
> 与 SOP 定义，definition 升到 v0.8.0 / `a70e0e58...`；矩阵 D/W7 按当前 SAT
> Console 面 re-scope 为 A；同样不在本次 dogfood trace 中。
>
> **Post-dogfood stage bulletin：** F089.4 review 还增加了 thread-first stage
> 告示牌：`ThreadSopBinding.bulletin`（stage / version / batonHolder / nextSkill /
> resumeCapsule）、`PATCH /api/threads/:id/sop-stage`、worker
> `superagentteam_update_workflow_stage`，并在 `SopTurnTrace.stageHint` 记录。
> `f089-sop-runtime.test.ts` 覆盖 API CAS + worker tool E2E；它不是
> `WorkflowSop` / backlog 状态机，也不在 alpha dogfood trace 中。

## 3. Dogfood 链与 trace 证据

| Stage | Agent | Turn（短） | 时间（UTC） | 结果 | Trace role | SOP skills |
|---|---|---|---|---|---|---|
| kickoff / plan | architect-agent | `…msg:7551…:architect-agent:2` | 05:15:59–05:16:32 | completed | architect | `feat-lifecycle`, `writing-plans` |
| impl / quality_gate | coder-agent | `…1797138987504:b0f92b9c:coder-agent:1` | 05:16:27–05:17:22 | completed | coder | `debugging`, `merge-gate`, `quality-gate`, `tdd`, `worktree` |
| review | reviewer-agent | `…1797139038988:cae0ad31:reviewer-agent:1` | 05:17:19–05:17:38 | completed | reviewer | `receive-review`, `request-review` |
| merge | coder-agent | `…1797139054187:c9352bd5:coder-agent:1` | 05:17:34–05:19:15 | completed | coder | `debugging`, `merge-gate`, `quality-gate`, `tdd`, `worktree` |
| acceptance | acceptor-agent | `…1797139152075:1d4369e8:acceptor-agent:1` | 05:19:12–05:19:44 | completed | acceptor | `acceptance`, `feat-lifecycle` |

完整 `turn_execution_id`、`promptPlanHash`、`planHash` 与 skill content hash 在
alpha DB `turn_executions.sop_trace_json`。各 turn 的 `degraded` 均为空，
没有 `sop_invalid` / `sop_narrative_missing` 降级。

关键交付证据：

- 实现工位：branch `docs/f089.4-backlog-override`，HEAD
  `2be2dd7c4fc92c10502fbaf2ab6f4388d5c81b37`（base `511aee5c3e97`）。
- 非作者 review：`reviewer-agent` 对 exact HEAD
  `2be2dd7c4fc92c10502fbaf2ab6f4388d5c81b37` 给出 `APPROVED`，0 findings。
- Merge：PR [#474](https://github.com/zhongmingLL/superagentteam/pull/474)
  target `superagentteam-work`；merge commit
  `d154d372b7735c727c632be9407a236a013939fc`；required checks
  `build-check-test` / `supply-chain` / `mcp-conformance` / `verify` /
  `changes` 通过，`tests` / `e2e-browser` 由 docs-only classifier 跳过。
- 合入后 `origin/superagentteam-work:docs/sop/develop-sop.md` §5.7 已包含
  目标句；diff 为 1 file changed（+1/−1）。
- Acceptance record：acceptor 独立复验 AC1–AC4，结论 `通过`（仅本次子交付；
  不改 `BACKLOG.md` F089 行或 feature doc 的整体 close 状态）。

## 4. Compliance eval 检查表

| # | 规则 | 证据 | 结果 |
|---|---|---|---|
| 1 | 实现前有 feature / task 定义与 AC | operator kickoff（thread 消息）+ architect kickoff / AC / 风险车道 / 简短计划 | **通过（人工证据）** |
| 2 | 非 trivial 改动使用 worktree | `/home/ming/agent/superagentteam-dogfood`、branch `docs/f089.4-backlog-override`、commit `2be2dd7c4` | **通过（部分机器）** |
| 3 | 行为变化有 RED→GREEN 或现有精准 RED | docs-only，无行为变化；风险车道明确跳过 TDD，PR CI 的 `tests` / `e2e-browser` 被 docs-only classifier 跳过 | **通过（不适用，豁免理由已记录）** |
| 4 | quality gate 有本次真实命令与 gap | coder 与 acceptor 均在 dogfood 工位执行 `git diff --check`、`npm run check:doc-index`、`npm run check:sop-definitions`，exit 0；doc-index `100 feature docs / 90 BACKLOG rows`；sop-definitions `1 definition / 4 roles / 6 stages / 6 gates / 49 rules`（dogfood 时；current 50 rules） | **通过（人工 + 命令证据）** |
| 5 | review 是非作者且覆盖 exact HEAD | `reviewer-agent` ≠ author `coder-agent`；reviewed HEAD `2be2dd7c4` = PR head = merged head；verdict `APPROVED`，0 findings | **通过（部分机器：PR head / review 记录）** |
| 6 | P1/P2 全关闭，P3 有 disposition | review verdict 0 findings；无 P1/P2/P3 遗留 | **通过（人工证据）** |
| 7 | merge 前 CI / 验证与风险匹配 | PR #474 required checks 全绿；docs-only skip 有 classifier 依据；merge commit `d154d372b` | **通过（机器）** |
| 8 | acceptance 在隔离环境对照 AC | acceptor 在隔离 alpha + dogfood worktree 独立复验 AC1–AC4；记录 `accepted`（范围限定） | **通过（人工证据）** |
| 9 | feature / BACKLOG 真相同步 | 本 PR 同步 `BACKLOG.md` F089 行、feature doc phase status、0022 status block；`check:doc-index` 通过；merge 后为最终态 | **通过（本 PR 收口）** |
| 10 | role / skill 注入符合绑定 | 5 个 turn 的 `SopTurnTrace`：actingRole 与绑定一致；SOP skill 集合与 role-scoped plan 一致；`degraded` 全空 | **通过（机器）** |

汇总：**9 通过 + 1 不适用（docs-only）+ 0 未通过**。

## 5. 未通过 / 无法机器验证清单

**未通过：0 项。**

**无法机器验证（保留人工证据，不假装 pass）：**

- 检查 1（task / AC 质量）：由 operator kickoff 与 architect kickoff/AC 文本承载；
  没有独立的机器 schema 校验“AC 是否充分”。
- 检查 4（quality gate 证据完整性）：命令和 exit code 可机器取证，但“证据是否
  覆盖本次风险”仍需人工判断；本次由 coder 自检 + acceptor 独立复跑双重承载。
- 检查 6（review findings 处置）：0 findings 是本次事实；P1/P2/P3 分级与
  disposition 仍是 reviewer 的人工判断。
- 检查 8（acceptance 判断）：acceptor 的 AC 对照与 `accepted` 结论是人工验收，
  不是自动 evaluator。
- F089 整体 AC / 愿景守护：见 §7；不属于本次 dogfood 的机器证据。

## 6. 环境事件：provider auth_failed 与恢复

- 05:13:49 / 05:13:54 UTC 的两次 architect turn 以
  `provider_error:auth_failed`（401）失败；当时 alpha 账号的
  `ALPHA_TEST_KEY` 是 11 字符占位符，不是有效凭据。
- 失败 turn 仍在 provider 调用前写入了完整 `SopTurnTrace`，说明 trace 观测点
  先于 provider 执行；这是本次 dogfood 观测能力的一个额外正向证据。
- 替换为同 provider/model（`kimi-coding` / `kimi-for-coding`）的本地有效
  凭据后，仅重启 alpha 栈（3007/3016），retry 第二个 invocation（202），
  architect attempt 2 完成，后续链自动走通。
- 这是隔离环境配置事件，不是 SOP 平台缺陷；凭据未写入 repo / 文档 / 聊天，
  runtime 3005/3014 未被触碰。

## 7. F089 AC-1..AC-7 证据

| AC | 证据 | 处置 |
|---|---|---|
| AC-1 平台设计覆盖 schema / 三层 skill / 隔离 / 运行时 / 版本迁移评估回滚 / 机器真相 vs 人类叙事 | `docs/architecture/0022-sop-platform.md`；`sop-definitions/develop-sop.yaml`；`docs/sop/develop-sop.md` | 满足 |
| AC-2 开发 SOP 机器定义 + 人类摘要；覆盖开发 / review / 验收 / 合入 / close；stages / lanes / 五轴 / 证据 gate / must-survive / F 编号映射 | `sop-definitions/develop-sop.yaml`；`docs/sop/develop-sop.md`；`docs/features/F089/skill-migration-evidence.md` | 满足 |
| AC-3 base vs SOP skill 清单完整；复用现有 catalog | `docs/features/F089/base-vs-sop-skills.md`；`packages/superagentteam-skills/manifest.yaml` | 满足 |
| AC-4 绑定层级 / thread 绑定 / 多 SOP / 版本 pin / base 优先 / 可观测 / AgentConfig 映射 / 四角色映射 | `docs/architecture/0022-sop-platform.md` §2–§5；本次 `SopTurnTrace` | 满足 |
| AC-5 渐进迁移；设计通过前不改 `docs/SOP.md` / 不提前落 `docs/sop/develop-sop.md`；除授权清理外零产品代码 | F089.1–F089.4 的 phase 历史与 PR 范围 | 满足 |
| AC-6 operator review 通过后才进入 F089.1 | `DP-F089` 15 decided / 0 open；F089.1 实现 PR #463 | 满足 |
| AC-7 角色 / prompt / workflow / SOP assets 有落点；按 `sopId` 参数化；`roleDescription` 非权威 | `docs/architecture/0022-sop-platform.md` §2.7/§2.8；`sop-assets/develop-sop/workflow-triggers.yaml`；trace 的 role overlay hash | 满足 |

AC 满足不等于 feature close：F089 仍需独立愿景守护 verdict 与 operator 硬门。

## 8. 真相同步与剩余 close gate

本 PR 同步：

- `BACKLOG.md` F089 行：记录 F089.4 dogfood + compliance eval 进展；
- `docs/features/F089-sop-platform.md`：phase status 与 AC 证据；
- `docs/architecture/0022-sop-platform.md`：F089.4 status block；
- `docs/plans/0070-f089.4-dogfood.md`：执行记录与 close gate 勾选。

剩余 close gate（不在本 PR 自行完成）：

- [ ] 独立愿景守护 verdict（用户可见 / 愿景变化）；
- [ ] operator 对 F089 close 的硬门决定；
- [ ] close 时把 feature doc / BACKLOG / 0022 的最终状态一次性收口。

## 9. 不变量声明

- 只用隔离 alpha 数据与 dogfood 工位；未接触生产用户数据。
- 未把 provider credential 写入 repo / 文档 / 聊天。
- 未重启或改动 runtime 3005 / 3014。
- 未把本次 dogfood 结果外推为“所有 SOP 已验证”或 `live`。
