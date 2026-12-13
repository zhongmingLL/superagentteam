---
name: superagentteam-request-review
description: Use when risk routing selects an independent local reviewer for implementation, governance, or semantic context. Output is a risk-matched review packet in the current thread or PR, pinned to the exact head.
triggers: ["请求 review", "request review", "找人 review", "review packet"]
---

# Request Review：把风险交给独立验证源

**MS-REVIEW-1：** 动作类型不是触发器；review 由风险 / 来源选择，不由“开了 PR”自动触发。

先过风险路由：行为 / 数据 / 安全 / 契约 / 不可逆哪一轴需要独立验证？只有真实风险支持时才选 review。小、可逆、不碰共享底座的改动走作者自检；治理 / SOP / skill / stateful 语义通常选本地有状态 reviewer；安全 / 数据 / 契约的 context-blind 扫描可选外部/云端 review。

## 选择谁

- 默认只选一个合适的独立验证源，作者不能审自己。
- 本地 reviewer：家里语境、治理 / skill / SOP 语义、stateful 实现判断。
- 外部 / 云端：需要 context-blind 的安全、数据或契约扫描。
- 愿景守护：只在 feature close 触发，不替代代码 review。
- 只有两个风险面确实需要不同的人时才加第二只，并分别写明理由；不为稀缺 reviewer 叠加仪式性 review。

## Packet 内容

在 review 请求里写清：

1. **Subject**：PR URL / branch / task / exact head SHA + base。
2. **Risk axes**：behavior / data / security / contract / irreversible，各命中什么。
3. **Verification**：本次真实运行的命令、cwd、exit code、输出摘要、未覆盖 gap。
4. **Scope boundary**：本次改了什么、明确没改什么、哪些留给下一阶段。
5. **Focus**：请 reviewer 重点看的 2–4 个风险点，不写“都看看”。
6. **Continuity**：若已有前序 review，写明上一 verdict 的 head 和本次 delta；机械派生物可桥接，语义 delta 回 active source。

**MS-REVIEW-3：** review report 不进被审分支。Verdict 之后、merge 之前不向被 branch commit review 报告；用 PR comment 或 thread 消息承载。

## 路由

- 同一 thread：行首独立一行 `@reviewer`，或 `post_message` 带 `targetCats`。
- 跨 thread：先核 owning thread，再用 `cross_post_message`；不拿当前 thread 的 `@` 假装跨 thread 路由。
- 外部 PR / issue：先做 author / custody grounding，再按项目 external contribution 规则路由。
- 请求后等对方回复；对方的下一條消息会重新唤醒你。不要用 hold 定时器等另一个执行者回复。

## Exact HEAD

- Verdict 必须覆盖最终实质内容（exact SHA）或可机械证明的 continuity。
- HEAD 变化不等于自动 re-review：先判断是机械派生物（gen / format / merge base）还是语义 delta；语义 delta 回原 active source。
- 旧 approval 不批准新的实质 HEAD。

## 常见错误

| 错误 | 修正 |
|---|---|
| 一开 PR 就三连（review / gate / 全员） | 先按风险路由；动作不是触发器 |
| 只发“请 review”没有 packet | 给 subject、head、风险、证据、focus |
| 让 reviewer 猜验证是否跑过 | 附本次命令、cwd、exit code 与 gap |
| 作者自己 approve 自己 | 换非作者；共享登录也不能 self-approve |
| 把 review 报告 commit 进被审分支 | 用 PR comment / thread 消息 |
| 只找一个“熟的人”而不看风险面 | 风险面匹配优先，稀缺席位不滥发 |

## 下一步

收到 verdict 后进入 `superagentteam-receive-review`；review 通过且验证齐备后进入 `superagentteam-merge-gate`。
