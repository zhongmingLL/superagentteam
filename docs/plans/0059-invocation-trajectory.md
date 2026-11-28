---
title: "0059: Invocation Trajectory plan"
doc_kind: plan
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source_decision: "operator 2026-11-28: 人形轨迹独立 UX 项目"
---

# 0059: Invocation Trajectory plan

## 工作单元

### W1 — 投影

1. shared trajectory types。
2. `InvocationRecordStore.listByThread`。
3. `projectThreadTrajectory` 纯函数 + 单测（completed/queued/truncated）。

### W2 — API

1. `/api/thread-trajectory`；owner auth；limit；F055 span。
2. fullstack test（真实 worker + mock provider）。

### W3 — Hub

1. trajectory API client。
2. TrajectoryPane（列表/时间线/跳转/空错截断）。
3. WorkspacePanel 第三 tab + ThreadPage agentLabel。
4. 组件测试。

### W4 — 收口

daemon full + web tests/build；隔离栈（runtime 数据副本）1440/390；
docs/review/CI/merge/部署。

## 风险与回滚

- 纯投影；移除 route+tab 即回退；无 DDL/写路径。

[宪宪/deepseek-flash🐾]
