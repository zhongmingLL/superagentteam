---
feature_ids: [superagentteam/F082]
related_features: [superagentteam/F059, superagentteam/F081, superagentteam/F054, superagentteam/F055]
title: "F082: Trajectory v3 — session/token context + semantic model/tool timeline"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM 5.3 Flash)"]
created: 2026-12-05
updated: 2026-12-05
architecture_cell: "observability"
map_delta: "update required"
source_decision: "operator 2026-12-05: 轨迹每一项信息太简略；要 session chain 编号/ID/消息数；单 agent 轨迹缺 tokens；轨迹应是 user → 模型输出 → 工具调用（含输入/结果/来源/耗时，可折叠）→ 模型输出 → 结束。参考 Clowder。"
---

# F082: Trajectory v3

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
- 不做 raw JSONL 全文查看器、prompt X-Ray、跨 thread 全局轨迹。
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
