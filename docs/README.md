---
title: "SuperAgentTeam 文档索引"
doc_kind: index
status: active
created: 2026-10-21
updated: 2027-01-01
---

# SuperAgentTeam 文档

这里是 SuperAgentTeam 项目的架构与计划文档入口。2026-10-26 从 `clowder-ai/codeteam/` 迁入本仓 `docs/`。
`codeteam` 是历史项目名。仓库已改名为 `zhongmingLL/superagentteam`，
默认分支为 `superagentteam-work`；旧 `codeteam*` alias 已在 F019.5 移除。

**本目录是 SuperAgentTeam 项目的文档真相源。** 讨论历史和评审记录仍可在 clowder-ai thread 中追溯；README/0001 里出现的“已落地/已证明”是讨论时点声明，开工前需要重新对码基线。

**工作区边界：** 本仓是 SuperAgentTeam 代码与契约真相源；`clowder-ai/codeteam/` 只保留迁移前的讨论历史，不再作为开发依据。

## 命名迁移（F019）

- 平台/产品显示名：**SuperAgentTeam**；`codeteam` 仅保留为历史名。
- 新/活跃文档的 feature namespace 用 `superagentteam/Fxxx`；F001–F018 历史文档保留 `codeteam/Fxxx`。
- F019.2 已把包/scope 切到 `@superagentteam/*` / `packages/superagentteam-*`；F019.3 已把 env/data/CLI/tool/skill 名切到 `SUPERAGENTTEAM_*` / `~/.superagentteam` / `superagentteam` / `superagentteam_*` / `superagentteam-*`；F019.5 已移除旧 `CODETEAM_*` / `codeteam_*` / `codeteam-*` fallback/alias。F019.4 已完成 repo 改名和 default branch rename（旧 repo URL 301；branch 名不 redirect）；`superagentteam-work` 是当前默认分支。
- 入口：[`SUPERAGENTTEAM.md`](../SUPERAGENTTEAM.md)；旧 [`CODETEAM.md`](../CODETEAM.md) 是 `status: moved` stub。

## 架构文档怎么读

- **先读** [`architecture/0000-architecture-map.md`](architecture/0000-architecture-map.md)：文档角色、阅读顺序、真相源规则。
- **方向/范围**看 `0005`；**V1 target contract** 看 `0007`，**当前实现真相**看 `0019`；**operator 体验**看 `0014`。
- 分册设计看 `0008`/`0009`/`0010`/`0011`/`0013`/`0016`/`0017`。
- `0001`/`0002`/`0003`/`0004`/`0006`/`0012`/`0015` 是历史或参考，不作为实现基线。

## 文档

| 文档 | 内容 |
|---|---|
| [`sop/develop-sop.md`](sop/develop-sop.md) | **SAT 开发 SOP 人类叙事**（机器真相 `sop-definitions/develop-sop.yaml`；F089 / F092） |
| [`SOP.md`](SOP.md) | Clowder 开发 SOP 迁移快照（208 行；不是 SAT 运行时 SOP；项目事实见 `AGENTS.md`） |
| [`design/typography.md`](design/typography.md) | Hub / Workspace 字号标准：以轨迹页为基线，统一 token、可读下限与迁移规则 |
| [`runbooks/F033-local-runtime.md`](runbooks/F033-local-runtime.md) | F033 本地运行 runbook：正式入口、runtime/test 布局、env、端口、Windows 3005（无代理）、故障恢复 |
| [`architecture/0000-architecture-map.md`](architecture/0000-architecture-map.md) | **架构入口**：文档分层、阅读顺序、canonical/source-of-truth 规则、全局不变量与 2026-11-14 检视结论 |
| [`architecture/0001-codeteam-architecture-v1.md`](architecture/0001-codeteam-architecture-v1.md) | `[reference]` 旧总架构：非 runtime 领域参考；runtime/A2A 章节已由 0005/0007 取代 |
| [`architecture/0002-pi-runtime-integration.md`](architecture/0002-pi-runtime-integration.md) | `[reference]` pi 运行时事实参考：SDK/RPC/extension/MCP/durable、L0、context、tool 策略 |
| [`architecture/0003-review-resolutions.md`](architecture/0003-review-resolutions.md) | `[historical]` 三猫评审决议：当时的 P1/P2/P3 处置，当前契约看 0005/0007 |
| [`plans/0001-runtime-hardening.md`](plans/0001-runtime-hardening.md) | 下一阶段硬化计划：artifact/event schema、权限与沙箱、SOP 复用/Design Gate、多 task、memory、eval |
| [`plans/README.md`](plans/README.md) | W0–W8 执行计划索引、顺序、门禁、评审分工 |
| [`plans/0002-w0-w2-foundation.md`](plans/0002-w0-w2-foundation.md) | W0 fork/L0 spike、W1 数据模型、W2 权限/身份/沙箱 |
| [`plans/0003-w3-w4-review-sop.md`](plans/0003-w3-w4-review-sop.md) | W3 独立 review、W4 SOP 复用/Design Gate |
| [`plans/0004-w5-w8-scale-product.md`](plans/0004-w5-w8-scale-product.md) | W5 调度/RPC、W6 memory/observability/eval、W7 Console、W8 GitHub |
| [`plans/0010-w5a-a2a-dispatch-custody.md`](plans/0010-w5a-a2a-dispatch-custody.md) | W5a A2A 投递与球权内核实施计划、投影契约、AC 映射 |
| [`plans/0011-w5b-rpc-worker-runtime.md`](plans/0011-w5b-rpc-worker-runtime.md) | W5b RPC worker runtime 实施计划、worker registry/capacity 投影、AC 映射 |
| [`features/F001-architecture-v1.md`](features/F001-architecture-v1.md) | 本次架构讨论的交付契约、验收标准和非目标 |
| [`features/F002-w0a-foundation-gate.md`](features/F002-w0a-foundation-gate.md) | W0a 下游基线与运行时能力验证：L0/session、skill surface、沙箱/Hub 预检、CI/供应链与 W1 入场门禁 |
| [`features/F003-w0c-daemon-lifecycle.md`](features/F003-w0c-daemon-lifecycle.md) | W0c daemon 最小生命周期：boot ledger、单写者 fence、readiness、lifecycle |
| [`features/F004-w1-control-plane-data-model.md`](features/F004-w1-control-plane-data-model.md) | W1 umbrella：字段继承矩阵、schema foundation、F004a–e 交付切片 |
| [`features/F004a-identity-thread-chat-queue.md`](features/F004a-identity-thread-chat-queue.md) | F004a：identity / thread / chat / queue store 与 queue source 唯一性 |
| [`features/F004b-work-sop-artifacts.md`](features/F004b-work-sop-artifacts.md) | F004b：backlog / SOP / managed-work admission / artifacts / inbox 与原子 dispatch |
| [`features/F004c-runs-stages-credentials.md`](features/F004c-runs-stages-credentials.md) | F004c：task/stage/run/event/credential stores、managed-work bindings 与 multi-target queue cutover |
| [`features/F004d-custody-approval-review.md`](features/F004d-custody-approval-review.md) | F004d：handoff/custody、waits、approval、review/verification、merge、budget/eval/forge delivery |
| [`features/F004e-recovery-read-models.md`](features/F004e-recovery-read-models.md) | F004e：startup recovery、迁移矩阵测试、Console M0 只读 read models |
| [`features/F005-w2-identity-sandbox.md`](features/F005-w2-identity-sandbox.md) | F005：W2 权限/身份/沙箱 kickoff（切片、顺序、待确认项） |
| [`features/F005a-per-run-token.md`](features/F005a-per-run-token.md) | F005a：per-run token 铸造/绑定/撤销、migration 006、header-only、liveness、tombstone sweep |
| [`features/F005b-tool-policy.md`](features/F005b-tool-policy.md) | F005b：工具策略（命令/路径 deny-by-default、git policy、资源 envelope） |
| [`features/F005c-operator-credentials.md`](features/F005c-operator-credentials.md) | F005c：operator 签名凭据、approval/merge 权限门、per-merge service credential、`codeteam auth init` |
| [`features/F005d-sandbox-mvp.md`](features/F005d-sandbox-mvp.md) | F005d：sandbox MVP（bwrap profile、只挂 worktree、网络边界披露） |
| [`features/F005e-threat-matrix.md`](features/F005e-threat-matrix.md) | F005e：命令 audit 接线、die-with-parent 行为测试、W2 威胁矩阵收口 |
| [`features/F006-w3-independent-review.md`](features/F006-w3-independent-review.md) | F006：W3 独立 review / ReviewPolicy / falsifier / exact HEAD 证据链 |
| [`features/F007-w4-sop-gates.md`](features/F007-w4-sop-gates.md) | F007：W4 SOP 复用与点状 gate（worktree/design/review/verify/merge/completion） |
| [`features/F008-w5a-a2a-dispatch-custody.md`](features/F008-w5a-a2a-dispatch-custody.md) | F008：W5a A2A 投递与球权内核（dispatch queue、tool surface、custody/wait） |
| [`features/F009-w5b-rpc-worker-runtime.md`](features/F009-w5b-rpc-worker-runtime.md) | F009：W5b RPC worker harness、worker registry/sticky/re-attach、失败策略 |
| [`features/F010-w5c-scheduling-resources.md`](features/F010-w5c-scheduling-resources.md) | F010：W5c 调度 readiness/DAG、预算、worktree pool/GC、F139 adapter |
| [`features/F011-w5d-runtime-lifecycle-managed-work.md`](features/F011-w5d-runtime-lifecycle-managed-work.md) | F011：W5d daemon lifecycle、deployment wait、managed-work bindings |
| [`features/F012-w6a-memory-evidence.md`](features/F012-w6a-memory-evidence.md) | F012：W6a memory/evidence 回源、独立 memory.db、recall/trigger |
| [`features/F013-w6c-observability-trajectory.md`](features/F013-w6c-observability-trajectory.md) | F013：W6c local trace ring、canonical trajectory、F150/F130 parity、`/ready` |
| [`features/F014-w6b-eval-outcome-harness-eval.md`](features/F014-w6b-eval-outcome-harness-eval.md) | F014：W6b eval/outcome episodes、harness eval lifecycle、eval CLI |
| [`features/F015-a2a-e2e-foundation.md`](features/F015-a2a-e2e-foundation.md) | F015：A2A E2E foundation（composition root、worker A2A tools、terminal resolver、真实 RPC E2E） |
| [`features/F016-w7a-headless-surface.md`](features/F016-w7a-headless-surface.md) | F016：W7a umbrella（A2A ingress E2E、wait scheduler、headless API/Hub 兼容） |
| [`features/F017-a2a-surface-unification.md`](features/F017-a2a-surface-unification.md) | F017：A2A 模型面统一（phase-a-archive；full custody/task-first 坐标已归档为历史输入） |
| [`features/F018-thread-first-runtime.md`](features/F018-thread-first-runtime.md) | F018：A2A runtime v1（AgentConfig config-as-code、Thread/Invocation、post/cross/multi_mention/thread_context、纯 A2A、code delivery 冻结） |
| [`features/F019-superagentteam-rename.md`](features/F019-superagentteam-rename.md) | F019：SuperAgentTeam rename（platform/team/SOP 分层、`@superagentteam/*`、env/data/CLI/tool alias、repo/branch last；F018 R1-0 前置） |
| [`features/F020-thin-hub-m0.md`](features/F020-thin-hub-m0.md) | F020：W7b thin Hub M0（自建 A2A Hub，参考 clowder 设计；classic Hub 可选兼容） |
| [`features/F021-thin-hub-m05-hardening.md`](features/F021-thin-hub-m05-hardening.md) | F021：thin Hub M0.5 hardening（projectPath 校验、relogin 深链接、long-thread/busy-live 证据） |
| [`features/F022-thin-hub-m1-unread.md`](features/F022-thin-hub-m1-unread.md) | F022：W7b thin Hub M1-A — unread/read state（sidebar 未读、per-thread read cursor、跨 tab 收敛） |
| [`features/F023-thin-hub-m1-rename.md`](features/F023-thin-hub-m1-rename.md) | F023：W7b thin Hub M1-B — thread rename（header inline edit、titleSource=user、sidebar 同步） |
| [`features/F024-thin-hub-m1-retry.md`](features/F024-thin-hub-m1-retry.md) | F024：W7b thin Hub M1-C — failed-invocation retry（failed/interrupted 回复重试、复用 requestRetry） |
| [`features/F025-fullstack-a2a-e2e.md`](features/F025-fullstack-a2a-e2e.md) | F025：Full-stack A2A E2E（Hub 创建多 agent、同/跨 thread A2A、multi-mention、真实 provider） |
| [`features/F026-local-dev-auto-login.md`](features/F026-local-dev-auto-login.md) | F026：Local dev auto-login（loopback 直接访问，保留 CSRF；生产默认关闭） |
| [`features/F027-hub-visual-refresh.md`](features/F027-hub-visual-refresh.md) | F027：Hub visual refresh（浅蓝理性工作台、nav rail + thread sidebar、桌面/移动布局；保留 A2A 行为） |
| [`features/F028-assistant-execution-record.md`](features/F028-assistant-execution-record.md) | F028：Assistant execution record（thinking/tool calls 可折叠、live SSE、merged toolEvents canonical） |
| [`features/F029-message-surface-parity.md`](features/F029-message-surface-parity.md) | F029：Hub message surface parity（agent nameplate 宽度、A2A 收件人归属、rich blocks 展示） |
| [`features/F030-account-agent-management.md`](features/F030-account-agent-management.md) | F030：Account & agent management（凭据契约、account 设置页、agent 创建/编辑、worker 隔离） |
| [`features/F031-rich-block-producer.md`](features/F031-rich-block-producer.md) | F031：Rich block producer（agent 创建富块、draft 暂存、settlement 落最终消息、rich-messaging skill） |
| [`features/F032-task-first-legacy-retirement.md`](features/F032-task-first-legacy-retirement.md) | F032：Task-first legacy retirement（archive reference、删除 legacy runtime/shims/tests、保留历史文档） |
| [`features/F033-runtime-startup-worktrees.md`](features/F033-runtime-startup-worktrees.md) | F033：Local runtime startup & worktree isolation（单一入口、runtime/test worktree、固定端口、受管生命周期、Windows proxy） |
| [`features/F034-agent-run-control.md`](features/F034-agent-run-control.md) | F034：Agent run control（有界自动重试、停止运行中 agent、队列说明） |
| [`features/F035-settings-hub.md`](features/F035-settings-hub.md) | F035：Settings hub（侧边栏设置入口、账号/Agents 设置页） |
| [`features/F036-chat-surface-polish.md`](features/F036-chat-surface-polish.md) | F036：Chat surface polish（agent 消息气泡、operator 头像） |
| [`features/F037-thread-first-e2e.md`](features/F037-thread-first-e2e.md) | F037：Thread-first full-feature E2E（后端 A2A 契约、Hub 操作面、真实 provider 链路；用例 → 执行 → bug → 修复） |
| [`features/F038-hub-ui-polish.md`](features/F038-hub-ui-polish.md) | F038：Hub UI acceptance polish（新建对话 plus 去重、thread 头部、停止按钮位置、Settings 导航统一） |
| [`features/F039-conversation-layout-polish.md`](features/F039-conversation-layout-polish.md) | F039：Conversation layout polish（thread 顶部分隔线、agent/operator 名字时间移到气泡上方） |
| [`features/F040-thread-actions-divider.md`](features/F040-thread-actions-divider.md) | F040：Thread row actions & header divider（Clowder 式更多操作菜单、重命名移入列表、分隔线下移） |
| [`features/F041-tunnel-hub-access.md`](features/F041-tunnel-hub-access.md) | F041：Tunnel access for the Hub（Vite allowedHosts + daemon 额外 browser origins） |
| [`features/F042-session-csrf-recovery.md`](features/F042-session-csrf-recovery.md) | F042：Session/CSRF recovery（daemon 重启后自动刷新 CSRF 并重试） |
| [`features/F043-a2a-parallel-dispatch.md`](features/F043-a2a-parallel-dispatch.md) | F043：A2A parallel dispatch & post_message surface（multi-mention 并发/快照、气泡设计） |
| [`features/F044-a2a-route-layer.md`](features/F044-a2a-route-layer.md) | F044：A2A route & execution ownership（AgentRouter/routeParallel/routeSerial、parallel barrier、单 target serial 前后处理、T2 ownership） |
| [`features/F045-a2a-context-history.md`](features/F045-a2a-context-history.md) | F045：A2A context/history parity（delivery cursor、upToSeq、includeSourceMessageId、preflight invalid） |
| [`features/F046-a2a-tools-multi-mention.md`](features/F046-a2a-tools-multi-mention.md) | F046：A2A tools & multi-mention parity（rich block tool、aggregate/callback/status、auto-delivery、MessageDispatchSummary） |
| [`features/F047-a2a-data-api-parity.md`](features/F047-a2a-data-api-parity.md) | F047：A2A data/API/naming parity（DDL、store API、命名映射、验收措辞） |
| [`features/F048-a2a-queue-concurrency.md`](features/F048-a2a-queue-concurrency.md) | F048：A2A queue/concurrency/recovery parity（bounded concurrent drain、tracker API/抢占、长 turn 不阻塞） |
| [`features/F049-a2a-message-surface.md`](features/F049-a2a-message-surface.md) | F049：A2A message surface parity（私有气泡、multi-mention 汇总卡） |
| [`features/F050-a2a-parity-guard.md`](features/F050-a2a-parity-guard.md) | F050：A2A parity guard & live acceptance（parity suite、architecture delta guard、audit A–F 收口、隔离 live） |
| [`features/F051-daemon-module-layout.md`](features/F051-daemon-module-layout.md) | F051：Daemon module layout refactor（按 0020 移动/拆分目录、composition root 外置、layout guard） |
| [`features/F052-markdown-rendering.md`](features/F052-markdown-rendering.md) | F052：Markdown-rendered agent messages（react-markdown/GFM、长消息折叠、@mention 高亮） |
| [`features/F053-queue-steer.md`](features/F053-queue-steer.md) | F053：Queue steer（queued 消息「接进当前回复」/「停下并处理这条」，单目标 claim、sibling 保留） |
| [`features/F054-session-chain-full-seal.md`](features/F054-session-chain-full-seal.md) | F054：Session chain & full seal（chain 读模型、手动封存 transcript/确定性 digest、Sessions 面板） |
| [`features/F055-runtime-observability.md`](features/F055-runtime-observability.md) | F055：Thread-first runtime observability（trace/metrics/logs 重基、A2A 主链埋点、telemetry API + Hub 面板） |
| [`features/F056-interactive-rich-block-response.md`](features/F056-interactive-rich-block-response.md) | F056：Interactive rich-block responses（选项点击后作为用户消息返回给 agent，block 状态持久化） |
| [`features/F057-workspace-explorer.md`](features/F057-workspace-explorer.md) | F057：Workspace Explorer v1（thread 右侧只读文件树 + Markdown/代码/图片/音频查看器） |
| [`features/F058-thread-artifacts.md`](features/F058-thread-artifacts.md) | F058：Thread Artifacts（thread 内 rich-block 产物聚合 + Workspace「产物」tab） |
| [`features/F059-invocation-trajectory.md`](features/F059-invocation-trajectory.md) | F059：Invocation Trajectory（canonical 账本投影的人形轨迹 + Workspace「轨迹」tab） |
| [`features/F060-hub-live-render-isolation.md`](features/F060-hub-live-render-isolation.md) | F060：Hub live-stream render isolation（流式 token 只重渲染当前回复，历史消息不参与） |
| [`features/F061-e2e-trigger-guard.md`](features/F061-e2e-trigger-guard.md) | F061：E2E trigger guard（UI/runtime 源变更必须声明 U/B 证据；新 feature 必须带 AC-E2E） |
| [`features/F062-thread-cache-reading-position.md`](features/F062-thread-cache-reading-position.md) | F062：Thread cache & reading position（内存缓存 + IndexedDB 冷启动 + 固定到最新） |
| [`features/F063-runtime-preview-web.md`](features/F063-runtime-preview-web.md) | F063：Runtime preview web（生产构建替代 Vite dev，降低隧道刷新耗时） |
| [`features/F064-e2e-backfill.md`](features/F064-e2e-backfill.md) | F064：E2E backfill（审计已交付 U 层 feature，补真实浏览器 E2E） |
| [`features/F065-workspace-right-rail.md`](features/F065-workspace-right-rail.md) | F065：Workspace 右侧栏（Observability / Session chain / 文件统一入口） |
| [`features/F066-workspace-search.md`](features/F066-workspace-search.md) | F066：Workspace 搜索（全文内容 + 文件名模糊） |
| [`features/F067-workspace-links.md`](features/F067-workspace-links.md) | F067：Workspace 联动（路径/行号跳转、diff 打开文件、选中引用） |
| [`features/F068-syntax-highlight.md`](features/F068-syntax-highlight.md) | F068：Workspace 代码语法高亮 |
| [`features/F069-diff-viewer.md`](features/F069-diff-viewer.md) | F069：Workspace diff 可视化（side-by-side / unified） |
| [`features/F070-workspace-workbench.md`](features/F070-workspace-workbench.md) | F070：Workspace Workbench（拖拽/全屏/多页 + VSCode 式文件页） |
| [`features/F071-workspace-editing.md`](features/F071-workspace-editing.md) | F071：Workspace 文件编辑（写接口 + 编辑会话 + 冲突/审计） |
| [`features/F072-thread-settings.md`](features/F072-thread-settings.md) | F072：Thread 设置 P0（设置面板 / 置顶收藏 / 软删除回收站 / 标签） |
| [`features/F073-thread-routing-goal.md`](features/F073-thread-routing-goal.md) | F073：Thread P1（默认 agent 路由 + local-only 对话目标） |
| [`features/F074-settings-ux-thinking.md`](features/F074-settings-ux-thinking.md) | F074：Settings UX 统一 + Agent 思考强度；follow-up：Settings/Thread 共享列表宽度、单分界线、去 eyebrow/返回按钮 |
| [`features/F075-a2a-post-message-parity.md`](features/F075-a2a-post-message-parity.md) | F075：A2A post_message parity（tool-time admission + reply semantics） |
| [`features/F076-execution-row.md`](features/F076-execution-row.md) | F076：Execution row — Clowder 新版运行 / 停止 / 排队 / steer UI |
| [`features/F077-queue-anchor-cap-and-row-width.md`](features/F077-queue-anchor-cap-and-row-width.md) | F077：Failed queue anchor cap leak + execution row width |
| [`features/F078-provider-retry-diagnostics.md`](features/F078-provider-retry-diagnostics.md) | F078：Provider failure retry policy + error diagnostics |
| [`features/F079-composer-mentions-images.md`](features/F079-composer-mentions-images.md) | F079：Composer @ mention picker + image attachments |
| [`features/F080-message-actions.md`](features/F080-message-actions.md) | F080：Message actions — select / reply / branch / delete / more |
| [`features/F081-trajectory-ux.md`](features/F081-trajectory-ux.md) | F081：Trajectory UX v2 — 独立 Workspace 入口 + 消息气泡轨迹 + 可读调用 |
| [`features/F082-trajectory-semantic.md`](features/F082-trajectory-semantic.md) | F082：Trajectory v3 — session/token context + semantic model/tool timeline；F082.1（implemented，PR #629 merged `2997d5825`）轨迹详情 agent system prompt 观察（pi session `role:"system"` sections 重放 + SAT L0 hash 对账） |
| [`features/F083-workspace-artifacts-center.md`](features/F083-workspace-artifacts-center.md) | F083：Workspace 产物中心（当前会话/全局、下载、跳源、在文件系统打开） |
| [`features/F084-thread-sidebar-clowder-parity.md`](features/F084-thread-sidebar-clowder-parity.md) | F084：Thread sidebar & new conversation Clowder parity（项目分组/折叠、新建对话项目选择/置顶/默认 Agent、去 tab 蓝条；follow-up #3：两行 thread 行/统一顶栏/PROJECTS 工具条） |
| [`features/F085-thread-ui-follow-up.md`](features/F085-thread-ui-follow-up.md) | F085：F084 follow-up #1（文件夹浏览选择项目、会话行去路径、tab 细蓝边框、上滚自动加载历史） |
| [`features/F086-scheduled-trigger-engine.md`](features/F086-scheduled-trigger-engine.md) | F086：Scheduled Trigger Engine v1（once/cron、fire admission、message+queue delivery、run ledger、recovery） |
| [`features/F087-hold-ball.md`](features/F087-hold-ball.md) | F087：Agent hold ball（F086 scheduler consumer；有界自唤醒等待；timer/command/event 分期） |
| [`features/F088-message-receipts.md`](features/F088-message-receipts.md) | F088：Message receipts（Clowder-style per-target delivery/reply receipt；用户/agent 消息回执 + 看回复/跳到原文） |
| [`features/F089-sop-platform.md`](features/F089-sop-platform.md) | F089：SOP 平台化（机器定义、三层 skill、agent + thread binding、四角色、6 stage、acceptance completion gate；F092 动态选人；Clowder→SAT 隔离映射） |
| [`features/F090-approval-hub-needs-me.md`](features/F090-approval-hub-needs-me.md) | F090：Approval Hub / Needs Me（Clowder F246/F310 调研；通用 approval.request producer、operator-only decide、receipt、Needs Me 读投影；design gate） |
| [`features/F091-system-prompt-builder.md`](features/F091-system-prompt-builder.md) | F091：SAT SystemPromptBuilder（L0 / identity / A2A / governance / role contract；worker `--append-system-prompt`，不替代 pi 默认 prompt） |
| [`features/F092-multi-agent-sop-roles.md`](features/F092-multi-agent-sop-roles.md) | F092：多 agent SOP 角色（role slot、能力/风险路由、多架构师讨论、单点 gate 责任；0022 §2.6 的 v2） |
| [`features/F093-per-session-l0-context.md`](features/F093-per-session-l0-context.md) | F093：Per-session L0 分层与动态 turn context（implemented — F093.1 L0、F093.2 12-hook pipeline、F093.3 只读 `list_agents` + 精简 thread roster 全合入） |
| [`features/F094-prompt-assets.md`](features/F094-prompt-assets.md) | F094（implemented）：Prompt 资产统一 — L0 全模板化 + `assets/l0` + `assets/sop-assets` + 资产总表 `0024` |
| [`features/F095-task-board.md`](features/F095-task-board.md) | F095（implemented）：Task 任务板 — thread-scoped 工作项 + A2A 工具/API/Hub 面板 + 与 F086 定时任务的可选链接（DP-F095 5=A） |
| [`features/F096-pr-ci-tracking.md`](features/F096-pr-ci-tracking.md) | F096（implemented）：PR / CI 跟踪并入 Task — `kind=pr_tracking` + `gh` 轮询 + 变化唤醒（DP-F096 5=A） |
| [`features/F097-taskitem-v2-model.md`](features/F097-taskitem-v2-model.md) | F097（implemented）：TaskItem v2 — 采用 Clowder TaskItem 的统一任务模型（普通任务/契约任务/PR 跟踪任务/Issue 跟踪任务）+ migration 025（拆分计划 `plans/0076`；实施计划 `plans/0077`；报告 `reports/2026-12-19-f097-taskitem-v2.md`） |
| [`features/F098-contract-task.md`](features/F098-contract-task.md) | F098（implemented）：契约任务 — entrustedWork 合同行为（创建 / 进度 / 证据化关闭；实施计划 `plans/0078`；报告 `reports/2026-12-19-f098-contract-task.md`） |
| [`features/F099-issue-tracking.md`](features/F099-issue-tracking.md) | F099（implemented）：Issue 跟踪任务 — `kind=issue_tracking` + `gh issue view` 轮询 + 评论双游标 + 唤醒（实施计划 `plans/0079`；报告 `reports/2026-12-19-f099-issue-tracking.md`） |
| [`features/F100-unified-await.md`](features/F100-unified-await.md) | F100（implemented）：统一等待契约升级 — `TaskAwaitState`（多谓词 any-of / baseline 冻结 / generation 换代 / 一次性 outcome；实施计划 `plans/0080`；报告 `reports/2026-12-19-f100-unified-await.md`） |
| [`features/F101-pr-tracking-enhancements.md`](features/F101-pr-tracking-enhancements.md) | F101（implemented）：PR 跟踪增强 — inline review comments + 评论分页 + 停止/恢复体验（实施计划 `plans/0081`；报告 `reports/2026-12-19-f101-pr-tracking.md`） |
| [`features/F102-execution-handoff.md`](features/F102-execution-handoff.md) | F102（implemented）：执行绑定 + 任务交接 — `executionRef` / `ownerRevision` / ordinary handoff（migration 026；实施计划 `plans/0082`；报告 `reports/2026-12-19-f102-task-handoff.md`） |
| [`features/F103-cross-thread-dispatch.md`](features/F103-cross-thread-dispatch.md) | F103（implemented）：跨 thread 派活 + dispatchGate — `detectedFeatureIds` / `dispatchGate` / task-linked dispatch（migration 027；实施计划 `plans/0083`；报告 `reports/2026-12-19-f103-cross-thread-dispatch.md`） |
| [`features/F104-action-lease.md`](features/F104-action-lease.md) | F104（implemented）：任务执行租约 — Action Lease（safe_wait / generation / replace / holder 执行绑定；migration 028；实施计划 `plans/0084`；报告 `reports/2026-12-20-f104-action-lease.md`）+ **F104.2**（return/release + 全局 Custody 页 + `list_custody`；migration 029；实施计划 `plans/0086`；报告 `reports/2026-12-20-f104.2-lease-return-custody.md`） |
| [`features/F105-task-base-skill.md`](features/F105-task-base-skill.md) | F105（implemented）：Task base skill — SAT 任务系统基础 skill（`superagentteam-task`；实施计划 `plans/0085`；报告 `reports/2026-12-20-f105-task-base-skill.md`） |
| [`features/F106-feature-index.md`](features/F106-feature-index.md) | F106（implemented）：Feature index — `feat_index` 等价工具（按 F 号 / 关键词 / 状态查 BACKLOG + feature 文档 + plans；实施计划 `plans/0087`；报告 `reports/2026-12-21-f106-feature-index.md`） |
| [`features/F107-workflow-board.md`](features/F107-workflow-board.md) | F107（implemented）：Workflow board 读取 + checks — `get_workflow_sop` 等价读模型 + 4 项 checks + feature/BACKLOG 关联（实施计划 `plans/0088`；报告 `reports/2026-12-21-f107-workflow-board.md`） |
| [`features/F108-review-tooling.md`](features/F108-review-tooling.md) | F108（implemented）：Review 工具化 — review packet / exact-HEAD verdict / consumption / receive-review 闭环（实施计划 `plans/0089`；报告 `reports/2026-12-21-f108-review-tooling.md`） |
| [`features/F109-memory-redesign.md`](features/F109-memory-redesign.md) | F109（implemented v1）：Memory 重新设计 — thread-first 证据记忆（Clowder 调研；docs/messages/sessions 三源 + A2A 三工具 + T11 turn-context cues + eval；F109.1–.3 已合入部署；F109.4 v2 未立项） |
| [`features/F110-memory-hub-page.md`](features/F110-memory-hub-page.md) | F110（implemented，PR #575 merged `0f7260ae6`）：Memory Hub 页面 — 只读证据记忆浏览（覆盖度 / 检索 / drill-down / 索引健康；4 个只读 `/api/memory/*`；`/memory` standalone 页；runtime bootSequence 288；设计稿 `docs/design/F110/` + e2e 截图；计划 `plans/0093`） |
| [`features/F111-sop-observability.md`](features/F111-sop-observability.md) | F111（implemented，PR #578 merged `ff7f7ecd1`）：022 口径对齐 + SOP 可观测 — predicate 诚实边界、trajectory `sopTrace` 读模型、`sop.*` 本地 JSONL 事件、Hub `TrajectoryPane` SOP 审计块、`check:sop-doc-sync`；runtime bootSequence 290；计划 `plans/0094` |
| [`features/F112-propose-thread.md`](features/F112-propose-thread.md) | F112（implemented，Phase 1 PR #582 merged `4d6b62d` + Phase 2 PR #585 merged `22e62a5a6`）：Thread 提议 — agent `propose_thread`（operator 审批后创建；Phase 2 Clowder F128 对齐：approval-time edit / revision request / parentThreadId / reportingMode / declaredWorkMode / 主 Thread 回报头 / #ideate 并行 wake / pin；migration 030；runtime bootSequence 298；计划 `plans/0095`） |
| [`features/F113-workspace-navigate.md`](features/F113-workspace-navigate.md) | F113（implemented，PR #590 merged `828ff4e16`）：Workspace 导航 — agent `superagentteam_workspace_navigate`（open/reveal + SSE 投递 + ack；Hub Workspace 面板联动；runtime bootSequence 300） |
| [`features/F114-preview-open.md`](features/F114-preview-open.md) | F114（implemented，PR #591 merged `777f573de`）：页面预览 — Hub PreviewPanel（iframe + URL/刷新/新窗口/窄屏）+ agent `superagentteam_preview_open`（loopback + 端口白名单 + SSE + ack；runtime bootSequence 301） |
| [`features/F115-publish-image.md`](features/F115-publish-image.md) | F115（implemented，PR #593 merged `5aef53368`）：发布图片 — agent `superagentteam_publish_image`（workspace 图片 → AttachmentStore → media_gallery 消息 + artifact 投影 + 幂等；runtime bootSequence 302） |
| [`features/F116-propose-session-handoff.md`](features/F116-propose-session-handoff.md) | F116（implemented，PR #595 merged `da8d34b8c`）：Session 接力 — agent `superagentteam_propose_session_handoff`（F090 approval → seal `cat_initiated_handoff` → migration 031 note → 下一段 T12 注入；runtime bootSequence 303） |
| [`features/F117-start-vote.md`](features/F117-start-vote.md) | F117（implemented，PR #598 merged `29e8b0bb2`）：多猫投票 — `superagentteam_start_vote` / `superagentteam_cast_vote`（migration 032 votes + prompt/result card + 全员/超时收口 + initiator wake；runtime bootSequence 304） |
| [`features/F118-session-seal-clowder-parity.md`](features/F118-session-seal-clowder-parity.md) | F118（implemented，PR #600 merged `a0f705624`）：Session seal Clowder 对齐 — context health/auto-seal 策略、T13 bootstrap、unseal/restore、handoff 频控、resume circuit breaker（migration 033；runtime bootSequence 306） |
| [`features/F119-skill-migration-base-layering.md`](features/F119-skill-migration-base-layering.md) | F119（implemented）：Skill migration — 8 个开发相关 Clowder skill 迁移为 SAT-native base skill + 与开发 SOP 无关的通用 skill 统一升 base（40 skills = 27 base / 13 SOP；SOP v0.10.0） |
| [`features/F120-worktree-lifecycle.md`](features/F120-worktree-lifecycle.md) | F120（implemented，PR #607 merged `35bf1bb91`）：Worktree lifecycle — repo CLI `worktree:new` / `bind-pr` / `inventory` / `finish` / `trim`（base 同步、在飞 PR 重叠、端口/数据目录隔离、review TTL 沙盒、released/retained 回执；runtime bootSequence 312；计划 `plans/0098`） |
| [`features/F121-sop-rule-audit-narrow-eval.md`](features/F121-sop-rule-audit-narrow-eval.md) | F121（implemented，PR #609 merged `f4182885215f`）：SOP 规则体检 + command evidence 窄求值 — 50 = 49 `manual_only` + 1 `quality-evidence` `command_pattern`；tool isError / 命令 trace / 窄 evaluator / `get_workflow_sop.ruleEvaluation` 只读 advisory（runtime bootSequence 314；计划 `plans/0099`） |
| [`features/F122-cloud-context-blind-review.md`](features/F122-cloud-context-blind-review.md) | F122（implemented，PR #611 merged `1c1c191b396a`）：Cloud context-blind review（DP-SOP-3）— GitHub Actions 显式触发 + 只读冻结 diff + typed verdict + 幂等 PR comment + merge-gate 封板协议；operator 配 secret/vars + label 后首次 live dogfood（计划 `plans/0100`） |
| [`features/F123-external-project-sop-overlay.md`](features/F123-external-project-sop-overlay.md) | F123（done）：开发 SOP 外部项目化 — F123.1 只读 `ProjectProfile` + T14 overlay + `projectProfile` 读模型；F123.2 外部项目与 SAT 对等 + 默认写入治理/文档 + 稳定 projectId + 项目记忆隔离（home `dataDir/memory.db` / 外部 `projects/<projectId>/memory.db`）+ develop-sop v0.13.0；PR #620/#621/#622 merged，runtime `b8f196f1afa7`（boot 320）（计划 `plans/0101`） |
| [`features/F124-cloud-review-loop.md`](features/F124-cloud-review-loop.md) | F124（implemented）：Cloud review loop — 本地触发 CLI + `Cloud Review` check + `(head, round)` typed comment + daemon parser / PR tracking `cloudReview` / `cloud_review_result` wait + merge-gate D2=B 消费与 round ≥ 5 封板 |
| [`features/F125-mission-hub.md`](features/F125-mission-hub.md) | F125（done）：Mission Hub — 项目/工作流总览看板（只读投影：项目、feature、活跃 SOP threads、待审批、阻塞任务）+ `GET /api/mission-hub` + `/mission-hub` 页 + 截图；PR #624 merged `95c470226c8c`，runtime `95c470226c` boot 322（计划 `plans/0102`） |
| [`features/F126-external-project-stage-skills.md`](features/F126-external-project-stage-skills.md) | F126（done）：外部项目 SOP stage skills 项目化 — stage skills 先读 `superagentteam.project.yaml` / `AGENTS.md`，按 `worktree.mode` / profile 分支 / commands / review authority 执行；SAT CLI/端口/checks 条件化；merge-gate 支持 local-only 与项目原生 PR/merge；`console-dev` 限定 SAT Console；PR #626 merged `6fa2336cbe28`，PR + post-merge CI 7/7 绿，隔离栈 3210/3211 验证通过（计划 `plans/0103`） |
| [`features/F127-external-project-onboarding-gaps.md`](features/F127-external-project-onboarding-gaps.md) | F127（done）：外部项目 onboarding 缺口修复 — git remote URL fallback 探测 `vcs.provider/repository`（凭据剥离）、空仓 unborn HEAD 初始 commit 引导（profile warning + overlay + AGENTS，commit 后自动移除）、thread 创建/SOP 绑定触发项目记忆刷新；PR #628 merged `da2ba8bec39a`，runtime 部署 `da2ba8bec` boot 324（计划 `plans/0104`） |
| [`features/F128-system-prompt-slimming.md`](features/F128-system-prompt-slimming.md) | F128（implemented，PR #643 merged `c86ec39bc`）：System prompt 精简 — skills 重分层（8 skill 移 SOP → 19 base + 21 SOP，SOP v0.14.0）/ SAT tools base×SOP loadout（29+9，worker `--tools` + credential 同源）/ L0 中文去重（system prompt 8,554→5,316 tokens，−37.8%；runtime boot 335） |
| [`features/F129-runtime-defect-fixes.md`](features/F129-runtime-defect-fixes.md) | F129（implemented）：SOP 测试暴露运行时缺陷修复 — prompt timeout 可配 + inactivity 语义（默认 600s）/ claim 租约续租 + provider-phase 自动重试 / 空 targets anchor 30d TTL 清理 / `runtime end` 有界关闭；计划 `plans/0105` |
| [`features/F130-review-result-return-routing.md`](features/F130-review-result-return-routing.md) | F130（in-progress）：review_gate 结果自动回到检视发起方 — approved / changes_requested / blocked 均唤醒 requester（通常 coder），由 coder 发起 merge / 修复；T2 flush + 同 turn 显式路由去重；计划 `plans/0106` |
| [`features/F131-trajectory-full-history.md`](features/F131-trajectory-full-history.md) | F131（implemented，PR #651 merged `0b7512e55`）：轨迹加载全部历史 — thread-trajectory `before` cursor 分页（keyset）+ `nextCursor`，Hub 加载更早/加载全部 + focus 自动跨页定位；live 141 轮 3 页取尽；runtime boot 351 |
| [`features/F132-thread-load-perf.md`](features/F132-thread-load-perf.md) | F132（implemented，PR #653 merged `5b054050`）：thread 打开性能优化 — `sendJson` br/gzip 压缩（≥1KB）+ `GET /api/messages?lean=1` 截断 thinking/去 tool args+result + `GET /api/messages/:id` 详情 + web 展开按需加载；4.66MB → 335KB lean → 54KB brotli |
| [`features/F133-memory-projects-ui.md`](features/F133-memory-projects-ui.md) | F133（implemented，PR #655 merged `41c2cae7`）：Memory Hub 外部项目记忆切换 — `GET /api/memory/projects` + Memory 页项目选择器 + `projectPath` 透传（status/search/recent/items） |
| [`features/F134-sop-gate-freshness.md`](features/F134-sop-gate-freshness.md) | F134（implemented，PR #657 merged `259d66be3`）：SOP gate 上下文新鲜度保护 — 运行中到达的 operator 消息阻止旧 turn 落 gate（F-12 A 方案） |
| [`features/F135-prompt-order.md`](features/F135-prompt-order.md) | F135（implemented，PR #659 merged `e6d7a40c6`）：当前 turn 置尾 + 最近历史窗口 — F-14 prompt 组装顺序修复（recent window + tombstone + T15 Current turn + 历史字符预算） |
| [`features/F136-thread-feature-links.md`](features/F136-thread-feature-links.md) | F136（implemented，PR #661 merged `8b56e5f30`）：持久 thread↔feature 关联 — thread.featureIds + Mission Hub 按它显示（多 feature 共用 thread / 一 feature 多 thread） |
| [`features/F137-workspace-git-changes.md`](features/F137-workspace-git-changes.md) | F137（implemented，PR #663 merged `0a363dcc9`）：Workspace「变更 / Git」面 + 产物补 PR 来源 — 参考 Clowder 实现 workspace diff/git 路由与面板 |
| [`features/F138-implicit-target-priority.md`](features/F138-implicit-target-priority.md) | F138（implemented，PR #665 merged `b30765b35`）：隐式 target 优先级对齐 Clowder + SOP lead 兜底（F-19）— 显式 > 连续性 > thread preferredAgents > SOP lead > participants > default；`sop-definition@v1` 增 `lead_role`（v0.15.0） |
| [`features/F139-fix-rightrail-workspace-api-wiring.md`](features/F139-fix-rightrail-workspace-api-wiring.md) | F139（implemented，PR #667 merged `950091b93`）：fix — RightRail 变更/Git 面板未接 workspaceApi（ThreadPage 漏传 prop → 「Workspace API 不可用」）— ThreadPage 补传 + 两 pane 默认回落实 api + ThreadPage 真实路径回归测试 |
| [`features/F140-workspace-panes-redesign.md`](features/F140-workspace-panes-redesign.md) | F140（implemented，PR #669 merged `6015d5747`）：Workspace 三面（变更 / 产物 / Git）重设计 + 产物补「文件改动」来源（Clowder filesTouched parity）— `collectThreadArtifacts` 新增 file-touch 来源（toolEvents write/edit/delete）、`fileOps?`、全 token 三面样式重做 |
| [`features/F141-workspace-pane-polish.md`](features/F141-workspace-pane-polish.md) | F141（implemented，PR #671 merged `1f40bc332`）：Workspace 三面打磨 — 产物内容预览（file-touch 读文件：Markdown/源码/图片 + 二进制回退）+ 紧凑 `.st-artifact-action` 操作按钮 + Git 提交内联展开 + 提交 diff（git-show `-m --first-parent`、256k 截断） |
| [`features/F142-sop-contract-task-and-task-ui.md`](features/F142-sop-contract-task-and-task-ui.md) | F142（implemented，PR #673 merged `2eacbdea`）：SOP 契约任务要求（develop-sop 0.16.0 `kickoff-contract-task` / `completion-contract-close` + feat-lifecycle skill）+ Task 面类型 chip（四类）/ 去 done 删除线 / 窄栏拆行 + /tasks 单筛选 + task skill 去猫化 |
| [`features/F143-tasks-page-redesign.md`](features/F143-tasks-page-redesign.md) | F143（implemented，PR #675 merged `7685d7ca7`，延伸 PR #677 merged `85f4121ab`）：Tasks 页面重设计 — 状态折叠分组（进行中/阻塞中/待办/已完成/已归档）+ 搜索 + 任务类型/负责人筛选 + 页内创建任务 + 复用到 workspace 任务面板（`TasksPane`，共用 `taskBoard.tsx`，pane 待办默认展开 + `sat-tasks-pane-collapsed-v1`）（设计稿 `docs/design/F143/`，runtime 实测截图 `f143-runtime-tasks-*.png` / `f143-pane-live-*.png`） |
| [`features/F144-mcp-surface-governance.md`](features/F144-mcp-surface-governance.md) | F144（implemented，PR #679 merged `47229e08d`）：SAT MCP 边界与治理 — Clowder MCP 调研 + pi v1.4.0 MCP 评估 + Phase 1 MCP client（host `mcp.json` + `superagentteam mcp` CLI + wrapper extension + loadout/pool/notify）+ 外部 Playwright MCP；Phase 2 SAT MCP server 条件性 |
| [`features/F145-sop-workspace-page.md`](features/F145-sop-workspace-page.md) | F145（implemented，PR #680 merged `65e182b49`；follow-up PR #685 merged `e44add8ea`；round 2 PR #688/#689 merged `febe44b3`/`ab6d002f`）：Workspace SOP 页面 — 当前 thread 的 SOP 轨迹图（6 stage 路径 + gate 决策 + 全量 stage 角色流转 roleFlow + 关联 feature 全量 + per-feature 轨迹切换器 + 全部轮次（可折叠）+ 健康；新 API `GET /api/threads/:threadId/workflow-sop`，共享 `buildWorkflowSopView`；Workspace keep-alive 切 tab 不重载；设计稿 `docs/design/F145/`，runtime 实测截图 `f145-sop-page-live-*.png`） |
| [`features/F146-sop-decision-flow.md`](features/F146-sop-decision-flow.md) | F146（implemented，PR #691 merged `dff75cef8`）：拍板流程 — operator 决策用 interactive rich block 呈现（选项 / 「其他（自行输入）」自填）；SOP 0.17.0 规则 + skills + architect prompt |
| [`features/F147-frontend-delivery-evidence.md`](features/F147-frontend-delivery-evidence.md) | F147（implemented，PR #692 merged `bd9bc298e`）：前端交付证据 — 涉前端设计稿必须基于 HTML + Playwright MCP 截图交 operator review；验收必须端到端体验 + 截图 / 录屏；SOP 0.18.0 规则 + skills + prompts |
| [`features/F148-single-bubble-response.md`](features/F148-single-bubble-response.md) | F148（implemented，PR #694 merged `7a153fe40`）：响应单气泡 — 正文跨 assistant 消息累积（Clowder textParts append 语义）+ publish_image 挂当前响应 rich block（不再独立消息） |
| [`features/F149-image-lightbox.md`](features/F149-image-lightbox.md) | F149（implemented，PR #696 merged `ab9a32c3c`）：图片点击放大 — 聊天图片（media_gallery / 附件图片）点击弹全屏 lightbox（contain 放大 + caption + 查看原图 + ✕/ESC/背景关闭）；设计稿 `docs/design/F149/` |
| [`features/F150-batch-interactive-group-submit.md`](features/F150-batch-interactive-group-submit.md) | F150（implemented，PR #700 merged `204ee32fb`）：拍板批量提交 — interactive `groupId` 同组一次提交（一条用户消息 / 一次 wake）；SOP 0.19.0 |
| [`features/F151-protocol-records-fold.md`](features/F151-protocol-records-fold.md) | F151（implemented，PR #700 merged `204ee32fb`；follow-up PR #701 merged `e1bebbabd`）：协议记录折叠 — 同 turn 的 ack/verdict/gate/dispatch 记录折叠进 response 气泡（details · N 条），a2a 卡片不折叠；jump（含 SOP 页「查看签核消息」`?message=`）自动展开 + 高亮 + 滚动到记录；round 2 PR #703 merged `5342a322c`（每条记录独立折叠在「执行记录」下面 + 具体命名 + post_message 折叠；cross_post 不变）；PR #705 merged `07c276845`（记录正文去内层展开；长文本末尾 icon 收起） |
| [`features/F152-playwright-skill.md`](features/F152-playwright-skill.md) | F152（implemented，PR #711 merged `87661e240`）：SAT Playwright skill（base）— Playwright MCP 真实浏览器走查（允许根 / 证据路径 / 五期踩坑）+ e2e 测试最佳实践（吸收上游 currents-dev 实践并按 SAT 改写 + SAT harness 接线）；catalog 41 skills（20 base / 21 SOP）；round 2（2027-01-03）：吸收上游并适配 SAT（删路由索引 → SKILL.md 重写 + 4 篇 refs + MIT 署名）— PR #716 merged `14cc86030`（boot 400） |
| [`features/F153-trajectory-turn-prompt.md`](features/F153-trajectory-turn-prompt.md) | F153（implemented，PR #712 merged `af6683e1a`；follow-up PR #714 merged `0459d0098`）：轨迹显示每 turn 注入的 prompt — pi transcript `role:"user"` 重放（turn 窗口内），H2 分段 + 有界截断（段 32k / 总 128k，超限头 96k + 尾 32k），Hub `TrajectoryPane` 每个 agent 增「本轮提示词」（`Current turn` 默认展开、复制）/「追加提示」折叠块；runtime boot 399，live 复核通过 |
| [`plans/0015-w6c-observability-trajectory.md`](plans/0015-w6c-observability-trajectory.md) | W6c observability/trajectory 实施计划与 AC 映射 |
| [`plans/0018-f016a-a2a-ingress-e2e.md`](plans/0018-f016a-a2a-ingress-e2e.md) | F016a：8 类 ingress × scenario real RPC E2E、P0 工具面、withdraw/parallel/loop guard |
| [`plans/0020-f018-thread-first-runtime.md`](plans/0020-f018-thread-first-runtime.md) | F018：A2A runtime v1 R0-R5、AgentConfig/Registry、schema/migration、same/cross-thread post、multi_mention fan-out、验收与回滚 |
| [`plans/0021-f018-r1-execution.md`](plans/0021-f018-r1-execution.md) | F018 R1 执行计划：greenfield baseline、Clowder-style shared/domains、legacy code/docs move、R1-0 + R1-a–d、R2–R5 门禁 |
| [`plans/0022-codeteam-web-surface.md`](plans/0022-codeteam-web-surface.md) | W7b web surface 目录设计：Next/React、domains、shared DTO、API/WS 边界 |
| [`plans/0023-f019-superagentteam-rename.md`](plans/0023-f019-superagentteam-rename.md) | F019 SuperAgentTeam rename 执行计划：命名矩阵、包/文档/env/data/CLI/tools 分阶段、repo/branch last、兼容与回滚 |
| [`reuse/REUSE-MATRIX.md`](reuse/REUSE-MATRIX.md) | clowder 323 篇 feature 的复用矩阵：以 35 个 ownership cell 为主分类、R0/R1/R2/N1/N2、P0/P1-active/P1-defer/Drop |
| [`plans/0006-clowder-reuse-plan.md`](plans/0006-clowder-reuse-plan.md) | feature 复用盘点执行计划：Batch 0 cell 盘点、Batch 1 P0 10 cells + `sop-bulletin` slice、Batch 2 P1-active 10 cells、Batch 3 P1-defer + Drop |
| [`reuse/README.md`](reuse/README.md) | P0 复用决策卡索引（10 张 cell 卡 + `sop-bulletin` slice，2026-10-24 operator 已签） |
| [`lessons/README.md`](lessons/README.md) | 已交付工作的耐久教训：现象/根因/guardrail 索引 |
| [`architecture/0004-reuse-architecture-review-plan.md`](architecture/0004-reuse-architecture-review-plan.md) | `[historical]` 复用架构梳理计划：结果以 `reuse/` 和 0005/0007/0019 为准 |
| [`architecture/0005-thread-first-runtime.md`](architecture/0005-thread-first-runtime.md) | **方向/范围（accepted）**：thread-first、纯 A2A 四工具、无 Task/custody/code delivery；目标机制看 0007，当前实现看 0019 |
| [`architecture/0006-task-first-legacy.md`](architecture/0006-task-first-legacy.md) | `[legacy-reference]` Task-first legacy inventory：识别旧模块/表/工具，防止误导新开发 |
| [`legacy/task-first/INDEX.md`](legacy/task-first/INDEX.md) | `[legacy]` Task-first code/docs 统一边界：旧代码路径、旧文档移动规则、canonical 替代映射 |
| [`architecture/0007-a2a-runtime-chain.md`](architecture/0007-a2a-runtime-chain.md) | A2A runtime v1 target design（历史）：Clowder 对齐 + v1 轻量化；as-built 见 0019 |
| [`architecture/0008-agent-config.md`](architecture/0008-agent-config.md) | AgentConfig v1：config-as-code AgentCatalog/AgentConfig/AgentRegistry/AgentState、AccountConfig、roleId workflow key、迁移与校验 |
| [`architecture/0009-thread-model.md`](architecture/0009-thread-model.md) | Thread v1：projectPath 必填、active/deleted、lastActiveAt、titleSource、空 thread、迁移 preflight |
| [`architecture/0010-session-model.md`](architecture/0010-session-model.md) | AgentSession v1：active + lightweight seal、piSessionId/piSessionFile resume、Clowder messageCount、连续失败上限、v2 推迟清单 |
| [`architecture/0011-identity-contract.md`](architecture/0011-identity-contract.md) | 全局身份契约：scope/message/admission/queue/lifecycle/execution/auth 分层、规范 ID、禁用名与 0001/Clowder 映射 |
| [`architecture/0012-clowder-session-architecture.md`](architecture/0012-clowder-session-architecture.md) | `[reference]` Clowder session 参考架构；SuperAgentTeam session 契约看 0010 |
| [`architecture/0013-idempotency-key-map.md`](architecture/0013-idempotency-key-map.md) | 幂等 key 全量地图：客户端 key / claim map / queue receipt / 实体 ID / fingerprint 分层，SuperAgentTeam ↔ Clowder 对照与 A2A v1 目标模型 |
| [`architecture/0014-operator-message-journey.md`](architecture/0014-operator-message-journey.md) | operator 消息全流程：Hub ingress → Queue → route serial/parallel → prompt/history → draft/R → Hub 流式回传；覆盖简单问答、A2A→operator 决策、并行、单/全取消、失败重试、排队 |
| [`architecture/0015-codeteam-operator-journey-audit.md`](architecture/0015-codeteam-operator-journey-audit.md) | `[historical]` operator journey 组件审计与决策证据；当前实现看 0019/0014/0016/0017 |
| [`architecture/0016-turn-terminal-and-settlement-design.md`](architecture/0016-turn-terminal-and-settlement-design.md) | Q2 专项设计（accepted）：TurnExecution/InvocationAttempt 双终态根因、SuperAgentTeam 设计史、attempt 投递态、四层 settlement owner、迁移/测试/DP-C/DP-D 决策结果 |
| [`architecture/0017-response-draft-store.md`](architecture/0017-response-draft-store.md) | ResponseDraftStore 契约：单 `DraftRecord`、全量 snapshot、单 writer 串行 flush、T2/T4 删除与恢复、Hub 重连读取、orphan 清理、测试矩阵 |
| [`architecture/0018-v1-global-design-review.md`](architecture/0018-v1-global-design-review.md) | A2A v1 全局设计 review（2026-11-14）：已修复的 22 项冲突、R1/R2/R3 gate、D-0/D-1/D-2/D-3 已按 `BBBA` 拍板 |
| [`architecture/0019-a2a-runtime-chain-as-built.md`](architecture/0019-a2a-runtime-chain-as-built.md) | A2A runtime as-built：QueueProcessor + RunAgentTurn（T1/T2）、F043 并发/快照/auto-delivery、deviation register + 整改决策 |
| [`architecture/0021-e2e-acceptance-standard.md`](architecture/0021-e2e-acceptance-standard.md) | **E2E 验收标准（F044 方法）**：真实前后端/真实 provider、B/U/P 分层、隔离与证据包；F037 后续与 F044–F051 的 `AC-E2E` 强制引用 |
| [`architecture/0022-sop-platform.md`](architecture/0022-sop-platform.md) | **SOP 平台设计（F089 draft）**：agent-first binding、五角色、Clowder 7 stage、thread context、运行时 plan / 观测、DP-F089 |
| [`architecture/0023-turn-context-assembly.md`](architecture/0023-turn-context-assembly.md) | **Turn context assembly（proposed）**：hook 驱动的统一 turn-context 计划；2 stage / 13 hooks、golden prompt 迁移、SOP slice 与 thread prompt 的边界 |
| [`architecture/0024-prompt-assets.md`](architecture/0024-prompt-assets.md) | **Prompt assets（F094 active）**：统一资产根 `assets/`（`assets/l0/` 平台 L0 模板 + `assets/sop-assets/<slug>/`）；总表 / 模板变量 / Clowder 对照 / 新增资产 checklist |
| [`architecture/0025-mcp-surface-design.md`](architecture/0025-mcp-surface-design.md) | **SAT MCP surface design（Phase 1 implemented）**：extension / pi MCP client / 条件性 SAT MCP server 的边界、host-owned config、exposure/allowlist、auth、生命周期、治理与分阶段 AC |
| [`architecture/0020-daemon-module-layout.md`](architecture/0020-daemon-module-layout.md) | Daemon module layout（proposed）：Clowder-aligned domain-first 目录、composition root 外置、F051 迁移映射 |
| [`plans/0005-plan-review-resolutions.md`](plans/0005-plan-review-resolutions.md) | 三猫计划评审 P1/P2 处置与已修正项 |
| [`plans/0007-architecture-plan-coverage.md`](plans/0007-architecture-plan-coverage.md) | 架构卡 / Decision Packet → W 任务/验收/风险覆盖矩阵与缺口修复记录；三猫 accept，冻结为 DP→plans 唯一对账索引 |
| [`architecture/decision-packets/README.md`](architecture/decision-packets/README.md) | Decision Packet 索引与签字结论 |
| [`architecture/skill-migration.md`](architecture/skill-migration.md) | 61 个 skill 的迁移矩阵、must-survive 与 W0/W4 门禁 |
| [`architecture/memory-schema.md`](architecture/memory-schema.md) | A3-2 memory 的 index/evidence schema |
| [`architecture/merge-authority-drift-audit.md`](architecture/merge-authority-drift-audit.md) | merge authority D 的漂移审计与六契约 |

## 一句话

**SuperAgentTeam 是 repo-native、headless-first、durable 的 A2A team runtime：thread/invocation/queue/turn/worker/credential 是共享内核，team profile 与 SOP 在其上组合；code team 只是其中一个 team。** 复用 clowder 的风险车道 SOP（告示牌 + 点状硬门禁，猫保留推进权），可替换角色 agent 做判断，git worktree + artifact ledger 保证可恢复、可审查、可验证。

**设计继承：** 直接沿用 clowder 已被实践验证的 `Message`、`RichBlock`、Ball custody、`Approval Hub`、Mission Hub、Memory/Eval、Skill/SOP，以及 thread 模型；只剔除与代码交付无关的能力（voice、IM 网关、社交 feed、日记等）。**SOP 复用 clowder 的 schema / 规则思路**，SAT 机器定义从 F089.1 起落在 `sop-definitions/develop-sop.yaml`；feature/backlog 级 `WorkflowSop`、`BacklogItem`、`resumeCapsule`/baton、五轴风险、`merge-gate`/`worktree`/Design Gate/`completion` 继续复用。复用优先级为 **默认复用 > 适配 > 新建**；新建概念必须说明 clowder 版本为什么不适用，并经 operator 确认。

**速度目标：** 先用已验证能力把 W0–W4 dogfood 跑到 merge 完成（`DP-MERGE-1=D` + `DP-MERGE-2=A`：local merge service 执行 + operator 硬门），再补差异；不用“架构完整性”换交付速度。

## 当前基线

- 控制面：单槽 CAS、one terminal per run、deadline、loop guard、crash recovery、非法转移拒绝。
- SOP：尚未接入；W1 建 `backlog_items`/`workflow_sops`，W4 全面复用 clowder SOP。
- 持久化：SQLite control store，重启 hydrate。
- pi 数据面：`createAgentSession` role-scoped session；coder 持久化，reviewer/verifier fresh in-memory。
- 验证：Phase 1 verifier + permission wrapper；Phase 2 clean/seeded review eval；Phase 3 typed handoff 编排；Phase 4 CLI + CI。
- coder smoke：DeepSeek/Kimi/GLM 三家完成同一 fixture（coder 侧）。
- review smoke：Kimi/GLM 能 approve clean diff、block bad diff；Phase 2 eval 的 reviewer 仅 Kimi，GLM 结论待复核。

## 目标态（本版新增）

- **Operator Surface**：Web Console M0 = 看 + 聊 + 批（thread/时间线/diff/review/聊天/审批），M1 = 建 + 配 + 控；REST/WS 接 daemon。
- **生命周期执行者**：Web Console/API 是产品面；daemon 启停/复验由 target process set 之外的 external executor 执行（W0/W5 = CLI；W7 可加独立 supervisor）。
- **Forge Connector**：GitHub/GitLab 作为工作入口 + 证据源 + 交付出口，不归 IM 网关；comment 只接受 maintainer/collaborator + label。
- **Fork 策略**：full fork + read-only kernel + SDK/extension-first；零 kernel patch 是合法状态。
- **身份与 review**：`AgentProfile` 是稳定身份（对应 clowder catId + CatConfig），`AgentSession` 是执行身份；`Role` 是动态 registry（内置 architect/coder/reviewer/verifier，前端可加 writer 等），不是 TS 闭集。同一 profile 换 session 不算独立 review；独立 review 默认跨 model family。
- **A2A 路由**：已拍板 tool-call-first（`a2a_send` 讨论 / `handoff_create` 控制），文本 `@` 只作可见标记、不作路由权威；见 `plans/0005-plan-review-resolutions.md` §10 D5。
- **调度（A2A 灵魂链）**：复用 `A2A ingress → InvocationQueue/QueueLedgerAdmission → QueueProcessor → AgentRouter → routeSerial/routeParallel → invokeSingleCat → AgentMessage/response/terminal`；codeteam 只把 `invokeSingleCat` 换成 `invokeSingleAgent → pi kernel`。queue 多 recipient 恒 parallel，chain serial 由“每跳独立 source + 单 recipient”结构保证；F139 schedule 触发后仍生成 Queue Entry。不建第二执行队列或 cron poller。
- **存储**：v1 用 SQLite 控制面 + 进程内缓存 + `SUPERAGENTTEAM_DATA_DIR` 文件；不引入 Redis 作为第二真相。daemon 数据/凭据/部署 ledger 固定在仓外目录。
- **Task 系统**：复用 clowder `TaskItem` 底座（kind/subjectKey/title/why/owner/status/relatedFeatureId/dispatchGate/probe/entrustedWork）；codeteam 只加 backlog/repo/worktree/risk/lane/budget；`goal`→`why`，`featureId`→`relatedFeatureId`。
- **SOP**：已拍板全面复用 clowder SOP；作用域为 feature/backlog 级 `WorkflowSop`，猫保留推进权，只锁高风险 gate；见 `plans/0005-plan-review-resolutions.md` §11 D6。
- **执行层**：`Task`/`Run`/`Handoff`/`Artifact` 是 clowder 执行原语的代码交付扩展，不是第二套真相；不另造 queue/custody/message/SOP。见 `architecture/0001 §4.4`。
- **Secret**：v1 agent 零 secret；push/publish/部署交 human/CI。

## 下一步

1. W0a：外部仓 fork + bootstrap + 文档迁移 + 基线对码 + L0 compiler/compaction spike + pi session 能力验证 + 供应链；W0b upstream/CI 治理并行，W5 前完成。
2. W1：`backlog_items`/`workflow_sops` + `stage/run_event/artifact/inbox/review/verification/merge/budget` + `threads/agent_sessions/threadId/headSha`。
3. W2：权限 wrapper 下沉 + 低权 user/bwrap（MVP）/ container（目标态）+ per-run token + 零 secret。
4. W3/W4：独立 review（modelFamily + fresh + blind + falsifier）、Design Gate；W4 全面复用 clowder SOP（D6 已拍板）。
5. W7a：headless API/CLI/事件重放；W7b：Console M0（dogfood C 接入现成 Hub → 产品 A 同构 + 复用/fork 组件）。
6. W8：GitHub Forge connector 只读 evidence + comment 权限门禁 + API 对账。

## Reports

- [pi v1.4.0 baseline verification](reports/2026-10-26-pi-v1.4.0-baseline.md)
- [F028 live execution record implementation evidence](reports/2026-11-23-f028-live-execution-record.md)
- [Reuse card thread-first revalidation](reports/2026-11-24-reuse-thread-first-revalidation.md)
- [F032 legacy inventory](reports/2026-11-24-f032-legacy-inventory.md)
- [Runtime startup investigation](reports/2026-11-25-runtime-startup-investigation.md)
- [Clowder workspace survey — SAT 可落地项](reports/2026-11-28-clowder-workspace-survey.md)
- [F097 TaskItem v2 implementation & verification](reports/2026-12-19-f097-taskitem-v2.md)
- [F098 contract task implementation & verification](reports/2026-12-19-f098-contract-task.md)
- [F099 issue tracking implementation & verification](reports/2026-12-19-f099-issue-tracking.md)
- [SAT MCP research — Clowder MCP + pi v1.4.0 MCP evaluation](reports/2027-01-01-sat-mcp-research.md)

---

[宪宪/deepseek-flash🐾]
