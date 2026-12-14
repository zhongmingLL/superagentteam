---
name: superagentteam-writing-skills
description: 创建或修改 SuperAgentTeam skill / MCP tool description 的元技能，含价值门禁、结构、发布检查；输出 SKILL.md + manifest 条目。
triggers: ["写 skill", "新 skill", "修改 skill", "SKILL.md", "manifest.yaml skill", "MCP description", "tool description"]
---

# Writing Skills — Skill 与 MCP 元技能

## 铁律：软硬同重

**MS-SKILL-1：** 改 SOP / skill / gate / harness 自身时，必须有非作者 reviewer
覆盖最终实质内容；skill 与 MCP 的质量等于代码质量，不把 skill 当普通文档。

**Skill 和 MCP 的质量 = 代码的质量。** 写得烂的 skill / MCP description → agent
选错工具 → 用户体验差。写 skill = 为未来的 agent 写路标；写 MCP description =
为模型写路由信号。两者都不是日记。

## 价值门禁：别教聪明 agent 写 for 循环

写 skill 前先判定：它是不是在给聪明 agent 复述训练集里已经很强的通用知识？

> 好 skill 不是教聪明 agent 写 for 循环；好 skill 是把领域 know-how、历史坑、
> 证据标准、行为刹车放到 agent 会自然经过的位置。

必须至少命中一项，否则不要写成 skill：

| 价值来源 | 适合写什么 | 不要写什么 |
|---|---|---|
| **领域 know-how** | 项目 / 行业 / 供应商特有规则、版本坑、真相源路径 | React / pytest / for-loop 这类通用教程 |
| **历史坑** | 真实踩过的错误、rationalization、反例库 | 作者想象的最佳实践 |
| **证据标准** | 要读哪些源、怎样证明完成、何时升级 | “要认真”“要高质量” |
| **行为刹车** | 模型会但压力下会跳过的动作，如 TDD、查证、review、球权 | 模型本来稳定会做的步骤 |
| **认知路径** | 让 agent 想到该用的工具 / MCP / 真相源 | 把现成 docs 复制进上下文 |

### 载体与寿命自问

1. **这条信息忘了以后，必须每轮付代价，还是任务出现时按需再读即可？** 跨压缩持续
   约束才进 L0；单轮反射进 staging；runtime 专属执行边界进对应 harness；任务方法
   进 skill；事实契约留 docs/code；可机械判定的交给 test/lint/guard。
2. **价值缺口来自哪里，产物在做什么？** 区分私有 / 项目知识、公开但新近知识、持续
   变化的外部事实、模型行为缺口；再区分知识 payload、resolver/probe、治理边界、
   结果 verifier。只会自然过期的 payload / 行为代偿需要 keep/tune/sunset 信号；
   resolver、治理与 verifier 不因模型变强就自动退役。

不要给全部 skill 建 expiry registry 或机械到期日。不确定效用且有明确 consumer 时，
复用 eval 的 keep/tune/sunset 闭环。

## 开工前：先看范本再动手

不要凭空写。先读一个同类型的好例子，理解家里的风格和标准：

| 要写… | 先看… | 为什么好 |
|---|---|---|
| 流程型 skill | `superagentteam-tdd` | 清晰分步流程 + 红绿重构纪律 |
| 调试型 skill | `superagentteam-debugging` | 根因定位方法论 + 假设验证 |
| 门禁型 skill | `superagentteam-quality-gate` | 检查清单 + 硬门禁 + 下一步 |
| MCP tool | 现有同类 tool description | 四项路由契约 + 有证据才写 Gotcha |

## Description 是路由信号，不是摘要

Description 决定 agent“要不要触发”。三层加载：

1. **常驻层**：agent 只看到 `name + description`；
2. **加载层**：判定相关时，SKILL.md 正文才进入上下文；
3. **按需层**：refs / scripts / assets 再按需读取。

**三件套格式（必须）**：`Use when … / Not for … / Output: …`

- 不写流程摘要，否则 agent 走捷径不读正文；
- 反例至少出现两次：description + 正文；
- 行为不得超出 description 承诺的范围；副作用动作必须显式声明。

## Gotchas / Common Mistakes 是最高价值内容

最值钱的常常不是流程描述，而是真实失败史沉淀出的 Common Mistakes / GOTCHA：

- 有已发生的误触发、易混工具或非显然陷阱 → 写；没有真实 failure mode → 不编造；
- 持续迭代：真的踩了新坑再补，不是先写一排想象中的坑；
- 概念边界（容易混的工具 / 概念）有证据就在 description 里写清，没有就不要凑段落。

## Skill 是文件夹，不只是 markdown

用文件系统做 progressive disclosure：模板放 `assets/`、脚本放 `scripts/`、参考放
`refs/`。**150 行是拆分 smell，不是硬限**——超了先问“哪段是按需材料该下沉 refs/”；
核心执行文本完整性优先于行数达标。

## MCP Description 四要素 + 条件 Gotcha

```text
1. 做什么（一句话能力）
2. 什么时候用（触发关键词 / 用户常见表述）
3. 不做什么（排除错误路由 + 和相似 tool 的区别）
4. 产物（调用后会发生什么，含副作用）
5. GOTCHA（仅当存在真实陷阱 / 易混工具时）
```

1–4 是完整路由契约；5 由真实混淆证据触发。缺路由契约不合格，缺一个不存在的
GOTCHA 不算缺陷。完整模板、好/差示例、inputSchema 与错误返回检查见
[`refs/mcp-tool-description-standard.md`](refs/mcp-tool-description-standard.md)。

## SKILL.md 结构模板

```markdown
---
name: skill-name-with-hyphens
description: Use when [...]. Not for [...]. Output: [...].
triggers: ["..."]
---
# Skill Name
## 价值门禁 / Why This Is a Skill
## 核心知识 / Overview
## 流程 / When to Use
## Quick Reference
## Common Mistakes（有真实错误史才写）
## 验证 / Pressure Test
## 和其他 skill 的区别
## 下一步
```

## SAT 发布检查清单

1. **源文件**：`packages/superagentteam-skills/skills/<skill-id>/SKILL.md`（+ 支持文件）；
2. **注册**：`packages/superagentteam-skills/manifest.yaml` 添加条目（`layer` / `sops` /
   `load` / `not_for` / `output` / `next` / `sop_step`）；
3. **SOP 接入**：需要进入 SOP skill 集时，更新 `sop-definitions/*.yaml` 的 stage
   `skills[]`，跑 `npm run gen:sop-definitions`；
4. **验证**：`NODE_ENV=development npm test --workspace @superagentteam/skills`、
   `npm run check:sop-definitions`、`npm run check:doc-index`、`node scripts/check-ts-relative-imports.mjs`；
5. **非作者 review**：fidelity 类改动附源段落对照 + must-survive grep；行为变化做
   dry-run / dogfood；
6. **Commit**：显式 stage 本次 skill / manifest / definition / 文档路径。

## Common Mistakes

| 错误 | 后果 | 修复 |
|---|---|---|
| 凭空写，不看范本 | 风格不一致、质量参差 | 先看范本表里的好例子 |
| Description 含流程摘要 | agent 走捷径不读正文 | 只写 Use / Not for / Output |
| 已有真实陷阱却没写 GOTCHA | agent 反复踩同一个坑 | 把已发生 failure mode 写成可执行边界 |
| 写通用教程 | 浪费 token、锚定到平庸模板 | 只保留领域 know-how / 历史坑 / 证据标准 / 行为刹车 |
| 把 high-risk 行为只写进 prompt | 模型压力下仍会绕过 | 能机械检测就做 hook/runtime guard |
| 没有 RED 场景 | 不知道 skill 防住了什么 | 先看 agent 在无 skill 时怎么失败 |
| 只写 Use when 不写 Not for | 误触发 | 反例写两次：description + 正文 |
| 忘了问“和谁容易混” | agent 选错工具 | 看概念边界；有真实混淆时写 GOTCHA |
| 文件 >150 行就机械拆分 | 核心执行语义被切碎 | 150 行当 smell；只下沉真正按需的重材料 |
| 功能实现产出了 skill 但没加载本 skill | 漏 manifest / 定义 / 检查 | 动了 skill 目录就必须加载本 skill |
| MCP description 缺路由契约 | agent 路由失败 | 用四要素 + 条件 Gotcha 审查 |

## 和其他 Skill 的区别

- `superagentteam-tdd`：写**代码**的测试驱动纪律；writing-skills 是写 **skill/MCP**
  的质量纪律；
- `superagentteam-quality-gate`：**代码**完成后的自检；writing-skills 是 **skill 文件**
  的质量检查；
- self-evolution：从经验中**提炼**知识对象；writing-skills 是把知识对象**写成合格的
  skill**。

## 下一步

完成 skill 后 → skills / manifest / SOP 检查全绿 → 需要时走
`superagentteam-request-review` → `superagentteam-merge-gate`；如带来新功能则
`superagentteam-feat-lifecycle`。
