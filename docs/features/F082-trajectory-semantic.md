---
feature_ids: [superagentteam/F082]
related_features: [superagentteam/F059, superagentteam/F081, superagentteam/F054, superagentteam/F055]
title: "F082: Trajectory v3 — session/token context + semantic model/tool timeline"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM 5.3 Flash)"]
created: 2026-12-05
updated: 2026-12-27
architecture_cell: "observability"
map_delta: "update required"
source_decision: "operator 2026-12-05: 轨迹每一项信息太简略；要 session chain 编号/ID/消息数；单 agent 轨迹缺 tokens；轨迹应是 user → 模型输出 → 工具调用（含输入/结果/来源/耗时，可折叠）→ 模型输出 → 结束。参考 Clowder。"
---

# F082: Trajectory v3

> **Reopened 2026-12-27（F082.1）** — operator：不同 agent 现在有不同 system prompt（F091/F093 per-agent L0），
> 轨迹详情需要能看到每个 agent 实际拿到的 system prompt。状态回到 `in_progress`；范围见下方
> 「F082.1 follow-up」。

## F082.1 follow-up（2026-12-27 重开）：Agent system prompt 观察

### Why

F082 的语义轨迹能看工具/模型输出/token 与 F111 的 `sopTrace`（hash/role/stage），但 operator 看不到
**模型实际收到的 system prompt**。F091/F093 之后每个 agent 的 system prompt 因身份 / profile / SOP role /
stage / 技能不同而不同，operator 需要直接观察它们，而不是只看 revision hash。

一手数据已经存在：pi 会把 `role:"system"` 消息（带结构化 `sections` 补丁）持久化进 session JSONL，
其中 `addendum` 就是 SAT L0（F091 `--append-system-prompt` 的注入文本，被 pi 包成
`<addendum>…</addendum>`）。本 follow-up 只做只读重放，不新增存储，不重建历史 prompt。

### 用户结果

- 轨迹详情每个 agent 多一个「系统提示词」折叠块：展开看到模型实际看到的完整 system prompt，
  按 pi 的 section 展示（基础提示词 / 工具 / 规则 / pi 文档 / 技能 / 工作目录 / SAT L0）；SAT L0 默认展开，
  支持复制完整提示词。
- 头部显示注入 revision（`sopTrace.systemPromptRevision`），并把 SAT L0 解包后的 sha256 与它对比
  （一致 / 不一致）；`SopTraceBlock` 同时显示 system prompt revision（有 built / actual 差异时都显示）。
- 无会话转录时只显示「系统提示词正文未记录」+ 已知 revision；不伪造、不按当前配置重建历史 prompt。
- 列表 API 不加负（system prompt 只在 `GET /api/invocation-trajectory` 详情返回）。

### 验收标准

- [x] AC-1：`GET /api/invocation-trajectory` 的 `agents[]` 返回 `systemPrompt`
      （`sections` / `text` / `capturedAt` / `contentHash` / `satL0Hash`）：从 pi session JSONL 的
      `role:"system"` 消息按 pi `getCurrentSystemMessage` 语义重放（content 追加、sections 按名 patch、
      null 删除），只取 turn 结束前生效的状态；早于事件窗口的 system 消息也参与重放。
- [x] AC-2：重放有界（单 section ≤24k、总 prompt ≤64k），截断时 `truncated=true` 且不输出 `satL0Hash`；
      会话文件超过 5000 行读截断同样传导进 `systemPrompt.truncated`；未知形状忽略；路径约束沿用 F082。
- [x] AC-3：Hub `TrajectoryPane` 每个 agent 显示「系统提示词」块（默认折叠、SAT L0 section 默认展开）；
      显示注入 revision 与 SAT L0 hash 对比；`SopTraceBlock` 显示 system prompt revision。
- [x] AC-4：transcript 不可用 / 无 system 消息时诚实降级（只显示 revision 或省略），不重建 prompt；
      list API 负载不变（`systemPrompt` 仅在 detail 的 `TrajectoryAgent`）。
- [x] AC-5：daemon unit + real-worker fullstack + web unit + E2E + build/check 全绿；独立 review 覆盖最终 HEAD（`2b99b7fff` → delta `ebf832e2e`）。

### F082.1b — 工具声明（tools）观察（2026-12-27）

#### Why

operator 2026-12-27 追问：`tools` 系统提示段只有 pi 内置 4 个（read/bash/edit/write），SAT 的 39 个
`superagentteam_*` 工具没有出现在「系统提示词」块里。实际情况：SAT 工具作为 **tool definitions**
（name/description/JSON-schema parameters）随请求发给 provider，并持久化在 pi session JSONL 的 system 消息
`toolsAdded` / `toolsRemoved`（不在 `sections`）—— 轨迹的「系统提示词」块只重放了 `content` + `sections`，
没有重放 tools，所以看不到。

#### 用户结果

- 轨迹详情每个 agent 新增「工具声明」折叠块：显示该 turn 生效的工具数量（如 43 个 = 4 内置 + 39 SAT）；
  每个工具可展开看 **名称 / 来源（pi 内置 / SAT / MCP / 其他）/ 描述 / 参数 schema（JSON，可滚动）**；
  截断有「已截断」标记。
- 无工具声明（老/异常会话）时不显示该块；列表 API 不变。

#### 验收标准

- [x] AC-1：`GET /api/invocation-trajectory` 的 `agents[]` 返回 `tools?: TrajectoryToolDeclaration[]`
      （`name` / `description?` / `parameters?` / `truncated?`）与 `toolsTruncated?`；从 pi session JSONL
      system 消息的 `toolsAdded` / `toolsRemoved` 按 pi `getCurrentTools` 语义重放（先 removed 后 added；
      同名更新保持首次声明位置），只取 turn 结束前生效的状态。
- [x] AC-2：有界：单工具 description ≤4k、parameters JSON ≤8k（超出转 `{truncated:true,preview}` 并标
      `truncated=true`）、总量 ≤128k（超出截停并置 `toolsTruncated=true`）；5000 行读截断同样传导
      `toolsTruncated=true`；未知形状忽略。
- [x] AC-3：Hub `TrajectoryPane` 新增「工具声明」折叠块（数量、来源 label、逐工具展开描述与参数 schema、
      截断 chip）；真实 post-F091 会话可看到 4 内置 + 39 SAT。
- [x] AC-4：无工具声明时不渲染块；list API 不变；不写日志/telemetry。
- [x] AC-5：daemon unit + real-worker fullstack + web unit + E2E + build/check 绿；独立 review 覆盖最终 HEAD。

#### 范围

- shared：`TrajectoryToolDeclaration`；`TrajectoryAgent.tools?` / `toolsTruncated?`。
- daemon：`domains/trajectory/pi-session.ts` 重放 toolsAdded/toolsRemoved + 有界；`semantic.ts` 透传。
- web：`TrajectoryPane` 新增 `ToolsBlock` + 样式；E2E fixture/spec 补 tools 重放断言。

#### 非目标

- 不展示运行时真实 tool 调用结果（那在 steps/tool 卡里）；不重建/修改工具声明。
- 不把 tool 声明写入日志/telemetry；不改 API 路由签名。

#### 验证

- daemon unit：重放（removed→added、同名更新、turn 后 patch 排除）+ description/params/总量截断。
- real-worker fullstack（f059-trajectory-api）：详情 `tools` 含 `read`/`bash` 与 `superagentteam_*`。
- web unit + E2E：工具声明块展开、描述/参数 schema、无 tools 省略、截断标记。
- 门禁：`build:offline`、`npm run check`、daemon/web 全量测试。

#### 实现记录（2026-12-27）

- 工位：`/home/ming/agent/codeteam-f082-tools`（base `221b008c4`，web 3200 / daemon 3201）。
- 代码：shared `TrajectoryToolDeclaration` + `TrajectoryAgent.tools?/toolsTruncated?`；daemon
  `pi-session.ts` 重放 `toolsAdded`/`toolsRemoved`（removed→added、同名保序、`at <= promptTo`）+
  desc 4k / params 8k / 总量 128k 有界；`semantic.ts` 透传；web `TrajectoryPane` `ToolsBlock` + 样式。
- 验证：build:offline 0；npm run check 0；daemon 全量 185 files / 1213 tests（4/5 skipped）；
  web 全量 74 files / 442 tests；F082 E2E 1/1（隔离栈 3200/3201/3205）；f059 real-worker 断言
  `tools` 含 read/bash + `superagentteam_*`。
- Review：砚砚 approve @ `87f63217`（1 P3：`boundTools` 未接 `readTruncated`）→ 修复后 delta
  approve @ `e270c1f3`；base advance `3712003c2` 按 continuity merge（authored diff 不变，11 files 565+）。
- 合入：PR **#638** merged `7e2b996c2`（PR CI run `52129759534` 7/7 绿）。
- **Runtime 部署**：ff-only `52938f12` → `7e2b996c2`；build:offline + production web；DB 备份
  `f018.db.bak-f082.1b-tools-20261227T152944Z`（integrity ok）；`runtime end`/`start` 干净
  （**bootSequence 330**，health daemon/web true，check-write ok，web 200）。
- **Live 验证**：同一 invocation 详情 `tools` = **43 个**（4 内置 `read/bash/edit/write` + 39 SAT，
  `toolsTruncated=false`；`superagentteam_post_message` desc 1,049 字、params keys
  `targets/bodyMd/replyTo/dispatch`）；3005 UI 显示「工具声明 43 个」并可展开描述/参数 schema；
  截图 `docs/design/F082/f082-live-3005-tools-1440.png`。

### AC-E2E（F082.1）

- B: `packages/superagentteam-daemon/test/f059-trajectory-api.test.ts` — real pi worker + mock provider：
  session JSONL 的 `<addendum>` 解包后 sha256 == `sopTrace.systemPromptRevision`；`f082-trajectory-semantic.test.ts`
  覆盖重放 / null 删除 / turn 后 patch 排除 / 截断。
- U: `packages/superagentteam-web/test/trajectory-pane.test.tsx`（系统提示词块、SAT L0 hash 一致/不一致、
  缺正文降级、SOP hash 行）+ `e2e/tests/f082-trajectory-semantic.spec.ts`（隔离栈 fixture system message + patch）。
- P: `docs/design/F082/f082-system-prompt-1440.png`、`docs/design/F082/f082-system-prompt-390.png`
  （隔离 E2E 栈 3202/3203 实机截图，1440/390，无溢出）。

### 范围

- shared：`TrajectorySystemPrompt` / `TrajectorySystemPromptSection`；`TrajectoryAgent.systemPrompt?`。
- daemon：`domains/trajectory/pi-session.ts` 重放 system message sections；`semantic.ts` 组装 DTO、
  计算 `contentHash` / 解包 `satL0Hash`；不改 API 路由签名、不改 list 投影。
- web：`TrajectoryPane` 新增 `SystemPromptBlock`；`SopTraceBlock` 补 system prompt revision。
- E2E：F059 Trajectory fixture 增加 system 消息 + patch；F082 E2E 断言系统提示词块。

### 非目标

- 不按当前 builder / 配置重建历史 prompt（会与当时实际注入不一致）。
- 不做 user prompt / 工具结果 / raw JSONL 全文 X-Ray；不做跨 thread 全局轨迹。
- 不写第二存储、不加 DB migration；不改 system prompt 组装（F091/F093）。
- 不把 prompt 正文写进日志 / telemetry（strict allowlist 不变）。

### 风险

- **隐私**：prompt 正文只在 owner-scoped 的 invocation detail 返回；不进日志/telemetry。
- **hash 对比误报**：pi 给 section 加 XML wrapper；`satL0Hash` 必须对解包后的文本求值。
- **大 payload**：历史 prompt 可能超长；按 section/总量截断并显式标记 `truncated`。
- **旧会话**：F091 之前的 session 没有 `addendum`；系统提示词块只展示当时的基础 prompt，不声称存在 SAT L0。

### 验证

- daemon：`f082-trajectory-semantic`（重放 / null 删除 / 事后 patch 排除 / 截断）、`f059-trajectory-api`
  （真实 worker + mock provider：session JSONL 的 `addendum` 解包 hash == `sopTrace.systemPromptRevision`）。
- web：`test/trajectory-pane.test.tsx`（系统提示词块、SAT L0 hash 一致/不一致、缺正文降级、SOP hash 行）。
- E2E：`e2e/tests/f082-trajectory-semantic.spec.ts`（fixture system 消息 + patch 渲染）。
- 门禁：`npm run build:offline`、`npm run check`、daemon / web 相关测试。

### 实现记录（2026-12-27）

- 工位：`/home/ming/agent/codeteam-f082-system-prompt`，分支 `feat/f082.1-trajectory-system-prompt`，
  base `origin/superagentteam-work` @ `079b39334`（F120 worktree，web 3202 / daemon 3203）。
- 代码：
  - shared `packages/superagentteam-shared/src/types/trajectory.ts`：`TrajectorySystemPrompt` /
    `TrajectorySystemPromptSection` / `TrajectoryAgent.systemPrompt?`。
  - daemon `domains/trajectory/pi-session.ts`：系统消息重放（content 追加、sections patch/null 删除，
    仅取 turn 结束前状态；section ≤24k / 总 prompt ≤64k 截断保护；5000 行读截断传导到
    `systemPrompt.truncated`）。
  - daemon `domains/trajectory/semantic.ts`：`systemPrompt` DTO + `contentHash` + `satL0Hash`
    （pi XML `<addendum>…</addendum>` 解包后再对账 `SopTurnTrace.systemPromptRevision`）。
  - web `TrajectoryPane`：`SystemPromptBlock`（默认折叠、SAT L0 默认展开、复制全文、revision 对比）+
    `SopTraceBlock` system prompt revision；`global.css` 样式。
- 验证（本工位 fresh run）：
  - `NODE_ENV=development npm run build:offline`：exit 0。
  - `NODE_ENV=development npm run check`：exit 0（biome / doc-index / sop / ts-imports / tsc / web / browser-smoke）。
  - daemon 全量：**183 files passed / 4 skipped（187）**，**1202 tests passed / 5 skipped**
    （merge base F127 后 185 files / 1209 tests，含新增 F127 测试文件）。
  - web 全量：**74 files / 438 tests passed**。
  - F082 E2E（`e2e/tests/f082-trajectory-semantic.spec.ts`）：1/1 passed（隔离栈 3202/3203/3205）。
  - 隔离栈 1440/390 实机截图：`docs/design/F082/f082-system-prompt-*.png`。
- 独立 review（砚砚）：
  - 首轮 exact HEAD `2b99b7fff9a962a787874ee4b7e3d3648c0c8e97` → **approved**（4 个 focus 全部核实成立；
    P2 = PR body 缺 `E2E-B` / `E2E-U` 证据行，P3 = `MAX_LINES` 读截断未传导）。
  - P2 在 PR body 修复（`E2E-B: packages/superagentteam-daemon/test/f059-trajectory-api.test.ts`、
    `E2E-U: packages/superagentteam-web/test/trajectory-pane.test.tsx`）；P3 修复提交 `ebf832e2e`
    并获 delta **approved**（exact HEAD `ebf832e2e6b9a37e48bd45454c0e28865681a8c3`）。
- 合入：PR **#629** merged `2997d5825e9a74f36c9392aa783417eb80e80284`（2026-12-27，merge commit；
  head `3068699d3`）。base advance `d9e4bc2c4`（F127 closeout）按 continuity 合入，authored diff 与
  已审 `ebf832e2e` 完全相同（16 files 908+/10-，`packages/` diff 字节一致）。PR CI run `52094125878`
  **7/7 绿**（changes / verify / tests / build-check-test / e2e-browser / mcp-conformance / supply-chain）。
- 未部署 runtime（3005/3014 仍按 operator 硬门）；本 follow-up 只改读面，无 migration。
- **Runtime 部署（operator 2026-12-27「部署」）**：`superagentteam-runtime` ff-only
  `da2ba8bec` → `97706d6e`；`NODE_ENV=development npm run build:offline` +
  `env -u NODE_ENV npm run build --workspace @superagentteam/web`（production preview bundle）；
  `runtime end` → DB 备份 `f018.db.bak-f082.1-runtime-20261227T104208Z`（integrity ok）→
  `runtime start`（**bootSequence 326**，bootId `f87a8b0c-34d0-47d1-8668-35589fccd6a0`，
  runningRevision `97706d6ea6180be4604c5b533ad3ab07b12d2727`）；`runtime status --check-write`
  通过（health daemon=true web=true，write path ok），web 200。
- **Live 验证（真实 runtime data，隔离之外）**：`GET /api/thread-trajectory` 200（3 invocations）；
  `GET /api/invocation-trajectory` 200 → `systemPrompt` 返回 **6 段 / 5245 字**
  （preamble 169 / tools 339 / rules 2641 / docs 1325 / skills 723 / cwd 38）。该会话为 F091 前，
  无 `addendum` / `satL0Hash`（`sopTrace` 空），按设计诚实降级；F091+ 新会话会带 SAT L0 与 hash 对账。
  live 3005 UI 实机截图：`docs/design/F082/f082-live-3005-system-prompt-1440.png`。
- **Live 触发后的发现与修复（2026-12-27）**：operator 重新触发 `hold ball测试` 对话后，真实 post-F091
  system prompt 为 **7 段 / 34,889 字**（preamble 169 / tools 339 / rules 12,034 / docs 1,325 /
  skills 10,868 / cwd 38 / addendum 10,116），超过首版 12k/section + 32k 总量上限 →
  `rules` / `addendum` 被截断、`satL0Hash` 被省略（UI 无「一致」徽章）。修复：上限提升为
  **24k/section / 64k 总量**；新增真实尺寸回归测试（7 段完整保留 + `satL0Hash` 命中）；截断时复制按钮
  文案改为「复制已截断提示词」。真实 session 未截断 `addendum` 解包 sha256 ==
  `sopTrace.systemPromptRevision` == `sha256-a14c922eee7083e4a0dd1f9e95c5c40fdd482f51fb03a837d2ab8e9c54970053`。
- **Runtime 再部署（F082.1 修复，2026-12-27）**：runtime checkout ff-only `97706d6e` → `52938f12`；
  `build:offline` + production web bundle；DB 备份 `f018.db.bak-f082.1-bounds-20261227T140335Z`（integrity ok）。
  `runtime end` 命中活跃 SuperFinaceTeam dogfood drain：327 于 14:03:27Z `stopping`，drain 收尾后
  14:13:17Z exited（期间 dogfood 继续走完 architect→coder→reviewer→coder→acceptor completion_gate）；
  之后 328（14:13:24Z）/ 329（14:14:01Z）均在新版本 `52938f12`，当前 **bootSequence 329**，
  health daemon=true web=true，check-write ok，web 200。
- **Live 复验（修复后）**：同一 invocation → `systemPrompt` **7 段 / 34,901 字**、`truncated=false`、
  `satL0Hash == systemPromptRevision == sha256-a14c922e…`（一致）；live 3005 UI 显示
  「系统提示词 7 段 · 34901 字 rev sha256-a14… SAT L0 与注入 revision 一致」；截图
  `docs/design/F082/f082-live-3005-sat-l0-1440.png`。

## Why

F081 把轨迹入口和可读性做出来了，但 operator 2026-12-05 继续指出：

1. 列表每一项仍太简略：缺 `Session #N`、session id、消息数、工具数、状态/异常数；
2. 单 agent 详情缺 token 信息；
3. 详情只有机械步骤，没有“模型输出 ↔ 工具调用”的完整语义链；工具调用也没有输入/结果/来源/耗时。

SAT 的 canonical 数据已经足够：
- `invocation_attempts.usage_json` 有 input/output/cache/reasoning/total/cost；
- `agent_sessions` 有 session seq/id/message count；
- `pi_session_file` 的 JSONL 保存了每轮 assistant thinking/text/toolCall、toolResult、usage 和时间戳。

本 feature 把这些只读投影成 Clowder 式语义轨迹，不新增执行真相，不写第二存储。

## 用户结果

- 轨迹列表每行：状态/agent/时间；`Session #N`、耗时、工具/消息/异常收成一行；session id 与 invocation id 放页脚；回复预览作为卡片最后一块。
- 点开某个 agent：先看到 session/token 摘要，再看到按时间交错的模型输出与工具调用；语义时间线使用左侧图标列（模型/工具/结束），图标间不连线。
- 工具调用显示名称、来源（HOST CLI / MCP / A2A / OTHER）、结果状态、耗时；可展开输入/结果；不显示硬编码“通道未知”，工具卡也不提供“跳回消息”。
- 连续多次工具调用自动折叠为“工具调用 N 条 · TOOL N”，点击展开。
- 卡片统一白底；只有“思考过程”保留浅蓝底色。
- pi 会话文件不可用时，回退到 canonical 账本并明确标注，不伪造模型中间输出。

## 验收标准

- [x] AC-1：列表 API 返回每 invocation 的 agent session 摘要（sessionId/seq/status/messageCount）、token 汇总、toolCount/messageCount/errorCount 和回复预览。
- [x] AC-2：详情 API 返回每个 agent 的 session 信息、token、语义 steps；steps 交错包含 model 输出与 tool 调用。
- [x] AC-3：pi session JSONL 读取受 dataDir/pi-sessions 路径约束、大小/条目/内容截断和敏感字段脱敏；文件不可用时回退 ledger。
- [x] AC-4：UI 列表展示 session 编号/ID、工具/消息/异常；详情展示 session/token 合计 tiles 和模型/工具交错时间线。列表不显示 token，避免把 attempt 的“最近一次模型调用”误当成整轮累计。
- [x] AC-5：工具卡可展开 args/result；连续工具折叠为组并可展开；HOST CLI/MCP/A2A 来源和 ok/error/running 状态可读。
- [x] AC-6：web/daemon targeted tests、typecheck/build、E2E 全绿；3005 真实 thread 验收；独立 review 覆盖最终 HEAD。

## AC-E2E

- B: docs/reports/2026-12-05-f082-trajectory-semantic.md
- U: docs/reports/2026-12-05-f082-trajectory-semantic.md (browser spec `packages/superagentteam-web/e2e/tests/f082-trajectory-semantic.spec.ts`)
- P: docs/design/F082/f082-live-3005-trajectory-detail-1440.png

## 范围

### 后端

- shared 类型：TrajectoryUsage、agent session summary、model step、tool source/outcome、detail view。
- `domains/trajectory/pi-session.ts`：有界解析 pi session JSONL，路径/size/line/字符限制 + 脱敏。
- `domains/trajectory/project.ts`：list 摘要 + detail agent steps；从 attempt usage/session/pi transcript 组装。
- `GET /api/thread-trajectory` 增强 summary；新增 `GET /api/invocation-trajectory?threadId&invocationId` detail。
- 只读；无 migration、无新表、无执行路径。

### 前端

- TrajectoryApi 增加 detail fetch；TrajectoryPane 列表/详情分离加载。
- 列表卡片补 session/counts/id/preview（token 只在详情展示，避免 attempt 的最近调用值被误读为整轮累计）。
- 详情按 agent 分节：session header + token tiles + 语义时间线 + 工具详情/折叠组。
- 390/1440、光暗主题沿用现有 token。

## 非目标

- 不持久化新的 stream segment 表；pi transcript 已是 canonical provider transcript。
- 不做 raw JSONL 全文查看器、user prompt / 工具结果全文 X-Ray、跨 thread 全局轨迹。
  （2026-12-27 F082.1 起：agent system prompt 观察纳入范围，见上方 follow-up；
  2027-01-03 F153 起：每 turn 注入的 user prompt 重放纳入范围，见 `F153-trajectory-turn-prompt.md`。）
- 不做控制面（重试/取消/接管）。
- 不改变工具执行语义；来源是按工具名的展示映射。

## 风险

- pi session JSONL 是 provider transcript，格式变化风险：解析器只读取已知 message/toolResult 形状，未知形状忽略并回退 ledger。
- 隐私：tool args/result 可能含 secret；服务端按敏感 key 脱敏，内容截断。
- 性能：只对单个 invocation detail 读文件；上限 8MB/5000 行。
- 多 agent 多 session：按 attempt.agentSessionId 关联，缺 session 时显示 unknown。

## 验证

- parser/semantic unit：model/tool 交错、tool args/result、usage、session seq、脱敏/截断、fallback。
- route/API：owner/thread 校验、detail 404/400、list summary。
- web：列表/详情、工具折叠、token/session 渲染、fallback 标注。
- E2E：fixture 真实 session/pi file → 列表 session/token + 详情模型/工具交错；3005 live。

## 实施记录（2026-12-05）

- shared `trajectory` 类型增加 `TrajectoryUsage`、agent session summary、`model` step、tool source/outcome 和 detail view。
- daemon 新增 `domains/trajectory/pi-session.ts`（有界 JSONL 读取 + 路径约束 + 脱敏）与 `semantic.ts`（模型/工具交错、token/session 汇总、ledger fallback）。
- `GET /api/thread-trajectory` 增强 summary；新增 `GET /api/invocation-trajectory?threadId&invocationId` detail；owner/thread 校验沿用。
- Hub `TrajectoryPane` 改为 list → detail；列表补 Session #/session id/工具/消息/异常；详情补 session/token 合计 tiles、模型输出卡、工具卡/折叠组、工具输入/结果、「原始记录」tab。详情 token 来自 pi transcript 每次模型调用 usage 的合计；attempt usage 是最后一次 message_end 的增量，不能当整轮累计。
- 合入：#385 merged `c4b51f06b`（reviewed `f26958688`）；follow-up #387 merged `081cef3c`
  （reviewed `e9a997d1c`，修复详情 header/token 行使用不同 usage 来源）；砚砚 approve；CI 5/5。
- 验证：daemon **682 passed / 5 skipped**；web **46 files / 259 tests**；typecheck/build green；
  全量浏览器 E2E **42/42**（F082 1/1）；doc-index/biome/daemon-layout/ts-imports green。
- runtime 3005/3014 已部署 `081cef3c`（daemonBootId `692da5b8-b5fc-49b5-8e36-4d41780bcf2a`），
  web/session/trajectory 200，health 双绿、write path ok。
- 实机样本：`queue-测试` `thread:a77639866403233ee6ba42f39dc04cae` 的
  `inv:...:msg:890dfdf2b267304467f0e68178de9edb`，Agent A Session #2、17 次工具、36 条消息、
  5 段模型输出、token 输入 6,622 / 输出 3,968 / 缓存 547,089 / 推理 1,077 / 共 557,679。
- 截图：`docs/design/F082/f082-live-3005-trajectory-list-1440.png`、`...detail-1440.png`、
  `...tools-1440.png`、`...raw-1440.png`、`...detail-390.png`、`...tools-390.png`。

### 视觉 follow-up（2026-12-05）

operator 第二轮反馈：列表回复内容放最后；详情 `猫 / 会话` 改为 `会话`；工具卡去掉“跳回消息”；
配色收敛为白底卡片，只有思考浅蓝；恢复左侧小图标但不要图标间连线。

- 列表：`Session/耗时/工具/消息/异常` 合并为一行；session id/invocation id 放页脚；回复预览移到最后。
- 详情：左侧 brain/wrench/check 图标列，无连线；工具卡移除“跳回消息”和硬编码“通道未知”；
  卡片统一 `surface-1` 白底，思考块保留 `info` 浅蓝。
- 验证：web **259/259**（trajectory-pane 7/7）、typecheck/build、F082+F081+F059+F055 E2E **6/6**。
- PR #390 merged `3904b3c7a`（reviewed `53a6c0f4c`，砚砚 approve；CI 5/5）。
- Live：runtime 3005/3014 部署 `3904b3c7a`，`queue-测试` 真实 17-tool invocation 实机验收；
  截图（live 3005）：`docs/design/F082/f082-live-3005-v3-list-1440.png`、
  `...detail-1440.png`、`...tools-1440.png`、`...detail-390.png`。
- 隔离 E2E fixture 截图保留在 `docs/design/F082/f082-v3-*.png`。

### 字号 follow-up（2026-12-05）

operator 反馈：轨迹页面有些字体小到看不清。

- 列表：meta 11px、ID 页脚 10.5px、回复正文 13px。
- 详情：summary 标签 10.5px、值 12px、session id 10.5px、summary line 12px；模型正文 13px、
  工具标题 12px、usage/source/outcome/duration 10.5px、思考/输入结果 11px；原始记录 11px。
- 验证：web **259/259**（trajectory-pane 7/7）、typecheck/build；1440/390 截图无溢出。
- PR #392 merged `e3317d294`（reviewed `528af5913`，砚砚 approve；CI 5/5）。
- Live：runtime 3005/3014 部署 `e3317d294`，`queue-测试` 真实 17-tool invocation 实机验收；
  截图（live 3005）：`docs/design/F082/f082-live-3005-v4-list-1440.png`、
  `...detail-1440.png`、`...tools-1440.png`、`...detail-390.png`。

## 后续（v2，非阻塞）

- pi 的 stats 还会累加 `toolResult.message.usage`（nested tool calls 的嵌套用量）；当前
  `transcriptUsage` 只累计 model/toolCall 事件，若真实 turn 使用 nested tool，token 合计会保守低计。
- tool channel 未在 `StoredToolEvent` 中持久化；UI 已移除「通道未知」占位，不伪造通道。
- `detail.invocation.agents[].usage`（ledger）与 `detail.agents[].usage`（transcript）语义不同，
  API 消费者需使用后者获取整轮合计（report 已记录）。
- 轨迹 pane 字号仍是硬 px；后续可收敛为 `--st-trajectory-font-*` 尺寸 token 或 rem，便于全局调字号和浏览器缩放。
