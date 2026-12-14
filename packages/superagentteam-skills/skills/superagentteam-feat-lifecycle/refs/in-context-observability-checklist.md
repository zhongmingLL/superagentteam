# In-context Observability Checklist（现场可感知性自检）

> 核心原则：**统计是事后审计，现场可感知性是第一入口。**
> entity carries its own state, surface it where it happens.

## 触发范围

任一命中即过本 checklist：

- agent 状态变化（busy / degraded / offline / retry）
- runtime failure（auth、tool 调用异常、上游断连、重试耗尽）
- 后台任务（长 build、批处理、scheduled task 进度）
- auth & degradation（token 过期、降级模式、fallback 触发）
- diagnostics（debug endpoint、trace 采样、错误回溯）
- health & status（service health、dependency 探活）
- 跨 agent 协作可见性（交接、等待、外部依赖、Needs Me）

不命中则跳过，但在 Design Gate 记录里写一句“无 observability 触发，原因：…”。

## 5 个必答问题

1. 这个失败 / 状态，**谁第一时间需要看到**？（出问题的 agent / 受影响的 operator / 旁观的 agent）
2. 第一现场有没有 **in-context 通道**（thread 消息、rich block、状态 badge、Needs Me）？
3. 可以类比哪个已有 SAT 表面？（thread 系统通知、rich block、agent / turn 状态、held/queued 指示）
4. 如果只能保留一个 surface，是 in-context 还是 dashboard？（**默认 in-context 优先**）
5. dashboard 是否被定位为“事后审计”而非“日常感知”？

## Design Gate 决策字段

回答完 5 问还不够；涉及上述触发面的 feature 在 Design Gate 记录中产出：

```yaml
in_context_observability:
  primary_surface: "<第一现场入口>"
  why_not_dashboard_only: "<为什么单纯 dashboard 不够>"
  deep_dive_surface: "<事后审计 / 批量诊断 / 跨周期趋势；无则写 none>"
  noise_dedup_policy: "<同类事件如何聚合、折叠或隐藏>"
```

## 噪音约束

in-context 通知只用于**影响当前行动 / 需要立即感知**的事件，否则会退化成报警器：

- 重复失败必须 dedup / 聚合（同一 reason + tool + agent 的短窗口重复只发一条）；
- 同类消息提供折叠 / 隐藏类似消息的入口；
- 非阻塞状态漂移走实体状态（状态标签、badge、Needs Me），不要每次刷新都发系统消息。

## 三层模型（参考）

| 层 | 优先级 | 形态 | 触发条件 |
|---|---|---|---|
| **L1 现场（in-context）** | P0 | thread 内系统消息 / rich block，带 reason 与快捷动作 | 影响当前行动的失败 / 状态变化 |
| **L2 实体（entity self）** | P0 | agent / turn / item 状态标签、Needs Me、hover 详情 | 持续状态（健康度、等待、重试次数） |
| **L3 深挖（dashboard）** | P2 | Hub observability / trace / logs | 事后审计、跨周期趋势、批量诊断 |

L1 + L2 是日常感知的硬要求；L3 给愿意深挖的人，不能抢日常注意力。

## 反模式

- 把所有失败塞进 stats card，等用户主动切 tab 才看到；
- 出问题的现场没有任何提示，只在 dashboard 数字 +1；
- 每次失败都发 in-context 消息，没有 dedup / 聚合；
- Primary surface 写 dashboard，或“以后再做 in-context，先做 dashboard”；
- 把纯内部指标变化包装成用户需要注意的事件。
