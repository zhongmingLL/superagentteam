---
name: superagentteam-merge-gate
description: Use when a change is ready to enter a protected branch. Output is a risk-matched merge-owner runbook with review / verification evidence, operator hard gates, and the actual merge result.
triggers: ["合入", "merge", "准备 merge", "merge gate", "PR 合入"]
---

# Merge Gate：合入前的证据与授权

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`：

- 分支 / base / protected / checks / merge command / review authority 以项目 profile 与项目原生规则为准。
- `superagentteam-work` base、SAT 7 项 checks、`gh pr merge --merge`、`cloud-review` workflow、runtime 3005/3014 是 **SAT 仓库默认值**，只在目标项目是 SAT 仓库或 profile / AGENTS 明确指定时使用。
- 外部项目：用 profile `vcs.defaultBranch` / `protectedBranches`、项目原生 CI / PR / review / canonical merge；不要把 SAT 的 base / checks / 分支保护套到外部项目。
- local-only 任务（无 PR / 无远程）：允许本地分支 + local review verdict 覆盖 exact HEAD + 本地 merge，不强制 `gh pr`。

合入不是“PR 开了就合”，也不是“review 说了 approve 就合”。先确认五条同时成立：

1. PR / 变更说明写清五轴风险（行为 / 数据 / 安全 / 契约 / 不可逆），以及所选的验证和 review 来源。
2. 代码 / 第一方执行面改动至少有一个非作者独立 review verdict 覆盖本次变更（本地 F108 verdict，或
   D2=B 下满足条件的 context-blind cloud review，见下文）；docs / 机械 fast lane 按规则并记录理由。
3. 所有 P1 / P2 已修复，并由提出 finding 的 active source 覆盖。
4. Feature / BACKLOG 真相不过度声称；变更集与实际文件、声明的结果一致。
5. 验证与影响面匹配。纯文档做文档检查；窄改跑受影响检查；targeted 覆盖不了跨包 / 门禁链风险时才跑全量。

**MS-MERGE-7：** 动作类型不是选择或叠加理由；按五轴风险分流，不因“开了 PR /
写了代码”自动三连。

## 分支与检查

- Feature 分支 target 项目 profile 的 `vcs.defaultBranch`（SAT 仓库是 `superagentteam-work`；外部项目用其默认分支）；合入 `main` / release 分支按项目规则。
- 受保护分支的必过检查以项目 CI / 分支保护为准。SAT 仓库当前 checks 为 `changes` / `tests` /
  `verify` / `e2e-browser` / `mcp-conformance` / `supply-chain` / `build-check-test`，
  `gh pr checks <n>` 必须全绿；外部项目用其原生 checks。
- 不 force push、不改写受保护分支 / 项目默认分支、不绕过 hooks。
- docs 变更可在可逆且项目保护规则允许时走短 PR / direct docs lane；不因此放宽
  安全、身份、review、不可逆边界。
- 外部项目如果存在原生 PR / CI / review authority（profile `review.mode=external-pr` 或 AGENTS 指定），
  以项目为准；SAT 的 cloud-review workflow 仅当项目确实安装了同 workflow 时使用。

## Review provenance（exact HEAD，MS-MERGE-1/2）

合入前必须能回答：**谁、对哪个 exact HEAD、给了什么 verdict、哪些 P1/P2 已关闭。**

- **MS-MERGE-1：** exact HEAD + review provenance。review 覆盖精确 HEAD；HEAD
  变化只触发 provenance 判定，不自动 re-review。
- **MS-MERGE-2：** continuityProof。作者 delta / base 相关性 / targeted gate
  三者可证明时，机械派生物可桥接；语义 delta 回 active source。

在 PR body 或 thread 消息 / 本地 evidence（local-only）里保留这份轻量记录（不新增运行时字段）：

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

## Evidence validation（E1–E5，MS-MERGE-6）

在 `gh pr merge` 之前逐项核对；任一适用项不满足 → 停止合入：

| # | 检查 | 失败动作 |
|---|---|---|
| E1 | 当前 HEAD === PR `headRefOid`（local-only 时 === 目标分支 HEAD） | 先 push 未推提交 / 重新核对 |
| E2 | review 覆盖当前 HEAD，或有可证明 continuity。cloud review（SAT 项目且安装了 cloud-review workflow 时）：读 PR tracking task 的 `automationState.cloudReview`（或同口径解析 `github-actions[bot]` comment），核对 `headSha === headRefOid`、`coverage === "complete"`、`verdict === "approved"`、`findingCounts.blocking === 0`、`sealed === false`（round < 5），并核对 `commentId` / `commentUrl`（有 `runId` 时一并核对）provenance | 补 continuity / 重新触发 cloud review（`npm run cloud-review:trigger -- --pr N`），或回 active local reviewer |
| E3 | reviewer 非作者；`acceptedSourceRef` / `acceptedRevision` 闭合 | 补 provenance，不猜 |
| E4 | verdict 为 approve；P1/P2 全关闭；P3 有 disposition | 先修 / 补处置 |
| E5 | 风险匹配的验证已真实运行，命令、exit code、覆盖 claim 记录在 PR / thread 消息 / 本地 evidence | 先跑受影响检查 |

## Review 循环纪律（MS-MERGE-3/4/5）

**MS-MERGE-3：Report 载体铁则。** review verdict 之后、merge 之前，不得向被审
分支 commit 任何 review report / handoff 信 / evidence 说明类文档；这类内容
只放 PR comment、thread 消息或 tracking。被审分支 HEAD 只应因代码内容（含
rebase）变化。病灶是 SHA 自噬环：report 进分支 → SHA 变 → 旧 APPROVE 失效 →
re-review → 新 report → SHA 又变。review 请求信在 reviewer 开审前已在 HEAD
内，不受此限。

**MS-MERGE-4：封板协议。** 外部 / cloud review 是无状态抽样信号源，不能把
“0 P1/P2”当成不动点。同一 PR 外部 review 达到 5 轮，或单轮假阳性（stale
重放 / 已修重报）>50% → 处理完当前轮全部 finding 后强制封板：不再 re-trigger
外部 review，交本地有状态 reviewer 对最终 SHA 做 final review（核 pushback
成立性 + 全 diff continuity），放行即 merge。未封板且满足 D2=B 条件时 cloud 结果可作
独立源；命中封板后它不再是终局确权者，必须交本地有状态 reviewer。SAT 差异：round ≥ 5
由机器派生 `sealed`（trigger 自动 `blocked`，仅 operator `--override-seal` 可开新轮）；
假阳性 >50% 在 v1 仍由 author / reviewer 人判记录，无机器计算。

以下 cloud review workflow / CLI 为 SAT 仓库能力；外部项目若未安装同 workflow，按其 native CI / review 执行。

当前 cloud source 为 `Cloud context-blind review`：canonical 触发是
`npm run cloud-review:trigger -- --pr <owner/repo#N|url|number>`（返回 `triggered` /
`already_running` / `already_reviewed` / `blocked`；`--force` 才开新一轮 round；round ≥ 5
封板后默认 `blocked`，仅 operator 可 `--override-seal`）；`cloud-review` label /
`workflow_dispatch` 保留兼容。PR 上的 `Cloud Review` check 绿只表示 review 已产出，**不是
approve / 可合入**。

消费 PR comment marker `<!-- sat-cloud-review:v1 head=<sha> base=<sha> round=<n> -->`
（`round` 可缺省，旧结果按 1 读）与 fenced `sat-cloud-review@v1` JSON；PR tracking 已将其
解析为 PR task `automationState.cloudReview`（verdict / coverage / round / `findingCounts` /
comment URL / `sealed`），merge-gate 直接读该投影并核对 exact head、coverage、verdict、
provenance；`partial` 不能当完整放行；P1/P2 + fix 必须关闭或带证据 pushback。

**Design Gate D2=B（operator 2026-12-26）：** 风险路由明确选择 context-blind 时，满足
exact HEAD + `coverage: complete` + `verdict: approved`（无 blocking P1/P2）+ 未封板
（round < 5）的 cloud 结果可以满足“独立 review 源”要求；否则仍要求本地有状态 reviewer 的
F108 exact-HEAD 终审。`checks.reviewApproved` 仍只由 F108 本地 approved verdict 写
`verified`，cloud 结果不写入该字段。

证据 Manifest / PR body 增记 `cloudReviewSha` / `cloudReviewRound` / `cloudReviewCoverage`
与 `cloudReviewCommentId`；封板（`cloudReview.sealed === true` 或 round ≥ 5）后停止
re-trigger，强制转本地有状态 reviewer final exact-HEAD review。

**MS-MERGE-5：循环驱动指令改写。** 拉闸第一动作是改写持久化指令里的
“0 P1/P2 → merge”类无不动点条件（PR tracking / hold / 任务说明）；只改修法
不拆循环指令，执行者会被旧指令拖回循环。同类 finding ≥3 轮（同一 stateful
对象 / 同一 fallback 族）→ 停手回 plan 层补状态契约，不补第 4 个锅。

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
# base 取项目 profile 的 vcs.defaultBranch（SAT 仓库 = superagentteam-work；外部项目 = 其默认分支）
git diff --name-only "origin/<default-branch>...HEAD" | \
  rg '^[^/]+\.(png|jpe?g|webp|gif|webm|mp4|mov|wav|pdf|pen)$'
```

有输出 → 先移到临时证据目录或正式归档目录，再继续。

## Feature / BACKLOG truth

以下 SAT feature doc / BACKLOG / `check:doc-index` 规则仅适用于 `artifacts.model=sat-feature-index`
项目（F123.2 默认）；`external|none` opt-out 项目按项目原生文档约定。

合入前：

- 回读 feature doc / BACKLOG 的 Status、Phase、AC 声称，核对本 PR 的代码现实；
  标 ✅ 或打勾的项必须有代码 / 证据支撑，不能把 stub 或“下次一定”写成完成。
- 跑 `npm run check:doc-index`。
- 真相源说谎 → 先修文档再合入；不要带着过度声称进 main。

合入后：

- 只有 Phase / AC / Status 发生真实 delta 时才同步 feature doc / BACKLOG；
  “发生了一次 merge”本身不是 truth delta，不制造空文档 commit。
- 同步后复跑 `npm run check:doc-index`。

## 合入方式（按项目 profile）

**SAT 仓库 / `superagentteam-cli` 项目（GitHub PR）**：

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

**外部项目 / 项目原生流程**：

- 按项目 profile / AGENTS 的 canonical merge（GitHub PR、项目 CLI、受保护分支流程等）；不强制 SAT checks / `gh pr merge --merge`。
- 外部项目 native PR / CI / review authority 优先；SAT local review 只作 workflow support。

**local-only（无 PR / 无远程）**：

- local review verdict 覆盖 exact HEAD 后，在目标分支用项目 / 本地约定 merge（如 `git merge --no-ff`），记录 base / branch / head / review verdict / merge commit。
- 不得把 local-only merge 声称为 remote PR / CI 已验证；`main` / live 仍分开声明。

## Hotfix

- hotfix / quick fix / minimal fix 必须有非作者 review，不允许 self-merge。
- 合入后两周内做一次 keep / tune / rollback 升级 review；不能把 hotfix 当永久
  方案静默留下。

## Operator 硬门（MS-MERGE-8）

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

- 用户可见行为 / 布局 / 交互变化：作者在隔离工位或 alpha / 项目约定的真实入口走关键
  路径；SAT 仓库不能拿 runtime `3005/3014` 冒充未合入改动的证据，外部项目用其 dev / preview 实例。
- 报告同时写清 `worktree/cwd` 与目标 URL；两者对不上 = 证据无效。
- 视觉 / 可交互 claim 的 review 证据按风险选择截图、DOM assertion 或
  Playwright 输出，不把“缺截图”转成 operator 的劳动。
- UI / 体验改动可对照
  [`../superagentteam-feat-lifecycle/refs/design-in-context-checklist.md`](../superagentteam-feat-lifecycle/refs/design-in-context-checklist.md)
  与 [`../superagentteam-quality-gate/refs/vision-evidence-workflow.md`](../superagentteam-quality-gate/refs/vision-evidence-workflow.md)
  核对；不强制无视觉面的改动补截图。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 开了 PR 就自动叠加 cloud / full gate / 全员 review | 按五轴风险选择验证与 review 来源；代码改动仍保留一个非作者 review |
| review approve 旧 HEAD，直接合新 HEAD | 核对 exact HEAD 或 continuity |
| P2 留到下一 PR | P1 / P2 必须当轮关闭 |
| 作者自己 merge 高风险 / hotfix | 非作者 review；merge 与 review 分离 |
| 把 main 合入宣称 live | main / live 分开声明，激活另走授权 |
| 用生产数据做第一次验收 | 隔离验收环境 |
| 本地 squash + push + close | SAT 仓库用 `gh pr merge --merge`；外部项目按项目 canonical merge / local-only 本地 merge |
| 隐藏相关红灯 | 先修相关失败；已证实无关的失败交原 owner 并保留 |
| 把 targeted 分类成功当验证通过 | targeted 只完成分类；按 Still owed 实跑检查 |
| 把 SAT 的 `superagentteam-work` / 7 项 checks / cloud-review 套到外部项目 | 先读 profile / AGENTS，按项目原生 CI / review / merge |
| local-only 也强制走远程 PR 检查 | local review 覆盖 exact HEAD 后本地 merge，并如实标注未走远程 |
| 外部项目拿 SAT runtime 3005/3014 当验收 | 用项目自己的 dev / preview 实例 |
| 外部项目强制 SAT feature doc / BACKLOG | 按 profile `artifacts.model`；opt-out 项目用项目原生文档 |

## Must-survive 对照（MS-MERGE-1..8）

| ID | 落点 |
|---|---|
| MS-MERGE-1 | Review provenance：exact HEAD + review provenance |
| MS-MERGE-2 | Review provenance：continuityProof |
| MS-MERGE-3 | Review 循环纪律：Report 载体铁则 |
| MS-MERGE-4 | Review 循环纪律：封板协议 |
| MS-MERGE-5 | Review 循环纪律：循环驱动指令改写 |
| MS-MERGE-6 | Evidence validation：E1–E5 |
| MS-MERGE-7 | 开头五条条件后的动作类型纪律 |
| MS-MERGE-8 | Operator 硬门七类 |

## 下一步

合入后在隔离验收环境进入 `superagentteam-acceptance`；feature close 再回
`superagentteam-feat-lifecycle` 的 completion / close gate。
