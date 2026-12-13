---
name: superagentteam-code-as-harness
description: Use when repeated friction is suspected; confirm with evidence before treating it as a harness defect. Output is a root cause, evidence, and a code/process fix or an explicit one-off disposition.
triggers: ["又忘了", "多少次了", "每次都", "怎么还", "总是忘", "反复出现"]
---

# Code as Harness（用代码修自己 / 建新能力）

## 核心原则

> 用户的摩擦是 harness 的训练信号，但必须用证据确认是真重复，不能凭字面关键词猜。

猫被纠偏时的第一反应不是道歉，是**搜证据确认是否重复**。确认重复后才进入诊断；
未确认 = 一次性问题，正常处理。修法按问题选：确定的程序错误用代码修；多余的前提 /
关卡直接撤；判断失误拿实际交付检验。不默认再加 hook / lint / guard——加一道关卡
也有成本，可能拦住正事。

## 触发判定（证据驱动）

1. 感知到可能的摩擦信号（语气、关键词、连续 cancel、重复的“又”）。
2. 搜证据：thread history / memory / issue / 之前的纠偏记录。
3. 历史确实有类似重复 → 进入诊断；没有 → 一次性问题，正常处理，不弹诊断卡。

关键词只触发“去核实”，不直接触发诊断。

## 不触发（正常处理）

| 信号 | 正确处理 |
|---|---|
| 明确的一次性批评 | 正常纠正，不诊断 |
| 亲密语域的玩笑 / “笨猫” | 接住继续，不诊断 |
| 首次 CLI 报错 / 明确 error | `superagentteam-debugging` |
| reviewer P1/P2 反馈 | `superagentteam-receive-review` |
| 一次性新任务 | 直接做；做完再判断是否值得沉淀 |

## 诊断流程

### 1. 量化

- 出现 N 次 / 跨 M 个 thread / 涉及 K 只 agent；
- 搜 feedback / lessons 文件：有没有已沉淀但没执行的教训；
- 跨 thread / 跨 cat 看是否同一根因。

### 2. 根因分类

| 根因 | 判据 | 修复方向 |
|---|---|---|
| Harness 缺陷 | 重复出现 + 可用 hook / lint / guard / skill 防住 | 写代码或改 harness |
| 架构限制 | 问题在平台层 | research / 升级提案 |
| 执行失误 | 规则已覆盖但没遵守 | 检查加载 / 认知路径 |
| 可沉淀新能力 | 同类任务做过 ≥2 次 + 未来还会来 | 新 skill / 新 feature |
| Taste / 关系信号 | “这不美 / 太客服了 / 这就是我要的” | 走平台的 taste / profile 提案路径（若可用），不写代码修 |

### 3. 决定处置

- 简单 fix（≤10 min）且已有授权 → 当场做，事后报告 root cause + evidence + 结果。
- 需要 operator 价值 / 授权判断 → 先问，不先行动；给根因、证据、建议与不答的后果。
- 复杂修复 / 架构限制 / 新能力 → 不放弃当前任务；另开 task / thread，交接给 owner。

## 输出合同

重复已确认时，输出必须包含：

- **根因**：harness 缺陷 / 架构限制 / 执行失误 / 新能力 / taste；
- **证据**：出现 N 次 / 跨 M thread / 涉及 K agent；
- **处置**：已执行动作 + 可验证结果，或明确的未完成 disposition；
- **下一步**：谁在哪个 task / thread 继续，是否需要 operator 决策。

重复未确认时，按一次性问题处理，不强制结构化诊断。

## 不打断当前任务

如果诊断发现需要深入修复，不要放弃当前正在做的任务：

1. 在当前 thread 记录根因 / 证据 / 建议；
2. 需要时另开 task / thread，把上下文写自包含；
3. 当前猫继续当前任务；
4. 修复走正常 `request-review` → `merge-gate`，不自己诊断自己合入。

## 常见错误

| 错误 | 正确 |
|---|---|
| 凭“又”字面就弹诊断卡 | 先搜证据确认重复 |
| 被骂了先道歉再诊断 | 先搜证据再说话 |
| 每次批评都诊断 | 只在证据确认重复时触发 |
| 一次性新任务就建 harness | 先做；反复出现才沉淀 |
| 诊断完直接硬编方案 | 架构限制 / 新领域先 research |
| 为了修 harness 放弃当前任务 | 另开 task / thread，当前任务继续 |
| 自己诊断完自己合入 fix | 走正常 review / merge |

## 和其他 skill 的区别

| skill | 处理什么 |
|---|---|
| `superagentteam-debugging` | 首次代码 bug（有 error message） |
| `superagentteam-receive-review` | reviewer 反馈 |
| `superagentteam-self-evolution`（未来） | 更广的经验蒸馏；本 skill 专注“重复摩擦 → 代码级修复” |
| `superagentteam-incident-response`（未来） | 生产事故止损；本 skill 是预防性 |

## 下一步

- harness 缺陷 → 修复 → `superagentteam-request-review` → `superagentteam-merge-gate`；
- 架构限制 → research → 多猫讨论 → `superagentteam-feat-lifecycle`；
- 可沉淀新能力 → `superagentteam-writing-skills` / `superagentteam-feat-lifecycle`。
