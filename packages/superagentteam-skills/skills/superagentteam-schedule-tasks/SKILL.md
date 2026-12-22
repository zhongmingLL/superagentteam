---
name: superagentteam-schedule-tasks
description: >
  SAT 本地定时任务：通过 superagentteam_propose_schedule 提交 operator 审批
  （create / pause / resume / cancel），支持 once 与 5-field cron + IANA timezone。
  Use when: 用户说定时 / 每天 / 每隔 / 提醒我 / cron / 之后 / 暂停、恢复或取消定时任务。
  Not for: 立即执行；hold_ball 的同 turn 等待；云端 remote-agent。
  Output: 审批提案、decision 核对与明确的物化/未执行状态。
triggers: ["定时", "每天", "每小时", "每隔", "提醒我", "remind me", "schedule", "cron", "定期", "周期", "定时任务", "分钟后", "小时后", "之后", "later", "once", "暂停定时", "取消定时", "恢复定时"]
---

# Schedule Tasks — SAT 本地定时任务

SAT 的定时任务不是直接写库：所有变更都经 **operator 审批**，由
`superagentteam_propose_schedule` 创建 approval；批准后 daemon 才物化/执行。

## 唯一入口

`superagentteam_propose_schedule({ action, rationale, ... })`：

| action | 必填 | 说明 |
|---|---|---|
| `create` | `action`、`rationale`、`content`、`trigger` | 可选 `title`；`threadId` 默认当前 thread；`targetAgentId` 默认调用 agent |
| `pause` | `action`、`rationale`、`triggerId` | 暂停已有触发器 |
| `resume` | `action`、`rationale`、`triggerId` | 恢复已暂停触发器 |
| `cancel` | `action`、`rationale`、`triggerId` | 取消触发器 |

`content` 是到点发送给目标 thread / agent 的消息（≤4000 字符）；一次审批只处理一个
action。不要试图直接调用 operator REST 或绕过审批。

## Trigger 规则

- `once`：`{ kind: "once", fireAt: <epoch ms> }`；服务端要求至少在 5 秒后、一年内
  且合法（非法值会被 `scheduler_proposal_invalid` / `scheduler_proposal_invalid_trigger` 拒绝）。
- `cron`：`{ kind: "cron", expression: "<5-field cron>", timezone: "<IANA timezone>" }`；
  5 个字段（分 时 日 月 周），时区必填（如 `Asia/Shanghai`）；无合法下一次触发会被拒绝
  （`scheduler_cron_no_next_fire`）。
- 提案卡片会显示 server 计算的下一次触发预览；不要自己用浏览器时区猜。

## 流程

1. **识别意图**：创建、暂停、恢复还是取消；立即动作不属于本 skill。
2. **确认目标**：哪个 thread / agent、消息内容、触发时间或 cron；若是 pause / resume /
   cancel，先拿到准确 `triggerId`（从 thread 上下文、任务卡或 operator 提供）。
3. **提交提案**：调用 `propose_schedule`，带清晰 `rationale`；同一个请求用同一
   tool call 重试，避免重复提案。
4. **等 operator 决定**：提案创建后需要 operator 在 Needs Me / Approval Hub 批准；
   不要说自己“已经注册成功”。
5. **核对结果**：用 `superagentteam_get_approval` 查 resolution / receipt；批准后
   才可描述为“已创建 / 已暂停 / 已取消”；失败或拒绝要如实说明。

## 与 task / hold 的边界

- 任务卡/任务本身是持久工作项：用 `superagentteam_create_task` / `update_task`。
  任务等待（PR / 部署条件）用 `update_task wait`，不是定时任务。
- `superagentteam_hold_ball` 是当前 turn 后的有界自唤醒（timer / 本地命令），不是
  周期调度；不要用它代替 cron。
- 到点后的触发会唤醒目标 agent，拥有完整 invocation 能力；不要假定它会自动改任务
  状态或关闭任务。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 直接说“已创建定时任务” | 审批还没发生 | 先 `propose_schedule`，用 `get_approval` 核对 |
| 把 6-field cron 或省略时区 | server 拒绝 | 5-field cron + IANA timezone |
| pause/cancel 猜 triggerId | 改错触发器或 404 | 先用准确 triggerId |
| 把一次性 delay 当 cron | 语义不符 | 一次性用 `once.fireAt` |
| 把 hold_ball 当定时任务 | 只覆盖当前 wait，不周期触发 | 周期/提醒走 `propose_schedule` |

## 下一步

若用户要求周期性巡检或提醒，先确认内容、目标与触发节奏再提交提案；提案被拒时
按反馈修改并新建 `supersedesApprovalId`（若需要替换旧提案），不要伪造批准。
