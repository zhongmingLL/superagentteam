---
name: superagentteam-cross-thread-sync
description: >
  跨 thread 协同：发现相关 thread、发送有目标的通知、处理共享面争用与责任处置。
  Use when: 通知另一个 session / thread、跨 thread 传状态、平行世界同步、共享文件争用。
  Not for: 同 thread 通知（用 post_message）；跨猫任务交接（用 cross-cat-handoff）；
  新建独立 thread（用 thread-orchestration / propose_thread）。
  Output: 精确 threadId/目标 agent 的 routed cross-post + 持久化处置。
triggers: ["通知另一个 session", "跨 thread", "跨线程消息", "平行世界", "parallel session sync", "cross-thread", "跨 thread 同步"]
---

# Cross-Thread Sync — 跨 thread 通知与协同

跨 thread 协作是通知层，不是真相源或球权账本。**阻塞信息必须双写到可追溯状态**
（task / feature doc / workflow board），不能只靠一条 cross-post + 对方 ACK。

## 路由与发现

SAT 没有 `list_threads` / `get_thread_cats` 工具；不要猜 threadId。

- 已知 threadId：来自来源消息、task 的 `threadId`、`thread_context` / 既有 cross-post、
  operator 明确提供。
- 找相关讨论：用 `superagentteam_search_evidence(scope="threads")` 或
  `superagentteam_list_recent(scope="threads")` 的 threadId / threadTitle 结果；
  `superagentteam_feat_index`（仅 development SOP 绑定 thread）可查 feature / plan / BACKLOG，但不返回 thread 列表。
- 找目标 agent：`superagentteam_list_agents`（可按 `sopDefinitionId` / `roleId` /
  `capabilityTier` 过滤）。
- 读目标上下文：`superagentteam_thread_context({ threadId, limit })`（只允许本人
  拥有的 thread）。

## 发送

`superagentteam_cross_post_message({ threadId, targets?, bodyMd, replyTo?, dispatch? })`：

- `threadId` 必须已知且属于当前用户；不要发到自己当前 thread（用 `post_message`）。
- **要唤醒**另一 thread 的 agent：必须带显式 `targets: [{kind:"agent", id}]`，或在
  `bodyMd` 独立行首写 `@句柄`；没有 target 也没有行首 @ 时消息只会静默入库。
- `replyTo` 引用源消息；跨 thread 证据尽量带源 thread / message 坐标。
- `dispatch: { taskId, action?: "implement" | "review" | "investigate" }` 不是普通通知：
  它要求 caller 当前 thread 有非 done 的 work task（owner 或未分配）且恰好一个
  agent target；会写 `[任务派发]`、`extra.taskRef/taskDispatch`，并把源 task 的
  `dispatchGate` 置 dispatched。动作需要球权/租约时用 dispatch；纯通知不要带。

## 争用与处置

- 动共享文件/共享工作区前：先看 `list_tasks` / `list_custody` 是否有 active holder
  或 execution；同一共享写入面只允许一个 owner/holder。
- 已有 active action lease → 不要硬写；`safe_wait`、让 owner 处理，或用
  `return_task` / `release_task` / `replace`（按权限）解决。
- 收到跨 thread 消息的后继判断：这是通知、请求、还是任务派发？owner/lease 只在
  task / custody 记录里；消息与 delivery receipt 不改变所有权。
- 需要对方行动 → 用行首 `@` / `targets` 路由；需要接管 → 通过 task handoff /
  dispatch / lease 明确责任；需要阻塞信息持久化 → 写 task wait / task comment
  或 feature doc，不依赖 ACK。

## ACK 三义

1. **transport receipt**：消息已入库/投递；系统记录，不需要 LLM 回“收到”。
2. **semantic response**：有新事实、证据或决定才回。
3. **责任/球权处置**：只体现在 task / action lease / approval / review verdict；
   普通文本 ACK 不能替代。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 没 target 也没行首 @ | 消息静默躺着不唤醒 | 显式 `targets` 或独立行首 `@句柄` |
| 猜 threadId / 从标题反推 | 404 或发错 thread | 用已知坐标 / memory search 结果 |
| 用 cross-post 代替 task handoff | 所有权没变，双方都以为对方接球 | `handoff_task` 或 task-linked dispatch |
| 把 ACK 当行动完成 | 责任悬空 | 以 task / lease / review verdict 为准 |
| 只发跨 thread 消息，不落持久状态 | 阻塞信息丢失 | 双写 task / feature doc / workflow |

## 与其他 skill 的区别

- 同 thread 通知/唤醒 → `superagentteam_post_message`（`superagentteam-a2a`）。
- 跨猫任务交接 / review 路由 → `superagentteam-cross-cat-handoff`。
- 新建独立 thread / 多 thread 编排 → `superagentteam-thread-orchestration`。
- 接球前核验 claim / owner / 授权 → `superagentteam-receive-handoff-grounding`。

发完 cross-post 后，在下一条消息或持久状态中记录：发了什么、给谁、等什么、谁负责。
