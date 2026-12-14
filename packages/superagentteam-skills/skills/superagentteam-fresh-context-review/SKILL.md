---
name: superagentteam-fresh-context-review
description: Use after quality gate and before formal review when a non-trivial diff benefits from a fresh-context scan. Output is a finding list; it is not approval, a verdict, or merge evidence.
triggers: ["fresh context", "pre-review scan", "找新眼看看", "fresh-context"]
---

# Fresh-Context Pre-Review

> **Finding generator, not approval authority.**

## 身份约束

- 只产出 finding list，不产出 `APPROVE` / `BLOCK` / `LGTM` verdict。
- 不是 formal review source；不进入 review provenance / merge evidence。
- 不替代 `superagentteam-request-review` / `superagentteam-receive-review`。
- 不产生 follow-up / TD / debt；author 对 findings 有最终处置权。

## 何时用

| diff 类型 | 建议 |
|---|---|
| 多文件代码改动（≥3 files / ≥50 行） | 推荐 |
| 跨包 / 共享底座 / stateful 对象 | 推荐 |
| 状态机 / 生命周期 / 并发边界 | 推荐 |
| 纯文档 / ≤10 行 / typo | 跳过 |
| 紧急 hotfix | 跳过（时间约束优先） |

决策权在 author：表是建议，不是硬规则。

## 流程

1. `superagentteam-quality-gate` 已通过。
2. Author 判断是否需要 fresh-context；需要则找一只没参与开发的猫（跨 family 盲点正交性更高），或 author 开一个全新 session。
3. Fresh-context agent 读 diff + spec / plan，逐文件扫描：
   - correctness（逻辑、边界）
   - spec-mismatch（实现与 AC 不一致）
   - missing-test（改了行为但没改测试）
   - security（输入验证、权限）
   - performance（N+1、无谓序列化）
   - naming（与 spec 术语不一致）
4. Fresh-context agent 只给 finding list，带签名、category、severity，不给 verdict。
5. Author 逐条审视：有效 → 修复并标注 commit；无效 → 标注 dismissed + 理由。把摘要附到 formal review packet。

## Finding list 格式

```markdown
## Fresh-Context Findings

Agent: {签名}
SHA: {HEAD short sha}
Scope: {N} files, {M} lines changed

| # | File | Line | Category | Finding | Severity |
|---|------|------|----------|---------|----------|
| FC-1 | src/foo.ts | 42 | correctness | 边界条件未处理：n < 0 返回 undefined | P2 |
| FC-2 | test/baz.test.ts | — | missing-test | 新增 processItem() 但无 error path 测试 | P2 |

Total: {X} findings ({Y} P1, {Z} P2, {W} P3)

*Finding generator only — not an approval authority.*
```

Category：`correctness` / `performance` / `naming` / `style` / `security` / `spec-mismatch` / `missing-test` / `doc`。
Severity：P1 运行时错误 / 数据丢失 / 安全；P2 逻辑不完整 / 缺测试 / spec 不一致；P3 命名 / 风格 / 文档。

## 和 formal review 的关系

| 维度 | Fresh-context | Formal review |
|---|---|---|
| 角色 | Finding generator | Approval authority |
| 产出 | Finding list | verdict（approve / changes_requested / commented） |
| 是否进 merge evidence | 否 | 是 |
| 触发 | author 主动 | risk routing 选择 review |

Reviewer 仍独立判断，fresh-context findings 只是参考，不是替代。

## 常见错误

| 错误 | 正确 |
|---|---|
| 把 fresh-context 当正式 review，跳过 request-review | 它只是预扫，formal review 仍要走 |
| fresh-context agent 给 APPROVE / BLOCK | 只给 finding list |
| reviewer 因“已看过”简化 review | reviewer 独立判断 |
| 所有 PR 都跑 fresh-context | 按触发表判断，trivial 跳过 |
| findings 产生 follow-up / TD / debt | author 有最终处置权，dismissed = closed |
| 把 scan 记入 review provenance | 不记入——它不是 review source |

## 下一步

处理完 findings → `superagentteam-request-review`；在 review packet
（[`../superagentteam-request-review/refs/review-request-template.md`](../superagentteam-request-review/refs/review-request-template.md)）
里附 finding 摘要。
