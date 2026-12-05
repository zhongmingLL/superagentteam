---
feature_ids: [superagentteam/F055]
related_features: [superagentteam/F018, superagentteam/F053, superagentteam/F054]
title: "F055: Thread-first runtime observability — traces、metrics、logs + Hub panel"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-28
updated: 2026-11-28
source_decision: "operator 2026-11-28: 运行时可观测基础设施，重新调研 Clowder，可复用或重新设计，实现"
---

# F055: Thread-first runtime observability

## Why

SAT 已有 F013 的 local-first telemetry runtime（redaction、trace ring、Prometheus
metrics、JSONL logs、`/ready`、`/metrics`），但它是 task-first 时代接的：

- trace attribute/query 仍以 `runId` / `profileId` / `task.id` 为主；
- A2A 主链（ingress → queue → route → Phase B → turn → T1/T2）没有 span/metrics；
- 没有 operator 可用的 telemetry 读 API 或 Hub 面；
- queue depth、turn latency、tool calls、steer、session seal 都不可见。

Clowder F153 的结论是 **descriptive observability plane**：raw telemetry /
redaction / health 归一个 owner；trace/metrics/logs 只回答“发生了什么”，不做
质量判断。SAT 复用这个边界，不引入第二套 truth store。

## 用户结果

- operator 在 Hub 顶栏打开 Observability，能看到：健康/readiness、队列深度、
  active/completed turns、失败数、最近 trace 列表与 span 属性/事件、日志尾部。
- 每次 operator message / A2A turn / A2A tool / steer / session seal 都有
  thread-first 的 trace 坐标（thread/agent/invocation/turn/attempt/queue/session）。
- 原始 prompt/正文/凭证/文件内容不进 trace/log；ID 按 HMAC 脱敏；metric labels
  保持 bounded。
- telemetry 初始化失败只降级，不阻塞 control plane；`/ready` 如实报告组件状态。

## 范围

### 契约重基

- `TraceQuery` / `TraceSpanDTO` 增加 thread-first filters：
  `threadId`、`agentId`、`invocationId`、`turnExecutionId`、`queueEntryId`、
  `sessionId`；保留 `profileId` 作为 legacy alias。
- `TRACE_ATTRIBUTE_ALLOWLIST` 增加 `agent.id`、`turn.execution.id`、`attempt.id`、
  `worker.id`、`queue.entry.id`、`session.id`、`parent.invocation.id`、
  `queue.kind/priority`、`a2a.depth`、`turn.status`、`phase`、`steer.mode`、
  `seal.reason` 等；ID 继续 HMAC，未知 key 继续 drop。
- metric label allowlist 增加 bounded `phase`、`queue.kind`、`steer.mode`、
  `seal.reason`、`turn.status`；不把 thread/agent/invocation 作为 label。
- strict log allowlist 补 thread-first ID/phase/steer/seal 字段。

### 埋点

- `superagentteam.ingress`：operator message admission。
- `superagentteam.queue.process`：queue entry claim/dispatch。
- `superagentteam.route`：AgentRouter parallel/serial。
- `superagentteam.turn`：Phase B → worker → prompt → T1；child events
  `phase_b` / `worker_bound` / `prompt_accepted` / `turn_terminal`。
- `superagentteam.tool`：A2A control socket 的 post_message / cross_post_message /
  multi_mention / thread_context / create_rich_block。
- `superagentteam.steer`（F053）、`superagentteam.session.seal`（F054）。
- Metrics：`queue_depth`、`messages_admitted_total`、`turns_started/completed_total`、
  `turn_duration_ms` histogram、`tool_calls_total`、`steer_total`、`session_seals_total`、
  `errors_total`。

### 读 API

- `GET /api/telemetry/traces`（thread/agent/invocation/turn/queue/session/name filters；
  始终按 session user 的 HMAC `user.id` 收窄）。
- `GET /api/telemetry/traces/stats`。
- `GET /api/telemetry/metrics`（JSON snapshot）与 `GET /api/telemetry/metrics/prometheus`。
- `GET /api/telemetry/logs`（tail）。
- `GET /api/telemetry/health`（daemon health + telemetry readiness）。
- 全部走 browser session/cookie 鉴权；不使用公开 `/ready` 模式。

### Hub

- topbar `Observability` → dialog：健康卡片、metrics 摘要、recent traces + span
  详情、logs tail；1440/390 光暗无横向滚动。

## 非目标

- 不引入 OTel SDK / Redis / 外部 telemetry backend；OTLP 保持现有可选 exporter。
- 不做 metrics history snapshot store、burn-rate 告警、trace 持久化/hydration。
- 不做 Prompt X-Ray、跨进程 trace propagation、eval verdict。
- 不复制 Clowder 的 `run_events`/`tool_usage_counters`；thread-first 只读 canonical
  runtime 对象。
- 不改 A2A 行为契约；埋点失败不得阻塞执行（telemetry best-effort）。

## 验收标准

- [x] AC-1：trace 查询支持 thread/agent/invocation/turn/queue/session filters；
      raw ID → HMAC 匹配；未知 attribute 继续 drop。
- [x] AC-2：ingress/queue/route/turn/tool/steer/seal 产生 span；turn span 带
      provider/model/attempt/turn status；tool span 挂在对应 turn 下（能挂则挂）。
- [x] AC-3：metrics 暴露 queue depth、admissions、turn started/completed/duration、
      tool/steer/seal/errors counters；label 仅 bounded enum。
- [x] AC-4：`/api/telemetry/*` 鉴权、filters、stats、logs、health 契约可用；
      不泄漏 raw prompt/content/credential。
- [x] AC-5：Hub Observability 面板列出健康/metrics/traces/logs；1440/390 无横向
      滚动；空/降级状态如实显示。
- [x] AC-6：fullstack（真实 pi worker + mock provider）验证一次 turn 产生完整
      span 链和 metrics；daemon full + web tests/typecheck/build + doc-index 绿。

## 实现

- `RuntimeTelemetry` facade（`observability/runtime-telemetry.ts`）包 tracer/
  metrics/logs/readiness；disabled 时 no-op。
- trace allowlist / Class C / strict log / metric label allowlist 增加 thread-first
  ID/phase/steer/seal 字段；`TraceQuery` 增加 thread/agent/invocation/turn/queue/
  session filters；`LocalTraceStore` HMAC 匹配。
- `MetricsRegistry.snapshot()` JSON projection。
- 埋点：message route ingress、QueueProcessor queue process + queue depth、
  AgentRouter route、RunAgentTurn turn/worker/prompt/T1、A2AControlServer tool、
  SteerService steer、SessionSealService session seal。
- `api/routes/telemetry.ts`：traces/stats/metrics/metrics-prometheus/logs/health；
  browser session 鉴权 + thread/session owner check。
- Hub：topbar Observability → health/traces/metrics/logs dialog。

## 证据

- 报告：[`2026-11-28-f055-runtime-observability.md`](../reports/2026-11-28-f055-runtime-observability.md)
- 截图：`docs/design/F055/f055-observability-traces-1440.png`、
  `f055-observability-metrics-1440.png`、`f055-observability-logs-1440.png`、
  `f055-observability-390.png`。
- daemon 580 passed / 5 skipped；web 28 files / 136 tests + tsc/vite build。
- 隔离 3007/3016：queue/route/turn/ingress 4 spans、7 metric series、log tail；
  390 `scrollWidth=390`。

## 分阶段

| Phase | 内容 | 出口 |
|---|---|---|
| P1 | contract 重基 + RuntimeTelemetry facade | 契约/单测绿 |
| P2 | ingress/queue/route/turn/tool/steer/seal 埋点 | fullstack span/metrics 绿 |
| P3 | telemetry read APIs | API 契约测试绿 |
| P4 | Hub Observability dialog | 1440/390 实机 |
| P5 | 非作者 review + 部署 | CI + runtime 验证 |

## 风险

- **高基数**：metric labels 只用 bounded enum；ID 只进 span/log（HMAC）。
- **埋点阻塞**：telemetry 调用全部 try/catch 或 no-op；disabled runtime 返回 null。
- **trace 被当账本**：ring 是 cache；canonical truth 仍是 runtime 表；缺 trace 显式
  `trace_unavailable`。
- **内容泄漏**：沿用 A-D redaction + allowlist；新增字段必须先入 allowlist 才可见。

## 证据

- 计划：`docs/plans/0055-runtime-observability.md`
- 报告：`docs/reports/2026-11-28-f055-runtime-observability.md`（执行时创建）
- 参考：Clowder F153、`docs/reuse/observability.md`、SAT F013
- 合入与部署：PR #280 merged `ec986b786`；砚砚 approve @ `262ae3950`，
  CI 5/5；runtime 3005/3014 已重启到 `ec986b786`。部署核验：runtime data dir
  的 `telemetry-salt` 存在；一条真实 ingress 触发 `ingress → queue.process →
  route → turn` 4 spans（全 ok，HMAC ID）；`/api/telemetry/metrics` 7 series、
  `/api/telemetry/logs` 可读、`/api/telemetry/health` trace/metrics/logs ready。
- F064c 真实浏览器回归：`packages/superagentteam-web/e2e/tests/f055-observability.spec.ts`
  （live `superagentteam.trajectory.read` span、Metrics/Logs tabs）。

## 可读性 follow-up（2026-12-05）

operator 反馈：Observability 页面完全看不懂，不知道和轨迹有什么区别。

- 顶部说明：“系统运行体检；对话内容请看轨迹。”
- Tabs/health/metrics 中文化：调用链/指标/日志；整体/调用链缓存/指标/日志；
  metric kind、log level 也显示中文。
- Trace list 常见 span 名映射：消息接入/排队处理/路由分发/模型回合/工具调用/
  会话封存/轨迹读取/Workspace 读取等；原始 span 名保留在详情和 tooltip。
- Span 详情：状态/耗时/Trace/Span 中文化；原始属性/事件折叠；有 invocation 上下文的
  span 显示“去轨迹页对照这轮”。
- 桥接限制：telemetry 只保留 HMAC 后的 invocation id，无法反查裸 ID；按钮打开本 thread
  的轨迹列表，按时间/agent 对照，不在 telemetry 响应里暴露反查接口。
- 验证：web **260/260**、typecheck/build、F055+F065+F082 E2E **3/3**；截图
  `docs/design/F055/f055-observability-readable-1440.png`、`...-390.png`。
- PR #394 merged `034449f50`（reviewed `5e4948da8`，砚砚 approve；CI 5/5）。
- Live：本地栈已部署 `034449f50`；`queue-测试` 真实 telemetry 实机验收；截图
  `docs/design/F055/f055-observability-live-*`。

### 控件/过滤 follow-up（2026-12-05）

operator 反馈：刷新/关闭文字按钮、网页版 Logs 下方留白、filter 仍是手填 ID。

- Header：删除重复的关闭按钮；刷新改为图标按钮（`aria-label="刷新 Observability"`）。
- Logs：移除 420px 上限，列表填满面板剩余高度并滚动；修复前 live 实测 100 条、
  list 420px / scrollHeight 11666px / panel 844px。
- Filters：维度改为英文 `Thread / Invocation / Turn / Agent`；值改为可选项：
  Thread 来自已加载 thread 列表 + 当前 thread 兜底；Invocation 来自 trajectory API
  最近 50 条；Turn 来自 execution store 最近 20 个 live turn；Agent 来自已加载 agents。
  不再要求手填裸 ID；空选状态有说明。
- 限制：Turn 只覆盖最近 live turn；历史 turn 选项需要后端 turn-list API。
- 验证：web **261/261**、typecheck/build、F055+F065+F082 E2E **3/3**；截图
  `docs/design/F055/f055-observability-filter-1440.png`。
- PR #396 merged `ae2655752`（reviewed `b6024762d`，砚砚 approve；CI 5/5）。
- Live：本地栈部署 `ae2655752`；Logs 100 条、list 高度 681px（原 420px 上限）、
  scrollHeight 11666px、maxHeight none；截图（live）：
  `f055-observability-live-3005-filter-1440.png`、`...logs-1440.png`、`...logs-390.png`。

### Invocation 跳转 follow-up（2026-12-05）

operator 反馈：filter 行与 trace 区贴边；“选择 Thread”是可选伪选项；Invocation 选项需要
thread/agent/时间/状态/回复前 10 字，并支持跳到该 thread 的回复位置。

- filter 行增加上下间距，trace 区不再贴边。
- 移除 `选择 Thread` 占位 option；值 select 只渲染真实选项并自动选中第一个有效值。
- Invocation：跨已加载 threads 拉取最近 50 条（最多 20 个 thread），合并后取最近 50；
  label 为 `thread 标题 · agent · 相对时间 · 状态 · 回复前 10 字`。
- 选中 Invocation 后显示“跳到这条回复”；ThreadPage 支持 `?message=<id>` 深链，加载后滚动到
  对应回复，必要时继续 loadOlder（最多 5 次），成功后清理 query。
- 验证：web **261/261**、typecheck/build、F055 主用例 + F055 跳转 + F065 + F082 E2E **4/4**。
- PR #398 merged `7fa8b721d`（reviewed `c2ff3154c`，砚砚 approve；CI 5/5）。
- Live：3005 已加载 `7fa8b721d` 的 web dist（#398 为 web-only；daemon 进程仍
  `ae2655752`，该区间无 daemon 变更）。390 实测 filter/trace 间距 8px、无重叠；
  Invocation 下拉 50 项，label 含 thread/agent/时间/状态/回复前 10 字；跳转后目标
  消息在视口居中。截图：`f055-live-3005-filter-v3-390.png`、
  `f055-live-3005-invocation-jump-1440.png`。

### 字号与排版标准 follow-up（2026-12-05）

operator 反馈 Observability 有些字体太小；要求以轨迹页为标准统一文字大小，并形成后续页面
可遵循的设计标准。

- 新增 Hub 字号 token（`tokens.css`）：caption 10.5 / meta 11 / ui 11.5 / value 12 /
  list-title 12.5 / body 13 / title 15 / page-title 16px；10.5px 为可读下限。
- Observability 全部 `font-size` 改用 token：trace 行 12.5px、详情语义值 12px、
  表/日志正文至少 11px、ID/badge/表头/日志级别 10.5px。
- 设计标准：`docs/design/typography.md`（轨迹页为基线、token 用法、迁移与护栏）。
- 护栏：`typography-standard.test.ts` 锁定 token 值并禁止 Observability 裸 px；
  F055 E2E 增补关键文本 computed font-size 断言。
- 验证：web **263/263**、F055 E2E **2/2**、typecheck/build、doc-index。
- 截图：`f055-fonts-v2-traces-1440.png`、`...metrics-1440.png`、
  `...logs-1440.png`、`...traces-390.png`。
- PR #400 merged `e6010f278`（reviewed `18b52a601`，砚砚 approve；CI 5/5）。
- Live：3005/3014 随 F083 部署到 `2383d5d33`（包含 #400）；live 产物页与 Observability
  已使用同一 `--st-text-*` 字号 token。

[宪宪/deepseek-flash🐾]
