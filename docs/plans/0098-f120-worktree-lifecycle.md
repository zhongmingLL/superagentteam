---
title: "F120 实施计划 — worktree lifecycle CLI + 隔离/回执"
status: in-progress
created: 2026-12-23
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: superagentteam/F120
related_features: [superagentteam/F120, superagentteam/F089]
---

# F120 实施计划 — worktree lifecycle CLI + 隔离/回执

来源：operator 2026-12-23「开工」；目标与范围见 `docs/features/F120-worktree-lifecycle.md`。

Architecture cell: developer tooling（repo-local scripts；不改 runtime / Hub Web）
Map delta: none
Why: 复用既有 `runtime-ports.mjs` 保留端口与 Git worktree 本身；把手工纪律升级成可验证的
生命周期 CLI，不引入第二套任务或状态机。

## 关键契约

- **单一真相源**：已登记工位元数据在工位 gitdir（`superagentteam-worktree.json`）；
  ledger 在 `<git-common-dir>/superagentteam/worktree-ledger.jsonl`；端口占用从现存已登记
  工位元数据推导，不另维护第二份端口表。
- **保护名单**：主仓、`superagentteam-runtime*`、`superagentteam-alpha*` 永远不可由
  `finish` 移除；未登记（legacy）工位只由 `inventory` 报告。
- **保留端口**：直接消费 `RUNTIME_PORT_REGISTRY`（3005/3014、3007/3016、3003/3004）并额外
  排除 3011（e2e 默认）与 3103（Windows proxy）；工作位分配从 3200/3201 起步。
- **收尾语义**：`released` 仅在无 force worktree 移除后目录确实消失 + ledger 写入后返回；
  `retained` 必须有 `reason` + `until`（≤30 天）；blocked 绝不伪装成功。
- **不做不可逆清理**：不删未知 ignored 文件、不自动清理未登记/历史工位、不使用 force 移除。

## 工作单元

### W1 — CLI 核心与出生流程
改动：`scripts/superagentteam/worktree-lib.mjs`、`scripts/superagentteam/worktree.mjs`、
`package.json`（`worktree:new|bind-pr|inventory|finish|trim|check` 脚本）。
行为：main repo 解析、保护路径校验、base sync、gh PR overlap、端口/data-dir 分配、
`git worktree add`、metadata + ledger、失败回滚。
验证：`worktree.test.mjs`（new / sync / overlap / ports / rollback）。

### W2 — inventory / bind-pr / finish / retain / trim
改动：同上。
行为：只读 inventory；PR HEAD 绑定；dirty/ignored/locked/busy/merged 检查；
`--check` / `--retain --reason --until` / `released` / `--remove-data`；trim 缓存。
验证：`worktree.test.mjs`（bind-pr / inventory / finish state machine / retain / trim）。

### W3 — skill、gap 文档与索引
改动：`packages/superagentteam-skills/skills/superagentteam-worktree/SKILL.md`；
`docs/features/F089/clowder-dev-sop-action-gap.md`（P1 worktree 行闭环）；
`BACKLOG.md`、`docs/README.md`；feature/plan 状态与实施记录。
验证：skills tests、`check:doc-index`、`check:sop-doc-sync`。

### W4 — 验证、非作者 review、merge、closeout
请求砚砚 review exact HEAD；CI 全绿后 merge；按需看是否影响 runtime（本 feature 只改
repo scripts + skill；skill 内容会改变 worker skill hash，需部署 runtime 并验证 40 skills
仍可加载）；更新 feature/BACKLOG/README/gap doc。

## 验证命令

- `node --test scripts/superagentteam/worktree.test.mjs`
- `npm run test:scripts`
- `npm run check:runtime-ports && npm run check:doc-index && npm run check:sop-doc-sync`
- `npm --prefix packages/superagentteam-skills test`
- `npm run check`（注意清理 biome 带来的无关格式化；保留 F120 文件）
- `NODE_ENV=development npm run build:offline`

## 未决问题

无；自动 reaper / archive ignored 文件 / daemon UI 明确留后续。
