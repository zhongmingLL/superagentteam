---
cell: mcp-surface-governance
title: "P1 复用卡：MCP Surface Governance"
doc_kind: reuse-card
status: draft
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: [烁烁 (Kimi K3), 砚砚 (GLM 5.3 Flash), 墨墨 (Qwen 3.8 Flash)]
created: 2027-01-01
updated: 2027-01-01
---

# P1 复用卡：MCP Surface Governance

> **状态：draft / design-only。** 本卡补 `REUSE-MATRIX.md` 的
> `mcp-surface-governance` cell；当前没有产品代码落地，也没有 operator 签字。
> 相关设计见 `../architecture/0025-mcp-surface-design.md`，调研证据见
> `../reports/2027-01-01-sat-mcp-research.md`，feature 入口为
> `../features/F144-mcp-surface-governance.md`。

## 结论

| 项 | 值 |
|---|---|
| decision | **R1 适配复用** |
| priority | **P1-active**（v1 运行时不阻塞；按外部 MCP consumer 触发） |
| SuperAgentTeam W | 历史标签 W2/W5；当前不绑 W，按 F144 的 Phase 触发 |
| 一句话 | 内部 pi worker 继续用 `superagentteam_*` extension tools + control socket；外部 MCP 只作为可选工具层或条件性 sibling adapter，绝不与内部工具面双暴露。 |
| operator 签字 | [ ] 待签（Phase 1 / Phase 2 的 go/no-go 见 F144） |

## 覆盖

- canonical: F286（MCP Surface Lifecycle Governance）
- explicit secondary（来自 `ownership-cell-reuse.tsv`）: F116、F292、F306、F324、F325
- v1 取用：MCP semantic identity / canonical registry、resource-family lifecycle
  admission、exposure tier、同一工具面不双暴露、admission 前不暴露、allowlist /
  read-only 失败关闭、header-only 凭据、bounded output、secret exposure guard。
- v1 明确不取：Clowder 的 202-tool / 6-server inventory、desktop profiles、Redis
  invocation registry、agent-key（SAT 暂无外部 persistent principal）、plugin/gateway
  投影、Clowder 的 generic permission family、Approval Hub adapter、prompts/resources
  server 面。

## Current truth

### Clowder 参考实现（只读）

- **HTTP / stdio 双平面**：已安装的 Clowder 自有能力以 6 个 split stdio server
  （`collab` / `memory` / `signals` / `limb` / `audio` / `finance`）+ 兼容 all-in-one
  `index.js` 暴露；没有 MCP resources / prompts 注册。成员网关
  `/api/member-mcp/mcp` 是 stateless Streamable HTTP，POST-only，GET 返回 405。
- **canonical registry**：`CANONICAL_TOOL_REGISTRY` 从工具定义派生（当前 protected
  baseline 为 **202** 个 tools：collab 149 / memory 23 / signals 12 / limb 6 / audio 11 /
  finance 1）；每个工具带 `resourceFamily`、`schemaDelivery`、`runtimeProfiles`、
  `standaloneReason`、`activeState`、cognitive entry、verification 与 risk annotations。
- **exposure**：`full` / `readonly` / `agent-key` / desktop profiles + exact
  `allowedToolNames`；`always-visible` 通过 `anthropic/alwaysLoad` 投影，F286 Phase D
  的 lazy-discoverable / exposure budget AC-D1..D3 仍未完成。`schemaDelivery` 是声明，
  不是所有 provider 都等价消费。
- **auth / identity**：stdio 使用 invocation credential（0600 credential file / env
  fallback）或 Codex native-turn `_meta` + credential projection；member gateway 只用
  header 凭据（`x-invocation-id` / `x-callback-token`），拒绝 query credential 与
  forwarded headers；共享 transport 要求 loopback；每次受保护调用由
  `sharedToolAuthorizer` 重新验证 invocation、family、profile 与 allowlist。
  persistent 场景另有 agent-key（F178），不是 v1 invocation token 的延长。
- **approval 边界**：MCP exposure 不是审批机制。Clowder 把 tool exposure/auth
  （profiles + `allowedToolNames` + durable `ToolExecutionPolicy`）、provider-level
  permission posture（unattended carrier 常为 bypass/never）、Approval Hub 的领域审批、
  limb pair approval 分开；generic MCP permission family 已在 F286 Phase C sunset。
  `ToolExecutionPolicy` 的 `read_only` / `callback_allowlist` / `plugin_native` 在
  member gateway 上一律 fail closed 为空 allowlist。
- **lifecycle**：stdio server 启动时一次性注册工具；HTTP gateway 每个请求创建
  stateless MCP server；不推送 `tools/list_changed`；没有 MCP resource/prompt
  lifecycle。Clowder 的 stdio server 不持有 DB，handler 回调 API；credential refresh
  loop 只为长会话保活 token。
- **agent 接线**：project `capabilities.json` 按 cat / project 解析 server，注入
  Claude / Codex / ACP / OpenCode / Kimi 等 provider；managed split entrypoint 获得
  回调 env / credential file，native 共享模式物化为 loopback Streamable HTTP；
  provider 配置文件与用户 `.mcp.json` 合并时，managed 名称优先、旧副本被排除。
- **外部 MCP 实例**：Clowder 也会接入 operator-installed external MCP，例如项目
  capabilities 中的 `playwright`（官方 `@playwright/mcp` 的 `playwright-mcp` CLI，
  stdio，`--headless`）与 `pencil`（resolver）。它们不是 Clowder 自建 server；
  SAT 的 browser 自动化若需要 MCP，也走同类外部 server，不自造 Playwright MCP。

### SuperAgentTeam 当前真相

- **没有 SAT MCP server 包**，也没有 SAT MCP client 接线。worker 启动参数显式
  `--no-extensions --extension a2a-extension --tools <loadout> --no-mcp --approve`
  （`packages/superagentteam-daemon/src/domains/workers/pi-spawn.ts:185-205`）。
- **内部工具面已经 canonical**：`A2A_V1_TOOL_SPECS` 有 38 个
  `superagentteam_*` tools（29 base + 9 development SOP），再加 `create_rich_block`；
  pi worker extension 注册后经 0600 Unix control socket 回调 daemon
  （`packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts`、
  `packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts`）。
- **身份与授权**：`InvocationCredential` 绑定 `turnExecutionId` + thread + agent +
  session + `allowedTools`；token 只存 hash+salt，daemon `control.ts` 在每次
  `a2a_call` 校验 tool allowlist（`packages/superagentteam-daemon/src/domains/credentials/store.ts`、
  `packages/superagentteam-daemon/src/domains/a2a/tools/control.ts:276-312`）。
- **架构既定方向**：`docs/architecture/0007-a2a-runtime-chain.md` 把 MCP callback
  明确列为 v1 不做；`docs/architecture/0008-agent-config.md` 写明
  “`mcpSupport` 不保留；MCP 统一由 pi 负责”。当前 pi v1.4.0 的 MCP client 能力是
  **可用但被 SAT 关闭**，不是不存在。
- **既有可观测性钩子**：SAT 的 tool classifier / trajectory 已把 `mcp__` / `mcp:`
  归为 `mcp` 类别与 `mcp` source
  （`packages/superagentteam-daemon/src/observability/tool-classification.ts:15-22`、
  `packages/superagentteam-daemon/src/domains/trajectory/project.ts:72-78`）。
- **安全现状**：`--approve` 是 pi 的 project trust 开关，会信任项目 `.pi/mcp.json`
  等受保护资源；若在未改变 trust / config 来源前启用 built-in MCP，仓库自带配置可
  触发 worker 启动本地 MCP 进程。这是 F144 Phase 1 的硬前置。

## 代码面（Clowder 参考；均为 repo-relative）

| 主题 | 路径 |
|---|---|
| server 入口 / stdio | `packages/mcp-server/src/index.ts`、`packages/mcp-server/src/collab.ts`、`packages/mcp-server/src/memory.ts` |
| canonical registry / 投影 | `packages/mcp-server/src/canonical-server-tools.ts:109`、`packages/mcp-server/src/canonical-tool-registry.ts:47-100`、`packages/mcp-server/src/server-toolsets.ts:90-220` |
| governance certificate | `packages/mcp-server/src/tool-governance-types.ts:73-153`、`packages/mcp-server/src/tool-governance.ts` |
| member gateway | `packages/mcp-server/src/member-gateway.ts:85-340`、`packages/api/src/routes/member-mcp.ts:26-92` |
| auth / per-call recheck | `packages/mcp-server/src/tools/invocation-auth.ts:89-111`、`packages/mcp-server/src/native-turn-auth.ts:42-88`、`packages/mcp-server/src/shared-tool-authorization.ts:7-43` |
| launch / provider 接线 | `packages/mcp-server/src/mcp-launch-contract.ts`、`packages/mcp-server/src/managed-mcp-config.ts`、`packages/api/src/domains/cats/services/agents/providers/provider-mcp-config.ts:42-201` |
| response / secret guard | `packages/mcp-server/src/tool-response-budget.ts`、`packages/mcp-server/src/secret-tool-guard.ts` |
| policy / approval 边界 | `packages/api/src/domains/cats/services/agents/invocation/tool-execution-policy.ts:142-151`、`docs/decisions/037-mcp-tool-cognitive-entry-points.md` |
| governance 设计与现状 | `docs/features/F286-mcp-surface-lifecycle-governance.md`、`docs/architecture/ownership/cells/mcp-surface-governance.md` |

## SuperAgentTeam mapping

1. **内部工具面（现在）**：`superagentteam_*` extension tools 是 canonical，
   继续走 `a2a-extension.ts` + control socket + `InvocationCredential.allowedTools`。
   不把内部工具改造成 MCP，也不在内部 worker 同时加载 SAT MCP server；这是本 cell
   的“同一工具面不双暴露”不变量在 SAT 的落地。
2. **外部 MCP client（Phase 1，operator 可选开关）**：只允许 host-owned catalog
   （`packages/superagentteam-daemon/src/domains/mcp/catalog.ts`）定义 server；worker 通过
   一个 SAT wrapper extension 调 pi `createMcpExtension({ loadConfig })`，由 daemon
   注入 0600 launch config；禁止项目 `.pi/mcp.json` 自动参与。默认 `deferred` +
   `tool_search`，不默认 `codemode`；MCP tools 保持 `mcp__<server>__<tool>` 命名且不与
   `superagentteam_*` 重名。
3. **SAT MCP server（Phase 2，条件性 sibling adapter）**：只有命中“命名的外部
   MCP client / 不能加载 pi extension 的外部 runtime”触发条件才立项实现；包位置
   `packages/superagentteam-mcp`（stdio adapter）+ daemon ingress socket；只暴露窄
   thread-scoped 工具子集；使用新的 thread-scoped persistent credential，不复用
   operator key / invocation token；不暴露 approval decide / merge / auth / admin。
4. **工具生命周期治理**：未来 SAT MCP server 上线前，把 `A2A_V1_TOOL_SPECS` 的纯
   spec 模块从 daemon 提取到 shared，extension 与 MCP adapter 同源；每次新增外部
   工具必须给出 resource family / risk / exposure / allowlist 与 negative test。
5. **审批**：MCP 不提供 SAT 审批语义。外部 MCP client 的 server 安装与 allowlist 由
   operator-owned host config 控制；不把外部 MCP 工具自动暴露为 SAT approval 入口。
   内部 `superagentteam_request_approval` / `record_sop_gate` 等仍只走 extension。

## 继承的安全不变量

- **身份不从 tool args 读取**：principal 必须来自 verified credential / daemon
  record；保留 SAT 的 credential→turnExecution→thread/agent/session 绑定。
- **header/文件凭据，不进 URL/日志/模型**：MCP server（未来）只接受 0600 sidecar
  或 header；拒绝 query credential 与 forwarded headers；stdout/日志不打印 secret。
- **失败关闭**：未知工具、未知 profile、过期/撤销 credential、越权 thread、
  未解析的 evidence/implementation binding 一律拒绝，不降级为 ambient host 权限。
- **单一工具面**：同一 worker / 同一 consumer 不得同时暴露同一能力的 extension 与
  MCP 两种名字；切换按完整 family / profile 原子完成。
- **显式 exposure tier**：MCP tools 的 reach 由配置和 `tool_search` / `codemode` /
  direct allowlist 显式决定；不接受“默认全暴露”。
- **输出有界**：外部工具结果沿用 pi 的 20KB 截断 + 临时文件 / 二进制落盘策略；
  不把大 payload 当模型上下文或新的持久真相。
- **审批边界**：operator approval / merge / credential / auth 管理永不进入
  agent MCP tool surface。

## 有意 divergence（相对 Clowder）

| Clowder | SuperAgentTeam | 原因 |
|---|---|---|
| HTTP callback + invocation headers；Redis registry | Unix control socket + SQLite `InvocationCredential`（per-turn） | 单机、单用户、单写者；v1 已把 client 定为 pi extension |
| 6 split MCP servers + member gateway | 无 SAT MCP server；必要时 `packages/superagentteam-mcp` stdio adapter | 当前没有命名外部 consumer；避免双工具面与额外进程 |
| agent-key persistent principal（F178） | Phase 2 只设计 thread-scoped persistent credential | 外部 MCP client 还没出现；先控制 blast radius |
| canonical registry 带 desktop profiles / plugin 投影 | SAT 只治理 `A2A_V1_TOOL_SPECS` + 未来外部 profile | SAT 没有 desktop/plugin marketplace，不引入空壳 profile |
| MCP server 支持 `full` / `readonly` 等 profile | SAT 内部无 MCP server；外部 client 用 `deferred` 默认 | 避免默认 codemode / 大 schema 注入 |
| Approval Hub / limb approval / provider bypass 各自独立 | SAT 沿用 operator approval + SOP gate；外部 MCP 不接审批 | 保持 approval 语义单一，不做“MCP 即审批” |

## 风险与回滚

- **P1 仓库内 MCP 配置触发本地进程**：项目 `.pi/mcp.json` + `--approve` 可让仓库
  决定 worker 启动命令。处置：Phase 1 只接受 host-owned catalog；SAT wrapper 用
  `loadConfig` 覆盖 pi 配置；worker 传 `--no-approve`；负例测试项目注入。
- **P1 凭据泄露**：`mcp.json` 写入明文 env/header，或 MCP server 日志回显 secret。
  处置：仅写 `${VAR}` 引用，daemon 将解析后的环境变量限制在 worker env；禁止
  `!command`；0600 launch file；日志/示例只用占位符。
- **P1 外部工具绕开 SAT 权限**：MCP tool 可能执行写入/网络副作用，但不受
  `InvocationCredential.allowedTools` 约束。处置：默认只启用 operator 安装的
  server；allowlist 与 `toolExposure` 显式；不把外部 MCP 当 SAT 内部状态写入路径。
- **P1 双工具面 / 绕过 SAT 授权**：给内部 worker 同时挂 SAT MCP server 会让
  `mcp__superagentteam__*` 与 extension 两套入口并存。处置：内部 worker 永不
  连接 SAT MCP server；Phase 2 只面向外部 consumer。
- **P2 OAuth headless 不可用**：pi 的 OAuth 需要交互式 `/mcp login`，worker 的
  `PI_CODING_AGENT_DIR` 是瞬态目录；不能假设共享 token 刷新安全。处置：Phase 1
  仅支持静态 header/env，OAuth 显式拒绝或 `needs-auth`；Phase 2 另设 host auth
  broker / 共享 credential store，不把半成品 OAuth 当已支持。
- **P2 配置变更不生效 / worker 复用旧 MCP**：处置：MCP config digest 进入 worker
  pool key；配置变化回收 worker；`superagentteam mcp list` 提供诊断。
- **P2 SAT MCP server 工具面膨胀**：处置：Phase 2 first slice 只允许 3–5 个
  thread-scoped 工具；每个新工具过 F286 风格 admission，不提供万能 manager。
- **回滚**：Phase 1 关闭 host config / `--no-mcp` 恢复；已安装 server 配置保留但
  不启动；不需要 DB migration。Phase 2 若实施，revoke credential + 停用 socket
  route，已写 thread messages 保留，不创建第二 store。

## Revisit trigger / 待拍板

- **Phase 1（SAT 使用外部 MCP server）**：operator 是否希望 SAT agent 使用
  第三方 MCP 工具？若没有现实需求，保持 `--no-mcp`。
- **Phase 2（SAT 对外提供 MCP server）**：必须出现一个**命名的**外部 consumer
  （非 pi 的 agent runtime、远程 worker、第三方 MCP client），且它不能加载 pi
  extension；同时需要 thread-scoped credential 与工具子集获批。
- **F286 Phase D 对齐**：如果 SAT 未来有多个 MCP family，再引入
  lazy-discovery / exposure budget 与 provider parity 证据；当前不预造 registry。

## Review

| 角色 | 关注面 | 结论 |
|---|---|---|
| 烁烁 | pi worker / tool loadout / control socket / lifecycle | 待审 |
| 砚砚 | trust boundary / credential / project config / fail-closed | 待审 |
| 墨墨 | operator 可理解性 / 配置入口 / 文档一致性 | 待审 |
| operator | Phase 1 / Phase 2 的 go/no-go | 待签 |

[宪宪/deepseek-flash🐾]
