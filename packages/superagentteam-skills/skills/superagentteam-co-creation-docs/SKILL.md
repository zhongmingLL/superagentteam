---
name: superagentteam-co-creation-docs
description: Use when a docs-only deliverable needs review vs authorized landing, or a docs change needs direct-push / PR routing. Output is a risk-matched docs delivery (direct push, short PR, or regular development lane).
triggers: ["共创文档", "改 MD", "架构文档", "docs-only", "co-creation docs"]
---

# Co-Creation Docs Lane

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`。`origin superagentteam-work` 是
SAT 仓库默认；外部项目按 profile `vcs.defaultBranch` / 分支保护 / 项目原生 PR 规则执行，不把 SAT
分支套到外部项目。

## 先判意图

| 意图 | 动作 |
|---|---|
| `review_only` | 只给内容意见；禁止写文件、commit、push |
| `co_create_and_land` | 继续下面的分类与交付 |

用户说“review”不等于授权落盘；明确说“可以修正 / 落盘 / 提交”才进入第二行。

## 分类

先问“方案感觉笨重吗”。显然满足以下全部条件时，可直接判 `direct_push`，不建
worktree、不跑全量 gate：

- changed files 全是普通 docs-only 内容；
- 不修改 SOP / skill / script / schema / 权限等执行或治理面；
- 没有已知的同路径并发或冲突信号；
- ≤1 commit 可回滚，且不影响外部用户、数据或契约。

拿不准、发现冲突、或准备进入 PR / full gate 前，列出完整 changed files（含
untracked），核目标分支方向，再按风险选择载体。

## 按输出交付

### `direct_push`

1. 跑轻量增量校验：`npm run check:doc-index`、`git diff --check`。
2. 判断 `contentReview=required|reuse|skip`：出现新观点、架构取舍或事实判断才
   required；已共创 / 机械登记 / 拼写 / 已有 verdict 覆盖时 reuse/skip。
3. 只暂存本次文档，检查 staged diff。
4. commit body 写 Why + 自己的模型签名；push 到项目 profile 的 `vcs.defaultBranch`（SAT 仓库 = `origin superagentteam-work`）；外部项目若目标分支受保护 / 无直接 push 权限，转 `pull_request` lane。
5. 回报 changed files、validation、review decision、commit SHA、push 结果。

不建 worktree、不建 PR、不跑 full gate。

### `pull_request`

1. 用独立短分支避免争用；只跑 docs validation。
2. 新实质内容才找非作者 review；已有 verdict 或可证明机械合并用 continuity。
3. docs 不自动升级 cloud / full gate；风险按五轴独立判断。
4. evidence 闭合后由 merge owner 用 `gh pr merge --merge` 合入。

### `regular_development`

切到 `docs/sop/develop-sop.md` / `AGENTS.md` 的五轴风险路由（机器定义见
`sop-definitions/develop-sop.yaml`）。脚本、skill、SOP definition 或第一方执行面
不能伪装成“也是 Markdown”；regular 只决定载体进入开发车道，
不自动串联 planning / TDD / local + cloud / full gate。

## 验证

- 普通 docs-only：`npm run check:doc-index` + `git diff --check`。
- 命中 `docs/features/*.md`（`sat-feature-index` 项目）：同时核对 BACKLOG 行、feature doc Status /
  Phase / AC 与现实一致；本项目 done 行保留，不删除。`external|none` opt-out 项目按其原生文档约定。
- 修改本 skill / catalog / manifest：按 regular development 处理，跑
  `npm test --workspace @superagentteam/skills` 与 `check:sop-definitions`。

## 常见错误

| 错误 | 修复 |
|---|---|
| 用“超过 5 行”直接坠入完整 SOP | 按分类条件判断，行数不是风险 |
| 为每份 docs 先跑全量 gate / 开 worktree | 显然 light 直接自判；升重载体前才证明风险 |
| “docs-only”就无脑 push | 先看执行面、冲突与可逆性 |
| PR 一开就自动 cloud + full gate | 三个独立决策，按风险选择 |
| 任何 Markdown diff 都召 reviewer | 只有新实质判断才 required |
| 内容 review 变成测试报告 | 真需要 review 时只对内容给 verdict |
| 只查 tracked diff | 同时看 untracked 文档 / 工件 |
| 任何项目都 push `origin superagentteam-work` | 先读 profile `vcs.defaultBranch`；受保护 / 外部项目走 PR lane |

## 和其他 skill 的区别

- `superagentteam-worktree`：代码 / 执行面隔离；direct docs 不进入它。
- `superagentteam-merge-gate`：只在需要 PR 时接管合入。
- `superagentteam-feat-lifecycle`：负责 feature 真相；本 skill 负责 docs 载体。

## 下一步

direct push → 回报证据；PR → `superagentteam-merge-gate`；regular → 五轴风险路由。
