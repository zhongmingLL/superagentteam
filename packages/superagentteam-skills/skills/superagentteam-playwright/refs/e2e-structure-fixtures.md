# e2e 结构、复用与配置（SAT 适配）

> 改编自 currents-dev/playwright-best-practices-skill（MIT，见 UPSTREAM-LICENSE.md）。
> 按 SAT 的 e2e 目录 / harness / 真实栈改写。

## 目录与结构

SAT web e2e：

```
packages/superagentteam-web/e2e/
├── playwright.config.ts        # webServer → harness/stack.mjs；baseURL；workers:1；only-on-failure
├── harness/stack.mjs           # 临时 dataDir + 真 daemon + preview web + seed threads
└── tests/<feature>.spec.ts     # 每个 feature 一个 spec（例：f056-interactive.spec.ts）
```

外部项目（没有 SAT harness 时）：`tests/e2e/<flow>.spec.ts`；`pages/` + `components/` + `fixtures/` + `specs/`。

```ts
test.describe("F022 账目编辑", () => {
  test("编辑 → 非法金额 → 修正保存（无整页刷新）", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: /F022/ }).click();
    await page.getByRole("button", { name: "编辑" }).first().click();
    await test.step("非法金额显示内联错误", async () => {
      await page.getByLabel("金额 *").fill("abc");
      await page.getByRole("button", { name: "保存修改" }).click();
      await expect(page.getByText(/invalid numeric format/)).toBeVisible();
    });
    await test.step("修正后保存并更新列表", async () => {
      await page.getByLabel("金额 *").fill("46");
      await page.getByRole("button", { name: "保存修改" }).click();
      await expect(page.getByText("已更新：餐饮 46 CNY")).toBeVisible();
    });
  });
});
```

- 每个 test 自足：自建数据 / 状态，不依赖上一个 test 的顺序。
- 长旅程用 `test.step()` 分段（报告可折叠定位）。
- 数据准备走 seed / API，不走 UI 慢步骤。

## 复用三选一：Page Object vs Fixture vs Helper

| 选择 | 什么时候用 | 生命周期 |
|---|---|---|
| **Page Object** | 同一页 / 组件有 5+ 交互，且 3+ 个 spec 复用 | 手动（构造 + 方法） |
| **Custom Fixture** | 需要 setup **且** teardown 的资源：登录态、测试账号、DB、临时数据 | `test.extend` + `use()` 自动清理 |
| **Helper 函数** | 无副作用纯工具：生成邮箱、拼 URL、解析响应 | 无 |

决策：不确定先从 helper 起步；交互长到 5+ 就升 Page Object；需要生命周期就升 fixture。

### 反模式

- **Page Object 管资源**：在 page class 里 `createUser()` / `deleteUser()` → 资源生命周期放 fixture（teardown 有保证），page object 只留 UI 交互。
- **Locator-only POM**：只暴露一堆 locator 没有意图方法 → 加 `submitOrder()` 这类意图方法，或干脆不包。
- **Monolithic fixture**：一个 fixture 建用户 + 铺数据 + 开页面 → 拆成多个小 fixture 组合。
- **Helper 模块级状态**：`let createdUserId` 在模块里 → 并行测试互相踩；有副作用就做成 fixture。
- **过度抽象**：给一行 `clickButton()` 也包一层 → 直接写 `getByRole` 更清楚。

## Fixtures 与 hooks

```ts
import { test as base } from "@playwright/test";

export const test = base.extend<{ seededThread: string }, { workerUser: string }>({
  seededThread: async ({ page }, use) => {
    // per-test setup
    await use("thread:demo");
    // per-test teardown（自动执行）
  },
  workerUser: [
    async ({}, use, testInfo) => {
      const user = `user-${testInfo.workerIndex}`;     // 并行隔离：每个 worker 唯一
      await use(user);
    },
    { scope: "worker" },                                // 贵资源：每 worker 一次
  ],
});
```

- 默认 fixture 是 **test scope**（每 test 新建）；贵资源（登录态、账号）用 `{ scope: "worker" }`。
- 并行下共享后端时，用 `testInfo.workerIndex`（或 `TEST_WORKER_INDEX`）给每个 worker 造唯一数据，避免撞数据。
- `beforeEach` / `afterEach` 做每 test 的准备 / 清理；清理放 teardown；不要把清理塞在 test 末尾（失败时跳过了）。
- 用 `test.use({ viewport: { width: 390, height: 844 } })` 做窄屏断言。

## 测试数据（工厂 + 可复现）

- 工厂函数造数据 + 唯一标识（`workerIndex` / 时间戳 / 自增）；不要写死可能冲突的固定值。
- 需要随机时用**固定 seed**（可复现）：`faker.seed(123)` 这类。
- 参数化用 `test.each([...])`；一组输入一条断言。
- 临时数据在 teardown 删掉；SAT e2e 的 dataDir 是临时目录（harness 创建），不碰真实数据。

## 配置速查（SAT e2e config 现状）

| 项 | SAT 现配 | 说明 |
|---|---|---|
| `webServer.command` | `node harness/stack.mjs` | 起临时 dataDir + daemon(3016) + preview web(3007) |
| `baseURL` | `http://localhost:${SUPERAGENTTEAM_E2E_WEB_PORT ?? 3007}` | 测试里用相对路径 `page.goto("/")` |
| `workers` | `1` | 同 dataDir 串行；多 worker 要先做数据隔离 |
| `timeout` | `45_000` | 单 test；个别长旅程局部调 |
| `expect.timeout` | `10_000` | 断言重试 |
| `screenshot` | `only-on-failure` | 失败留图 |
| `trace` | `retain-on-failure` | 失败留 trace |

- `webServer.reuseExistingServer`：本地 `!process.env.CI`，CI 里 `false`（每次干净起）。
- 多个服务：`webServer: [serverA, serverB]` 数组。
- 测已部署环境：不配 `webServer`，`baseURL` 走 env。
- 一次性的库级 seed → `globalSetup`；共享登录态 → setup project（`dependencies`）；每 test 隔离状态 → `test.extend` fixture。

## 标签与注解

- `test("…", { tag: "@smoke" }, async () => …)`；跑子集：`npx playwright test --grep @smoke`。
- `test.skip(condition, "reason")` / `test.fixme("known issue")` / `test.slow()`（把该 test 超时 ×3）。
- `test.info().annotations.push({ type: "issue", description: "#123" })` 记录上下文；`test.step("…", async () => …)` 让报告可读。
