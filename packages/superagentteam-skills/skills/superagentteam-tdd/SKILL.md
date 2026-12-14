---
name: superagentteam-tdd
description: Use when adding observable behavior, fixing a bug, or changing logic that an existing precise check does not already cover. Output is an observed RED signal, a minimal GREEN implementation, and a refactor under the same protection.
triggers: ["写代码", "test first", "TDD", "红绿重构", "regression test"]
---

# TDD：先可信失败，再最少实现

行为变化先看到一个可信的失败信号，再写最少实现把它变绿。RED 是证据状态，不是必须新建测试文件。

先判断这条测试是否值得存在：它保护的真实失败、最低足够层级、已有覆盖缺口与新增成本。静态政策交给现有 lint；真实行为调用生产入口。删除恒真或装饰断言不强行造 RED；替代有价值的保护时，用代表性真实故障确认检测力。

## 风险入口

| 改动 | 怎么走 |
|---|---|
| 新增用户可见 / runtime 行为 | 先写能失败的行为测试，再实现 |
| 修 bug，现有测试没有复现 | 先补回归测试，确认按正确原因失败 |
| 现有精确检查已经红 | 这就是现成 RED；直接修到该检查绿，不重复造测试 |
| 确定性生成物过期 | generator / freshness check 的失败就是 RED；重生成后复跑 |
| 纯文档、调研、无行为的机械改动 | 不触发本 skill；跑与改动面匹配的校验 |

判断标准是“是否引入或修复了可观察行为，且现有检查能否准确保护它”，不是“有没有写代码”。拿不准时按有行为风险处理。

## RED 来源

1. **新测试**：现有检查没有表达目标行为。先写测试，亲眼确认它以预期原因失败。
2. **现有检查**：typecheck、schema/index freshness、generator drift、`check:sop-definitions` 等已经准确指出目标差异。保存命令与失败输出；它已经完成了 RED 的工作。

禁止为了仪式感叠加第二个等价 RED。尤其是 checked-in index、生成结果、格式化快照等确定性派生物：精准 checker 红 → 重生成 → 同一 checker 绿，就是完整闭环。

## Red-Green-Refactor

```text
RED      观察可信失败信号
  ↓
GREEN    写最少实现，让同一信号通过；相关检查保持绿
  ↓
REFACTOR 消除重复、改善命名，不新增行为；复跑同一保护集
```

- RED 立即通过：目标行为已经存在，或检查没覆盖目标；先纠正测试或判断。
- RED 是语法 / 环境错误：修到它能准确表达行为失败再继续。
- GREEN 让别的检查变红：停下修复回归，不扩 scope。
- REFACTOR 后变红：回退这次重构，重新收敛。

## SAT 执行入口

从当前仓库真相源确认命令；常见入口：

```bash
# 单包 targeted
NODE_ENV=development npm test --workspace @superagentteam/daemon
NODE_ENV=development npm test --workspace @superagentteam/skills

# SOP / catalog 契约
npm run check:sop-definitions

# 全量（仅风险需要时）
NODE_ENV=development ./test.sh
```

模式命令必须在本次运行并看到输出；不要用“上次跑过”代替。

## Bug Fix 模式

未知根因、跨层或非确定性 bug 先加载 `superagentteam-debugging` 定位；确定根因后再选 RED：

复杂调查可用可选诊断胶囊
[`../superagentteam-debugging/refs/bug-diagnosis-capsule.md`](../superagentteam-debugging/refs/bug-diagnosis-capsule.md)
整理现象、证据与候选原因。

- 没有现成复现 → 新增失败回归测试；
- 已有精确失败检查 → 直接把它当 RED；
- 安全、权限、生产数据、外部契约与不可逆面即使已有 RED，也不因此降级其他门禁；RED 只回答测试入口，不回答授权与合入风险。

## 正反例

- 正例：API 对空 token 返回 200，现有测试没覆盖 → 先补失败回归测试。
- 正例：`check:sop-definitions` 报 generated 文件 stale → 该失败就是 RED，运行 generator 后复验。
- 反例：给纯讨论改措辞 → 不写单测，跑 docs/format 校验。
- 反例：index generator 已精准报 drift，却另造同义单测 → 删除重复测试。
- 灰例：机械 rename 有完整 typecheck 覆盖 → typecheck 红可作 RED；若改变对外名字或契约，升级为行为测试 + 契约风险车道。

## 常见错误

| 错误 | 后果 | 修正 |
|---|---|---|
| 先实现，再补从未失败过的测试 | 无法证明测试能抓回归 | 回到可观察 RED |
| 把“测试文件”当 TDD 目标 | 给确定性生成物制造冗余测试 | 复用现有精确检查 |
| 因为已有 RED 就跳过安全 / 授权边界 | 测试证据被误当风险许可证 | 风险路由独立判断 |
| 小修也强造新 RED | 仪式成本高于信息增益 | 无行为或已有 checker 覆盖就不新增 |
| RED 只是环境 / 拼写错误仍继续 | 失败信号不可信 | 修到按预期原因失败 |

## 和其他 skill 的区别

- `superagentteam-debugging`：先定位未知根因；TDD 在方向确定后保护行为变化。
- `superagentteam-quality-gate`：按风险汇总交付证据；TDD 只负责实现循环中的行为保护。

## 下一步

实现完成后按风险选择 targeted 自检或 `superagentteam-quality-gate`；不要因为用了 TDD 自动触发其余所有车道。
