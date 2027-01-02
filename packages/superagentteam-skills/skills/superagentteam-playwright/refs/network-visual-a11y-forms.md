# 网络拦截、视觉回归、无障碍、表单、API 测试（SAT 适配）

> 改编自 currents-dev/playwright-best-practices-skill（MIT，见 UPSTREAM-LICENSE.md）。

## 网络拦截 / mock

原则：**mock at the boundary**——自己的 frontend↔backend 不 mock；第三方 / 付费 / 限流 / 不稳定外部服务才 mock。

```ts
// 整条响应替换（第三方或错误态模拟）
await page.route("**/api/external/rates*", (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ rates: {} }) }),
);
// 改造真实响应（保留后端逻辑，只改一个字段）
await page.route("**/api/entries*", async (route) => {
  const response = await route.fetch();
  const json = await response.json();
  await route.fulfill({ response, json: { ...json, entries: json.entries.slice(0, 1) } });
});
// 屏蔽噪音（分析 / 字体 / 图片）
await page.route("**/*.{png,jpg}", (route) => route.abort());
```

- 拦在具体 URL + method 上；不要全局 `**/*` 全拦（会拦掉自己的资源）。
- **HAR 录制回放**（复杂第三方多步流程）：`recordHar: { path }` 录；`await page.routeFromHAR(path, { url: "**/api/ext/**" })` 回放。
- **GraphQL**：按 operationName 分支 mock（读 `request.postDataJSON()?.operationName`）再 `route.fulfill`。
- 条件 mock：CI 里 mock 不稳外部依赖，本地可真连；用 `process.env.CI` 分支（写清原因）。
- SAT e2e 真栈里：只在要模拟失败 / 外部服务时挂 `page.route`；`stack.mjs` 的 SQLite seed 是数据准备，不是 mock。

## 视觉回归

```ts
await expect(page).toHaveScreenshot("f022-default.png", {
  mask: [page.locator(".st-message-time")],   // 动态内容遮掉
  animations: "disabled",                     // 停动画
  maxDiffPixelRatio: 0.01,
});
```

- 只给**稳定页面**做截图基线（布局/设计稿）；动画、时间戳、随机数据、字体差异都会让截图抖。
- mask 动态区域 + `animations: "disabled"`；阈值 `maxDiffPixelRatio` 按项目定，不放开到失去意义。
- CI 与本地渲染要一致（同一浏览器版本 / 字体）；基线更新要随改动显式提交。
- SAT e2e 现有 screenshot 是 `only-on-failure` 的失败留证；`toHaveScreenshot` 是另一回事（断言基线）。

## 无障碍（a11y）

```ts
import AxeBuilder from "@axe-core/playwright";
const results = await new AxeBuilder({ page }).include("main").analyze();
expect(results.violations).toEqual([]);
```

- 键盘可达：`await page.keyboard.press("Tab")` 后 `await expect(target).toBeFocused()`；Enter / Space 触发按钮。
- 角色与可访问名合规（`getByRole` 能命中也说明 a11y 树基本正确）。
- 需要时按组件 / 页面范围扫（`.include(...)` / `.withTags([...])`），避免整页噪音淹没真问题。

## 表单

- autocomplete / datalist / typeahead：`fill` → `await expect(page.getByRole("option", { name: "餐饮" })).toBeVisible()` → 点击选项 → 断言输入值。
- datalist 的 `<input list=…>` 不是 `<select>`（Playwright MCP 的 `browser_fill_form` combobox 也点不动它 → 用 `browser_type` / `fill`）。
- 动态字段（条件显示）：先 `expect(field).toBeVisible()` 再填；不要盲填隐藏字段。
- 多步 wizard：每步断言当前步可见 + 上一步已收；回退保留状态要显式验证。
- 提交等响应：`const res = page.waitForResponse("**/api/..."); await click(); await res;` 再断言结果 / 错误提示。

## API 测试（`request` fixture）

```ts
test("PATCH 部分更新 + 冲突", async ({ request }) => {
  const res = await request.patch("/api/entries", { data: { index: 0, amount: "46" } });
  expect(res.status()).toBe(200);
  expect((await res.json()).entry.amount).toBe(46);
});
```

- 用 `APIRequestContext`（`request` / `APIRequestFactory`）做 CRUD、响应断言（status / headers / JSON 结构）。
- 独立 API project：`baseURL` 指向 API；不需要浏览器。
- 给 E2E 造数据优先用 API（或 SAT 的 `stack.mjs` seed），不要 UI 点出来。
- 错误响应也要测：400 / 404 / 409 / 422 的 `error.code` 与 message（契约面）。
