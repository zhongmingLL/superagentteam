# Locator、断言与等待

> SAT 适配版：示例按 `@playwright/test` 写；SAT e2e 用 `packages/superagentteam-web/e2e/` 的真实栈。
> 改编自 currents-dev/playwright-best-practices-skill（MIT，见 UPSTREAM-LICENSE.md）。

## Locator 优先级

1. **Role（最稳）**：`getByRole`——按用户 / 无障碍树看见的角色找
2. **Label / Placeholder**：`getByLabel`、`getByPlaceholder`
3. **Text**：`getByText`、`getByTitle`
4. **Test ID**：`getByTestId`（没有语义定位时才用）
5. **CSS / XPath（最后手段）**：`locator("css=...")`

```ts
page.getByRole("button", { name: "保存修改" });
page.getByRole("button", { name: /确认选择/ });      // 正则匹配可访问名
page.getByRole("heading", { name: "F021 Q1 拍板" });
page.getByRole("dialog", { name: "图片预览" });
page.getByLabel("自定义输入");
page.getByRole("row").filter({ hasText: "餐饮" });    // 按文本过滤行
```

- 可访问名 = 元素的 role + name（`aria-label` / 文本 / label）；不要靠 `#id` 或 `nth-child`，DOM 一改就碎。
- **filter / chaining**：`.filter({ hasText })`、`.filter({ has: locator })`、`.first()` / `.nth(i)`；先在容器里 `getByRole("region", …)` 再找里面的控件，避免全局撞名。
- **Shadow DOM**：Playwright locator 默认穿透 open shadow root；**iframe** 用 `page.frameLocator("iframe").getByRole(...)`。
- **动态内容**：不要 `waitForTimeout`；直接 `await expect(locator).toHaveCount(3)` 或等状态从旧值变新值。

## Web-first assertions（自动重试直到超时）

```ts
await expect(locator).toBeVisible();        await expect(locator).toBeHidden();
await expect(locator).toBeEnabled();        await expect(locator).toBeDisabled();
await expect(locator).toHaveText("…");      await expect(locator).toContainText("…");
await expect(locator).toHaveCount(3);       await expect(locator).toHaveAttribute("aria-pressed", "true");
await expect(locator).toHaveValue("…");     await expect(locator).toBeChecked();
await expect(locator).toBeFocused();
await expect(page).toHaveURL(/\/thread\//);
await expect(page).toHaveTitle("账目汇总面板");
```

- Web-first assertions 会**自动重试**；`expect(await locator.textContent()).toBe(...)` 这种通用断言不会重试，会 flaky。
- **软断言**：`expect.soft(...)` 失败后继续跑完，适合长旅程一次收集多个问题；末尾仍会判失败。
- 自定义轮询：`await expect.poll(async () => …).toBe(…);` / `await expect(async () => { … }).toPass();`

## 等待策略（自动等待优先）

- **Auto-wait**：`click()` / `fill()` / `check()` 等 action 自动等 attached、visible、stable、enabled。
- **等 URL**：`await page.waitForURL(/dashboard/);`——或者先拿 promise 再动作：
  ```ts
  const nav = page.waitForURL("**/dashboard");
  await page.getByRole("link", { name: "进入" }).click();
  await nav;
  ```
- **等网络**：`const res = page.waitForResponse(r => r.url().includes("/api/messages") && r.status() === 202); await button.click(); await res;`
- **等请求**：`page.waitForRequest("**/api/...")`；等加载完 `page.waitForLoadState("networkidle")`（少用，优先具体响应 / 元素状态）。
- **等元素状态**：`locator.waitFor({ state: "visible" | "hidden" | "attached" | "detached" })`。

## 反模式（真实踩过）

| 反模式 | 问题 | 换成 |
|---|---|---|
| `await page.waitForTimeout(1000)` | 慢、碰运气、flaky | web-first assertion / `waitForResponse` / `expect.poll` |
| `expect(await el.isVisible()).toBe(true)` | 不重试 | `await expect(el).toBeVisible()` |
| 手写 `for (…) { try … }` 重试 | 掩盖根因 | `expect.poll` / `toPass()` |
| `#container > div:nth-child(2) button` | DOM 一改就碎 | `getByRole` + `filter` |
| 全局把 timeout 拉到 120s | 掩盖等待问题、拖慢失败反馈 | 修等待策略；单项需要才局部调 |
| 断言颜色 / 内部 class 当唯一结果 | 与实现细节耦合 | 断言可见语义（role / 文本 / aria / URL） |

## 超时参考

| 设置 | 默认 | 建议 | 何时调 |
|---|---|---|---|
| 单 test `timeout` | 30s | 30–60s（≤120s） | 少数长旅程可局部 `test.slow()` 或 `test.setTimeout()` |
| `expect.timeout` | 5s | 5–10s | 慢渲染可设 config；不要滥用 |
| `actionTimeout` | 0（∞，受 test timeout 限制） | 10–15s | 想快速暴露卡住的 click/fill |
| `navigationTimeout` | 0 | 10–30s | 外部页面跳转慢 |

SAT e2e 当前 config：`timeout: 45_000`、`expect.timeout: 10_000`。不要为个别慢测改全局值。
