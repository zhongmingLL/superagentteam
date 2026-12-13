---
title: "F063 报告：runtime preview web 性能"
doc_kind: report
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F063-runtime-preview-web.md"
---

# F063：runtime preview web

## 耗时链路（before）

隧道 `https://agentteam.hn.takin.cc/`，缓存禁用冷刷新：

- **11.66s** 到 load；102 个资源（94 script、6 fetch、1 css、1 other）；
  transfer 3.7MB。
- `react-dom_client.js` 9.6s / 912KB；`react-router-dom` 5.5s / 405KB；
  `react-markdown` 4.7s / 420KB；`remark-gfm` 2.4s / 160KB。
- `/api/session` / `/api/threads` / `/api/agents` 均在 200–430ms；
  本地 `/api/messages` 7ms / 240KB。主因是 **Vite dev 模块图 × 隧道 TTFB**。

## 生产 preview（localhost 验证）

`npm run build --workspace @superagentteam/web` 后 `vite preview`：

- 缓存禁用冷加载 **87ms**；10 个资源；transfer 315KB；
- 单 JS `index-D-KraJYX.js` 26ms / 251KB（transfer），CSS 12.5KB，字体 48.5KB。

## 改动

- `SUPERAGENTTEAM_WEB_MODE=preview` → runtime spawn `vite preview`；
- Vite preview 继承 tunnel `allowedHosts` 与 `/api`、`/auth/console` 代理；
- preview 缺 `dist/index.html` 时 `runtime_web_build_missing` fail closed；
- dev 默认不变；runbook 记录 build + env 步骤。

## 验证

- `runtime-web-mode.test.ts` 2/2；daemon full **610 passed / 5 skipped**；
- web build 通过；typecheck 通过。
- 隧道 after 部署后补测（见下方状态）。

## 状态

- 已合入并部署 preview；after 数据已补齐。

## 隧道 after（部署后）

- 首页缓存禁用冷加载：**544ms**（首次，10 resources / 320KB）；
  重复加载 **264ms**。
- 首条 thread（清空 IDB 后）：**545ms**；只发 **1 次**
  `/api/messages?...limit=50`（187ms / 240KB）；before dedupe 为 3 次 ~1.5s。
- 无 `实时更新不可用` fallback，SSE/API 代理正常；asset
  `index-BDLsnvWR.js`；health `runningRevision=b12ce02ff`。
- 收口：PR #300 merged `824fa636e`；PR #302 dedupe merged `b12ce02ff`。

[宪宪/deepseek-flash🐾]
