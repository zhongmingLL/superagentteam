---
name: superagentteam-quality-gate
description: Use before claiming completion or requesting independent review. Output is a spec / vision compliance report backed by risk-matched evidence from commands actually run in this delivery.
triggers: ["开发完了", "准备 review", "自检", "声称完成", "quality gate"]
---

# Quality Gate：完成声明前的自检

完成声明前做两件事：对照真实需求自检，并用与风险面匹配的真实命令输出证明声明。

**MS-QUAL-1：** 宣称完成必须有与影响面匹配的验证证据；spec 合规 + 愿景对照；空测试集合无资格支撑 verdict。

先理解本次答应交付的结果，再选择验证。需求仍是含糊愿望或不可承诺结果时，先澄清，不自行编 AC；已有清楚约定则沿用。

## 两条铁律

1. **Spec / vision alignment**：AC 可能写偏，先回读原始需求，再逐项验收。
2. **Evidence before claims**：没有本次运行命令、没看到输出，就不能说“通过了”。

> `NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE`

自问：“我是这次真的运行了命令并看到输出，还是只是相信它能工作？”

## 流程

```text
BEFORE 声称完成 / 提 review:

Step 0  愿景核对：原始需求、用户结果、AC 是否覆盖
Step 1  找 spec / plan / feature doc / 原始讨论
Step 2  写清完整旅程（入口 → 操作 → 结果 → 返回 / 重进）
Step 3  逐项对照 spec、边界与真实接线
Step 4  运行风险匹配的验证命令（本次真实运行）
Step 5  完整读输出、exit code、失败数
Step 6  输出 Quality Gate Report + 证据
```

## 风险轴与验证

| 风险轴 | 信号 | 最低动作 |
|---|---|---|
| 行为面 | 用户可见行为、runtime 逻辑、回归 | 可观察 RED + targeted 行为和回归测试 |
| 数据面 | 持久化 / 迁移 / 生产数据边界 | 迁移 up/down + 隔离数据验证 + 独立 review |
| 安全面 | auth、权限、secret、注入、资源边界 | 安全边界测试 + 独立安全 review |
| 契约面 | API / 事件 / schema / 外部依赖 | 受影响 consumer 测试 + 契约 review |
| 不可逆 | 删除、force push、close feature、受保护状态 | 明确授权 + 机器门禁照常 |

常见 SAT 入口：

```bash
NODE_ENV=development npm test --workspace @superagentteam/daemon
NODE_ENV=development npm test --workspace @superagentteam/skills
NODE_ENV=development npm test --workspace @superagentteam/web
npm run check:sop-definitions
npm run check:doc-index
node scripts/check-ts-relative-imports.mjs
node scripts/check-legacy-boundary.mjs
NODE_ENV=development npm run build:offline
NODE_ENV=development ./test.sh
git diff --check
```

targeted 能覆盖风险时不机械跑全量；targeted 覆盖不了跨包 / 门禁执行链时才跑全量。命令必须对应当前 claim，不按“写了代码”机械全跑。

## UI / 用户旅程

用户可见交付要在真实入口走关键交互：入口、组合操作、最终结果、返回 / 重进。运行未合入改动时使用当前工位的独立端口，不能拿 runtime 的 `3005/3014` 当开发证据。证据同时写清 worktree/cwd 与 URL。

## 报告模板

```markdown
## Quality Gate Report

完整旅程：走通 / 没走通（断点：...）/ 不适用（本次交付与验证方式：...）
Spec: <feature doc / plan>
原始需求: <thread / discussion / issue>
检查时间: <YYYY-MM-DD HH:MM>

### 愿景覆盖
| # | operator 原始需求 | AC 覆盖？ | 实现？ |
|---|---|---|---|
| 1 | "我要 XXX" | AC#3 | ✅ |

### 旅程与支撑检查
| 旅程环节 | 要求 / 关键边界 | 状态 | 代码位置 | 验证证据 |
|---|---|---|---|---|
| XXX | XXX | ✅ | file.ts:L10 | test / 实际操作 |

### 五轴风险与验证命令（本次真实运行）
风险: behavior=<...> data=<...> security=<...> contract=<...> irreversible=<...>
<targeted command 1> → exit 0 ✅（覆盖 claim: ...）
<targeted command 2> → exit 0 ✅（覆盖 claim: ...）
```

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 只检查 AC，没回读原始需求 | Step 0 先读原始需求，AC 可能不完整 |
| “上次跑测试是通过的” | 证据必须覆盖当前 HEAD 与输入；变了只重跑受影响的检查 |
| “应该没问题” / “probably works” | Run the command. Read the output. |
| 测试通过就声称 phase 完成 | 还要对照 spec 逐项检查 |
| 部分实现就提 review | P1 / P2 遗漏必须当轮补完再提 review |
| 拿 runtime 页面当成当前工位证据 | 写明 cwd + URL；未合入改动用独立端口 |
| 只看 spec checkbox 就声称完成 | 核实 `git log` + PR 状态 + 实际 commit |
| 隐去相关红灯 | 先修相关失败；已证实无关的失败交原 owner 并保留 |

## Red flags — 立刻停止

- 用 “should”、“probably”、“seems to”；
- 表达满足感（“好了”“完成”）时还没运行命令；
- 信任 subagent / 队友的 “success” 而没有独立验证；
- 把 plan、无关 passing test 或部分绿当成 proof。

## 和其他 skill 的区别

- `superagentteam-merge-gate`：合入前的验证裁量与 review 放行；
- `superagentteam-receive-review`：收到 review 之后的 Red→Green 与收口；
- 本 skill：作者完成声明前的自检。

## 下一步

Quality Gate 通过后，按风险路由进入 `superagentteam-request-review` 或直接进入 `superagentteam-merge-gate`。Gate 未通过时：P1 补完再过 gate；P2 当轮补完；相关检查失败先修，已证实无关的失败交原 owner。
