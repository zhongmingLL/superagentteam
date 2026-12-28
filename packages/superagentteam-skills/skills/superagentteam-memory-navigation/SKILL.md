---
name: superagentteam-memory-navigation
description: >
  记忆检索入口路由：在 search_evidence / memory_read / list_recent / feat_index /
  thread_context 之间选对入口并控制噪音。Use when: 没先验、压缩后回顾、
  "我记得讨论过 X"、找不到 anchor、cold start。Not for: 已有精确 anchor 直接打开；
  代码符号查 Grep/LSP；新功能开发。Output: 选定入口与参数 + 下一步 drill / 阅读。
triggers: ["没先验", "压缩后", "我记得讨论过", "最近讨论", "找不到 anchor", "cold start", "扫一眼最近", "memory navigation", "记忆召回"]
---

# Memory Navigation — 记忆入口路由

SAT 的 memory 是只读证据索引：本地文档、thread 消息与 sealed session。没有
`graph_resolve` 之类的图入口；先选对工具与范围，再读原文。

## 入口地图

| 入口 | 什么时候用 | 关键参数 |
|---|---|---|
| `superagentteam_list_recent` | 没先验、扫最近、delta、新猫冷启动 | `scope` (`docs` / `threads` / `sessions` / `all`)、`since`（ISO 或 `24h` / `7d`）、`kinds`、`limit` |
| `superagentteam_search_evidence` | 有明确关键词、决定、争议或主题 | `query`、`scope`（先窄后广）、`kinds`、`threadId`、`mode`、`limit` (1..20) |
| `superagentteam_memory_read` | 已拿到 anchor，要读原文 | `anchor`: `file:<path>` / `message:<threadId>#<messageId>` / `session:<sessionId>` |
| `superagentteam_feat_index` | 查 F 号、feature、plan、BACKLOG 状态（仅 development SOP 绑定 thread 可用） | `featureId`、`query`、`status`、`limit` |
| `superagentteam_thread_context` | 读当前或已知 thread 的有界窗口 | `threadId`、`anchor`、`before` / `after`、`limit`、`cursor` |
| `superagentteam_get_workflow_sop` | 看当前 SOP board、checks、gate 记录 | 无必填；读当前 thread |

## 决策树

1. **完全没先验 / 不知道搜什么** → `list_recent`（先 `docs` 或 `threads`），或
   `feat_index`（仅 development SOP 绑定 thread）查 F 号与 plan。
2. **已有主题词 / 决定名 / 文件名** → `search_evidence`，先缩 scope，再按
   `kinds` 与 `threadId` 收窄。
3. **拿到候选 hit** → 先用 `memory_read` drill 原文，再依赖；snippet ≤300 字符
   只能当指针。
4. **已有精确 anchor** → 直接 `memory_read`；不要再做一轮 search。
5. **代码符号 / 调用关系** → Grep / LSP / 直接读文件，不用 memory 工具。
6. **当前 thread 的最近对话** → `thread_context`；SOP 绑定看 `get_workflow_sop`。

## 噪音控制

- 先窄后广：`threads` / `sessions` / `docs` 分开搜，再用 `all` 兜底；不要默认
  `scope=all`。
- `limit` 从 5–10 起，先用 `kinds` 过滤（feature / decision / plan / lesson /
  session 等）；`threadId` 只收窄到已确认属于本人的 thread。
- `mode=hybrid` 在 v1 会诚实退回 lexical（`degraded=true` / `effectiveMode=lexical`），
  不要把它当向量语义搜索；需要同义表达时自己换关键词。
- 空结果不等于“从未发生”：先看 `coverage` / 索引缺失 / scope 是否过窄；必要时
  `list_recent` 或换来源补查。
- 检查 `stale` / `truncated` / `not_indexed`；`memory_read` 的 `not_indexed` 只说明
  不在索引，不代表源不存在。
- turn context 里的 `### Memory cues` 只是有界指针（≤6 条 / ≤1.5KB，已排除当前
  thread 窗口）：先 drill，不把它当完整结论。

## 只读边界

- Memory 是只读投影；持久知识写 `docs/lessons/`、feature doc 或 thread message，
  由索引回读，不要试图通过 memory 工具“写回”。
- 记忆中的旧决定只证明“当时讨论过”，不自动等于当前有效；先和当前代码 / workflow
  / 最新决定对账。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 只搜一刀就宣布“没有” | 漏掉换词 / 换 scope 的证据 | 看 coverage，换关键词或来源补查 |
| 拿 snippet 当原文 | 截断 / 断章取义 | `memory_read` 打开 anchor |
| 一上来 `scope=all` | docs 密度压过 thread/session 命中 | 分开搜 docs 与 threads |
| 用 memory 搜代码符号 | 找不到或不相关 | Grep / LSP / 直接读文件 |
| 把 `stale` 命中当当前真相 | 旧决策误导 | 与当前代码、SOP board、最新消息对账 |

## 与其他 skill 的区别

- `superagentteam-memory-search-best-practices`：处理 source map / absence check /
  delta / coverage 等更难的检索题型；本 skill 选第一入口。
- `superagentteam-context`：决定 continue / compress / handoff，以及 session 间交接。
- `superagentteam-source-audit`：审计外部 claim 的来源与适用性。

选定入口后直接调用对应工具；若要证明“全量 / 来源 / 未出现”，转到
`superagentteam-memory-search-best-practices`。
