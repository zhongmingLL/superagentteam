# assets/

SAT prompt 资产唯一根（F094）。

- `assets/l0/` — 平台 L0 模板（SOP 无关、所有 thread 共用、不可被 SOP 覆盖）。由
  `packages/superagentteam-daemon/src/domains/system-prompt/builder.ts` 加载。
- `assets/sop-assets/<slug>/` — per-SOP 资产（如 `develop-sop/workflow-triggers.yaml`）。
  由 `domains/sop-platform/sop-turn-plan.ts` 加载，`scripts/superagentteam/check-sop-definitions.mjs` 校验。

**总表（路径 / 层 / 加载者 / 注入时机 / 模板变量 / 新增检查单）：**
[`docs/architecture/0024-prompt-assets.md`](../docs/architecture/0024-prompt-assets.md)

Turn-context hooks（12 个）仍在
`packages/superagentteam-daemon/src/domains/turn-context/hooks.ts`，不在 `assets/` 里
（0023 §3.2 的 intentional divergence）。
