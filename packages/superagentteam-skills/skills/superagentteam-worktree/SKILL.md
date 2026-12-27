---
name: superagentteam-worktree
description: Use when starting isolated code, script, API, or execution-surface work, or when closing a worktree. Output is work confined to an isolated worktree plus an explicit released or named-retained handoff.
triggers: ["开始开发", "新 worktree", "开 worktree", "worktree 收尾", "isolated checkout"]
---

# Worktree：隔离工作与可追溯收尾

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`，按 profile 的 `worktree.mode`
选择隔离方式；项目 profile / AGENTS 的分支、目录、命令与隔离约定优先于本 skill 的 SAT 仓库默认值：

| `worktree.mode` | 做法 |
|---|---|
| `superagentteam-cli` | SAT 仓库：使用下面的 `worktree:new` / `worktree:finish` / `inventory` / `bind-pr` / `trim` CLI 与 SAT 端口 / ledger |
| `git-worktree` | 用 `git worktree` 创建隔离工位；base 用 profile `vcs.defaultBranch` / 项目约定；不假设 SAT CLI、`origin/superagentteam-work` 或 SAT 端口 |
| `project-native` | 使用 profile `worktree.command` 或项目 AGENTS 指定的 worktree 命令 |
| `unknown` | 先查项目 AGENTS / 问用户，不猜、不套用 SAT 默认 |

外部项目（`git-worktree` / `project-native`）不创建 SAT 的 `superagentteam-worktree.json` /
ledger，也不用 SAT 端口；按项目自己的 dev / test 命令与隔离方式执行。

非 trivial 的代码 / 脚本 / 第一方执行面改动必须在隔离 worktree 里做，不直接改
项目默认 / 受保护分支（SAT 仓库是 `superagentteam-work` / `main`）。Skill / MCP 描述改到 API route、localhost、
脚本、CLI command 或第一方执行面时，即使只有几行，也不按“纯文档免验证”处理。

**MS-WT-1：** 创建 / 销毁隔离工位按项目 profile 的 `worktree.mode` 执行。`superagentteam-cli`
项目走 repo 工位 CLI（`npm run worktree:new` / `worktree:finish` / `worktree:inventory` /
`worktree:bind-pr` / `worktree:trim`）；`git-worktree` / `project-native` 项目按 Git 或项目命令
显式创建并记录来源，不假设 SAT CLI。本 skill 教工作纪律，不手写危险清理；永远不手工删除 runtime、
alpha 或不属于自己的工位。

## 开工：`worktree:new` 做四件事（SAT 仓库 / `superagentteam-cli`）

1. **base 同步**：默认 base 是 `origin/superagentteam-work`；工具会 `git fetch origin
   superagentteam-work` 并检查本地 `superagentteam-work` 与远端双向同步（ahead/behind 必须
   都为 0）。离线环境可用 `--no-fetch`（只校验本地 ref）。
2. **在飞 PR 文件重叠**：把计划改动的 repo 相对路径传给 `--paths a,b,c`，工具用 `gh pr list
   --state open --json files` 检查重叠；命中默认阻断（先协调），确认可并行后加
   `--allow-overlap`。`gh` 不可用时 receipt 记 `unavailable` 并继续。**不要只看 PR 标题**：
   必须核到 changed files 重叠（Clowder 2026-07-09 两只猫同文件返工的教训）。
3. **路径与端口 / 数据隔离**：拒绝主仓、`superagentteam-runtime*`、`superagentteam-alpha*`、
   已存在路径、嵌套在其它 worktree 内的路径与已 checkout 分支；自动分配 `webPort` /
   `daemonPort`（3200/3201 起步，避开 runtime 3005/3014、alpha 3007/3016、reserved
   3003/3004、e2e 3011、Windows proxy 3103）与独立 `dataDir`（默认
   `<git-common-dir>/superagentteam/worktree-data/<id>`）。
4. **出生登记**：在工位私有 gitdir 写 `superagentteam-worktree.json`（owner / role / policy /
   sourceRef / baseRef / baseSha / ports / dataDir / expiresAt）并向公共 ledger 追加 `born`
   记录；任一步失败会回滚新工位与新建分支。

```bash
npm run worktree:new -- ../superagentteam-<feature> \
  --branch feat/<feature> \
  --owner <catId> \
  --source-ref <threadId / task / PR ref> \
  --paths <planned-file-a,planned-file-b>
```

- 拿 receipt 中的 `webPort` / `daemonPort` / `dataDir` 启动开发 / 测试；不要用 runtime 或
  Alpha 的端口与 data dir。
- SAT 仓库未绑定线程 / 旧环境没有 CLI 时，才按下面手动 fallback：

```bash
git fetch origin superagentteam-work
git worktree add ../superagentteam-<feature> -b feat/<feature> origin/superagentteam-work
cd ../superagentteam-<feature>
NODE_ENV=development npm install --ignore-scripts
```

### 外部项目（`git-worktree` / `project-native`）

- base 取 profile `vcs.defaultBranch` / 项目约定；有 origin 时先 `git fetch`，无远程时用本地 base。
- 用 `git worktree add <path> -b <branch> <base>`（或 profile `worktree.command`）；路径遵循项目
  AGENTS / profile，不覆盖已有 worktree，不直接改共享 checkout。
- 不假设 SAT 端口、`dataDir`、`superagentteam-worktree.json` 或 ledger；使用项目自己的 dev / test
  隔离方式。
- 收尾：确认 worktree clean、分支已合入目标分支或保留理由后再移除 / 保留；不碰 SAT runtime / alpha
  或别人的工位。

## Review 沙盒（TTL，SAT 仓库 / `superagentteam-cli`）

独立 review 不碰作者工作区，用临时工位并绑定 exact HEAD：

```bash
npm run worktree:new -- ../superagentteam-review-<pr> \
  --branch review/pr-<pr> \
  --owner <catId> \
  --role review \
  --policy ttl \
  --ttl-days 7 \
  --source-ref pr:<owner>/<repo>#<pr>
npm run worktree:bind-pr -- ../superagentteam-review-<pr> \
  pr:<owner>/<repo>#<pr> --owner <catId>
```

`worktree:bind-pr` 会核 PR commits 包含当前 exact HEAD；不匹配 / 已绑其他 PR 时拒绝。
TTL 工位到期后由 owner 显式 `finish`（自动 reaper 尚未实现，`inventory` 会显示 expiresAt）。
外部项目用项目原生 / 只读 checkout 或 PR checkout 做 exact-HEAD review；不要求 SAT TTL 工位。

## 端口与运行态边界（SAT 仓库）

- 以下 SAT runtime / Alpha 端口与 data dir 仅适用于 SAT 仓库；外部项目使用项目 profile / runbook
  的开发与预览实例，不碰 SAT runtime / Alpha。
- 正式 runtime：`3005/3014`，data `~/.superagentteam-runtime/data`；Alpha：`3007/3016`，
  data `~/.superagentteam-alpha/data`；均为保护区，不是开发靶子。
- 未合入改动的验证只用当前工位 receipt 分配的端口与 data dir；报告证据时同时写清
  `worktree/cwd` 与目标 URL，两者对不上 = 证据无效。
- 不在 runtime checkout 里执行会重启 / 覆盖运行态的命令；不读写 runtime 的 data dir。

## 工作纪律

- 只在当前工位分支上改代码；不把未跟踪产物、截图、临时数据写进仓库根目录。
- Stage 明确路径；项目规则禁止 `git add -A` / `git add .`。
- 不提交除非任务授权；不绕过 hooks；不 force push，不改写受保护分支。
- 共享状态文件只在项目默认 / 受保护分支（SAT 仓库是 `main` / `superagentteam-work`）上改，改完立即 commit + push；不把工位私有状态写回主仓。
- 跨 thread / feature 的 commit，可在 body 末尾记录可追溯坐标：

```text
Thread-Context: threadId=<id> invocationId=<id> catId=<id>
```

只在有真实来源时写；拿不到 `invocationId` 就省略该键，不猜。stash 只写 tracked 临时现场；
多 session 工作目录里禁止 `git stash -u`，避免清掉别人未跟踪产物。

## Codex `apply_patch` 落点

`apply_patch` 默认落点由会话 cwd 决定，不跟 `cd` 走。开发工位不是会话默认 cwd 时：

- patch 文件名用绝对路径，指向目标 worktree；
- 或在目标 worktree 内执行 patch；
- patch 后跑 `git status --short`，确认改动只落在目标工位。

## 收尾：`worktree:finish` 与回执

在主仓运行（**不要**在目标工位目录内运行，否则 shell 自身会占用该目录）：

```bash
npm run worktree:finish -- ../superagentteam-<feature> --owner <catId> --check
npm run worktree:finish -- ../superagentteam-<feature> --owner <catId>
# 仍需预览 / 验收 / 接续时：
npm run worktree:finish -- ../superagentteam-<feature> --owner <catId> \
  --retain --reason "等待 Alpha 验收" --until 2026-12-30T00:00:00Z
```

- `--check` 只读返回 `releasable | retained | blocked`（blocked 退出码 1）。
- 释放要求：已登记、owner 匹配、非保护、无 dirty / 非 disposable ignored 文件、未 locked、
  无 busy 进程；`policy=merged` 还要求 HEAD 已进入 base（默认 fetch，`--no-fetch` 可跳过）。
- 只有工具确认目录真正移除后，返回 `state: released` 并写 ledger；`--retain` 返回
  `state: retained`（reason + until，最长 30 天，带时区）。`blocked` / merge 成功 / 命令退出
  都不替代工位处置。
- 释放时默认保留工具生成的 data dir；确认不需要时加 `--remove-data`（自定义 data dir 不放行）。
- 分支与源码留在共享 Git，不随工位释放删除。
- `npm run worktree:inventory`（或 `worktree:check`）只读查看全部工位及声明/保留/端口/clean
  状态；未登记 legacy 工位只报告、永不被工具清理，也不代其他 owner 清理。
- 没有工位 CLI 时，按项目规则显式清理并保留可恢复材料；永远不碰 runtime、alpha 或别人的工位。

## 安全核查

创建前：

- [ ] 目标分支基于项目 profile 默认分支（SAT 仓库 = 最新 `origin/superagentteam-work`；外部项目 = 其 `vcs.defaultBranch` / 项目约定）；
- [ ] 工位在仓库外，不是 `*-runtime` / `*-alpha`；
- [ ] 计划文件已过在飞 PR 重叠检查（`--paths`）或确认无冲突；
- [ ] SAT 仓库知道 receipt 分配的端口 / data dir，不打 3005/3014 或 3007/3016；外部项目按项目约定，不碰 SAT runtime；
- [ ] 没有把 SAT CLI / 端口 / 分支套到外部项目（按 `worktree.mode` 执行）；
- [ ] 风险匹配的 baseline 通过（targeted 默认）。

清理前：

- [ ] 分支已合入目标分支，或准备好 `--retain --reason --until`；
- [ ] 工位 clean；未知 `.env` / ignored 文件已由 owner 处理（不交给工具硬删）；
- [ ] 不是 runtime / alpha / 别人的工位；未登记工位只报告不清理。

## 常见错误

| 错误 | 修正 |
|---|---|
| 在项目默认 / 受保护分支或 runtime checkout 直接改代码 | 按 profile 用 SAT CLI / `git worktree` / 项目命令开隔离工位 |
| 基于过期 base 开工 | SAT CLI 做 fetch + 双向同步；外部项目按 profile base fetch / 项目约定，别跳过 |
| 不查在飞 PR 就改共享文件 | `--paths` 查 changed files；命中先协调 |
| 用 runtime / Alpha 端口验证未合入改动 | SAT 用 receipt 端口；外部项目用其 dev / preview 约定 |
| 把 SAT 的 `npm run worktree:new` / `superagentteam-work` / 3005/3014 套到外部项目 | 先读 profile `worktree.mode`，用 `git worktree` / 项目命令 |
| 在外部项目硬写 `superagentteam-worktree.json` / ledger | 只有 `superagentteam-cli` 项目使用 SAT 工位元数据 |
| 用 `git add -A` 混入无关产物 | Stage 明确路径 |
| 未合入就释放工位 | `--retain` 并交接，或等合入后 `finish` |
| 只在终端说“删了”没有回执 | 以 `state: released` / `state: retained` receipt 为准 |
| 把别人的工位 / runtime / legacy 工位当自己的清理 | 只处理自己的、已登记且无 retention 的工位 |
| `apply_patch` 打到会话默认 cwd | 用绝对路径，或在目标 worktree 内执行 |

## 下一步

行为 / bug 风险 → `superagentteam-tdd`；确定性生成物或现有 checker 已精准覆盖 →
直接以该红灯为 RED 修到绿；复杂度需要时才补 `superagentteam-writing-plans`。
