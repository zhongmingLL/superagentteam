---
title: "F122 实施计划 — Cloud context-blind review（DP-SOP-3）"
status: implemented
created: 2026-12-24
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F122
related_features: [superagentteam/F122, superagentteam/F089, superagentteam/F108]
---

# F122 实施计划 — Cloud context-blind review（DP-SOP-3）

来源：operator 2026-12-23「建两个任务，依次开始实现」；目标与范围见
`docs/features/F122-cloud-context-blind-review.md`。

Architecture cell: `sop-platform`（review 源 / merge-gate 消费；`docs/architecture/0022-sop-platform.md` §6.3）
Map delta: none（无表 / migration / daemon runtime / web 变更；新增 GitHub Actions workflow + repo script + skill 文档）
Why: DP-SOP-3 要求 GitHub Actions 自建 context-blind review；当前只有本地 reviewer /
外部扫描 fallback。先做显式触发、只读冻结 diff、typed verdict、幂等 PR comment 的 advisory 闭环。

## 关键契约

- 触发：PR label `cloud-review` 或 `workflow_dispatch(pr_number)`；不自动对所有 PR / 每次 push 运行。
- 信任边界：只 checkout base commit 运行脚本；PR head 只 fetch 对象、不 checkout / 不执行；
  实际 head SHA 必须等于 PR `headRefOid`。
- 输出契约：`verdict` = `approved|changes_requested|commented`；`findings[]` 使用
  F108 同构 `severity: P1|P2|P3` + `stance: fix|accept` + `summary` + optional `file`/`line`；
  P1/P2 + fix ⇒ `changes_requested`。
- diff 被截断 ⇒ `coverage: partial` 且不得 `approved`；缺配置 / provider 错误 / 非法 JSON ⇒ fail closed。
- PR comment：marker `<!-- sat-cloud-review:v1 head=<sha> -->` + `sat-cloud-review@v1` JSON；
  同 HEAD 更新、新 HEAD 新建；绝不 approve / merge。

## 工作单元

### W1 — workflow + reviewer script
改动：`.github/workflows/cloud-review.yml`、`scripts/superagentteam/cloud-review.mjs`。
行为：解析 PR、核对 exact head、冻结 diff、构造 context-blind prompt、调用
OpenAI-compatible endpoint、校验 typed verdict、幂等写/更新 PR comment。
验证：脚本单测 + workflow 静态不变量测试。

### W2 — 测试
改动：`scripts/superagentteam/cloud-review.test.mjs`。
行为：覆盖 prompt/diff 截断、provider 调用与错误、schema/verdict 归一、comment 幂等、
workflow 权限/trigger/不 checkout PR head 等不变量。
验证：`node --test scripts/superagentteam/cloud-review.test.mjs`、`npm run test:scripts`。

### W3 — skill / 架构 / gap 文档
改动：`packages/superagentteam-skills/skills/superagentteam-request-review/SKILL.md`、
`packages/superagentteam-skills/skills/superagentteam-merge-gate/SKILL.md`、
`docs/architecture/0022-sop-platform.md`、`docs/sop/develop-sop.md`、
`docs/features/F089/clowder-dev-sop-action-gap.md`、F122/BACKLOG/README/plan。
行为：把 label/dispatch、exact-HEAD comment、封板协议接到现有 review 流程；不改变
approval authority。
验证：`check:sop-doc-sync`、`check:doc-index`、`git diff --check`。

### W4 — 验证、review、merge、closeout
验证：`node --test scripts/superagentteam/cloud-review.test.mjs`、`npm run test:scripts`、
`npm run check`、`NODE_ENV=development npm run build:offline`、`check-e2e-trigger`；
非作者 review（meta-risk：SOP/安全边界文档 + 新外部 provider 接口）；CI 全绿后 merge；
按需更新 runtime 文档/定义；closeout 文档与 worktree release。

## Closeout (2026-12-24)

- PR #611 reviewed exact HEAD `91654eddd5d19c78c561f09a0190810d4b5d43be`（砚砚 non-author
  approve，无 P1/P2，3 条非阻塞 P3）；merged `1c1c191b396aff4d5afec0c17b482e912c214e7f`。
- PR CI run `51389256569` 7/7 pass；post-merge push CI run `51391680842` success。
- F122 为 repo-level workflow / script / skill / docs，无 runtime 代码改动，未部署 runtime；
  operator 配置 `CLOUD_REVIEW_API_KEY` / `CLOUD_REVIEW_MODEL`（可选 `CLOUD_REVIEW_API_URL`）
  + `cloud-review` label 后首次 live dogfood。
