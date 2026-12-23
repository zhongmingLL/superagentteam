---
title: "Clowder 开发 SOP → SAT 开发 SOP 隔离映射"
doc_kind: note
status: active
created: 2026-12-14
updated: 2026-12-14
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089, F092]
---

# Clowder 开发 SOP → SAT 开发 SOP 隔离映射

> **目的。** 回答“SAT 的 `docs/sop/develop-sop.md` 为什么和 Clowder 的
> `docs/SOP.md` 差别很大”，把差异从“漏抄 / 漂移”变成有据的隔离设计。
>
> **比较对象。**
> - 调研源（只读）：Clowder AI `docs/SOP.md`，2026-10-23，553 行。
> - SAT 迁移快照：本仓 `docs/SOP.md`，2026-10-26，208 行，精简自 Clowder；保留为
>   迁移参考，不是 SAT 运行时叙事。
> - SAT 运行时叙事：`docs/sop/develop-sop.md`（2026-12-14 当前版，自包含、不引用 Clowder 文档）。
> - SAT 机器真相：`sop-definitions/develop-sop.yaml`、`assets/sop-assets/develop-sop/workflow-triggers.yaml`（F094 起）；
>   F092 选人 / gate 规则由 daemon 运行时执行。

## 0. 结论先行

两者共享同一套开发骨架：结果导向、五轴风险路由、按需车道、非作者 review、
merge gate、证据与安全、hotfix / fallback。差异来自三类：

1. **SAT 平台契约不同**：SAT 有机器定义、三层 skill、thread 绑定、F091 system
   prompt、F092 动态选人与单点 gate 记录、completion 内 acceptance gate；Clowder
   是文档 + 告示牌 + 全局 skill 路由。
2. **SAT 项目规则更严**：DP-SOP-1 规定 SAT 代码改动必须有风险匹配验证 + 至少一个
   非作者 review，Clowder 的“产品快车道默认不选独立 review”不采用；分支、命令、
   kernel / upstream / reuse 规则也不同。
3. **Clowder 仓库专属车道**：F303 / F242、Artifact-only PR、双仓同步与 Release
   Provenance、社区 issue 运营、env-registry、pnpm 工具链等，SAT 没有对应机制，
   明确不采用。Runtime 单实例保护与 Alpha 验收通道 SAT 也有对应机制，但按 SAT
   运行面（`3005/3014`、`superagentteam-runtime`、`superagentteam-alpha`
   `3007/3016`）改写进 `develop-sop.md` §2 / §3，不照搬 Clowder 实现。

## 1. 逐项映射

处置码：**保留** = 原则 / 机制直接沿用；**改写** = 原则成立但换成 SAT 载体 / 规则；
**不采用** = Clowder 仓库专属或 SAT 无对应能力；**后置** = 已决定方向，待单独 feature。

| # | Clowder `docs/SOP.md` | 处置 | SAT 落点 / 机制 | 理由 |
|---|---|---|---|---|
| 1 | 愿景驱动、阶段校准、小 Feature 直接做到底 | 改写 | `develop-sop.md` §0 / §0.1；D15 | 保留“愿景驱动（核心原则）”+ truth delta；结果定义为“约定的可验证结果”（用户可见结果，或可验证的内部契约 / 行为）；立项流程落到 SAT `Fxxx` / feature doc / `BACKLOG.md` |
| 2 | Runtime 单实例保护（P0；3003/3004、shared-rules §12） | 改写（SAT 自有机制） | `develop-sop.md` §2；`docs/runbooks/F033-local-runtime.md`；daemon `daemon.lock` writer fence + `boot-ledger.jsonl` + `runtime` CLI | 原则保留（单实例、显式授权、未合入改动不进 runtime）；SAT 用 `3005/3014`、`superagentteam-runtime`、独立 data/env、identity-verified `end` 与 `runtime-state.json`，不复制 Clowder 端口、`shared-rules` 文本与命令 |
| 3 | Alpha 验收通道（3011/3012/4111 + Redis 6397；`alpha:start/sync/status`） | 改写（SAT 自有 Alpha 栈） | `develop-sop.md` §3；`docs/runbooks/F033-local-runtime.md` 的 test/acceptance stack（`superagentteam-alpha`、`3007/3016`、`~/.superagentteam-alpha/data`、`alpha.env`） | 保留“已合入改动在隔离验收栈验证、runtime 不作验收靶子”的原则；SAT 用 `superagentteam-alpha` checkout + 统一 `runtime` 入口，不引入 Clowder alpha 脚本 / 端口 / Redis |
| 4 | 五轴风险判断（行为 / 数据 / 安全 / 契约 / 不可逆） | 保留 | `develop-sop.md` §5；`sop-definitions/develop-sop.yaml` | 五轴是共用核心；SAT 把供应链 / 依赖归入安全面，契约面补 A2A tool / skill manifest / SOP definition，元风险补 SOP 定义与 skill catalog |
| 5 | 产品快车道：低风险代码默认不选独立 review | 不采用（DP-SOP-1） | `develop-sop.md` §1 / §6 / §7.6；`sop-definitions/develop-sop.yaml` lanes + review / merge rules | SAT 代码 / 第一方执行面改动始终需要风险匹配验证 + 至少一个非作者 review；只有 docs / 机械改动可走 fast lane。Clowder 的“低风险代码可跳过 review”与 SAT `AGENTS.md` 冲突 |
| 6 | Architecture / contract delta admission（F303 三 trigger） | 不采用；保留通用证据模板 | `develop-sop.md` §9 | F303 是 Clowder 的 consumer / authority / preservation trigger set；SAT 走约定面预检 + 契约面测试 + `canonical source / consumer evidence / claim guard`，不设 F303 trigger |
| 7 | 按需车道（stage 是告示牌） | 保留 + 改写 | `develop-sop.md` §6；`sop-definitions/develop-sop.yaml` stages | SAT 固定 6 stages（kickoff / impl / quality_gate / review / merge / completion）；`plan`、`fresh_context` 是 lane / skill，`acceptance` 是 completion 内 gate（DP-SOP-2 / DP-SOP-9）；stage 仍是告示牌，不是串行状态机 |
| 8 | Review 去叠加、单一独立验证源、不因 SHA-only 重开 | 保留 | `develop-sop.md` §7.5；`superagentteam-request-review` / `receive-review` / `merge-gate` skills | 默认一个非作者独立验证源、只复审改动风险面、旧 approval 不批准新实质 HEAD 仍然成立；SAT 在此之上叠加 DP-SOP-1 的“代码改动必须有至少一个非作者 review”下限，以及 F092 reviewer 模型多样性选择 |
| 9 | Sol 测试（完美遵从后系统是否仍更好） | 保留 | `develop-sop.md` §7.5 | 规则质量自检：不能稳定回答“是”的 `must` 应删除或降为建议；安全 / 授权 / 真实性边界优先机器化 |
| 10 | 约定面改动预检（F242 convention graph 命令） | 后置 + 改写（DP-SOP-13） | `develop-sop.md` §9 | convention graph 由单独 future feature 推进；SAT 当前用 `rg` / LSP / check scripts + 显式 references，并保留 `canonical source / consumer evidence / claim guard` 记录 |
| 11 | Co-Creation Docs Lane（`classify:co-creation-docs` + direct push） | 改写 | `develop-sop.md` §6；`superagentteam-co-creation-docs` skill；`AGENTS.md` | SAT 保留“只 review 不落盘”与“授权落盘”、docs fast lane；不引入 Clowder classifier 脚本。SAT `AGENTS.md` 规定 W0a 保护生效后 docs 默认短 PR，除非 operator 明确授权 direct docs push |
| 12 | remote review 触发（cloud review 产品） | 改写（DP-SOP-3） | `develop-sop.md` §7.5；`docs/architecture/0022-sop-platform.md` §6.3 | Clowder cloud review 产品不采用；SAT 用 GitHub Actions 自建 context-blind review（F122：`cloud-review` label / `workflow_dispatch` + typed PR comment），未配置 secret / 失败时用本地独立 reviewer / 外部扫描 fallback；review 来源按风险选，不默认叠加 |
| 13 | 最小安全 direct-main | 改写 | `develop-sop.md` §6；`AGENTS.md` Git and review | SAT 的受保护开发分支是 `superagentteam-work`，`main` 是 pi release baseline；docs 可在可逆且保护规则允许时 direct push，代码始终 PR + 非作者 review |
| 14 | Artifact-only PR merge-gate（F192 10 条硬条件） | 不采用（仓库专属） | — | Clowder scheduled eval 自动 verdict PR 的专用 fast path；SAT 没有同类自动 verdict PR 流水线，不迁移 10 条特殊条件。若未来引入同类流水线再单独立项 |
| 15 | Reviewer 配对规则（猫 / 账号 / 共享 GitHub admin merge） | 改写（F092） | `develop-sop.md` §4.1 / §7.5 | SAT 的 role ≠ 猫；reviewer / acceptor 由 catalog 候选池 + F092 模型多样性排序动态选，硬约束是非作者 / 非实现 coder；不把猫名、共享账号或 admin merge 策略写进 SOP |
| 16 | 代码质量工具（pnpm / Biome / dir-size / deps） | 改写 | `develop-sop.md` §8；`AGENTS.md` Commands | SAT 使用 npm workspaces、`npm run check`、`npm run check:web`、`build:offline`、`./test.sh`、targeted workspace tests、`check:doc-index`、`check:sop-definitions` 等；不迁 Clowder pnpm 命令与脚本名 |
| 17 | 环境变量注册（env-registry + Console 环境页） | 不采用 | — | Clowder 的 Console 环境页要求注册 `process.env` 引用；SAT 没有对应 UI / 管线，不引入空规则 |
| 18 | 文档规范（frontmatter / 真相同步 / 归档） | 改写 | `AGENTS.md`；`docs/README.md`；`check:doc-index` | SAT 文档以 `docs/` 为真相源，有 frontmatter、docs 索引与 `check:doc-index`；feature / BACKLOG 规则见 `AGENTS.md`（done 行保留） |
| 19 | 开源社区 Issue 处理（F059；triage / community-pr / label 规范） | 不采用；外部贡献走 `opensource-ops` | `superagentteam-opensource-ops` skill | Clowder 开源仓的社区 triage、label 与 sync 流程不适用于 SAT；SAT 外部 PR / issue 按 `opensource-ops` 做 author / custody grounding |
| 20 | Hotfix Lane（sync-hotfix / cherry-pick / 两周升级 review） | 改写（DP-SOP-14） | `develop-sop.md` §6 / §7.6 | 保留 hotfix 必须非作者 review、不允许 self-merge、两周内 keep / tune / rollback 升级 review；不迁 Clowder 双仓 sync-hotfix 与 cherry-pick 流程 |
| 21 | Full Sync Gate / `sync:train` / Durable train recovery（F308） | 不采用（仓库专属） | — | SAT 是单仓；发布是单独的 `main` release PR，不存在 source → public 双仓同步、冻结切面与 reconciliation |
| 22 | Release Provenance（三点映射 / `publish-release-tag.sh`） | 不采用（仓库专属） | — | 属于 Clowder 双仓发布工作流；SAT release 规则见 `AGENTS.md` |
| 23 | Issue Label 命名规范 | 不采用 | — | 与 SAT 开发流程无关 |

## 2. SAT 新增（Clowder `docs/SOP.md` 没有）

| 能力 | SAT 机制 | 来源 |
|---|---|---|
| SOP 机器定义 + schema / secret / membership / revision 校验 | `sop-definitions/develop-sop.yaml`、`npm run check:sop-definitions`、generated shared type | F089.1 |
| 三层 skill 架构 + catalog 分层 + SOP assets | base skills → SOP skills（按 SOP 注入全部）→ task skills（v2）；`assets/sop-assets/develop-sop/workflow-triggers.yaml` | F089.2 / F089.3 |
| agent-first + thread 显式 SOP 绑定、版本 pin、rebind session seal | `AgentConfig.sopDefinitionId + roleId`；`ThreadSopBinding`；`SopTurnTrace`；revision drift warning | F089.3 |
| 四角色与 stage → role 映射 | architect / coder / reviewer / acceptor + operator 硬门；6 stages + gate authorities | F089 / DP-SOP-5/6 |
| 主架构师 + 动态选人（F092） | thread 创建 / 绑定设主架构师；coder 按 `requiredCapability` + `capabilityTier`；reviewer / acceptor 按模型多样性且排除 author / coder；无候选 fail closed | F092.1 / F092.2 |
| 多架构师讨论 + 单点 gate 记录 | `multi_mention` architect role target + `sopDiscussion.trigger`；`superagentteam_record_sop_gate`（signer + provider/model + evidence + exactRevision + consulted） | F092.3 |
| thread 创建时设置主架构师 | `POST /api/threads` 可选 `sopBinding`；Hub `NewThreadDialog` 主架构师下拉 | F092.4 |
| 硬失败上报与换人交接 | 自动重试 3 次（4 attempts）→ 唤醒上一棒并给 alternatives / `excludeAgentIds`，无替代则 `@operator`；不自动升 tier | F092.5 |
| System prompt 组装与 stage 告示牌 | F091 builder（L0 / identity / A2A / governance / role contract）；`sop_binding_json.bulletin` + `superagentteam_update_workflow_stage` | F091 / F089.4 |
| completion 内 acceptance gate | acceptor 负责；对照 AC 与“约定的可验证结果”；隔离环境；独立愿景守护 | DP-SOP-2 / DP-SOP-15 |
| SAT 项目边界 | Fxxx / BACKLOG（done 行保留）、kernel read-only + `KERNEL_GAPS.md`、upstream divergence + `UPSTREAM.md`、`docs/reuse/` 卡片、task-first legacy 冻结 | `AGENTS.md` / 0022 |

## 3. 维护规则

- **Clowder SOP 有实质变化时**：对照本表重跑隔离评审，只吸收与 SAT 目标一致且
  不引入 Clowder 仓库假设的部分；改判必须更新本文件与 `docs/sop/develop-sop.md`
  对应段落。
- **SAT SOP 有变化时**：先改 `sop-definitions/develop-sop.yaml`（机器真相），同步
  `docs/sop/develop-sop.md`、`sop-assets/develop-sop/workflow-triggers.yaml`，
  跑 `npm run check:sop-definitions` 与 `npm run check:doc-index`；若改判隔离边界，
  更新本文件。
- **文件角色固定**：`docs/sop/develop-sop.md` = SAT 运行时叙事；
  `sop-definitions/develop-sop.yaml` = 机器真相；`docs/SOP.md` = Clowder 迁移快照
  （不是 SAT 运行时叙事）。
- **narrative 自包含**：`docs/sop/develop-sop.md` 不写 Clowder / `docs/SOP.md` /
  本映射相关的引用；隔离理由只维护在本文件。
