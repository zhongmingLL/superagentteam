---
title: "SAT MCP surface design — extension boundary, pi MCP client, conditional MCP server"
doc_kind: architecture
status: proposed
created: 2027-01-01
updated: 2027-01-01
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: [烁烁 (Kimi K3), 砚砚 (GLM 5.3 Flash), 墨墨 (Qwen 3.8 Flash)]
related_features: [superagentteam/F144, superagentteam/F016, codeteam/F018]
baseline: "superagentteam-work@476187748; pi v1.4.0"
source_research: "../reports/2027-01-01-sat-mcp-research.md"
---

# SAT MCP surface design

> **Status: Phase 0 + Phase 1 implemented（F144，待 review/合并）；Phase 2 条件性。**
> 本文回答 SAT 是否需要 MCP、与 pi extension tools 的边界，以及 client / server
> 各自的架构。Phase 1（外部 MCP client）已由 operator 2027-01-01 批准并实现
> （`domains/mcp/`、`pi-worker/mcp-extension.ts`、`superagentteam mcp` CLI、
> loadout/pool/notify 接线；实现状态与验证证据见 F144 feature 文档）；Phase 2
> （SAT MCP server）仍需要命名外部 consumer 触发。复用边界见
> `../reuse/mcp-surface-governance.md`，一手调研证据见
> `../reports/2027-01-01-sat-mcp-research.md`，feature 入口为
> `../features/F144-mcp-surface-governance.md`。

## 0. 结论先行

| 问题 | 结论 |
|---|---|
| SAT 内部 worker 要不要改成 MCP？ | **不要。** 38 个 `superagentteam_*` extension tools + 0600 control socket + per-turn credential 是当前 canonical 路径。 |
| SAT 要不要支持外部 MCP server？ | **可选、默认关闭。** pi v1.4.0 已实现 MCP client；SAT 只补 host-owned 配置、信任边界、exposure/allowlist、生命周期与可观测性。 |
| SAT 要不要暴露 SAT MCP server？ | **当前不做。** 0 个命名外部 consumer；只在“外部 runtime / MCP client 不能加载 pi extension”时启动条件性 Phase 2。 |
| 能不能让内部 worker 同时接 extension + SAT MCP server？ | **不能。** 同一能力只能有一个暴露面；否则会出现 `mcp__superagentteam__*` 与 `superagentteam_*` 双入口、授权绕过与测试漂移。 |
| MCP 是否等于审批？ | **不等于。** 外部 server 安装与 allowlist 是 host 配置；SAT 审批、SOP gate、review verdict 仍只走 SAT 自己的工具与 operator 门。 |

## 1. 现状与约束

### 1.1 SAT 当前真相

- **worker**：daemon 以 `pi --mode rpc` 启动 worker；`--no-extensions` 只显式加载
  `a2a-extension`，`--tools` 传精确 loadout，`--no-mcp` 关闭 MCP，`--approve`
  是 pi project trust（不是 tool approval）。
  证据：`packages/superagentteam-daemon/src/domains/workers/pi-spawn.ts:185-205`。
- **内部工具面**：`A2A_V1_TOOL_SPECS` 38 个 tools（29 base + 9 development SOP）+
  `create_rich_block`；extension 把调用经 Unix control socket 发给 daemon，
  daemon 按 `InvocationCredential.allowedTools` 做 fail-closed 校验。
  证据：`packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts`、
  `packages/superagentteam-daemon/src/pi-worker/a2a-extension.ts`、
  `packages/superagentteam-daemon/src/domains/a2a/tools/control.ts:276-312`。
- **auth**：`InvocationCredential` 绑定 `turnExecutionId` + thread + agent +
  session + `allowedTools`；token 只存 hash+salt；没有常驻外部 MCP credential。
- **架构边界**：`0007` 明确 v1 不做 MCP callback；`0008` 说明 MCP 统一由 pi
  负责，不保留 `mcpSupport` 字段。
- **可观测性钩子**：tool classifier 已把 `mcp__` / `mcp:` 归为 `mcp`，
  trajectory source 也区分 `mcp`；但 rpc-client 未消费 pi 的
  `extension_ui_request` notify，也没有 MCP 配置/启动状态读面。
- **安全前置**：项目 `.pi/mcp.json` 受 project trust 控制；SAT 的 `--approve`
  一旦与 built-in MCP 同时生效，仓库配置就可能触发本地 MCP 进程。

### 1.2 pi v1.4.0 可用能力（详见调研报告 §3）

- stdio + Streamable HTTP；无 legacy SSE；tools + resources；OAuth（交互式）；
  `mcp__<server>__<tool>` 命名；`codemode` / `deferred` / `direct` / `hidden`
  exposure；`tool_search`；`tools/list_changed`；20KB 输出截断与临时文件。
- 限制：无 MCP server、无 prompts/sampling/elicitation/tasks/2026-07-28；
  worker 的 agent dir 是瞬态目录，headless OAuth 没有安全共享方案；
  `--tools` 对 MCP 有特殊语义（无 `mcp__` 条目时保留给 codemode/tool_search）。

### 1.3 Clowder 可复用不变量（详见复用卡）

canonical registry / 单工具面 / 显式 exposure / 身份来自 verified credential /
每次调用重验 / 失败关闭 / header-only 或 0600 file / bounded output /
secret guard / 完整 family 原子切换。**不复制** Clowder 的 202 tools、6 server
拓扑、desktop/plugin profile、Redis invocation registry 或 agent-key 复杂度。
Clowder 同时接入外部 MCP（如项目级 `playwright`：官方 `@playwright/mcp` 的
`playwright-mcp` CLI，stdio + `--headless`；以及 `pencil` resolver）；这些不是
Clowder 自建 server，SAT 也不应自造 Playwright MCP。

## 2. Consumer matrix 与触发条件

| Consumer | SAT MCP server | SAT MCP client | 说明 |
|---|---:|---:|---|
| 内部 pi worker（当前全部 agent） | 不需要 | 仅 operator 主动启用外部 server | extension-first |
| operator CLI / HTTP / Web Console | 不需要 | 不需要 | 已有产品面 |
| 外部 agent runtime / 第三方 MCP client | 条件性需要 | — | 必须命名；只有不能加载 pi extension 才做 |
| 远程 / 多主机 worker | 条件性（HTTP） | 条件性 | 当前单机；v1 不做 |
| SAT agent 使用第三方 MCP 工具 | 不需要 | 可选 | pi 已实现；SAT 只做受控接线 |
| GitHub / memory / SOP / approvals | 不需要 | 不需要 | 保持 `gh` / extension tools |

**Phase 1 触发**：operator 明确希望 SAT agent 使用外部 MCP server。否则保持
`--no-mcp`。

**Phase 2 触发（同时满足）**：

1. 有一个**命名的**外部 consumer（非 pi runtime / 远程 worker / 第三方 MCP client）；
2. 它不能加载 pi extension，且需要标准 MCP 发现/调用；
3. 已有可授予的 thread-scoped credential 模型与窄工具子集；
4. operator 接受新增 server adapter 进程、依赖与测试成本。

## 3. 工具面边界与命名

### 3.1 三类工具面

| 面 | Owner | 注册位置 | 调用路径 | 身份 | 默认 |
|---|---|---|---|---|---|
| SAT extension tools | SAT daemon | `a2a-extension.ts` | Unix control socket → daemon `A2AToolService` | `InvocationCredential`（turn-scoped） | 开 |
| External MCP tools（client） | 外部 server | pi MCP wrapper extension | pi → stdio / Streamable HTTP server | 外部 server 自己的 auth | 关（Phase 1 opt-in） |
| SAT MCP server tools（server） | SAT daemon + `superagentteam-mcp` adapter | 外部 MCP client | 外部 client → stdio adapter → daemon socket ingress | thread-scoped persistent credential | 条件性 Phase 2 |

### 3.2 单工具面不变量

- 内部 worker **永远不**连接 SAT MCP server；即 `superagentteam_*` 只能有一个
  canonical 入口（extension）。
- 外部 MCP client 不使用 `superagentteam_*` extension；它只看到 Phase 2 批准的
  窄子集。
- 如果未来同一个能力同时存在 extension 与 MCP 两种名字，必须按完整 family /
  profile 原子切换，并移除旧名字、prompt、skill、fixture 与 consumer；不允许
  兼容 alias 作为回滚。
- MCP 工具名保持 pi 的 `mcp__<server>__<tool>`；SAT MCP server 对外仍用
  `superagentteam_*` tool name（不加 `cat_cafe_*` 别名），由 client 侧命名空间化。

### 3.3 与 approvals / SOP / skills 的边界

- 外部 MCP client 的 server 安装、enable、expose 由 **host-owned config** 决定；
  不是 agent 在对话里自行安装。
- `superagentteam_request_approval` / `record_sop_gate` / `record_review_verdict`
  等治理写操作不在外部 MCP client 默认面；Phase 2 first slice 也不包含。
- skills 不注册工具、不放宽工具权限；MCP client 的 exposure 与 loadout 由
  daemon 计算，skill 只能描述用法。
- Approval Hub / SOP gate 是领域状态；MCP tool call 本身不创建审批，也不代表
  审批已通过。

## 4. Architecture A — SAT 使用外部 MCP server（pi MCP client，Phase 1）

### 4.1 组件与进程边界

```text
operator / host
  │ 编辑 host-owned <dataDir>/mcp.json
  ▼
SAT daemon
  ├─ domains/mcp/catalog.ts        # parse / validate host catalog
  ├─ domains/mcp/resolver.ts       # project/agent scope + exposure + loadout delta
  ├─ domains/mcp/launch.ts         # write 0600 worker mcp-launch.json + env refs
  ├─ domains/mcp/status.ts         # superagentteam mcp list / status
  └─ domains/workers/pi-spawn.ts
        │ spawn pi --mode rpc --no-mcp --no-approve ...
        │        --extension a2a-extension
        │        --extension superagentteam-mcp-extension
        │        --extension builtin:tool-search (when deferred)
        ▼
pi worker (per-turn RPC process)
  ├─ a2a-extension               → control socket → SAT daemon
  ├─ superagentteam-mcp-extension → pi createMcpExtension({ loadConfig })
  │        ├─ stdio MCP server process(es) (operator-installed)
  │        └─ Streamable HTTP server(s) (operator-installed)
  └─ built-in tools / SAT extension tools
```

**包位置**：

- daemon 内新增 `packages/superagentteam-daemon/src/domains/mcp/`（配置、解析、
  启动投影、状态、后续 server ingress）。
- worker 内新增 `packages/superagentteam-daemon/src/pi-worker/mcp-extension.ts`
  （薄 wrapper，调用 pi 导出的 `createMcpExtension()`）。
- CLI 新增 `packages/superagentteam-daemon/src/cli/mcp.ts`（`superagentteam mcp`）。
- Phase 1 **不**新建 npm 包、不修改 pi kernel；使用 pi 已导出的
  `createMcpExtension` / `McpExtensionOptions`。

### 4.2 host-owned catalog 与 scope

**唯一 server 定义来源**：`<dataDir>/mcp.json`（由 operator CLI 管理，权限 0600）。
项目 / agent 不能在该文件之外定义 command/url/headers。

Schema 是 pi `mcpServers` 的超集：

```jsonc
{
  "version": 1,
  "mcpServers": {
    "docs": {
      "command": "/usr/local/bin/docs-mcp",       // stdio
      "args": ["--stdio"],
      "env": { "DOCS_TOKEN": "${DOCS_TOKEN}" },   // 只允许 ${VAR}，不允许 !cmd
      "cwd": "/opt/docs-mcp",
      "enabled": true,
      "exposure": "deferred",                      // SAT 默认
      "toolExposure": { "delete_*": "hidden" },
      "description": "Product docs search",
      "timeout": 60,
      "projects": ["*"],                           // 或 canonical project roots
      "agents": ["*"]                              // 或 agent ids
    }
  }
}
```

规则：

- `scope: host`：只有 host catalog 定义 server；`projects` / `agents` 是
  activation scope，默认不匹配任何项目，需显式 `*` 或具体值。
- 不读取项目 `.pi/mcp.json`；不读取 `superagentteam.project.yaml` 的 MCP
  server 定义。项目 profile 若未来要参与，只能声明 host catalog 中已有 server
  的 allowlist，不能定义可执行 server（Phase 1 不做）。
- `command` 必须是绝对路径或 operator 明确允许的可执行名；`cwd` 必须存在且在
  host 允许目录内；`url` 必须是 `https:` 或 loopback `http:`（与 pi 校验一致）。
- `env` / `headers` 值只接受 `${NAME}` 引用或字面非敏感常量；**拒绝 `!command`**，
  避免配置解析执行 shell。daemon 在 spawn 时只把被引用的环境变量传给 worker，
  不把其他 host env 全量注入；`mcp.json` 与日志不出现解析后的 secret。
- `oauth` 在 Phase 1 显式拒绝（`mcp_oauth_unsupported`）；`auth.provider` 默认拒绝
  （避免把模型 provider key 发给任意外部 server），如需作为显式 opt-in 由后续
  phase 决定。
- 配置文件解析失败、server 名冲突、`exposure` 非法、command/url 缺失：整条
  server skip 并记录 typed warning，不阻塞其他 server 与 worker 启动。

### 4.3 worker 注入与 project trust

1. daemon 在 spawn 前解析 `(projectPath, agentId)`，得到 enabled server 列表；
   写 `<workerAgentDir>/mcp-launch.json`（0600）包含 `LoadedMcpConfig` 形状
   （`servers` + `autoEnableCodemode: false`）与 server → env 名称映射。
2. worker 启动参数保持 `--no-extensions`、`--no-mcp`、`--tools <loadout>`；
   额外加入：
   - `--extension <mcp-extension>`（总是显式加载 SAT wrapper；它内部调用
     `createMcpExtension()`）；
   - `--extension builtin:tool-search`（有 `deferred` server 时）；
   - `--extension builtin:codemode`（仅 operator 明确 `codemode` exposure 时）；
   - `--no-approve`（MCP-enabled worker 必须明确关闭 project trust；即使 wrapper
     用 `loadConfig` 覆盖，仍做 defense in depth）。
3. wrapper 的 `loadConfig` 只读 `SUPERAGENTTEAM_MCP_LAUNCH_FILE`，返回上述配置；
   `updateConfig` 直接拒绝（worker 内 `/mcp` 不能修改 host config），`openUrl`
   拒绝（Phase 1 无交互 OAuth）；`startupWaitMs` 取 host 配置默认 10s；`logPath`
   指向 worker 自己的 0600 `mcp.log`（由 daemon 回收/不进入仓库）。
4. **为什么保持 `--no-mcp`**：它关闭 pi 的 built-in `mcp` extension，避免与 SAT
   wrapper 重复连接/重复 `/mcp`；wrapper 自己调用 `createMcpExtension()`，仍使用
   pi 的完整 MCP 实现与 `mcp__` 命名。这是 extension-first 的零 kernel patch 方案。
5. 若 wrapper 不加载（未配置 MCP），worker 参数与当前完全一致；MCP 是严格 opt-in。

### 4.4 exposure / allowlist / loadout

**默认 exposure：`deferred` + `tool_search`。** 理由：不把 MCP schemas 全量塞入
system prompt/tool declarations，也不默认引入 `codemode` 的任意 JS 执行面；
`tool_search` 只声明少量匹配工具，符合 F286 的 progressive disclosure 方向。

Worker `--tools` 推导：

1. 现有 loadout：`read,bash,edit,write` + 29 base A2A + `create_rich_block`
   （active SOP 时再加 9 SOP tools）；
2. 有 `deferred` server → 加 `tool_search`；有 `codemode` server → 加 `codemode`；
3. 有 `direct` server → 对每个 enabled server 加 `mcp__<server>__*`（pi 的
   allowlist 一旦出现 `mcp__` 条目就会过滤其他 MCP tools，因此必须覆盖所有
   enabled server；direct tool 由 `toolExposure` 控制具体声明）；
4. 没有 `direct` server 时**不**加 `mcp__*` 条目：pi 会把 MCP tools 保留注册给
   `tool_search` / `codemode`，但不会直接声明给模型。

不变量：

- MCP tools 不进入 `InvocationCredential.allowedTools`（它们不回调 SAT control
  socket）；SAT credential 仍只授权 `superagentteam_*`。
- `mcp__` namespace 与 `superagentteam_*` 不相交；不提供别名映射。
- `toolExposure` 的 exact match 优先于 pattern；`hidden` 在注册/调用时 fail closed。
- `codemode` 只有在 operator 明确选择时启用；SAT 不把它作为默认 MCP 入口。

### 4.5 auth 与 secret

Phase 1 支持：

- stdio server 的 `env` `${VAR}` 引用：daemon 从 host env 解析，只把所需变量注入
  worker 的 MCP server env；`mcp-launch.json` 保存引用名而不是明文值。
- HTTP server 的 `headers` `${VAR}` 引用（如 `Authorization: Bearer ${DOCS_TOKEN}`）；
  仍是 server 自身 auth，不经过 SAT 的 `InvocationCredential`。
- 允许无 auth 的 loopback 开发 server；非 loopback HTTP 必须显式配置 auth 或
  operator 明确接受无 auth 风险（默认拒绝无 auth 远程 server）。

Phase 1 明确不支持：

- `!command` 值（配置解析时执行本地命令）；
- `oauth` 配置（pi 的 OAuth 需要交互式 `/mcp login`；worker agent dir 是瞬态
  目录，缺少安全共享 refresh 方案）；配置中出现 `oauth` 时 server 标记
  `mcp_oauth_unsupported`，不启动；
- `auth.provider`（避免把模型 provider token 发给外部 MCP server）。

Phase 2 若要做 OAuth，必须另立设计：host-side auth broker 或共享 0600
credential store + 多进程 refresh lock + revoke/rotation；不能只是把 pi 的
`mcp-auth.json` 复制到每个 worker 后当已支持。

### 4.6 lifecycle 与 worker 复用

- **启动**：worker 的 `session_start` 后，wrapper 调用 pi `createMcpExtension`
  后台连接；`direct` server 的第一个 prompt 最多等待 `startupWaitMs`（默认
  10s）；`deferred` / `codemode` 在 `tool_search` / script / resource tools 需要时
  等待。连接失败或 `needs-auth` 不阻塞 worker turn。
- **工具变化**：pi 监听 `notifications/tools/list_changed` 刷新；撤下的 tool 变
  `hidden`；SAT 不额外缓存工具清单作为第二真相。
- **worker 复用**：MCP config 的规范化 digest（server names + command/url +
  exposure + toolExposure + launch env 名称 + scopes）纳入 worker pool key；
  配置变化或 scope 变化使旧 worker 不再复用。不能只依赖 tool loadout 名。
- **会话结束**：worker `session_shutdown` 由 pi extension 释放 connection；
  stdio server 按 pi 规则收尾整个 process group；daemon 只清理自己的 spawn
  目录与 launch 文件。
- **配置变更**：`superagentteam mcp add/remove` 修改 host catalog；下一次 worker
  spawn 使用新配置；活跃 worker 不在 turn 中热改。`superagentteam mcp list`
  在隔离环境中探测 server 状态（不启动 agent worker、不碰 runtime data）。
- **失败策略**：单个 server 失败只影响该 server 的工具；不把整个 turn 标成
  failed；tool call 失败按 pi 的 `isError` 返回给模型，并在 RPC notice / 日志中
  记录不带 secret 的诊断。

### 4.7 可观测性与 RPC 接线

- **tool events**：pi transcript 中的 `mcp__<server>__<tool>` 已由 SAT
  `classifyTool` 归为 `mcp`，trajectory 也标记 `mcp` source；Phase 1 保持该
  canonical 关联，不建第二 metrics store。
- **RPC notify**：pi RPC 的 `extension_ui_request` / `method:"notify"` 目前被
  SAT rpc-client 丢弃。Phase 1 需把它投影为 worker notice（写入 daemon 日志 /
  turn context 可读的 bounded 提示），用于 MCP 配置错误、连接失败、`needs-auth`；
  不把 notify 当作 approval 或 task 状态。
- **daemon 日志**：记录 `mcp.config.resolved`（server 名、数量、scope、exposure）、
  `mcp.launch`（worker id、server 名）、`mcp.server.failed`（server 名、错误摘要，
  不含 env/header 值）、`mcp.oauth.rejected`；不记录 credential 明文。
- **诊断命令**：`superagentteam mcp list [--json]` 输出 server、scope、enabled、
  exposure、transport、recent state；不打印 `env` / `headers` 值。
- **健康边界**：MCP 是可选能力，不进入 daemon `/ready` 的硬依赖；daemon/worker
  可以在 MCP 全失败时继续运行。

### 4.8 Phase 1 非目标

- 不替代内部 extension tools；不把 SAT A2A tools 放进外部 MCP server。
- 不支持 MCP prompts / sampling / elicitation / tasks / batch JSON-RPC /
  legacy SSE / 2026-07-28。
- 不支持 headless OAuth / `auth.provider`。
- 不支持自动从仓库 `.pi/mcp.json`、`.mcp.json` 或插件市场发现/安装 server。
- 不把外部 MCP tool 调用转入 SAT Approval Hub，也不让外部 server 写入 SAT
  内部 store（除非它另被授予 SAT MCP server credential，属于 Phase 2）。
- 不做远程 worker 的 MCP 配置分发；不做多租户配额/计费。

## 5. Architecture B — SAT 对外提供 MCP server（条件性 Phase 2）

> **前置：Phase 2 trigger 必须满足（§2）。** 没有命名外部 consumer 时，不实现
> 本节代码；这里冻结的是“如果要做，应该长什么样”的边界与最小切片。

### 5.1 包位置与进程边界

```text
external MCP client (Claude Code / Codex / Cursor / remote worker)
  │  stdio MCP (Phase 2 first slice)
  ▼
superagentteam-mcp  (packages/superagentteam-mcp, standalone stdio adapter)
  │  读取 0600 credential sidecar；不直接访问 SQLite / 业务 store
  │  通过 0600 Unix socket 调用 daemon
  ▼
SAT daemon (mcp.sock ingress)
  │  verify grant → resolve principal → thread scope → tool allowlist
  ▼
existing A2AToolService / MessageStore / TaskStore / SOP read models
```

- `packages/superagentteam-mcp`：独立包，依赖 `@modelcontextprotocol/sdk` 的
  server + stdio transport（新外部依赖需 supply-chain 检查并在包级说明 / PR 记录；
  不修改 pi kernel）。它只做协议适配与 typed error，
  不持 DB、不做业务判断。
- daemon 新增 `domains/mcp/ingress.ts`：0600 Unix socket（例如
  `<dataDir>/run/mcp.sock`）与 `McpGrantRegistry`；复用既有
  `A2AToolService` / read models 的同一 service，不新建第二套消息/任务 store。
- 可选 Phase 3：daemon `/api/mcp` Streamable HTTP（loopback-only、POST-only、
  stateless、header bearer）用于不能 spawn stdio 的 ACP/远程 client；在那之前
  不做 HTTP listener。

### 5.2 transport

- **Phase 2 只做 stdio**：外部 client 启动 `superagentteam-mcp`，通过
  `SUPERAGENTTEAM_MCP_CREDENTIAL_FILE`（0600）与 `SUPERAGENTTEAM_MCP_SOCKET`
  连接 daemon。credential 不进 argv、URL、日志或 tool args。
- 不做 legacy HTTP+SSE。Streamable HTTP 只有在命名远程/ACP consumer 出现时做
  Phase 3，沿用 Clowder member gateway 的 stateless POST + header-only +
  loopback 默认策略；远程暴露需要显式 TLS/反代与 operator 授权。
- MCP server 只声明 `tools` capability；Phase 2 不提供服务端 resources /
  prompts（与 Clowder 一致，且避免把 SAT 数据变成第二个读面）。

### 5.3 auth / identity 与 credential

- **thread-scoped persistent credential**（不是 operator key，不是 per-turn
  `ct1` token）。新表 `mcp_grants`（或等价迁移）：`grantId`、`userId`、
  `agentId`、`threadId`、`allowedTools`、`label`、`tokenHash`、`tokenSalt`、
  `createdAt`、`expiresAt`、`revokedAt`、`lastUsedAt`。
- CLI：`superagentteam mcp grant --thread <threadId> --agent <agentId> --tools
  thread_context,list_tasks,get_workflow_sop,post_message --ttl 7d`；输出一次
  credential sidecar 路径（0600）。`revoke` 立即让 grant 失效；`list` 不显示
  secret。默认不自动签发。
- 每次 `tools/call` 都重新验证：token hash、active、未过期、daemon binding、
  thread 仍归属同 user、agent enabled、tool 在 `allowedTools`、tool 所需 scope
  满足；任一失败返回 typed MCP error（不降级 ambient 权限）。
- principal 从 verified grant 派生（`userId + agentId + threadId`），tool args
  不能声明 `from` / `role` / `agentId`。外部 client 不能通过参数切换到其他 thread。
- external grant 不授予 operator 权限；approval decide / merge / auth / config /
  credential management 永不进入 external tool surface。

### 5.4 工具面（first slice 3–5 个）

复用 `A2A_V1_TOOL_SPECS` 的规范语义，但只投影 thread-scoped 子集：

| Tool | 风险 | Phase 2 默认 | 说明 |
|---|---|---|---|
| `superagentteam_thread_context` | read | 开 | 只读授予 thread；显式 `threadId` 必须等于 grant thread（或省略用 grant thread） |
| `superagentteam_list_tasks` | read | 开 | 只读授予 thread 的 tasks |
| `superagentteam_get_workflow_sop` | read | 开 | 只读授予 thread 的 SOP board / 项目 overlay |
| `superagentteam_post_message` | write | 开（可关） | 只写授予 thread；`targets` 可选，但不得跨 thread；需要 `clientMessageId` |
| `superagentteam_cross_post_message` | write | 关 | 需另授目标 thread；Phase 2 不做 |

默认**不包含**：approval decide / `request_approval` / `record_sop_gate` /
`record_review_verdict` / `request_review` / `handoff_task` / `return_task` /
`release_task` / `update_workflow_stage` / schedule / session handoff /
workspace navigation / preview / publish image / votes / multi_mention。
这些要么是治理写面，要么依赖 operator Hub/UI，不适合作为第一 slice。

工具名保持 `superagentteam_*`；外部 pi client 会显示为
`mcp__<server-name>__superagentteam_*`。不添加 `cat_cafe_*` 别名，不造万能
`manage(resource, action, payload:any)`。

### 5.5 idempotency / lifecycle

- 外部 MCP client 没有 `piExtToolCallId`。写工具（`post_message`）在 MCP adapter
  schema 中要求 `clientMessageId`（1..128 chars）作为幂等键；daemon 用
  `(grantId, clientMessageId)` 的 bounded claim map（上限 1000/grant）复用
  “同 key 同 intent → replay；同 key 不同 intent → conflict”；不伪造
  TurnExecution，也不把 MCP request id 当稳定 key。
- adapter 启动：读取 credential → 连接 socket → daemon verify grant → 启动
  MCP stdio server；`tools/list` 只投影 grant 的 allowed tools；不缓存授权。
- adapter 结束时释放 socket / stdio；daemon 侧不留 session authority；grant
  只由 operator revoke/expire。
- 工具调用与 thread messages 同事务写入；**不**为 MCP server 建第二轨迹库。
  daemon 记录 bounded audit（grantId/agentId/threadId/tool/status/duration，
  不含参数正文/secret），并复用 `tool_usage_events` 分类。

### 5.6 与 daemon / worker / skills 的集成

- **daemon**：MCP ingress 调用与 extension 相同的 `A2AToolService` 方法；
  不复制消息、任务、SOP、memory 逻辑。
- **worker**：内部 worker 不连接该 server；`--no-mcp` 与 single-surface 不变量保持不变。
  外部 client 与 SAT 本地 agent 同时存在于同一 thread 时，消息/任务都落在同一
  canonical store，经 thread 可见。
- **skills / SOP**：外部 client 不自动获得 SAT skills/SOP prompt；它只通过
  `thread_context` / `get_workflow_sop` 读取项目与 workflow 状态。若未来要给
  外部 agent 注入 skill，需单独设计，不借用 MCP tool 面。
- **governance**：新增 external tool 必须过 F286 风格 admission（resource family /
  risk / exposure / allowlist / negative test）；外部 grant 的 `allowedTools`
  是运行时第二道门。

### 5.7 Phase 2 非目标

- 不做多用户/多租户 SaaS 身份、OAuth AS、marketplace、计费。
- 不做 SAT MCP server 的 HTTP 公网端点；远程/ACP 需求触发 Phase 3。
- 不暴露 operator 工具、审批决定、merge、认证、配置修改、任意 shell/文件读写。
- 不让 MCP client 获得内部 extension 的 `piExtToolCallId` claim 语义之外的隐式
  权限；不共享 operator key。
- 不把 MCP server 当作内部 worker 的替代 transport。

## 6. Governance / approvals / observability 总边界

### 6.1 F286 风格治理在 SAT 的落法

- **single source of truth**：内部工具面继续以 `A2A_V1_TOOL_NAMES` /
  `A2A_V1_TOOL_SPECS` + `tool-loadout.ts` 为唯一来源；Phase 2 若要 MCP adapter，
  在开工时把纯 spec 模块提取到 shared，避免两份 schema 漂移。
- **admission**：MCP client 的 server admission 是 host-owned catalog 校验；
  MCP server 的 tool admission 是 external profile + allowlist + F286 风格
  resource/risk/exposure 声明；不新增无边界顶层工具。
- **exposure**：外部 MCP client 默认 `deferred`；SAT MCP server 默认只投影
  grant 的窄子集；不默认 `codemode` / `direct`。
- **atomic cutover**：如果未来替换某个 family（例如把 SAT MCP server 的某工具
  从 external profile 移除），同一变更同时更新 catalog/allowlist/prompt/skill/
  fixture/tests；不保留 deprecated alias。回滚是恢复上一版本，不是双面并存。
- **no second registry**：SAT 不维护第二份“所有 MCP 工具”手写清单；client
  server 列表来自 host catalog，server tools 来自 `A2A_V1_TOOL_SPECS` 投影。

### 6.2 approval / operator 边界

- host catalog 的 add/remove/enable/disable 是 operator 操作（CLI/文件权限 0600）；
  agent 不能通过对话自行安装 MCP server。
- 外部 MCP tool call 不创建 SAT Approval Hub 条目，也不自动代表“operator 已同意”；
  server 安装本身就是 operator 的授权动作，tool allowlist/exposure 是持续约束。
- SAT 内部 approval / SOP gate / review verdict 仍只由 SAT extension tools
  或被明确授予的 SAT MCP server（Phase 2 默认不授予治理写工具）触发。
- 不提供 MCP 级 `approve` / `deny` 工具；不把 Approval Hub 变成外部 MCP 审批代理。

### 6.3 observability 边界

- 外部 MCP client：复用 pi 的 `mcp__` tool events + SAT `classifyTool` /
  trajectory；补 RPC `notify` 投影与 daemon 配置/启动日志。
- SAT MCP server（Phase 2）：复用 `tool_usage_events` / A2A log / thread
  messages；adapter 不建第二 telemetry store；审计只记录 refs 与无正文摘要。
- 所有 MCP 日志：不打印 token/header/env 明文；server log 文件 0600；
  `superagentteam mcp list` 只显示状态，不显示 secret。

## 7. Verification 与 AC 映射

### 7.1 本设计阶段（Phase 0，已完成/本次交付）

- **AC-D0-1**：调研报告包含 Clowder 202 tools / 6 split stdio / member gateway /
  invocation & native auth / exposure / lifecycle / provider 接线的当前一手证据。
- **AC-D0-2**：pi v1.4.0 能力、限制、`mcp__` / allowlist / exposure / OAuth /
  worker 注入事实与 `verified / unknown` 表完整记录。
- **AC-D0-3**：明确回答 SAT 是否需要 MCP、consumer matrix、extension vs MCP
  boundary、Phase 1/2 触发条件。
- **AC-D0-4**：补齐 `docs/reuse/mcp-surface-governance.md` 复用卡；创建 F144
  feature 文档与 BACKLOG 行；设计/索引文档可被 `check:doc-index` 校验。
- **AC-D0-5**：不写产品代码、不改 runtime、不生成第二套工具注册表。

### 7.2 Phase 1（client；operator 批准后）

- **AC-C1**：host-owned `<dataDir>/mcp.json` 是唯一 server 定义来源；项目
  `.pi/mcp.json` / `.mcp.json` 不参与；MCP-enabled worker 使用 `--no-approve`
  且 wrapper `loadConfig` 覆盖默认读取；负例证明 repo 注入不会启动 server。
- **AC-C2**：worker 保持 `--no-mcp --no-extensions`，显式加载 SAT wrapper；
  默认 `deferred` + `tool_search`；`direct` / `codemode` 需显式 opt-in；loadout
  与 pi 的 `--tools` 语义有单测 + 真实 worker smoke。
- **AC-C3**：stdio + Streamable HTTP 均可通过 pi 接入；只接受 `${VAR}` env/header，
  拒绝 `!command`、`oauth`、`auth.provider`；secret 不出现在 `mcp-launch.json`、
  日志、git；0600 launch file。
- **AC-C4**：MCP config digest + loadout 进入 worker pool key；配置变化使用
  新 worker；单个 server 失败不阻塞 turn；session 结束释放 connection 与
  stdio process group。
- **AC-C5**：RPC `extension_ui_request notify` 投影为 bounded daemon 日志/notice；
  `mcp__` tool 事件继续归入 `mcp` 分类/trajectory；`superagentteam mcp list`
  输出状态且不含 secret。
- **AC-C6**：真实 pi RPC worker + fixture stdio MCP server E2E 证明
  `deferred` 发现/调用与 `direct` 声明；Streamable HTTP fixture 覆盖连接/调用；
  负例覆盖 project config、disallowed tool、secret redaction、server failure；
  `npm run check` / `build:offline` / non-author review。

### 7.3 Phase 2（server；触发后才做）

- **AC-S1**：命名外部 consumer 的 E2E 证明 stdio adapter → daemon socket →
  `A2AToolService`；内部 worker 仍只加载 extension，不出现 `mcp__superagentteam__*`。
- **AC-S2**：thread-scoped grant 的签发/过期/revoke/越权 thread/越权 tool 全部
  fail closed；identity 不从 args 读取；operator 权限不可获得。
- **AC-S3**：first slice 工具（§5.4）与写工具 `clientMessageId` 幂等；
  不暴露 approval/merge/auth/admin；新增工具过 admission 表与 negative tests。
- **AC-S4**：adapter 不持 DB、不建第二 store；MCP 调用与 thread/任务/SOP 读模型
  同源；audit 不含 secret/正文；supply-chain 检查通过。
- **AC-S5**：独立安全/契约 review；如果做 HTTP，另做 loopback/header/forwarded
  header/query credential 负例与 operator 授权。

## 8. 分阶段计划

| Phase | 范围 | 触发 | 交付 | 状态 |
|---|---|---|---|---|
| Phase 0 | 调研 + 设计 + reuse card + F144 spec | 本次 mission | 本文 + report + card + feature/BACKLOG | 已交付 |
| Phase 1 | SAT MCP client（外部 MCP servers） | operator 2027-01-01 同意 | host catalog/CLI、wrapper extension、loadout/pool 接线、notify/log、E2E | 已实现（F144，待 review/合并） |
| Phase 2 | SAT MCP server（stdio，窄子集） | 命名外部 consumer + §2 四条件 | `packages/superagentteam-mcp`、daemon socket ingress、thread-scoped grant、first-slice tools、E2E | 条件性，未排期 |
| Phase 3 | OAuth/auth broker、Streamable HTTP、远程/ACP | 命名远程 consumer + 安全设计 | host auth broker / HTTP gateway / 扩展授权 | 远期，不做 |

## 9. 风险与回滚

| 风险 | 处置 |
|---|---|
| 仓库 `.pi/mcp.json` / project trust 触发任意本地 MCP 命令 | host-only catalog；`--no-approve`；wrapper `loadConfig` 覆盖；负例测试 |
| 外部 MCP server 读取/泄露 host env 或 secret | `${VAR}` 引用不落盘；拒绝 `!command`；0600 launch；日志/状态脱敏（Phase 1 已知偏差：worker env 仍透传 host env，pi stdio 默认继承） |
| 外部 MCP tool 绕过 SAT 工具权限 | 明确边界：外部工具不受 `InvocationCredential` 约束；默认关闭、host allowlist、默认 `deferred`；不把 SAT server 挂到内部 worker |
| 双工具面 / 旧名残留 | single-surface invariant；Phase 2 按 family 原子切换；stale reference test |
| headless OAuth 半成品导致 token 丢失/并发 refresh 冲突 | Phase 1 拒绝 `oauth`；单独设计 host auth broker 后再开 |
| worker 复用旧 MCP 配置 | config digest 进 pool key；配置变更回收 worker |
| 外部 MCP server 失败拖垮 turn | 失败仅影响该 server/tool；不进入 daemon readiness 硬依赖；bounded notice |
| SAT MCP server 工具面膨胀/越权 | thread-scoped grant；3–5 tool first slice；不暴露治理写面；F286 admission |
| 新增 server SDK 依赖供应链风险 | Phase 2 前 supply-chain audit + version pin；零 kernel patch |
| 回滚 | Phase 1：关闭 host config / 忽略 MCP wrapper，worker 回到 `--no-mcp`；已安装配置保留但不加载。Phase 2：revoke grants + 停用 socket ingress；thread 数据保留，无第二 store 迁移。 |

## 10. Open questions / operator decisions

1. **Phase 1 go/no-go**：**已决定（2027-01-01）**：operator 要求「支持 mcp，装上
   playwright」→ Phase 1 实现；Playwright 走外部 `@playwright/mcp`（不自造 server）。
2. **Phase 1 default exposure**：**已采用** `deferred` + `tool_search`（不默认开
   `codemode`）；`direct`/`codemode` 需在 catalog 中显式配置。
3. **Phase 1 OAuth**：**已决定**：只支持静态 `${VAR}` header/env；OAuth 留到
   Phase 3，不在本 phase 偷做。
4. **Phase 2 trigger**：是否有命名的外部 agent runtime / MCP client 计划加入
   SAT？如果没有，F144 Phase 2 保持条件性，不分配实现工作量。
5. **F 编号**：`F143` 已随 PR #675（tasks page redesign）合入；本设计使用下一个
   编号 **F144**。

## 11. 关联文档

- 调研报告：`../reports/2027-01-01-sat-mcp-research.md`
- 复用卡：`../reuse/mcp-surface-governance.md`
- Feature：`../features/F144-mcp-surface-governance.md`
- pi MCP 文档（upstream v1.4.0）：`packages/coding-agent/docs/mcp.md`
- pi SDK MCP：`packages/coding-agent/docs/sdk.md#codemode-mcp`
- SAT 当前链路：`0007-a2a-runtime-chain.md`、`0008-agent-config.md`、`0019-a2a-runtime-chain-as-built.md`
- Clowder 参考：`F286`、`docs/architecture/ownership/cells/mcp-surface-governance.md`（参考仓 repo-relative）

[宪宪/deepseek-flash🐾]
