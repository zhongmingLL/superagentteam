---
name: superagentteam-context
description: 在干净断点管理 context、压缩、handoff、memory 路由与 skill 加载，不丢失 in-flight intent。
triggers: ["context", "压缩", "handoff", "记忆召回", "skill 加载", "context 警告"]
---

# SuperAgentTeam context

Context 管理是判断，不是反射。警告是让你检查工作状态的提示，不是自动 handoff。

## 三问自检

1. **线还是树？** 这是一条连贯主线，还是把不相关话题混进一个 session？检查
   repo / project-path 混淆与反复 context switching。
2. **干净断点？** 当前工作单元是否到了一个可以交接、而不丢失半成品意图的状态？
3. **Fill 可信度？** exact token 数据可信；approximate 或 unavailable 当弱信号。

然后：

- 干净 + 没怎么压缩 → 继续；
- 脏 + 干净断点 → handoff；
- 脏 + 干一半 → 冲刺到最近断点，再 handoff；
- 干净 + 干一半 → 保留 in-flight context；压缩 / 继续。

## Handoff packet

真正 handoff 时写：

- 已完成什么；
- 正在做什么；
- exact 下一步；
- 关键决定与坑；
- 什么不能碰。

这份 packet 是给“干净续接的自己”，不是给另一只猫。

## Memory 与 skill

- 先读真相源，再从聊天记忆召回。
- 工具：`superagentteam_search_evidence`（历史证据，scope `docs` / `threads` / `sessions`）、
  `superagentteam_memory_read`（按 anchor 打开原文）、`superagentteam_list_recent`（零先验浏览）。
- turn context 里的 `### Memory cues` 只是有界索引指针（≤6 条 / ≤1.5KB，已排除当前 thread
  窗口）：先 drill 原文再依赖；无索引/过期时可能不出现，不要当成“没有历史”。
- 记忆只读：持久知识写 `docs/lessons/` / feature doc / thread message，由索引回读。
- 用有界 memory search / drill 工具；不要倾倒整段历史。
- 入口选择见 `superagentteam-memory-navigation`；source map / absence / delta 见
  `superagentteam-memory-search-best-practices`。
- 加载与任务匹配的最小 skill，并保持 base / domain 边界清楚。

## 失败模式

不要只因为 context 数字高就 handoff。当前单元已经干一半又脏时，也不要等自动
压缩；先推到安全点。
