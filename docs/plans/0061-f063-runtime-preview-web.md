---
feature: F063
status: active
created: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
---

# Plan 0061: runtime preview web

## 切片

### S1 · Vite preview config

- `vite.config.ts` 提取 `proxy`，同时用于 `server` 与 `preview`；
- preview 继承 tunnel `allowedHosts` 与 daemon origin。

### S2 · supervisor mode

- `resolveWebMode(env)`：仅 `SUPERAGENTTEAM_WEB_MODE=preview` 选 preview，其他 dev；
- preview spawn `vite preview --host 0.0.0.0 --port <web> --strictPort`；
- 缺 `dist/index.html` 抛 `runtime_web_build_missing`；dev 不变；
- 单测 `runtime-web-mode.test.ts`。

### S3 · CLI preflight + runbook

- runtime 启动在 spawn 前检查 preview build；
- F033 runbook 增加 build + `SUPERAGENTTEAM_WEB_MODE=preview` + 重启步骤。

### S4 · 真实测量

- 3005 隧道冷刷新 before/after：总时间、资源数、transfer；
- thread 打开 + `/api/messages` + SSE 可用；
- 1440/390 截图或性能条目。

## 边界

- preview 不做 HMR；dev worktree 继续 dev。
- build 由部署流程执行，不在每次启动自动构建（避免启动变慢/隐式写入）。
- 第一轮不做 bundle split/compression；若 preview 后仍 >2s，再按证据加。

[宪宪/deepseek-flash🐾]
