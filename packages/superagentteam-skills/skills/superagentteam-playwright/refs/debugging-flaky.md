# 调试与 flaky（SAT 适配）

> 改编自 currents-dev/playwright-best-practices-skill（MIT，见 UPSTREAM-LICENSE.md）。

## 调试工具

| 工具 | 用法 | 何时用 |
|---|---|---|
| trace viewer | 失败时已自动留 trace（`trace: retain-on-failure`）→ `npx playwright show-trace <trace.zip>` | 失败原因不明 |
| `--headed` | `npx playwright test --headed` | 想眼看浏览器 |
| `--debug` | `npx playwright test --debug`（Playwright Inspector 单步） | 想单步看 locator 命中 |
| UI mode | `npx playwright test --ui` | 交互式跑 / 看时间线 |
| `page.pause()` | 代码里加 `await page.pause()`（需 headed / debug） | 断点式调试 |
| `--last-failed` | 只重跑上次失败的 | 迭代修 |

- 先看报错里的 call log（哪一步等待超时、locator 解析到了什么），再读 trace。
- 断言失败时先确认**状态**（URL / 过滤条件 / 弹层），很多「超时」是前置状态没对上。

## Flaky 先分类，再修

| 类别 | 症状 | 常见原因 | 修法 |
|---|---|---|---|
| **UI / 时序** | 本地也偶发；元素没找到 / 点空 | 少了等待、动画、异步渲染 | web-first assertions、`waitForResponse`、等稳定状态 |
| **环境** | 只在 CI 挂 | CI 更慢、冷启动、资源限制 | 加大该步超时 / 减少依赖本机状态；查环境差异 |
| **数据 / 并行** | 多 worker 才挂 | 共享数据、账号 / 行冲突 | `testInfo.workerIndex` 唯一数据、隔离 dataDir |
| **套件 / 状态泄漏** | 和别的 test 一起才挂 | 模块级状态、没清理、顺序依赖 | fixture 清理、test 自足 |
| **外部依赖** | 随机挂 | 第三方 / 网络抖动 | mock 外部边界 / 降级 |

决策树：

```
偶发失败
├─ 本地也挂？ → 是 → 时序/异步：查等待与断言
├─ 只多 worker 挂？ → 是 → 并行数据隔离（workerIndex / 独立 dataDir）
├─ 只跟在特定 test 后面挂？ → 是 → 状态泄漏（fixture / cleanup）
├─ 只 CI 挂？ → 是 → 环境差异（慢 / 冷启动 / 资源）
└─ 随机挂 → 外部依赖（mock 或重试外部）
```

- 复现手段：`--repeat-each=10`（确认不稳）、`--workers=1` vs `--workers=4`（分离并行问题）、`--trace on`（全程 trace）。
- **不要用固定 sleep / 加长 timeout / 重试掩盖 flaky**——先找到等待或隔离根因。

## Console 与页面错误

```ts
const errors: string[] = [];
page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("pageerror", (err) => errors.push(err.message));
await page.goto("/");
// 允许已知噪音（SAT 例：favicon.ico 404），其余 error 断言为空
expect(errors.filter((e) => !e.includes("favicon.ico"))).toEqual([]);
```

- 已知噪音（SAT：`favicon.ico` 404 是 F020 已知，不是回归）用 allow-list 过滤；不要因为它们放宽所有 error。
- 只在关键路径（页面加载 / 关键交互后）检查 console error，不必每步都查。

## 错误 / 网络失败模拟

- 5xx：`await page.route("**/api/entries*", (r) => r.fulfill({ status: 500, body: JSON.stringify({ error: "boom" }) }));`
- 超时 / 断连：`route.abort("timedout")`；离线：`await context.setOffline(true)`。
- 断言错误 UI + 恢复路径（重试按钮 → 再成功）。
- 只 mock 这一条请求，不要把整条被测链路 mock 掉。
