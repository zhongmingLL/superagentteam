---
title: "DP-F095: Task 工作项设计 — 与定时任务的关系与边界"
doc_kind: decision-packet
status: decided
created: 2026-12-15
updated: 2026-12-15
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0023-turn-context-assembly.md
related_features: [F095, F086]
decision_state: "5 decided / 0 open"
---

# DP-F095: Task 工作项设计 — 与定时任务的关系与边界

> **2026-12-15 已拍板：** `DP-F095-1=A | 2=A | 3=A | 4=A | 5=A`（operator「可以，开工」）。
> F095 按推荐 A 实现：独立实体 + 可选单向链接、thread-scoped、纯跟踪、可选单 owner + 四态自由迁移、v1 不自动联动。
>
> 本 packet 只给价值取舍、推荐、例子与「不拍的后果」，不要求 operator 选技术实现。
> 背景：`docs/features/F095-task-board.md`（设计草案）+
> `docs/features/F089/clowder-dev-sop-action-gap.md`（P0 #1 缺口）。
>
> **已知约束（不再拍）：** SAT v1 thread-first 无 custody / task-first；Task 不能复活
> task-scope auth、task-bound worker 或 custody；A2A 投递主体仍是 thread。
>
> **已定（不再拍）：** 需要 Task 实体（operator 2026-12-15 举例「创建任务」）。

## 1. 拍板总览

| ID | 问题 | 推荐 | 结论 |
|---|---|---|---|
| DP-F095-1 | Task 与 F086 定时任务的关系 | **A**：独立实体 + 可选单向链接（trigger → taskId） | A（decided） |
| DP-F095-2 | Task 的作用域 | **A**：thread-scoped（v1） | A（decided） |
| DP-F095-3 | Task 边界：纯跟踪 vs 自动派活/执行 | **A**：纯跟踪（information sharing, not flow control） | A（decided） |
| DP-F095-4 | owner 与状态模型 | **A**：可选单 ownerAgentId + 四态自由迁移（含 reopen） | A（decided） |
| DP-F095-5 | linked trigger 在 task done 时的行为 | **A**：v1 不自动联动（只展示 + fire 时附 task 上下文） | A（decided） |

## 2. 拍板详情

### DP-F095-1：Task 与 F086 定时任务的关系

**问题：** SAT 已有 F086 定时任务（`scheduled_triggers`：once/cron → message_wake/hold_wake，
带 run ledger / fire policy / owner，UI「定时任务」）。新 Task 与它是什么关系？

**例子：**
- A：agent 创建 Task「检查 F095 PR CI」，并想 10 分钟后提醒自己 → Task + 一次性定时唤醒。
- B：operator 每天 9 点让猫做巡检 → 只有定时触发器，没有具体 Task。
- C：receive-review 产生「修 P1 finding」→ 只有 Task，没有定时。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | 两个独立实体 + 可选单向链接（`message_wake.taskId` → 同 thread task）；fire 时消息附 task 上下文；不自动互相驱动 | 两个正交关注点各自干净；F086 已落地可复用；定时可无 task、task 可无定时 | 需要 UI/工具各展示一处；跨实体查询（task 的 linked triggers）要多一次读 |
| B | 合并：Task 上带 `schedule`（once/cron），定时任务即「有 schedule 的 task」 | 单一实体/单一入口，心智简单 | 没有 task 的周期触发器（巡检/摘要/系统维护）被迫造 task；F086 表/审批/run ledger 需迁移叠加；两个状态机耦合 |
| C | 触发器是 task 模板：每次 fire 生成一个 Task 实例 | 周期工作项天然成实例（如每日 checklist） | 会造 task 爆炸；大多数定时唤醒不需要新工作项；v2 再考虑 |

**推荐 A。不拍的后果：** F095 无法定表结构与 F086 的对接方式，工具/UI 双入口关系悬空。

### DP-F095-2：Task 的作用域

**问题：** Task 挂在哪？跨 thread 共享还是 thread 内？

**例子：** thread 里做完 review 发现 2 个修复项，应该记在这个 thread 的任务板；
另一个 thread 的 SOP 任务是否要出现在同一个列表？

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | thread-scoped：`threadId` 必填，归属单 thread；工具默认当前 thread | 与 A2A/thread-first 一致；权限/可见性天然按 thread；实现简单 | 跨 thread 任务需分别建；全局汇总需后续投影 |
| B | 全局任务板（可选 threadRef） | 一处看全部任务 | 跨 thread 可见性/权限/过滤复杂；与 thread 上下文脱节 |
| C | per-agent 个人 todo（跨 thread） | 猫个人待办 | 与 thread 协作脱节；多猫共享工作项难表达 |

**推荐 A（v2 可加全局只读汇总）。不拍的后果：** 表结构/API 查询维度无法定。

### DP-F095-3：Task 边界 — 纯跟踪 vs 自动派活/执行

**问题：** 创建/更新 Task 是否触发 A2A 唤醒、派活或绑定执行？

**例子：** agent 创建 Task「修 P1 finding」并设 owner=reviewer → 是否自动把 reviewer 拉起来？
（Clowder 是纯记录，派活仍靠 `post_message`。）

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | 纯跟踪：create/update 只写 task 表 + 事件；不创建 queue/wake、不授予权限、不绑 worker；派活仍走 `post_message` | 不复活 task-first；投递/球权/授权模型不变；行为可预测 | 调用方要显式 `post_message`；多一步 |
| B | 创建/改 owner 自动唤醒 owner | 少一步操作 | 隐式副作用；task-first 回潮风险；权限/队列语义复杂 |
| C | Task 绑定执行（owner/worker/权限/完成自动下一棒） | 自动化最强 | 完全回到 task-first；与 0005 冲突 |

**推荐 A。不拍的后果：** 无法划清 F095 与 A2A 投递/授权边界。

### DP-F095-4：owner 与状态模型

**问题：** Task 的负责人与状态怎么表达？

**例子：** 一个任务先后由 coder 做、reviewer 复审、acceptor 验收；中途 blocked 等 CI；
完成后可能需要 reopen。

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | `ownerAgentId` 可选单个 agent（可改派/置空，不自动唤醒）；四态 `todo/doing/blocked/done` 自由迁移（可 reopen `done→doing`） | 简单、覆盖协作流转；与 Clowder 四态一致 | 没有 role 自动解析；无严格流程约束 |
| B | owner 支持 role（按 F092 解析到具体 agent） | 与 SOP role 对齐 | 需要 role resolver + 动态改派语义；v1 复杂化 |
| C | 严格状态机（todo→doing→blocked/done，不可逆） | 强制流程 | 协作中常见回退（reopen/直接改状态）会卡住 |

**推荐 A。不拍的后果：** API schema 与 UI 状态枚举无法定。

### DP-F095-5：linked trigger 在 Task 状态变化时的联动

**问题：** 当 Task 变成 `done`（或 cancel）时，linked 的定时触发器怎么办？

**例子：** 「10 分钟后检查 CI」的 one-shot trigger 挂在 Task 上；Task 提前 done 了，
10 分钟后还要不要 wake？

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | v1 不自动联动：trigger 独立生命周期；fire 时附 task 上下文；需要时显式 pause/remove | 避免隐式状态机；trigger 仍有独立价值；实现简单 | 任务完成后可能收到一次冗余提醒 |
| B | Task done → 自动取消 linked 的 one-shot trigger | 少一次冗余 wake | 隐藏副作用；需区分 once/cron、owner 权限；「done 但还想提醒收尾」会被砍 |
| C | Task done → 自动 pause 所有 linked triggers | 更强制 | 同上 + 多触发器的误伤面更大；cron 任务被任务状态绑架 |

**推荐 A（B 可作 v2 可选 `onTaskDone` 策略）。不拍的后果：** F086 与 F095 的运行时联动语义不定。

## 3. 拍板格式

`DP-F095-1=A | 2=A | 3=A | 4=A | 5=A`（多项一行，可改任一字母）。
