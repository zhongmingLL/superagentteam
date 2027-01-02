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
- `e2e/playwright.config.ts`：`webServer` 启动 `e2e/harness/stack.mjs`（临时 dataDir + 真 daemon + preview web），默认 `web 3007 / daemon 3016 / sse 3099`（可用 `SUPERAGENTTEAM_E2E_*_PORT` 覆盖）；`screenshot: only-on-failure`、`trace: retain-on-failure`；`workers: 1`。
- 加数据：在 `stack.mjs` 里加 `seedXxxThread(thread)`（`insertMessage()` 直接写 SQLite：`extra.rich` / `extra.attachments` / `lifecycle`），主流程 `jsonCli(["thread","create",…])` 后调用；附件用 `writeFixtureAttachment(thread, name, bytes)`。
- 跑：worktree 里先 `NODE_ENV=development npm run build:offline`（preview 用 `dist`；缺 `coding-agent/dist/cli.js` 时真实 worker 类测试会超时）；再 `cd packages/superagentteam-web && npx playwright test --config e2e/playwright.config.ts e2e/tests/<spec>.ts`。
- 真实栈 e2e = 浏览器 + 真 daemon + 真 SQLite；不要 mock 掉被测链路。

### 通用最佳实践（从上游 Playwright best-practices skill 精选）

- **Locator 优先级**：`getByRole` → `getByLabel` / `getByPlaceholder` → `getByText` → `getByTestId` → CSS / XPath 最后。`getByRole("button", { name: "保存" })` 胜过 `#btn`。
- **Web-first assertions + 自动等待**：`await expect(locator).toBeVisible() / toHaveText() / toHaveCount() / toHaveAttribute()`；action 已自动等 attached / visible / stable / enabled。
- **禁止 `waitForTimeout` 当同步手段**：等 URL 用 `waitForURL`，等网络用 `waitForResponse` / `waitForRequest`，等条件用 `expect.poll` / `expect(...).toPass()`。
- **每个 test 自足**：自建数据，不依赖上一个 test 的顺序 / 状态；并行下不互踩数据。
- **断言用户可见语义**（role / label / 文本 / aria-pressed / URL / 计数），少断言颜色、内部 class、私有字段。
- **flaky 先分类**（时序 / 数据 / 并行泄漏 / 环境），读 trace 定位；不要用固定 sleep 或重试掩盖。
- **失败留证据**：trace / screenshot（SAT config 已配 only-on-failure）。

### 上游参考（需要深挖时）

[refs/upstream-best-practices.md](refs/upstream-best-practices.md) 是 currents-dev/playwright-best-practices-skill 的活动索引（57 篇）：POM、fixtures、clock mocking、视觉回归、a11y、security、websocket、multi-user、CI sharding 等，遇到对应主题再读。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 在验收 clone（projectPath 外）直接截图 | 先写 `.playwright-mcp/` 再拷贝 |
| 把 `.playwright-mcp/...` 直接 `publish_image` | 先拷到 workspace 正常目录 |
| 用 `browser_fill_form` 填 datalist 输入框 | 用 `browser_type` |
| `browser_run_code_unsafe` 里 Node 侧 `fetch('/api/...')` | 绝对 URL 或 `page.evaluate` |
| 过滤态 / 弹层没退就去点别的行 | 先重置状态，看 snapshot |
| e2e 用 `waitForTimeout(1000)` 碰运气 | web-first assertions / `waitForResponse` |
| 断言内部 class / 颜色当唯一结果 | 断言可见语义 |
| 用 `pkill -f` 停本地服务 | PID / `lsof -ti:PORT` |
