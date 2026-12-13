---
name: superagentteam-receive-review
description: Use when a review verdict or findings arrive. Output is Red-to-Green handling for P1/P2, explicit disposition for P3, and a clean closure under the agreed review mode.
triggers: ["收到 review", "review 反馈", "处理 finding", "receive review"]
---

# Receive Review：把 findings 收成可验证的闭环

收到 review 后先判断模式：iterative（同一 reviewer 覆盖 delta）还是 one-shot（一次 verdict，后续靠作者自检 + merge-gate）。再逐条处理，不把“回复了”当成“解决了”。

**MS-REVIEW-2：** feedback 归属：findings 回提出它的 source；local / cloud 不串线。

## 处理顺序

1. **读原文**：先读 reviewer 的原始需求 / 证据，不只看摘要；有可运行实物就看实物。
2. **定级与立场**：每条 finding 必须有 severity（P1 / P2 blocking，P3 non-blocking）和明确 stance（修 / 不修 + 理由）。“修不修都行”不是 review。
3. **P1 / P2 必须修**：按 `superagentteam-tdd` / `superagentteam-debugging` 保留 RED → GREEN；修复后跑受影响检查，回给 reviewer commit / exact head / 证据。
4. **P3 记录处置**：当轮顺手修、明确记录为后续、或给出不修理由；不静默丢弃。
5. **只复审改动面**：routine fix 或 SHA-only 变化不重新拉整套 review；请提出 finding 的 active source 覆盖改动所在风险面。
6. **Push Back**：不同意 finding 时给证据、适用性论证和替代方案；不靠语气或“我觉得”压回。

## 收口条件

- 所有 P1 / P2 已修复，并由提出 finding 的 active source 覆盖；
- P3 有明确 disposition；
- 验证命令、cwd、commit、结果与 gap 齐备；
- review report 不进被审分支（MS-REVIEW-3）；
- verdict 是最后必达投递，不为出口 ACK 反复复入（MS-REVIEW-4）；
- 共享 login 不 self-approve；非作者 review 与 merge 分离（MS-REVIEW-5）。

## Iterative vs one-shot

- **Iterative**：同一 reviewer 只覆盖 delta；作者修复后用新 head 请求抽查，不重过整轮。
- **One-shot**：reviewer 给一次性 verdict；作者负责后续修复与自检，merge-gate 消费最终证据，不默认再拉一轮。
- 两种模式都要求 exact HEAD 或可机械证明的 continuity；旧 approval 不批准语义 delta。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 只回复“已修”没有 commit / 证据 | 给新 head、命令、输出、gap |
| P2 留到下一 PR | P1 / P2 必须当轮修完并由 active source 覆盖 |
| P3 静默丢弃 | 记录 disposition |
| HEAD 变了却继续用旧 approval | 重新判定 provenance；语义 delta 回 active source |
| 作者自己批自己 / 共享登录代批 | 换非作者，review 与 merge 分离 |
| 把 review 报告 commit 进被审分支 | 用 PR comment / thread 消息 |
| 把“review 通过”当“feature 完成” | merge 后仍需 acceptance / close gate |

## 下一步

P1 / P2 收口、验证齐备后进入 `superagentteam-merge-gate`；feature close 时再进入 `superagentteam-feat-lifecycle` 的 completion / acceptance。
