---
name: superagentteam-receive-review
description: Use when a review verdict or findings arrive. Output is Red-to-Green handling for P1/P2, failure-mode audit for repeated findings, explicit disposition for P3, and a clean closure under the agreed review mode.
triggers: ["收到 review", "review 反馈", "处理 finding", "receive review"]
---

# Receive Review：把 findings 收成可验证的闭环

收到 review 后先判断模式：iterative（同一 reviewer 覆盖 delta）还是 one-shot
（一次 verdict，后续靠作者自检 + merge-gate）。再逐条处理，不把“回复了”当成
“解决了”。回读原问题与判断偏差的方法见
[`../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md`](../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md)。

**MS-REVIEW-2：** feedback 归属：findings 回提出它的 source；local / cloud 不串线。

## 两类反馈，处理方式不同

| 类型 | 特征 | 处理 |
|---|---|---|
| 代码级 | bug / edge case / 性能 / 命名 | VERIFY → failure-mode sweep → Red→Green |
| 愿景级 | “这不是 operator 要的” / 缺关键路径 / UI 不可用 | 回读原始需求；明确实现偏差直接修，新的价值取舍才升级 operator |

先对照原始需求判断偏差。实现遗漏与设计取舍分开处理，不把“愿景级”标签当成
重复索要既有授权的理由。

## 处理顺序

1. **读原文**：先读 reviewer 的原始需求 / 证据，不只看摘要；有可运行实物就看实物。
2. **定级与立场**：每条 finding 必须有 severity（P1 / P2 blocking，P3
   non-blocking）和明确 stance（修 / 不修 + 理由）。“修不修都行”不是 review。
3. **VERIFY 三关**：
   - **Spec Gate**：这条意见和现有 AC / 需求冲突吗？冲突 → push back，附 AC 原文。
   - **Mechanism Gate**：reviewer 说的失败路径 / 证据是什么？有可复核的失败用例或
     静态失败路径才继续；只有“不优雅 / 理论上不安全”就当假设，要求证据。
   - **Feature Gate**：按建议改完后，核心用户路径还活着吗？改完跑一遍最关键路径，
     不是只跑测试；功能死了 → 回滚，review 建议作废。
4. **Failure-mode sweep**：通过验证的 P1/P2 里，有没有 ≥2 个属于同一类 failure
   mode（边界遗漏、null、错误处理不一致、状态转换缺路径、类型假设不安全…）？
   有 → 先抽象不变量、扫本 PR 同型位置、加防护，再修；R2+ 同型 finding 强制 audit。
5. **FIX**：P1/P2 按 `superagentteam-tdd` / `superagentteam-debugging` 保留
   RED → GREEN；修复后跑受影响检查，回给 reviewer commit / exact head / 证据。
6. **CLOSE**：按 engagement mode 收口；P3 记录 disposition，不静默丢弃。

## Push Back 标准

以下情况必须用技术论证 push back，不靠语气或“我觉得”压回：

- 建议会破坏现有功能；
- reviewer 缺少完整上下文；
- 违反 YAGNI（过度设计）；
- 与架构决策 / operator 要求冲突；
- 建议会让实现更偏离 operator 原始需求。

如果 push back 后发现作者错了：陈述事实然后继续，不长篇道歉。

## 修复与验证

- 先看已有检查能否准确复现已核实的问题：有则运行并保存 RED；没有且存在行为 /
  回归风险，则先补回归测试。命名、文档等反馈按实际影响使用类型、引用或文档检查。
- 修复后复验同一信号与受影响路径；按一组实际改动安排回归，不为每条 finding
  重跑整个套件。
- 无法稳定自动化复现时，提供可复核的手工步骤、结果和限制，不跳过验证结论。
- 需要跨轮 / 跨会话跟进的 P1/P2 finding，优先复用已有任务；没有才用
  `superagentteam_create_task` 建修复任务（`why` 写 finding 摘要与证据），修完用
  `superagentteam_update_task` 标 `done`。
- P3 当场修或明确放下，不新增跟踪债务。

## 修复后确认（按 engagement mode）

- **Iterative**：同一 reviewer 只覆盖 delta；作者修复后用新 head 请求抽查，不重过整轮。
- **One-shot**：reviewer 给一次性 verdict；作者负责后续修复与自检，merge-gate
  消费最终证据，不默认再拉一轮。
- **Cloud findings**：cloud reviewer 没有本地猫可 @——修复 push 新 HEAD 后用
  `npm run cloud-review:trigger -- --pr N` 重触发（新 HEAD 新 round，同 HEAD 已有干净结果
  不重复）；命中 5 轮封板后不再 re-trigger，改回本地有状态 reviewer 做 exact-HEAD final review。
- 两种模式都要求 exact HEAD 或可机械证明的 continuity；旧 approval 不批准语义 delta。
- 修复完成 ≠ 自动可以合入；只有 P1/P2 关闭、P3 有 disposition、验证证据齐备，
  才进入 merge-gate。

## Reviewer 验证 UX / 前端改动（硬规则）

改变真实 UX / 布局 / 浏览器交互时，reviewer 必须实际打开正确环境操作关键路径，
不能只看源码猜画面：

1. 打开浏览器访问对应页面；
2. 按 AC 或 bug 复现步骤实际操作；
3. 按待判断的风险选截图 / 录屏 / DOM assertion；外观需要看画面时采图；
4. 与设计稿有出入就标注差异。

浏览器暂不可用时写清真实缺口，不假报操作通过。未合入改动的验证使用当前工位 / 项目约定的隔离实例；
SAT 项目不能拿 runtime `3005/3014` 冒充，外部项目按其 profile / runbook 的 dev / preview 实例。

## TAKEOVER 降级（同线程）

reviewer 在 review 过程中发现 author 触发以下任一条件，可显式宣布 TAKEOVER：

- 连续 3 轮无有效证据增量；
- 连续 2 次假绿（声明 fixed 但复验失败）；
- reviewer 被迫对同一验收点重复验证 2 次。

触发后：在 thread 显式宣布 TAKEOVER → 原 author 停止试错 → 由 reviewer 或
另一只猫接手修复。接管猫不得自审，需由另一只猫 review。

## 收口条件

- 所有 P1 / P2 已修复，并由提出 finding 的 active source 覆盖；
- P3 有明确 disposition；
- 验证命令、cwd、commit、结果与 gap 齐备；
- review report 不进被审分支（MS-REVIEW-3）；
- verdict 是最后必达投递，不为出口 ACK 反复复入（MS-REVIEW-4）；
- 共享 login 不 self-approve；非作者 review 与 merge 分离（MS-REVIEW-5）。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 边读边改，没读完 | 读完整反馈，分类后再动手 |
| 不清楚的前提直接猜着改 | 暂停依赖该前提的修改；独立、已核实部分继续 |
| 没有可信失败证据就宣称修复 | 新测试或已有精准检查提供 RED，再验证 GREEN |
| 修完自判“对了”直接合入 | 按 engagement 与 active source 满足审查覆盖 |
| 未核实就全盘接受或为了争论而反对 | 以证据形成判断；核实后零分歧合法 |
| 用点 patch 掩盖设计 / 需求偏差 | 回读原意；明确遗漏直接修，新取舍才升级 operator |
| cloud 修复不核对对应来源 | 沿 cloud 路径闭环；local finding 回 local |
| 前端改动只看代码不开浏览器 | 涉及 UX 必须打开浏览器实操验证 |
| 只修 reviewer 指的那一个点（补锅匠） | 先判 failure mode 是否同类，是则 audit 本 PR diff 全扫再修 |
| 同型 finding 多轮出现仍只做点修 | 查共同机制与修复是否落地；契约缺口回 plan 层补清 |
| 把“review 通过”当“feature 完成” | merge 后仍需 acceptance / close gate |

## 下一步

P1 / P2 收口、验证齐备后进入 `superagentteam-merge-gate`；feature close 时再
进入 `superagentteam-feat-lifecycle` 的 completion / acceptance。
