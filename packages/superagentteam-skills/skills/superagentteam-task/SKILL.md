---
name: superagentteam-task
description: "Use when creating, claiming, handing off, dispatching, waiting on, or closing SuperAgentTeam tasks (work / contract / PR / issue tracking). Not for one-off actions, scheduling, approvals, or replacing A2A routing. Output: the right task type and tool call with honest ownership, state, and evidence."
triggers: ["task", "任务", "毛线球", "任务板", "create_task", "update_task", "list_tasks", "handoff_task", "track_pr", "track_issue", "close_contract_task", "契约任务", "dispatchGate", "action lease", "safe_wait", "任务等待"]
---

# SuperAgentTeam Task

Task 是 thread-scoped 的持久追踪记录（tracking record）：记录谁负责、做到哪、等什么、靠什么证据收口。它不是执行器、不是唤醒器，也不是审批。

## 先选载体

- 跨 turn / session 的持久工作项 → task；
- 本 turn 就能做完的一次性动作 → 直接做，不建 task；
- 要叫醒另一个 agent / 派活 → `post_message` / `cross_post_message`（可带 `dispatch`），不是 `create_task`；
- 定时 / 周期 → `superagentteam-schedule-tasks`（`propose_schedule` 审批）；
  operator 决策 → `request_approval`；
- 新建前先 `list_tasks` 查重；PR / Issue 跟踪同 thread 内按 subject 幂等。

## 选对任务类型

| 要追踪的 | 用什么 | 容易漏的约束 |
|---|---|---|
| 普通工作项 | `create_task`（`kind=work`，无 `entrustedWork`） | 纯 tracking，不唤醒；owner 或未分配 |
| 契约任务 | `create_task` + `entrustedWork` | `admission.sourceRefs` 必须引用同 thread 用户消息；`developmentScope` 需 `relatedFeatureId` 匹配；只能用 `close_contract_task` 关闭 |
| PR 跟踪 | `track_pr` | 只读轮询 `gh pr view`，不 merge、不改 status；无 owner 时只更新快照 |
| Issue 跟踪 | `track_issue` | 只读轮询 `gh issue view`，不写 GitHub；采集 / 投递双游标 |

SOP feature 开发用**契约任务**（`develop-sop` 的 `kickoff-contract-task` /
`completion-contract-close`）：`create_task` + `entrustedWork`，关闭走 `close_contract_task`。

## 所有权与收口

- 认领：未分配任务 `update_task status=doing` → 调用者成为 owner，当前 turn 绑定 `executionRef` 直到结束。
- 已分配：只有 owner 或 operator 能改；owner 可 `ownerAgentId` 指派或 `null` 释放；并发更新带 `expectedRevision` CAS。
- 同 thread 交接：`handoff_task`（`expectedOwnerRevision` CAS）单事务改 owner + 发 `[任务交接]` 消息 + 唤醒目标；done 任务或有 active execution 时拒绝。
- `done`：记录 who/when 并做系统校验（PR merged/closed、issue closed、approved SOP gate、operator）；卡上区分「系统确认 / 未验证」。done 会暂停关联定时触发器，reopen 不自动恢复。
- 契约任务：未关闭前 `update_task status=done` 被拒（`contract_requires_close`）。`close_contract_task`：`satisfied` 必须带 `evidenceRefs`；`cancelled` / `abandoned` 必须带 `disposition`；`developmentScope` 不可变；关闭仍归 owner / operator。
- 归档：仅 done、operator-only；不做 TTL 自动删除。

## 派活、dispatchGate 与 Action Lease

- `post_message` / `cross_post_message` 带 `dispatch:{taskId, action?}` 才构成 task-linked dispatch：要求 work task、非 done、caller 是 owner 或任务未分配、单 agent target、无其他 active execution。`action` 缺省是 `implement`。
- 跨 thread 派活用 `cross_post_message` + dispatch：同事务把源任务 `dispatchGate` 置 `dispatched`；同 thread `post_message` 不改 gate / owner（所有权变化用 `handoff_task`）。
- `dispatchGate`：`title + why` 中的 F-ID 会被自动检测；传 `currentFeatureId` 排除当前 scope；仍有外部 F-ID 且未给决定 → `missing` + warning。解决：cross-post dispatch，或 `update_task` 带 server 验真的 `dispatched`（thread + message + caller 一致）或 `not_dispatched` + `reason`。
- Action Lease（F104）：`action=implement`（默认）在消息事务内获取唯一 active lease（同 task 同时只有一个 holder）。已有 active → 返回 `{outcome:"safe_wait", lease}`，不建消息、不唤醒；**同 holder 重派也 safe_wait**。改派用 `dispatch.replace:{expectedGeneration}`（owner/operator），旧 lease `completed(replaced)`、新 `generation+1`；generation 不符 → `stale_generation`。
- active lease 期间：holder（经 `executionRef` 绑定）可更新租约任务并标 `done`；旧 holder → `lease_stale`；非 holder 非 owner → `lease_holder_mismatch`；generic 改 owner / 删除 → `task_lease_active`。`handoff_task` 同事务切 lease（gen+1），任务 done 同事务 `lease_completed`。
- 接不动时：holder 用 `return_task` 退回（目标顺序：派活者 → task owner → 上一代 holder → 未分配；有目标 gen+1 + `[任务退回]` 唤醒），或用 `release_task` 放手（lease `cancelled`、无消息）；两者都带 `expectedGeneration` CAS。`replace` 只有 owner/operator 能做。
- 接球前核验 owner / lease / dispatchGate / review claim 见
  `superagentteam-receive-handoff-grounding`；跨 agent 交接与 review 路由见
  `superagentteam-cross-cat-handoff`。
- `review` / `investigate` dispatch 不建 lease（仅消息）；v1 只 `implement + task_done`。全局视图：Hub `/custody` 或 `list_custody`（默认 active）。

## 等待与跟踪

- work 任务等待：`update_task wait:{when:[...], expiresAt?}`（any-of：`github_pr` merged/closed/ci_success/review_approved/cloud_review_result、`deployment_revision`）。注册时冻结 baseline、换代旧 wait；满足/超时一次性 outcome 并只唤醒 owner 一次，不改 status/revision。`cloud_review_result` 只匹配同一 baseline HEAD 上新出现的合法 `sat-cloud-review@v1` 结果（不会回放注册前已有结果；HEAD 变了不匹配）。`wait:null` 取消；done 也取消。
- 等 operator 或另一个 agent**不是** task wait：对方消息本就会唤醒你。`hold_ball` 只用于 harness 看不见的外部条件（≤1h）。
- PR / Issue 跟踪是持续观察：变化 / 新评论唤醒 owner；终态自动停止轮询；可 stop / resume。
- `list_tasks` 看 thread 快照；全局 `/tasks` 看跨 thread，`/custody` + `list_custody` 看球权；`task_events` 记录 create / claim / edit / status / done / wait / nudge / tracking / archive / handoff / dispatch_gate / lease_*。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 用 `create_task` 当派活 / 唤醒 | 任务建了但没人动 | `post_message` / `cross_post_message`（可带 `dispatch`）或 `handoff_task` |
| 同 thread 想用 `post_message + dispatch` 改 owner | owner 不变 | 用 `handoff_task` |
| 契约任务 `update_task status=done` | `contract_requires_close` | `close_contract_task` + 证据 / disposition |
| 冲突 dispatch 盲目重试 | 一直 `safe_wait` | 读返回的 lease；确实改派才 `replace` + `expectedGeneration` |
| 被 replace 后继续写任务 | `lease_stale` | 停手，交给新 holder |
| holder 接不动却硬扛或想做 replace | replace 只有 owner/operator 能做 | 用 `return_task`（退回）或 `release_task`（放手） |
| 更新不带 `expectedRevision` / `expectedOwnerRevision` | 并发下 409 | 重读最新 revision 再 CAS |
| 以为 tracker 会 merge 或自动 done | 违反只读契约 | tracker 只观察；动作由流程 / owner 做 |
| 等人或 agent 用 `hold_ball` / task wait | 重复唤醒或无效等待 | 等对方消息；`hold_ball` 仅限外部条件 |

细粒度字段、错误码与工具参数对照见 [`refs/task-operations.md`](refs/task-operations.md)。
