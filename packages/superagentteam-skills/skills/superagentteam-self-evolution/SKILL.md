---
name: superagentteam-self-evolution
description: 复盘已经发生的工作并沉淀改进；不是“我们来进化 X”的产品入口。输出 Scope Guard 记录 / Evolution Proposal / Episode → Method/Skill。
triggers: ["复盘", "scope 漂移", "同类错误", "流程缺口", "沉淀", "self-evolution"]
---

# Self-Evolution — Scope Guard + Process Evolution + Knowledge Evolution

> **MS-SELF-1：** 保留复盘 / 蒸馏 + verdict-driven loop；lessons 走文件源，不写
> eval 账本。自进化是主动伙伴行为：发现问题就护栏，发现规律就改进，发现知识就沉淀。

## 先排除 capability-evolution 产品意图

- 用户问“能进化什么 / 能自进化什么 / 能力进化边界” → `capability-evolution`，
  只解释、不创建 Program。
- 用户说“我们来进化 X”并给出具体对象 → `capability-evolution`，进入 canonical
  Evolution Program。
- 只有复盘**已经发生的工作**、收束 scope、修复重复流程缺口或沉淀知识时，才留在
  本 skill。

分界不看“进化”这个词，看时间方向：**面向未来改变对象**是 Capability Evolution；
**面向过去提炼经验**是 Self-Evolution。

## 三个模式

| 模式 | 方向 | 保护 / 推动什么 | 触发 | 产出物 |
|---|---|---|---|---|
| **A Scope Guard** | 防御 | 当前 feat 验收边界 | 讨论偏离愿景 | Scope Guard 记录 |
| **B Process Evolution** | 防御→改进 | 团队流程持续改进 | 重复犯错 / 流程缺口 | Evolution Proposal |
| **C Knowledge Evolution** | 进攻→成长 | 团队能力边界扩展 | 有价值知识 / 方法 | Episode Card → Method/Skill |

## Mode A：Scope Guard

触发信号（不机械计数；满足 2 个普通信号或 1 个强信号）：

| 信号 | 强度 |
|---|---|
| 新想法不直接服务当前愿景 / AC | 普通 |
| 引入新用户旅程 / 新页面 / 新子系统 | 强 |
| 需要新外部依赖 / API / 数据模型 | 强 |
| “这次怎么验收”说不清 | 强 |

行为：

> operator，先收一下：当前 feat 愿景是 **{愿景}**。刚才提到的 **{新方向}** 更像
> 独立 feat / 下一 phase。要不要拆出去方便验收？

- 同一 phase 最多两次：第一次温柔，第二次明确建议碰头；
- operator 说“不拆” → 复述新验收边界，不再追问；
- 出口：继续 / 拆 feat / parking lot / 碰头。

记录到当前 feature doc / thread 的 Scope Guard 段，不新建平行库。同一 feat ≥3 次
触发 → 强烈建议拆 feat。

## Mode B：Process Evolution

触发（任一）：

1. 同类错误 ≥2 次（搜证据确认，不凭字面）；
2. operator 纠正了可泛化为规则的行为；
3. SOP 执行中发现没有指引；
4. review 指出系统性问题（非个案 bug）。

流程：

1. **先闭环当前任务**：按新裁决修正当前产物，并在当前 scope 扫同类位置；不只修
   被点名的一处；
2. **写提案**：Trigger / Evidence（≥2 源）/ Root Cause / Lever（最小杠杆）/ Verify；
3. **审批**：影响单猫 → 直接提 operator；影响全队 → 先 1 个 sanity check → operator；
4. **落地闭环**：accepted → 必须关联 commit / PR，不能停在“提了”；
5. **30 天验证**：落地 30 天后 replay check——同类错误还出现吗？

最小杠杆排序：复述 scope → 改 memory → 改单 skill → 改 SOP / shared rules →
改 system prompt → 改 L0。证据 ≥2 源；提案要短。

## Mode C：Knowledge Evolution

值得沉淀吗？三问满足 ≥2：

- **复用性**：未来类似场景还会用到吗？
- **非显然性**：不容易从头推导出来吗？
- **衰减性**：不记下来，下次还能想起来吗？

路径：

- **Episode Card**：Task Snapshot / Evidence Map / Decision Timeline /
  Collaboration Pivots / Transferable Method / Non-Transferable Facts /
  Safety Boundary / Distillation Direction；
- **Dual Distillation**：高风险 / 跨领域框架 → Method Card；重复步骤稳定的流程 →
  `superagentteam-writing-skills`；轻量知识点 → memory / lesson；
- **Eval Ledger**：只有平台已有 eval 消费面时才用；没有就记录可验证的使用证据，
  不新建第二套账本。

## 五级知识成熟度（简版）

| Level | 形态 | 晋升条件 |
|---|---|---|
| L0 | Episode | 模板完整，已分离可迁移 / 不可迁移 |
| L1 | Pattern | ≥2 个相似 episode，或人类要求 |
| L2 | Draft | smoke / promotion gate 通过 |
| L3 | Validated | ≥6 uses，≥2 agents，≥80%，无 critical breach |
| L4 | Standard | ≥12 uses，最近 10 次 ≥90%，operator 批准 |

## 共用规则

- **不发明新沉淀库**：路由到现有真相源（Episode / Method / Skill / memory /
  lessons-learned）。
- 知识对象带 `knowledge` frontmatter（若项目使用该契约）。
- 出口闭环：“改 / 沉淀” → 改文件 + commit push；“不改” → 记录已评估不重复提；
  “先记着” → parking lot。
- 不动态把 Use Log 塞进 frontmatter；否则会产生无界漂移。

## Common Mistakes

| 错误 | 正确 |
|---|---|
| 凭感觉提建议 | 证据 ≥2 源 |
| 过度进化，每句话都建议 | 硬护栏；未确认重复按正常任务处理 |
| 只从错误学，不从成功学 | Mode C 也处理高价值方法 |
| 拿“提了提案”逃避当前任务 | 先闭环当前任务，再提改进 |
| 把复盘做成新账本 | 路由到现有真相源 |
| 把 capability-evolution 产品入口混进来 | 面向未来改变对象走它，面向过去复盘走本 skill |

## 和其他 Skill 的区别

- `capability-evolution`：围绕具体能力建 Program；“能进化什么 / 我们来进化 X”走它。
- `collaborative-thinking`：讨论收敛；scope 漂 / 犯错 / 知识沉淀 → 本 skill。
- `debugging`：定位 bug；同类 bug 反复 → Mode B。
- `superagentteam-writing-skills`：写 skill；Mode C 蒸馏出 Skill Draft → 它接手。

## 下一步

三个模式出口都一样：闭环后回到当前工作；需要写 skill 时接
`superagentteam-writing-skills`，需要恢复交付时接 `superagentteam-feat-lifecycle`。
