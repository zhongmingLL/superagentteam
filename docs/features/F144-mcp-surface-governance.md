---
feature_ids: [superagentteam/F144]
related_features: [superagentteam/F016, superagentteam/F128, codeteam/F018]
topics: [mcp, pi, tool-surface, governance, external-runtime]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01 dispatch：研究 Clowder MCP、当前 pi MCP 支持，并设计 SAT MCP；先只读调研 + 设计，不写产品代码。同日 operator：「当前我要求很简单，支持 mcp，装上playwright」→ Phase 1 实现。"
---

# F144: SAT MCP surface governance — pi MCP client + conditional MCP server

> **Status: Phase 0 + Phase 1 implemented（PR #679 merged `47229e08d`；reviewed exact HEAD `2e37a246e`，砚砚 approve，P1/P2 零，3 条 P3 放行）；Phase 2 条件性未做。**
> Phase 1（外部 MCP client，operator 2027-01-01 批准）已实现：host-owned
> `<dataDir>/mcp.json` + `superagentteam mcp` CLI、pi `createMcpExtension` 的
> SAT wrapper（worker 保持 `--no-mcp`，MCP-enabled 时 `--no-approve`）、
> exposure→loadout、config digest→worker pool、`extension_ui_request notify`
> 日志投影与 doc 契约。Phase 2（SAT MCP server）仍要求命名外部 consumer。
>
> **Runtime/A2A mandatory pre-read：** `docs/architecture/0007-a2a-runtime-chain.md`、
> `docs/architecture/0019-a2a-runtime-chain-as-built.md`、`docs/architecture/0025-mcp-surface-design.md` 与
> `docs/architecture/0021-e2e-acceptance-standard.md`。不得在 feature 内另造与
> thread-first / 0007 冲突的工具面或第二 store。

## Why

SAT 当前以 pi extension tools + 0600 control socket 运行内部 A2A 工具面，worker
显式 `--no-mcp`；pi v1.4.0 已自带 stdio / Streamable HTTP / OAuth / resources /
exposure / `tool_search` 的 MCP client，但 SAT 没有接线。同时，Clowder 已有一套
成熟的 MCP 治理不变量（canonical registry、exposure、allowlist、per-call reauth、
single-surface cutover），SAT 的 `mcp-surface-governance` reuse card 此前缺失。

在投入实现前，需要把两个不同问题分开：SAT 是否应让 agent 使用外部 MCP server
（client），以及 SAT 是否应对外提供 MCP server。当前事实是：

- 内部 pi worker 没有用 MCP 的必要：38 个 `superagentteam_*` extension tools 已在
  real RPC 路径上工作。
- SAT MCP server 当前有 **0 个命名外部 consumer**；提前实现只会引入双工具面、
  外部 credential、额外进程与测试成本。
- 但 pi MCP client 已存在，operator 可能希望外部项目使用第三方 MCP 工具；这需要
  SAT-owned 配置与信任边界，不能简单去掉 `--no-mcp`（`--approve` 会信任项目
  `.pi/mcp.json`）。

本 feature 先冻结设计、消费者矩阵、安全边界与分阶段计划，避免“为完整性而建
MCP server”或让仓库配置成为 worker 的启动命令来源。

## Current State / 现状基线

- 内部 worker：`pi --mode rpc --no-extensions --extension a2a-extension --tools
  <loadout> --no-mcp --approve`（`packages/superagentteam-daemon/src/domains/workers/pi-spawn.ts:185-205`）。
- 内部工具面：38 个 A2A tools（29 base + 9 development SOP）+ `create_rich_block`；
  `A2A_V1_TOOL_SPECS` 是单一 spec 来源；调用经 Unix control socket，daemon 按
  `InvocationCredential.allowedTools` fail closed。
- pi MCP client：v1.4.0 支持 tools/resources/stdio/Streamable HTTP/OAuth/
  exposure/tool_search；无 MCP server、无 prompts/sampling/elicitation/tasks、
  无 legacy SSE、无 2026-07-28；SDK 不自动加载 MCP。
- SAT 没有 MCP server 包、没有 `createMcpExtension` 调用、没有 MCP 配置/状态
  读面；`observability/tool-classification.ts` 已预留 `mcp__` 分类。
- Clowder reference：protected baseline 202 tools / 6 split stdio servers +
  stateless member gateway；canonical registry、per-call reauth、allowlist、
  F286 governance；无 MCP resources/prompts server 注册；Phase D 未完成。

## What

### Phase 0（本次交付；design-only）

- 调研报告：`docs/reports/2027-01-01-sat-mcp-research.md`。
- 设计文档：`docs/architecture/0025-mcp-surface-design.md`。
- 复用卡：`docs/reuse/mcp-surface-governance.md`。
- 本 feature 文档 + `BACKLOG.md` 行 + `docs/README.md` 索引。

### Phase 1（条件性，operator 批准后）：SAT MCP client

已实现（operator 2027-01-01 批准）：

- `domains/mcp/{catalog,resolver,launch,status}.ts`：host-owned `<dataDir>/mcp.json`
  （0600）解析/校验（拒绝 `!command`、`oauth`、`auth.provider`、非 https/非 loopback
  http；namespace 冲突跳过）；`(projectPath, agentId)` 作用域解析；`deferred` →
  `tool_search`、`codemode` → `codemode`、`direct` → 每个 active server 的
  `mcp__<server>__*` allowlist；0600 `mcp-launch.json` 投影（`${VAR}` 保持未解析）。
- `pi-worker/mcp-extension.ts`：薄 wrapper，调用 pi 导出的 `createMcpExtension`
  并只读 daemon 写的 launch 配置；拒绝 worker 侧 `updateConfig` 与 OAuth `openUrl`。
- worker 接线：`pi-spawn.ts` 仅当本次激活 ≥1 server 时加
  `--extension <mcp-extension>`（+ `builtin:tool-search` / `builtin:codemode`）并把
  `--approve` 换成 `--no-approve`；未激活时 argv 与现状完全一致。
- loadout/pool：MCP 派生工具名并入每 turn `--tools`（不改 credential 工具集）；
  `mcpConfigDigest` 进入 worker 复用判定，配置变更回收旧 worker。
- 可观测性：`mcp.config.resolved` daemon 日志；pi `extension_ui_request notify`
  投影为 bounded `worker_notify`（≤500 字符，不写 secret）；`mcp__` 继续归 `mcp`。
- CLI：`superagentteam mcp add|remove|list [--json] [--project-path P --agent A]`；
  `list` 只显示 env 变量名（含 missing 标记），不打印 env/header 值。
- Playwright：host catalog 条目（外部 `playwright-mcp`，`--headless --isolated
  --executable-path <chromium>`，`PLAYWRIGHT_BROWSERS_PATH`）装入 runtime data
  目录；不自造 Playwright MCP。
- 依赖：daemon 增 pinned workspace 依赖 `@earendil-works/pi-coding-agent@1.4.0`
  （只用其公开导出的 `createMcpExtension`）；不新增 npm 包、不改 pi kernel。

已知偏差（Phase 1 不做）：worker 进程 env 仍是 host env 全量透传（既有行为，
不改变 provider key/PATH 语义）；pi 的 StdioTransport 默认继承 worker env，因此
MCP stdio 子进程可继承 host env —— 未解析的 `${VAR}` 明文不落盘，但隔离不彻底；
如需要强隔离，Phase 2 起为 MCP 子进程加白名单 env 注入（需评估对 bash 工具的
影响）。headless OAuth 仍不支持。

### Phase 2（条件性，命名外部 consumer 触发）：SAT MCP server

- `packages/superagentteam-mcp`（stdio adapter）+ daemon 0600 socket ingress；
- thread-scoped persistent credential（新 grant store + 0600 sidecar，TTL/revoke）；
- first slice：`thread_context` / `list_tasks` / `get_workflow_sop` +
  `post_message`（`clientMessageId` 幂等）；不含审批/merge/auth/admin；
- 内部 worker 永不连接该 server；不提供 legacy SSE / 公网 HTTP。

## User Journey

**Scope unit**：operator 的 SAT 安装（`dataDir`）与当前项目 thread；Phase 1 的
server scope 是 project path + agent id；Phase 2 的 scope 是单个 thread + agent
grant。

**Primary Journey（Phase 1，operator 视角）**

1. operator 在终端运行 `superagentteam mcp add <name> ...`，把外部 MCP server 写入
   host-owned catalog；项目仓库里的 `.pi/mcp.json` 不会被读取。
2. operator 运行 `superagentteam mcp list`，看到 server 状态与 exposure；需要时运行
   `superagentteam mcp remove <name>` 禁用。
3. 创建/继续 thread 时，daemon 只为匹配 project/agent 的 enabled server 写 0600
   launch 配置；worker 启动后 `tool_search` 能发现并调用外部工具；`mcp__` 调用
   出现在轨迹的 `mcp` 分类下。
4. server 失败、配置错误或需要认证时，daemon 日志/worker notice 给出不含 secret
   的诊断，不阻塞当前对话。

**Primary Journey（Phase 2，仅触发后）**

1. operator 为某个 thread + 外部 agent 运行 `superagentteam mcp grant`，拿到 0600
   credential sidecar。
2. 外部 MCP client 用该 sidecar 启动 `superagentteam-mcp`，只能看到被授予的
   3–5 个 thread-scoped tools。
3. 外部 agent 读取 thread/SOP/tasks 并 post message；越权 thread 或未授权 tool
   失败关闭；operator 可随时 revoke。

## Architecture Ownership

Architecture cell: `mcp-surface-governance`
Map delta: none
Why: 本次只补该 cell 的复用卡与设计边界，不新增 ownership cell；Phase 2 若实施，
仍由该 cell 管 MCP identity/exposure/cutover，daemon 的 A2A/message/task owner 不变。

Canonical source: `docs/architecture/0025-mcp-surface-design.md#0-结论先行` 与
`packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts#A2A_V1_TOOL_SPECS`
Consumer evidence: `rg -n "createMcpExtension|--no-mcp|mcp__" packages/superagentteam-daemon/src packages/superagentteam-pi-adapter/src`
（当前无 `createMcpExtension`；`pi-spawn.ts` 有 `--no-mcp`；分类器有 `mcp__`）。
Claim guard: Phase 1 的设计 claim 由 `docs/reports/2027-01-01-sat-mcp-research.md`
的 evidence index 与 `check:doc-index` 守护；Phase 1/2 实现时再绑定可执行检查。

## Requirements Checklist

| ID | 需求 | AC | 状态 |
|---|---|---|---|
| R1 | 核验 Clowder MCP 一手架构与治理不变量 | AC-D0-1 | [x] |
| R2 | 核验 pi v1.4.0 MCP 支持 / 限制 / worker 注入 | AC-D0-2 | [x] |
| R3 | 回答“SAT 是否需要 MCP”与 consumer/extension 边界 | AC-D0-3 | [x] |
| R4 | 补 `mcp-surface-governance` 复用卡与 feature 入口 | AC-D0-4 | [x] |
| R5 | 给出分阶段架构与安全/回滚/可观测性设计 | AC-D0-5 | [x] |
| R6 | Phase 1 外部 MCP client（operator 2027-01-01 批准） | AC-C1..C6 | [x] |
| R7 | Phase 2 SAT MCP server（条件性 trigger） | AC-S1..S5 | [ ] |

## Acceptance Criteria

- [x] AC-D0-1：调研报告记录 Clowder 当前 202 tools / 6 split stdio / member
      gateway / invocation+agent-key / exposure / lifecycle / provider 接线，并
      标注 repo-relative 证据。
- [x] AC-D0-2：调研报告逐项列出 pi v1.4.0 MCP client 已支持、限制与 gap，包含
      `mcp__`、allowlist、exposure、OAuth、resources、stdio/HTTP、worker 注入。
- [x] AC-D0-3：明确结论：内部 worker 不建 SAT MCP server；外部 MCP client 可选；
      SAT MCP server 当前 0 consumer，条件性 Phase 2。
- [x] AC-D0-4：`docs/reuse/mcp-surface-governance.md` 存在且 status=draft；
      `docs/architecture/0025-mcp-surface-design.md`、本 feature 文档、BACKLOG 行
      与 `docs/README.md` 索引同步；`npm run check:doc-index` 通过。
- [x] AC-D0-5：本阶段无产品代码、无 runtime 改动、无 kernel patch。
- [x] AC-C1：`<dataDir>/mcp.json` 是唯一 server 定义来源；不读取项目 `.pi/mcp.json`；
      MCP-enabled worker 使用 `--no-approve` 且 wrapper `loadConfig` 只读 daemon 写的
      0600 launch 文件（`f144-mcp-client.test.ts` 负例：repo `.pi/mcp.json` 不激活、
      不发 launch env；`buildPiWorkerArgs` 断言 `--no-approve` 与 `--approve` 互斥）。
- [x] AC-C2：worker 保持 `--no-mcp --no-extensions`，仅激活时显式加
      `--extension <mcp-extension>` + `builtin:tool-search`/`builtin:codemode`；默认
      `deferred` + `tool_search`，`direct`/`codemode` 需显式配置；
      `resolveThreadToolLoadout` 单测 + 真实 worker E2E 证明 loadout。
- [x] AC-C3：stdio 与 Streamable HTTP 均经 pi MCP client 接入（E2E 各一）；
      env/header 仅接受字面量与 `${VAR}`，拒绝 `!command`/`oauth`/`auth.provider`
      （`validateSatMcpServerEntry` 单测）；`${VAR}` 以引用形式写入 0600 launch 文件，
      secret 明文不落盘、不进 `mcp list` 输出。
- [x] AC-C4：`mcpConfigDigest` 进 worker 复用判定（`pool.ts` 单测：digest 变 → 回收
      worker，`finish("mcp-config")`）；配置变化于下一次 spawn 生效；server 失败不阻塞
      turn（pi 内置行为，E2E 无 error notify 断言）。
- [x] AC-C5：`extension_ui_request notify` 投影为 bounded `worker_notify` 日志
      （`workerNotifyLog` 单测 + E2E）；`mcp__` 工具经既有 `classifyTool` 归 `mcp`
      （E2E 断言）；`superagentteam mcp list` 不输出 env/header 值（单测）。
- [x] AC-C6：真实 pi RPC worker + fixture stdio MCP server E2E 覆盖 `deferred`
      `tool_search` 发现/调用与 `direct` 声明；Streamable HTTP fixture 覆盖连接/调用；
      负例覆盖 project config、`!command`、namespace 冲突、缺失 env、secret 脱敏；
      `npm run check` / `build:offline` / daemon 全量测试通过；非作者 review 通过（砚砚 approve，exact HEAD `2e37a246e`，P1/P2 零，3 条 P3 放行）。
- [ ] AC-S1..S5（Phase 2，条件性）：见 0025 §7.3；命名外部 client E2E /
      thread-scoped grant / 窄工具 / no dual surface / supply-chain review。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f144-mcp-e2e.test.ts` — 真实 daemon + pi RPC worker + SAT MCP wrapper + fixture stdio/Streamable HTTP MCP server（mock provider 驱动）。
- U: n/a — 本 feature 无 Web UI；Phase 1 只影响 worker 工具与 CLI 状态。
- P: n/a — 不存在用户可见页面；Phase 2 的外部 MCP client E2E 在触发后另建计划。

## Dependencies

- 现有：`docs/architecture/0007-a2a-runtime-chain.md`、`0008-agent-config.md`、
  `0019-a2a-runtime-chain-as-built.md`、pi v1.4.0（`packages/coding-agent` MCP extension 与
  `packages/mcp` client）。
- 参考：Clowder F286 / `mcp-surface-governance` cell（只读契约参考）。
- Phase 1 已于 2027-01-01 获 operator 批准并实现；Phase 2 需要命名外部 consumer
  与 thread-scoped credential 设计批准。

## Risk

- **安全**：project `.pi/mcp.json` + `--approve` 触发仓库命令；Phase 1 必须
  host-only + `--no-approve` + wrapper `loadConfig`，见 0025 §4.3/§9。
- **契约**：`--tools` 对 MCP 的 allowlist 语义特殊；Phase 1 必须先写负例测试再
  改 loadout，避免 MCP tools 被静默过滤或全部暴露。
- **运营**：headless OAuth / 第三方 server 失败 / 配置变更不生效；Phase 1 明确
  拒绝 OAuth、把 config digest 进 pool key、失败不阻塞 turn。
- **范围**：SAT MCP server 无消费者时提前实现会产生双工具面；Phase 2 必须等
  命名 consumer 触发，并按 F286 风格窄子集/单面切换。

## Open Questions

- Phase 1 已获批，默认 `deferred` + `tool_search`；`direct`/`codemode` 需显式配置。
- Phase 1 只支持静态 `${VAR}` auth；headless OAuth 留待 Phase 3（未变）。
- 是否存在将要接入 SAT 的命名外部 agent runtime / MCP client？（Phase 2 trigger，当前 0）
- F143 已随 PR #675（tasks page redesign）合入；本 feature 使用下一个编号 F144。

## 合入与部署

- **合并**：PR [#679](https://github.com/zhongmingLL/superagentteam/pull/679) merged `47229e08d`
  （Phase 0 文档 + Phase 1 代码 + e2e-browser CI 构建顺序修复）。
- **Review**：砚砚（Maine Coon glm5.3f）approve，exact HEAD `2e37a246e`；P1/P2 零；
  3 条 P3 non-blocking（P3-a wrapper env 常量可派生自 `envName()`；P3-b catalog
  写路径无锁/非原子（读侧优雅降级）；P3-c CLI 子进程测试依赖 `dist/cli.js`，与既有
  4 个 CLI 测试同模式）。
- **CI**：PR CI run `53147742662` 7/7 绿（changes / verify / tests / build-check-test /
  e2e-browser / mcp-conformance / supply-chain）；post-merge CI run `53149344121` success。
- **部署**：runtime worktree ff-merge 到 `47229e08d` → `npm run build:offline` → 重启；
  boot 378，daemon+web health true，`--check-write` ok。`<runtime dataDir>/mcp.json`
  已写入 `playwright` 条目（外部 `playwright-mcp`，`--headless --isolated
  --executable-path <chromium-1228>`，deferred/`*`/`*`），实测 `playwright-mcp`
  initialize + 25 tools；`mcp list` 显示 configured。
- 回滚：删除/禁用 `mcp.json` 条目或整份文件 → 下一次 spawn 不再加载 wrapper，
  worker 恢复 `--no-mcp --approve` 原路径；无持久化数据需要迁移。

## Links

- Research: [`../reports/2027-01-01-sat-mcp-research.md`](../reports/2027-01-01-sat-mcp-research.md)
- Design: [`../architecture/0025-mcp-surface-design.md`](../architecture/0025-mcp-surface-design.md)
- Reuse card: [`../reuse/mcp-surface-governance.md`](../reuse/mcp-surface-governance.md)

[宪宪/deepseek-flash🐾]
