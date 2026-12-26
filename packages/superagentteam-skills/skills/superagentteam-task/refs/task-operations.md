# Task operations reference

按需读取。这里是 `superagentteam-task` 的工具 / 状态 / 错误码速查；行为真相在
`packages/superagentteam-daemon/src/domains/tasks/` 与 `docs/features/F095`–`F104`。

## 工具矩阵

| 工具 | 用途 | 关键前置 / 边界 | 副作用 |
|---|---|---|---|
| `superagentteam_create_task` | 新建普通任务或契约任务 | `title` 必填；契约需 `entrustedWork`（admission.sourceRefs 为同 thread 用户消息、idempotencyKey、intendedOutcome、closure.condition/expectedSignal；`developmentScope` 需 `relatedFeatureId` 匹配）；F-ID 自动检测 | 落 task + `created` / `dispatch_gate` 事件；不唤醒、不入队、不绑执行 |
| `superagentteam_update_task` | 改状态 / 标题 / why / owner / feature / wait / dispatchGate / 契约进度 | owner 或 operator（未分配可 `status=doing` 认领）；契约更新需 `expectedRevision`；`developmentScope` 不可变；契约不能直接 done | `revision+1` + `task_events`；done 会暂停关联定时触发器；wait 视情况唤醒 owner |
| `superagentteam_list_tasks` | thread 内任务快照 | `kind` / `status` / `ownerAgentId` / `contract` 过滤，`limit` ≤200；返回 `custody`、`wait`、`completion`、`entrustedWork`、`linkedTriggers` | 只读 |
| `superagentteam_handoff_task` | 同 thread 交接 work task | owner 或 operator；非 done；无 active execution；`expectedOwnerRevision` CAS | 单事务：改 owner、`ownerRevision+1`、`ownerChangedAt`、`[任务交接]` 消息、wake 目标；active lease 时同事务切 holder（gen+1） |
| `superagentteam_return_task` | 退回 active lease | 当前 holder（holder thread）或 operator；`expectedGeneration` CAS；他人 active execution 拒绝 | 旧 lease `completed(returned)`；有目标 → gen+1 active lease + `[任务退回]` 消息 + wake；无目标 → 未持球；清 executionRef |
| `superagentteam_release_task` | 释放 active lease（无后继） | 当前 holder 或 operator；`expectedGeneration` CAS | lease `cancelled` + outcome `cancelled` + `lease_released`；无消息 / 无唤醒；清 executionRef |
| `superagentteam_list_custody` | 跨 thread 租约列表 | `status=active|closed|all`（默认 active）、`holderAgentId`、`limit`（≤200）；用户域 | 只读；entry = `{lease, task}`（task 带 wait/dispatchGate/executionRef/custody） |
| `superagentteam_track_pr` | PR 跟踪任务 | GitHub PR（URL 或 `owner/repo#123`）；同 thread 按 `pr:` 幂等 | 建 `pr_tracking` 任务 + 只读轮询；变化唤醒 owner |
| `superagentteam_track_issue` | Issue 跟踪任务 | GitHub issue；同 thread 按 `issue:` 幂等 | 建 `issue_tracking` 任务 + 只读轮询；状态 / 新评论唤醒 owner |
| `superagentteam_close_contract_task` | 关闭契约任务 | owner 或 operator；`expectedRevision`；`satisfied` 需 ≥1 `evidenceRefs`；`cancelled` / `abandoned` 需 `disposition` | `status=done` + `completion` + `entrustedWork.closure`；active lease 同事务完成 |
| `superagentteam_post_message` / `cross_post_message` + `dispatch` | task-linked dispatch | work task 非 done；caller owner 或未分配；单 agent target；无其他 active execution；`replace` 仅 `action=implement` | `[任务派发]` 消息 + wake；`implement` 获取 / 替换 lease；cross_post 同事务解 dispatchGate |

## 状态与所有权

- `status`: `todo` → `doing` → `blocked` / `done`；可 reopen（`completion` 清空）；归档仅对 done。
- `ownerAgentId`: `null` = 未分配；认领（`status=doing`）、指派、释放（`null`）、`handoff_task`；
  变更推进 `ownerRevision` + `ownerChangedAt`（stale-turn fence）。
- `executionRef`: `turnExecutionId` / `parentInvocationId` / `agentId` / `threadId` /
  `sourceMessageId`；owner 认领 / turn 内更新时绑定，turn 终态自动释放；active execution
  时其他人 update / handoff / dispatch → `task_execution_active`（同 turn 例外）。
- `revision`: 每次编辑 +1；带 `expectedRevision` 的更新 / 关闭在冲突时 → `task_revision_conflict`。
- `entrustedWork`: `admission` / `developmentScope?` / `intendedOutcome` / `progress?` /
  `time?` / `artifactRefs?` / `closure`；open 时禁止普通 done。

## Action Lease（F104）

- 身份：`(subject_ref = task:<taskId>, action_family = implement, successor_slot = implementer)`；
  唯一部分索引保证同 identity 同时只有 1 条 `active`。
- 字段：`leaseId` / `generation` / `status`（`active` / `completed` / `cancelled`）/
  `holderAgentId` / `holderThreadId` / `dispatchMessageId` / `dispatchThreadId` /
  `terminalPredicate:{kind:"task_done"}` / `predecessorAgentId?` / `predecessorThreadId?` /
  `outcome?`（`task_done` / `replaced` / `returned` / `cancelled`）。
- 获取：`dispatch`（action 缺省 implement）在消息事务内、消息 append 前 acquire；
  冲突抛 `LeaseConflictSignal` → ROLLBACK → 返回 `safe_wait`（不建消息 / 队列 / gate 变更）。
- 改派：`dispatch.replace:{expectedGeneration}`（owner/operator）；旧 lease
  `completed(replaced)`、新 `generation+1`；generation 不符 → `stale_generation`；
  一致后旧 holder 写 → `lease_stale`。
- 收口：任务 `done`（update / closeContract）同事务 `completed(task_done)` +
  `lease_completed`；`handoff_task` 同事务 gen+1 + `lease_replaced`。
- 退回（F104.2）：`return_task` 目标按 `predecessor`（派活者 / 上一棒）→ `task.ownerAgentId`
  → 上一代 holder → 未分配 解析；有目标创建 gen+1 active lease（predecessor=退回者）+
  `[任务退回]` 消息 + wake + `lease_returned`；无目标只 `completed(returned)`；清 executionRef。
- 释放（F104.2）：`release_task` → lease `cancelled` + outcome `cancelled` +
  `lease_released`；无消息 / 无唤醒；下一次 dispatch 取 gen+1；清 executionRef。
- 投影：`TaskView.custody`（leaseId / generation / status / holder / dispatch /
  terminalPredicate / predecessor / outcome / updatedAt）；Hub 任务卡 + `/tasks` 显示
  custody chip；全局 `/custody` 页 + `list_custody` 工具（active/closed/all）。
- v1 边界：只 `implement + task_done`；`review` / `investigate` 不建 lease；
  无 coordination / approval / parallel / 超时自动回收。

## Wait / tracking / events

- `wait`（work 任务，单槽）：
  `{when: [{kind:"github_pr", pr, expect:"merged"|"closed"|"ci_success"|"review_approved"|"cloud_review_result"} | {kind:"deployment_revision", revision}], expiresAt?}`，
  any-of（1..8，去重）；注册冻结 baseline（失败 `wait_baseline_failed`）、`generation+1` 替换旧 wait；
  一次性 `outcome`（`matched` / `expired` / `cancelled`）并只唤醒 owner 一次；不改 status / revision。
  `cloud_review_result` 注册时额外抓评论并冻结同 HEAD 的 `commentId`/`round`；只在同 HEAD 出现
  新合法 `sat-cloud-review@v1` 结果时满足，旧 HEAD / 旧结果不回放。
  `wait:null` 取消；任务 done 也取消。legacy 单条件仍接受但 deprecated。
- PR / Issue 跟踪（`automationState`）：PR 轮询 `gh pr view` + 3 路评论分页（`(createdAt,id)`
  游标、inline `path:line`）；Issue 轮询 `gh issue view` + 采集 / 投递双游标；首次静默、
  变化唤醒 owner、终态停止、可 stop/resume；不写 GitHub、不改 status。
- `task_events`（append-only，500/任务）：`created` / `status_changed` / `edited` / `claimed` /
  `reassigned` / `released` / `completed` / `reopened` / `tracking_changed` / `wait_set` /
  `wait_cancelled` / `wait_satisfied` / `wait_expired` / `nudged` / `escalated` / `handoff` /
  `dispatch_gate` / `lease_acquired` / `lease_replaced` / `lease_returned` / `lease_released` /
  `lease_completed` / `archived` / `unarchived`。
- 催办：doing ≥24h / blocked ≥72h 未更新 → 唤醒 owner；24h 冷却；2 次后升级 lead
  architect 或 operator；不改 status / revision。
- 归档：仅 done、operator-only；无自动 TTL 删除。

## 错误码速查

| 错误码 | 含义 / 处理 |
|---|---|
| `task_not_owner` | 已分配任务只有 owner/operator 可改；先认领或交接 |
| `task_revision_conflict` | `expectedRevision` 过期；重读再 CAS |
| `task_closed` | done 任务不能 dispatch；重新打开新任务或 reopen |
| `task_execution_active` | 有其他 active turn 在执行；等它结束 |
| `task_assignment_changed` | 旧 turn 遇到 owner 变化（stale fence）；重读任务 |
| `contract_requires_close` | 契约任务不能 `update_task status=done`；走 `close_contract_task` |
| `contract_already_closed` | 契约已关闭，不能重复关闭 |
| `wait_baseline_failed` | wait 注册时无法冻结 baseline；检查 PR / revision 后重试 |
| `dispatch_evidence_invalid` | dispatched 证据校验失败（thread/message/caller/task 不一致） |
| `task_lease_active` | active lease 期间 generic 改 owner / 删除被拒；走 `replace` 或 `handoff_task` |
| `lease_holder_mismatch` | 非 holder 非 owner 在 active lease 期间更新被拒 |
| `lease_stale` | 旧 holder 已被 replace / complete；停手 |
| `lease_not_active` | 该任务当前没有 active lease，return/release 无对象 |
| `safe_wait` / `stale_generation` | dispatch 未成功创建消息（有 active lease / generation 不符）；读 lease 后决定是否 `replace` |
