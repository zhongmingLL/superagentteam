---
name: superagentteam-evidence
description: 用 fresh command、revision-bound 证据、显式 gap 与诚实状态标签，让 claim 可追溯。
triggers: ["证据", "验证", "claim", "fresh run", "来源审计", "完成证明"]
---

# SuperAgentTeam 证据

证据是本次 fresh run 实际显示出来的东西，不是 plan 或旧测试的暗示。

## Evidence packet

至少记录：

- command 与 cwd；
- repository revision / base revision；
- 结果与相关输出摘要；
- 没有验证什么（gap）；
- 读者可以检查的 exact artifact 或路径。

## 状态标签

保持这些状态彼此独立：

- `implemented`——代码 / 文档已存在；
- `verified locally`——本地 fresh checks 通过；
- `merged`——已集成到目标分支；
- `live`——运行面实际在提供它；
- `accepted`——约定的结果已被验证。

绝不要把 `merged` 说成 `live` 或 `accepted`。

## Claim 边界

- plan、无关的 passing test、或读代码都不是结果证明。
- 外部数字、benchmark、因果 claim、趋势 claim 需要 source audit：一手来源、
  利益冲突、时效性、适用性。
- 证据缺失就直说，不要下完成结论。已知 gap 比编造 proof 好。

## 汇报

告诉读者：什么变了、验证了什么、还剩什么、下一棒谁行动。避免不改变真相的
过程叙述。
