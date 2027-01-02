---
name: superagentteam-playwright
description: 用 Playwright 做真实浏览器走查（MCP 走查 / 截图证据）或写、修 Playwright e2e 测试时使用；含 SAT 的 MCP 允许根、证据落盘路径、e2e harness 接线与真实踩过的坑。
triggers: ["Playwright", "playwright", "Playwright MCP", "browser_navigate", "browser_take_screenshot", "e2e", "浏览器验证", "真实浏览器", "验收截图", "flaky test"]
---

# Playwright — SAT 真实浏览器走查 + e2e 测试

两条路径，先选对：

- **A. 真实浏览器走查（Playwright MCP）**：验收、live 复验、设计稿 / 证据截图——用浏览器打开真实页面，走关键交互、截图留证。
- **B. 写 / 改 Playwright e2e 测试**：在 `packages/superagentteam-web/e2e/` 或外部项目里写 `@playwright/test` spec。

不用于：jsdom 组件 / 单元测试（→ `superagentteam-tdd`）、纯 curl 的契约验证。

## A. Playwright MCP 真实浏览器走查

### SAT 硬事实（先看，别试错）

- MCP 配置在 runtime data dir 的 `mcp.json`（`playwright-mcp --headless --isolated …`，`exposure: deferred`）→ 用前先 `tool_search` 加载工具（`browser_navigate` / `browser_snapshot` / `browser_take_screenshot` / `browser_click` / `browser_type` / `browser_fill_form` / `browser_run_code_unsafe` …）。
- **文件允许根 = 该 thread 的 projectPath + `<projectPath>/.playwright-mcp`**：worker 的 cwd 就是 projectPath，MCP roots 也来自它（`mcp.json` 没配 `cwd` 时 server cwd 同 projectPath）。
- **隔离验收 clone 在 projectPath 之外**（如 `X-accept-fNNN`）：`browser_take_screenshot` 直接写 clone 的 `docs/evidence/...` 会被 `File access denied … outside allowed roots` 拒。做法：截图先写 `<projectPath>/.playwright-mcp/<feature>/x.png`，再用 bash `cp` 到验收 clone 的证据目录。
- **`superagentteam_publish_image` 拒收 `.playwright-mcp` 路径段**（`workspace_path_denied: path contains a denied segment`）：截图先拷到 workspace 正常路径（如 `docs/evidence/...`）再 `publish_image`。
- 验收用独立实例与端口（如 `3121`）；不碰 SAT runtime `3005/3014`、Alpha `3007/3016`、其他工位端口。
- 走查走完整旅程：**入口 → 关键操作 → 结果 → 重进**，每段留截图（默认态 / 关键交互 / 结果 / 窄屏 390）。只点通局部按钮不算。

### 真实踩过的坑（五期验收 6 次 playwright 失败）

| 现象 / 报错 | 根因 | 正确做法 |
|---|---|---|
| `File access denied … outside allowed roots` | 写到 projectPath 之外的验收 clone | 先写 `<projectPath>/.playwright-mcp/…` 再 `cp` 进 clone 证据目录 |
| `browser_fill_form` → `Element is not a <select> element` | 目标是 `<input list=…>` datalist / 普通输入框，不是 `<select>` | combobox 只用于 `<select>`；输入框用 `browser_type`（或 `browser_run_code_unsafe` 里 `fill()`） |
| `browser_snapshot(target=eNN)` → `Ref eNN not found in the current page snapshot` | 点击 / 编辑 / 提交后 DOM 变了，旧 aria ref 失效 | 重新 `browser_snapshot` 拿新 ref 再操作 |
| `browser_run_code_unsafe` → `TypeError: Failed to parse URL from /api/...` | 回调体跑在 Node 侧，相对 URL 没有 base | 用绝对 URL（`http://127.0.0.1:<port>/...`）；浏览器内取数写进 `page.evaluate(() => fetch(...))` |
| `TimeoutError: locator.click`（30s 等不到行） | 页面还在过滤态 / 弹层 / 别的 tab；或 selector 猜错（真实 tbody 是 `#entries-body`，不是 `#entries-table`） | 先看当前 URL / snapshot 确认状态并重置过滤；优先 `getByRole`，别猜 id |
| console 有 `favicon.ico 404` | 已知噪音（F020），不是回归 | 只看影响断言 / 关键路径的 console error |
| `pkill -f "<pattern>"` → exit 143/137 | pattern 匹配到自己的 `bash -c` 命令行 → 自杀 | 记 PID（`$!`）或用 `lsof -ti:PORT` / 排除自身的 pattern 停进程 |

## B. 写 / 改 Playwright e2e 测试

### SAT web e2e 接线（写之前先对齐）

- 位置：`packages/superagentteam-web/e2e/tests/<feature>.spec.ts`。
- `e2e/playwright.config.ts`：`webServer` 启动 `e2e/harness/stack.mjs`（临时 dataDir + 真 daemon + preview web），默认 `web 3007 / daemon 3016 / sse 3099`（可用 `SUPERAGENTTEAM_E2E_*_PORT` 覆盖）；`screenshot: only-on-failure`、`trace: retain-on-failure`；`workers: 1`；timeout 45s / expect 10s。
- 加数据：在 `stack.mjs` 里加 `seedXxxThread(thread)`（`insertMessage()` 直接写 SQLite：`extra.rich` / `extra.attachments` / `lifecycle`），主流程 `jsonCli(["thread","create",…])` 后调用；附件用 `writeFixtureAttachment(thread, name, bytes)`。
- 跑：worktree 里先 `NODE_ENV=development npm run build:offline`（preview 用 `dist`；缺 `coding-agent/dist/cli.js` 时真实 worker 类测试会超时）；再 `cd packages/superagentteam-web && npx playwright test --config e2e/playwright.config.ts e2e/tests/<spec>.ts`。

### 先选对测试层，再动手

| 你要验的东西 | 用哪层 | 为什么 |
|---|---|---|
| 跨页 / 多步真实旅程、路由与持久化、真实浏览器交互（点击交互块 → 用户消息…） | **E2E（Playwright）** | 只有整条链路能证明 |
| 校验规则、错误文案、状态分支、渲染细节 | **vitest + testing-library**（`packages/superagentteam-web/test/`） | 快、稳，不起浏览器 |
| 数据完整性、状态码与错误形状、契约 | **daemon 测试 / curl**（`packages/superagentteam-daemon/test/`） | 直接在 API 层验 |

- 每个 E2E 只测**一条关键路径**（一个功能 5 分钟巨型 E2E 最难定位）；分步用 `test.step()`。
- E2E 别拿来测每条校验规则（一条规则 30s 浏览器测试 vs API 层 200ms）。
- **数据准备走 seed / API，不走 UI**：SAT 用 `stack.mjs` 直接 seed SQLite；外部项目用 API 建数据，再测真实流程。
- 别把同一断言在 API / 组件 / E2E 三层重复维护——每层只测它独有的东西。

### Mock 只 mock 外部边界

- **SAT 自己的 frontend ↔ daemon ↔ SQLite 链路不 mock**：harness 跑的就是真 daemon + 真 SQLite，数据用 seed 准备。
- 该 mock 的是第三方 / 付费 / 限流 / 不稳定外部服务（支付、邮件、OAuth、地图、分析…）；用 `page.route()` 拦截或 HAR 回放（见 `refs/network-visual-a11y-forms.md`）。
- 要模拟 500 / 超时 / 断网：`page.route()` 改单条请求或 `route.abort()`、`context.setOffline(true)`——不要因此 mock 掉整个后端。

### Locator 与断言（两条铁律）

- **Locator 优先级**：`getByRole` → `getByLabel` / `getByPlaceholder` → `getByText` → `getByTestId` → CSS / XPath 最后。按用户看得见的角色与可访问名找（`getByRole("button", { name: "保存修改" })`），别猜 id、别用 nth-child。
- **Web-first assertions + 自动等待**：`await expect(locator).toBeVisible() / toHaveText() / toHaveCount() / toHaveAttribute() / toBeDisabled()`；action 自动等 attached / visible / stable / enabled。
- **禁止 `waitForTimeout` 当同步**：等 URL 用 `waitForURL`；等网络用 `waitForResponse` / `waitForRequest`；等条件用 `expect.poll` / `expect(...).toPass()`。
- **断言用户可见语义**（role / label / 文本 / aria-pressed / URL / 计数），少断言颜色、内部 class、私有字段。
- 细节（filter / chaining、动态内容、软断言、超时）见 [refs/locators-assertions.md](refs/locators-assertions.md)。

### 让它可维护（结构 / 复用 / 配置）

- 复用三选一：**Page Object**（同页 5+ 交互且 3+ 文件复用）、**Custom Fixture**（有 setup + teardown 的资源：登录态、测试用户、数据）、**Helper**（无副作用纯函数）。不确定先从 helper 开始。
- 反模式：page object 管资源生命周期（建/删用户应在 fixture）；只有 locator 没有意图方法的 POM；一个 fixture 干所有事；helper 里放模块级可变状态（并行泄漏）；为一行操作过度抽象。
- Fixtures：`test.extend`；默认 test-scope 每 test 新；贵资源用 `{ scope: "worker" }`；并行隔离用 `testInfo.workerIndex` 生成唯一数据。
- 配置：不要为个别慢测拉大全局 timeout——先查等待策略；timeout / expect / webServer 的选择表见 [refs/e2e-structure-fixtures.md](refs/e2e-structure-fixtures.md)。
- 标签与注解：`{ tag: "@smoke" }` + `--grep @smoke`；`test.skip` / `test.fixme` / `test.slow`；`test.step()` 分段——见 [refs/e2e-structure-fixtures.md](refs/e2e-structure-fixtures.md)。

### 调试与 flaky

- 失败先看 trace / screenshot（config 已 only-on-failure）；本地复现：`npx playwright test --debug` / `--headed` / `--ui`；`npx playwright show-trace`。
- **flaky 先分类**：本地也挂 → 时序（查等待/断言）；仅 CI → 环境差异；仅多 worker → 数据/并行隔离；仅特定顺序 → 状态泄漏；随机 → 外部依赖。**不要用固定 sleep / 重试掩盖 flaky。**
- console error：已知噪音（如 `favicon.ico 404`）别当回归；只看影响断言与关键路径的 error。
- 细节（trace viewer、flaky 修法、console 捕获、错误 / 离线模拟）见 [refs/debugging-flaky.md](refs/debugging-flaky.md)。

### 其他按需主题（[refs/network-visual-a11y-forms.md](refs/network-visual-a11y-forms.md)）

- 网络拦截 / mock / HAR 回放；
- 视觉回归（`toHaveScreenshot` + mask 动态内容 + 停动画 + 阈值）；
- 无障碍（`@axe-core/playwright` + 键盘导航）；
- 表单（autocomplete / datalist、动态字段、多步 wizard、提交等响应）；
- API 测试（`request` fixture 做 CRUD / 响应断言 / 用 API seed 数据）。

---

部分 e2e 实践改编自 [currents-dev/playwright-best-practices-skill](https://github.com/currents-dev/playwright-best-practices-skill)（MIT，© 2026 Currents Software Inc.），已按 SAT 场景重写与裁剪；许可与署名原文见 [refs/UPSTREAM-LICENSE.md](refs/UPSTREAM-LICENSE.md)。
