---
name: superagentteam-quality-gate
description: Use before claiming completion or requesting independent review. Output is a spec / vision compliance report backed by risk-matched evidence from commands actually run in this delivery.
triggers: ["开发完了", "准备 review", "自检", "声称完成", "quality gate"]
---

# Quality Gate：完成声明前的自检

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`。验证命令、base 分支、验收实例与
项目门禁以 profile / 项目原生规则为准；本 skill 中的 SAT 命令与端口示例只在 SAT 仓库或 profile
明确指定时使用。外部项目使用 profile `commands.test` / `commands.check` / `commands.build` 与项目
自己的 CI；命令缺失时写 unknown / 问用户，不套用 SAT 脚本。

完成声明前做两件事：对照真实需求自检，并用与风险面匹配的真实命令输出证明声明。

**MS-QUAL-1：** 宣称完成必须有与影响面匹配的验证证据；spec 合规 + 愿景对照；
空测试集合无资格支撑 verdict。

先理解本次答应交付的结果，再选择验证。需求仍是含糊愿望或不可承诺结果时，先澄清，
不自行编 AC；已有清楚约定则沿用。

## 两条铁律

1. **Spec / vision alignment**：AC 可能写偏，先回读原始需求，再逐项验收。
2. **Evidence before claims**：没有本次运行命令、没看到输出，就不能说“通过了”。

> `NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE`

自问：“我是这次真的运行了命令并看到输出，还是只是相信它能工作？”

## 流程

```text
BEFORE 声称完成 / 提 review:

Step 0    愿景核对：原始需求、用户结果、AC 是否覆盖
Step 0.5  交付完整性：完整 feat 还是部分？后续扩展还是重写？
Step 1    找 spec / plan / feature doc / 原始讨论
Step 2    写清完整旅程（入口 → 操作 → 结果 → 返回 / 重进）
Step 2.5  Fallback 层数自检（如新增 ≥3 层）
Step 2.6  架构 / 契约面检查（如触及共享契约）
Step 3    逐项对照 spec、边界与真实接线
Step 4    运行风险匹配的验证命令（本次真实运行）
Step 4.5  Dogfood：用户可见 / runtime 改动真实走一遍
Step 5    完整读输出、exit code、失败数
Step 6    输出 Quality Gate Report + 证据
```

### Step 0.5：交付完整性

- 本次交付的是完整 feat，还是 feat 的一部分？部分交付是否有 operator 明确同意
  分批交付的记录？没有就继续做完。
- 本次产出后续需要“重写”还是“扩展”？重写意味着绕路；只有已标注 Spike 且有
  结论时才允许。

### Step 2.5：Fallback 层数自检

同一文件新增 ≥3 层 fallback，或累计 ≥5 层时，先停下来做坐标系自检：

1. 这个 fix 是在修坐标系，还是在给错误坐标系打补丁？
2. 能否用坐标变换（换一个问题分解方式）消除这些 fallback 层？
3. 每一层 fallback 为什么不能去掉？

层数合理时在报告中说明理由；不合理时重构后再过 gate。

### Step 2.6：架构 / 契约面

触及 API / MCP schema、事件格式、持久化、权限、共享运行时输入时：

- 写明受影响 consumer / owner 与契约边界；
- 确认 design / architecture 文档与实际接线一致；
- targeted 测试覆盖不到跨包合流风险时，升级为 full gate；
- 不把“文件在某个目录”当成风险判断。

### Step 4.5：Dogfood

对用户可见 / runtime 改动，author 必须在请求 review 前实际走一遍完整旅程：

- 从真实入口与真实输入到最终结果，覆盖需要的返回、保存与重进；
- 不能用当前 slice 的局部成功代替原约定；
- 给猫用的功能，由一只猫在真实任务里实际调用一次；人和猫都用的能力，两边各走
  一遍，确认调用同一个底层操作；
- 抓到的 dogfood bug 当轮修，不允许“post-merge 再说”；
- docs-only / 纯重构 / 纯内部基础设施可豁免，但要在 review packet 写豁免理由。

## 风险轴与验证

| 风险轴 | 信号 | 最低动作 |
|---|---|---|
| 行为面 | 用户可见行为、runtime 逻辑、回归 | 可观察 RED + targeted 行为和回归测试 |
| 数据面 | 持久化 / 迁移 / 生产数据边界 | 迁移 up/down + 隔离数据验证 + 独立 review |
| 安全面 | auth、权限、secret、注入、资源边界 | 安全边界测试 + 独立安全 review |
| 契约面 | API / 事件 / schema / 外部依赖 | 受影响 consumer 测试 + 契约 review |
| 不可逆 | 删除、force push、close feature、受保护状态 | 明确授权 + 机器门禁照常 |

常见 SAT 入口（SAT 仓库 / `superagentteam-cli`；外部项目用 profile commands 与项目 CI）：

```bash
NODE_ENV=development npm test --workspace @superagentteam/daemon
NODE_ENV=development npm test --workspace @superagentteam/skills
NODE_ENV=development npm test --workspace @superagentteam/web
npm run check:doc-index
npm run check:sop-definitions
node scripts/check-ts-relative-imports.mjs
node scripts/superagentteam/check-legacy-boundary.mjs
NODE_ENV=development npm run build:offline
NODE_ENV=development ./test.sh
git diff --check
```

外部项目：用 `superagentteam.project.yaml` 的 `commands` 与项目自己的 test / check / build 命令，
不套用 SAT script 路径。

targeted 能覆盖风险时不机械跑全量；targeted 覆盖不了跨包 / 门禁执行链时才跑全量。
命令必须对应当前 claim，不按“写了代码”机械全跑。

## UI / 用户旅程 / 参考对照

用户可见交付要在真实入口走关键交互：入口、组合操作、最终结果、返回 / 重进。
SAT 仓库运行未合入改动时使用当前工位的独立端口，不能拿 runtime 的 `3005/3014` 当开发
证据；外部项目使用其 profile / runbook 的 dev / preview 实例，不假设 SAT 端口。证据同时写清
worktree/cwd 与 URL。视觉证据工作流（适用性判断、落点、
runtime guard）见 [`refs/vision-evidence-workflow.md`](refs/vision-evidence-workflow.md)。

有已接受的设计 / 参考时，把参考与实际页面放在一起看，并实际操作关键状态：

- 截图适合说明外观，不能单独证明保存、返回或恢复；
- 有意偏离参考要说明真实原因；涉及新价值取舍时再找 operator，不要求重复批准
  同一方向。

## Artifact hygiene

仓库根目录媒体 / 设计工件闸门：

```bash
git status --short | rg '^.. [^/]+\.(png|jpe?g|webp|gif|webm|mp4|mov|wav|pdf|pen)$'
# base 取项目 profile 的 vcs.defaultBranch（SAT 仓库 = superagentteam-work；外部项目 = 其默认分支）
git diff --name-only "origin/<default-branch>...HEAD" | \
  rg '^[^/]+\.(png|jpe?g|webp|gif|webm|mp4|mov|wav|pdf|pen)$'
```

有输出 → 先移到临时证据目录或正式归档目录，再继续。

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

### Dogfood
Scope: ✅ 必做 / 🆗 可豁免（理由）
实际路径与结果: ...

### 五轴风险与验证命令（本次真实运行）
风险: behavior=<...> data=<...> security=<...> contract=<...> irreversible=<...>
<targeted command 1> → exit 0 ✅（覆盖 claim: ...）
<targeted command 2> → exit 0 ✅（覆盖 claim: ...）
```

feature close 的 CloseGateReport / unmet AC 三路处置由
`superagentteam-feat-lifecycle` 的 completion 负责（schema 见
[`../superagentteam-feat-lifecycle/refs/close-gate.md`](../superagentteam-feat-lifecycle/refs/close-gate.md)）；
本 skill 只做完成声明前的自检；原问题判断见
[`../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md`](../superagentteam-feat-lifecycle/refs/delivery-intent-judgment.md)。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 只检查 AC，没回读原始需求 | Step 0 先读原始需求，AC 可能不完整 |
| “上次跑测试是通过的” | 证据必须覆盖当前 HEAD 与输入；变了只重跑受影响的检查 |
| “应该没问题” / “probably works” | Run the command. Read the output. |
| 测试通过就声称 phase 完成 | 还要对照 spec 逐项检查 |
| 部分实现就提 review | P1 / P2 遗漏必须当轮补完再提 review |
| 交付半成品让 operator“先看看” | 交付完整 feat，步骤是内部节奏不是交付批次 |
| 产出后续要重写而非扩展 | 如果要重写，说明绕路了（Spike 除外） |
| 用户可见功能没 dogfood 就提 review | author 走完整旅程；局部成功不代替完整结果 |
| 同一文件叠 ≥3 层 fallback 不检查 | 先做坐标系三问，再决定修还是重构 |
| SAT 项目拿 runtime 页面当成当前工位证据 | 写明 cwd + URL；SAT 未合入改动用独立端口，外部项目用其 dev / preview 实例 |
| 只看 spec checkbox 就声称完成 | 核实 `git log` + PR 状态 + 实际 commit |
| 隐藏相关红灯 | 先修相关失败；已证实无关的失败交原 owner 并保留 |
| 截图 / 设计稿掉进仓库根目录 | Artifact hygiene 先拦截，归档后再继续 |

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

Quality Gate 通过后，按风险路由进入 `superagentteam-request-review`（由作者本人开
review packet 给非作者 reviewer）或直接进入 `superagentteam-merge-gate`。Gate 未通过时：P1 补完再过 gate；P2 当轮补完；
相关检查失败先修，已证实无关的失败交原 owner。
