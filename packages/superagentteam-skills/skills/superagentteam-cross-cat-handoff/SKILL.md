---
name: superagentteam-cross-cat-handoff
description: >
  跨猫交接与 review 路由：让接手者明确目标、证据、责任与下一步，并选对 SAT 载体。
  Use when: 交接、传话、下一棒、handoff、fallback、local review、exact-HEAD review 请求。
  Not for: 自己继续做的小事；只发 FYI 通知（用 cross-thread-sync）；同 agent 续接
  session（用 propose_session_handoff）。
  Output: 足够接手的交接包 / 责任或审查路由回执。
triggers: ["交接", "传话", "handoff", "下一棒", "fallback", "exact-HEAD review", "local review", "review 请求", "把球传给"]
---

# Cross-Cat Handoff — 交接与 Review 路由

交接的目标是让接手者**能正确继续**，不是凑五个标题。先选对载体，再写清楚
目标 / 范围 / 真实进度 / 证据 / 风险 / 下一步。

## 先选载体

| 要发生什么 | 用什么 | 关键约束 |
|---|---|---|
| task 所有权转给同 thread 另一 agent | `superagentteam_handoff_task` | work task；owner 或 operator；`expectedOwnerRevision` CAS；done / active execution 拒绝；写 `[任务交接]` + wake |
| 同 thread 派活但不改 owner | `superagentteam_post_message` + `dispatch: { taskId, action? }` | 非 done work task；owner 或未分配；单 agent target；`implement` 获取 action lease |
| 跨 thread 派活 | `superagentteam_cross_post_message` + `dispatch: { taskId, action? }` | 源 task 在当前 thread；可解决 dispatchGate；不等于所有权迁移 |
| 新责任需要 operator 批准 | `superagentteam_request_approval` | 具体 action/plan + 影响 + 决策理由；不伪造已批准 |
| 请另一只 agent review | `superagentteam_request_review` | 非作者 reviewer；exact 40/64 hex `reviewedHeadSha`；`subjectRef`；summary/证据 |
| 同 agent 下一段 session 续接 | `superagentteam_propose_session_handoff` | 只在干净断点；operator 批准后 seal + 五件套 note |
| 外部 PR / issue 跟踪 | `superagentteam_track_pr` / `superagentteam_track_issue` | 只读轮询；不代替 merge 或外部 maintainer 决定 |
| 只需通知、不需行动 | `cross_post_message` / `post_message`（无 dispatch） | 不转移 owner/lease；阻塞信息另写持久状态 |

## 交接包（按需要，不编造栏目）

给接手者至少写清：

1. **目标与范围**：要交付什么、完成判据、明确不做什么。
2. **真实进度与证据**：已完成/未完成、命令/测试/PR/commit/路径，未验证的 gap 如实写。
3. **关键缘由与约束**：已接受的取舍、限制、不能碰的边界（权限/数据/契约）。
4. **下一步与责任**：接手者第一动作、谁负责收口、有没有等待条件。
5. **风险与未知**：会影响判断的未决问题、已知坑、需要谁决定。

没有真实取舍或未决问题不需要硬造对应小节；不把“已发消息”写成“已交接完成”。

## Action / 球权

- task 所有权：只用 `handoff_task`（同 thread）或 task-linked dispatch（跨 thread
  + action lease）；普通 `post_message` / `cross_post_message` 不改变 owner。
- 有 active lease 时：`handoff_task` 同事务切 gen+1；接不动用 `return_task`
  （predecessor → owner → 上一代 holder → 未分配）或 `release_task`（cancelled）；
  改派 `replace` 仅 owner/operator，带 `expectedGeneration`；用 `list_custody` 看全局。
- 被 replace / return 后，旧 holder 不要继续写任务（`lease_stale` / 非 holder）。

## Review 路由

- **谁开 packet**：实现作者（coder）过 quality_gate 后自己调用
  `superagentteam_request_review`；不经 architect 中转 / 代开（architect 仅在换
  reviewer、争议 / 结构变化、coder 无法继续时介入）。派活消息不要写「完成后回报
  architect 开 review」。
- 请求：`superagentteam_request_review`（`reviewerAgentId` 非作者、`subjectRef`、
  `reviewedHeadSha` 与当前准备被审 HEAD 一致、`summary`；有 feature doc/thread source
  时带 `acceptedSourceRef` + `acceptedRevision`；可带 `evidenceRefs`）。
- reviewer：`superagentteam_ack_review_request` 记录消费；用
  `superagentteam_record_review_verdict` 写唯一、不可变的 exact-HEAD verdict；
  findings 每条带 severity（P1/P2/P3）+ stance（fix/accept）。
- 作者不能自审；P1/P2 修完后按新 HEAD 重新 review，不拿旧 approval 覆盖新 HEAD。
  外部 provider/gate 的 finding 修完后等 PR/CI truth，不 @ 旧本地 reviewer。
- `approved` 才可写 `checks.reviewApproved=verified`；`commented` / `changes_requested`
  不冒充通过。PR merged / live 分开声明。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 用普通消息声称“已交接” | task owner 没变 | `handoff_task` 或 task dispatch |
| 缺少 `expectedRevision` / `expectedOwnerRevision` / head | 并发覆盖或 review 无效 | 读最新状态 + CAS / exact HEAD |
| 只报改了什么，没有缘由/下一步 | 接手者需要重新摸索 | 写目标、证据、风险、下一步 |
| 把 session handoff 当跨猫交接 | 接错对象 | 同 agent 续接才用 `propose_session_handoff` |
| 把 review packet 交给 architect 代开 / 派活文案写「回报 architect 开 review」 | 多一跳 + 重复核验 | 作者本人过 quality_gate 后直接 `request_review` |
| 在自己分支上自审或绕过非作者 review | 违反 SAT 硬门 | `request_review` 给非作者 |
| 消息说“PR 已合并”但没有 PR truth | 虚假完成 | `gh pr view` / PR tracking / review verdict 核对 |

## 下一步

交接发出后，检查任务 owner/lease 与消息是否匹配；接手者先读
`superagentteam-receive-handoff-grounding` 核验 claim，再按 `superagentteam-task`
与对应 SOP skill 继续。未完成/未送达/未验证要如实写进下一棒或 blocker。
