---
title: "F105 implementation plan — Task base skill（superagentteam-task）"
doc_kind: plan
status: planned
created: 2026-12-20
updated: 2026-12-20
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: F105
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F097, superagentteam/F104]
---

# F105 implementation plan

把 F095–F104 的 task 系统操作知识整理成 base skill，注入所有 worker。

## 1. 开工决定

- **名称**：`superagentteam-task`（base core；`layer: base` / `sops: []` / `load: always`）。
- **定位**：task 是跨 SOP 的平台追踪底座；skill 只讲选择、生命周期、组合与失败模式，
  不重复 L0 工具契约（`assets/l0/a2a.md` 不动）。
- **渐进披露**：SKILL.md 保持约 90 行；详细工具矩阵 / 错误码放 `refs/task-operations.md`。
- **顺序**：manifest 插在 `superagentteam-a2a` 之后、`superagentteam-decision` 之前；
  `a2a.next` → `task.next` → `decision`。

## 2. 工作单元

- **W1 Skill 文件**：`packages/superagentteam-skills/skills/superagentteam-task/SKILL.md`
  + `refs/task-operations.md`。
- **W2 Catalog 注册**：`packages/superagentteam-skills/manifest.yaml` 新条目 + next 链；
  `packages/superagentteam-skills/README.md` base 清单。
- **W3 测试**：`packages/superagentteam-skills/test/catalog.test.ts`（32 skills / 顺序）。
- **W4 文档 / 索引**：F105 spec、本计划、report、BACKLOG、docs/README；
  F089 `base-vs-sop-skills.md` / `skill-inventory.md` 计数与清单；0022 设计表补注。

## 3. 验证

- `NODE_ENV=development npm test --workspace @superagentteam/skills`
  （catalog + refs-links + secret scan）
- daemon targeted：`f089-sop-turn-plan.test.ts` / `f089-sop-runtime.test.ts`（base plan 含
  `superagentteam-task`）
- 静态门禁：`check:sop-definitions`、`check:doc-index`、`check:prompt-assets`、
  `git diff --check`、changed-file biome
- 非作者 review：砚砚（skill / SOP meta-risk）

## 4. 回滚

- 回滚 = revert F105 commit；纯增量 skill + 文档，无 migration / 运行时状态。

## 5. Outcome

- 实现完成：W1–W4 已落；skills 18 passed、daemon `f089-sop-turn-plan` 11 passed、
  `f089-sop-runtime` 1 passed、`check:sop-definitions` / `check:doc-index` /
  `check:prompt-assets` / `git diff --check` 全绿；证据见
  `docs/reports/2026-12-20-f105-task-base-skill.md`。
- PR #556 merged `897ea89c4`（reviewed exact HEAD `1b414d0bc`，砚砚 approve 无 P1/P2；CI 7/7；merge tree `c31f8882e` 与 PR head tree 一致）；post-merge push CI `50640678399` success；runtime 已部署 `897ea89c4`（bootSequence 275，无新 migration；catalog 32 skills / base 含 `superagentteam-task`，diagnostics 0）。
