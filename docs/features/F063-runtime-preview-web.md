---
feature_ids: [superagentteam/F063]
related_features: [superagentteam/F022, superagentteam/F033, superagentteam/F062]
title: "F063: Runtime preview web — 用生产构建替代 Vite dev 服务 3005"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "runtime-supervisor"
map_delta: "none"
source_decision: "operator 2026-11-29: 刷新前端页面需要 10s；Clowder 组件更多但 2s；分析耗时链路并优化"
---

# F063: Runtime preview web

## Why

3005 由 Vite dev server 提供。隧道 `agentteam.hn.takin.cc` 下冷刷新实测：
**11.66s**、102 个资源（94 个 script）、3.7MB；`react-dom_client.js` 单文件
9.6s/912KB，`react-router-dom` 5.5s/405KB，`react-markdown` 4.7s/420KB。

生产构建只有 1 个 JS（约 874KB，gzip 250KB）、1 个 CSS、字体；
本地 preview 冷加载 87ms、10 个资源、315KB。主要耗时不是 API（`/api/messages`
本地 7ms），而是 **dev 模块图 × 隧道 TTFB**。

## 用户结果

- 3005 可切换为 `vite preview` 服务生产构建，刷新从 ~10s 降到接近 Clowder 的 2s。
- dev 测试栈仍默认 Vite dev（HMR）；preview 只用于 operator runtime。
- 缺少 web build 时 runtime 启动 fail closed，不启动“页面能开但资源缺失”的栈。

## 验收标准

- [x] AC-1：`SUPERAGENTTEAM_WEB_MODE=preview` 时 runtime spawn `vite preview`；
      默认仍 spawn `vite` dev。
- [x] AC-2：preview 模式要求 `packages/superagentteam-web/dist/index.html`；
      缺失时 `runtime_web_build_missing` fail closed。
- [x] AC-3：Vite preview 配置 `allowedHosts` 与 `/api`、`/auth/console` 代理；
      隧道域名与 SSE/API 正常。
- [x] AC-4：真实隧道刷新 before/after 证据；目标接近 2s，资源数从 102 降到约 10。
- [x] AC-5：dev 模式回归不变；`runtime-web-mode.test.ts` 覆盖模式选择。
- [x] AC-6：runbook 记录 build + preview 切换步骤，deploy 证据完整。

## AC-E2E

- B: required — daemon supervisor 模式选择单测 + runtime preview 真实启动。
- U: required — 真实隧道刷新、thread 打开、API/SSE 可用。
- P: n/a — 不涉及模型/provider 成功路径。

## 非目标

- Vite dev HMR 的替代；preview 是 operator runtime，不是开发热更新。
- 本轮不做 bundle 拆分/压缩优化；先解决 dev 模块图 × 隧道的主矛盾。
- 不改消息 API/DB；首条消息慢另见 F062 缓存与后续 gzip/窗口优化。

## 风险

- preview 需要 build 产物；漏 build 会 fail closed，部署步骤必须包含 web build。
- `vite preview` 不是生产 HTTP server；若需更强缓存/压缩，后续换 daemon static 或加压缩。
- 隧道代理/SSE 必须在 preview 下回归，不能只看首页 HTML。
- **build 陈旧性（P3-nano）**：preflight 只查 `dist/index.html` 存在，不查
  mtime；部署必须严格按 build → 重启顺序执行。

## 证据

- 报告：`docs/reports/2026-11-29-f063-runtime-preview-web.md`
- PR #300 merged `824fa636e`；砚砚 approve @ `fd1b5b966`/`8866e642e`；CI 5/5
- 隧道 after：首页 544ms（首次）/264ms，10 个根资源/320KB；首条 thread 545ms，
  `/api/messages` 1 次（PR #302 dedupe，merged `b12ce02ff`）
- runtime 3005 已切 preview，head `b12ce02ff`；SSE/API 正常

[宪宪/deepseek-flash🐾]
