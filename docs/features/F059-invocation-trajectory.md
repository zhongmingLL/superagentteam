---
feature_ids: [superagentteam/F059]
related_features: [superagentteam/F018, superagentteam/F055, superagentteam/F057, superagentteam/F058]
title: "F059: Invocation Trajectory — 这轮猫干了什么，人形可见"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "hub-action-surface + observability"
map_delta: "update required"
source_decision: "operator 2026-11-28: F299 Trajectory：F055 已有 raw traces/metrics/logs，人形轨迹是独立 UX 项目"
---

# F059: Invocation Trajectory

> Runtime/A2A 强制预读：0007-a2a-runtime-chain、0019 as-built、
> F055（raw telemetry）、F057（Workspace）、F058（产物投影）、
> `docs/reuse/hub-action-surface.md`。
> 本 feature 是 canonical invocation/turn/attempt/message 账本的人形投影，
> 不新增执行真相，也不复刻 raw trace viewer。
>
> **F131 follow-up（2026-12-30）**：`GET /api/thread-trajectory` 增加 `before` cursor 分页
> （`nextCursor`），Hub 轨迹可加载全部调用；F059 的 `limit 1–50` 保留为每页上限。见 F131。

## Why

F055 给了 raw traces/metrics/logs，但 operator 看不到“这轮猫干了什么”的人形
时间线：输入 → 派发给谁 → 什么时候开始/接 prompt → 调了什么工具 → 怎么结束 →
回复了什么。Clowder F299 的结论是：trajectory 必须是 canonical 账本的确定性投影，
入口长在对话现场。SAT 已有 invocation/turn/attempt/message 账本与 F057/F058
Workspace 面板，v1 只需把它投影成可读步骤。

## 用户结果

- operator 在 thread 的 Workspace 面板切到「轨迹」，看到最近 invocation 列表；
  选中一个，看到输入 → 派发 → 开始处理 → prompt 接收 → 工具 → 结束 → 回复的
  时间线，带 agent/耗时/状态。
- 每步可跳回来源/回复消息；缺证据时显示已发生步骤，不猜 running。

## 验收标准

- [x] AC-1：`GET /api/thread-trajectory?threadId&limit` 从 invocation_record /
      turn_execution / invocation_attempt / messages 投影最近 20 个 invocation，
      owner auth、limit 1–50、truncated 标记。
- [x] AC-2：轨迹步骤覆盖 input / dispatch / turn_started / prompt_accepted /
      tool / turn_terminal / response；带 agentId/attempt/provider/model/耗时/
      status/reason/preview/sourceMessageId。
- [x] AC-3：只从 canonical 账本派生，无第二存储；queued/running 只显示已有步骤，
      不虚构终态。
- [x] AC-4：Workspace「轨迹」tab：invocation 列表 + 详情时间线 + 跳回消息；
      空/加载/错误/截断状态；1440/390 可用。
- [x] AC-5：projection 单测 + fullstack（真实 worker + mock provider）+ web
      组件测试 + 隔离栈截图。

## 范围

### F059.1 投影

- shared `TrajectoryStep` / `InvocationTrajectory` / `ThreadTrajectoryView`。
- daemon `projectThreadTrajectory`：纯函数，按 createdAt desc 的 invocation，
  turns/attempts/messages 合成步骤；preview 160 字符；步骤按时间+类型排序。
- `InvocationRecordStore.listByThread` 新增。

### F059.2 API

- `GET /api/thread-trajectory?threadId&limit`；session + thread owner；
  F055 span `superagentteam.trajectory.read`。

### F059.3 Hub

- Workspace 第三 tab「轨迹」= `TrajectoryPane`；invocation 列表 + 步骤时间线
  （input/dispatch/turn/tool/terminal/response）+ agent 名称 + 耗时 + 跳回消息。
- refresh 按 mode 分流；≤900px 沿用 Workspace overlay。

### F059.4 验证

- projection 单测；fullstack API test（真实 pi worker + mock provider）；
  TrajectoryPane/Workspace tab 测试；daemon full + web tests/build；
  隔离栈 3007/3016 + 1440/390 截图。

## 非目标

- raw event viewer / trace 全量重放；prompt X-Ray；跨 thread 全局轨迹。
- 控制面（重试/取消/接管）；eval verdict/closure；持久化 trajectory 表。
- 用户触发输入与 role 语义的完整 DSH 对齐（F055 raw 已保留）。

## 风险

- **投影分叉**：只读 canonical 账本；无第二写路径。
- **过度声称**：缺 turn/attempt 时只显示 input/dispatch；状态如实。
- **隐私**：preview 截断；tool 只显示 name/status/timing，不含 args/result。

## 证据

- 报告：`docs/reports/2026-11-28-f059-invocation-trajectory.md`
- projection 3/3；fullstack 1/1；daemon full **608 passed / 5 skipped**
- TrajectoryPane 4/4 + Workspace tab；web **33 files / 161 tests** + build
- 隔离栈 runtime 数据副本：7 个真实 invocation、tool/response 步骤；
  1440/390 截图 `docs/design/F059/`
- 合入与部署：PR #290 merged `306b9fb99`；砚砚 approve @ `b4552a018`，CI 5/5；
  runtime 3005/3014 已部署 `306b9fb99`；`/api/thread-trajectory` 返回真实
  invocation（22/30/6 步），Web 模块已加载。
- v2：轨迹步骤可与 F055 span 交叉引用做耗时对账（当前不需要）。
- F064b 真实浏览器回归：`packages/superagentteam-web/e2e/tests/f059-trajectory.spec.ts`
  （canonical invocation/turn/attempt 步骤、preview、跳回消息）。

[宪宪/deepseek-flash🐾]
