---
feature_ids: [superagentteam/F105]
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F096, superagentteam/F097, superagentteam/F098, superagentteam/F099, superagentteam/F100, superagentteam/F102, superagentteam/F103, superagentteam/F104]
topics: [task, base-skill, sop-platform, skill-catalog]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-20
updated: 2026-12-20
source_decision: "operator 2026-12-20「现在SAT TASK系统是相当复杂，task又是当前平台重要基础的组件，我觉得非常有必要将当前task相关整理成一份skill（base skill）」"
---

# F105: Task base skill — SAT 任务系统基础 skill

> **Status: implemented — PR #556 merged `897ea89c4`（reviewed exact HEAD `1b414d0bc`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `897ea89c4`（bootSequence 275，catalog 32 skills / base 含 `superagentteam-task`）。** — 依赖 F089（skill catalog / base layer）与 F095–F104（task 系统）。
> 实施计划：`docs/plans/0085-f105-task-base-skill.md`。

## Why

SAT 的 task 系统已经横跨 10 个 feature（F095–F104）：普通任务、契约任务、PR / Issue
跟踪、统一等待、执行绑定、交接、跨 thread 派活 + dispatchGate、Action Lease。
能力已经齐全，但**操作知识散落在 L0 几行规则、十几个 tool description、十份
feature 文档和代码里**。每个 worker（generic 或 SOP-bound）都会遇到 task，却不会
自动知道：

- 什么时候该建 task，什么时候直接做或发消息；
- 四种任务类型怎么选，契约任务的关闭边界；
- 所有权、CAS、handoff、dispatch、dispatchGate、Action Lease（safe_wait / replace）
  怎么配合；
- 等待、跟踪、催办、归档的语义与常见误用。

operator 2026-12-20 明确要求：把当前 task 相关整理成一份 **base skill**，作为平台
基础组件的行为路标。

## Current State / 现状基线

- task 能力：F095–F104 全部 implemented 并部署（runtime `4134a882f`，schema 28）。
- skill catalog：`packages/superagentteam-skills` 31 skills（7 base + 24 dev SOP）；
  base 为 identity / a2a / decision / evidence / safety / context / rich-messaging，
  **没有 task 专项 base skill**。
- L0 `assets/l0/a2a.md` 只有 4 行 task 工具契约（create/update/list、dispatch gate、
  action lease、contract），不覆盖选择 / 生命周期 / 常见错误。
- 结果：agent 需要拼 10 份 feature 文档与 tool description 才能得到完整操作图景；
  已有真实失败模式（例如用 create_task 当唤醒、同 thread dispatch 不改 owner、
  契约任务 update done 被拒）没有集中路标。

## What

新增 base core skill `superagentteam-task`（随 catalog 注入所有 worker）：

1. `packages/superagentteam-skills/skills/superagentteam-task/SKILL.md`：
   载体选择 → 任务类型 → 所有权 / 收口 → 派活 / dispatchGate / lease → 等待与跟踪 →
   常见错误。
2. `refs/task-operations.md`：工具矩阵、状态 / 权限 / 错误码、wait / tracking / events
   细节（按需读取，避免 base skill 正文过长）。
3. `packages/superagentteam-skills/manifest.yaml`：`layer: base`、`sops: []`、
   `load: always`，插入 base 链（a2a 之后、decision 之前）。
4. 文档 / 索引：BACKLOG、docs/README、skills README、F089 base-vs-sop-skills /
   skill-inventory 计数同步。

**明确不做**：不改任何运行时行为、工具 schema 或 DB；不改 L0 文案（不改
`assets/l0`，不触碰 prompt golden）；不把 F104.2 return/release 或未实现能力写成现状。

## 范围

- 在范围内：新 base skill + refs、manifest 注册、catalog 测试、文档与索引。
- 不在范围内：daemon 任务实现改动、新 task 能力、prompt 资产 golden 变更、
  运行时部署（合入后按既有流程另行处理）。

## Acceptance Criteria

- [x] AC-1：`superagentteam-task/SKILL.md` 存在，frontmatter `name` 与 manifest 一致，
  description 具备 Use when / Not for / Output，triggers 覆盖 task / 任务 / dispatch /
  lease / wait 关键词。
- [x] AC-2：内容覆盖 F095–F104 的操作事实（四类任务、ownership + CAS、契约关闭、
  dispatchGate、Action Lease safe_wait/replace、wait/tracking、常见错误），且不
  重复或削弱 L0、不写未实现能力。
- [x] AC-3：manifest 注册 `layer: base` / `sops: []` / `load: always`；catalog 解析
  diagnostics 为空，skill 数 32（8 base + 24 dev SOP）；generic worker 的 base
  skill plan 包含 `superagentteam-task`。
- [x] AC-4：`refs/task-operations.md` 链接闭合（refs-links 测试通过），且内容与代码
  一致（错误码、工具名、状态 / 谓词 / 事件）。
- [x] AC-5：skills 包测试、daemon turn-plan / runtime 相关测试、`check:sop-definitions`、
  `check:doc-index`、`check:prompt-assets`、`git diff --check` 全绿；非作者 review 覆盖。

## AC-E2E

- B: planned — `packages/superagentteam-skills/test/catalog.test.ts`（32 skills /
  base layer）+ `packages/superagentteam-daemon/test/f089-sop-turn-plan.test.ts`
  （generic / SOP-bound plan 含 `superagentteam-task`）。
- U: n/a — 无 UI / 浏览器可见变化；skill 通过 worker prompt plan 生效。
- P: n/a — 不新增外部 provider 调用。

## Design decisions

1. **base 层**：task 是跨 SOP 的平台底座（operator 指定 base skill）；不绑定
   development SOP，`sops: []` / `load: always`。
2. **名 `superagentteam-task`**：与 `superagentteam-a2a` / `decision` / `evidence`
   同级；不叫 task-board（覆盖的不只是看板）。
3. **L0 不动**：工具契约与铁律仍在 L0；skill 只讲选择、生命周期、组合与失败模式。
4. **渐进披露**：SKILL.md 保持短（约 90 行）；字段 / 错误码 / 参数细节放
   `refs/task-operations.md`，按需读取。
5. **顺序**：manifest 里放在 `a2a` 之后，base 注入顺序为 identity → a2a → task →
   decision → evidence → safety → context。

## Dependencies

- F089（catalog / base layer / SOP turn plan）
- F095–F104（task 系统行为与工具面）

## Risk

- base skill 会进入所有 worker 的技能面：内容必须短、稳定、无 SOP 专属 gate。
- 任务系统仍在演进（F104.2）：skill 需标注 v1 边界，避免把计划中的能力写成现状。

## Open Questions

- 无阻塞项。F104.2 落地后（return/release + 全局 Custody 页）同步更新 skill/refs。
