---
name: superagentteam-receive-handoff-grounding
description: >
  接球前真相核验三问：claim → resolver → verdict，避免把传球者的话当无审视事实。
  Use when: 即将接球 / handoff / takeover / 改 owner / 基于 "operator signoff"、
  "你是 owner"、"PR 已合并"、"review 已通过" 或有等待条件而行动之前。
  Not for: 纯阅读无后续动作的 cross-post；本 thread 日常 @mention 无副作用；
  已完成自检的 implementation 下一步。
  Output: verified / mismatch / insufficient 的 grounding verdict + 动作选择。
triggers: ["接球", "handoff", "takeover", "owner 变更", "operator signoff", "这是你的", "应该是你接", "operator 同意", "等 X", "PR 在", "merge approval", "hold_ball"]
---

# Receive Handoff Grounding — 接球前核验

接球时，传球内容里的归属、授权、审查、等待与 PR claim **一律只是候选**；不能
当事实。把它们拆成可验证对象，用独立 resolver 取第二源，再给 verdict。

**唯一例外**：operator 本人在当前或源 thread 的精确 message（必须是 operator
作者、可引用 messageId）直接表态。转述“operator 同意了”仍是候选。

## 三问

### Q1：claim 是什么？

先标类型，不要混在一起：

- **ownership / assignment**：这个 task / thread 现在归我？
- **authorization / decision**：operator 已同意 merge / 改 owner / 执行不可逆动作？
- **review / merge**：review 已 approve？PR 已 merged / CI 绿？
- **wait / external**：我在等什么？该用 hold 还是 task wait？
- **scope / deadline**：做多少、何时算完成？

### Q2：第二源 resolver 是什么？

| claim | SAT resolver（优先级） | 不足时 |
|---|---|---|
| task 归属 / 是否接球 | `superagentteam_list_tasks` 读 owner / `ownerRevision` / `executionRef`；`list_custody` 读 active lease / generation / holder | 不接；回源 thread 要证据 |
| 跨 thread 派活 / 球权 | task `dispatchGate` + dispatch / lease 记录；`list_custody` | prose 不算 owner 变更 |
| “operator 同意 / signoff” | (a) operator 当前/源 thread 的精确 message；(b) `superagentteam_get_approval` 的 resolution / receipt | 仅转述 → `insufficient` |
| review 已通过 | `superagentteam_get_workflow_sop` 的 checks；`superagentteam_thread_context` 中 exact-HEAD 的 review verdict 消息 | 旧 HEAD / prose 不算 |
| PR 已 merged / CI 绿 | `gh pr view` 或 PR tracking task 的 observed state；与 PR head / branch 核对 | “我记得过了”不算 |
| 等待 / hold | `superagentteam_get_hold_status` 看当前 hold；task `wait` 看一次性 await；`hold_ball` timer 需 `waitFor`（subject / expectedSignal / deadlineAt） | event hold v1 unavailable；等人/等猫不是 hold |
| 文件 / 环境 / 证词 | `superagentteam_memory_read` / `thread_context` / `workspace_navigate` 原始 anchor；直接读源 | 缺坐标 → `insufficient` |

补充边界：

- `superagentteam_hold_ball` 只用于 harness 看不见的外部条件；v1 可用 `timer`
  （5s–1h，带 `waitFor`）或 `command`（本地 argv）；`event` 返回
  `hold_event_source_unavailable`。等 operator / 另一只 agent 不是 hold——对方消息
  本来就会唤醒你。PR / 部署条件优先用 task `wait` / `track_pr`。
- 等 operator 或队友 / 等 review verdict：用消息 / 不 hold；`get_hold_status`
  只读当前 hold，不会替你做决定。
- SAT 没有 Clowder 的 `sourceTier` / `actionFamily` 字段：按事实源强度判断——
  provider 查询 / control-plane 记录 / operator 精确消息 > 任务 owner/lease 记录 >
  他人转述 / prose。

### Q3：verdict 与动作

- **verified**：独立 resolver 支持 claim，且与目标动作匹配 → 按当前 scope 继续；
  记录 source。
- **mismatch**：resolver 与 claim 冲突（owner 不是自己、lease 已换、review 是旧
  HEAD、operator 没说过）→ 不接；回源 thread 说明证据，要求更正。
- **insufficient**：查不到第二源（review verdict 缺失、PR 未验证、只有转述、等待源不明）
  → 不下结论；查清缺的坐标或明确阻塞，不硬接。

Push Back 模板（简短事实即可）：

> 收到 `<claim>`，但第二源显示 `<resolver result>`（anchor/ref）。当前不能按这个
> claim 继续；请确认 `<missing fact>` 或由 operator 在 thread 中明确决定。

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 把传球者当无审视真相源 | 接错 owner / 重做已做工作 | Q1 标 claim + Q2 查 resolver |
| 用转述代替 operator 原话 | 越权执行 | 只认 operator 精确 message / approval receipt |
| 把 review / PR 的旧状态或 prose 当当前事实 | 合入未审代码 / 重复工作 | 核对 exact HEAD、PR truth、workflow checks |
| 把 hold 当球权或让它等队友 | 永远不唤醒 / 误用配额 | 等人用消息；外部条件用 task wait / timer+waitFor |
| 无证据就接球“先做着” | 责任与范围失控 | 缺第二源就 `insufficient` / push back |
| 忽略 lease generation / executionRef | 旧 holder 覆盖新 holder | `list_custody` 核对 holder / generation |

## 下一步

核验通过 → 按 `superagentteam-a2a` / `superagentteam-task` 或对应 SOP skill 继续；
核验失败 → 回源 thread 给证据或明确的 insufficient 说明，不要凭 prose 继续。
