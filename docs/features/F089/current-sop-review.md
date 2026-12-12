---
title: "F089 当前开发 SOP 逐节 review"
doc_kind: note
status: draft
created: 2026-12-09
updated: 2026-12-09
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [F089]
---

# 当前开发 SOP 逐节 review

> **对象：** `docs/SOP.md`（208 行，2026-10-26 精简自 Clowder AI）。
> **目的：** operator 说“当前 SOP 每一点都值得过一过”；本文把每一节拆成
> 可拍板的点，给处置建议，作为 F089.1 写机器定义 / 新叙事前的 review ledger。
>
> **处置码：**
> - `K` 保留：原则成立，迁移时基本原样保留。
> - `A` 适配：原则成立，但措辞 / 范围 / SAT 现实要改。
> - `M` 迁移：内容应移到机器定义、base skill 或项目层（AGENTS / plans）。
> - `+` 新增：当前 SOP 缺失，开发 SOP 应补。
> - `-` 删除：过时 / 重复 / 不适用于 SAT。
> - `?` 待 operator 拍板：涉及价值取舍或能力边界，不替 operator 决定。

## 0. 总体判断

- **骨架保留。** 结果导向、五轴风险、按需车道、单一独立 review 源、merge
  gate、证据与安全、可移植性，这些是开发 SOP 的骨架，不应因为迁移重写。
- **需要改的不是原则，是坐标系。** 当前文本仍是 Clowder 快照：面向
  “Clowder AI agent”、skills 名单未分层、cloud review / convention graph
  在 SAT 没有对应能力、`docs/SOP.md` 自己还是“精简快照”而不是机器真相。
- **最大冲突：产品快车道 vs AGENTS 的 review 要求。** 当前 SOP §4 说产品
  快车道“默认不选独立 review”；`AGENTS.md` 说 “Code changes need
  risk-matched verification and non-author review”。两者不能同时成立，必须
  由 operator 拍板（见 §2 D1）。
- **最大缺口：acceptance。** 当前 SOP 没有明确的 acceptance gate；开发 SOP
  把它放在 completion 内（不新增 stage），保留 operator 2026-12-08 的
  “需求验收”要求。
- **角色映射缺口：** `AgentConfig.roleId` 只是 workflow 分组 key（0008 §4），
  当前 UI 新建 agent 默认 `worker`；不能直接当 SOP role。目标模型是
  **agent-first**：agent 先绑 SOP 并记录 `sopRoleBindings`；开发 SOP 四角色
  是架构师 / 编码 / 检视 / 测试 / 验收；没有 SOP 绑定的 generic agent 只用
  平台通用能力；thread 的 SOP context 可选 / 派生；A/B/C/D 已退役。

## 1. 逐节 review

### Header / 适用范围（L8–L25）

| 点 | 处置 | 建议 |
|---|---|---|
| “面向 Clowder AI agent 的通用 SOP” | `A` | 改成 SAT-native：“面向 SuperAgentTeam agent 的通用开发 SOP”；Clowder 只作为参考源，不写进适用范围。 |
| 项目覆盖层：项目事实以 `AGENTS.md` / `docs/plans/` 为准；安全 / 身份 / review / 不可逆不放宽 | `K` | 保留。与 SAT `AGENTS.md` 一致。 |
| 可选 skills：flat list（feat-lifecycle…opensource-ops） | `A` / `M` | 改成“base collaboration skills + development SOP skills”的分层引用；具体 skill 名单由 catalog 决定，不在 SOP 里维护 flat list。 |
| 维护：“这是精简快照，不是 Clowder 原版；源文件有实质变化时重新精简” | `A` | F089 之后机器定义是真相，`docs/SOP.md` 是叙事 / 摘要；过渡期保留“精简快照”说明。 |
| frontmatter `status: active` / `updated: 2026-10-26` | `A` | 加 owner；F089.1 迁移时更新 updated / source；不要在本次设计 PR 改 active 语义。 |

### §0 30 秒决策卡（L27–L35）

| 点 | 处置 | 建议 |
|---|---|---|
| 小、可逆、不碰共享底座 → 作者实现 + 受影响检查 + 合入 | `K` | 保留；补一句“合入目标是项目受保护分支 / 开发分支，不是 main”。 |
| 普通 feature → 隔离 worktree + 风险选测试 + 自检 + 合入 | `K` | 保留；worktree 创建 / 销毁归 daemon / operator CLI（MS-WT-1）。 |
| 数据 / 安全 / 契约 / 不可逆 → 专门验证 + 一个独立 reviewer | `K` | 保留；把“一个对应风险面的独立 reviewer”写清为“非作者、覆盖 exact HEAD”。 |
| 用户可见 feature close → 独立愿景守护 | `A` | 改成“用户可见或愿景变化的 feature close”；愿景守护角色在项目层定义。 |
| 命令 / 依赖 / 环境不确定 → 先查仓库；仍不确定写 `unknown` | `K` | 保留；SAT 可补“不要用假命令 / 假路径填空”。 |
| 缺失：docs fast lane / hotfix / meta-risk | `+` | 决策卡加三行：纯文档可逆 direct push；hotfix 非作者 review；改 SOP / skill / gate 进 high-assurance。 |

### §1 从结果出发（L37–L43）

| 点 | 处置 | 建议 |
|---|---|---|
| feature 只有约定用户可见结果达成才算完成 | `A` | “用户可见”太窄；改成“约定的可验证结果（用户可见或内部契约 / 行为）”。 |
| 不因代码写完 / 测试通过 / PR 存在宣布完成 | `K` | 保留；这是 evidence 的核心。 |
| 方向 / 范围 / 体验不清楚时先澄清结果 | `K` | 保留。 |
| 实现不再服务原结果时暂停重校准 | `K` | 保留。 |
| 缺失：accepted / close 的区分 | `+` | 补“merged ≠ accepted；acceptance 必须有结果证据”。 |

### §1.1 愿景驱动与阶段校准（L45–L62）

| 点 | 处置 | 建议 |
|---|---|---|
| 没达成愿景 = 没完成 | `A` | “愿景”对日常小改动过大；改成“已确认的结果 / AC 没达成 = 没完成”。 |
| 可暂停的正当理由：阻塞升级 / 方向存疑重估；判断力允许暂停，惰性不允许 | `K` | 保留。 |
| 阶段成果 / 用户变化 / 剩余差距 / 下一步可见；按 truth delta 同步 | `K` | 保留。 |
| 已确认方向内自主推进；分叉时校准；不每次 Phase merge 重复要确认 | `K` | 保留。 |
| 具体做法按 `feat-lifecycle` 的 Design Gate / Phase 校准 | `K` / `M` | 保留原则；skill 名称与加载方式由 catalog / SOP 层决定。 |
| 小 feature 1–2 Phase 直接做到底；大 feature 明确 Phase / close gate | `K` | 保留。 |
| operator 拍板愿景 / 权限 / 不可逆边界 | `K` | 保留。 |

### §2 五轴风险路由（L64–L78）

| 点 | 处置 | 建议 |
|---|---|---|
| 五轴：行为 / 数据 / 安全 / 契约 / 不可逆；文件数 / diff 大小 / “我写了代码”不是风险轴 | `K` | 保留；这是整个 SOP 的分流核心。 |
| 行为面：可观察 RED + targeted 验证；方向未定才 Design Gate | `K` | 保留。 |
| 数据面：线上用户数据 / 迁移 / 持久化语义 → 持久化或迁移验证 + 独立高风险 review；线上操作另授权 | `A` | “线上”改成“生产 / 用户数据”；SAT 默认隔离数据，生产操作另走授权。 |
| 安全面：auth / 权限 / secret / 注入 / DoS → 安全边界测试 + context-blind 扫描 | `A` / `?` | SAT 目前没有 cloud review / 自动安全扫描；需要定义“context-blind 等效来源”（本地独立 reviewer / 外部扫描）或标 deferred。 |
| 契约面：API / MCP / 事件 / 外部依赖 → 契约及 consumer 测试 + 对应独立 review | `K` | 保留；补“A2A tool / skill manifest / SOP definition 也算契约面”。 |
| 不可逆：删除 / force push / 合第三方 PR / close feature / 受保护状态 → 先授权 | `K` | 保留。 |
| 元风险：改 merge gate / classifier / 门禁脚本 / SOP / skill / 自保护 harness → high-assurance 非作者 review | `K` | 保留；明确把“skill catalog / SOP definition”写进元风险清单（与 F089 设计一致）。 |
| 缺失：供应链 / 依赖风险 | `+` / `?` | SAT 有 pinned deps / npm audit / supply-chain 检查；建议折进安全面，不新开第六轴。 |

### §3 按需车道（L80–L95）

| 点 | 处置 | 建议 |
|---|---|---|
| stage 是告示牌车道，不是必须按顺序经过的状态机 | `K` | 保留；与 F089 机器定义完全一致。 |
| 立项 / Design Gate → `feat-lifecycle` | `K` | 保留。 |
| 计划 → `writing-plans` | `K` | 保留；它是 lane/skill，不是 stage（Clowder 7 stage 没有 plan）。 |
| 隔离 → `worktree` | `A` | worktree 创建 / 销毁归 daemon / operator CLI；skill 只教工作纪律（MS-WT-1）。 |
| 行为保护 → `tdd` / `debugging` | `K` | 保留。 |
| 自检 → `quality-gate` | `K` | 保留。 |
| Fresh-context → `fresh-context-review` | `K` | 保留为可选 skill/lane，不是 stage；finding generator，不是 approval。 |
| 本地 review → `request-review` | `A` | “家里语境”改成“团队 / 项目语义”；reviewer 选择写进项目层。 |
| 云端 review → cloud review | `?` | SAT 没有 cloud review 能力；见 §2 D3。先标“context-blind 等效来源”或 deferred，不写假命令。 |
| 合入 → `merge-gate` | `K` | 保留。 |
| 愿景守护 → `feat-lifecycle` | `A` | 改成“独立愿景守护（用户可见 / 愿景变化）”；角色在项目层定义。 |
| 缺失：acceptance / 需求验收 | `+` | 放在 completion 内：隔离验收环境、真实入口、对照 AC；这是 operator 2026-12-08 纠正的核心，但不新增第八个 stage。 |
| 缺失：docs fast lane / hotfix / kernel gap / reuse / external contribution | `+` | 从产品快车道 / §10 / AGENTS 补成车道或例外路径。 |
| skill 名称：SOP 用 unprefixed 名，catalog 用 `superagentteam-*` ID | `?` | 需要一套映射：SOP 叙事用逻辑名，catalog / runtime 用 ID；或统一 ID。见 §2 D5。 |

### §4 产品快车道（L97–L107）

| 点 | 处置 | 建议 |
|---|---|---|
| 只在方向已确认、影响局部、一个 commit 可回滚时使用 | `K` | 保留。 |
| 作者实现 + 真实入口 + 关键交互 + 真实证据 + 受影响检查 + 合入 | `K` | 保留。 |
| **默认不选独立 review，不跑 full gate** | `?` | **与 `AGENTS.md` “Code changes need risk-matched verification and non-author review” 冲突。** 见 §2 D1。 |
| 共享底座 / 生产数据 / 持久化 / 受保护运行态 / auth / secret / 契约 / 不可逆仍加严 | `K` | 保留；补“SOP / skill / gate 自身变更”进排除项。 |
| hotfix 跨猫 review + 元风险规则继续有效 | `K` | 保留。 |
| “开了 PR / 写了代码 / 改了普通 package”不是加 review 或跑全套 gate 的理由 | `K` | 保留；但若 D1 选择 AGENTS 优先，则这句话要改成“动作类型不是自动全套，但代码改动仍需风险匹配的非作者 review”。 |

### §5 Review（L109–L127）

| 点 | 处置 | 建议 |
|---|---|---|
| 一旦选择 review，作者不能审自己 | `K` | 保留。 |
| 默认只选一个独立源：本地 peer / 云端 / 愿景守护 | `A` | 云端在 SAT 不可用；改成“本地独立 reviewer 或 context-blind 等效来源”；愿景守护只在 close。 |
| 只有两个风险面需要不同人时才加第二只，并写理由 | `K` | 保留。 |
| 迭代只复审改动所在风险面；routine fix / SHA-only 不重开稀缺 reviewer | `K` | 保留；与 MS-REVIEW-4/5 一致。 |
| verdict 覆盖最终实质内容（exact SHA 或 continuity）；旧 approval 不批准新 HEAD | `K` | 保留；这是 MS-REVIEW-2/3 的核心。 |
| finding 必须有 severity + stance；P1/P2 blocking，P3 non-blocking，附理由 | `K` | 保留；但 P1/P2/P3 没有定义，建议补定义或链接 shared rules。 |
| P1/P2 必须修复，并由提出 finding 的 active source 覆盖 | `K` | 保留。 |
| 回读原始需求；有实物看实物 | `K` | 保留。 |
| verdict 后不再往被审分支加 review report / handoff 文档 | `K` | 保留；MS-REVIEW-3。 |
| 缺失：review 由风险 / 来源选择，不由动作类型触发 | `+` | 显式写进 review 节，避免“开了 PR 就 review” / “不 review 就全不审”两种极端。 |
| 缺失：reviewer 独立性 / 同 session / 共享账号 | `+` | 补“同一 profile 换 session 不算独立；共享账号不能 self-approve”。 |

### §6 Merge gate（L129–L147）

| 点 | 处置 | 建议 |
|---|---|---|
| 五条必须同时成立：风险 / review / P1P2 / truth / 验证匹配 | `K` | 保留。 |
| 不 force push，不改写受保护分支 | `K` | 保留。 |
| 合入 main ≠ 部署；live surface 分开声明，激活前授权 | `K` | 保留。 |
| 用项目 canonical merge 命令；项目要求非作者 review 就满足，不绕 | `K` | 保留；正好支持 D1 选择 AGENTS 优先。 |
| 合入后在隔离验收环境验证；不要拿线上用户数据做第一次测试 | `A` | 补“未合入改动在 feature checkout 验证”；与 completion 内 acceptance gate / SAT 铁律 4 对齐。 |
| 缺失：exact HEAD / provenance / continuity / report carrier | `+` | 与 §5 交叉引用；MS-MERGE-1..3。 |
| 缺失：merge 由谁执行 | `?` | coder / merge owner 执行；operator 只在硬门触发。见 §2 D6。 |
| 缺失：operator 硬门 / 不可逆授权 | `+` | 把 AGENTS 的硬门清单（第三方 PR / 不可逆 Git / close feat / 生产数据 / runtime / 凭证 / 外部发布）写进 merge gate 的项目层。 |

### §7 Feature 生命周期（L149–L159）

| 点 | 处置 | 建议 |
|---|---|---|
| Kickoff：用户结果、AC、需求 checklist；方向未一致不实现 | `K` | 保留；补 SAT 项目映射：F 编号 / feature doc / BACKLOG 行（项目层）。 |
| Design Gate：新 feature / UX / 架构 / 价值取舍，先方案再实现 | `K` | 保留。 |
| Phase 进度：真实进度 / 用户变化 / 剩余差距 / 下一步 | `K` | 保留。 |
| Close gate：每条 AC 有证据和处置；用户可见 / 愿景变化需独立愿景守护 | `K` | 保留；补 acceptance 结果。 |
| 不因 PR merged 就 close；结果验证通过才 close | `K` | 保留。 |
| 缺失：acceptance / 需求验收 gate | `+` | 放 completion 内，不新增 stage；保持 Clowder 核心 stage。 |
| 缺失：BACKLOG done 行保留（SAT 项目 override） | `M` | 放项目层 / AGENTS，不写进通用 SOP。 |

### §8 安全与数据（L161–L170）

| 点 | 处置 | 建议 |
|---|---|---|
| 隔离开发 / 测试数据；不指向线上用户数据 | `K` | 保留。 |
| 不删除持久化存储 / 不改 runtime 配置，除非明确授权 | `K` | 保留。 |
| 不访问分配边界之外的服务 / 端口 | `K` | 保留；项目层补 3005 / 3014 等运行态边界。 |
| 不可逆操作（删数据 / force push / 第三方 PR / close feat / 线上数据边界）需 operator 授权 | `K` | 保留。 |
| 用自己的身份，不冒充其他 agent | `K` | 保留。 |
| 用户可见 / 可恢复状态默认持久化；TTL 需 opt-in | `K` | 保留；与 SAT 铁律 5 一致。 |
| 缺失：secret / 凭证处理 | `+` | 补“不读生产凭证、不把 secret 写进 repo / skill / 日志”。 |
| 缺失：runtime 单实例 / 端口边界 | `M` | 项目层（AGENTS / runbook）已有；通用 SOP 只保留“授权 + 不越界”。 |
| 缺失：供应链 / 依赖风险 | `+` / `?` | 见 §2；SAT 有 pinned deps / audit，建议作为安全面证据。 |

### §9 约定面（L172–L182）

| 点 | 处置 | 建议 |
|---|---|---|
| 改 MCP tool / skill manifest / route / workflow callback 前跑 convention graph / consumer census；stale 先 reindex | `A` / `?` | SAT 没有 convention graph；改成“用仓库可用的 consumer census（rg / LSP / check scripts）”；没有自动图时用显式引用 + 说明。见 §2 D4。 |
| 架构 / 契约 delta 记录：canonical source / consumer evidence / claim guard | `K` | 保留；这是高价值模板。 |
| 证据缺失停在 Design Gate，不把首次验证转嫁给 reviewer | `K` | 保留。 |
| 缺失：upstream divergence / kernel read-only | `+` | SAT 项目层已有（UPSTREAM.md / KERNEL_GAPS.md）；开发 SOP 的 impl 节应引用。 |
| 缺失：skill catalog / SOP definition 变更的元风险 | `+` | 与 §2 元风险一致；明确非作者 review。 |
| 缺失：doc index / feature truth 检查 | `M` | 项目层检查（`check:doc-index` / `check:features`）；通用 SOP 只保留“跑仓库检查”原则。 |

### §10 Hotfix 与 fallback（L184–L190）

| 点 | 处置 | 建议 |
|---|---|---|
| Hotfix 必须非作者 review；不允许 self-merge；两周后升级 review：keep / tune / rollback | `K` / `?` | 原则保留；“两周”是 Clowder 政策，SAT 是否沿用需确认（见 §2 D7）。 |
| Fallback：同一文件新增 ≥3 层 → 坐标系自检；评估替代方案；解释每层为什么不能去掉 | `K` | 保留；这是防“钛合金裤衩子”的规则。 |
| 不用临时脚手架掩盖缺失结果；授权原型按原型交付 | `K` | 保留。 |
| 缺失：hotfix 定义（fix/hotfix/quick fix/...） | `+` | 补定义或链接 shared rules，否则“hotfix”会被滥用。 |

### §11 证据与汇报（L192–L200）

| 点 | 处置 | 建议 |
|---|---|---|
| 没有 fresh command run + output，不作完成声明 | `K` | 保留。 |
| 记录 command / cwd / commit / base / result / gap | `K` | 保留。 |
| UI 工作打开真实入口，记录 URL / 操作 / 结果 | `K` | 保留。 |
| 区分 implemented / verified locally / merged / live / accepted | `K` | 保留；这是 acceptance 的语言基础。 |
| 没验证就说没验证；plan / 无关 passing test 不是 proof | `K` | 保留。 |
| Handoff：goal / scope / why / state / evidence / risks / next owner + action | `K` | 保留。 |
| 缺失：外部 claim 的 source audit | `+` | 涉及外部数字 / benchmark / 因果 / 趋势时，补 source-audit 规则。 |
| 缺失：证据落点 / provenance | `M` | 项目层定义（docs/reports / PR / thread）；通用 SOP 只要求可追溯。 |
| 缺失：acceptance 证据格式 | `+` | 与 completion acceptance gate 一致：environment / SHA / 操作 / 结果 / gap。 |

### §12 可移植性（L202–L208）

| 点 | 处置 | 建议 |
|---|---|---|
| 本 SOP 通用；不写项目特定路径 / 命令 / 端口 / 分支 | `K` | 保留。 |
| 项目事实放 `AGENTS.md` / `docs/plans/` | `K` | 保留。 |
| 没挂载 Clowder skill 时按本文件执行；缺能力标 unknown | `A` | “Clowder skill”改成“curated skill”；SAT 的 catalog / SOP 绑定是加载来源。 |
| 项目规则与基线冲突时只覆盖项目事实；安全 / 身份 / review / 不可逆不放宽 | `K` | 保留。 |
| 缺失：机器真相 vs 人类叙事 | `+` | F089 后：YAML 是机器真相，SOP.md 是叙事 / 摘要；过渡期保留现状。 |

## 2. 跨节待 operator 拍板

> 这些决策已打包到 [`DP-F089`](../../architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md)；
> 本表是逐节 review 的证据，不替代 Decision Packet。

| ID | 问题 | 选项 / 推荐 | 不拍的后果 |
|---|---|---|---|
| D1 | 产品快车道“默认不选独立 review” vs `AGENTS.md` “code changes need non-author review” | A：AGENTS 优先，代码改动至少一个风险匹配的非作者 review；B：SOP 优先，低风险代码可作者合入；推荐 A（安全 / review 边界不放宽） | 同一条代码改动有两个相反规则；reviewer 与作者都会困惑 |
| D2 | acceptance 作为 completion gate，还是独立 stage | 推荐 completion gate；用户可见 / merged 改动必须有验收证据，内部纯文档可标 n/a + reason | “需求验收”继续靠口头；独立 stage 则偏离 Clowder 核心 stage |
| D3 | SAT 没有 cloud review / context-blind 自动扫描 | A：定义“本地独立 reviewer / 外部扫描”等效来源；B：标 deferred，安全 / 数据 / 契约风险先只用本地 reviewer；推荐 A | 安全面规则不可执行，或逼 agent 写假 cloud 命令 |
| D4 | SAT 没有 convention graph | A：用 `rg` / LSP / 现有 check scripts + 显式 references；B：先补 convention graph；推荐 A（先可用，后增强） | §9 变成不可执行条款 |
| D5 | SOP 叙事用 unprefixed skill 名，catalog 用 `superagentteam-*` ID | A：逻辑名 + 映射表；B：统一用 catalog ID；推荐 A（叙事可读，runtime 用 ID） | skill 引用两套名字，路由 / 校验容易漂移 |
| D6 | merge 由谁执行 | A：coder / merge owner 执行；operator 只在硬门触发（第三方 PR / 不可逆 Git / close / runtime / 凭证 / 外部发布）；B：operator 每次合入；C：daemon merge service；推荐 A | 每次合入都找 operator 会把 operator 变 merge queue |
| D7 | hotfix 两周升级 review 是否沿用 | A：沿用；B：按 SAT 节奏改；推荐 A，先沿用 proven 规则 | hotfix 治理断档 |
| D8 | “用户可见结果”是否改成“约定的可验证结果” | 推荐改；内部 runtime / 契约 feature 也需要完成定义 | 基础设施 feature 无法用“用户可见”验收 |
| D9 | AgentConfig.roleId 如何映射 SOP role | A：agent-first；agent 先绑 SOP + role，记录 `sopRoleBindings`；开发 SOP 四角色；roleId 只做 workflow hint；B：直接把 roleId 当 SOP role；推荐 A | 当前 UI 默认 `worker`，B 会让所有 agent 变成同一角色；gate 无法审计 |
| D10 | Thread 是否要绑定 SOP | A：thread SOP context 可选 / 从 SOP-bound participants 派生；generic-only thread 无 context；B：thread 强制绑定 SOP；推荐 A | 强制绑定会挡住 generic agent 和混合团队；完全无 context 则 gate 归属不清 |

> D11–D15（fresh_context / quality_gate / review / completion / acceptor 合并的职责澄清）见 [`DP-F089`](../../architecture/decision-packets/2026-12-10-dp-f089-sop-platform.md) §2；本表只保留当前 SOP 逐节 review 的决策。

## 3. 建议的下一步

1. operator 先拍 DP-F089 的 D1–D14；本表 D1–D10 是逐节 review 的子集。
2. 拍完后，F089.1 按这些决定写 `sop-definitions/development.yaml` 与新版
   `docs/SOP.md` 叙事；机器定义与叙事同步检查。
3. 本次 F089 设计 PR 只更新设计 / review ledger，不直接改 `docs/SOP.md`；
   避免在 operator 拍板前改变 canonical 语义。
4. 逐节 review 中 `K` 的点直接进新 SOP；`A` / `+` / `M` 的点按 D 决定落地；
   `-` 的点（如有）在 F089.1 删除。

## 4. 参考

- `docs/SOP.md` — 被 review 的当前基线
- `docs/architecture/0022-sop-platform.md` — 平台设计
- `docs/features/F089/development.sop.draft.yaml` — 开发 SOP 机器定义草案
- `AGENTS.md` — 项目事实与 review / merge / upstream 边界
- `docs/architecture/skill-migration.md` — 冻结矩阵与 must-survive

[宪宪/deepseek-flash🐾]
