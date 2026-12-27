---
feature_ids: [superagentteam/F122]
related_features: [superagentteam/F089, superagentteam/F108]
topics: [review, cloud-review, context-blind, github-actions, dp-sop-3, security]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-24
updated: 2026-12-24
source_decision: "operator 2026-12-23：建两个任务，依次开始实现（F122 Cloud context-blind review → F123 开发 SOP 外部项目化）"
---

# F122: Cloud context-blind review（DP-SOP-3）

> **Status: implemented — PR #611 merged `1c1c191b396a`（reviewed exact HEAD `91654eddd5d1`，
> 砚砚 approve 无 P1/P2，3 条非阻塞 P3；PR CI 7/7 run `51389256569`；post-merge push CI
> `51391680842` success）；repo-level workflow / script / skill / docs，无 runtime 代码改动、
> 无需 runtime deploy。** — operator 2026-12-23 要求依次实现两个后续需求；F122 先补
> F089 gap P1「Cloud context-blind review（DP-SOP-3）」：用 GitHub Actions 自建
> context-blind review，不依赖外部 cloud review 产品，也不让 Actions 成为 approval authority。

## Why

`docs/architecture/0022-sop-platform.md` §6.3 已拍板 DP-SOP-3：安全 / 数据 / 契约风险的
context-blind 验证源应由 SAT 自己的 GitHub Actions 工作流提供；配置前回退到本地独立
reviewer / 外部扫描。当前缺口是零实现：

- 没有 `.github/workflows` 的 context-blind review 工作流；
- 没有只读冻结 diff、调用独立模型并校验 typed verdict 的脚本；
- 没有 exact-HEAD PR comment / JSON 契约，merge-gate 只能靠人工外部扫描；
- 没有把 5 轮 / 假阳性 >50% 封板协议接到真实外部 review 产出上。

F122 把这块补成一个**显式触发、只读、advisory** 的最小闭环；它不是第二套审批系统，
也不替代本地有状态 reviewer 的终局确权。

## What

1. **显式触发的 GitHub Actions workflow**（`.github/workflows/cloud-review.yml`）：
   - 触发：PR 被打上 `cloud-review` label，或手工 `workflow_dispatch` 指定 `pr_number`；
     不对每个 PR 自动运行，也不在每次 push 自动重跑（避免无状态 review 循环）。
   - 只 checkout **可信 base commit** 运行脚本，不 checkout / 不执行 PR head 代码；
     通过 `refs/pull/<n>/head` 拉取 head 对象，核对实际 SHA 等于 PR 元数据的
     `headRefOid` 后，计算冻结 `git diff base head`。
   - 权限最小化：`contents: read`、`pull-requests: write`、`issues: write`；模型凭证
     只从 Actions secrets 注入，不写入 PR/日志/prompt。
   - 并发按 PR 串行化；diff / 输出 / 超时有上限；缺 secret/variable、provider 失败或
     输出非法都 fail closed，不伪造 approval。
2. **context-blind reviewer 脚本**（`scripts/superagentteam/cloud-review.mjs`）：
   - 只读取 PR 标题/正文（有界）、base/head SHA、文件列表与冻结 diff；不读 thread、
     repo 上下文或本地猫对话，保持 context-blind。
   - 调用 OpenAI-compatible Chat Completions endpoint：`CLOUD_REVIEW_API_URL`（默认
     `https://api.openai.com/v1`）、`CLOUD_REVIEW_API_KEY`、`CLOUD_REVIEW_MODEL`；
     diff 作为不可信数据包裹，不执行其中的任何指令。
   - 输出使用 F108 同构的 typed 契约：`verdict`（`approved` / `changes_requested` /
     `commented`）+ `summary` + `findings[]`（`P1|P2|P3`、`stance: fix|accept`、
     `summary`、可选 `file` / `line`）。
   - 校验字段类型与 verdict/findings 一致性（P1/P2 + fix ⇒ `changes_requested`；
     `approved` / `commented` 不得含 blocking fix）；输出非法则失败，不写入假 verdict。
   - diff 超过审查窗口时显式标记 `coverage: partial`，强制非 `approved` 并写入 P3
     提示；不把截断后的局部审查说成完整放行。
3. **幂等 PR comment 契约**：
   - 每个 exact HEAD 一条 comment，marker `<!-- sat-cloud-review:v1 head=<sha> -->`；
     同一 HEAD 重跑更新原 comment，新 HEAD 新建 comment（保留历史，便于识别 stale replay）。
   - comment 包含 base/head、model、coverage、verdict、findings 与一个 fenced JSON
     块（`schema: sat-cloud-review@v1`），供人、merge-gate skill 与后续脚本消费。
   - 绝不调用 approve / merge / required-check 写权限；GitHub Actions 绿色只表示
     review 已产出，不表示 PR 被批准。
4. **merge-gate / request-review 接线**：
   - `superagentteam-request-review`：需要 context-blind 时，给 PR 打 `cloud-review`
     label 或触发 `workflow_dispatch`，等 exact-HEAD comment / job 结果；不把本地
     reviewer 与 cloud 默认叠加。
   - `superagentteam-merge-gate`：消费 comment 时核对 marker 的 head 等于当前
     `headRefOid`；P1/P2 + fix 未关闭不得合并；5 轮或假阳性 >50% 进入封板，交本地
     有状态 reviewer 对最终 SHA 做 final review；cloud review 不是 approval authority。
   - 文档同步：`0022` §6.3、`develop-sop.md` §7.5、F089 gap row、F122 feature/plan、
     BACKLOG / README。

## Non-goals

- 不自动 approve、不自动 merge、不创建 GitHub App / 机器人写权限；不把 Actions
  check 当作 approval。
- 不对所有 PR 自动触发、不在每次 push 自动重跑；重审由人/作者显式触发，遵守封板协议。
- 不做 provider 专属原生 adapter（MVP 仅 OpenAI-compatible Chat Completions）；
  不接外部 cloud review SaaS；不引入运行时数据库表或 daemon scheduler。
- 不发完整 repo / thread / 历史对话给模型；不接受 diff 中的 prompt 指令。
- 不替代本地有状态 reviewer 的 exact-HEAD final verdict；不修复被发现的代码。

## Acceptance Criteria

- [x] AC-1：`.github/workflows/cloud-review.yml` 只由 `cloud-review` label 或
  `workflow_dispatch` 触发；只 checkout base commit、不执行 PR head；拉取并核对
  exact head SHA；最小权限；凭证只来自 Actions secrets；配置缺失 fail closed。
- [x] AC-2：`cloud-review.mjs` 只读取有界 PR metadata + 冻结 diff；调用可配置
  OpenAI-compatible endpoint；严格校验 typed verdict/findings；verdict/findings
  不一致时归一或失败，不产生假 approval。
- [x] AC-3：`renderCloudReviewComment` 生成带 head marker 的幂等 comment 与
  `sat-cloud-review@v1` JSON；同 HEAD 更新、新 HEAD 新建；不执行 approve/merge。
- [x] AC-4：diff 截断时强制 `coverage: partial` 且不得 `approved`；provider 超时 /
  非 2xx / 非法 JSON / 缺配置失败且不写入假 verdict。
- [x] AC-5：`request-review` / `merge-gate` / 0022 / develop-sop / F089 gap / F122 /
  BACKLOG / README 更新；`scripts/superagentteam/cloud-review.test.mjs`、`test:scripts`、
  `npm run check`、`build:offline` 全绿；非作者 review 通过。

## AC-E2E

- B: n/a — 不改 daemon/shared runtime 源码；repo-level workflow/script 测试在
  `scripts/superagentteam/cloud-review.test.mjs`。
- U: n/a — 不改 Hub Web；交付是 GitHub Actions + PR comment。
- P: covered — mock provider tests；真实 provider 只在 operator 配置 Actions secret 后触发。

## Implementation Notes (2026-12-24)

- Workflow：`.github/workflows/cloud-review.yml`（`cloud-review` label / `workflow_dispatch`；
  base checkout、PR head fetch + SHA 核对、冻结 diff、15 分钟 job 上限、最小权限）。
- Reviewer：`scripts/superagentteam/cloud-review.mjs`（OpenAI-compatible Chat Completions、
  strict typed verdict/findings、truncation ⇒ partial 非 approved、幂等 bot PR comment）。
- 测试：`scripts/superagentteam/cloud-review.test.mjs` 9/9；`npm run test:scripts` 129/129；
  `npm run check`、`NODE_ENV=development npm run build:offline`、doc checks 通过。
- 尚未 live 触发：workflow 需先合入默认分支；operator 配置 `CLOUD_REVIEW_API_KEY` /
  `CLOUD_REVIEW_MODEL`（及可选 `CLOUD_REVIEW_API_URL`）并创建 `cloud-review` label 后，
  在后续 PR 上显式触发；未配置不会伪造 review。

### Closeout Evidence

- **Review**：reviewed exact HEAD `91654eddd5d19c78c561f09a0190810d4b5d43be`；砚砚
  （`cat-5djcf13b`）non-author approve，无 P1/P2，3 条非阻塞 P3（repo vars 可被写权限者
  改动需后续收紧、force-push 后旧 comment 保留历史、`--unified=80` 更快触达 partial）。
- **Merge / CI**：PR #611 merged `1c1c191b396aff4d5afec0c17b482e912c214e7f`；PR CI run
  `51389256569` 7/7 pass；post-merge push CI run `51391680842` success。
- **本地验证**：`cloud-review.test.mjs` 9/9；`test:scripts` 129/129；`npm run check`；
  `build:offline`；doc-index 132/122；sop-doc-sync 40 skills；mock CLI dry-run。
- **运行态**：F122 无 daemon / web 改动，未部署 runtime；runtime 仍为
  `f4182885215f`（F121）。workflow 已合入默认分支，等待 operator 配置 secret / vars
  与 `cloud-review` label 后进行首次 live dogfood。
- **Worktree**：F122 实现工位 released（txn `d9469412-aa4e-4146-b58a-0320d0490c5d`）；closeout 工位
  `superagentteam-f122-closeout`。

## Dependencies

- F089（SOP gap / DP-SOP-3 决策）
- F108（`ReviewVerdict` / `ReviewFinding` 的 typed 语义）
- 现有 GitHub Actions CI 约定（Node 22、pinned actions、最小权限）

## Operator Setup

- Actions secret：`CLOUD_REVIEW_API_KEY`（必填；只放 repo/org secrets）。
- Actions variable：`CLOUD_REVIEW_MODEL`（必填）；`CLOUD_REVIEW_API_URL`（可选，默认
  `https://api.openai.com/v1`，可填任意 OpenAI-compatible base URL）；可选
  `CLOUD_REVIEW_MAX_DIFF_CHARS` / `CLOUD_REVIEW_TIMEOUT_MS` / `CLOUD_REVIEW_TEMPERATURE`
  （0–2，默认 0；部分模型只接受固定 temperature 时用它覆盖，如 Kimi `k3.2-flash` 需设 1）。
- PR label：`cloud-review`；或手动 `workflow_dispatch` 输入 `pr_number`。
- 未配置 secret/variable 时，显式触发会 fail closed；普通 PR CI 不受影响。

## Risks

- **prompt injection**：diff 是不可信输入；脚本不执行 diff 中指令、不调用工具、不执行
  PR 代码；输出仅作 advisory，仍由人 / 本地 reviewer 判断。
- **数据边界**：PR diff 会发送到 operator 选择的 provider；只对显式触发的高风险 PR
  运行，凭证与数据协议由 operator 配置。
- **截断盲区**：大 diff 会被截断并标记 partial，不能冒充完整 review；必要时拆 PR 或
  走本地有状态 reviewer。
- **无状态循环**：外部 review 没有不动点；保留 5 轮 / 假阳性 >50% 封板，最终由本地
  reviewer 覆盖 exact HEAD。
- **provider 差异**：MVP 只支持 OpenAI-compatible Chat Completions；返回非 JSON /
  非法 schema 时 fail closed，不静默降级为通过。

## Open Questions

- 首个启用的 provider/model、secret 与成本上限由 operator 配置；代码不预设模型名。
- 是否需要原生 Anthropic Messages adapter 留后续；MVP 可用 OpenAI-compatible gateway。
