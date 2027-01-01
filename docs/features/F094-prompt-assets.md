---
feature_ids: [superagentteam/F094]
related_features: [superagentteam/F089, superagentteam/F091, superagentteam/F093]
topics: [prompt-assets, l0, templates, sop-assets, discoverability]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-15
updated: 2026-12-15
source_decision: "operator 2026-12-15：L0 内联段也模板化 + 一份资产总表（解决可发现性）；顶层资产根统一为 assets/sop-assets + assets/l0。"
---

# F094: Prompt 资产统一 — L0 全模板化 + assets 总表

> **Status: implemented — PR #510 merged `333b12e54`。** 统一顶层 `assets/`：`assets/l0/` 是平台 L0
> 模板（SOP 无关、不可被 SOP 覆盖），`assets/sop-assets/<slug>/` 是 per-SOP 资产
> （原 `sop-assets/` 迁入）。L0 内联段全部模板化，并用
> `docs/architecture/0024-prompt-assets.md` 作为唯一资产总表。
>
> **Mandatory pre-read：** `docs/architecture/0022-sop-platform.md` §2.8.3、
> `docs/architecture/0023-turn-context-assembly.md`、`docs/architecture/0024-prompt-assets.md`、
> `F091-system-prompt-builder.md`、`F093-per-session-l0-context.md`。本 feature 不改
> pi kernel、不改 hook pipeline 语义、不改 SOP 定义 schema、不改 prompt 文案语义
> （字节级 golden 保护）。

## Why

- F091/F093 后，L0 由 4 个模板文件（`identity/role/a2a/governance.md`）加 4 段内联
  TS 组装（profile / active SOP role / sop-thread / sop-stage）混合而成；改措辞要
  改 `builder.ts`，operator 无法只靠资产文件审阅或微调。
- Prompt 资产散在三处：daemon 源码内模板、`sop-assets/<slug>/`、`sop-definitions/`
  与 `docs/sop/`；没有一张总表说明「哪段 prompt 从哪来、谁加载、何时注入」，
  operator 直接找 `assets/` 看不到 SAT 的 L0 / hook 对应物（可发现性缺口）。
- 与 Clowder 的 `assets/` 心智模型（system-prompts / prompt-templates /
  prompt-hooks）缺少一个 SAT-native 的对应入口；F093 已明确不照搬 45 hooks，但
  资产布局应统一、可索引。

## What

### W1 — 统一顶层资产根 `assets/`

```text
assets/
  l0/                          # 平台 L0 模板（SOP 无关；所有 thread 共用；不可被 SOP 覆盖）
    identity.md profile.md role.md sop-role.md sop-participant.md sop-thread.md sop-stage.md a2a.md governance.md
  sop-assets/
    develop-sop/workflow-triggers.yaml   # per-SOP 资产（原 sop-assets/ 迁入）
```

- `sop-assets/` → `assets/sop-assets/`：更新 daemon 加载器、静态校验器、测试与
  活跃文档；历史 F089 记录保留当时路径，不再改写。
- L0 模板从 `packages/superagentteam-daemon/src/domains/system-prompt/templates/`
  迁入 `assets/l0/`；daemon 以仓库根解析（与 skills catalog / SOP assets 同一
  相对路径约定），`SystemPromptOptions.templateRoot` 可注入测试根。
- `packages/superagentteam-daemon/package.json` build 不再复制模板到 dist。

### W2 — L0 内联段模板化（字节级兼容）

- 新增模板：`profile.md`、`sop-role.md`、`sop-participant.md`、`sop-thread.md`、
  `sop-stage.md`；`role.md` 增加可选 catalog-binding 提示行。
- 模板语法：`{{VAR}}` 必需变量（缺失保留原样 fail-loud）；`{{?VAR}}` 可选行
  变量（值为空时整行删除）。
- `buildSystemPrompt` 输出（文本、section 顺序、revision）与 F093 后字节级一致；
  新增 golden 测试钉死。

### W3 — 单一资产总表 + 漂移守卫

- 新增 `docs/architecture/0024-prompt-assets.md`：资产总表（路径 / 层 / 加载者 /
  注入时机 / 校验）、模板变量表、与 Clowder `assets/` 对照、新增资产 checklist。
- 新增 `assets/README.md` 作为目录入口，指向 0024。
- 新增 `scripts/superagentteam/check-prompt-assets.mjs`（接入 `npm run check`）：
  - `assets/l0/*.md` 全部存在且被 0024 总表收录；
  - `assets/sop-assets/<slug>/workflow-triggers.yaml` 与 `sop-definitions` 对齐且被总表收录；
  - 模板占位符格式合法。
- 新增 `f094-prompt-assets.test.ts`：golden L0 字节、模板变量白名单（含可选行语义）、
  `templateRoot` 注入与缺失模板 fail-closed、总表覆盖全部 L0 模板。

### 不在范围

- 不照搬 Clowder 45 hooks / YAML hook manifest（0023 v1 仍 code-owned typed registry）。
- 不改 SOP 定义 schema、不改 hook 顺序/语义、不改 prompt 文案语义。
- 不迁移 `docs/sop/<slug>.md` 叙事或 `sop-definitions/<slug>.yaml` 定义文件。
- 不新增 Hub UI / 编辑器。

## Acceptance Criteria

- [x] AC-1：顶层 `assets/` 统一承载 `assets/sop-assets/<slug>/`（原 `sop-assets/` 迁入）与 `assets/l0/`；daemon 加载器 / 静态校验器 / tests 全部走新路径且无残留旧路径引用（历史记录除外）。
- [x] AC-2：L0 全部段由 `assets/l0/*.md` 模板加载（无内联文案字符串）；`buildSystemPrompt` 输出与 F093 后字节级一致（golden 测试）。
- [x] AC-3：模板支持 `{{VAR}}` 与可选行 `{{?VAR}}`；可选值缺失时不产生空行/残留占位符；未知占位符由测试拦截。
- [x] AC-4：`docs/architecture/0024-prompt-assets.md` 是唯一资产总表，覆盖全部 L0 模板 + SOP 资产 + definition/narrative/hook registry，并与 `check:prompt-assets` 联动防漂移。
- [x] AC-5：F091/F093/F089 现有测试 + real-worker `f089-sop-runtime` 全过；daemon 全量无回归。
- [x] AC-6：`npm run check`（含新 `check:prompt-assets`）、scripts tests、biome、tsc、diff-check 全绿。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented — `packages/superagentteam-daemon/test/f089-sop-runtime.test.ts`（真实 daemon + 真实 pi worker + mock provider，L0/turn prompt 断言）与 `packages/superagentteam-daemon/test/f094-prompt-assets.test.ts`（L0 golden + 模板变量 + 资产总表守卫）。
- U: n/a — 无 Hub 页面或用户可见交互变化；效果在 provider 请求与 `SopTurnTrace` 中验证。
- P: n/a — prompt 资产/组装重构，无真实 provider 成功路径新增；real provider 仍为 F093 记录的 known gap。

## Dependencies

- F089（SOP 定义 / sop-assets 合同）、F091（SystemPromptBuilder）、F093（per-session L0 与 hooks）。

## Risk

| 风险 | 处置 |
|---|---|
| 迁移 `sop-assets/` 路径打断加载器 / 校验器 / 测试 | 全仓 grep + 更新所有活跃引用；`check:sop-definitions` + 全量测试验证；历史文档保留原路径并注明迁移 |
| 模板化改变 L0 字节 → 改变模型输入 / revision | golden 测试逐字节钉死；section 顺序与 revision 计算不变 |
| 新增可选占位符语法引入隐藏空行 | 专门测试可选行全空/部分空/全有 |
| 资产总表再次漂移 | `check:prompt-assets` 校验模板/资产与总表互相覆盖 |

## Implementation record（2026-12-15）

- 工位：`/home/ming/agent/codeteam-f094-assets`，分支 `feat/f094-prompt-assets`，base `495bc9a3c`，PR #510 merged `333b12e54`。
- 落地：
  - `assets/` 统一根：`sop-assets/develop-sop/workflow-triggers.yaml` → `assets/sop-assets/develop-sop/workflow-triggers.yaml`；daemon/scripts/tests/活跃文档同步。
  - `assets/l0/` 9 个模板（`identity/profile/role/sop-role/sop-participant/sop-thread/sop-stage/a2a/governance.md`）；`builder.ts` 支持 `{{?VAR}}` 可选行、`templateRoot` option、`L0_TEMPLATE_FILES` / `L0_TEMPLATE_VARIABLES`；daemon build 不再拷贝模板。
  - 新增 `docs/architecture/0024-prompt-assets.md`（资产总表 + 变量表 + Clowder 对照 + checklist）、`assets/README.md`、`scripts/superagentteam/check-prompt-assets.mjs`（接入 `npm run check`）、`f094-prompt-assets.test.ts`（golden L0 字节 + 占位符白名单 + 可选行 + templateRoot + 总表覆盖 + 迁移断言）。
  - 0022 §2.8.3/§2.8.5、0023 L0 行、F091 模板注记、clowder 映射、`docs/sop/develop-sop.md`、`sop-definitions/README.md` + `develop-sop.yaml` 注释、README/BACKLOG 同步。
- 验证：
  - targeted 6 files / 73 tests（`f094-prompt-assets` 6、`f091-system-prompt`、`f089-sop-turn-plan`、`f089-sop-runtime`（real worker）、`f093-turn-context-pipeline`、`f018-r2-session-history` golden）；daemon full 137 files / 866 passed（5 skipped）。
  - `test:scripts` 101 passed；`check:sop-definitions`（50 rules）、`check:prompt-assets`（9 L0 templates）、`check:doc-index`（104 feature docs / 94 BACKLOG rows）、`check:ts-imports`、legacy boundary、tsc、web typecheck、browser-smoke、changed-file biome、`git diff --check` 全绿。
  - L0 输出与 F093 后字节级一致（golden `sha256-d9c64262...` revision 不变）。
- 收口：PR #510 经砚砚 review approve 后合入 `333b12e54`；P3（package.json 被重写为空格缩进）已在合入前修复（仅空白，语义与 reviewed HEAD 一致）。F089 close 仍待独立愿景守护 + operator 硬门。
