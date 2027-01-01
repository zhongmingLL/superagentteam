---
feature_ids: [superagentteam/F095]
related_features: [superagentteam/F018, superagentteam/F086, superagentteam/F089, superagentteam/F090, superagentteam/F092]
topics: [task, work-item, schedule, thread, hub]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-15
updated: 2026-12-22
source_decision: "operator 2026-12-15：开始 task 设计；之前实现了定时任务（F086），考虑 Task 与定时任务的关系。"
---

# F095: Task 任务板 — thread-scoped 工作项（毛线球等价物）

> **Status: implemented — DP-F095 已拍板（5=A）；F095.1–F095.3 按推荐 A 落地；PR #513 已合入（merge `fe8cf5753`，砚砚 approve @ exact HEAD `043d66604`，CI 7/7）；F095.4–F095.6 已合入（PR #515 merge `78d2bb5ca`，砚砚 approve @ exact HEAD `4cd2424d1`，CI 7/7）；F095.7 已合入（PR #519 merge `fcccdee6e`，砚砚 approve @ exact HEAD `6591a7059`，CI 7/7）；F095.8 已合入（PR #523 merge `298bc525c`，砚砚 approve @ exact HEAD `daffc8115`，CI 7/7）；F095.9 已合入（PR #525 merge `bcd7c5981`，砚砚 approve @ exact HEAD `8969ea234`，CI 7/7）；F095.10 已合入（PR #529 merge `52385c992`，砚砚 approve @ exact HEAD `8770a4991`，CI 7/7）；F095.11 已合入（PR #531 merge `5ce567072`，砚砚 approve @ exact HEAD `9e1992fcf`，CI 7/7）；F095.12 已合入（PR #533 merge `24dce369f`，砚砚 approve @ exact HEAD `b91bbd017`，CI 7/7）；F095.13 已合入（PR #535 merge `b42da7e4a`，砚砚 approve @ exact HEAD `b920507c0`，CI 7/7）。** 本 feature 补齐
> `docs/features/F089/clowder-dev-sop-action-gap.md` P0 #1 缺口：SAT 没有
> 跨轮/跨会话的「工作项」实体，只有 thread goal（单目标）、SOP stage bulletin
> （告示牌）和 scheduled trigger（定时唤醒）。
>
> **Mandatory pre-read：** `docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0019-a2a-runtime-chain-as-built.md`、`docs/architecture/0022-sop-platform.md`、
> F086（`docs/features/F086-scheduled-trigger-engine.md`）、F090（Approval Hub）、
> F089（开发 SOP 动作缺口）。本 feature 不复活 task-first；不改 A2A 投递/授权模型。

## Why

- Clowder 开发 SOP 用「毛线球」（`create_task` / `update_task` / `list_tasks`）
  追踪跨轮、跨会话工作项（review finding 修复、验收待办、后续跟进），挂在
  thread 任务面板，不随 session 结束丢失。
- SAT 目前只有：
  - `Thread.goal`（单目标，不是工作项列表）；
  - `ThreadSopBinding.bulletin`（stage / baton / resumeCapsule，是告示牌，不是任务账本）；
  - F086 `scheduled_triggers`（定时唤醒/注入消息，是时间触发器，不是工作项）。
- 开发 SOP（`sop-definitions/develop-sop.yaml`）要求 `review_verdict`、`acceptance_record`、
  `closeout` 等产物的追踪；没有 task 实体时，这些只能散在消息里，无法查询/续接/收口。

## Goals

1. **Task 实体**：thread-scoped 持久工作项（title / why / status / owner / timestamps / revision）。
2. **工具面**：A2A `superagentteam_create_task` / `update_task` / `list_tasks`；operator API + Hub thread 任务面板。
3. **与 F086 定时任务的关系**：两个独立实体 + 可选单向链接（trigger → task）；不合并、不互相自动驱动（见 §关系）。
4. **不回归 task-first**：Task 是纯跟踪（information sharing, not flow control）；不授予权限、不绑定执行、不创建 queue/wake。

## Non-goals

- 不做 `issue_tracking` 等其它自动跟踪 kind（`pr_tracking` 见 F096）。
- 不做 task 模板 / probe 自动解除 blocked（Clowder F233）/ dispatch gate（Clowder F193）。
- 不做自动派活/唤醒（创建/更新 Task 不创建 queue entry；派活仍用 `post_message`）。
- 不做跨 thread 写操作（v1 thread-scoped；F095.8 只做全局只读汇总 + 跳回原对话）。
- 不做 task-first 的 task-scope auth / task-bound worker / custody / execution ownership。
- 不允许 cron 触发器按次生成 Task（v2 再评估）。

## 模型（草案）

### Task

```ts
type TaskStatus = "todo" | "doing" | "blocked" | "done";

interface TaskItem {
  id: string;                    // task:<uuid>
  threadId: string;              // 归属 thread（thread-first 主体不变）
  title: string;
  why: string;                   // 背景 / 验收提示（可为空串）
  status: TaskStatus;            // todo | doing | blocked | done
  ownerAgentId: string | null;   // 可选负责人（单个 agent；不自动唤醒）
  createdBy:
    | { kind: "agent"; agentId: string }
    | { kind: "operator"; userId: string }
    | { kind: "system"; service: string };
  sourceMessageId: string | null; // 触发创建的消息（可追溯）
  relatedFeatureId: string | null; // 可选 F 号引用（plain string，v1 不做 dispatch gate）
  revision: number;               // CAS 更新用
  createdAt: number;
  updatedAt: number;
}
```

- 存储：`tasks` 表（新 migration）；**不是** task-first legacy 的 `tasks`（F032.2 已删除，不复用）。
- 状态迁移：v1 四态自由迁移（含 reopen `done → doing`），每次更新 `revision + 1`（CAS 可选）。
- 无隐式消息/唤醒：创建/更新 Task 只写 task 表 + 发 change event（Hub 刷新）；需要通知他人时由调用方 `post_message`。

### A2A 工具面

| 工具 | 输入 | 输出 |
|---|---|---|
| `superagentteam_create_task` | `title`(必填)、`why?`、`ownerAgentId?`、`relatedFeatureId?` | `{ task }` |
| `superagentteam_update_task` | `taskId`(+ 变更字段：`status?`、`title?`、`why?`、`ownerAgentId?`(null=取消)、`expectedRevision?`) | `{ task }` |
| `superagentteam_list_tasks` | `threadId?`(默认当前 thread)、`status?`、`ownerAgentId?`、`limit?`(默认 50 / 上限 200) | `{ tasks, total }` |

- `ownerAgentId` 校验：必须存在且 enabled（缺失/disabled → typed error）；不校验是否 thread participant（与 `post_message` 目标语义一致）。
- 幂等：沿用 A2A `piExtToolCallId` replay（同 `post_message`）；不做额外 client key。
- 写权限：沿用 worker credential allowlist（`create_task` / `update_task` / `list_tasks`）。
- Loop guard：Task 工具不改变 ping-pong 语义（实现时按 substantive 处理，单列测试）。

### operator API + Hub

- `GET /api/threads/:id/tasks?status=&ownerAgentId=&limit=`、`POST /api/threads/:id/tasks`、`PATCH /api/threads/:id/tasks/:taskId`。
- Hub：thread 右侧/侧栏「任务」面板（列表 + 状态 + owner + 新建/更新）；全局只读总览见 F095.8（`/tasks`）。

## Task 与 F086 定时任务的关系（核心设计）

**结论（推荐 A）：两个独立实体 + 可选单向链接（trigger → task）。**

| 维度 | Task（F095） | Scheduled Trigger（F086） |
|---|---|---|
| 回答什么 | **做什么**（工作项、状态、负责人） | **何时醒/注入什么**（once/cron → message_wake / hold_wake） |
| 生命周期 | todo → doing → blocked → done（可 reopen） | active → firing → completed/cancelled；runs ledger |
| 主体 | thread-scoped | thread + target agent（message_wake） |
| 触发副作用 | 无（纯记录） | 写 message + queue → 唤醒目标 agent |
| Owner | ownerAgentId（可空，不自动唤醒） | operator / system（+ `propose_schedule` 经 F090 审批） |

**可选链接（v1）**：
- `MessageWakePayload` 增加可选 `taskId?: string`；必须指向**同一 thread** 的 task（跨 thread 拒绝）。
- `superagentteam_propose_schedule` 接受可选 `taskId`（沿用 F090 审批 → 物化 trigger 流程）。
- trigger fire 时，handler 在注入消息后附带 task 上下文（如
  `Related task: task:<id> — <title> (status: doing)`），并在 `message.extra.taskRef` 留下 `{ taskId }`。
- **done 策略（F095.10 起）**：Task 转为 `done` 时自动 **暂停** active 的 linked trigger（不取消、不删除）；reopen 不自动恢复，需在 Schedule 手动恢复。无 linked trigger 时行为不变。
- 反向链接：`list_tasks` 可返回 `linkedTriggers` 摘要（可选读投影）；Task 实体本身不存 trigger 列表（单一真相在 `scheduled_triggers`）。

**为什么不合并：**
- 定时触发器可以没有 Task（周期巡检、摘要、提醒）；Task 大多没有定时（普通工作项）。
- 两者的不变式完全不同：trigger 有 `next_fire_at` / run ledger / defer policy / owner；task 有 status / ownerAgentId / revision。
- F086 已落地并有完整 race/幂等/fire ledger 测试；合并会强迫两个正交状态机进一张表。

**例子：**
1. 任务 + 提醒：agent `create_task("检查 F095 PR CI")` → `propose_schedule(fireAt, taskId)` → operator 批准 → 到点 wake，消息带 task 上下文。
2. 纯任务：receive-review 产生「修复 P1 finding」todo/doing/done，无定时。
3. 纯定时：operator 每天 9 点唤醒猫做巡检，不建 task。

## 分层对照（不混用）

| 层 | 载体 | 回答什么 |
|---|---|---|
| Thread goal | `Thread.goal` | 这个 thread 的总体目标 |
| Task | `tasks`（F095） | 有哪些具体工作项、状态与负责人 |
| SOP stage bulletin | `sop_binding_json.bulletin` | 当前 SOP stage / baton / resumeCapsule |
| Scheduled trigger | `scheduled_triggers`（F086） | 什么时候唤醒谁、注入什么消息 |
| Approval | `approval_requests`（F090） | operator 对提案（含 propose_schedule）的决定 |
| Hold | `holds`（F087） | 当前 turn 的有界自等待 |

## Acceptance Criteria（草案，待 P0 拍板后定稿）

- [x] AC-1：Task 实体/tool/API 上线；`create/update/list` 支持 title/why/status/owner/relatedFeatureId，thread-scoped，revision CAS。
- [x] AC-2：Task 创建/更新**不**创建 queue entry、不唤醒 agent、不授予任何权限或 execution 绑定（显式测试）。
- [x] AC-3：ownerAgentId 校验（存在 + enabled）；空/disabled 拒绝；可 null 取消。
- [x] AC-4：与 F086 的关系：`message_wake` 可选 `taskId` 同 thread 校验；fire 附 task 上下文 + `extra.taskRef`；Task 转 done 自动暂停 active linked trigger（F095.10 起，不取消）；无 taskId 的 F086 行为完全不变。
- [x] AC-5：Hub thread 任务面板 + operator API 可用（创建/改状态/改 owner/列表）。
- [x] AC-6：A2A 工具 schema/allowlist/loop-guard/幂等测试与 F095 专测、全量回归通过。
- [x] AC-7：文档同步（backlog、F095、F086 交叉引用、SOP 动作缺口清单）。
- [x] AC-8：operator 可从对话顶栏「任务」入口（显示未完成数）直达任务面板并手动创建任务；当前 thread 任务未加载时不显示误导数字。
- [x] AC-9：turn context 在存在任务时注入有界任务快照（doing > blocked > todo > done；最多 8 open + 2 done；blocked 提醒），无任务时 skipped 且既有 prompt 字节不变；任务读取失败不阻塞本轮。
- [x] AC-10：`feat-lifecycle` 立项/close 与 `receive-review` P1/P2 修复带上任务指引（软提示，不宣称硬保证）。
- [x] AC-11：任务卡有 `sourceMessageId` 时显示「来源消息」并跳转到对应消息；operator 创建的无来源任务不显示该入口。
- [x] AC-12：operator 可两步确认删除任务（`DELETE /api/threads/:id/tasks/:taskId`，CSRF + thread 归属）；删除后解除关联定时触发器的 `taskId`，触发器仍按原内容正常 fire。
- [x] AC-13：T10 任务快照对 `doing` / `blocked` 且 ≥3 天未更新的任务增加 `⏳` 滞留提醒（todo / done 不提醒）。
- [x] AC-14：新建任务表单可填 `relatedFeatureId`（F\\d+ 校验），非法值在客户端拒绝并提示。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented — `packages/superagentteam-daemon/test/f095-task-board.test.ts`（task service + control bridge tools + F086 定时链接 + approval 物化 + loop guard）、`f095-task-api.test.ts`（operator API）、`f095-task-snapshot.test.ts`（F095.5 snapshot 格式/T10/assembler 接线与降级）；`f089-sop-runtime` / `f093-turn-context-pipeline` 回归。
- U: implemented — `packages/superagentteam-web/test/tasks-pane.test.tsx` + `task-store.test.ts` + `thread-tasks-button.test.tsx`（F095.4 顶栏入口与计数；F095.7 来源跳转 / 删除确认 / Feature 输入）；Playwright `packages/superagentteam-web/e2e/tests/f095-task-panel.spec.ts`（顶栏入口 → 来源消息跳转 → 新建（含 Feature）/ 改状态 / 改负责人 / 删除确认 / 390 无横向溢出）。
- P: n/a — Task 是内部协作元数据/工作项，不新增外部 provider 成功路径；如后续接入 PR tracking 另评。

## Dependencies / Risk

- 依赖 F018（thread/runtime）、F086（scheduler）、F090（approval/propose_schedule）、F089/F092（SOP 角色）。
- 风险：滑回 task-first（→ 明确 non-goal + 无自动唤醒/无权限测试）；与 F086 命名混淆（→ UI「任务」vs「定时任务」，代码 `tasks` vs `scheduled_triggers`）；数据表迁移（→ 独立新表，无数据回填）。

## Implementation record（2026-12-15）

- 工位：`/home/ming/agent/codeteam-f095-task`，分支 `feat/f095-task-board`，base `e70e7217b`，PR #513。
- DP-F095：`DP-F095-1=A | 2=A | 3=A | 4=A | 5=A`（operator 2026-12-15「可以，开工」）。
- 落地：
  - shared：`task.ts`（`TaskItem/TaskView/TaskListResult/LinkedTriggerSummary`）、`MessageWakePayload.taskId`、`SchedulerCreateProposal.taskId`、`message.extra.taskRef`。
  - daemon：migration 020 `tasks`；`domains/tasks/{store,service,errors}.ts`；A2A 工具 `create_task` / `update_task` / `list_tasks`（surface + allowlist + control dispatch + loop guard：`list_tasks` non-substantive）；`api/routes/tasks.ts` + `api/browser.ts`（`GET/POST /api/threads/:id/tasks`、`PATCH /api/threads/:id/tasks/:taskId`）；change topic `tasks`。
  - schedule link（F095.3）：`message_wake.taskId`（同 thread 校验）→ fire 时消息附 `关联任务：…` + `extra.taskRef`；`list_tasks` 返回 `linkedTriggers` 投影；Task done 不自动改 trigger（F095.10 起改为自动暂停）；`propose_schedule` / operator API 支持 taskId。
  - web：`domains/tasks/{api,store}.ts`、`components/tasks/TasksPane.tsx`、RightRail `tasks` surface 接入（移除 placeholder）；ThreadPage 按 `tasks` topic 刷新。
  - guard：`scripts/superagentteam/check-legacy-boundary.mjs` 将 `tasks` 移出冻结表名（F095 thread-scoped 工作项，非 task-first；其它 legacy 表/工具禁令不变），并更新自测样例。
  - 文档：F095 spec/plan（`docs/plans/0074-f095-task-board.md`）、DP-F095 decided、F089 缺口表 P0 #1 勾选、0005 工具表、F086 互链、BACKLOG、docs/README。
- 验证：完整证据见 `docs/reports/2026-12-15-f095-task-board-implementation.md`。
  - daemon：`f095-task-board` 8 + `f095-task-api` 2 + 受影响回归（migration/schema/f018/f037/f094/f086/f090）；daemon 全量见 PR 记录。
  - web：unit 334 passed（含 `task-store` / `tasks-pane`）；Playwright `f095-task-panel` 1 passed。
  - `check:legacy-boundary` / `check:doc-index` / `check:sop-definitions` / `check:prompt-assets` / `tsc` / `check:web` / `browser-smoke` / `test:scripts` / `git diff --check` 全绿。
- Review & merge：砚砚 review **approve，无 P2/P3**（meta-risk：`check-legacy-boundary` 放行 `tasks` 可接受且守卫仍拦 task-first 回归；纯跟踪边界、F086 链接、API/Hub 逐条通过）；PR CI 7/7 全绿；PR #513 merged `fe8cf5753`（merge tree 与 reviewed exact HEAD `043d66604` 一致：`e14f2e103`）。
- 下一步：F095 收口完成；后续 P0 缺口（Workflow board 补全 / Memory 工具化 / Feature 索引 / Review 工具化 / PR-CI 跟踪）按 operator 排期另立 F096+。

## Follow-up（2026-12-16：让任务真正进入循环）

> operator 2026-12-15 定向：「1）提供一个 operator 能够手动创建任务入口，可以借鉴 clowder；
> 2）P0-1；3）P0-2，先只改 skill；不建新 feature，在 F095 上继续做。」

### F095.4 — operator 任务入口（Hub topbar）

- 新增 `ThreadTasksButton`（`components/tasks/ThreadTasksButton.tsx`），放在顶栏（`AppShell`）：
  图标 + 「任务」+ 当前 thread 未完成任务数；点击 `openFor(threadId, "tasks")` 直达 Workspace 任务面板。
- 借鉴 Clowder `HeaderCounts.ThreadTasksButton`（毛线球 chip → tasks mode）；面板内已有内联
  「新建任务」表单（标题 / 说明 / 负责人）作为手动创建入口。390 宽隐藏文字标签，保留图标与计数。

### F095.5 — 每轮任务快照注入 turn context（P0-1）

- 新增 `domains/tasks/snapshot.ts` + turn hook `T10`（order 750，readonly prompt hook，位于 goal 与 history 之间）：
  当前 thread 任务按 `doing > blocked > todo > done` 排序，最多 8 open + 2 done；有 blocked 时顶部提醒且附 why；
  title 80 / why 120 截断并 sanitize（防换行/标题/代码块/结束标记注入）；owner 用 displayName。
- `createContextAssembler` 读取 `taskStore.list({ threadId, limit: 200 })` 并传入 `TurnContextInput.tasks`；
  无任务时 `T10` skipped（`no_tasks`），无任务 thread 的既有 prompt 字节不变；读取失败记
  `task_snapshot_unavailable` warning，不阻塞本轮。`planHash` 随任务内容变化，trace 可见 T10。

### F095.6 — 开发 SOP skill 引导（P0-2，先只改 skill）

- `feat-lifecycle`：立项建档时用 `superagentteam_create_task` 建「完成 Fxxx」任务并带 `relatedFeatureId`；
  close 真相同步时用 `superagentteam_update_task` 标 `done`，未完成项留在任务板。
- `receive-review`：需要跨轮跟进的 P1/P2 优先复用已有任务，没有才 `superagentteam_create_task`
  建修复任务（why 写 finding 摘要与证据），修完 `superagentteam_update_task` → `done`。
- 口径：skill 文案是**软引导**（pi 仅注入技能名/简介/路径，模型自行决定读与做），不宣称保证执行；
  保证「看得见」的是 F095.5 的系统通道注入。

### Verification（follow-up）

- 完整证据：`docs/reports/2026-12-16-f095-task-loop-followup.md`。
- daemon：`f095-task-snapshot`（8）+ `f093-turn-context-pipeline`（9）passed；F095 既有 board/api 回归。
- web：`thread-tasks-button` + `tasks-pane` unit；Playwright `f095-task-panel`（改为从顶栏入口进入）。
- `check:doc-index` / `check:sop-definitions` / `check:prompt-assets` / `tsc` / biome / `git diff --check`。
- Review & merge：砚砚 review **approve，无 P2/P3**（T10 sanitize 七层防伪造、caps、排序确定性、无任务字节兼容、读取失败降级逐项核过）；PR CI 7/7 全绿；PR #515 merged `78d2bb5ca`（merge tree 与 reviewed exact HEAD `4cd2424d1` 一致：`b2960143`）。

## F095.7 follow-up（2026-12-16：任务板使用收口）

> operator 2026-12-16 定向：「F095 内小步」——不新开 Feature，继续在 F095 内补任务板日常使用摩擦。

- **来源消息跳转**：任务卡在 `sourceMessageId` 存在时显示「来源消息」，点击导航到
  `/thread/<id>?message=<sourceMessageId>`（复用 ThreadPage 既有 focus 逻辑滚动定位）；agent 通过工具创建的任务
  已在 F095.1 记录 `ctx.triggerMessageId`；F095.10 起 operator 可从消息建任务带 `sourceMessageId`（表单建的任务仍为 null，不显示入口）。
- **删除任务**：新增 `DELETE /api/threads/:id/tasks/:taskId`（CSRF + thread 归属校验），返回
  `{ deleted, taskId, detachedTriggerIds }`；UI 使用卡内两步确认（含关联触发器提醒）。
  删除前通过 `schedulerStore.detachTaskId()` 解除 `message_wake.taskId` 关联——触发器保留并继续按原内容 fire
  （避免 dangling taskId 导致 `scheduler_task_unavailable`）；不做隐式级联取消。
- **滞留提醒**：T10 快照新增 `⏳ N task(s) without updates for ≥3d — review or update status:`（仅 `doing` /
  `blocked`，按 `updatedAt` 计算），`todo` / `done` 不提醒；仍受 8 open + 2 done 与 sanitize 约束。
- **新建表单 `relatedFeatureId`**：内联表单增加可选「关联 Feature」输入（客户端校验 `^F\\d+$`，非法给出中文错误，
  不提交）；API 既有的 `F\\d+` 校验保持不变。

完整证据：`docs/reports/2026-12-16-f095-task-polish.md`。

- Review & merge：砚砚 review **approve，无 P2/P3**（DELETE 语义与解链顺序、来源跳转、T10 滞留边界、relatedFeatureId 校验逐项核过）；PR CI 7/7 全绿；PR #519 merged `fcccdee6e`（merge tree 与 reviewed exact HEAD `6591a7059` 一致：`a6554640`）。

## F095.8 follow-up（2026-12-16：全局任务总览）

> operator 2026-12-16 定向：Task 相关还有未完成项，先把 task 收口。按 DP-F095-2 的 v2 说明
> 做**跨 thread 只读汇总**，不在总览页做写操作（编辑仍回到原 thread 的任务面板）。

- **Daemon API**：`GET /api/global-tasks`（operator session）——只聚合当前用户、未软删 thread 下的任务；
  支持 `status` / `kind` / `ownerAgentId` / `limit`（1..200，默认 50）筛选，返回 `{ tasks, total }`，
  每条 task 附 `threadTitle`；按 `updatedAt DESC, taskId ASC` 排序；非法参数 400，未登录 401。
- **Shared/Store/Service**：`GlobalTaskView` / `GlobalTaskListResult`；`TaskStore.listGlobal`（SQL JOIN threads、
  参数化过滤）；`TaskService.listGlobal`（复用 kind/status/owner/limit 校验 + `linkedTriggers` 投影）。
- **Hub**：启用左侧 NavRail「Tasks」→ `/tasks`（standalone 页面）：
  状态 tab（全部/待办/进行中/阻塞/完成）+ 类型筛选（工作项/PR 跟踪）+ 负责人筛选；
  只读任务卡显示状态、标题、Feature pill、PR 状态徽标/链接、说明、来源对话标题、负责人、关联定时触发数、更新时间；
  点击对话标题跳 `/thread/<id>?pane=tasks`，ThreadPage 自动打开该 thread 的 Workspace 任务面板并清理 query。
  空态区分「还没有任务」/「没有符合筛选的任务」；支持刷新与 390 响应式布局。
- **边界**：不新增/修改任务、不改变 thread-scoped 归属和权限；不新增 A2A 工具（agent 仍用 `list_tasks`）。

完整证据：`docs/reports/2026-12-16-f095-global-tasks.md`。

- Review & merge：砚砚 review **approve**（API 作用域/只读边界/跳转链路/Hub 页面逐项通过；1 个 P3 称 `limit` 无上限——复核服务层 `readLimit` 已封顶 `1..200`，`limit=201` 已有测试锁定返回 400，P3 不成立）；PR CI 7/7 全绿；PR #523 merged `298bc525c`（merge tree `2be4848e3` 与 reviewed exact HEAD `daffc8115` 一致）；runtime 已部署 `298bc525c`。

## F095.9 follow-up（2026-12-16：任务体验小步）

> operator 2026-12-16 点选「小步体验包」（定时触发 UI 闭环 + 停止跟踪 + `list_tasks` kind）。
> 停止跟踪属 F096，见 `docs/features/F096-pr-ci-tracking.md`；本节记录任务板侧两项 + 工具 schema 修复。

- **任务 ↔ 定时触发 UI 闭环**：
  - 任务卡「定时触发 ×N」改为可点：1 个触发器 → 跳 `/scheduled?triggerId=<id>` 直接打开运行记录；多个 → 跳 `/scheduled?taskId=<taskId>` 按任务过滤；
  - 任务卡新增「加定时提醒」→ 跳 `/scheduled?new=1&threadId=<id>&taskId=<id>`，ScheduleDialog 预选 thread 与任务；
  - ScheduleDialog 新增「关联任务（可选）」下拉（读取同 thread 任务），创建时携带 `taskId`（沿用 F095 的 `message_wake.taskId` 校验）；
  - Schedule 列表与运行记录显示关联任务标题（链接回 `/thread/:id?pane=tasks`）；`?taskId=` 过滤时有提示条与「显示全部」。
- **`list_tasks` 工具 schema 补 `kind`**：`superagentteam_list_tasks` 的 `inputSchema` 增加可选 `kind: work | pr_tracking`（与 DP-F096-5 一致；service 早已支持 `input.kind`）。
- **边界**：不改 F086 触发器引擎语义；不新增 A2A 工具；`taskId` 仍只允许同 thread 任务（服务端原有校验）。

完整证据：`docs/reports/2026-12-16-f095-task-ux.md`。

- Review & merge：砚砚 review **approve，无 P2/P3**（定时触发闭环 / 停止跟踪 / list_tasks kind / 兼容性逐项核过）；PR CI 7/7 全绿；PR #525 merged `bcd7c5981`（merge tree `5c590a86e` 与 reviewed exact HEAD `8969ea234` 一致）；runtime 已部署 `bcd7c5981`。

## F095.10 follow-up（2026-12-16：任务体验四件）

> operator 2026-12-16 点选「先把这四个一起做了」。

- **任务卡编辑 + expectedRevision CAS**：
  - Hub 任务卡新增「编辑」内联表单（标题 / 说明 / 关联 Feature；Feature 客户端 `^F\d+$` 校验）；
  - 状态、负责人、跟踪开关、编辑保存全部携带 `expectedRevision`；`PATCH` 返回 409 `task_revision_conflict` 时提示「任务已被更新，已刷新，请重试」并刷新列表（不静默覆盖）。
- **从消息一键建任务**：
  - 消息 hover 工具栏与移动端操作表新增「建任务」→ 弹窗预填标题（消息首个非空行，≤200）与说明（正文，≤2000），可选 Feature/负责人；
  - operator `POST /api/threads/:id/tasks` 接受 `sourceMessageId`（校验为同 thread 且未删除的消息；跨 thread/不存在/空白 → 400）；agent 仍使用触发消息 `ctx.triggerMessageId`；
  - 创建成功后自动打开当前 thread 的 Workspace 任务面板；任务卡显示「来源消息」可跳回原话。
- **done 自动暂停关联定时触发**：
  - `TaskService.update` 在状态从非 done 转为 done 时，暂停该任务所有 `active` 的 linked trigger（`pauseTrigger`，不取消、不解绑）；reopen 不自动恢复；
  - 任务卡标 done 后若有触发器被暂停，显示提示「任务已完成，已暂停关联的定时触发（N 个，可在 Schedule 恢复）」；`update_task` 工具说明同步。
- **已完成折叠 + 全局默认未完成**：
  - TasksPane：未完成任务正常列出；已完成默认折叠为「已完成 ×N」按钮，点击展开/收起；
  - `GET /api/global-tasks?status=open`（todo/doing/blocked，排除 done）；TasksPage 状态 tab 为「未完成（默认）/ 全部 / 待办 / 进行中 / 阻塞 / 完成」；
  - 未做真归档（无 `archivedAt` 字段/迁移）。

完整证据：`docs/reports/2026-12-17-f095-task-polish.md`。

- Review & merge：砚砚 review **approve，无 P2/P3**（编辑+CAS / 从消息建任务 / done 自动暂停 / 折叠与默认未完成逐项核过）；PR CI 7/7 全绿；PR #529 merged `52385c992`（merge tree `f597a323e` 与 reviewed exact HEAD `8770a4991` 一致）；post-merge push CI `49848250800` 7/7 绿；runtime 已部署 `52385c992`。

## F095.11 follow-up（2026-12-16：任务领取 + 归属权限 + 系统 harness）

> operator 2026-12-16：「任务的『领取 + 归属权限』可以做，同时系统要有 harness 进行辅助，更新状态还是交给 agent，系统主动催，不等自觉……agent 标 done 时记，系统需要校验」。

- **领取 + 归属权限**：
  - 未分配任务（`ownerAgentId=null`）：thread 内任何 agent 可编辑；agent 把 `status` 改为 `doing` 且未显式传 `ownerAgentId` 时自动认领（owner = 调用方）。
  - 已分配任务：只有当前负责人或 operator 可更新（title / why / status / ownerAgentId / relatedFeatureId / trackingStopped）；其他 agent 返回 403 `task_not_owner`（提示当前负责人）。
  - 负责人可显式转派 `ownerAgentId` 给另一 enabled agent，或 `null` 释放；operator 全权；删除仍仅 operator。
  - A2A 工具按 `actor.agentId`（`callerAgentId`）判定；operator API 无 `agentId` 不受限；`expectedRevision` CAS 语义不变。
- **系统 harness：长期未更新主动唤醒（`TaskNudgeService`）**：
  - daemon 后台默认每 60s 扫一次；只扫 `kind=work`、`status ∈ {doing, blocked}` 且 `owner_agent_id IS NOT NULL` 的任务（`pr_tracking` 由 F096 poller 自己唤醒）。
  - 默认阈值：`doing` ≥24h 未更新、`blocked` ≥72h；同任务冷却 24h（每 24h 最多一次）；最多 2 次 owner 催办。
  - 催办：写一条 `[任务催办]` system 消息（`extra.taskNudge={kind:"owner",nudgeCount}`）+ `message_wake` 队列项给 owner；**不改 status / revision / updatedAt**（`last_nudge_at` / `nudge_count` 单独记账）。
  - 升级：`nudgeCount >= 2` 后的下一次 stale 检查发一条 `[任务催办·升级]`；若 thread 有 active SOP binding 且主架构师 ≠ owner → `message_wake` 主架构师；否则 `mentionsUser: true`（operator 待办）。升级后不再重复，直到任务被更新（任何手工 update 重置催办计数）。
- **完成记录 + 系统校验**：
  - 非 done → done 转换时记录 `completion = { completedBy, completedAt, verification }`；`done → 非 done` 清空；`done → done` 保留。
  - 校验：operator 标 done → `verified/operator_confirmed`；`pr_tracking` 任务看已观测 PR 状态（`merged` → `pr_merged` / `closed` → `pr_closed` / 否则 `unverified`）；`work` 任务看同 thread 且 `recordedAt >= task.createdAt` 的 approved 完成类 SOP gate（`quality_gate`/`review_gate`/`merge_gate`/`acceptance_gate`/`completion_gate`）→ `gate_approved`，否则 `unverified`。
  - 不阻塞 done；Hub 任务卡与全局 `/tasks` 显示「✓ 系统确认」/「未验证（agent 自报）」（title 带「谁标 done · 证据」）。
  - migration 022：`completion_json` / `last_nudge_at` / `nudge_count`；A2A 工具说明 + L0 `a2a.md` 任务指引同步（golden revision 更新）。

完整证据：`docs/reports/2026-12-17-f095-task-ownership-harness.md`。

- Review & merge：砚砚 review **approve，无 P2/P3**（归属/认领、TaskNudgeService、done 校验、migration 022 + 徽标逐项核过）；PR CI 7/7 全绿；PR #531 merged `5ce567072`（merge tree `486b4002a` 与 reviewed exact HEAD `9e1992fcf` 一致）；post-merge push CI 被 #532 docs push 取代（PR #531 CI 已覆盖同一 tree）；runtime 已部署 `5ce567072`。

## F095.12 follow-up（2026-12-16：任务级等待 + 统一 task watcher）

> operator 2026-12-16：「可以做任务级等待，感觉之前做的 PR 跟踪是不是就被它包括了？」—— 结论：统一成一个 task watcher 引擎，`track`（持续观察）+ `await`（一次性等待）两种模式共用调度/抓取/唤醒底座。

- **统一 task watcher（`TaskWatcherService`）**：
  - 一条 daemon 后台循环（默认 60s）同时驱动 `track`（现有 `pr_tracking`，行为/数据不变：state/CI/冲突/review/评论、PR 卡、停止/恢复、T10 只渲染 work）与 `await`（work 任务 wait 条件，满足/超时唤醒一次）。
  - 两种模式共用**每 tick 的 PR 抓取缓存**（`PrFetchCache`）：同一 PR 每 tick 只 `gh pr view` 一次（`PrTrackingService.pollOnce(now, fetchCache?)` + `TaskWaitService.pollOnce(now, fetchCache?)`）。
  - daemon 生命周期从 `prTracking.start()` 改为 `taskWatcher.start()`（单循环）；`PrTrackingService.start/stop` 保留兼容。
- **任务级等待（`await`）**：
  - 条件（v1）：
    - `github_pr`：`{ source: "github_pr", pr: "owner/repo#123", expect: "merged" | "closed" | "ci_success" | "review_approved" }`（`expect` 默认 `merged`）；
    - `deployment_revision`：`{ source: "deployment_revision", revision: "<4-64 hex sha>" }` → 与 daemon 自身 `runningRevision` 比较（相等或短/全 sha 前缀）。
  - `superagentteam_update_task` 新增 `wait` 参数（object 设置/替换；`null` 取消）；仅 `kind=work`（`pr_tracking` 拒绝）；可选 `expiresAt`（未来 epoch ms）；每任务最多一个 active wait。
  - `TaskWaitService.pollOnce`：满足 → `[任务等待] 等待条件已满足` system 消息（带证据）+ `message_wake` owner；过期 → `[任务等待·超时]` + wake owner；状态 `active/satisfied/expired/cancelled`；**不改任务 status/revision/updatedAt**。
  - 无 owner / owner 禁用 / thread 删除 → 只更新 wait 状态；抓取失败记 `lastError`（per-task 错误隔离）；任务标 done → active wait 自动 `cancelled` 并停止轮询；`wait: null` 显式取消。
  - 唤醒消息 `extra: { taskRef: { taskId }, taskWait: { status, source, detail } }`；`MessageExtra.taskWait` 类型新增；migration 023 `tasks.wait_json`。
- **Hub**：任务卡显示等待 chip（「等待中：PR acme/app#9 合并」/「已满足：…」/「已超时：…」/「已取消等待」）+ 上次检查 + 同步失败提示 +「取消等待」按钮（`wait: null` + `expectedRevision`）；全局 `/tasks` 同步显示等待 chip。
- **A2A/L0**：`update_task` schema 加 `wait`（object|null）+ 描述；`list_tasks` 说明补 wait；L0 `a2a.md` 任务指引补 wait 一句（golden revision 同步）。

完整证据：`docs/reports/2026-12-17-f095-task-wait.md`。

- Review & merge：砚砚 review **approve，无 P2/P3**（统一 watcher 单循环 + 共享抓取、wait 校验/归一、轮询语义、migration 023 + UI 逐项核过）；PR CI 7/7 全绿；PR #533 merged `24dce369f`（merge tree `eaeb436a7` 与 reviewed exact HEAD `b91bbd017` 一致）；post-merge push CI `49872561625`；runtime 已部署 `24dce369f`。

## F095.13 follow-up（2026-12-17：任务历史/审计 + 归档/保留）

> operator 2026-12-17：「一起」——任务历史/审计 + 归档/保留 一起做。

- **任务历史 / 审计（`task_events`）**：
  - 新表 `task_events`（migration 024）：`event_id` / `task_id` / `seq`（每任务单调，稳定排序）/ `thread_id` / `at` / `actor_kind + actor_id` / `kind` / `detail_json` / `revision`；`(task_id, seq)` 索引；FK `task_id` cascade、`thread_id` restrict；每任务最多 500 条（超出裁最旧）。
  - 事件类型：`created` / `status_changed` / `edited`（fields）/ `claimed` / `reassigned` / `released` / `completed`（verification + method）/ `reopened` / `tracking_changed` / `wait_set` / `wait_cancelled`（manual / done）/ `wait_satisfied` / `wait_expired` / `nudged` / `escalated` / `archived` / `unarchived`。
  - 写入点：`TaskService.create/update`、`TaskNudgeService`（nudged / escalated）、`TaskWaitService`（wait_satisfied / wait_expired）；actor 区分 agent / operator / system。
  - 读取：`GET /api/threads/:id/tasks/:taskId/events?limit=`（1..500，默认 100，oldest→newest 有界窗口；operator session + thread 归属校验）。
  - Hub：任务卡「历史」按钮 → 按需加载时间线（相对时间 · actor · 事件摘要）。
  - 硬删除任务连带清除其事件（FK cascade + 显式 DELETE）。
- **归档 / 保留**：
  - `tasks.archived_at`（migration 024）；**仅 `done` 任务可归档**；operator-only（agent actor 传 `archived` → 400）；`PATCH /api/threads/:id/tasks/:taskId { archived: true|false }`（走既有 `expectedRevision` CAS）；reopen 自动解除归档。
  - 列表：thread list / global list 默认排除已归档；`includeArchived=1` 显式包含；`listByKind`（PR 轮询）排除已归档。
  - Hub：done 任务卡「归档」；「已归档 ×N」折叠区（展开 +「恢复」）；全局 `/tasks`「显示已归档」勾选 + 已归档 chip。
  - 保留：**不自动 TTL 删**（TTL=0 铁律）；已归档任务保留直到 operator 显式 DELETE；`task_events` 每任务上限 500 条。

完整证据：`docs/reports/2026-12-17-f095-task-history-archive.md`。

## Mobile drawer nav bugfix（2026-12-22）

- operator 反馈手机端找不到 Tasks / 球权（Custody）页面：≤900px 桌面 `NavRail` 隐藏，
  移动端 `ThreadSidebar` 抽屉导航（`st-sidebar-mobile-nav`）仍保留 F027 的禁用
  「Tasks 页面尚未实现」占位按钮，且未加入 F104.2 的 `/custody` 入口；F095.8 与
  F104.2 当时只接了桌面 NavRail。
- 修复：`ThreadSidebar` 移动抽屉导航将 Tasks 改为 `<Link to="/tasks">`（active 派生
  pathname），新增 `/custody` `<Link>`，并将 Settings 移到末尾，使 7 个入口顺序与桌面
  `NavRail` 完全一致（Threads / Schedule / Needs Me / Tasks / Custody / Memory / Settings）；
  首屏四格包含 Tasks，横向滑动揭示 Custody / Memory / Settings；点击任意入口收起抽屉。
- 防回归：`thread-sidebar.test.tsx` 断言 Tasks/Custody 链接、active/aria-current、
  `onClose`，以及移动抽屉 href 顺序与桌面 NavRail 一致（新增入口漏接移动端会直接红灯）。
- 验证：web 全量 73 files / 430 tests；定向 E2E 4 specs / 11 tests（`f095-global-tasks`、
  `f104.2-custody-page`、`f086-scheduled`、`f090-needs-me`）全绿；390px 截图
  `docs/design/F095/f095-mobile-drawer-tasks-390.png`，并同步 F086 移动抽屉截图与
  F090 移动抽屉截图。
- 合入：PR #602 merged `c1fdfc792be5e729c1f261122e91e118cf4f00a7`（2026-12-22；砚砚
  review approve 无 P1/P2；2 条非阻塞 P3：parity 仅比 href 不含 label、前缀匹配理论冲突）。
  PR CI 7/7 run `50978611706` success；post-merge push CI `50979328167` success。
- Runtime 部署：`c1fdfc792be5e729c1f261122e91e118cf4f00a7`，bootSequence 308，health ready，
  web 200，`runtime status --check-write` ok；无 migration；部署前备份
  `f018.db.bak-f095-f104-runtime-20261222T0516Z`，integrity ok。
