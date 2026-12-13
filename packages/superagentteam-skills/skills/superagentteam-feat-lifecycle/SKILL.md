---
name: superagentteam-feat-lifecycle
description: Use for feature kickoff, Design Gate, phase truth calibration, completion, or closeout. Output is a feature aggregate doc, a BACKLOG row, and synchronized truth from original need through evidence-backed close.
triggers: ["立项", "新 feature", "design gate", "feature 完成", "验收", "close feature"]
---

# Feature Lifecycle：从诉求到可验证的真相同步

**MS-LIFE-1：** 生命周期分段与真相对照：诉求 → 设计 → 实现 → 验收 → 真相同步；Feature vs TD 以 operator 可感知的切分。

Feature 只有在约定的用户可见结果达成时才算完成。代码写完、测试通过、PR 存在都不是完成。

## 1. Kickoff

实现前：

1. 回读原始诉求、已有设计 / 约束 / 相关 feature。
2. 写清用户结果、验收标准（AC）、需求 checklist、不在范围内的内容。
3. 在 `BACKLOG.md` 分配下一个 `Fxxx`，创建 `docs/features/Fxxx-*.md`；本项目的 done 行保留，不按通用 skill 的“删除 done 行”处理。
4. Feature doc 至少包含：frontmatter（`feature_ids` / `related_features` / `status` / `owner` / `source_decision`）、Why、What、范围、AC、AC-E2E、Phases、交付物。

方向、范围或体验不清楚时，先澄清结果再动手；不要用一个方便的局部任务替换不清楚的结果。

## 2. Design Gate

新 feature、UX / 架构方向未定或价值取舍未决时，先给具体方案并拿到决定，再实现。

- 给 concrete proposal、推荐和明确待判断点，不给技术 A/B 题。
- 需要 operator 拍板时用 Decision Packet：价值取舍、影响、不可逆点、默认建议。
- 已确认且在仍覆盖范围内的决定直接复用，不重复索要确认。
- 设计通过前不做实现；设计分支的产品代码改动必须有明确授权与 provenance。

## 3. Phases 与进度

- 大 feature 用明确 Phase 和 close gate；小 feature（1–2 Phase）可以直接做到独立守护 + close。
- 每个 Phase 展示真实进度、用户可见变化、剩余差距和下一步；不用“计划完成度”代替真实变化。
- 阶段成果与方向分叉及时校准；已确认方向内自主推进，不半路问“要不要继续”。
- 允许暂停的正当理由只有两类：解决不了的阻塞（升级 operator / owner）；方向存疑（暂停重估）。

## 4. Quality / Review / Merge

- 行为 / 回归风险按 `superagentteam-tdd`；自检按 `superagentteam-quality-gate`。
- 选中独立 review 时按 `superagentteam-request-review` / `superagentteam-receive-review`；作者不能审自己。
- 进入受保护分支前按 `superagentteam-merge-gate`；merge 是代码集成，不是 feature 完成。

## 5. Acceptance 与 Close

Feature close 前：

1. 每条 AC 有证据与处置；未满足项三选一：当轮补、明确删除、operator 签字。
2. 用户可见或愿景变化的 feature 需要独立愿景守护；acceptor 唯一 accountable，coder / reviewer 提供 acceptance 证据。
3. 在隔离验收环境验证真实入口与约定结果；不用生产用户数据做第一次测试。
4. 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`；没有完成的层级要如实说明。
5. 同步真相：feature doc 状态、`BACKLOG.md`、架构 / 设计文档、交付物索引；`check:doc-index` 通过。
6. 不以 PR merged 代替 close；结果验证通过才 close。

## 6. 真相对照

任何阶段都核对三类真相：

- **诉求真相**：原始需求 / operator 反馈 / 设计决定；
- **实现真相**：代码、测试、命令输出、产物；
- **记录真相**：feature doc、BACKLOG、架构文档、报告。

三者不一致时先修真相源，不用聊天记忆或计划 checkbox 代替。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 没分配 F 号 / 没 feature doc 就实现 | 先建档并加 BACKLOG 行 |
| AC 全绿但原始需求没覆盖 | 回读原始诉求，补 AC |
| 部分实现就 close | 未满足 AC 明确处置；否则继续 |
| 用 PR merged 声称 feature 完成 | merge 后做 acceptance / close |
| 只改代码不同步 feature / BACKLOG 真相 | close 前同步并跑 doc index |
| 小 feature 也拉全员 / 多轮仪式 | 按风险选择 review，小改直接自检 |

## 下一步

Kickoff / Design Gate 之后进入 `superagentteam-writing-plans`；实现阶段按风险用 `superagentteam-worktree` / `superagentteam-tdd`；完成后走 `superagentteam-quality-gate` → review → `superagentteam-merge-gate` → `superagentteam-acceptance`。
