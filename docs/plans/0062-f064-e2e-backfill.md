---
feature: F064
status: active
created: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
---

# Plan 0062: E2E backfill

## 阶段

### P1 · Harness + F052/F062

- 引入 Playwright（devDependency，需 operator 确认 CI 成本）。
- `e2e/` runner：启动 preview test stack，seed fixture，清理。
- F052：Markdown/GFM/table/code/fold/mention 真实浏览器断言。
- F062：二次进入、F5 IDB、固定“到最新”、滚动恢复。

### P2 · Workspace / Artifacts / Trajectory

- F057：树/Markdown/图片/denylist。
- F058：产物 tab/筛选/跳回来源。
- F059：轨迹选择/步骤/跳回消息。

### P3 · Rich block / Sessions / Observability

- F056：interactive 点击/确认/新用户消息。
- F054：chain/seal 面板。
- F055：spans/metrics/logs 面板。

### P4 · Streaming / queue

- F060：长 thread 流式期间点击/不重解析（mock provider）。
- F053：队列 steer guide/interrupt（真实 worker + mock provider）。

## 门禁

- F061 guard 的 U 证据根需要加入 `e2e/`（或测试报告 path）。
- CI 是否跑全量 E2E 取决于 Playwright/浏览器成本；至少保留一条 PR 可重复命令。
- 每条用例写：feature、AC、fixture、浏览器操作、断言、证据。

## 风险

- Flake：固定 seed/端口/时间，避免依赖真实模型输出。
- 依赖：Playwright 安装体积与 CI 时间；先 operator 确认。
- 数据：fixture 脱敏，最小化消息/agent/account。

[宪宪/deepseek-flash🐾]
