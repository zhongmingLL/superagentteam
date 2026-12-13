---
name: superagentteam-worktree
description: Use when starting isolated code, script, API, or execution-surface work, or when closing a worktree. Output is work confined to an isolated worktree plus an explicit released or named-retained handoff.
triggers: ["开始开发", "新 worktree", "开 worktree", "worktree 收尾", "isolated checkout"]
---

# Worktree：隔离工作与可追溯收尾

非 trivial 的代码 / 脚本 / 第一方执行面改动必须在隔离 worktree 里做，不直接改
`superagentteam-work` 或 `main`。Skill / MCP 描述改到 API route、localhost、
脚本、CLI command 或第一方执行面时，即使只有几行，也不按“纯文档免验证”处理。

**MS-WT-1：** worktree 隔离、不污染主仓、具名续留；创建 / 销毁归 daemon /
operator CLI，本 skill 只教工作纪律。若当前环境没有工位管理服务，agent 按项目
规则用 Git 显式创建，并记录来源；释放也走 owner 的工位管理入口，不手写危险清理。

## 开工前：现场与同步检查

1. 确认当前现场：

```bash
pwd
git rev-parse --show-toplevel
git branch --show-current
git status --short --branch
```

2. 从最新 `origin/superagentteam-work` 建短分支；feature 分支 target
   `superagentteam-work`，合入 `main` 是单独 release PR。不要在 `main` /
   runtime checkout 上直接开发。

3. 检查目标分支与远端是否同步（避免基于过期基线开工）：

```bash
git fetch origin --quiet
git rev-list --left-right --count origin/superagentteam-work...superagentteam-work
```

有本地未推送的共享状态改动时，先在 main / work 上按项目规则 commit + push；
其余情况从最新远端建工位。

4. 查在飞 PR，避免和别的 agent 撞同一批文件（跨 feature / 共享代码 /
   incident 尤其要做）：

```bash
gh pr list --state open --search "<关键词>" \
  --json number,title,headRefName
gh pr view <n> --json files --jq '.files[].path'
```

只跑第一刀不够：`gh pr list` 不显示 changed files，必须用第二刀确认文件集
重叠。命中同一文件 → 先去对应 thread 打招呼，不闷头重复。

5. 工位放在仓库外（项目约定 `../superagentteam-<feature>` 或既有工位目录），
   不在项目内部创建；不要用 `main` / runtime checkout 当开发工位。
6. 需要依赖 / 编译时执行 `NODE_ENV=development npm install --ignore-scripts`；
   只读或纯脚本任务按需。运行与风险匹配的 baseline，不机械跑无关全仓测试。

```bash
# 示例：从主仓创建隔离工位（当前环境无工位管理服务时）
git worktree add ../superagentteam-<feature> -b feat/<feature> origin/superagentteam-work
cd ../superagentteam-<feature>
NODE_ENV=development npm install --ignore-scripts
```

## 端口与运行态边界

- `3005/3014` 默认是 runtime；未合入改动的验证不能用 runtime 端口冒充开发证据。
- 测试环境使用 `3007/3016`；任何新端口先查 `docs/reports/2026-10-26-pi-v1.4.0-baseline.md`
  与仓库 runbook。
- 不在 runtime checkout 里执行会重启 / 覆盖运行态的命令；确需重启走明确授权。
- 报告验证证据时同时写清 `worktree/cwd` 与目标 URL；两者对不上 = 证据无效。

## 工作纪律

- 只在当前工位分支上改代码；不把未跟踪产物、截图、临时数据写进仓库根目录。
- Stage 明确路径；项目规则禁止 `git add -A` / `git add .`。
- 不提交除非任务授权；不绕过 hooks；不 force push，不改写受保护分支。
- 共享状态文件只在 main / work 上改，改完立即 commit + push；不把工位私有状态
  写回主仓。
- 跨 thread / feature 的 commit，可在 body 末尾记录可追溯坐标：

```text
Thread-Context: threadId=<id> invocationId=<id> catId=<id>
```

只在有真实来源时写；拿不到 `invocationId` 就省略该键，不猜。stash 只写 tracked
临时现场；多 session 工作目录里禁止 `git stash -u`，避免清掉别人未跟踪产物。

## Codex `apply_patch` 落点

`apply_patch` 的默认落点由会话 cwd 决定，不跟 `cd` 走。开发工位不是会话默认
cwd 时：

- patch 文件名用绝对路径，指向目标 worktree；
- 或改用 `sed` / `perl` 在目标 worktree 执行；
- patch 后跑 `git status --short`，确认改动只落在目标工位。

## 浏览器 / 端口护栏

“我以为在测 dev，实际打到了 runtime”通常不是命令问题，而是 CWD / worktree /
URL 三者脱钩。验证前先回答：

1. 我在哪个仓 / 哪个 worktree？`pwd` + `git branch --show-current`。
2. 我要打哪个 URL？`3005/3014` 默认按 runtime 处理；未合入改动必须用当前
   worktree 的独立实例 / 端口。

一句话铁律：**未合入改动的验证，不得拿 runtime 的 3005/3014 冒充开发环境。**

## 收尾：核验释放或具名续留

工作结束时：

1. 确认分支已合入目标分支，或仍有明确未完成项。
2. 检查工位干净：`git status --short`；未提交改动必须保留或明确交接。
3. 已合入且无需继续 → 由 owner 通过工位管理入口释放；分支与源码留在共享 Git。
   没有工位服务时，按项目规则显式清理，并保留分支与可恢复材料。
4. 仍需预览 / 验收 / 接续 → 写一条工位本地 owner / source / 原因 / 截止事实，
   再交接；不静默保留、不代其他 owner 清理。
5. 永远不删除 runtime、alpha 或不属于自己的工位。

收尾回执至少包含：工位路径、分支、HEAD、合入状态、是否保留及原因。`blocked`、
merge 成功或命令退出都不替代工位处置。

## 安全核查

创建前：

- [ ] 目标分支与远端同步，知道基线 SHA；
- [ ] 工位在仓库外，不是 `*-runtime`；
- [ ] 验证目标 URL 已明确；若是 `3005/3014`，知道自己在打 runtime；
- [ ] 风险匹配的 baseline 通过（targeted 默认）。

清理前：

- [ ] 分支已合入目标分支；
- [ ] 工位干净或已具名续留；
- [ ] 不是 runtime / alpha，也不是别人的工位。

## 常见错误

| 错误 | 修正 |
|---|---|
| 在 `superagentteam-work` / runtime checkout 直接改代码 | 开隔离 worktree |
| 基于过期 work 开工 | 先 fetch，核对 ahead/behind，必要时先同步共享状态 |
| 不查在飞 PR 就改共享文件 | 两刀：标题关键词 + changed files 重叠 |
| 用 runtime 端口验证未合入改动 | 用该工位独立端口，写明 cwd + URL |
| `git add -A` 混入无关产物 | Stage 明确路径 |
| 未合入就释放工位 | 保留并交接，或等合入后按 owner 收尾 |
| 把别人的工位 / runtime 当自己的清理 | 只处理自己的、已合入且无续留的工位 |
| `apply_patch` 打到会话默认 cwd | 用绝对路径，或目标 worktree 内执行 |

## 下一步

行为 / bug 风险 → `superagentteam-tdd`；确定性生成物或现有 checker 已精准覆盖 →
直接以该红灯为 RED 修到绿；复杂度需要时才补 `superagentteam-writing-plans`。
