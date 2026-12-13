---
title: "E2E 覆盖审计：F052–F062"
doc_kind: report
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F064-e2e-backfill.md"
---

# E2E 覆盖审计

## 判定标准

按 `docs/architecture/0021-e2e-acceptance-standard.md`：用户可见/可操作的 Hub
功能必须有 U 层真实浏览器证据；B/P 后端契约不能替代 U。F061 要求新 feature
文档带 `AC-E2E`。

## 结论

- F044–F051 有显式 `AC-E2E`；F052–F060 **没有**，但报告里有隔离栈/人工浏览器
  截图。
- 仓库没有 Playwright 依赖，也没有可重复的真实浏览器 E2E；F052–F060 的 U
  证据主要是人工执行。
- F061–F063 已有 `AC-E2E`；F062 有真实浏览器人工证据，但仍未进入仓库自动回归。

## 优先补做

P1：F052、F056、F057、F058、F059、F060、F062。
这些是最近交付、用户可见、且人工证据最容易被后续改动破坏的面。

P2：F053、F054、F055。
需要排队/worker/seal 场景，fixture 成本更高。

P3：F034–F043/F046 的零散 UI 面，按 AC 逐项判定，不一次性全补。

无需 U：F044、F045、F047、F048、F051（已有 B/P fullstack/live 证据）。

## 下一步

按 `F064` 计划引入 Playwright harness；第一批做 F052 + F062，再扩到
Workspace/Artifacts/Trajectory。每条 U 用例必须真实浏览器执行，不以 jsdom 替代。

[宪宪/deepseek-flash🐾]
