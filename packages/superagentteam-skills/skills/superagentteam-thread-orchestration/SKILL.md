---
name: superagentteam-thread-orchestration
description: >
  大任务的主动拆解、多 thread 并行编排与回流；先判断该投递还是新建 thread。
  Use when: 任务可拆成 2+ 独立可交付子任务、需要开子 thread 并行推进、要组织指挥/执行/验收。
  Not for: 单一任务直接做；已有归属 thread 的跨 scope 信息（用 cross-thread-sync）；
  同 session 内并行（用 subagent/工具能力）。
  Output: 角色/依赖计划、propose_thread 审批、交付回流或已有 thread 的 cross-post。
triggers: ["拆任务", "分 thread", "并行推进", "开多个 thread", "thread orchestration", "任务分解", "多 thread 编排"]
---

# Thread Orchestration — 多 Thread 并行编排

先问：**有没有已有 thread 承接？** 有 → 不要新建，用 `cross_post_message` 投递；
没有、且确实需要独立现场/追踪 → 才提议新 thread。新建会增加 operator 认知负担。

## Step 1：查已有现场

- `superagentteam_feat_index` 查 F 号 / feature / plan / BACKLOG（仅 development SOP 绑定 thread；不返回 thread 列表）。
- `superagentteam_search_evidence(scope="threads")` / `superagentteam_list_recent(scope="threads")`
  找相关讨论的 threadId；已知 thread 用 `superagentteam_thread_context` 读窗口。
- `superagentteam_list_agents` 找可用 agent（按 role/tier/SOP 过滤）。
- 注意 SAT 没有 `list_threads` / `get_thread_cats` 工具；找不到 threadId 不要猜，
  回到已知 task/message 坐标或询问 operator。

## Step 2：拆解与依赖

- 按**独立可交付结果**拆，不按“动作”堆 thread。
- 标出依赖：共享写入面只能单 writer；消费方依赖确切接口/证据后再并行。
- 每个子任务写清目标、验收、owner/角色、输入与回流路径。
- 明确哪些必须串行（设计门 / 共享契约 / 合并），哪些可并行。

## Step 3：提议新 thread

没有已有承接时调用 `superagentteam_propose_thread({...})`——**只创建审批卡，不
直接创建 thread**：

- `title` + `why`：为什么需要独立 thread，最小可判断。
- `projectPath`：子 thread 的工作区/真相源归属；GitHub target 不是本地 projectPath，
  跨项目时显式传。
- `parentThreadId`：默认当前 thread；可指向本人其他 thread（projectPath 继承 effective parent）。
- `initialMessage`：子 thread 的 seed 内容；不要在开头重复 `@preferredAgents`，
  服务端会生成。需要真正并行 ideation 时在 initialMessage 中带 `#ideate`。
- `preferredAgents`：按接力顺序最多 10 个；默认只唤醒第一位（链式）；不要把不确定
  的 agent 硬塞进来。
- `reportingMode`：`final-only`（默认，完成时回报一次）/ `none`（自主，只在 blocker /
  operator 决策升级）/ `state-transitions`（阶段边界回报）/ `blocking-ack`（blocker 等源 thread ack）。
- `declaredWorkMode`：`subtask`（默认）/ `parallel` / `investigation` / `standalone`。
- `suggestedPinned`：是否建议置顶。

operator 可编辑 / 要求修改后再批准；批准后 materialize thread、seed message 与
`## 主 Thread` 回报头（routing credentials）。不要假设批准前 thread 已存在。

## Step 4：并行执行

- 给每个子 thread 明确范围与交付物；跨 thread 投递用 `cross_post_message` +
  显式 target / 行首 `@`。
- 用 task / action lease 跟踪责任：`create_task`、`handoff_task`、task-linked
  `dispatch`、`list_custody`；共享文件遵守单 writer。
- `superagentteam_multi_mention` 只用于**有意并行**的独立 review / ideation（2–3
  agent），不用于普通串行交接；`#ideate` 用于并行唤醒全部 preferredAgents。
- 不要无界 fan-out：每次新增 thread / agent 都要有任务边界与验收。

## Step 5：回流与收口

- 按 `reportingMode` 回主 thread；状态跨越阶段边界时同步
  `superagentteam_update_workflow_stage`。
- 汇总交付物与证据（PR/commit/feature doc/验证），未完成项列出 owner 与 next step。
- 子 thread lane 结束 / 无需继续时明确收口；不把“已发消息”当“已交付”。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 有已有 thread 还新建 | 重复现场、operator 要跟踪两份 | 先查已有；能投递就 cross-post |
| 直接调用创建 thread 的假设 | 实际只有审批卡 | `propose_thread` 等 operator 批准 |
| `projectPath` 填成 GitHub repo | 子 thread 工作区错 | 填本地 projectPath 或显式确认 |
| 用 `#ideate` 做普通串行任务 | 全员重复/抢跑 | 只有独立 ideation 才并行唤醒 |
| 无验收地无限拆 thread | 碎片化、无人收口 | 每个子任务有 owner / 验收 / 回流 |
| 共享写入面多 writer | 冲突/覆盖 | 单 writer，消费方等确定性接口 |

## 和其他 skill 的区别

- 同 thread 路由 / 投递 / 回执 → `superagentteam-a2a`。
- 已有 thread 的通知、争用、处置 → `superagentteam-cross-thread-sync`。
- 跨猫交接 / review 路由 → `superagentteam-cross-cat-handoff`。
- 接球前核验 claim → `superagentteam-receive-handoff-grounding`。

拆解后如果只需要一个 thread，不要用本 skill；直接执行或走对应 SOP stage。
