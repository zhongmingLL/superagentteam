# 上游 Playwright best-practices 参考索引

来源：currents-dev/playwright-best-practices-skill（MIT，v1.2，57 篇活动索引）
https://github.com/currents-dev/playwright-best-practices-skill

本文件只做路由：需要某一主题的细节时按活动去读对应参考文档；不复制正文。
SAT 特有（MCP 走查 / 允许根 / 证据路径 / e2e harness / 五期踩坑）写在 SKILL.md。

## 写测试

| 活动 | 上游参考 |
|---|---|
| E2E 测试 | core/test-suite-structure.md、core/locators.md、core/assertions-waiting.md |
| Component 测试 | testing-patterns/component-testing.md |
| API / GraphQL 测试 | testing-patterns/api-testing.md、testing-patterns/graphql-testing.md |
| 视觉回归 / canvas | testing-patterns/visual-regression.md、testing-patterns/canvas-webgl.md |
| POM vs fixtures | core/page-object-model.md、architecture/pom-vs-fixtures.md |
| Fixtures / 测试数据 | core/fixtures-hooks.md、core/test-data.md |
| Auth / OAuth / 第三方 | advanced/authentication.md、advanced/authentication-flows.md、advanced/third-party.md、advanced/multi-context.md |
| 时钟 mock | advanced/clock-mocking.md |
| 文件上传下载 | testing-patterns/file-operations.md、testing-patterns/file-upload-download.md |
| 表单 / 校验 / 错误态 | testing-patterns/forms-validation.md、debugging/error-testing.md |
| 拖拽 | testing-patterns/drag-drop.md |
| 可访问性 | testing-patterns/accessibility.md |
| 安全（XSS / CSRF / auth） | testing-patterns/security-testing.md |
| i18n / RTL | testing-patterns/i18n.md |
| 移动 / 响应式 | advanced/mobile-testing.md |
| 多用户 / 实时协作 | advanced/multi-user.md、browser-apis/websockets.md |
| iframes / service workers / 浏览器 API | browser-apis/iframes.md、browser-apis/service-workers.md、browser-apis/browser-apis.md |
| Electron / 浏览器扩展 | testing-patterns/electron.md、testing-patterns/browser-extensions.md |

## 调试与 flaky

| 活动 | 上游参考 |
|---|---|
| 通用调试 / 选择器 / 超时 | debugging/debugging.md、core/locators.md、core/assertions-waiting.md |
| flaky / 竞态 / 隔离泄漏 | debugging/flaky-tests.md、core/fixtures-hooks.md |
| console / JS 错误 | debugging/console-errors.md |
| 网络拦截 / HAR / mock | advanced/network-advanced.md |
| 性能 / Web Vitals / Lighthouse | testing-patterns/performance-testing.md |

## 架构与配置

| 活动 | 上游参考 |
|---|---|
| 测试类型选择 / mock vs real | architecture/test-architecture.md、architecture/when-to-mock.md |
| 配置 / project 依赖 / global setup | core/configuration.md、core/projects-dependencies.md、core/global-setup.md |
| CI / 并行 / 分片 / 报告 / 覆盖率 | infrastructure-ci-cd/ci-cd.md、github-actions.md、gitlab.md、docker.md、parallel-sharding.md、performance.md、reporting.md、test-coverage.md |
| 注解 / 标签 / 过滤 | core/annotations.md、core/test-tags.md |
| 同测多浏览器 / context | advanced/multi-context.md |

## 何时读上游、何时读 SAT skill

- SAT 特有事实（MCP 允许根、`.playwright-mcp`、验收 clone、e2e harness、五期踩坑）→ 只看本 skill。
- 上游某一主题（POM / fixtures / clock / 视觉回归 / a11y / security / websocket / CI sharding…）→ 按上表去读对应参考再落代码。
