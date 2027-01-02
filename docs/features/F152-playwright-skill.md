---
feature_ids: [superagentteam/F152]
related_features: [superagentteam/F119, superagentteam/F126, superagentteam/F144, superagentteam/F147, superagentteam/F149, superagentteam/F151]
topics: [skill, playwright, e2e, browser-verification, base-skill]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-03
source_decision: "operator 2027-01-03：把 Playwright 使用经验整理成一个 base skill；参考 https://github.com/currents-dev/playwright-best-practices-skill，结合当前使用经验，构建一个 SAT playwright skill。"
---

# F152: SAT Playwright skill — 真实浏览器走查 + e2e 测试最佳实践（base skill）

> **Status: spec（实现中）。**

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

- [ ] AC-1：`superagentteam-playwright` 作为 base skill 进 catalog（`layer: base` / `sops: []` / `load: always`），`loadCuratedCatalog` 0 diagnostics，catalog 41 skills（20 base / 21 SOP）。
- [ ] AC-2：SKILL.md 同时覆盖 Playwright MCP 走查（含五期 6 个 playwright 坑 + 允许根 / 证据路径）与 e2e 测试最佳实践（上游精选 + SAT harness 接线）。
- [ ] AC-3：`superagentteam-acceptance` 交叉引用；`packages/superagentteam-skills/README.md` 计数同步。
- [ ] AC-4：skills 测试 + `npm run check` + `build:offline` 绿；非作者 review。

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
