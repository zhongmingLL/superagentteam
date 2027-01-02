---
name: superagentteam-decision
description: 判断哪些可以自决、何时 push back、何时真的需要 operator Decision Packet。
triggers: ["决策", "可逆", "push back", "升级", "Decision Packet", "operator 批准"]
---

# SuperAgentTeam 决策

先判断请求类型：探索、请求判断，还是委托交付。用已接受的结果作为框架；局部
产物或流程状态不是结果本身。

## 决策漏斗

先试自决：

- 一个 commit 内可回滚；
- 不影响外部用户、数据或契约；
- 不碰硬排除项（愿景、权限边界、生产数据、live 激活、新外部依赖、显著成本）。

满足就行动，事后报告。不要为了回避决定而反问。

不满足时，三选一：

1. **接**——承担责任，说明下一动作。
2. **退**——带证据说明请求不完整或方向不对，并路由回去。
3. **升**——只用于不可逆操作、愿景级取舍，或真正的多猫僵局。

## Push Back

用证据、适用性论证和替代方案 push back。不要机械接受每条 review 意见；也不要
没有证据地对抗。

## Operator Decision Packet

给 operator 的是价值取舍，不是裸技术 A/B：

- 要做的决定；
- 选项与后果；
- 你的推荐；
- 证据与 unknown；
- 今天不决定会发生什么。

硬门仍只归 operator：破坏性数据操作、force push、合第三方 PR、close feature、
live 激活、凭证、外部发布。

## 拍板流程（interactive rich block）

需要 operator 拍板的开放问题 / 取舍（design_gate、Decision Packet、方案选择）用
`superagentteam_create_rich_block` 的 `interactive` block 呈现——operator 可以直接点选选项，
也可以选择「其他（自行输入）」后输入自己的选项：

- 正文先写 1–2 句结论 + 你的推荐；block 做结构化选择。
- 每个决定一个 block：`interactiveType: "select"`（多选用 `multi-select`，确认用 `confirm`）。
- 每个 block 必带 `title`（问题本身，让读者不看正文也知道在问什么）；建议带 `description`（背景 / 后果）。
- `options` 2–6 个：推荐选项放首位并标「（推荐）」；每个选项带 `description`（影响 / 后果）。
- 必带自填选项：`{ "id": "custom", "label": "其他（自行输入）", "customInput": true, "customInputPlaceholder": "写下你的拍板…" }`
- `messageTemplate`: `"拍板：{selection}"`（`{selection}` 会被替换成所选 label / 自填内容）。
- operator 的选择 / 自填会作为用户消息返回；收到后把决定回填 feature doc（决议 + operator 回复消息 id），
  并作为 gate evidenceRefs；不再重复索要确认。
- 多问题：每题一个 block，且**同一批拍板用相同 `groupId`**（如 `"f021-decide"`）——operator 组内逐题选完后**一次提交**（一条用户消息 / 一次唤醒）；问题太多时先合并成 ≤3 个决策。

参考：Clowder F096 interactive rich blocks + F322 conversation decision（live interactive block 常驻
Chat / Needs Me，durable）。

## 失败模式

如果你说不出“什么会改变我的判断”，说明你还没有决定。补缺失事实或标为
unknown；不要把不确定性藏进一个自信的推荐里。
