---
name: superagentteam-acceptance
description: Use during completion to validate an agreed, verifiable result in an isolated acceptance environment. Output is an acceptance record with real entry, commands, revision, result, and gaps.
triggers: ["验收", "acceptance", "真实入口", "隔离验收", "AC 证据"]
---

# Acceptance：在隔离环境验证约定的结果

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`。验收环境、命令、文档同步以项目
profile / 原生规则为准；SAT runtime / Alpha 端口与 SAT feature doc / BACKLOG 规则仅适用于 SAT 仓库
或 profile 明确采用 SAT feature index 的项目。

Acceptance 回答“约定的可验证结果是否真的达成”，不是“代码是否写完”。它属于 development SOP 的 `completion` stage，由 acceptor 唯一 accountable；coder / reviewer 提供实现与 review 证据，但不替代验收。

## 必须做到

- 在隔离验收环境验证：独立 checkout / alpha / 项目 profile / 仓库约定的 acceptance 实例。SAT 项目：runtime `3005/3014` 是保护区，未合入改动使用 feature worktree 的独立端口（如 `3007/3016`），不能冒充开发验收；外部项目使用其自己的 dev / preview / acceptance 实例与命令，不假设 SAT 端口。
- 从真实入口走完整旅程：入口 → 关键操作 → 最终结果 → 返回 / 重进；不用局部按钮点通代替完整结果。
- **前端 / 用户可见 UI：必须端到端体验**——用 Playwright MCP 打开真实页面走关键交互（入口 → 关键操作
  → 结果 → 重进），并**截图或录屏**呈现给 operator；不能只凭代码、单测或局部截图宣称通过。
  MCP 允许根 / 验收 clone 截图落盘路径 / 常见坑见 `superagentteam-playwright`。
- 对照 AC 与原始需求逐条核对；AC 可能写偏，先回读原始诉求。
- 不用生产用户数据做第一次测试；数据、权限、实例隔离服从项目边界。
- 记录可复核证据：命令、cwd、revision、URL / 操作、exit code、输出摘要、未覆盖 gap。
- 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`；没有完成的层级如实说明。

## Acceptance record

```markdown
## Acceptance Record

结果：通过 / 不通过（断点：...）
环境：<alpha / feature worktree / 隔离实例>，cwd=<...>，revision=<...>
原始需求 / AC：<链接或引用>

| AC | 真实入口 / 操作 | 预期 | 实际 | 证据 |
|---|---|---|---|---|
| AC-1 | ... | ... | ... | 命令 / 截图 / 输出 |

Gap：<未验证项、剩余风险、后续 owner>
```

## 结果与处置

- 通过：所有约定 AC 有证据；用户可见 / 愿景变化有独立守护；真相同步到 feature doc / BACKLOG / 报告（`artifacts.model=external|none` 的 opt-out 项目同步到项目原生文档 / issue，不强制 SAT feature doc / BACKLOG）。
- 不通过：列出断点、影响与下一步；不把未达成包装成“小缺口”或下一阶段。
- 验收失败时回 `superagentteam-debugging` / `superagentteam-tdd` 修复，再重新验收。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 用测试通过代替真实验收 | 走真实入口与完整旅程 |
| 用 runtime 页面验收未合入改动 | 用隔离环境与独立端口 |
| 外部项目套用 SAT runtime 端口 / feature doc | 按项目 profile / 原生验收与文档约定 |
| 用生产数据做第一次测试 | 隔离数据 / 测试账号 |
| 只验 AC checkbox | 回读原始需求与真实结果 |
| 没记录命令 / revision / gap | 留可复核 acceptance record |
| 验收失败仍 close | 修完再验收 |

## 下一步

验收通过后回 `superagentteam-feat-lifecycle` 做 completion / close gate；失败则带着断点进入修复循环。
