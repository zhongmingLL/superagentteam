---
name: superagentteam-merge-gate
description: Use when a change is ready to enter a protected branch. Output is a risk-matched merge-owner runbook with review / verification evidence, operator hard gates, and the actual merge result.
triggers: ["合入", "merge", "准备 merge", "merge gate", "PR 合入"]
---

# Merge Gate：合入前的证据与授权

合入不是“PR 开了就合”，也不是“review 说了 approve 就合”。先确认五条同时成立：

1. PR / 变更说明写清五轴风险（行为 / 数据 / 安全 / 契约 / 不可逆），以及所选的验证和 review 来源。
2. 产品快车道有作者自检；否则至少有一个非作者独立 review verdict 覆盖本次变更。
3. 所有 P1 / P2 已修复，并由提出 finding 的 active source 覆盖。
4. Feature / BACKLOG 真相不过度声称；变更集与实际文件、声明的结果一致。
5. 验证与影响面匹配。纯文档做文档检查；窄改跑受影响检查；targeted 覆盖不了跨包 / 门禁链风险时才跑全量。

## 分支与检查

- Feature 分支 target `superagentteam-work`；合入 `main` 是单独 release PR。
- 受保护分支的必过检查以仓库真相源为准（当前 `changes` / `tests` / `verify` /
  `e2e-browser` / `mcp-conformance` / `supply-chain` / `build-check-test`）；
  `gh pr checks <n>` 必须全绿。
- 不 force push、不改写 `main` / `superagentteam-work`、不绕过 hooks。
- docs 变更可在可逆且保护规则允许时走短 PR / direct docs lane；不因此放宽
  安全、身份、review、不可逆边界。

## Review provenance（exact HEAD）

合入前必须能回答：**谁、对哪个 exact HEAD、给了什么 verdict、哪些 P1/P2 已关闭。**

在 PR body 或 thread 消息里保留这份轻量记录（不新增运行时字段）：

| 字段 | 内容 |
|---|---|
| `reviewer` | 非作者 catId / 外部 review source |
| `reviewedHead` | review 覆盖的完整 SHA |
| `verdict` | `approved` / `changes_requested` / `commented` |
| `findings` | P1/P2/P3 + disposition |
| `acceptedSourceRef` | feature doc 路径或 `threadId#messageId` |
| `acceptedRevision` | feature doc 最后内容变更 SHA / 不可变 messageId |
| `headChangeCause` | `review-fix` / `ci-fix` / `rebase` / `merge` / `format` / `pr-meta` |

判定规则：

- `reviewedHead === currentHead` → 直接覆盖。
- HEAD 变了不等于自动 re-review。先看 `git diff --name-only reviewedHead..HEAD`
  与 `git diff --stat`：
  - 只动了生成物 / 格式化 / 机械 rebase / merge base，且能证明 reviewed 内容
    语义未变 → 记录 `continuity`（reviewedHead → currentHead）后继续。
  - 代码 / 测试 / 配置 / 接口等语义 delta → 回原 active reviewer 覆盖真实
    delta；只有新内容才需要重新判断，不为纯 SHA 变化重开整轮。
  - 只是 PR body / comment / label 变化 → 不影响 review 覆盖。
- 旧 approval 不批准新的实质 HEAD；cloud finding 修复回 cloud，local finding
  修复回 local，不串线。

## Evidence validation（E1–E5）

在 `gh pr merge` 之前逐项核对；任一适用项不满足 → 停止合入：

| # | 检查 | 失败动作 |
|---|---|---|
| E1 | 当前 HEAD === PR `headRefOid` | 先 push 未推提交 / 重新核对 |
| E2 | review 覆盖当前 HEAD，或有可证明 continuity | 补 continuity 或回 active reviewer |
| E3 | reviewer 非作者；`acceptedSourceRef` / `acceptedRevision` 闭合 | 补 provenance，不猜 |
| E4 | verdict 为 approve；P1/P2 全关闭；P3 有 disposition | 先修 / 补处置 |
| E5 | 风险匹配的验证已真实运行，命令、exit code、覆盖 claim 记录在 PR | 先跑受影响检查 |

## Gate 选择：targeted 默认，full 按影响面

作者有验证裁量，也承担结果责任。默认执行受影响检查 + `git diff --check`：

```bash
# 示例：按改动面选择，不机械全跑
NODE_ENV=development npm test --workspace @superagentteam/daemon
NODE_ENV=development npm test --workspace @superagentteam/skills
NODE_ENV=development npm test --workspace @superagentteam/web
npm run check:doc-index
npm run check:sop-definitions
NODE_ENV=development npm run build:offline
NODE_ENV=development ./test.sh
git diff --check
```

- targeted 能覆盖行为 / 回归 / 契约面时，不跑无关全量。
- 跨包、门禁执行链、共享运行时输入或 targeted 无法覆盖合流风险时，才跑
  `NODE_ENV=development ./test.sh` 或等价 full gate，并说明缺哪项覆盖。
- 相关红灯先修；已证实无关的失败保留原证据并交原 owner，不隐去失败。
- 不用“上次跑过”“别的包过了”或无关 passing test 代替本次证据。

## Root artifact guard

开 PR / merge 前检查仓库根目录是否混入媒体 / 设计工件：

```bash
git status --short | rg '^.. [^/]+\.(png|jpe?g|webp|gif|webm|mp4|mov|wav|pdf|pen)$'
git diff --name-only origin/superagentteam-work...HEAD | \
  rg '^[^/]+\.(png|jpe?g|webp|gif|webm|mp4|mov|wav|pdf|pen)$'
```

有输出 → 先移到临时证据目录或正式归档目录，再继续。

## Feature / BACKLOG truth

合入前：

- 回读 feature doc / BACKLOG 的 Status、Phase、AC 声称，核对本 PR 的代码现实；
  标 ✅ 或打勾的项必须有代码 / 证据支撑，不能把 stub 或“下次一定”写成完成。
- 跑 `npm run check:doc-index`。
- 真相源说谎 → 先修文档再合入；不要带着过度声称进 main。

合入后：

- 只有 Phase / AC / Status 发生真实 delta 时才同步 feature doc / BACKLOG；
  “发生了一次 merge”本身不是 truth delta，不制造空文档 commit。
- 同步后复跑 `npm run check:doc-index`。

## 合入方式（SAT canonical）

```bash
gh pr merge <n> --merge
gh pr view <n> --json state,mergeCommit,baseRefName,headRefOid
```

- 使用 merge commit；不做本地 squash + push + close。
- 退出码不能单独定性：先查 PR `state`。`state=MERGED` 才算合入；非零退出可能
  只是 worktree / 本地分支清理失败，不要盲目重跑 `gh pr merge`。
- 合入后核对 merge commit、目标分支与 CI；`main` ≠ live。
- 触及 runtime 加载面时，分开声明 `main=landed:<sha>` 与 `live=dormant|activated`；
  runtime 重启 / 激活是 operator hard gate，另走授权与 runbook。

## Hotfix

- hotfix / quick fix / minimal fix 必须有非作者 review，不允许 self-merge。
- 合入后两周内做一次 keep / tune / rollback 升级 review；不能把 hotfix 当永久
  方案静默留下。

## Operator 硬门

以下动作必须 operator 明确授权，不由 merge owner 自行放行：

1. 第三方 PR；
2. 不可逆 Git（force push / 改写受保护分支 / 删除仓库状态）；
3. close feature；
4. 圣域 / 生产数据边界；
5. runtime 生命周期（重启 / 激活 / 停服）；
6. 凭证 / secret；
7. 外部发布。

需要 operator 决定时给 Decision Packet：价值取舍、影响、不可逆点、建议与
不答的后果；不给技术 A/B 题。

## 用户可见改动

- 用户可见行为 / 布局 / 交互变化：作者在隔离工位或 alpha 的真实入口走关键
  路径；不能拿 runtime `3005/3014` 冒充未合入改动的证据。
- 报告同时写清 `worktree/cwd` 与目标 URL；两者对不上 = 证据无效。
- 视觉 / 可交互 claim 的 review 证据按风险选择截图、DOM assertion 或
  Playwright 输出，不把“缺截图”转成 operator 的劳动。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 开了 PR 就自动三连（review / gate / 全员） | 先按五轴风险选择验证与 review |
| review approve 旧 HEAD，直接合新 HEAD | 核对 exact HEAD 或 continuity |
| P2 留到下一 PR | P1 / P2 必须当轮关闭 |
| 作者自己 merge 高风险 / hotfix | 非作者 review；merge 与 review 分离 |
| 把 main 合入宣称 live | main / live 分开声明，激活另走授权 |
| 用生产数据做第一次验收 | 隔离验收环境 |
| 本地 squash + push + close | 用 `gh pr merge --merge` |
| 隐藏相关红灯 | 先修相关失败；已证实无关的失败交原 owner 并保留 |
| 把 targeted 分类成功当验证通过 | targeted 只完成分类；按 Still owed 实跑检查 |

## 下一步

合入后在隔离验收环境进入 `superagentteam-acceptance`；feature close 再回
`superagentteam-feat-lifecycle` 的 completion / close gate。
