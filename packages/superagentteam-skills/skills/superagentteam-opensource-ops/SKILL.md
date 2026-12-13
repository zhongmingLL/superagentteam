---
name: superagentteam-opensource-ops
description: 外部 PR / issue 的操作工作流：先用 provider 验证对象与作者，再判断 custody、回答 adoption 五问，并区分 outbound sync 与 public release；不替代外部 maintainer 的决定。
triggers: ["opensource-ops", "社区 PR", "external PR review", "GitHub PR review", "PR intake", "issue triage", "outbound sync", "public release"]
---

# Open Source Ops — 外部 PR / issue 操作

> **MS-OPEN-1：** gh CLI + GitHub-only + permission gate + human/operator 终门；
> 无 GitHub MCP / App / IMAP。

## 核心原则

1. **宿主不替你猜**：thread 标题、reason、消息里的 URL 都不是外部对象身份证据；
   PR identity、作者角色、主仓采纳策略必须在拥有 cwd / provider / provenance 的
   执行侧用 provider 查询落地。
2. **先 grounding，再判断**：进入外部对象上下文后，第一件事是用当前部署的 provider
   adapter（SAT 默认 GitHub → `gh`）把对象落到可验证字段。
3. **外部作者优先负责修复**：默认把 finding 路由给外部作者；本地 agent 替作者改代码
   需要显式授权与 provenance。
4. **反向溯源 fail-closed**：proposal / thread source / projectPath / 消息里的 URL
   都不能直接当 origin 证据；必须有 provider 级验证与内部显式 anchor。

## 进入条件

看到以下信号时加载本 skill：

- 标题 / reason / 消息出现外部 PR/issue URL 或 `owner/repo#NNN` 简写；
- 任务明确是 review / triage / intake / advisory 之一；
- 需要与外部作者、CI、maintainer 交互，或区分 sync 与 release。

## Step 1：Grounding（provider-neutral subject 与 author）

在动手判断之前完成。GitHub 场景用 `gh` 查询，产出以下事实字段；禁止从 thread
标题/reason 直接反推而不验证。

| 字段 | 类型 | 说明 |
|---|---|---|
| `providerSubject.kind` | `pr` / `issue` | 外部对象类型 |
| `providerSubject.fullName` | `owner/repo` | 外部目标仓库全名 |
| `providerSubject.number` | 正整数 | PR/issue 编号 |
| `providerSubject.url` | URL | canonical URL |
| `providerSubject.headSha` | SHA（PR 必需） | formal review 的 exact-HEAD 锚点 |
| `providerSubject.state` | `open` / `closed` / `merged` | 生命周期状态 |
| `verifiedAuthorIdentity` | string | provider 返回的作者 identity（GitHub login） |
| `authenticatedContributorIdentity` | string \| null | 当前本地认证 identity；无认证为 null |
| `authenticatedRole` | `maintainer` / `contributor` / `outsider` / `unknown` | 当前 identity 对该仓库的权限角色；无认证按 outsider |

常用取证命令（以当前 `gh` 版本为准）：

```bash
gh pr view <url> --json number,url,headRefOid,state,author,isCrossRepository,baseRefName
gh issue view <url> --json number,url,state,author
gh api user --jq .login        # 当前认证身份
gh auth status                 # 认证是否可用
gh api repos/<owner>/<repo>/collaborators/<login>/permission --jq .permission
```

**Fail-closed 分支：**

- `verifiedAuthorIdentity` 是 bot / shared account / 无法解析 → 停住，标记
  `author_kind: ambiguous`，不继续 custody 判断，直到 operator 或 maintainer
  显式确认。
- `authenticatedContributorIdentity` 无法解析 → 按 null 处理，`authenticatedRole`
  降级为 outsider。只有需要 mutating custody（formal verdict / merge / release）
  时才必须停住重新认证；纯 advisory / triage 可在匿名 outsider 下继续。
- provider 查询失败（无网络、无权限、对象不存在）→ 停住，输出 `unknown`，不猜。

## Step 2：身份与 custody 判断（fail-closed）

custody 只看 **verified author** 与 **当前 authenticated identity** 是否匹配，
以及 **当前 identity 的权限角色**，不看仓库名字：

| 场景 | author vs authenticated | role | custody 含义 |
|---|---|---|---|
| 我们向外部仓库提 PR | match | contributor / maintainer | 外部 maintainer review；我们修自己的 PR；不把 verdict 写回外部 |
| 外部贡献者向我们维护的仓库提 PR | no match | maintainer | 我们 review + merge；fix 默认回作者 |
| 外部贡献者向我们维护的仓库提 PR | no match | contributor | 我们 review；merge 必须升级到 maintainer；fix 默认回作者 |
| 第三方仓库 PR（纯审计） | no match | outsider | advisory only；不写 formal verdict 到仓库 |
| issue / triage | 视对象而定 | 视角色而定 | intake 或 advisory |

**Fail-closed 分支：**

- bot / shared / ambiguous author → 停住，不分配 custody。
- role 与 authorship 冲突（例如 identity match 但当前账号无写权限）→ 按 contributor
  处理，禁止以 maintainer 身份 self-review / self-merge。
- maintainer capability 必须与 authorship 分离：能 merge 不等于就是作者，是作者
  不等于能 merge。

**本地 agent 接管 fix 的授权：** 只有外部作者无响应、修复是 trivial blocker，
且有 operator 或 maintainer 显式授权时，本地 agent 才接管 fix。授权必须在 thread
中留下可引用消息，并记录 provenance。

## Step 3：Maintainer 五问（仓库中立版）

把五问抽象成任何外部仓库都可用的 adoption 框架：

1. **问题与设计差距**：它解决什么问题？当前方案与项目现有设计/契约的差距在哪？
2. **Vision / contracts fit**：是否符合项目方向、semver 契约、架构原则？是否引入
   反模式？
3. **是否 adopt**：基于前两条，给出 adopt / reject / advisory-only 的明确结论。
4. **Adopt 后的路径**：merge-as-is / redesign / reimplement / port——哪一种是风险
   最小的终态？
5. **Custody 边界**：谁负责修、谁负责 review、谁负责 merge、谁负责后续回归测试 /
   文档 / 同步？

回答必须引用 grounding 字段（`verifiedAuthorIdentity`、`providerSubject.headSha`、
`authenticatedRole` 等），不能只给主观结论。

## Source-to-public publishing

当一个仓库是真相源、另一个仓库是公开分发面时，把同步和发版当作两个独立状态迁移。
这里定义可移植边界；具体 exporter、ledger、gate 与 tag 命令以当前 deployment 的
真相源为准。

### D：Outbound Sync

1. 先核清 public main 上的社区改动与 source ownership，再冻结 exact source revision、
   exact public base 和 reconciliation evidence；冻结后的新提交进入下一班。
2. 同一 source cut 只跑一次所选 source gate。已有写授权时，由 canonical writer 持有
   唯一 candidate-public validation；尚无写授权时，停在 no-write validate / write
   handoff。
3. writer 只能从已冻结的 public base 生成候选内容，公共落地仍走可审查的 PR，并记录
   source/public provenance。
4. 未合入的外部 PR 本身不会被 writer 改写；只有明确的同车约束、已落 public delta
   或候选行为冲突，才构成同步阻塞。

### G：Public Release

1. 给当前稳定 public main 发版时，绑定 exact public HEAD 与最近一次可信 sync
   provenance；不要为了制造发版证据而伪造新的 source export。
2. release 只验证其明确承诺的分发物；没有承诺安装包时，零二进制资产可以是正确终态。
3. 若一次 outbound sync 同时有明确 release intent，则让 release 引用该已落 public
   cut；同步与发版的 terminal 仍分别记录。

**Sync ≠ Release：** outbound sync 更新公开分支；public release 给一个已经验证的
公开状态打稳定承诺。前者完成不自动证明后者完成，后者也不要求凭空重跑前者。

## Step 4：反向溯源（reverse provenance）

进入 thread 的 proposal / message 可能提到外部对象。**这些信息只能算线索，不能算
证据**。provider subject 验证回答“这是哪个外部对象”；内部 provenance 回答“这个
thread 从哪个内部上下文来、与外部对象是什么关系”。二者必须分开。

### 内部 provenance 搜索

用当前部署的 thread / evidence 能力验证来源：

1. 读取 thread 的来源字段（proposal / source thread / parent thread，若有）；
2. 读源 thread 的原始消息与 proposal 卡；
3. 在项目 evidence / docs / git history 中搜索显式外部 anchor（`pr:owner/repo#NNN`、
   commit SHA、source message id）；
4. 对每个候选 thread/message，逐项列出它与 `providerSubject` 的关系证据；没有显式
   anchor 的只算 `related` 或 `unknown`。

### 证据分级

| 来源类型 | 可信度 | 用法 |
|---|---|---|
| `verified origin` | 高 | 内部证据包含与 providerSubject 完全一致的显式 anchor，且存在 provenance 链证明该 thread 创建/提出了此外部对象（内部 assignment 明确指派本地 agent 提 PR，或 feature doc/commit 把该 PR 登记为交付物）。外部对象触发内部 thread 只能算 `related` |
| `related` | 中 | 内部线索提到该对象或同一仓库/作者，但缺少显式 anchor；必须逐项列出关系证据 |
| `unknown` | 低 | 只有模糊描述，没有 `owner/repo#NNN` 或 URL，或 grounding 失败 |

### Fail-closed 规则

- 不能把 proposal source / projectPath / preferred agents 当 origin 证据；
- 不能把“标题写了 owner/repo#NNN”当已验证；必须跑 provider adapter 拿对象状态，
  并搜索到内部显式 anchor；
- 仅有相同 PR anchor 不足够判定 origin；必须同时提供 provenance 链证明内部 thread
  创建/提出了该外部对象；
- 内部 provenance 与外部对象对不上 → 输出 `unknown` 并升级到 operator。

### 记录 verified metadata

`providerSubject` 验证后，无论内部 provenance 是 origin / related / unknown，都在
当前 thread 记录可回查的 grounding 摘要（对象、作者、role、验证命令与时间）。若当前
部署有 thread metadata / PR tracking 能力，再用它关联；没有就保留在 thread 证据里。

## Step 5：工具落点与协作

### Review

- 用 `superagentteam-request-review` 把 diff 送给非作者做独立 review；
- formal external review verdict 只用于 **maintainer-owned inbound review**：
  当前 authenticated identity 是外部仓库 maintainer，且 PR 作者不是当前 identity；
- 其余场景不写 formal verdict：
  - 我们向外部仓库提的 PR（outbound / self-authored）→ 由外部 maintainer review，
    我们只回复 comment / 修自己的 PR；
  - 第三方仓库纯审计 → advisory only，只在本 thread 产出 findings；
  - 需要 advisory 评论时用 `gh pr comment` / `gh issue comment`，不用 custody
    verdict 工具。

### Tracking

- 不要为每个 PR/issue 自动注册 tracking。只有两类情况才注册显式 predicate：
  1. 工作真实阻塞在外部条件（等作者回复、等 CI、等 maintainer review）；
  2. 计划做 formal external review 时，使用当前部署的 GitHub 跟踪工具，按 schema
     核对真实 assignment、exact HEAD 和 action lease。
- 登记 tracking 不是审查授权；advisory / triage / 纯审计不需要注册。

### Merge / closure

- 外部 PR 的 merge 只能由有权限的 maintainer 账号执行；共享 login 不能
  self-review / self-merge；
- 合入后是否同步 feature doc / BACKLOG 由项目自己的 SOP 决定，本 skill 不做实例私有
  假设。

## Step 6：回报

如果以子 thread 处理，闭环后一次最终总结回源 thread，携带：

- grounding 结果（providerSubject、verifiedAuthorIdentity、authenticatedRole）；
- 五问结论；
- custody 去向（作者修 / 本地 agent 显式授权接管 / advisory only）；
- 后续 tracking registration（如果有）。

闭环前不做过程性跨 thread 消息；真实阻塞按 Step 5 的 tracking 处理。

## 与相关 skill 的关系

| Skill | 作用 |
|---|---|
| `superagentteam-request-review` / `superagentteam-receive-review` | 代码级 review 循环 |
| `superagentteam-merge-gate` | 有权限时合入 / 同步状态 |
| `superagentteam-worktree` | 需要本地改动外部 fork / 分支时的隔离工位 |

## Common Mistakes

| 错误 | 正确 |
|---|---|
| 从 title/reason 直接推 PR identity 而不跑 provider adapter | 先 grounding，再判断 |
| 把 projectPath 当成外部目标仓 | projectPath 是工作区归属；外部目标仓是独立 providerSubject |
| 宿主应该自动注入五问 | 宿主不注入；执行侧自己加载本 skill 执行 |
| 看到 PR 就自动注册 tracking | 只在真实阻塞时注册显式 predicate |
| 本地 agent 直接替外部作者修 PR | 需要显式授权 + provenance |
| 把 proposal source 当 origin 证据 | origin 必须来自内部显式 anchor + provider 验证 |
| 用实例私有品牌/成员关系描述 portable workflow | 本 skill 仓库中立；实例关系只在明确知道当前 deployment 时使用 |
