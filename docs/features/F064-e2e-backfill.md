---
feature_ids: [superagentteam/F064]
related_features: [superagentteam/F037, superagentteam/F050, superagentteam/F052, superagentteam/F053, superagentteam/F054, superagentteam/F055, superagentteam/F056, superagentteam/F057, superagentteam/F058, superagentteam/F059, superagentteam/F060, superagentteam/F061, superagentteam/F062]
title: "F064: E2E backfill — 给已交付的 U 层 feature 补真实浏览器 E2E"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-30
architecture_cell: "verification-harness"
map_delta: "none"
source_decision: "operator 2026-11-29: 之前开发哪些 feature 需要补 E2E 测试，集中补做下"
---

# F064: E2E backfill

## Why

F044–F051 有显式 `AC-E2E`，但 F052–F060 的 feature doc 没有这一行；它们的
浏览器证据主要是人工 Playwright MCP + 截图，没有可重复的真实浏览器回归。
F060 的“功能 E2E 全绿、流式期间整页卡死”就是该缺口的后果。F061 已给新
feature 加了门禁，F064 负责把历史 U 层缺口集中补齐。

## 决策记录

- 2026-11-29 operator 批准 Playwright devDependency 与 CI 浏览器安装预算。
- `@playwright/test@1.65.1` 放在 `packages/superagentteam-web` devDependencies；
  harness 与用例位于 `packages/superagentteam-web/e2e/`。
- CI 新增 `e2e-browser` job，只在 `superagentteam`/`upstream` 变更时运行；
  使用 `mkdtemp` data dir + 隔离 `3007/3016`，不读写 `3005/3014`。

## 审计结果

| Feature | U 层 | 现有证据 | 缺口 | 优先级 |
|---|---|---|---|---|
| F052 Markdown | 必须 | web unit + 人工浏览器 | GFM/表格/代码/折叠/mention 真实浏览器断言 | P1 |
| F053 Queue steer | 必须 | fullstack + web unit + 人工浏览器 | 排队消息 + guide/interrupt 真实浏览器流 | P2 |
| F054 Sessions | 必须 | service/API + web unit + 人工浏览器 | chain/seal 面板与封存结果 | P2 |
| F055 Observability | 必须（面板） | telemetry unit/API + 人工浏览器 | spans/metrics/logs 面板与真实请求 | P2 |
| F056 Interactive block | 必须 | contract/API/fullstack/web unit + 人工浏览器 | 点击/确认/新用户消息真实浏览器 | P1 |
| F057 Workspace | 必须 | API/web unit + 人工浏览器 | tree/md/image/denylist 真实浏览器 | P1 |
| F058 Artifacts | 必须 | collector/API/web unit + 人工浏览器 | 产物 tab/筛选/跳回来源 | P1 |
| F059 Trajectory | 必须 | projection/fullstack/web unit + 人工浏览器 | 选 invocation/步骤/跳回消息 | P1 |
| F060 Live render isolation | 必须 | page-level jsdom + 人工浏览器 | 长 thread 流式期间可点击/不重解析 | P1 |
| F062 Thread cache | 必须 | jsdom + 人工 Playwright | 二次进入/F5/FAB 的仓库内自动浏览器 | P1 |
| F034–F043/F046 UI 面 | 视具体 AC | F037/F050 人工验收 | 逐项判定，不一次性全补 | P3 |
| F044/F045/F047/F048/F051 | 不强制 | B/P fullstack/live | 无需 U；保持现有 | — |

## 方案

1. **Playwright harness**：`packages/superagentteam-web/e2e/` + Playwright
   devDependency；用 `superagentteam runtime` 启动隔离 test stack（preview
   模式，3007/3016），`mkdtemp` data dir 做 seed；测试真实浏览器，不再用
   jsdom 冒充 U。
2. **F064a**：F052 Markdown + F062 thread cache/cold start/FAB。
3. **F064b**：F057 Workspace + F058 Artifacts + F059 Trajectory。
4. **F064c**：F056 Interactive block + F054 Sessions + F055 Observability。
5. **F064d**：F053 Queue steer + F060 streaming isolation；需要 mock provider /
   真实 worker 的排队与流式场景。
6. 每个 U feature 至少一条真实浏览器用例；无法自动化的写显式 waiver。

## 验收标准

- [x] AC-1：`e2e/` harness 可重复启动/清理隔离栈，不读写 3005/3014 或生产数据。
- [x] AC-2：F052/F062 真实浏览器用例通过（P1 第一批）。
- [x] AC-3：F057/F058/F059 面板用例通过。
- [x] AC-4：F056/F054/F055 用例通过。
- [x] AC-5：F053/F060 流式/队列用例通过，或有明确 waiver。
- [x] AC-6：每个 U feature 的 AC-E2E 证据路径可追溯；CI 或文档化运行命令。
  P1/P2 清单（F052/F053/F054/F055/F056/F057/F058/F059/F060/F062）已全部
  有真实浏览器证据与 `e2e-browser` CI；F034–F043/F046 的 P3 UI 面按审计表
  逐项判定，不在本轮一次性补齐的范围。

## AC-E2E

- B: required — 真实 daemon + worker（至少流式/队列场景）。
- U: required — Playwright 真实浏览器；本 feature 的目标就是补 U。
- P: n/a — 不新增模型/provider 成功路径；现有 P 证据保留。

## 非目标

- 不重写 F037/F050 已有后端矩阵；不把 jsdom 测试改标签冒充 U。
- 不在本轮补所有历史 UI feature；先 P1/P2 清单。
- 不把测试数据或密钥提交进仓库。

## 风险

- 真实浏览器 + worker 测试比 unit 慢且更易 flake；需要隔离栈、固定 seed 和
  明确的重试/超时策略。当前 harness 固定单 worker、失败保留 trace。
- Playwright 已于 2026-11-29 获 operator 批准；CI 浏览器安装成本已纳入
  `e2e-browser` job。
- 测试数据包含对话内容；fixture 必须最小化、脱敏、可重建。

## 证据

- Harness：`packages/superagentteam-web/e2e/harness/stack.mjs`
- F052：`packages/superagentteam-web/e2e/tests/f052-markdown.spec.ts`
- F053：`packages/superagentteam-web/e2e/tests/f053-queue-steer.spec.ts`
- F054：`packages/superagentteam-web/e2e/tests/f054-sessions.spec.ts`
- F055：`packages/superagentteam-web/e2e/tests/f055-observability.spec.ts`
- F056：`packages/superagentteam-web/e2e/tests/f056-interactive.spec.ts`
- F057：`packages/superagentteam-web/e2e/tests/f057-workspace.spec.ts`
- F058：`packages/superagentteam-web/e2e/tests/f058-artifacts.spec.ts`
- F059：`packages/superagentteam-web/e2e/tests/f059-trajectory.spec.ts`
- F060：`packages/superagentteam-web/e2e/tests/f060-live-stream.spec.ts`
- F062：`packages/superagentteam-web/e2e/tests/f062-thread-cache.spec.ts`
- 本地运行：`npm run e2e --workspace @superagentteam/web` → **12/12 passed**
  （F052/F053/F054/F055/F056/F057/F058/F059/F060 + F062×3）；web unit
  37 files/182 tests。
- CI：`.github/workflows/ci.yml` `e2e-browser` job。
- 报告：`docs/reports/2026-11-29-f064a-browser-e2e.md`
  `docs/reports/2026-11-29-f064b-workspace-artifacts-trajectory.md`
  `docs/reports/2026-11-30-f064c-interactive-sessions-observability.md`
  `docs/reports/2026-11-30-f064d-queue-streaming.md`

[宪宪/deepseek-flash🐾]
