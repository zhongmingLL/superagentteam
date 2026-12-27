---
feature_ids: [superagentteam/F124]
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F100, superagentteam/F101, superagentteam/F108, superagentteam/F122]
topics: [cloud-review, review, github-actions, pr-tracking, task-wait, merge-gate, design-gate]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-26
updated: 2026-12-26
source_decision: "operator 2026-12-25/26：梳理 Clowder 本地发起云端 review → 获取结果 → review 通过链路后，要求整理成 Fxxx 设计草案 / Design Gate 方案，按 G1–G3 给出契约与接口；2026-12-26 operator 确认 D2=B（cloud 在 exact HEAD / complete / approved / round < 5 时可作独立 review 源），D1/D3/D4 按推荐实现"
---

# F124: Cloud review loop — 本地发起、typed 结果与合入门禁闭环

> **Status: implemented — PR #616 merged `a9b69f7209dd8e4bee64b9f545fd24e9d203d3fa`（reviewed
> exact HEAD `d015dc94e`，砚砚 approve 无 P1/P2，1 P3 hardening + 2 P3 nit；PR CI run
> `51820152151` 全绿（含 tests/e2e-browser；合入前覆盖全量）；post-merge push CI run
> `51894404076` 绿（docs-mode，`tests`/`e2e-browser` skipped；上一轮 push run `51894187748`
> 被文档合并 concurrency 取代）。** Design Gate 已确认：D2 = **B**
> （operator 2026-12-26），D1（本地触发 + `Cloud Review` check）、D3（parser + PR tracking
> `cloudReview` + wait）、D4（round ≥ 5 封板）按技术推荐实现；runtime 代码已 landed 到
> `superagentteam-work`，live 待 operator 授权部署。实现与验证证据见
> [Implementation Notes](#implementation-notes-2026-12-26)。
>
> **Mandatory pre-read**：`docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0007-a2a-runtime-chain.md`、
> `docs/architecture/0013-idempotency-key-map.md`、
> `docs/architecture/0022-sop-platform.md` §6.3（DP-SOP-3），以及
> F095/F100/F101/F108/F122 现状。本 feature 不另造 review 账本、不替代 F108
> 的 local review protocol，也不改变 F122 的只读 / 冻结 diff / 最小权限安全边界。
>
> **基线**：SAT `origin/superagentteam-work` @ `c98c500b8`；Clowder 只读 checkout @ `e30a5c696`。

## 0. 结论先行

1. **不照搬 Clowder 的 `@codex review` / EYES / 外部 Codex connector。** SAT 继续用
   F122 的自建 GitHub Actions + 冻结 diff + `sat-cloud-review@v1` typed JSON comment，
   把“机器人接单”换成自己的 check-run + typed comment 机器契约。
2. **缺的是中段闭环，不是模型审查本身：** G1 本地触发与状态可观测；G2 typed 结果解析、
   PR tracking 状态与 task wait；G3 merge-gate 消费、来源语义与 5 轮封板。F122 的
   review 脚本本身可沿用。
3. **不建新表：** 复用 F101 `PrAutomationState` 的 additive JSON（`cloudReview`）与
   F100 wait / TaskEvent 通道；无 DB migration，回滚 = revert 提交。
4. **D2（cloud 能否作为独立 review 源）是唯一需要 operator 拍板的政策题；**
   D1/D3/D4 都有明确技术推荐，可自决。

## Design Gate Decision（2026-12-26）

operator 在 thread `thread_mxxcugk4m4doyd9d` 确认：

- **D1（本地触发 + `Cloud Review` check 可观测）**：做。
- **D2（cloud 能否作独立 review 源）**：**B** — 风险路由明确选择 context-blind 时，
  满足 exact HEAD + `coverage: complete` + `verdict: approved`（无 blocking P1/P2）+
  未封板（round < 5）的 cloud 结果可满足独立 review 源；封板 / partial / 不可用时仍回
  F108 本地有状态 reviewer。`checks.reviewApproved` 仍只由 F108 本地 approved verdict 写入。
- **D3（daemon parser + PR tracking `cloudReview` + `cloud_review_result` wait）**：做。
- **D4（round ≥ 5 机器封板）**：做；假阳性 >50% v1 仍人判。

实现按上述决定落地，无 DB migration、无新 A2A tool。

## 1. Why

operator 指出 Clowder 从本地发起云端 review 到拿到结果、再到 review 通过，链路很复杂，
需要梳理并找缺口。梳理结果：

- Clowder 的复杂度不在“调模型”，而在：外部 Codex bot 的触发协议（单行 `@codex review`、
  EYES 接单、无正式 check）、多评论面（顶层 / review body / inline / reviewDecision）、
  无 typed verdict、封板与 provenance 主要靠 skill / 人工判断；相关教训见 LL-033（inline
  P1 可能在 COMMENTED 下）、LL-072（无不动点 → 5 轮 / 假阳性 >50% 封板）、LL-086
  （re-trigger 后必须等结果）、LL-082（多 worktree dirty diff 漂移）。
- SAT 已有 F122 的 review 脚本与 typed comment，但“本地发起 → 等结果 → 消费 → 合入”
  是断的：只能手动加 `cloud-review` label / dispatch；没有运行中 / 失败状态；没有
  cloud-review wait（`review_approved` 只看 GitHub `reviewDecision`，云评论不会设置它）；
  daemon 不解析 `sat-cloud-review@v1`，不保存 cloud 结果状态；5 轮 / 假阳性封板只写在
  skill 文本里；merge-gate 只能人肉读 PR comment。
- 目标用户结果是：一只本地猫能确定性地完成
  `触发(PR, exact head) → 可观测状态 → 等结果 → 读 typed verdict → 修复/重触发 → 合入门禁
  消费 → 命中封板回本地 reviewer`，不再漏结果、不再误等 `reviewDecision`、不再无限循环，
  也不让 merge-gate 靠人读评论判断覆盖。

## 2. Current State / 现状基线

### 已有

- **F122**：`.github/workflows/cloud-review.yml`（`cloud-review` label / `workflow_dispatch`，
  只 checkout 可信 base、冻结 exact head/base diff、provider 调用、typed verdict/findings、
  `partial` 非 approved、幂等 `sat-cloud-review@v1` PR comment、fail closed）。
- **F101**：PR tracking 抓 `state/CI/mergeable/reviewDecision` + conversation / review body /
  inline review comment 三路分页，按 `(createdAt,id)` 游标唤醒 owner，inline 带 `path:line`。
- **F095/F100**：work task wait 支持 `github_pr` 的 `merged/closed/ci_success/review_approved`
  与 `deployment_revision`；基线冻结、一次性 outcome、TaskEvent。
- **F108**：本地 review request / ack / immutable exact-HEAD verdict；
  `approved → checks.reviewApproved=verified`，`changes_requested → unknown`。
- **merge-gate / request-review skill**：已有 E1–E5、MS-MERGE-4 封板、cloud marker
  消费文字规则、cloud/local 不串线。

### 缺口（本 feature 范围）

| 缺口 | 现状 | 结果 |
|---|---|---|
| G1 发起/可见性 | 只能手动 label / `workflow_dispatch`；无本地触发命令、无去重、无 round；workflow 只在结束时评论，不写 check；失败/缺 secret/超时在 PR 上看不到；同 HEAD 重跑覆盖原 comment | 不知道“有没有接单 / 在跑 / 失败”，同 HEAD 无轮次历史 |
| G2 等待/结果 | 无 cloud-review wait；`review_approved` 读 `reviewDecision`，cloud comment 不会满足；PR tracker 无 cloud marker/bot 分类，任何新评论都会触发通用唤醒（正文被截到 160 字符） | 等不到结果，或收到噪音 / 截断摘要后仍要手动 `gh` 翻评论 |
| G3 消费/门禁 | daemon 不解析 `sat-cloud-review@v1`；无 `cloudReview` 状态 / `cloudReviewSha`；`reviewApproved` 只由 F108 本地 verdict 写入；5 轮封板只在 skill；cloud 是 advisory 还是独立源未定 | merge-gate 靠人读评论；cloud 结果不能进入可靠证据；无机器刹车 |

### Clowder 对照：保留什么、不照搬什么

- **保留的教训**：exact HEAD 绑定；结果面齐全（不能只看 body / `COMMENTED`）；
  cloud → cloud 重触发、不与 local 串线；re-trigger 后必须等本轮结果；无不动点 →
  5 轮 / 假阳性 >50% 封板并回本地有状态 reviewer。
- **不照搬**：`@codex review` 单行 comment、`chatgpt-codex-connector[bot]` EYES 接单、
  Codex connector 的 code-write intent 坑、把 cloud 结果散落在无 schema 的评论里。
  SAT 已有 typed JSON comment，应把它升级为机器契约。

## 3. What（G1–G3 契约与接口）

### 3.1 G1 — 本地触发与状态可观测

**触发命令（repo-level CLI，不新增 A2A 工具）**：

```bash
npm run cloud-review:trigger -- --pr <owner/repo#N|url|number> [--focus "..."] [--force] [--dry-run]
```

实现建议：`scripts/superagentteam/cloud-review-trigger.mjs`（复用 `gh`、零依赖），
`package.json` 加 `cloud-review:trigger`。

- 用 `gh pr view` 解析 repo / PR / `headRefOid` / `baseRefOid` / `state`；仅 open PR 可触发。
- 去重：
  - 同 PR + 同 head 已有 `queued` / `in_progress` 的 cloud-review run → `already_running`，不重复触发；
  - 同 head 已有 complete + clean 的 `sat-cloud-review@v1` 结果 → `already_reviewed`，除非显式 `--force`；
  - `--force` 表示显式新一轮（round +1），不是 push 自动触发。
- 调用 `gh workflow run cloud-review.yml --ref <default-branch> -f pr_number=<n> -f focus=<...> -f round=<n>`；
  workflow 在 `workflow_dispatch` 缺 `round` 时自行按已有 cloud review comment 推导。
- 输出 JSON 契约：

```ts
interface CloudReviewTriggerResult {
  status: "triggered" | "already_running" | "already_reviewed" | "blocked";
  pr: string;
  headSha?: string;
  baseSha?: string;
  round?: number;
  runId?: string;
  runUrl?: string;
  reason?: string;
}
```

**Workflow 可观测性**：

- 增加 `checks: write`；run 开始创建名为 **`Cloud Review`** 的 check run，状态
  `queued → in_progress → completed`。
- conclusion 语义（不是 approval）：
  - `success`：产出了合法的 `sat-cloud-review@v1` 结果（summary 写 verdict / coverage /
    round / comment URL）；
  - `failure`：缺 secret / provider 失败 / 输出非法 / head 移动 / 解析失败；
    不写 `sat-cloud-review@v1` 假 verdict。
- check 绿只表示“review 已产出”，**永不等于 PR approved / 可合入**（延续 F122）。
- 继续 fail closed：只 checkout 可信 base，不执行 PR head，凭证仅来自 Actions secrets，
  并发按 PR 串行，不自动 approve / merge。

**Comment / marker 契约（additive，兼容旧 comment）**：

- 保留 `schema: "sat-cloud-review@v1"` 与 marker
  `<!-- sat-cloud-review:v1 head=<sha> base=<sha> round=<n> -->`（`round` 可缺省，旧结果按 round 1 读）。
- JSON 增加 `round`、`runId?`；旧字段不变。
- **一条 comment 对应 `(head, round)`**：同一 run 重试更新原 comment；新 round 创建新 comment，
  保留历史，供 5 轮封板计数。`coverage: partial` 仍不是可放行结果。

### 3.2 G2 — typed 结果解析、PR tracking 与 wait

**Canonical typed 契约**（shared types + daemon parser；脚本与 daemon 用同一 fixture 做契约测试，
避免双实现漂移）：

```ts
interface CloudReviewFinding {
  severity: "P1" | "P2" | "P3";
  stance: "fix" | "accept";
  summary: string;
  file?: string;
  line?: number;
}

interface CloudReviewResultV1 {
  schema: "sat-cloud-review@v1";
  verdict: "approved" | "changes_requested" | "commented";
  summary: string;
  findings: CloudReviewFinding[];
  coverage: "complete" | "partial";
  headSha: string;
  baseSha: string;
  round: number;
  runId?: string;
  model?: string;
  commentId: string;
  commentUrl?: string;
  createdAt: number;
}
```

**解析器契约**（建议落 `packages/superagentteam-daemon/src/domains/cloud-review/parse.ts`，
共享类型落 `packages/superagentteam-shared/src/types/cloud-review.ts`）：

- 只接受配置的 bot 评论（默认 `github-actions[bot]`，允许 env 覆盖）且 marker 前缀匹配；
- `headSha` 必须等于当前 PR `headRefOid`；`baseSha` 为合法 SHA（若观察到 PR base 则需一致）；
- 严格校验 fenced JSON 与 verdict/findings 一致性（与 F108、`cloud-review.mjs` 同规则）：
  `approved` / `commented` 不得含 `P1/P2 + fix`；`changes_requested` 至少一条 `P1/P2 + fix`；
- `coverage: partial` 仍是合法结果，但 `eligibleForApproval = false`；
- 非 bot / 无 marker / schema 非法 / 旧 head comment 一律忽略（记录诊断，不崩 poller、不产生假结果）。

**PR tracking additive 状态**（`PrAutomationState.cloudReview`，复用 `automation_state_json`，
无 migration）：

```ts
interface PrCloudReviewState {
  headSha: string;
  round: number;
  status: "completed";
  verdict: CloudReviewResultV1["verdict"];
  coverage: CloudReviewResultV1["coverage"];
  commentId: string;
  commentUrl?: string;
  runId?: string;
  findingCounts: { p1: number; p2: number; p3: number; blocking: number };
  observedAt: number;
}
```

- PR tracker 继续复用 F101 的评论抓取；识别到新的合法 cloud review 结果（新 `commentId` / 新 `round`）
  时更新 `cloudReview` 并**唤醒 owner 一次**：内容含 verdict、coverage、round、P1/P2/P3 数、
  comment URL。该评论不再走通用 160 字符截断评论唤醒（避免双重/低信息唤醒）。
- 旧任务无 `cloudReview` 字段，读取时按“未请求/无结果”处理；回滚不迁移数据。

**Task wait predicate**：

```ts
// 扩展 F100 TaskWaitExpectation：
type TaskWaitExpectation = "merged" | "closed" | "ci_success" | "review_approved" | "cloud_review_result";

{ kind: "github_pr", pr: "owner/repo#N", expect: "cloud_review_result" }
```

- baseline：注册时抓 PR 状态 + 评论（仅此 predicate 需要 comments），记录 `headSha` 与当前同 head
  最新合法 cloud review 的 `commentId` / `round`；观测失败 fail closed（沿用 F100）。
- match：同 `baseline.headSha` 下出现合法 cloud 结果，且 `commentId` / `round` 新于 baseline；
  head 变了不匹配（旧 head 结果永不满足新 head）；首次无结果则首个合法结果满足。
- 结果已存在时注册 wait 不会回放旧结果（F100 baseline 语义）；调用方可直接读 PR task
  `automationState.cloudReview`。命中后沿用现有 `finish()` / TaskEvent / 一次性 outcome。
- 状态-only 的 `github_pr` wait 仍只抓 PR 状态，不增加评论成本；TaskWatcher / PR tracker
  共享 per-tick cache。

### 3.3 G3 — merge-gate 消费、来源语义与封板

**来源语义（Design Gate D2）**：

- **A（现状 F122，保守）**：cloud 永远 advisory；代码改动仍必须非作者本地有状态 reviewer 的
  exact-HEAD verdict；cloud 结果只是额外证据。
- **B（推荐，Clowder 对齐）**：当风险路由明确选择 cloud 做 context-blind 审查时，满足以下
  全部条件的 cloud 结果可以满足“独立 review 源”要求：
  1. `cloudReview.headSha === PR 当前 headRefOid`；
  2. `coverage === "complete"`；
  3. `verdict === "approved"`（无 blocking `P1/P2 + fix`）；
  4. 未命中封板（round < 5，假阳性率 ≤ 50%）。
  否则仍要求本地有状态 reviewer 的 F108 exact-HEAD 终审。推荐 B，但这是政策变更，需 operator
  在 Design Gate 明确确认；若选 A，G1/G2 仍独立成立。

**merge-gate 消费（不新增 A2A 工具）**：

- merge-gate 从 PR tracking task 的 `automationState.cloudReview` 读取 typed 结果（现有
  `superagentteam_list_tasks` / task DTO 已带 `automationState`），并核对：
  - `cloudReview.headSha === gh pr view --json headRefOid`；
  - `coverage=complete`；`blocking===0`（或逐条有 disposition）；
  - `round` 与封板状态；
  - provenance：Actions bot 评论 + comment URL + round。
- `checks.reviewApproved` 仍然只由 F108 本地 approved verdict 写 `verified`；cloud 结果单独在
  `cloudReview` 投影，不与本地 review 字段混用。
- merge-gate skill 的 E2/E3/E4 增补 cloud 规则（exact head、coverage、verdict/findings、
  partial 不可放行、旧 head/坏 JSON fail closed）；证据 Manifest 增记
  `cloudReviewSha` / `cloudReviewRound` / `cloudReviewCoverage`。

**轮次与封板**：

- round 来源 = cloud review comment 的 `round`（新 round 新建 comment，不覆盖历史）。
- 机器阈值：同一 PR **round ≥ 5** → `sealed: true`（由 PR task 状态派生，无需新表）；
  `cloud-review:trigger` 在封板后默认返回 `blocked`（除非显式 operator override）；
  merge-gate 看到 `sealed` 必须停止 re-trigger，转 F108 本地有状态 reviewer final exact-HEAD review。
- 假阳性率 >50% 的判定 v1 仍由 author/reviewer 在 PR evidence 中记录（不新增 disposition 工具）；
  round 计数机器化已能兜住 F168 式无限循环。

## 4. User Journey

1. 作者开 PR；按风险路由选择 context-blind cloud review。
2. 运行 `npm run cloud-review:trigger -- --pr N`；返回 `triggered`，PR 上出现 `Cloud Review`
   check（queued/in_progress），同 HEAD 重复触发返回 `already_running`。
3. 作者注册 `superagentteam_update_task` wait：`{ when: [{ kind: "github_pr", pr: "...", expect: "cloud_review_result" }] }`，
   或直接 `superagentteam_track_pr` 跟踪 PR。
4. workflow 完成：check 变 completed；PR 出现 `(head, round)` 对应 typed comment；PR tracker 更新
   `automationState.cloudReview` 并唤醒 owner；wait 命中一次。
5. 作者读 verdict/findings：有 blocking P1/P2 → Red→Green 修复 → push 新 HEAD → 下一轮 trigger；
   干净 → merge-gate 按 D2 消费；命中 round ≥ 5 → 封板，改请本地 reviewer。
6. merge-gate 核对 exact HEAD、coverage、verdict、provenance、CI/验证证据后合入；partial /
   旧 head / 失败 / 缺 secret 均 fail closed。

## 5. Design Gate Decision Packet（operator review）

> 只列价值 / 体验 / 授权取舍；技术实现细节按 §3 自决。逐项确认 D1–D4。

| # | 决定 | 推荐 | 备选 / 代价 | 可逆性 |
|---|---|---|---|---|
| D1 | 触发与可见性：新增本地触发 CLI + `Cloud Review` check-run（success=已产出，不等于 approved） | **推荐：做**。解决“没接单/在跑/失败”不可见；保留 label/dispatch 兼容 | 不做：继续手动 label/dispatch + 人看 Actions，失败易漏 | 高（repo-level workflow/script） |
| D2 | cloud 能否作为独立 review 源：B 允许 context-blind 选中时 cloud clean exact-HEAD 满足独立源；封板/partial/不可用时回本地 reviewer | **已定：B**（operator 2026-12-26；Clowder 对齐，cloud 才能“review 通过”） | A：保持 F122“cloud 永远 advisory + 本地终审”；更保守但“cloud 通过”仍需本地猫 | 高（策略/门禁规则，可改回 A） |
| D3 | 结果消费：daemon 解析 typed comment + PR tracking `cloudReview` 状态 + `cloud_review_result` wait | **推荐：做**。让结果可等、可读、可进 merge-gate，不靠人翻评论 | 不做：继续手读 PR comment；等待只能靠通用评论唤醒 | 高（additive JSON + wait predicate） |
| D4 | 封板：round 计数机器化，round ≥ 5 强制 sealed 并回本地有状态 reviewer；假阳性 >50% v1 仍人判 | **推荐：做 round 阈值** | 全保留 skill 判断：仍可能无限 re-trigger；假阳性机器化留后续 | 高（触发脚本 + 状态派生） |

### 默认项（不另拍板）

- 不照搬 `@codex review` / EYES / 外部 Codex connector；复用 F122 自建 Actions + typed JSON。
- 不自动 approve / merge / 改 GitHub `reviewDecision`；check 绿 ≠ 批准。
- 不自动在每次 push 触发；重审必须显式；同 HEAD 不自动重跑。
- 不新表、不 migration；不新增 A2A 工具（复用 PR task / wait / merge-gate 读）。
- 不改 F122 的安全边界（base checkout、冻结 diff、最小权限、fail closed）。

## 6. Acceptance Criteria（proposed）

- [x] AC-1（G1）：`cloud-review:trigger` 对同 PR/head 在跑时返回 `already_running`、clean 已有时
  `already_reviewed`（`--force` 可新一轮）；workflow 产出 `Cloud Review` check（queued →
  completed）；缺 secret/provider 失败/输出非法/head 移动 → check failure 且不写 verdict comment。
- [x] AC-2（G1/comment）：`sat-cloud-review@v1` 增加 `round`/`runId`；同 `(head, round)` 重试更新
  同一条 comment，新 round 新建 comment（历史保留）；旧 comment 无 round 仍可按 round 1 读取。
- [x] AC-3（G2）：daemon parser 严格校验 bot / marker / exact head / base / schema / verdict-findings
  一致性；`partial` 合法但不可放行；非 bot / 坏 JSON / 旧 head 被忽略不崩 poller；脚本输出与
  daemon parser 的 fixture 契约测试通过。
- [x] AC-4（G2）：PR tracking `PrAutomationState.cloudReview` additive 更新（无 migration），新结果
  只唤醒 owner 一次且含 verdict/coverage/round/blocking 数/comment URL；不再走通用截断 comment 唤醒。
- [x] AC-5（G2/wait）：`github_pr` wait 支持 `cloud_review_result`；baseline 冻结同 head 的
  commentId/round；旧 head 结果不匹配；观测失败 fail closed；一次性 outcome + TaskEvent 语义。
- [x] AC-6（G3）：merge-gate 读取 `cloudReview` 并核 exact head / coverage / verdict / provenance；
  D2=B 生效（满足条件时 cloud 可满足独立 review 源）；`checks.reviewApproved` 仍只由 F108 本地 verdict 写入。
- [x] AC-7（G3/封板）：round ≥ 5 派生 `sealed`；正常 trigger 返回 `blocked`（显式 override 除外）；
  merge-gate 看到 sealed 强制本地有状态 reviewer exact-HEAD final review，不再 re-trigger cloud。
- [x] AC-8：文档 / skill（request-review / merge-gate / develop-sop 如适用）与 F124/BACKLOG/README
  同步；测试（scripts + daemon + contract）全绿；无 DB migration / 无新 A2A tool / 无破坏 F122 安全边界。

## AC-E2E（0021；implemented）

- B: covered — `packages/superagentteam-daemon/test/f124-cloud-review-loop.test.ts`（10 tests：parser 契约、
  PR tracking `cloudReview`、wait 基线/exact-head/一次性、封板状态；真实 `cloud-review.mjs`
  → daemon parser fixture 契约）。
- U: n/a — 本 feature 不改 Hub UI；交互面是 repo CLI + GitHub Actions check/comment + PR tracking
  task DTO / A2A wait。若后续在 Tasks 卡展示 cloudReview chip，另补 web 测试。
- P: covered — mock provider / dry-run / trigger CLI 测试（`scripts/superagentteam/cloud-review.test.mjs`
  10 + `cloud-review-trigger.test.mjs` 6）；真实 provider 需 operator 配置
  `CLOUD_REVIEW_API_KEY` / `CLOUD_REVIEW_MODEL` 后做首次 live dogfood。

## 8. Non-goals

- 不接外部 Codex connector / `@codex review` / EYES / 第三方 cloud review SaaS。
- 不自动 approve / merge / 改 GitHub `reviewDecision`；check success 不是批准。
- 不自动在 push 触发 review；不做 GitHub App / webhook 网关（仍只读 `gh` + Actions）。
- 不做 provider 专属原生 adapter；不引入运行时 DB 表 / migration。
- 不新增 A2A 触发工具；不把 cloud 结果混进 F108 本地 `reviewApproved` 字段。
- 不做 F101 全量 audience 过滤 / 顶层与 inline 双游标重构（G5 后续，另案评估）。
- 不做假阳性率自动计算（v1 仅 round 阈值机器化；disposition 工具后续）。
- 不替代封板后的本地有状态 reviewer final verdict；不自动修复 cloud findings。

## 9. Dependencies

- F089 / 0022 DP-SOP-3：cloud context-blind review 的定位与风险路由。
- F122：workflow / script / `sat-cloud-review@v1` 契约（本 feature 增量扩展）。
- F101：PR tracking 评论抓取 / `PrAutomationState` additive 状态。
- F095/F100：task wait / baseline / TaskEvent / 一次性 outcome。
- F108：local exact-HEAD review verdict 与 `reviewApproved=verified`（封板落点）。
- F120：worktree 生命周期 / 证据坐标纪律。

## 10. Risk

- **误把 check 绿当批准**：check 仅表示 review 已产出；verdict 以 comment JSON + merge-gate 为准；
  merge-gate 必须消费 typed 状态而不是 check。
- **权限放大**：新增 `checks: write` 是最小新增；不执行 PR head、不写 approve/merge。
- **bot 身份 / marker 伪造**：parser 必须限定 bot login + exact head + schema；普通评论不可冒充。
- **同 HEAD 重跑与 round 竞争**：workflow 并发按 PR 串行；round 由脚本/ workflow 统一推导；
  同 `(head, round)` 幂等更新，新 round 追加。
- **政策变更（D2=B）**：cloud 成为独立源会改变现行“仍要本地 reviewer”的规则；需 operator
  明确拍板，且保留封板 / partial / 不可用回退本地 reviewer。
- **轮次阈值误伤**：round ≥ 5 直接封板可能过早；阈值沿用 Clowder LL-072 实测经验，且
  `--force` / operator 可显式 override。
- **评论面噪音**：cloud 结果走结构化唤醒；通用 PR 评论噪音在 G5 前仍存在，不能把
  “PR tracking 任意新评论唤醒”误当成 cloud 结果已消费。

## 11. Open Questions

- ~~D2 最终选 A 还是 B~~ → **已定 B（operator 2026-12-26）**。
- `cloud-review:trigger` 是否同时保留 label 触发作为便捷入口（建议保留兼容，但 canonical
  入口为 CLI + workflow_dispatch；round 由 workflow/脚本统一）。
- 首次 live dogfood 的 provider/model 与成本上限由 operator 配置，代码不预设模型名。
- 是否后续把 cloudReview chip 显示到 Hub Tasks 卡 / PR 卡（当前 non-goal，task DTO 已有数据）。
- 假阳性率 >50% 是否后续用结构化 disposition 工具机器化（当前 v1 只机器化 round 阈值）。

---

## Implementation Notes (2026-12-26)

- **G1 触发与可观测**：`scripts/superagentteam/cloud-review-trigger.mjs`（`package.json`
  `cloud-review:trigger`；`--pr` / `--repo` / `--focus` / `--force` / `--dry-run` /
  `--override-seal`；同 PR+HEAD 在跑 → `already_running`，同 HEAD clean →
  `already_reviewed`，round ≥ 5 → `blocked`）；`.github/workflows/cloud-review.yml` 增
  `checks: write` 与 `Cloud Review` check（queued → in_progress → completed；success 只表示
  产出，failure fail closed 且不写 verdict comment）。
- **G1 评论轮次**：`scripts/superagentteam/cloud-review.mjs` 增 `round` / `runId` 与
  marker `<!-- sat-cloud-review:v1 head=<sha> base=<sha> round=<n> -->`；同 `(head, round)`
  更新原 comment，新 round 追加新 comment；缺 `CLOUD_REVIEW_ROUND` 时从已有 bot marker 推导。
- **Provider 配置（2026-12-27，live dogfood）**：repo Actions 已配置 Secret `CLOUD_REVIEW_API_KEY`；
  Variables `CLOUD_REVIEW_API_URL=https://api.kimi.com/coding/v1`、`CLOUD_REVIEW_MODEL=k3.2-flash`、
  `CLOUD_REVIEW_TEMPERATURE=1`（该模型只接受 temperature 1）。workflow 把
  `vars.CLOUD_REVIEW_TEMPERATURE` 传给 `cloud-review.mjs`（0–2，默认 0；不设即保持 F122 的
  temperature 0），不写死模型名。
- **G2 解析与状态**：shared `CloudReviewResultV1` / `PrCloudReviewState`（`packages/superagentteam-shared/src/types/cloud-review.ts`）；
  daemon parser `packages/superagentteam-daemon/src/domains/cloud-review/parse.ts` 严格校验
  bot / marker / exact head / base / schema / verdict-findings / round；PR tracking 写
  `PrAutomationState.cloudReview` 并只在该结果新出现时结构化唤醒 owner 一次（协议评论不再走通用截断
  评论唤醒）；`github_pr` wait 增 `cloud_review_result`（baseline 冻结同 HEAD 的
  `commentId`/`round`；旧 HEAD / 旧结果不匹配；状态-only wait 不抓评论；观测失败 fail closed）。
- **G3 门禁**：`superagentteam-merge-gate` / `superagentteam-request-review` / `sop/develop-sop.md` /
  `0022` §6.3 同步 D2=B 与 `cloudReview` 消费规则；round ≥ 5 派生 `sealed`；`checks.reviewApproved`
  写入路径未改（仍仅 F108 本地 verdict）。
- **测试**：`scripts/superagentteam/cloud-review.test.mjs`（10）、
  `scripts/superagentteam/cloud-review-trigger.test.mjs`（6）、
  `packages/superagentteam-daemon/test/f124-cloud-review-loop.test.ts`（10：真实脚本
  `renderCloudReviewComment` → daemon parser 契约 + PR tracking + wait + sealed）；相关既有测试
  `f094/f095/f096/f100/f101/f108` 与 `test:scripts` 通过；无 migration / 无新 A2A tool / 无 F122
  安全边界变化。
- **PR / CI**：PR #616 merged `a9b69f7209dd8e4bee64b9f545fd24e9d203d3fa`（reviewed exact HEAD
  `d015dc94e`，砚砚 approve 无 P1/P2，1 P3 hardening + 2 P3 nit；PR CI run `51820152151` 全绿，
  含 tests/e2e-browser；post-merge push CI run `51894404076` 绿，docs-mode，`tests`/`e2e-browser`
  skipped；上一轮 push run `51894187748` 被文档合并 concurrency 取代）。runtime 代码已 landed 到
  `superagentteam-work`；live 待
  operator 授权后走 runbook 部署（F124 无 migration，runtime bootSequence 不变）。
- **Review follow-ups（P3，不阻塞合入）**：
  - P3-1（hardening，已修于 PR #619）：`renderCloudReviewComment` 的 canonical payload fence 位于
    评论末尾，`result.summary` / `formatFinding` 的模型自由文本此前未转义排在前面，而
    `extractFencedPayload` 取第一个 schema 匹配块 → prompt-inject 回显同 schema fence 时可能消费
    shadow 块，破坏审计一致性。修法：渲染层转义自由文本中的 backtick 与 `<!--` 开头；脚本与 daemon
    parser 均改为取**最后一个** `sat-cloud-review@v1` fenced block（canonical 始终在评论末尾）；
    脚本 + daemon 契约测试覆盖 shadow fence 注入。
  - P3-2（nit，已修于 PR #619）：评论 footer 改为 D2=B 条件式口径（exact HEAD / coverage
    complete / approved / 无 blocking P1/P2 / round < 5 才可作独立源，否则回本地 reviewer）。
  - P3-3（记录）：`--override-seal` 的 operator-only 是约定；CLI 无技术区分，dispatch 权限由 GitHub
    权限兜底。
  - **Live dogfood（2026-12-27，PR #635）**：Actions provider 配置（Kimi `k3.2-flash`，
    `CLOUD_REVIEW_TEMPERATURE=1`）生效。round 1（head `fc44561cd`）→ `Cloud Review` check success →
    bot 评论 `commented`（真实 P3：旧 dogfood note 与配置记录矛盾）；按 finding 修文档 → 新 head
    `253b72039` round 2 → `approved`（round 1 评论保留）；干净 head 重触发 → `already_reviewed`。
    脚本 + daemon parser 均解析真实评论。
  - **Runtime**：3005 live runtime `runningRevision=52938f121`（bootSequence 329，2026-12-27 14:14 UTC）
    已包含 #619 F124 daemon 代码（`dist/domains/cloud-review/` + PR tracking/wait 代码），无需再次部署；
    PR tracking 自动投影与 `cloud_review_result` wait 的实测结果记在 thread（隔离 DB + 真实 GitHub）。
    首个实际使用 D2=B 豁免本地 reviewer 的 PR 仍待人工确认。

---

**设计签名**：[宪宪/deepseek-flash🐾]
