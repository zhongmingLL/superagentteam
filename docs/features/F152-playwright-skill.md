---
feature_ids: [superagentteam/F152]
related_features: [superagentteam/F119, superagentteam/F126, superagentteam/F144, superagentteam/F147, superagentteam/F149, superagentteam/F151]
topics: [skill, playwright, e2e, browser-verification, base-skill]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-03
source_decision: "operator 2027-01-03：把 Playwright 使用经验整理成一个 base skill；参考 https://github.com/currents-dev/playwright-best-practices-skill，结合当前使用经验，构建一个 SAT playwright skill。"
---

# F152: SAT Playwright skill — 真实浏览器走查 + e2e 测试最佳实践（base skill）

> **Status: implemented — PR #711 merged `87661e240`（reviewed exact HEAD `cc6b2ba47`，砚砚 approve，P1/P2 零，1 条 P3 放行）；PR CI run `53327383478` 8/8 绿、post-merge CI run `53327842980` success；runtime 部署 `87661e240`（boot 397，health ready）；live 复验 catalog 41 skills（20 base / 21 SOP；`superagentteam-playwright` base + always，0 diagnostics）。**

## Why

- 五期（SuperFinaceTeam F022）验收：acceptor 一轮 48 次 Playwright MCP 调用失败 6 次（另 6 次 bash 失败）。全部是可恢复的工具 / 环境摩擦，但每条都要现场试错：
  - Playwright MCP 允许根 = thread projectPath（+ `.playwright-mcp`）；隔离验收 clone 在根外 → 截图直接写 clone 被 `File access denied … outside allowed roots` 拒；
  - `.playwright-mcp` 又是 `publish_image` 的 denied 目录 → 截图不能直接发布，必须先拷出；
  - `browser_fill_form` 的 combobox 只支持 `<select>`（datalist 输入框报 `Element is not a <select> element`）；
  - `browser_snapshot` 的 aria ref 在 DOM 变化后失效（`Ref eNN not found`）；
  - `browser_run_code_unsafe` 的函数体在 Node 侧执行 → 相对 URL `fetch('/api/meta')` 报 `Failed to parse URL`；
  - 过滤态下找被滤掉的行 / 猜错 tbody id → `TimeoutError: locator.click`；
  - `pkill -f <pattern>` 会匹配自身 `bash -c` 命令行 → 自杀（exit 143/137）。
- 上游有成熟 Playwright best-practices skill（`currents-dev/playwright-best-practices-skill`，57 篇活动索引），SAT 没有自己的 Playwright base skill：写 SAT web e2e 或真实浏览器走查全靠临时摸索。
- operator 2027-01-03 指示：整理成一个 base skill，参考该 skill，结合当前使用经验构建 SAT playwright skill。

## What

1. 新 base skill `superagentteam-playwright`（`packages/superagentteam-skills/skills/superagentteam-playwright/SKILL.md`）：
   - 两条路径：**A. Playwright MCP 真实浏览器走查**（验收 / live 复验 / 设计稿与证据截图）与 **B. 写 / 改 Playwright e2e 测试**（SAT web e2e 或外部项目）。
   - SAT 硬事实：MCP 允许根（thread projectPath + `.playwright-mcp`）、隔离验收 clone 的截图路径、`publish_image` 拒 `.playwright-mcp`、隔离端口、完整旅程 + 截图证据要求。
   - 真实踩坑表（五期 6 个 playwright 失败 + `pkill -f` 自杀的根因 → 正确做法）。
   - e2e：SAT harness 接线（`packages/superagentteam-web/e2e/` + `e2e/harness/stack.mjs` seed + `playwright.config.ts`），以及从上游 skill 精选的通用规则（locator 优先级、web-first assertions / auto-wait、禁用 `waitForTimeout` 同步、等待策略、独立 test、语义断言、trace / screenshot、flaky 分类）。
   - 上游参考索引 `refs/upstream-best-practices.md`（按活动列出上游主题 + 何时去读）。
2. manifest 注册：`superagentteam-playwright`（`layer: base`、`sops: []`、`load: always`、`category: dev`）。
3. `superagentteam-acceptance` skill 的 Playwright 句补交叉引用（`superagentteam-playwright`）。
4. 测试 / 文档：catalog 测试 40 → 41（base 19 → 20）；`packages/superagentteam-skills/README.md` 计数同步；feature doc + BACKLOG + docs/README。

## Acceptance Criteria

- [x] AC-1：`superagentteam-playwright` 作为 base skill 进 catalog（`layer: base` / `sops: []` / `load: always`），`loadCuratedCatalog` 0 diagnostics，catalog 41 skills（20 base / 21 SOP）。
- [x] AC-2：SKILL.md 同时覆盖 Playwright MCP 走查（含五期 6 个 playwright 坑 + 允许根 / 证据路径）与 e2e 测试最佳实践（上游精选 + SAT harness 接线）。
- [x] AC-3：`superagentteam-acceptance` 交叉引用；`packages/superagentteam-skills/README.md` 计数同步。
- [x] AC-4：skills 测试 + `npm run check` + `build:offline` 绿；非作者 review。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — 纯 skill / 文档改动，无 runtime 行为改动
- U: n/a — 无 Hub UI 改动
- P: n/a — 无外部 provider 调用

## Dependencies

- F119 skill catalog / base layering；F126 外部项目 stage skills；F144 MCP surface（Playwright MCP）；F147 前端交付证据（验收截图）；F149 / F151 的 Playwright 实测经验。

## Risk

- 行为面：skill 文本只影响 worker 提示上下文；不改 runtime 逻辑。
- 契约面：catalog 新增一个 base skill → 所有 worker 的 `skillPaths` 多一条，catalog 计数测试需同步（40 → 41）。
- 数据面 / 安全面 / 不可逆：无。

## Open Questions

- MCP 允许根是否要支持额外 roots（验收 clone 在 projectPath 外的根因）；本 feature 先在 skill 写明绕行路径，不改 MCP 配置。

## 实施记录

- `packages/superagentteam-skills/skills/superagentteam-playwright/SKILL.md`（新，base skill）：A. Playwright MCP 真实浏览器走查（SAT 硬事实 + 五期 6+1 踩坑表）；B. Playwright e2e（SAT harness 接线 + 上游精选最佳实践）+ `refs/upstream-best-practices.md`（currents-dev 57 篇活动索引，路由用）。
- `packages/superagentteam-skills/manifest.yaml`：新增 `superagentteam-playwright`（`category: dev`、`layer: base`、`sops: []`、`load: always`、`next: superagentteam-acceptance`）。
- `packages/superagentteam-skills/test/catalog.test.ts`：40 → 41 skills（base 19 → 20）；`packages/superagentteam-daemon/test/f119-skill-layering.test.ts`：40 → 41、19 → 20（4 处）+ unbound `baseSkillIds` 含 `superagentteam-playwright` 断言（CI 首轮抓回的漏改，`cc6b2ba47` 修复）。
- `superagentteam-acceptance` / `superagentteam-console-dev` skill 交叉引用 `superagentteam-playwright`。
- `packages/superagentteam-skills/README.md` 计数同步（base 枚举改指 `manifest.yaml`）；`docs/architecture/0022-sop-platform.md` 当前计数快照 40 → 41（20 base + 21 SOP）；BACKLOG F152 + docs/README。

## 验证记录

- `npm test --workspace @superagentteam-skills`：2 files / 18 tests ✓（catalog 0 diagnostics，41 skills / 20 base / 21 SOP）。
- `check:sop-definitions` ✓（56 rules）；`check:sop-doc-sync` ✓（41 catalog skills）；`check:prompt-assets` ✓；`check:doc-index` ✓（162 feature docs / 152 BACKLOG rows）。
- daemon 全量：**202 files / 1327 passed / 5 skipped** ✓（含 `f119-skill-layering.test.ts` 3/3）。
- `NODE_ENV=development npm run build:offline` ✓；`NODE_ENV=development npm run check` ✓（biome 顺手改的 6 个无关文件已恢复，未入 commit）。
- PR CI run `53327383478` 8/8 绿（tests 2m43s / verify / e2e-browser / mcp-conformance / supply-chain / build-check-test 等）；post-merge CI run `53327842980` success。
- runtime 部署：boot **397**（rev `87661e240`），health ready / write path ok；live 读 runtime catalog：`skills=41 base=20 diagnostics=0`，`superagentteam-playwright` = base / load always / 10 triggers。

## Round 2（2027-01-03）— 吸收上游并适配 SAT

**Source**：operator 2027-01-03 反馈：「这个 skill 写得太敷衍，为什么直接贴了一个上游的路由——那个开源项目的不一定适合；你要吸收、适配，不一定要所有文件」。

**问题**：round 1 的 `refs/upstream-best-practices.md` 只是 currents-dev 57 篇的上游文件路由索引（指向外部仓库），SKILL.md 只精选了几条；没有把上游内容真正吸收改写成 SAT 自己的东西。

**What**：

1. **删除** `refs/upstream-best-practices.md`（纯路由表）；不再让读者去外部仓库按表格找文件。
2. **SKILL.md 重写**（100 行）：新增「先选对测试层」「Mock 只 mock 外部边界」「Locator 与断言两条铁律」「让它可维护（结构 / 复用 / 配置）」「调试与 flaky」，全部改成 SAT 场景的规则（SAT harness / 端口 / 真栈 / `stack.mjs` seed；E2E vs vitest vs daemon 分层；`getByRole`…；web-first assertions；禁用 `waitForTimeout` 同步；POM vs fixture vs helper）。
3. **新增 4 篇 SAT 适配版 refs**（吸收上游内容并改写，非链接索引）：
   - `refs/locators-assertions.md`（locator 优先级 / filter chaining / shadow DOM / web-first assertions / 等待策略 / 反模式 / 超时表）
   - `refs/e2e-structure-fixtures.md`（SAT e2e 目录 / 复用三选一 + 反模式 / fixtures 与 hooks / 数据工厂 / 配置速查 / 标签注解）
   - `refs/debugging-flaky.md`（调试工具 / flaky 分类决策树与修法 / console error / 错误与离线模拟）
   - `refs/network-visual-a11y-forms.md`（route / mock / HAR / GraphQL / 视觉回归 / a11y / 表单 / API 测试）
4. `refs/UPSTREAM-LICENSE.md`：MIT 署名 + 许可原文（改编来源：currents-dev/playwright-best-practices-skill，© 2026 Currents Software Inc.）；上游只作为署名来源，不再作为阅读依赖。
5. 保留 round 1 被认可的 SAT 硬事实（允许根 / `.playwright-mcp` / 五期踩坑表）与 e2e harness 接线。

**验收**：skills catalog 仍 41 skills（20 base / 21 SOP）0 diagnostics；skills 测试 18 ✓；`check:sop-doc-sync`（41 skills）/ `check:doc-index` ✓；`build:offline` ✓；`npm run check` ✓；非作者 review。

**落地**：PR #716 merged `14cc86030`（reviewed exact HEAD `02fcac5ce`，砚砚 approve，P1/P2 零）；PR CI run `53330981856` 8/8 绿（tests 4m3s / verify / e2e-browser 3m13s / build-check-test 等）、post-merge CI run `53331556801` success；runtime 部署 `14cc86030`（boot 400，health ready / write path ok）；live 读 runtime：catalog 41 skills / 20 base / 0 diagnostics，`superagentteam-playwright` SKILL.md 7029 bytes（含「先选对测试层」「Mock 只 mock 外部边界」），`refs/upstream-best-practices.md` 已消失，refs = 4 篇 SAT 适配版 + `UPSTREAM-LICENSE.md`。
