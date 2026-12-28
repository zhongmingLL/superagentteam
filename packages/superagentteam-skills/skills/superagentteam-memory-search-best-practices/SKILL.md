---
name: superagentteam-memory-search-best-practices
description: >
  按问题与证据缺口选择记忆检索范围（source map / absence / delta / onboarding）。
  Use when: "哪些地方提过 X"、"所有 / 历史上"、source map、provenance、
  "有没有提过 Y"、absence check、delta、"上次到现在变了什么"、新猫冷启动、coverage。
  Not for: 只是选第一入口（用 memory-navigation）；已知 anchor 直接读；
  代码符号查 Grep/LSP。Output: 单一 owner 汇总原始证据、覆盖边界与未验证缺口。
triggers: ["哪些 thread", "哪些 md", "哪些地方提过", "所有", "历史上", "沉淀过", "source map", "provenance", "有没有提过", "absence check", "delta", "上次和现在", "新猫冷启动", "coverage", "全集"]
---

# Memory Search Best Practices — 按证据缺口检索与收敛

一次 top-k 命中只能证明“找到了候选”，不能证明全集、首次出现或不存在。本 skill
处理召回任务的范围选择与收敛；不提供搜索服务，也不按模型固定轮次规定动作。

## 价值门禁

- 只是回答一个已知事实 / 读一个已知 anchor → 直接搜或读，不套整套流程。
- 代码符号、调用关系 → Grep / LSP / 读文件。
- 外部网页 / 论文 / 竞品 → 走外部检索或 `superagentteam-source-audit`。
- 涉及“哪些 / 所有 / 来源 / 变化 / 没有发生” → 用下面的题型配方。

## 按题型选范围

| 问题 | 入口与范围 | 交付时必须说明 |
|---|---|---|
| 哪些地方提过 X / source map | `search_evidence` **分别**搜 `docs` 与 `threads`（必要时 `sessions`），换 2–3 组同义词 / 旧称；再 `memory_read` 读原文 | 搜索词、scope、时间窗、命中数、读过的原文与缺口 |
| 有没有提过 Y / absence check | 用同义词、反义词、相关文件/feature 名跨 `docs` + `threads` 搜；用 `list_recent` 或 `feat_index` 补盲区 | “在已索引范围与这些词下未命中”，不能写成“从未存在” |
| 上次到现在变了什么 / delta | `list_recent(since=...)` + `thread_context` 最近窗口 + `feat_index` 状态；必要时读 feature doc | 时间窗、对照基线、实际改动来源 |
| 某个决定的来源 / provenance | `search_evidence` 找候选 → `memory_read` 原文 → 对照当前 feature doc / code / SOP board | 原始 anchor、当时上下文、是否仍有效 |
| 新猫冷启动 / onboard | `list_recent` 扫最近 + `feat_index` 找相关 F/plan + `search_evidence` 补历史；先读 feature doc / ADR | 实际读过哪些源、哪些仍是未知 |
| 精确事实 / 单一 anchor | 直接 `search_evidence` + `memory_read`，或直接读文件 | 原文 anchor 与截断标志 |
| 会话接力 / 最近决策 | `search_evidence(scope=sessions)` 或 `list_recent(scope=sessions)`；再 `memory_read` 打开 sealed session | session anchor、是否 stale |

> `feat_index` 仅 development SOP 绑定 thread 可用；未绑定时用 `search_evidence` / `list_recent` 替代。
| 代码实现事实 | 直接读代码 / 测试 / git，不绕 memory | 文件路径与 revision |

## 检索纪律

- **单一 owner 闭环**：一个召回目标由同一 agent 汇总、去重、读原文并一次交付；
  不要把同一问题拆成多个用户要追踪的碎片。
- **Query expansion 由你决定**：发现旧称、缩写、相关 feature 后自己扩展；不要指望
  检索服务猜意图。
- **读原文再下结论**：`search_evidence` 的 snippet（≤300 字符）是索引；用
  `memory_read` 打开 `file:` / `message:` / `session:` anchor。
- **覆盖诚实**：记录实际 scope（docs / threads / sessions）、时间窗、`limit`、
  `truncated` / `stale` / `coverage`。`mode=hybrid` v1 会退回 lexical，不能宣称用了
  语义搜索。
- **按缺口决定继续**：继续查证应针对会改变结论的具体未知（换词、换来源、补原文）；
  不按固定轮次重复搜索，也不通读未被采用的命中。

## 常见误判

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 用 `scope=all` 一刀切 | docs 密度压过 thread 消息，漏掉讨论过程 | docs 与 threads 分开搜 |
| 把 hit 数当事实强度 | 排名高 ≠ 可靠 / 有效 | 读原文、看来源与时效 |
| 搜不到就断言“没有” | 假阴性 | 明说范围与词表，补 `list_recent` / 换词 |
| 找到旧决定就直接执行 | 过期决定与当前代码冲突 | 对照当前 feature doc / SOP board / 最新消息 |
| 把 `search_evidence` 当写入口 | memory 只读 | 持久知识写 docs / thread message |

## 收敛

当关键结论有原文证据、覆盖边界已说明、剩余未知不会改变结论时停止并交付：
结论 + 原始 anchor + 覆盖范围 + 缺口。若涉及外部 claim 的可靠性，转
`superagentteam-source-audit`；若只是不知道从哪入口开始，用
`superagentteam-memory-navigation`。
