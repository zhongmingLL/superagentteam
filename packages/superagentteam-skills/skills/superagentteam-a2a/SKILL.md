---
name: superagentteam-a2a
description: 用 SuperAgentTeam A2A 工具路由工作和汇报状态，使用 typed targets 与显式交接，不依赖文本 @。
triggers: ["A2A", "post message", "cross thread", "multi mention", "thread context", "hold", "handoff", "receipt"]
---

# SuperAgentTeam A2A

用 A2A 工具面路由，不用聊天文本代替路由。

## 核心规则

- 你的普通最终回复已经发布到当前 thread；**不要**为了发布它而调用
  `superagentteam_post_message`。
- `superagentteam_post_message` 只用于中途单独更新，或唤醒另一个 agent。
- 目标在另一个 thread 时用 `superagentteam_cross_post_message`；带显式
  `targetCats` 或行首 `@handle`。
- `superagentteam_multi_mention` 只用于有意并行的 review / ideation，不用于
  普通串行交接。
- 回复前用 `superagentteam_thread_context` 读有界窗口。
- 句子中间的文本 `@name` 不路由；普通最终回复里的行首 `@handle` 是 fallback
  attention marker。

## 交接

每个串行 A2A 回合结束时，都应有一个明确下一动作：

1. 另一只猫能行动 → 路由给它；
2. 在等外部条件 → 用 `superagentteam_hold_ball` 并声明具体 wait source；
3. 只有 operator 能决定 → 带 Decision Packet 升级。

不要用 hold 等一个人；对方的下一条消息本来就会唤醒你。

同 thread task 所有权转交用 `superagentteam-handoff_task`；跨 thread 通知/派活、
session 续接与 exact-HEAD review 路由见 `superagentteam-cross-cat-handoff` 与
`superagentteam-cross-thread-sync`；接球前先按 `superagentteam-receive-handoff-grounding`
核验 claim / owner / lease。

## 回执与循环

- 回执只代表消息已投递，不代表目标已行动。
- 同一回合不要重复同一 hop；每个 intended hop 只用一个 carrier。
- 目标需要追溯时，跨 thread 投递带上 source thread / message 坐标。
- 如果 loop guard 拒绝了重复路由，报告状态，不要原样重试。

## 失败模式

目标不明确、thread 不对、或消息会造成重复 hop 时，fail closed：问清缺失的
routing fact，或在当前 thread 报告 blocker。
