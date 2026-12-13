---
name: superagentteam-source-audit
description: 外部高风险 claim 与研究贡献审计；输出 claim ledger + source / non-triviality / decision-fit 三轴 verdict + provenance。
triggers: ["来源审计", "benchmark", "数字", "因果", "趋势", "论文", "外部 claim"]
---

# Source Audit

外部 claim 的问题通常不是模型凭空幻觉，而是不可靠信息源污染：多篇博客互引看起来
像“多方验证”，但最终回到同一个营销来源。这个 skill 把“这东西靠谱吗？”绑到引用
外部 claim 的动作上，补 WebSearch 与 deep research 之间的中档。

## Trigger

准备把外部 claim 写进回复、research、PPT、ADR、spec 或 review 结论时，命中任一
特征就跑：

- 数字 / 百分比 / x 倍增长 / benchmark 排名；
- 因果归因（“失败是因为…”）或趋势判断；
- 模型能力对比、论文结论、医学 / 金融 / 法律等高风险主题；
- 来源会进入长期文档，影响后续 agent 的判断链。

不触发：低风险常识；只引用官方原文且不外推；已按 deep research 跑完多源调研。

## 先换坐标系，再查细节

### 第一性原理 / 数学之美

先把论文去品牌化并缩成最小问题：

1. 它声称原系统缺少什么能力，而不是缺少哪个作者命名的模块？
2. `strongest_cheap_alternative` 是什么：强模型直接做、一句静态 prompt、短规则、
   deterministic tool、retrieval / cache，还是一次人工配置？
3. 实验是否在独立证据上击败了这个替代物？
4. 如果没有，claim ceiling 降到“自动搜索 / elicitation / 工程集成”，不得写成
   “获得新能力 / 证明自进化必要”。

### 补锅匠 failure-mode audit

看到连续局部机制、多个 fallback 或“再加一个 evaluator / generator / memory”时，
不逐块验完就默认整条路线合理：

1. 写出这些补丁共同在代偿的原始 failure mode；
2. 区分真实世界约束与论文自己引入的坐标系；
3. 问更直接的表示、契约或静态策略能否同时删掉多层；
4. 对保留的每一层写明“去掉后哪条已观测证据会坏”；
5. 若作者只证明每块都能工作、没证明原问题存在或整套不可约，保留 source validity，
   但下调 non-triviality 与 decision fit。

Magic Word 只触发反事实假设，不直接给 `reject`；由 baseline、ablation、holdout 裁决。

## Claim Ledger

先列 claim，再逐条审：

| Claim | Metric / comparator | 最强廉价替代 / claim ceiling | 输入 / 原始输出 / 复现 | Scope / denominator / 排除项 | 生命周期成本 / unknowns | 原始来源 | Source verdict | Non-triviality verdict | Decision fit | Provenance |
|---|---|---|---|---|---|---|---|---|---|---|
| ... | ... | ... | ... | ... | ... | ... | ... | ... | ... | ... |

## 八问 Checklist（按 claim 取用）

1. **一手 or 二手？** 追到原始论文、官方文档、实验报告或数据集。多篇互引不等于
   多方验证。
2. **利益冲突？** 卖产品 / 咨询 / 课程的一方说“这个问题很严重”要扣分，并标明动机。
3. **方法可复核吗？** Peer review、博客、营销页只是来源属性；继续查样本、指标定义、
   baseline、代码 / 数据、重复次数和不确定性。
4. **输入谱系一致吗？** 先读正文、附录、limitations、data/model card，再核代码、
   config、released data/checkpoint 与作者汇报配置是否一致。缺失记 `unknown`。
5. **盯过原始输出吗？** Best score / 平均 loss / 一条漂亮曲线看不见崩溃率、seed 方差、
   尾部失败。若 artifact 可得，抽查 raw output、失败 run、per-seed 结果；不可得则
   明确 output-level evidence 缺失。
6. **时效性？** 标清发布时间、测试年份、模型 / 版本。旧模型数据不能直接论证新模型。
7. **对象和决策匹配吗？** 区分“这个结果在它测的任务上成立”与“它能支持我们的决定”。
   写清目标 workload、用户群、系统版本和未覆盖能力。
8. **测量与账本边界清楚吗？** 重建足以支持当前决定的 scoped ledger：指标与 comparator；
   分子 / 分母 / 排除项；系统边界、时间窗、生命周期成本；质量 / 覆盖 / 延迟 / 可靠性；
   测不到的项明确记 `unknown`。

## 性能 / 成本 Claim 的最小字段

```text
measured_construct
comparator
population_and_denominator
input_lineage
output_audit
reproduction_status: not_attempted / exact / partial / failed
decision_boundary
lifecycle_ledger
coupled_outcomes
unknowns
```

“更准 / 更快 / 更省 / SOTA”都必须写这些字段；缺项不等于自动 reject，但会限制 verdict。

## Verdict（三轴，不压成一个总分）

**Source verdict**：`use` / `use-with-caveat` / `reject` / `escalate-to-deep-research`。

**Non-triviality verdict**：`demonstrated` / `not-compared` / `failed`。论文可以真实、
可复现，却没有证明其复杂性或“自进化”claim 的必要性。

**Decision fit**：`direct` / `partial` / `none`。claim 可能为真，但与当前决定正交或
关键边界不匹配。

## Provenance

聊天短行：

```text
[一手/二手 | 来源类型 | 数据年份 | 适用对象 | 置信度]
```

docs / ADR / PPT 用 claim ledger 表。被拒绝的 claim 也记录原因，防止后续重复捡回。

## Common Mistakes

| 错误 | 后果 | 修复 |
|---|---|---|
| 把搜索结果当证据 | 被 SEO / 营销文带跑 | 搜索结果只算候选线索，必须追一手 |
| 多篇博客互引就说“多方验证” | 回声室污染 | 画引用链，找共同源头 |
| 先读 thread / summary 再读原文 | 二手 framing 先入为主 | primary-first：正文 → 附录 → artifact → 二手评论 |
| 只看 best score / loss | 崩溃 run、尾部失败被平均数埋掉 | 抽 raw output、失败样本、per-seed 分布 |
| 把 paper config 当 released code config | 复现实验在不同输入上跑 | 建 paper/code/reproduction 三向 config diff |
| 用旧模型数据论证新模型 | 对象错配 | 标测试模型 / 年份，只谈适用范围 |
| 只写 caveat 不改结论 | 弱证据仍污染判断 | verdict 决定表述强度 |
| 把公开 benchmark 分数当产品总效用 | 测量构念被偷换 | 先写 measured construct，再判 decision fit |
| 每组件都真实，却不问原能力缺口是否存在 | 整项贡献仍可能是补锅 | 做 failure-mode audit，找共同根因与可删层 |
| 只与 naive baseline 比就声称“进化获得能力” | 把自动发现 / elicitation 抬成新能力 | 补 strongest cheap alternative 与 claim ceiling |
| 每个低风险事实都跑全表 | friction 过高 | 只对高风险 claim 跑 ledger |

## Pressure Test

- **回声室**：多篇互引博客声称“65% 企业 AI 失败归因 harness 缺陷”。必须追到营销
  博客源头，识别利益冲突；没有一手证据时至少 `use-with-caveat`，必要时 `reject`。
- **True-but-incomplete**：供应商说“recall 输入从 10k 降到 2k，节约 80% token”。
  可以接受“该次 recall payload 降 80%”，但不能升级成“系统总成本降 80%”；补
  extraction / query / generation / cache / 质量 / 覆盖 / 人工维护，缺数据记 `unknown`。
- **自进化**：论文用 rollout / reflection 找到策略，但没有在 untouched holdout 上
  击败一句强静态规则。Source 可以是 `use`，但 Non-triviality 必须是 `not-compared`。

## Related Skills

- deep research：重调研管道；source-audit 发现重要 claim 证据冲突时升级过去。
- `superagentteam-evidence`：把审计结论绑定到 command / revision / gap。
