---
title: "F089.3 development SOP skills — six-gate migration evidence"
doc_kind: note
status: done
created: 2026-12-13
updated: 2026-12-13
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# F089.3 skill 六门迁移证据

> 规则：`docs/architecture/skill-migration.md` §6。每个 skill 必须同时满足矩阵行、
> 源快照 sha256、静态检查、非作者 review、dry-run 证据、路由对账。
> 本文件只记录证据；内容在 `packages/superagentteam-skills/skills/`。

## 1. 迁移表

| SAT skill | 矩阵决策 / owner | 源快照 sha256 | 适配要点 | dry-run 证据 |
|---|---|---|---|---|
| `superagentteam-feat-lifecycle` | A / 墨墨 | `bcae7412c73e3e8611ef9b7e70c24c3425c8696c3107f8a1028f5325d891cb01` | Feature doc / BACKLOG / Design Gate / AC / close truth 映射到 SAT 路径；保留 MS-LIFE-1 | F089.1–F089.3 的 feature doc、BACKLOG 行与 phase 同步（本 thread / PR #452/#463/#465/#467/#468） |
| `superagentteam-writing-plans` | R / 宪宪 | `54931e54d7681dd872f3f675460b27aae403ada188ff3b86326f1d68cc98f445` | 保留计划 / 状态契约 / 代价 / 验证；命令换 SAT | `docs/plans/0069-f089.3-agent-sop-runtime.md` 实际执行 |
| `superagentteam-worktree` | A / 烁烁 | `10b3bfcef5a37f3dca58e51a1cf16200428ed5db368994bccb226016830b7851` | 只教隔离纪律 / 端口 / 收尾；创建销毁归工位管理入口；保留 MS-WT-1 | 本 Slice D 在 `codeteam-f0891` 工位完成；#467 运行时切片同工位 |
| `superagentteam-tdd` | R / 烁烁 | `9b5f40eff4685053a0f13508644a78ee4a57f321130a506b1f5828eac1d69e4c` | 保留 RED 来源 / Red-Green-Refactor；命令换 SAT | 临时移除 manifest 中 `superagentteam-tdd` → `check:sop-definitions` exit 1（missing from catalog and no deferral）→ 恢复 → 同一检查 exit 0（RED→GREEN） |
| `superagentteam-debugging` | A / 烁烁 | `49bcb4b1fa35862e4b5640086dc7e324182a098254677e0f32bce30a6c7e62e5` | 取证链换 SAT trajectory / telemetry / session / CI；保留根因与假设实验 | #467 CI `e2e-browser` 缺 skills dist 的排障：日志 → 根因 → prebuild 修复 → CI 全绿（`6fd52330e`） |
| `superagentteam-quality-gate` | A / 砚砚 | `96a749544440430789262920a0622efa819c895e136f420fab30f2ccde486762` | 保留愿景 / 证据铁律 / 风险轴；命令换 SAT；保留 MS-QUAL-1 | #467 本地 daemon 799 tests + 静态门禁；PR body 证据 |
| `superagentteam-request-review` | A / 砚砚 | `2c238603e7cc9b77dd4a99ae305e256326202fee2619eb1f34254eed74850fee` | reviewer 选择 / packet / exact HEAD；保留 MS-REVIEW-1..5 | #467 向砚砚请求 exact-head review（`d43c7b12a`） |
| `superagentteam-receive-review` | A / 砚砚 | `315fe656e2e5546b7146f3e23f81efc356e3a866666a997efe05d644cfc625e2` | P1/P2 Red→Green、P3 disposition、复审改动面；保留 MS-REVIEW-1..5 | #467 收 P2 + 3 P3，修复后 `5a4c1b51c` / `6fd52330e` 获砚砚确认 |
| `superagentteam-merge-gate` | W / 砚砚 | `2262d9e353a461b3f328e54cbf1f9539565ae83b9b80dbc21c5efbfba348ce63` | merge-owner runbook + operator 硬门；保留 MS-MERGE-1..8 | #467 CI 全绿（tests/e2e-browser/verify）+ review 后合入 `b0f74723b` |
| `superagentteam-acceptance` | N（SAT 新增）/ 宪宪 | n/a（无 Clowder 源） | 隔离验收 / 真实入口 / AC 证据 / implemented→accepted；见 `base-vs-sop-skills.md` §4.4 | #467 合入后 F089.4 前将按 acceptance record 验收；本文件记录模板与边界 |
| `superagentteam-fresh-context-review` | A / 宪宪 | `e4a94372ce015a2c90366ad85c944a4b1226c9fb915154dab264ede103b1a138` | 保留 finding generator 边界（不产出 verdict / 不进 review provenance）；用 SAT 的 diff/spec 路径与触发表 | skills 16/16；F089 plan/runtime 10/10；`check:sop-definitions` |
| `superagentteam-co-creation-docs` | A / 宪宪 | `3fac380936c61bea70b32309ea19d752b550d8e6784d1fa2afe6a9ba41de20b5` | 保留 review-only vs 授权落盘、direct push / PR / regular 分流；换成 SAT docs 规则与 `check:doc-index` | `check:doc-index` 100/90；skills 16/16 |
| `superagentteam-code-as-harness` | A / 宪宪 | `943e4e1abe65919f4305e9a8d138df928f3ea51e48a48bbe4f9d4392ad728786` | 保留“证据确认重复才诊断”、根因分类、fix/remove/build；去掉 Clowder 专有 capture/taste/F128 工具 | skills 16/16；`check:sop-definitions` |

## 2. 静态检查

```bash
npm run check:sop-definitions   # membership / secret / workflow / revision
npm test --workspace @superagentteam/skills
```

结果：

- `check:sop-definitions` — 1 definition / 4 roles / 6 stages / 6 gates / 50 rules；development v0.8.0 / revision `a70e0e58...`；无 deferral warning；
- skills catalog — 31 skills（7 base + 24 SOP-dev），0 diagnostics。

## 3. 路由对账

| skill | next |
|---|---|
| feat-lifecycle | writing-plans |
| writing-plans | worktree |
| worktree | tdd |
| tdd | quality-gate |
| debugging | tdd |
| quality-gate | request-review |
| request-review | receive-review |
| receive-review | merge-gate |
| merge-gate | acceptance |
| acceptance | null |

所有 `next` 目标都在 resolved catalog 中；`not_for` / triggers 不指向未落地 skill。

## 4. 源快照与边界

- 源快照来自只读参考实现的 `cat-cafe-skills/<skill>/SKILL.md`；sha256 已记录，不嵌入本地路径。
- 未迁移的 Clowder 专有执行面（Redis、工位 CLI、Hub、外部代理、内部引用）已删除或替换为 SAT 真实入口。
- `acceptance` 是 SAT 新增 skill，没有 Clowder 源；其范围由 `docs/features/F089/base-vs-sop-skills.md` §4.2/§4.4 定义，按新 skill 做非作者 review。

## 5. Review 证据

- **Initial exact head:** `94022a1bb`；verdict **approve with 1 P2 + 2 P3**（砚砚）。
- **P2（已收口）：** 10 个 SOP skill 曾标 `load: stage`，但 0022 §3.6 明确 v1 只实现
  `always`，planner 也不读取 `load`；已全部改回 `load: always`，与 v1 真实语义一致。
- **P3-1（已记录）：** MS-REVIEW 标签按阶段分配：`request-review` 覆盖
  MS-REVIEW-1/3，`receive-review` 覆盖 MS-REVIEW-2/3/4/5；MS-REVIEW-5 的“作者不能
  审自己”在 request-review 的 reviewer 选择段。联合覆盖成立，不是缺失。
- **P3-2（已记录）：** 矩阵 owner 列表示“验证责任”；本批迁移由宪宪执行，非作者
  full review 由砚砚承担，实质等价。后续 close 记录按此说明，避免读成绕过矩阵。
- **Final head:** `6d60ff677`；砚砚最终 approve；#469 merge `375b74170`；CI 全绿
  （verify / tests / e2e-browser / mcp-conformance / supply-chain / build-check-test）。

## 6. F089.3 Slice D 出口

| 出口 | 状态 |
|---|---|
| deferral 账本清空 / 删除 | ✅ `sops: {}`，`check:sop-definitions` 无 deferral warning |
| `revision = sha256(canonical_json)` | ✅ runtime slice #467 已落 generated revision + thread pin |
| 保留 predicate key 白名单 | ✅ `path_exists` / `command_sequence` 已加；其余按实际使用补齐 |
| daemon 侧 realpath containment | ✅ `sop-platform/sop-turn-plan.ts` 独立复验 |
| role agents | ✅ 模板 + registry 校验测试；实际实例化随 F089.4 dogfood 启动（不写成“已创建”） |

## 7. 角色模板边界

`docs/features/F089/role-agents.example.json` 是四 role 的安装级模板，不是运行时
实例；实际 agent 由 operator 在安装目录 / API 创建。F089.4 dogfood 启动时按该模板
实例化 architect / coder / reviewer / acceptor。

## 8. P1 fidelity restoration（2026-12-13 operator review）

Operator review 发现迁移后的 skill 压缩过大，部分 SOP 判断规则和失败模式被删。
本轮先恢复四个 P1 skill；不是照搬 Clowder 全文，而是把“判断规则 + 失败模式 +
证据要求”迁回 SAT 语境，去掉 Clowder 专有执行面。

| skill | Clowder 源 | 迁移版 | 恢复后 | 恢复重点 |
|---|---:|---:|---:|---|
| `superagentteam-merge-gate` | 786 | 78 | 177 | 五条 merge 条件、exact-HEAD review provenance、continuity、E1–E5、targeted / full gate 选择、root artifact guard、feature / BACKLOG truth、SAT canonical merge、hotfix、operator 硬门、用户可见证据 |
| `superagentteam-request-review` | 252 | 60 | 107 | 先理解本次交付、验证源选择、packet 字段（含 accepted source）、exact HEAD / continuity、verdict return、feedback 循环 |
| `superagentteam-receive-review` | 299 | 51 | 125 | 两类反馈、VERIFY 三关（Spec / Mechanism / Feature）、failure-mode sweep、Push Back、engagement mode、UX 浏览器验证、TAKEOVER、收口条件 |
| `superagentteam-feat-lifecycle` | 587 | 80 | 214 | 关联检测、愿景硬度、User Journey、Design Gate 类型分流、completion 愿景对照、User Visibility Disclosure、CloseGateReport / unmet AC 三路、独立守护选择、真相同步 |

**未照搬的 Clowder 专有执行面：**

- Redis 6398/6399、`WORKTREE_PORT_OFFSET`、worktree CLI / reaper；
- ROADMAP 热层、`check:features`、F102 recall、Tips contribution；
- F253 / F280 / F310 task / custody / evidence 存储；
- `@codex review` 触发、cloud review 路由、`pnpm gate`、`gh pr merge --squash`。

### Must-survive 处置（恢复后）

`merge-gate` 的 8 个 MS-MERGE 标签与实质规则全部保留；不是只留标签，关键反循环
规则也落到正文：

| ID | 处置 | 落点 |
|---|---|---|
| MS-MERGE-1 | 保留 | `merge-gate` → Review provenance：exact HEAD + review provenance |
| MS-MERGE-2 | 保留 | `merge-gate` → Review provenance：continuityProof |
| MS-MERGE-3 | 恢复 | `merge-gate` → Review 循环纪律：Report 载体铁则（SHA 自噬环） |
| MS-MERGE-4 | 恢复 | `merge-gate` → Review 循环纪律：封板协议（5 轮 / 假阳性 >50%） |
| MS-MERGE-5 | 恢复 | `merge-gate` → Review 循环纪律：循环驱动指令改写 |
| MS-MERGE-6 | 保留 | `merge-gate` → Evidence validation：E1–E5 |
| MS-MERGE-7 | 保留 | `merge-gate` → 开头五条条件后的动作类型纪律 |
| MS-MERGE-8 | 保留 | `merge-gate` → Operator 硬门七类 |

其余 must-survive 维持 ratified 分配：`MS-REVIEW-1..5` 在 `request-review` /
`receive-review`，`MS-LIFE-1` 在 `feat-lifecycle`；本轮不改变它们的归属。

SAT 保留自己的命令与边界：`npm test` / `npm run check` / `./test.sh` /
`gh pr merge --merge`、`check:doc-index`、`check:sop-definitions`、runtime
`3005/3014` 与 operator hard gates。

**验证：** skills catalog 16/16；`check:sop-definitions` 1 definition / 50
rules；`check:doc-index` 100 feature docs / 90 BACKLOG rows；`git diff --check`
clean。恢复后的 skill 仍需非作者 review 与 exact-HEAD verdict。

## 9. Core skill gaps（2026-12-13）

补齐 inventory 标出的三个核心链缺口；源快照 sha256 与适配要点见 §1 新增行。
三个 skill 都是 SAT-native 轻量迁移，不复制 Clowder 的 task / capture / taste /
F128 执行面：

- `superagentteam-fresh-context-review`：非作者 fresh session 预扫；finding list
  带 category / severity；明确不是 approval，不进 review provenance。
- `superagentteam-co-creation-docs`：review-only vs 授权落盘；direct push /
  short PR / regular development 三分流；使用 SAT 的 `check:doc-index`、
  `git diff --check` 与 feature/BACKLOG 真相规则。
- `superagentteam-code-as-harness`：证据确认重复后才诊断；根因分 harness /
  architecture / execution / new capability / taste；修复走正常 review / merge。

定义接入：`development` v0.2.0 / revision `a8cd0bed...`；`kickoff` 加
`co-creation-docs`，`quality_gate` 加 `code-as-harness`，`review` 加
`fresh-context-review`；catalog 20 skills。该 delta 在 dogfood 之后，未被
dogfood trace 覆盖。

## 10. P2 fidelity restoration（2026-12-13）

恢复另外两个压缩严重的核心链 skill；仍是“判断规则 + 失败模式 + 证据要求”迁移，
不照搬 Clowder 专有执行面：

| skill | Clowder 源 | 迁移版 | 恢复后 | 恢复重点 |
|---|---:|---:|---:|---|
| `superagentteam-worktree` | 348 | 73 | 156 | main/work 同步检查、在飞 PR 两刀、commit/stash `Thread-Context` 溯源、`apply_patch` 落点、浏览器/端口护栏、安全核查 |
| `superagentteam-quality-gate` | 292 | 123 | 201 | 交付完整性、fallback 层数自检、架构/契约面、dogfood、artifact hygiene、参考与实物对照 |

**Must-survive：** `MS-WT-1` 保留在 worktree；`MS-QUAL-1` 保留在 quality-gate。

**未照搬的 Clowder 专有面：** Redis 6398/6399、`WORKTREE_PORT_OFFSET`、
worktree CLI / reaper、asset hydrate、`pnpm gate`、Tips contribution、
architecture ownership checker。SAT 保留 `npm test` / `npm run check` /
`./test.sh`、`check:doc-index`、`check:sop-definitions`、runtime
`3005/3014` 与独立测试端口。

**验证：** skills catalog 16/16；daemon 127 files / 802 passed / 5 skipped；
`check:sop-definitions` 50 rules；`check:doc-index` 100/90；`git diff --check`
clean。恢复后的 skill 仍需非作者 review 与 exact-HEAD verdict。

## 11. P1 support skills batch 1（2026-12-13）

按 inventory 的 P1 支撑清单先迁移三个高价值判断类 skill：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-collaborative-thinking` | 147 行 | `bb42384da72a453d67fa213e424740a7eef9b684401bef859e3fe0c471f299f5` | 保留单人探索 / 多猫独立思考 / 收敛三模式；用 SAT A2A 工具名，去掉 Clowder 的内部 refs 与固定仪式 |
| `superagentteam-source-audit` | 218 行 | `be69b98d0c2a030d4e99631bc0b360b95d395f0b395376d474abce45e9974641` | 保留 claim ledger、八问、三轴 verdict、provenance；去掉 Clowder 专有 deep-research / memory 路由细节 |
| `superagentteam-writing-skills` | 226 行 | `8465e32c795fff90cc79a1b1ad841f1322172a47a95854111055265f1a9a1b9b` | 保留价值门禁、description 路由信号、Gotcha、MCP 四要素、发布清单；换成 SAT catalog / manifest / 检查命令 |

接入：`development` v0.3.0 / revision `4e6e1568...`；`kickoff` 加
`collaborative-thinking` / `source-audit`，`quality_gate` 加 `writing-skills`；
catalog 23 skills（7 base + 16 dev SOP）。该批在 dogfood 之后，未覆盖 dogfood trace。

**Must-survive 处置：** `MS-SKILL-1` 已在 `writing-skills` 的“铁律：软硬同重”
段落显式标注；MCP description 四要素 + 条件 Gotcha 按迁移矩阵“删段或 defer”
做条件保留——SAT 有 `tool-surface.ts`，保留路由契约比删除更合适。

**验证：** skills 16/16；plan/runtime 10/10；`check:sop-definitions` 50 rules；
`check:doc-index` 100/90；`git diff --check` clean。

## 15. Refs migration batch 1（2026-12-15）

按 operator 指示，对照已迁 SAT skill 与 Clowder 源，补齐缺失的 `refs/`；内容全部
SAT 化（去除 Clowder 家规 / 路径 / PR bot / 私有 thread / 历史 F 号）。

| SAT skill | 新增 refs | Clowder 源 | SAT 适配要点 |
|---|---|---|---|
| `superagentteam-feat-lifecycle` | `feature-doc-template.md`、`requirements-checklist-template.md`、`close-gate.md`、`delivery-intent-judgment.md`、`design-in-context-checklist.md`、`in-context-observability-checklist.md` | Clowder `refs/` 同名 + F309/A2A 案例 | 对齐 SAT `docs/features/TEMPLATE.md`、Fxxx / BACKLOG override、AC-E2E（0021）、`operator_signoff` 四件套；案例改 SAT 上下文 |
| `superagentteam-console-dev` | `interaction-narrative.md` | `refs/interaction-narrative.md` | 保留参考→机制→行动→交接→真实路径方法；去 Clowder issue / Guide Engine / thread id |
| `superagentteam-quality-gate` | `vision-evidence-workflow.md` | `refs/vision-evidence-workflow.md` | 对齐 0021 U 层、SAT runtime guard（不重启 3005/3014）、`docs/design/Fxxx/` 落点 |
| `superagentteam-writing-skills` | `mcp-tool-description-standard.md` | `refs/mcp-tool-description-standard.md` | 保留四要素 + 条件 Gotcha / schema / 错误返回 / checklist；示例换 SAT tool |
| `superagentteam-debugging` | `bug-diagnosis-capsule.md` | `refs/bug-diagnosis-capsule.md` | 保留 8 栏胶囊与外部 bug 完备度评估；去 Clowder 社区流程专名 |
| `superagentteam-request-review` | `review-request-template.md` | `refs/review-request-template.md` | 对齐 SAT review packet 与 merge-gate provenance 字段；去 Clowder Review-Target-ID / pnpm sandbox |

交叉引用：`console-dev` / `merge-gate` → `feat-lifecycle` 的 design-in-context；
`writing-plans` / `request-review` / `receive-review` / `quality-gate` →
`feat-lifecycle` 的 delivery-intent；`tdd` → `debugging` 的 capsule；
`fresh-context-review` → `request-review` 的 template。

明确不迁：`shared-rules.md`（Clowder 家规）、`decision-matrix.md`（SAT base
`decision` 已覆盖）、`pr-signals.md` / `pr-template.md`（Clowder PR bot）、
`f190-frontend-lessons.md`（Clowder 历史事故）、`evidence-output-contract.md`
（已内联进 quality-gate）、`rich-blocks.md`（暂由 SAT SKILL.md + tool schema 覆盖）。

基础设施同批补齐：

- `sop-turn-plan` 的 `skillHash` 从只 hash `SKILL.md` 扩为整个 skill 目录（排序
  相对路径 + 内容）；refs 改动进入 `skillContentHashes` / `planHash` / `SopTurnTrace`。
- `packages/superagentteam-skills/test/refs-links.test.ts`：校验所有 `refs/...`
  相对链接存在、不越出 skills root，且 `refs/` 文件无孤儿。

**验证：** skills 18/18；daemon `f089-sop-turn-plan` 10/10；`check:sop-definitions`
50 rules；`check:doc-index` 102/92；`git diff --check` clean。

## 14. P2 support skills batch 1（2026-12-13）

迁移两个交付类 skill，并把参考实现的 skill-local refs 一起适配：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-plain-language` | 106 行 + refs 2 文件 | `f3437907c58915a5f9226bf979fa5640e73533ec8fd6350ebdae8278a3af9921` | 保留“讲给没跟进的人 + 证据锚点 + 消费者验证”；不可用载体（音频 / 视频 / 复杂 localhost 预览）如实报缺口；**`MS-PLAIN-1` 正文显式标注**；refs 去私有 thread / 内部对象名并适配 SAT 载体 |
| `superagentteam-tech-writing` | 161 行 + refs 4 文件 | `847aa0c505b2d9255e6e7aa65d17817ecaaa633cba1c716d515aa745fbd5d27d` | 保留叙事弧、7P×5E、Figure Contract、证据阶梯、五秒测试；范本换成 SAT `docs/lessons/` 两篇；**`MS-TECH-1` 正文显式标注**；去掉 Clowder 案例与不可用制作路由 |

skill-local refs 同步适配（`plain-language/refs` 3 文件、`tech-writing/refs` 4 文件）：

| 源 refs | SAT 处置 |
|---|---|
| `plain-language/refs/examples-and-evidence.md` | 去 thread id / 私有原文，保留反例与六种载体判断 |
| `plain-language/refs/trial-20261008.md` | 保留有界试读方法与“baseline 也常做对”的诚实结论 |
| `.cat-cafe-shared-refs/narrative-clarity.md` | 去 Clowder skill 路由，迁为 `plain-language/refs/narrative-clarity.md` |
| `tech-writing/refs/ai-taste-checklist.md` | 替换 Clowder 示例为 SAT 术语 |
| `tech-writing/refs/common-mistakes.md` | 去人名 / 专有称谓，保留雷点与修复 |
| `tech-writing/refs/translation-examples.md` | 替换为 SOP / skill / worktree / A2A 等 SAT 黑话 |
| `tech-writing/refs/visual-narrative.md` | 保留 Figure Contract / 证据阶梯 / 五秒测试；产物路由改 SAT 可用面，回归案例脱敏 |

接入：`development` v0.6.0 / revision `9e83aba9...`；`kickoff` 加
`plain-language` / `tech-writing`，`completion` 加 `plain-language`；catalog
29 skills（7 base + 22 dev SOP）。该批在 dogfood 之后，未覆盖 dogfood trace。

**Must-survive 处置：** `MS-PLAIN-1` 在 `plain-language` 顶部显式标注（讲给没跟进
过程的人 / 证据锚点 / 消费者验证）；`MS-TECH-1` 在 `tech-writing` 的“技术叙事的
证据剖面”显式标注（claim/证据边界 / 时间线≠因果线 / 范本即技能）。矩阵 row 40 / 53
的适配注记逐条执行。

**验证：** skills 16/16；plan 9/9；`check:sop-definitions` 50 rules；
`check:doc-index` 100/90；`git diff --check` clean。

## 16. P2 support skills batch 3（2026-12-13）

迁移最后一个支撑 skill：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-console-dev` | 83 行 | `ecaec6c62ce3739b474637e5f27a766628cba8b3b08d8482eb1189668d8a4f56` | 保留 Product / Design-System / Implementation / Verification 四道门；入口映射到 SAT `AppShell` / `App.tsx` 路由；token 映射到 `tokens.css`；验证映射到 0021 的 U 层；去掉 Clowder `DESIGN.md` / `browser-preview` / `pencil-design` / 共享 refs 路由 |

**矩阵 re-scope（D → A）：** 矩阵 row 12 原决策为 D/W7（“codeteam W7 Console
另定”）。当前 SAT 已有 `packages/superagentteam-web`、`tokens.css`、真实路由与
`docs/design/Fxxx` 证据，且多个 Console feature 已交付；因此按 A（适配复用）迁移，
不继承 Clowder 的设计系统路径或未迁移工具。该 re-scope 只影响 skill catalog 与
SOP 文档，不改运行时权限或工具策略。

接入：`development` v0.8.0 / revision `a70e0e58...`；`impl` 与 `quality_gate`
加 `console-dev`；catalog 31 skills（7 base + 24 dev SOP）。该批在 dogfood 之后，
未覆盖 dogfood trace。

**Must-survive 处置：** 矩阵 row 12 无 MS 标签；四道门的实质规则保留，路径与工具面
按 SAT 现状替换。

**验证：** skills 16/16；plan 9/9；`check:sop-definitions` 50 rules；
`check:doc-index` 100/90；`git diff --check` clean。

## 15. P2 support skills batch 2（2026-12-13）

迁移外部贡献类 skill：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-opensource-ops` | 208 行 | `879a90da6473e3b06658c648216871be36bdc2525c2c0917e605622fd78c0599` | 保留 grounding / custody / adoption 五问 / sync≠release / reverse provenance；**`MS-OPEN-1` 正文显式标注**（gh CLI + GitHub-only + permission gate + human/operator 终门）；去掉 Clowder F128 proposal runtime、`cat_cafe_*` 工具与 MCP/App/IMAP 面 |

接入：`development` v0.7.0 / revision `7ef34bca...`；`review` 与 `merge`
加 `opensource-ops`；catalog 30 skills（7 base + 23 dev SOP）。该批在 dogfood
之后，未覆盖 dogfood trace。

**Must-survive 处置：** `MS-OPEN-1` 在 `opensource-ops` 顶部显式标注；命令面使用
当前 canonical `gh` CLI，作者/认证身份与角色均要求 provider 查询，bot / 共享账号 /
查询失败一律 fail-closed；formal verdict 只用于 maintainer-owned inbound review，
外部 PR merge 只能由有权限的 maintainer 执行。

**验证：** skills 16/16；plan 9/9；`check:sop-definitions` 50 rules；
`check:doc-index` 100/90；`git diff --check` clean。

## 12. P1 support skills batch 2（2026-12-13）

迁移两个治理类 skill：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-self-evolution` | 289 行 | `749b2158f9544072acb8c13b62fcdebf81884a1d5523dc73086ce0721e1a78bb` | 保留 Scope Guard / Process Evolution / Knowledge Evolution、五级阶梯、最小杠杆；lessons 走文件源，不写 eval 账本；**`MS-SELF-1` 在正文显式标注** |
| `superagentteam-incident-response` | 248 行 | `1daeffbcfc0b8231bb517e02d1219650742032207cc1117f3864228de54f3715` | 保留情绪急救 → 止损 → 补偿性劳动 → 教训沉淀、多 agent 分工、不可逆操作预防；去掉 Clowder 专有 597 星叙事与内部路径 |

接入：`development` v0.4.0 / revision `c4eec2bd...`；`completion` 加
`self-evolution` / `incident-response`；catalog 25 skills（7 base + 18 dev SOP）。
该批在 dogfood 之后，未覆盖 dogfood trace。

**Must-survive 处置：** `MS-SELF-1` 在 `self-evolution` 正文顶部显式标注；
incident-response 无额外 MS 标签，保留其“先修复人，再修复系统”的实质规则。

## 13. P1 support skills batch 3（2026-12-13）

迁移最后两个 P1 支撑 skill：

| skill | Clowder 源 | 源快照 sha256 | 适配要点 |
|---|---|---:|---|
| `superagentteam-vision-rescue` | 146 行 | `c45f3b637ee52278a5283124a487f8fb399ffc68448b209d9bad72796dbd9bfe` | 保留触发信号、五步框架、Desperation Packet 六问、operator signoff；取证优先级替成 SAT 的源码 / 测试 / run trace / CI；教学案例去标识化 |
| `superagentteam-eval-design` | 254 行 | `c282e9c545becbf5397c9375cb5257313e147696c0b1d0f97ae47fd085e45d81` | 保留 E0 资格门、指标出生证、七公理、五病、干预证、机制选择；替换 eval 存储为 feature doc / `packages/evals`，未来以 registry `metricGlossary` 为唯一口径源；去掉 F311 / 能力进化产品耦合与 F192 verdict 管线引用 |

接入：`development` v0.5.0 / revision `94e82005...`；`impl` 加
`vision-rescue`，`quality_gate` 加 `eval-design`；catalog 27 skills
（7 base + 20 dev SOP）。该批在 dogfood 之后，未覆盖 dogfood trace。

**Must-survive 处置：** 矩阵 row 57（vision-rescue）与 row 21（eval-design）均为
R 型、无 MS 标签；两 skill 的核心方法按矩阵保留，只替换路径与运行时边界。
`eval-design` 的 `metricGlossary` 当前只有 W6b 契约、thread-first v1 无运行时，
skill 明确写“契约落地前出生证放 feature doc / plan，不建第二套指标表”。

**验证：** skills 16/16；plan/runtime 10/10；`check:sop-definitions` 50 rules；
`check:doc-index` 100/90；`git diff --check` clean。
