---
name: superagentteam-request-review
description: Use when risk routing selects an independent review source — local peer (implementation, governance, semantic context) or context-blind cloud review. Output is a risk-matched review packet in the current thread or PR, pinned to the exact head and accepted source.
triggers: ["请求 review", "request review", "找人 review", "review packet", "cloud review", "云端 review", "context-blind review"]
---

# Request Review：把风险交给独立验证源

**MS-REVIEW-1：** 动作类型不是触发器；review 来源 / 强度由风险选择，不由“开了 PR”
自动叠加全套。

SAT 代码 / 第一方执行面改动始终需要风险匹配验证 + 至少一个非作者 review
（DP-SOP-1）；docs / 机械改动可走 fast lane，不因此新开 review。先过风险路由：
行为 / 数据 / 安全 / 契约 / 不可逆哪一轴需要独立验证？治理 / SOP / skill /
stateful 语义通常选本地有状态 reviewer；安全 / 数据 / 契约的 context-blind 扫描
可选 GitHub Actions `Cloud context-blind review`（canonical：
`npm run cloud-review:trigger -- --pr N`；保留 `cloud-review` label /
`workflow_dispatch` 兼容；未配置或失败时用本地独立 reviewer fallback）。

## 先理解本次交付

Reviewer 要回读原始需求 / 讨论 / 已接受决定，再看计划与实际结果；不能让作者
的实现摘要替代原题。有可运行实物就看实物：前端从真实入口走完整操作，后端跑
原 issue 描述的使用场景；暂时跑不了要说明未验证处，不能用文档推演冒充通过。

## 选择谁

- 默认只选一个合适的独立验证源，作者不能审自己。
- 本地 reviewer：家里语境、治理 / skill / SOP 语义、stateful 实现判断。
- 外部 / 云端：需要 context-blind 的安全、数据或契约扫描。
- 愿景守护：只在 feature close 触发，不替代代码 review。
- 只有两个风险面确实需要不同的人时才加第二只，并分别写明理由；不为稀缺
  reviewer 叠加仪式性 review。
- 迭代修复只请改动所在那一面的 reviewer 复审；稀缺席位不进常规迭代循环。

## 谁开 packet

- **默认 opener = 实现作者（coder）**：过 quality_gate 后由 coder 本人调用
  `superagentteam_request_review` 直接唤醒非作者 reviewer；不需要先交给 architect
  中转或回报（`request_review` 没有角色门槛，只禁止自己审自己）。
- **architect 只在例外介入**：换 reviewer、争议 / 结构变化、或 coder 无法继续时，
  由 architect 开 packet 并在 `summary` 写明介入原因；不做默认「接球核验」。
- **同一 HEAD / 流程修复重开**：由作者或原 requester 开新 request（一个 request
  只能 record 一次 verdict，新 request 用新 requestId）。

## Context-blind cloud review（DP-SOP-3）

- 只有风险路由选中 context-blind 时才触发；不默认叠加，也不因“开了 PR”自动跑。
- 显式触发（canonical）：同 repo 运行
  `npm run cloud-review:trigger -- --pr <owner/repo#N|url|number> [--focus "..."] [--force]`
  并读取 JSON 结果：`triggered` / `already_running` / `already_reviewed` / `blocked`。同 PR+HEAD
  有 `Cloud Review` check 在跑时不重复触发；同 HEAD 已有 `coverage=complete` + `verdict=approved`
  （无 blocking P1/P2）结果返回 `already_reviewed`（`commented` / `changes_requested` 不算），
  `--force` 才是显式新一轮（round+1）；round ≥ 5 封板后默认 `blocked`，`--force` 不能绕过，
  仅 operator 可 `--override-seal`。旧入口（`cloud-review` label / `workflow_dispatch`）
  保留兼容，缺 `round` 时从已有 cloud review comments 推导；fork PR 用默认分支 dispatch。
- PR 上出现 `Cloud Review` check（queued → in_progress → completed）；**绿色只表示 review
  已产出，不是 approve / 可合入**。失败 / 缺 secret / 非法输出 / head 移动 = failure，且
  不写 verdict comment。
- 只消费 `github-actions[bot]`（默认；可由 `CLOUD_REVIEW_BOT_LOGIN` 覆盖）的 PR issue comment：
  marker `<!-- sat-cloud-review:v1 head=<full sha> base=<sha> round=<n> -->`（`round` 可缺省，
  旧结果按 1 读）的 head 必须等于当前 `headRefOid`，base 与当前 PR base 不一致（或 PR 号不符）
  视为过期、fail closed；解析 fenced `sat-cloud-review@v1` JSON。`coverage: partial` 合法但不得当
  完整放行。
- PR tracking 会解析评论并更新 PR task `automationState.cloudReview`（verdict / coverage /
  round / findings 计数 / comment URL / sealed），新结果只唤醒 owner 一次。等待用
  `update_task wait:{when:[{kind:"github_pr", pr:"owner/repo#N", expect:"cloud_review_result"}]}`：
  注册时冻结同 HEAD 的最新 `commentId`/`round`，旧 HEAD / 旧结果不匹配。
- Design Gate D2=B（2026-12-26）：风险路由选中 context-blind 时，exact HEAD +
  `coverage: complete` + `verdict: approved`（无 blocking P1/P2）+ 未封板（round < 5）的
  cloud 结果可满足独立 review 源；封板 / partial / 非 approved / 不可用时仍回本地有状态
  reviewer 做 exact-HEAD final review。
- SAT 与 Clowder 的差异：**5 轮由机器封板**（round ≥ 5 派生 `sealed`，trigger 默认 `blocked`，
  `--force` 不绕过，仅 operator `--override-seal` 可开新轮）；假阳性 >50% 在 v1 仍由
  author / reviewer 在 PR evidence 人判记录（无机器计算）。封板后回本地有状态 reviewer；
  cloud finding 修复回 cloud（push 新 HEAD 后重触发，新 round），local finding 修复回 local，不串线。

## Packet 内容

在 review 请求里写清（模板见
[`refs/review-request-template.md`](refs/review-request-template.md)；原问题判断见
[`../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md`](../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md)）：

1. **Subject**：PR URL / branch / task / exact head SHA + base。
2. **Risk axes**：behavior / data / security / contract / irreversible，各命中什么。
3. **Verification**：本次真实运行的命令、cwd、exit code、输出摘要、未覆盖 gap。
4. **Scope boundary**：本次改了什么、明确没改什么、哪些留给下一阶段。
5. **Focus**：请 reviewer 重点看的 2–4 个风险点，不写“都看看”。
6. **Accepted source**：feature doc 路径或 `threadId#messageId`，以及最后内容变更
   SHA / 不可变 messageId；review verdict 要能回锚到同一来源。
7. **Continuity**：若已有前序 review，写明上一 verdict 的 head 和本次 delta；
   机械派生物可桥接，语义 delta 回 active source。

**MS-REVIEW-3：** review report 不进被审分支。Verdict 之后、merge 之前不向被审
分支 commit review 报告；用 PR comment 或 thread 消息承载。

## 路由

- 同一 thread：行首独立一行 `@reviewer`，或 `post_message` 带 `targetCats`。
- 跨 thread：先核 owning thread，再用 `cross_post_message`；不拿当前 thread 的
  `@` 假装跨 thread 路由。
- 外部 PR / issue：先做 author / custody grounding，再按项目 external
  contribution 规则路由。
- 请求后等对方回复；对方的下一条消息会重新唤醒你。不要用 hold 定时器等另一
  个执行者回复。

## Exact HEAD / continuity

- Verdict 必须覆盖最终实质内容（exact SHA）或可机械证明的 continuity。
- HEAD 变化不等于自动 re-review：先判断是机械派生物（gen / format / merge base）
  还是语义 delta；语义 delta 回原 active source。
- 机械 delta 的证明要落到 `git diff --name-only reviewedHead..HEAD`、
  `git diff --check` 或生成器幂等重跑；仅凭“看起来只是格式化”不算证明。
- 旧 approval 不批准新的实质 HEAD。

## Verdict return

Reviewer 回复时至少带：

- reviewer 身份 / 来源；
- `reviewedHead`（完整 SHA）；
- verdict：`approved` / `changes_requested` / `commented`；
- findings：每条 severity（P1/P2/P3）+ stance（修 / 不修 + 理由）；
- 本轮验证证据与仍未覆盖的 gap。

作者把 verdict 消息 id / reviewedHead / findings 保留在 thread 或 PR；merge-gate
消费同一份记录。verdict 后双方无 open items 就 clean-stop，不为“出口必须有
@”制造 courtesy ACK；只有新实质内容才发新的普通 review 请求。

## Feedback 循环

- local finding 修复回 local；cloud finding 修复回 cloud，不串线。
- 普通 iterative review 的 P1/P2 修复后，只让提出 finding 的 active source
  覆盖新 HEAD；不因 SHA 变化重开整轮。
- 同型 finding 反复出现时，作者先做 failure-mode sweep（pattern / scanned /
  fixed / N/A），再请 reviewer 覆盖；不逐点补锅。
- 只改 PR body / comment / label 不影响 review 覆盖范围。

## 常见错误

| 错误 | 修正 |
|---|---|
| 一开 PR 就三连（review / gate / 全员） | 先按风险路由；动作不是触发器 |
| 只发“请 review”没有 packet | 给 subject、head、风险、证据、focus |
| 让 reviewer 猜验证是否跑过 | 附本次命令、cwd、exit code 与 gap |
| 作者自己 approve 自己 | 换非作者；共享登录也不能 self-approve |
| 把 review 报告 commit 进被审分支 | 用 PR comment / thread 消息 |
| 只找一个“熟的人”而不看风险面 | 风险面匹配优先，稀缺席位不滥发 |
| review 覆盖旧 HEAD 却直接合新 HEAD | 判定 continuity；语义 delta 回 active source |
| 为无新意的 SHA 变化重开整轮 | 先证明机械 delta；只审真实变化部分 |

## 下一步

收到 verdict 后进入 `superagentteam-receive-review`；review 通过且证据覆盖
final HEAD 后进入 `superagentteam-merge-gate`。
