---
title: "F059 执行报告：Invocation Trajectory"
doc_kind: report
status: active
created: 2026-11-29
updated: 2026-11-29
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
feature: "docs/features/F059-invocation-trajectory.md"
---

# F059 执行报告：Invocation Trajectory

## 需求

operator 2026-11-28：F055 已有 raw traces/metrics/logs，人形轨迹是独立 UX 项目。
目标：在 thread 现场看到“这轮猫干了什么”。

## 实现

### 投影

- shared `TrajectoryStep` / `InvocationTrajectory` / `ThreadTrajectoryView`。
- `InvocationRecordStore.listByThread`（created_at desc, limit）。
- `projectThreadTrajectory` 纯函数：
  - input（user message preview）→ dispatch（targets/status）→ 每个 turn：
    turn_started（agent/attempt/provider/model）→ prompt_accepted →
    tool（name/status/duration，不取 args/result）→ turn_terminal（status/reason/
    duration）→ response（preview）；
  - 步骤按 at + kind 稳定排序；preview 截断 160 字符；queued/running 只显示已有步骤。
- `GET /api/thread-trajectory?threadId&limit`（limit 1–50，默认 20）；owner auth；
  F055 span `superagentteam.trajectory.read`。

### Hub

- Workspace 面板第三个 tab「轨迹」= `TrajectoryPane`：
  invocation 列表（status/agent/时间/步数/耗时）+ 详情时间线；
  每步可跳回消息；空/加载/错误/截断状态。
- ThreadPage 传 agentLabel；refresh 按 mode 分流；≤900px 沿用 Workspace overlay。

## 验证

- projection：3/3（completed/queued/truncated）。
- fullstack：1/1（真实 pi worker + mock provider：input→dispatch→turn_started→
  prompt_accepted→turn_terminal→response；auth 401、missing 404）。
- TrajectoryPane 4/4 + Workspace 轨迹 tab 测试；daemon full **608 passed /
  5 skipped**；web **33 files / 161 tests** + tsc/vite build。
- 隔离栈 3007/3016 使用 runtime 数据副本（不含 credential secrets）：queue-测试
  7 个真实 invocation（completed/canceled），22–30 步、真实 bash 工具步与回复
  preview；1440/390 截图，390 `scrollWidth=390`。

## 已知限制

- 仅最近 20 个 invocation（limit 可到 50）；更早轨迹不可见。
- 只投影已有账本字段：没有 raw event replay、prompt X-Ray、thinking 全文。
- 工具只显示 name/status/timing，不显示 args/result（避免内容进入轨迹面）。
- 运行中 invocation 只显示已发生步骤；不会虚构终态。
- 跨 thread 全局轨迹、控制面（重试/取消/接管）不在 v1。

## 合入与部署

- PR #290 merged `306b9fb997c00da0badfc476b4d5f401be1a62f0`；非作者 review：
  砚砚 approve @ `b4552a018`，CI run `46164008491` 5/5。
- 部署：runtime 3005/3014 已重启到 `306b9fb99`；`/health.runningRevision` 一致。
- 部署核验（真实 runtime，`queue-测试`）：`/api/thread-trajectory` 返回 5/7 个
  真实 invocation（completed，22/30/6 步），`truncated` 按 limit 生效；Web 已加载
  `thread-trajectory` API 模块。
- **v2 建议（砚砚 review 注，非阻塞）**：轨迹步骤未来可与 F055 span 交叉引用，
  做 span duration vs step duration 对账；v1 不需要。

## 状态

- 实现、单测、fullstack、隔离栈、非作者 review、合入与 runtime 部署完成；
  待 operator 实机确认后标 `done`。

[宪宪/deepseek-flash🐾]
