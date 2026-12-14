# Feature Doc 标准模板（SAT）

> 按需参考。仓库最小模板见 `docs/features/TEMPLATE.md`；本文给完整 Feature
> 立项 / 设计 / 验收用的结构。复制到 `docs/features/Fxxx-<slug>.md`，并在
> `BACKLOG.md` 加对应行后再进入实现。

## 模板正文（复制以下内容）

```markdown
---
feature_ids: [Fxxx]
related_features: []
topics: []
doc_kind: spec
status: spec
owner: "<猫猫名>"
created: YYYY-MM-DD
updated: YYYY-MM-DD
source_decision: "operator YYYY-MM-DD: <原话或明确引用>"
---

# Fxxx: <Feature Name>

> **Status**: spec | **Owner**: <猫猫名>

## Why

用价值语言说清要解决什么问题、谁得到什么变化；原始诉求 / operator 反馈如有请引用，
不拿“重构 X”这类技术动作代替愿景。

## Current State / 现状基线

当前真实状态与实测证据（复现步骤、行数、失败案例、用户反馈）。不美化、不写
“感觉乱”；全新能力写 `N/A（无既有基线）`。

## What

本次交付什么；多 Phase 时列出 Phase 边界。说清明确不做什么。

## 范围

- 在范围内：...
- 不在范围内：...

## Acceptance Criteria

每条 AC 都 trace 回 Why 的某个诉求，且非作者可结合真实入口 / 输出 / 实物判断。
重构 / 降复杂度类必须可量（例如指标下降），不是“做了就算”。

- [ ] AC-1: <约定的可验证结果或重要边界>
- [ ] AC-2: ...

## AC-E2E（0021；新 feature 必填）

- B: <planned / actual evidence path | n/a — reason>
- U: <planned / actual evidence path | n/a — reason>
- P: <planned / actual evidence path | n/a — reason>

> B = daemon / worker 控制面；U = Hub 可见可操作的真实浏览器路径；
> P = 真实 provider 链路。n/a 必须有具体 reason，不能省略。

## User Journey

涉及用户可感知变化的 feature 必填；纯后端 / 无用户可感知变化写
`user_journey_exempt: {reason}`。

### Primary Journey: <用户语言命名>

- **Scope unit**: thread | session | feature | workspace
- **Actor**: operator / agent / 新用户
- **Entry**: <用户从哪里进入>
- **Flow**: <入口 → 关键动作 → 可见结果 → 返回 / 重进>
- **Success evidence**: <实际截图 / 录屏 / Playwright / 真实入口路径>
- **Non-goals**: <明确不覆盖什么>

## Phases（多 Phase 时）

| Phase | 范围 | 出口 |
|---|---|---|
| A | ... | ... |

## Dependencies

- **Evolved from**: ...
- **Blocked by**: ...
- **Related**: ...

## Risk

| 风险 | 缓解 |
|---|---|
| ... | ... |

## Open Questions

| # | 问题 | 状态 |
|---|---|---|
| OQ-1 | ... | 未定 / 已定 |

## Decisions

| # | 决策 | 理由 | 日期 |
|---|---|---|---|
| KD-1 | ... | ... | YYYY-MM-DD |

## Links

- 相关 feature / plan / 设计证据 / PR。
```

## 规则

1. **先登记再实现**：分配下一个 `Fxxx`，创建 feature doc 并加 `BACKLOG.md` 行；
   close 时保留 done 行并更新状态（SAT 项目 override，不删除）。
2. **为什么 / 现状 / AC 同源**：Why 是价值语言；现状有实测证据；每条 AC 指回 Why。
   指不回 Why 的 AC 删除或重写；handoff 立项必须重写 Why。
3. **AC 可判断**：写成约定的可验证结果；测试可以证明行为，但体验与取舍要靠真实入口 /
   实物判断，不能用字段齐全或关键词替代。
4. **AC-E2E 不省略**：按 `docs/architecture/0021-e2e-acceptance-standard.md` 填 B/U/P；
   混合 feature 拆开证明，不拿 B 层冒充 U 层或 P 层。
5. **轻量 vs 完整**：小 Feature（1–2 Phase）可省略 Decisions / Links；最低要求是
   frontmatter + Status + Why + What + AC + AC-E2E +（User Journey 或豁免）。
6. **真相同步**：`Status` / Phase / AC 与代码、测试、实际结果一致；完成后跑
   `npm run check:doc-index`（或仓库对应 doc index 检查）。
