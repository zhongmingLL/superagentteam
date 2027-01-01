---
feature_ids: [superagentteam/F147]
related_features: [superagentteam/F056, superagentteam/F089, superagentteam/F092, superagentteam/F121, superagentteam/F142, superagentteam/F144, superagentteam/F146]
topics: [sop, frontend, design-mockup, playwright, acceptance, evidence]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
source_decision: "operator 2027-01-01（17:29 UTC）3 task 第 2 条：Playwright MCP 已加载，涉及前端 → 架构 agent 必须基于 HTML 给出设计稿（截图呈现）交 operator review；验收 agent 必须端到端体验，截图或录屏呈现给 operator。"
---

# F147: 前端交付证据 — HTML 设计稿截图 review + 验收端到端体验（截图 / 录屏）

> **Status: implemented — PR #692 merged `bd9bc298e`（reviewed exact HEAD `ef83ef823`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53175838980` 7/7 绿、post-merge CI run `53176889536` success；runtime 部署 `bd9bc298e`（boot 386，health ready，SOP 0.18.0 生效）。**

## Why

- operator 2027-01-01（17:29 UTC）第 2 条要求：Playwright MCP 已加载，**所有涉及前端的架构 agent 必须基于 HTML 给出设计稿（截图呈现），交 operator review；验收 agent 必须端到端体验，截图或录屏呈现给 operator**。
- 现状缺口：SOP / skill 里前端设计检查与验收只停留在「展示主旅程 / 默认态 / 窄屏态」「记录可复核证据」的文字层，没有硬性要求 HTML 设计稿 + 截图、端到端体验 + 截图 / 录屏；`console-dev` / `plain-language` 甚至写着「浏览器预览不在 skill surface」，与 Playwright MCP 已加载的运行时事实矛盾（F144 已装 Playwright MCP）。
- 参考 Clowder AI F096 / F322 的交互证据做法（截图 / 可交互呈现作为 review 输入），在 SAT 侧由 Playwright MCP 承载（F144 Phase 1）。

## What

1. SOP 定义（`sop-definitions/develop-sop.yaml` 0.17.0 → 0.18.0）：
   - kickoff 硬规则 `kickoff-frontend-html-design-mockup`（blocker / manual_only）：涉及前端 UI/UX 的 feature，architect 在 design_gate 前必须基于 HTML 给出设计稿（可运行原型），用 Playwright MCP 渲染并截图（主旅程 / 默认态 / 窄屏态）呈交 operator review；不能用纯文字 / 字段表 / 抽象 wireframe 代替；operator review 通过前不实现。
   - completion 硬规则 `completion-acceptance-frontend-e2e-evidence`（blocker / manual_only）：涉及前端 / 用户可见 UI 的验收，acceptor 必须端到端体验（Playwright MCP 打开真实页面走关键交互），并截图或录屏呈现给 operator；不能只凭代码、单测或局部截图宣称通过。
2. 角色基础 prompt（`assets/sop-assets/develop-sop/workflow-triggers.yaml`）：
   - architect：涉及前端 UI/UX 时 design_gate 前基于 HTML 出设计稿 + Playwright MCP 截图（主旅程 / 默认态 / 窄屏态）交 operator review；通过前不实现。
   - acceptor：涉及前端 / 用户可见 UI 时端到端体验（Playwright MCP）+ 截图或录屏呈现 operator；不能只凭代码 / 单测 / 局部截图宣称通过。
3. Skills 同步：
   - `superagentteam-feat-lifecycle`：Design Gate 前端行改为 HTML 设计稿 + Playwright MCP 截图；新增 design_gate 证据 bullet。
   - `superagentteam-console-dev`：删掉过时的「浏览器预览不在 skill surface」，改为 Playwright MCP 已加载（设计稿 + 验收证据）。
   - `superagentteam-acceptance`：前端 / 用户可见 UI 必须端到端体验 + 截图 / 录屏呈现 operator。
   - `superagentteam-plain-language`：删掉「浏览器预览不在 v1 skill surface」，改为 Playwright MCP 打开并截图 / 录屏。
4. 测试同步：`f121-sop-rule-eval.test.ts`（55 rules：54 manual_only + 1 command_pattern，0.18.0）、`f089-sop-turn-plan.test.ts` / `f107-workflow-board.test.ts`（0.18.0）、`scripts/superagentteam/sop-definitions.test.mjs`；`gen:sop-definitions` 重生成。

## Acceptance Criteria

- [ ] AC-1：`develop-sop.yaml` 0.18.0 含 `kickoff-frontend-html-design-mockup` 与 `completion-acceptance-frontend-e2e-evidence`（均 blocker / manual_only）；`gen:sop-definitions` 生成文件更新；`check:sop-definitions` / `check:sop-doc-sync` 绿。
- [ ] AC-2：architect / acceptor base_prompt 同步（HTML 设计稿 + 截图；端到端 + 截图 / 录屏）。
- [ ] AC-3：`feat-lifecycle` / `console-dev` / `acceptance` / `plain-language` 四个 skill 同步，删除与 Playwright MCP 已加载矛盾的过时表述。
- [ ] AC-4：f121 rule 评估（55 rules：54 manual_only + 1 command_pattern）、f089 turn plan（0.18.0）、f107 workflow board（0.18.0）、sop-definitions 脚本测试更新并全绿。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f121-sop-rule-eval.test.ts` — SOP 定义编译 / 规则评估（55 rules、0.18.0）
- U: n/a — 无 Hub 界面改动；纯 SOP 规则 / skill 文案 / 角色 prompt 变更
- P: n/a — 前端的 HTML 设计稿截图 review 与验收端到端截图 / 录屏由 Task 3 SuperFinaceTeam 开发需求题实测验证

## Dependencies

- F089/F092 SOP 定义与 skill 装配；F121 SOP rule eval；F142 SOP contract task。
- F144 Phase 1：Playwright MCP（运行时能力，非代码依赖；SOP / skill 只引用工具面）。

## Risk

- 行为面：SOP 规则 + skill 文案 + 角色 base_prompt（行为约束，无代码路径改动）；规则为 manual_only，由 operator / reviewer 在 gate 时人工核对。
- 契约面：`develop-sop` 0.17.0 → 0.18.0（旧 binding 钉版本仍可读，drift warning 预期）；generated type 更新，需 PR body 带 `E2E-B` 声明（E2E trigger guard）。
- 数据面 / 安全面 / 不可逆：无。

## Open Questions

- 无（operator 指示明确：HTML 设计稿截图交 operator review；验收端到端体验 + 截图 / 录屏）。
