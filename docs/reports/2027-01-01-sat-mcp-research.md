---
title: "SAT MCP 调研：Clowder MCP 系统 + pi v1.4.0 MCP 支持评估"
doc_kind: report
status: draft-for-review
created: 2027-01-01
updated: 2027-01-01
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F144, superagentteam/F016, codeteam/F018]
baseline:
  superagentteam: "superagentteam-work@476187748 (research started at 06fbd961c; F143 merge only touches tasks UI)"
  pi: "v1.4.0 (4a080252f06caf63a525d7873c5d94d3c23887e0)"
  clowder_reference: "clowder-ai@e30a5c696 (read-only reference)"
scope: "read-only research + design; no product code"
---

# SAT MCP 调研：Clowder MCP 系统 + pi v1.4.0 MCP 支持评估

> 本文只做只读调研与设计输入。所有 Clowder 路径都是参考仓 repo-relative
> 路径，只用于核对契约与语义，不是 SuperAgentTeam 的运行时依赖；本文没有把
> 本机绝对路径、凭据、Clowder 数据存储或部署假设写进产品代码。
>
> 设计落点：`../architecture/0025-mcp-surface-design.md`；
> 复用边界：`../reuse/mcp-surface-governance.md`；
> feature 入口：`../features/F144-mcp-surface-governance.md`。

## 0. 结论先行

1. **内部 SAT pi worker 不需要 SAT MCP server。** 现有 38 个
   `superagentteam_*` extension tools + 0600 Unix control socket +
   per-turn `InvocationCredential` 已经覆盖内部工具面；worker 显式
   `--no-mcp`。把内部工具改成 MCP 只会多一层进程/协议/认证 hop，并制造
   第二套同名工具面。
2. **pi v1.4.0 的 MCP client 能力完整，但 SAT 尚未接线。** `packages/mcp`
   提供 stdio / Streamable HTTP / OAuth / resources / tools client；
   `coding-agent` 提供 `mcp.json` 配置、`/mcp`、`mcp__<server>__<tool>`、
   `codemode` / `deferred` / `direct` / `hidden` exposure、`tool_search`、
   `tools/list_changed` 与生命周期管理。SAT 当前同时用 `--no-mcp` 和
   `--no-extensions` 关闭了它。
3. **SAT 应该把 MCP 分成两个不同问题：**（a）SAT 作为 **MCP client** 使用
   外部 MCP server 的工具——pi 已实现，只需 SAT-owned 配置/allowlist/信任边界；
   （b）SAT 作为 **MCP server** 向外部 runtime 提供能力——当前 **0 个命名
   consumer**，不应现在实现，只保留条件性 sibling adapter 设计。
4. **Clowder 值得复用的是治理不变量，不是 202 个工具或 6 个 server 的拓扑。**
   关键不变量：canonical registry、显式 exposure/risk/allowlist、同一工具面
   不双暴露、身份来自 verified credential 而非 tool args、每次调用重验、
   header/loopback/fail-closed、bounded output、secret guard。
5. **Clowder MCP 没有“每调用审批”这回事。** Exposure/auth、provider-level
   permission posture、Approval Hub 的领域审批、limb pair approval 是不同层；
   通用 MCP permission family 已在 F286 Phase C sunset。SAT 也不能把 MCP
   exposure 当成审批。
6. **当前建议：** 不建 SAT MCP server；如果 operator 同意 Phase 1，先做
   SAT-owned pi MCP client（默认关闭、host-owned config、默认 `deferred` +
   `tool_search`、禁止 repo `.pi/mcp.json`）；SAT MCP server 仅在命名外部
   consumer 出现时启动 Phase 2。见 F144 / 0025。

## 1. 方法与基线

| 项 | 值 |
|---|---|
| SuperAgentTeam 基线 | `superagentteam-work@476187748`（调研始于 `06fbd961c`；F143 只改 tasks UI，不触及 MCP 路径） |
| pi 基线 | `v1.4.0`，`4a080252f06caf63a525d7873c5d94d3c23887e0` |
| Clowder 参考仓 | 只读本地 checkout，HEAD `e30a5c696` |
| 调研方式 | 读当前仓库 + pi v1.4.0 源码 + Clowder 参考源码/文档；用命令核对 registry 数量、导出与现状 |
| 范围 | 只读调研 + 设计文档；不写产品代码 |

**为什么没有沿用 2026-10-29 的旧结论：** 旧报告基线是 2026-10 的
`codeteam-work@d33dd17` 与 Clowder `5f8965e1`，当时 registry 统计为 218 个工具、
A2A P0 为 13 个工具。当前 SAT 已经演进到 thread-first/38 A2A tools，Clowder
protected baseline 也已变为 202 tools；本文所有数量与代码路径都按当前 checkout
重新核对。旧报告只作为“曾经发现过什么”的线索。

## 2. Clowder MCP 系统

### 2.1 进程边界与 transport

Clowder 的 MCP server 是**薄适配器**：进程内不直接持有业务数据库，工具 handler
通过 callback API 回到 Clowder API。当前有两个 transport 形态：

1. **stdio（默认，split families）**：`CAT_CAFE_SPLIT_ENTRYPOINTS` 映射 6 个入口
   （`cat-cafe-collab` / `memory` / `signals` / `limb` / `audio` / `finance`），
   每个入口创建 `McpServer` 并用 `StdioServerTransport` 注册一个 family 的 tools。
   另有 legacy all-in-one `index.js` 兼容入口。
   证据：`packages/mcp-server/src/mcp-launch-contract.ts:2-11`、
   `packages/mcp-server/src/collab.ts:30-40`、`packages/mcp-server/src/index.ts:14-36`。
2. **Streamable HTTP member gateway**：`/api/member-mcp/mcp` 是 stateless
   Streamable HTTP（`sessionIdGenerator: undefined`、`enableJsonResponse: true`），
   只接受 POST，GET 返回 405。它用于不能注入本地 stdio MCP 的 ACP/native 成员，
   每个请求创建自己的 `McpServer` 并通过 `withInvocationCredentials` 绑定已验证
   invocation。证据：`packages/mcp-server/src/member-gateway.ts:133-340`、
   `packages/api/src/routes/member-mcp.ts:26-92`。

Clowder 当前 **只注册 MCP tools**：在 `packages/mcp-server/src` 没有
`resources/*` / `prompts/*` 注册，也没有 `notifications/tools/list_changed`
推送。工具在 server 启动（stdio）或每个请求（HTTP）时按 family + profile
投影。设计上应把它和 pi 的 resources/prompts 支持区分开：pi 有 resources，
但不代表 Clowder server 有。

### 2.2 canonical tool registry 与治理证书

Clowder 的可复用核心不是“很多工具”，而是**一个可执行 catalog + 派生投影**：

- `CANONICAL_TOOL_REGISTRY` 从 `CANONICAL_TOOL_SOURCES` 构建，校验每个 tool 都有
  governance certificate、重复名 fail closed；每个 tool 带 `resourceFamily`、
  `schemaDelivery`、`runtimeProfiles`、`standaloneReason`、`activeState`、
  cognitive entry points、verification 与 risk annotations。
  证据：`packages/mcp-server/src/canonical-server-tools.ts:109`、
  `packages/mcp-server/src/canonical-tool-registry.ts:47-100`、
  `packages/mcp-server/src/tool-governance-types.ts:73-153`。
- 当前 protected baseline `schemaVersion: 2` 共 **202 tools**：collab 149 /
  memory 23 / signals 12 / limb 6 / audio 11 / finance 1。核对命令见 §8。
- `schemaDelivery` 取值 `host-default | always-visible | discoverable`；
  `always-visible` 投影为 `anthropic/alwaysLoad`。F286 Phase D 的 lazy-discovery /
  exposure budget 仍只完成设计与部分元数据，AC-D1..D3 尚未勾选。
- F286 的 admission 目标是：**同一真实 authority/safety boundary 内，顶层决策最少**；
  但“一个万能 manager + `payload: any`”被明确否决。迁移单位是完整 resource
  family，禁止 legacy/canonical 双暴露；回滚是恢复上一 release，不是保留两套
  surface。证据：`docs/features/F286-mcp-surface-lifecycle-governance.md`。

### 2.3 auth / identity

Clowder 把“谁能调用”放在 server/daemon 侧，而不是相信 tool args：

| 场景 | credential / principal | 关键约束 |
|---|---|---|
| 普通 stdio MCP | `CAT_CAFE_INVOCATION_ID` + token，或 0600 `CAT_CAFE_CREDENTIAL_FILE` | 长会话读 refresh file；无 credential 时 fail closed；token 不进 tool args |
| Codex native stdio | `_meta['x-codex-turn-metadata']` 的 threadId/turn_id + 0600 credential projection + API `/callbacks/native-turn-admission` 校验 | 文件是投影不是权威；校验后再次读文件防 stop/replace 竞态 |
| member HTTP gateway | `x-invocation-id` + `x-callback-token` header | query credential 拒绝；forwarded headers 拒绝；shared 模式只接受 loopback；identity 由 verified record 决定 |
| persistent agent | agent-key（F178，45d TTL / rotation / revoke） | 仅少数 thread-targeted 写工具；显式 threadId；不是 invocation token 的延长 |

证据：`packages/mcp-server/src/tools/invocation-auth.ts:89-111`、
`packages/mcp-server/src/native-turn-auth.ts:42-88`、
`packages/mcp-server/src/member-gateway.ts:85-205`、
`packages/api/src/routes/member-mcp.ts:26-92`、
`docs/features/F178-persistent-mcp-agent-key-auth.md`。

**每次调用的重新授权**：member gateway 在受保护调用前调用
`sharedToolAuthorizer`，重新 verify invocation、检查 identity/context 未变、
family 仍启用、tool 仍在 allowlist、profile 仍允许；任何一项变化都拒绝。
证据：`packages/mcp-server/src/shared-tool-authorization.ts:7-43`。

### 2.4 exposure / approval / profile

- Exposure 由 `runtimeProfiles`（`full` / `readonly` / `agent-key` /
  desktop profiles）、exact `allowedToolNames`、readonly filter 与 family 解析共同
  决定；`allowedToolNames` 是“注册前过滤 + 调用时重验”的双保险。
- `allowedToolNames` 为空数组意味着 deny all；`read_only` policy 只允许
  readonly profile；durable `callback_allowlist` / `plugin_native` 无法用 MCP
  tool name 表达，直接 fail closed 为空 allowlist。
  证据：`packages/mcp-server/src/server-toolsets.ts:90-220`、
  `packages/api/src/domains/cats/services/agents/invocation/tool-execution-policy.ts:142-151`。
- **Approval 不是 MCP exposure。** Clowder 的 provider carrier 独立配置
  permission posture（例如 Claude carrier 使用 `bypassPermissions`，Codex 由
  `approval_policy` 决定；read-only 场景用 plan/read-only policy）；Approval Hub 只处理领域审批；
  limb pair approve 是设备配对审批。generic MCP permission family 已 sunset。
  因此“给 agent 暴露 MCP tool”和“允许 agent 执行危险动作”是两个问题，不能把前者
  当成后者已经过审批。
- 安全 guard：`tool-response-budget.ts` 对纯 reader 结果超过 24k chars 失败关闭；
  `secret-tool-guard.ts` 检查工具输出中的已知 credential 值并写安全记录（不写
  secret 本体）；`native-turn-auth` 对共享 credential 文件做 size / symlink 检查。

### 2.5 resource / tool 生命周期

- stdio：进程启动时注册 family tools；连接断开 / 重连由 provider 与 server 生命周期
  管理；没有动态 tool-list 推送；server 进程退出由 supervisor 管理。
- HTTP gateway：每个请求 stateless 创建 server + transport，请求结束释放
  server/transport；不保留跨请求 session/authority，只有 schema validator 复用；
  `activeRequests` 仅做同请求取消与重复 id 拒绝。
- 配置 / projection：project `capabilities.json` 是 server 来源；cat enabled /
  `blockedCats` / transport support 决定是否注入；managed split entry 的名称与
  legacy all-in-one 名称一起从 user `.mcp.json` 合并中排除，避免旧配置重新出现。
  证据：`packages/api/src/domains/cats/services/agents/providers/provider-mcp-config.ts:42-201`。
- Credential refresh：stdio server 启动 refresh loop，按服务端 cooldown 自适应
  ping `/api/callbacks/refresh-token`；终态 disposition 让 loop 结束，失败不 crash。
  证据：`packages/mcp-server/src/refresh-loop.ts`。

### 2.6 与 daemon / agent 的接线

Clowder 的 daemon/API 是唯一 control plane；MCP server 只是 transport adapter。
provider 侧接线在 `provider-mcp-config.ts`：

- 按 project + cat 解析 server；managed split entrypoint 注入同一套 callback env /
  credential file；
- 通过 Claude `--mcp-config`、Codex `mcp_servers`、ACP `session/new.mcpServers`、
  OpenCode/Kimi 配置等 provider-specific 方式注入；
- native 共享模式把 managed server 物化为 loopback Streamable HTTP + header 凭据；
- project / user `.mcp.json` 只补充非 managed server，managed 名称优先。

这说明 Clowder 的 MCP 设计核心是**一个事实源（capability config + invocation
acceptance）+ 多种 provider transport 投影**，而不是每个 provider 一套独立工具面。

### 2.7 Clowder 实际接入的外部 MCP（含 Playwright）

Clowder 除了自建的 6 个 `cat-cafe-*` split server，也会按项目接入外部 MCP。
当前 `codeteam` 项目激活的 capabilities 配置（项目级 `.cat-cafe/capabilities.json`）
中包含：

- 6 个 Clowder 自建 server：`cat-cafe-collab` / `memory` / `signals` / `limb` /
  `audio` / `finance`（`node packages/mcp-server/dist/*.js`）；
- 外部 `pencil`（stdio，经 `resolver: "pencil"` 解析；Clowder reference checkout 中
  对应 `cat-cafe-pencil`）；
- 外部 `playwright`（stdio，`command: "playwright-mcp"`，args
  `--headless --executable-path <chromium>`；`mcpServerOverride` 追加
  `--isolated`；env 配置 `PLAYWRIGHT_BROWSERS_PATH`）。

**Playwright 不是 Clowder 自造 server。** 本机 `playwright-mcp` 是官方
`@playwright/mcp` 的 CLI（package `@playwright/mcp@0.0.83`，入口
`@playwright/mcp/cli.js`，`playwright-mcp --version` 输出 `0.0.83`）。Clowder 的
`browser-automation` skill 在 manifest 中声明 `requires_mcp: [playwright,
claude-in-chrome, agent-browser, pinchtab]`；其 `refs/playwright-mcp.md` 说明受管
`playwright` 描述符用于 MCP 原生客户端的无头浏览器自动化，默认保持 `--headless`
（显式可见操作才走自有 profile 分支）。

两条容易混淆的证据要分开：

- `packages/api/src/marketplace/catalog-data/openclaw.json` 中的
  `openclaw-playwright`（`@anthropic-ai/mcp-server-playwright`）是**市场目录条目**，
  不是当前激活配置；
- Clowder runtime 的 tool-usage archive 中实际出现
  `mcp__playwright__browser_*` 与 `mcp:playwright/browser_*` 调用（例如
  `browser_navigate` / `browser_snapshot` / `browser_take_screenshot`），证明
  Playwright MCP 被真实使用，而不只是写在文档里。

因此，SAT 设计不把“自造 Playwright server”当前提；若 SAT 要支持浏览器自动化，
应通过 pi 配置外部 `@playwright/mcp`（与 Clowder 同类的 external MCP），而不是
重写一个 MCP server。

## 3. pi v1.4.0 MCP 支持

### 3.1 `packages/mcp`：standalone MCP client

pi 的 `@earendil-works/pi-mcp` 是**客户端**包，不依赖官方 SDK，不是 MCP server。
版本 `1.4.0`；SuperAgentTeam 对它的唯一 downstream diff 是把 `cross-spawn` 从
`7.0.6` 升到 `7.1.1` 的安全升级，MCP 实现与 v1.4.0 一致。

支持范围（`packages/mcp/README.md:116-132`）：

- 协议版本：`2025-11-25`（latest），接受 server 协商 `2025-06-18` /
  `2025-03-26` / `2024-11-05`；
- initialize + `notifications/initialized`、ping、分页 tools/list、tools/call
  （含 `structuredContent`）、progress、timeout renewal、request cancellation；
- Streamable HTTP session、GET server-to-client stream 重连、`Last-Event-ID`
  断流恢复；stdio 释放按 spec（close stdin → SIGTERM → SIGKILL，作用于 process group）；
- server 发起的 `ping` / `roots/list`；
- logging / tool-list-change 通知走 generic notification API；
- resources：list / templates / read（`McpClient` 方法）；
- OAuth：protected-resource / AS discovery、PKCE、DCR、token refresh、step-up scope。

限制（同 README + `packages/coding-agent/test/mcp-conformance/README.md`）：

- 不支持 legacy HTTP+SSE、batch JSON-RPC、sampling、tasks、prompts；
- 不支持 elicitation（conformance known failure）；
- 不实现 `2026-07-28` stateless 协议；
- CIMD 默认 conformance 场景按 DCR 失败（可通过 `clientRegistration: "cimd"` 显式配置）；
- scope retry limit 场景按设计失败。

### 3.2 `coding-agent` MCP extension / config / CLI

- **扩展入口**：`createMcpExtension()` 可在 SDK 中注入；CLI 把 `mcp` 列为 built-in
  extension（`builtin:true`，可被第三方同名扩展替换）。SDK **不会自动加载**
  codemode / tool_search / MCP，必须把 factories 加进
  `DefaultResourceLoader.extensionFactories` 并 `session.bindExtensions()`。
  证据：`packages/coding-agent/src/index.ts:410-414`、
  `packages/coding-agent/docs/sdk.md:116`。
- **配置位置**：`~/.pi/agent/mcp.json`（global）+ trusted project
  `.pi/mcp.json`（project）。project entry 若无 `command`/`url`/`type`，只能
  覆盖 global 同名的 `enabled` / `exposure` / `toolExposure`；project 文件禁止
  `auth.provider`；服务器名只允许 `[A-Za-z0-9_-]+`，`-`/`_` 归一后冲突拒绝。
  证据：`packages/coding-agent/src/extensions/mcp/config.ts:75-150`。
- **CLI**：`pi mcp add/remove/list/login/logout`、`pi mcp list --json`、
  `--no-mcp`、`--extension builtin:mcp`、`/mcp` 交互管理。`--no-extensions`
  会禁用 built-in，显式 `-e builtin:mcp` 仍可加载。
  证据：`packages/coding-agent/src/extensions/mcp/cli.ts`、
  `packages/coding-agent/docs/mcp.md:1-100`、`packages/coding-agent/docs/cli.md:197-199,318-320`。
- **工具命名**：server tool 注册为 `mcp__<server>__<tool>`；字符串中非
  `[A-Za-z0-9_]` 替换为 `_`，超过 64 chars 或被同 server 其他 tool 占用时加
  8 位 sha256 后缀。resource tools 固定为 `list_mcp_resources` /
  `list_mcp_resource_templates` / `read_mcp_resource`。
  证据：`packages/coding-agent/src/extensions/mcp/tools.ts:79-95`、
  `packages/coding-agent/src/core/mcp-servers.ts:38-156`。

### 3.3 exposure 与 allowlist

pi 的 exposure 语义（`packages/coding-agent/src/core/mcp-servers.ts:52-75`、
`packages/coding-agent/docs/mcp.md:191-230`）：

| exposure | 模型如何到达 | SAT 适配含义 |
|---|---|---|
| `codemode`（默认） | 不声明给模型；由 `codemode` 脚本通过 `searchTools()` 等调用 | 需要启用 `codemode` 工具；SAT 不应默认开启 |
| `deferred` | `tool_search` 搜索后才声明给模型，之后直接调用 | **SAT 默认推荐**；需 loadout 带 `tool_search` |
| `direct` | 像 built-in 一样直接声明，也可从 codemode 调用 | 仅小集合；需 `--tools` 显式匹配 `mcp__server__*` |
| `hidden` | 注册但不可达 | 禁用/隐藏 server/tool |

`--tools` 的关键交互（`packages/coding-agent/docs/cli.md:132-138`、
`packages/coding-agent/src/core/agent-session.ts:1555-1575`）：

- 若 allowlist 没有 `mcp__*` 条目，MCP tools 仍会保留注册，供 codemode / tool_search
  使用；`direct` MCP tools 若未在 allowlist 中被命名/匹配，不会声明给模型；
- 只要 allowlist 出现一个 `mcp__*` 条目，MCP tools 也会被 allowlist 过滤；
- `tool_search` 必须自己在 allowlist/active tools 中（或被 MCP extension 激活）；
- `--no-tools` 会禁用所有工具；`--exclude-tools 'mcp__*'` 可单独排除 MCP tools。

### 3.4 auth / OAuth

- HTTP server 无 `Authorization` header 且未配置 `auth` 时使用 OAuth；
  支持 DCR / CIMD、PKCE、loopback callback、token refresh、step-up scope、
  多进程 refresh lock；token 存于 `<agent-dir>/mcp-auth.json`（0600）。
  证据：`packages/coding-agent/src/extensions/mcp/oauth.ts:1-10,140-170`、
  `packages/coding-agent/src/core/auth-storage.ts:37`。
- `auth: { provider }` 使用 pi provider token，仅允许 global config 且要求
  HTTPS（或 loopback）；project config 不能指定 credential 去向。
- 静态 header / env 支持 `${NAME}` 和 `!command`；`!command` 会在配置解析时
  执行本地命令——对 SAT 的 host-owned config 应禁止。
- OAuth 是**交互式**的：连接不会自行开浏览器；未授权时返回
  `needs-auth`，用户通过 `/mcp` 或 `pi mcp login` 完成浏览器或粘贴 redirect URL。

### 3.5 生命周期与输出

- server 在 `session_start` 后台连接；首个 prompt 只等待配置了 `direct` 的 server
  最多 10s；`deferred`/`codemode` 在 `tool_search` / script / resource tools 需要时
  等待；HTTP 网络错误 / 408 / 429 / 5xx 连试两次；断线后在下次调用重连；
  `notifications/tools/list_changed` 触发 tools 刷新；撤下的 tool 重新注册为
  `hidden`；session 结束时释放所有 connection。
  证据：`packages/coding-agent/src/extensions/mcp/index.ts:1114-1280`、
  `packages/coding-agent/src/extensions/mcp/runtime.ts:320-454`。
- 工具输出：模型可见文本超过 20KB 时截断中段，完整内容存临时文件；
  二进制 resource 除图片外存临时文件；`_meta` 不传给 codemode 脚本；
  tool call 不重试（可能已产生副作用），只读 resource/list 在瞬时 HTTP 错误时重试一次。
- `ui.notify` 在 RPC 模式会变成 `extension_ui_request` / `method: notify` 事件
  （`packages/coding-agent/src/modes/rpc/rpc-mode.ts:136-165`）；SAT 当前
  `rpc-client.ts` 没有消费该事件，因此 MCP 启动/认证告警默认不会变成 SAT 可见日志
  ——这是 Phase 1 需要补的接线点。

### 3.6 SAT worker 当前注入方式

SAT 当前 worker 不是 SDK session，而是 `pi --mode rpc` CLI 子进程。启动参数：

```text
--mode rpc
--no-extensions
--extension <a2a-extension>
--no-context-files
--no-skills
--skill <explicit paths>
--tools <loadout: 4 builtins + A2A base/SOP + create_rich_block>
--append-system-prompt <file>
--no-prompt-templates --no-themes
--no-mcp
--approve
...
```

证据：`packages/superagentteam-daemon/src/domains/workers/pi-spawn.ts:185-205`；
loadout 来源 `packages/superagentteam-daemon/src/domains/workers/tool-loadout.ts:13-37`。

关键事实：

- `--no-extensions` 关闭了 built-in `mcp`；`--no-mcp` 再加一道关闭；
- `--approve` 是 **project trust**，不是工具审批；它会让 worker 信任项目
  `.pi/settings.json` / `.pi/mcp.json` 等受保护资源（`docs/security.md:40-75`）。
  如果只把 `--no-mcp` 去掉而不改 trust / 配置来源，仓库自带的 `.pi/mcp.json`
  就可能触发本地 MCP 进程；
- SAT 的 worker 间普通工具调用走 control socket，MCP 不在该路径上；
  `InvocationCredential.allowedTools` 只约束 `superagentteam_*` 回调，不约束
  外部 MCP server 的工具；
- SAT 已有 `mcp__` / `mcp:` 分类与 trajectory source，但还没有 MCP 配置、
  启动、状态或告警接线。

## 4. 已支持 / 限制 / 缺口

### 4.1 pi v1.4.0 支持

| 能力 | 状态 | 证据 |
|---|---|---|
| stdio MCP client | 支持 | `packages/mcp/src/transports/stdio.ts`、`packages/coding-agent/src/extensions/mcp/runtime.ts` |
| Streamable HTTP client | 支持（含 session / SSE GET / resumption / reconnect） | `packages/mcp/src/transports/streamable-http.ts` |
| legacy SSE | 不支持，config 拒绝 | `packages/coding-agent/docs/mcp.md:64,79` |
| tools/list + tools/call + structuredContent | 支持 | `packages/mcp/src/client.ts:296-390` |
| resources list/templates/read | 支持；MCP App `ui://` 被过滤 | `packages/coding-agent/src/extensions/mcp/resources.ts` |
| prompts / sampling / elicitation / tasks | 不支持 | `packages/mcp/README.md:132`、`packages/coding-agent/test/mcp-conformance/README.md:39-45` |
| OAuth DCR / CIMD / PKCE / refresh | 支持（交互式 sign-in） | `packages/coding-agent/src/extensions/mcp/oauth.ts` |
| provider token (`auth.provider`) | 支持（global config、HTTPS/loopback） | `packages/coding-agent/src/core/mcp-servers.ts:137-150` |
| exposure codemode/deferred/direct/hidden | 支持 | `packages/coding-agent/src/core/mcp-servers.ts:52-75`、`packages/coding-agent/docs/mcp.md:191-230` |
| tool allowlist / exclude | 支持但语义特殊：无 `mcp__` 条目时 MCP 保留给 codemode/tool_search | `packages/coding-agent/src/core/agent-session.ts:1555-1575` |
| project trust | 支持；`.pi/mcp.json` 受 trust 控制 | `packages/coding-agent/docs/security.md:40-75` |
| SDK 自动加载 MCP | **不支持/需手动**：要加 `createMcpExtension()` 等 factory | `packages/coding-agent/docs/sdk.md:116` |
| MCP server | **无**（`pi-mcp` 是 client） | `packages/mcp/README.md:1-10` |

### 4.2 SAT 缺口

1. **无 MCP client 接线**：`--no-mcp` + `--no-extensions`；没有 SAT-owned config、
   tool loadout 联动、pool key 联动、状态读面。
2. **无 MCP server 包**：没有 server adapter、外部 credential、external tool
   profile；也没有外部 consumer 证据。
3. **project trust 风险未处理**：`--approve` 与未来启用 MCP 的组合会让 repo
   `.pi/mcp.json` 成为启动命令来源。
4. **OAuth headless 缺口**：pi 的 OAuth 流程需要用户交互；worker 的 agent dir
   是 per-spawn 瞬态目录，没有安全的共享 token/refresh 方案。
5. **告警不可见**：pi RPC 会发 `extension_ui_request notify`，SAT rpc-client 未处理。
6. **治理缺口**：`mcp-surface-governance` 之前没有复用卡；SAT 没有 MCP server
   admission / exposure 契约；但 `A2A_V1_TOOL_SPECS` 已是内部工具面的单一来源。

## 5. SAT 到底需不需要 MCP

### 5.1 Consumer matrix

| Consumer / 场景 | 需要 SAT MCP server？ | 需要 SAT MCP client？ | 判断 |
|---|---:|---:|---|
| 内部 pi RPC worker（当前全部 agent） | **No** | 仅当 operator 要外部 MCP 工具 | extension tools 已是 canonical；`--no-mcp` |
| in-process SDK pi session | No | 仅当 operator 要外部 MCP 工具 | SDK 可加 `createMcpExtension()` factory；无需 server |
| Operator CLI / HTTP API / Web Console | No | No | 已有 CLI / HTTP / SSE / operator session |
| 外部 agent runtime（Claude Code / Codex / Cursor / Antigravity 等） | **Maybe** | — | 只有它不能加载 pi extension 时才需要；当前没有命名 consumer |
| 远程 worker / 多主机 worker | Maybe（HTTP） | Maybe | 当前单机 daemon + local socket；v1 不做 |
| 第三方 MCP client / 插件 | Maybe | — | 无 marketplace/client 需求；不预造 |
| SAT agent 使用第三方 MCP server（docs、浏览器、数据库、SaaS） | No | **Maybe / opt-in** | pi 已有完整 client；SAT 只缺受控配置与接线 |
| GitHub 数据 | No | No | 保持 `gh` canonical；不安装 GitHub MCP，避免影子路径 |
| Memory / evidence / SOP / approvals | No | No | 已走 SAT extension tools；不要经 MCP 复制一份 |
| 模型 provider | No | No | provider ≠ agent runtime；pi 统一调用模型，MCP 不解决 provider 差异 |

### 5.2 结论

- **SAT MCP server 当前 consumer = 0。** 不应现在实现；只有出现“命名的外部
  MCP client / 外部 runtime，且不能加载 pi extension”时才启动 Phase 2。
- **SAT MCP client 不是内部 runtime 必需，但对 operator 有真实可选价值**：
  如果某个外部项目需要第三方 MCP server，pi v1.4.0 已经能接；SAT 需要做的是
  **受控启用**（host-owned config、trust off、default `deferred`、no OAuth
  headless 半成品、可观测、可回收），而不是重写 MCP client。
- **不要把“SAT 有 MCP server”当成架构完整性。** 没有消费者时，它只增加进程、认证、
  测试与双工具面成本；Clowder 的教训（F286/F043/F195）正是双拓扑会漂移。

## 6. 对设计的直接输入

1. **Phase 1（client）**：`packages/superagentteam-daemon/src/domains/mcp/` 负责
   host-owned catalog / scope / launch / status；`pi-worker/` 加一个 wrapper
   extension 调 `createMcpExtension({ loadConfig })`；worker 保持 `--no-mcp`、
   `--no-extensions`，显式加载 wrapper +（按需）`builtin:tool-search`；
   默认 `deferred`；不加载项目 `.pi/mcp.json`；project trust 关闭；MCP config
   digest 进入 worker pool key；OAuth 先在 Phase 1 明确不支持。
2. **Phase 2（server，条件性）**：`packages/superagentteam-mcp`（stdio adapter）
   + daemon 0600 `mcp` socket ingress；thread-scoped persistent credential
   （hash+salt、TTL/revoke、sidecar）；只暴露 3–5 个 thread-scoped 工具；
   不暴露 approval decide / merge / auth / admin；外部写工具需要显式
   `clientMessageId`；不向内部 worker 提供 SAT MCP server。
3. **治理**：F286 的 admission / exposure / 单 surface / rollback 语义作为
   `mcp-surface-governance` 复用卡；SAT 不复制 Clowder 的 tool inventory 和
   desktop/plugin 投影。详见 0025 与 F144。

## 7. Verified / Unknown

| 项 | 状态 | 说明 |
|---|---|---|
| Clowder 202 tools / 6 families | **verified** | baseline JSON + `schemaVersion 2` |
| Clowder stdio + stateless Streamable HTTP | **verified** | 源码入口 / gateway / route |
| Clowder per-call re-auth + allowlist | **verified** | `sharedToolAuthorizer` / `server-toolsets` |
| Clowder 无 resources/prompts 注册 | **verified** | `packages/mcp-server/src` 搜索无注册点 |
| Clowder F286 Phase D 尚未完成 | **verified** | F286 AC-D1..D3 未勾选 |
| pi v1.4.0 MCP client 能力 | **verified** | `packages/mcp` + `coding-agent` 源码 / docs / conformance baseline |
| pi MCP 不支持 prompts/sampling/elicitation/tasks/2026-07-28 | **verified** | README + conformance known failures |
| SAT worker `--no-mcp` / `--approve` | **verified** | `pi-spawn.ts:185-205` |
| SAT 当前无 MCP server/client 接线 | **verified** | 无 MCP 包；worker 显式关闭；无 `createMcpExtension` 调用 |
| SAT 外部 MCP consumer 数量 | **0 named** | 这是当前事实，不是永久结论 |
| OAuth 在 SAT headless worker 的安全共享方案 | **unknown / deferred** | 需要单独设计 host auth broker；Phase 1 不做 |
| 外部 runtime 是否需要 SAT MCP server | **unknown** | 没有命名 consumer；Phase 2 trigger 未满足 |

## 8. 复现 / 证据索引

```bash
# Clowder baseline count (in reference checkout)
node -e 'const fs=require("fs");const b=JSON.parse(fs.readFileSync("packages/mcp-server/governance/mcp-surface-baseline.json","utf8"));const m={};for(const t of b.tools)m[t.serverFamily]=(m[t.serverFamily]||0)+1;console.log({total:b.tools.length,families:m})'
# -> total 202, collab 149 / memory 23 / signals 12 / limb 6 / audio 11 / finance 1

# SAT A2A tool count / layers (in SAT worktree)
node -e 'import("./packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts").then(m=>{const c={base:0,sop:0};for(const n of m.A2A_V1_TOOL_NAMES)c[m.A2A_TOOL_POLICY[n].layer]++;console.log(m.A2A_V1_TOOL_NAMES.length,c)})'
# -> 38 { base: 29, sop: 9 }

# pi MCP implementation diff vs v1.4.0
git diff --stat v1.4.0 -- packages/mcp packages/coding-agent/src/extensions/mcp packages/coding-agent/src/core/mcp-servers.ts packages/coding-agent/docs/mcp.md
# -> only packages/mcp/package.json cross-spawn pin changed
```

主要证据路径：

- Clowder：`packages/mcp-server/src/{index,collab,memory,server-toolsets,canonical-server-tools,canonical-tool-registry,member-gateway,managed-mcp-config,native-turn-auth,shared-tool-authorization,tool-response-budget,secret-tool-guard,refresh-loop}.ts`、
  `packages/mcp-server/src/tools/invocation-auth.ts`、
  `packages/api/src/routes/member-mcp.ts`、
  `packages/api/src/domains/cats/services/agents/providers/provider-mcp-config.ts`、
  `docs/features/F286-mcp-surface-lifecycle-governance.md`、
  `docs/architecture/ownership/cells/mcp-surface-governance.md`。
- pi：`packages/mcp/README.md`、`packages/mcp/src/client.ts`、
  `packages/mcp/src/transports/{stdio,streamable-http}.ts`、
  `packages/coding-agent/docs/{mcp,cli,sdk,security}.md`、
  `packages/coding-agent/src/core/{mcp-servers,agent-session}.ts`、
  `packages/coding-agent/src/extensions/mcp/{index,runtime,config,tools,resources,oauth,cli}.ts`、
  `packages/coding-agent/test/mcp-conformance/README.md`。
- SAT：`packages/superagentteam-daemon/src/domains/workers/{pi-spawn,tool-loadout,pool}.ts`、
  `packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts`、
  `packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts`、
  `packages/superagentteam-daemon/src/domains/credentials/store.ts`、
  `packages/superagentteam-daemon/src/observability/tool-classification.ts`、
  `docs/architecture/{0007-a2a-runtime-chain,0008-agent-config}.md`。

[宪宪/deepseek-flash🐾]
