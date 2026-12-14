---
title: "DP-F092: 多 agent 开发 SOP — 选人策略与模型多样性拍板包"
doc_kind: decision-packet
status: decided
created: 2026-12-14
updated: 2026-12-14
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related: ../0022-sop-platform.md
related_features: [F092]
decision_state: "5 decided / 0 open"
---

# DP-F092: 多 agent 开发 SOP — 选人策略与模型多样性拍板包

> **2026-12-14 已拍板：** `DP-F092 = 1=A | 2=三档排序（无「不同 provider+同模型」档；
> 同 provider+同模型兜底并标 low diversity）| 3=A | 4=A | 5=A`。
>
> 本 packet 只给价值取舍与推荐；不要求选技术实现。

## 0. 当前状态

**已定（operator 2026-12-14，不再拍）：**
- 只在创建 thread 时设置**主架构师**；
- 设计可由主架构师独立完成，也可由多个架构师一起讨论（关键设计 / 大设计 /
  主架构师认为需要 / operator 要求）；
- 主架构师按任务难度选择强/弱 coder；
- reviewer 按模型多样性选，排除本次 author；
- acceptor 按模型多样性选，排除实现 coder；
- **不设静态 per-role signer**；gate 责任由当次实际选中的 agent 单点签署并写入
  gate record（讨论可多人，签字仍一人）。

**已拍板（5 项，2026-12-14）：** 候选池=catalog 候选（A）、模型多样性三档排序 +
同 provider 同模型兜底、acceptor 基准=排除 coder + 与 coder 比多样性（A）、
多架构师讨论=显式触发（A）、弱 coder 升级预算=自动升一级一次（A）。

## 1. 已定（不再拍）

| ID | 决策 | 结论 |
|---|---|---|
| DP-F092-0a | thread 绑定 | 只钉主架构师；不再配 per-role signer |
| DP-F092-0b | 设计 | 主架构师主导；多架构师讨论可选 |
| DP-F092-0c | coder | 按任务难度选强弱 coder |
| DP-F092-0d | reviewer | 排除 author，按模型多样性选 |
| DP-F092-0e | acceptor | 排除实现 coder，按模型多样性选 |
| DP-F092-0f | gate 责任 | 当次选中的 agent 单点签，记录 signer + consulted |
| DP-F092-1 | 候选池范围 | **A**：catalog 中绑定同一 SOP role 的 agent 都是候选；thread 可 pin 或禁用个别 agent |
| DP-F092-2 | 模型多样性排序 | **三档 + 兜底**：不同 provider+不同模型 > 同 provider+不同模型 > 同 provider+同模型（兜底，标 low diversity）；「不同 provider+同模型」视为不存在 |
| DP-F092-3 | acceptor 基准 | **A**：硬排除实现 coder；按与 coder 多样性排序；reviewer 差异做同档 tie-break |
| DP-F092-4 | 多架构师讨论触发 | **A**：主架构师或 operator 显式发起并记录原因 |
| DP-F092-5 | 硬失败重试与上报（2026-12-14 修订） | **撤销自动升 tier**：弱 coder 是任务难度档位，不因任务失败升级；coder turn 终止为 failed（provider/worker 硬失败）→ 重试（现有 3 次自动重试 / 4 attempts）→ 3 次失败后上报 |

## 2. 拍板详情（已决定）

### DP-F092-1：动态选人的候选池范围

**结论（2026-12-14）：** 选项 A。catalog 中绑定同一 SOP role 的 agent 都是候选；
thread 可用显式 pin 锁人或禁用个别 agent。

**问题是什么：** thread 创建时只设主架构师，不再预绑 coder / reviewer / acceptor。
那主架构师交接 coder、coder 选 reviewer、选 acceptor 时，候选人从哪里来？

**例子：** catalog 里有 `coder-便宜`、`coder-强`；thread 参与者只有主架构师和
operator。主架构师交接 coder 时：
- 如果没有预先绑定 coder，candidate 只能从 catalog 的 SOP-bound agents 里找；
- 如果只从 thread participants 里找，就没人可派。

**选项：**

| 选项 | 行为 | 价值 | 代价 |
|---|---|---|---|
| **A（推荐）** | catalog 中绑定同一 SOP role 的 agent 全部是候选；thread 可显式 pin 锁人，或禁用个别 agent | 真正实现「创建 thread 只设主架构师」；agent 配置一次复用；符合经济性 | 候选跨 thread 共享，需要信任 catalog 的 role/能力配置；隔离靠 pin / 禁用 |
| B | 只从 thread participants 里选；需先把 coder/reviewer/acceptor 拉进 thread | thread 边界最清晰 | 创建 thread 时仍要维护参与者名单，回到「配一堆」 |
| C | catalog 候选，但每个 thread 显式启用候选白名单 | 边界可控 | 多一层配置，仍需人工维护名单 |

**推荐 A。不拍的后果：** F092.1 无法确定绑定形态与选人入口，动态 dispatch 无法落地。

### DP-F092-2：模型多样性完整排序与兜底

**结论（2026-12-14）：** operator 指出「不同 provider + 同模型」这种情况不存在
（同模型归属同一 provider）。排序按三档：
`不同 provider+不同模型 > 同 provider+不同模型 > 同 provider+同模型`；
同 provider+同模型允许作为最后兜底，记录/UI 标 `diversity: low`。
实现若真遇到同模型跨 provider，按同模型低多样性档处理并记录，不新增档位。

**问题是什么：** 你给的顺序是 不同 provider+不同模型 > 同 provider+不同模型 >
同 provider+同模型；没覆盖「不同 provider + 同模型」；另外只剩同 provider+同模型
时允不允许用？

**例子：** author coder = `(P1, M1)`；候选 reviewer：
- R1 = `(P2, M2)` 不同 provider + 不同模型
- R2 = `(P1, M2)` 同 provider + 不同模型
- R3 = `(P2, M1)` 不同 provider + 同模型
- R4 = `(P1, M1)` 同 provider + 同模型

**选项：**
- **A（推荐）：** R1 > R2 > R3 > R4。模型不同优先于 provider 不同；R4 允许作为
  最后兜底，记录/UI 标 `diversity: low`。
  - 价值：模型差异是独立性主信号；保留兜底避免无谓卡死，同时把低多样性显式暴露。
  - 代价：允许低独立性兜底，需人看得到标记。
- **B：** 排序同 A，但禁止 R4（同 provider + 同模型）——没有多样候选就 gate blocked。
  - 价值：绝不用同模型审同模型。
  - 代价：小团队/少模型时 review/acceptance 容易卡住。
- **C：** R2 与 R3 同档（provider 差异 ≈ 模型差异），同档按可用性/成本；R4 兜底。
  - 价值：provider 与模型都被视为多样性来源。
  - 代价：同模型不同 provider 的独立性弱于不同模型，但排序上会被高估。

**推荐 A。不拍的后果：** 缺多样候选时的选人行为不确定（卡死或静默同模型）。

### DP-F092-3：acceptor 的模型多样性基准

**结论（2026-12-14）：** 选项 A。硬约束 = 排除实现 coder；按与 coder 的多样性
排序；与 reviewer 的差异做同档 tie-break。

**问题是什么：** acceptor 要跟谁比多样性？只跟实现 coder 比，还是也要与 reviewer 不同？

**例子：** coder = `(P1, M1)`，reviewer = `(P2, M2)`；候选 acceptor：
- A1 = `(P1, M1)`（跟 coder 同，跟 reviewer 不同）
- A2 = `(P2, M2)`（跟 coder 不同，跟 reviewer 同）
- A3 = `(P3, M3)`（都不同）

**选项：**
- **A（推荐）：** 硬约束 = 排除实现 coder；按与 coder 的多样性排序；与 reviewer 的
  差异做同档 tie-break（A3 优先；只有 A1 时也可用）。
  - 价值：验收独立性核心是独立于实现者；不额外制造候选不足。
  - 代价：可能接受 acceptor 与 reviewer 同模型。
- **B：** 硬约束 = 排除 coder 且排除 reviewer；无候选则 blocked。
  - 价值：验收与实现、检视三方可区分，独立性最强。
  - 代价：模型/agent 少时容易卡住。
- **C：** 不硬排除 reviewer；按与 coder + reviewer 的综合差异排序（优先两者都不同）。
  - 价值：平衡独立性与可用性。
  - 代价：规则更复杂，解释成本高。

**推荐 A（更看重独立性选 B）。不拍的后果：** acceptor 在少模型候选时无明确规则。

### DP-F092-4：多架构师讨论的触发方式

**结论（2026-12-14）：** 选项 A。由主架构师或 operator 显式发起 `multi_mention`，
记录触发原因（key_design / large_design / lead_request / operator_request）。

**问题是什么：** 什么时候从主架构师单人设计变为多架构师讨论？谁决定？

**例子：** 主架构师接到跨模块 API 设计；或 operator 想听第二种方案。

**选项：**
- **A（推荐）：** 显式触发：主架构师或 operator 发起 `multi_mention`，记录原因
  （`key_design` / `large_design` / `lead_request` / `operator_request`）。
  - 价值：可控、可追溯、不烧无谓 token；责任仍在主架构师。
  - 代价：依赖主架构师/operator 主动判断，可能漏讨论。
- **B：** 自动判定：按风险轴/改动规模自动拉其他 architect。
  - 价值：关键设计自动多视角，不依赖主观。
  - 代价：阈值难调，容易误触发/多花钱。
- **C：** 所有设计默认多架构师讨论。
  - 价值：最稳。
  - 代价：成本最高，小改动浪费。

**推荐 A。不拍的后果：** 讨论触发规则无法实现，F092.3 不能开工。

### DP-F092-5：弱 coder 失败后的升级预算

**2026-12-14 修订（operator）：** 原「失败自动升一级 tier」过度设计，撤销。
operator 澄清：**「弱 coder」是任务难度 / 成本档位（capabilityTier），不是「会失败的
coder」**。修正后语义：

- 只有 coder 的 turn 终止为 `failed`（provider / worker 硬失败）才进入重试；
- 重试沿用 SAT 现有机制：provider 阶段自动重试 3 次（`MAX_PROVIDER_AUTO_RETRIES=3`，
  共 4 attempts），耗尽后 `provider_retry_exhausted` + 线程内 failed response + diagnostics；
- 3 次重试失败后**上报**；不自动升级 capabilityTier；
- 任务 / 质量失败（review `changes_requested`、测试不过等）不触发自动升级，由主架构师
  显式重派（可按任务难度重新选 coder）。

**原结论（2026-12-14，已撤销）：** 选项 A。失败一次自动升一级（最多一次），再失败回
主架构师/operator 重派。

**问题是什么：** 弱 coder 明确失败（test / CI / review 失败）后，自动升级还是回主架构师？

**例子：** `coder-便宜`（light）实现失败一次。

**选项：**
- **A（推荐）：** 自动升一级（最多一次），再失败回主架构师/operator 重派；升级与
  重派留证据。
  - 价值：少一次往返；成本有上限。
  - 代价：自动多花一次强模型费用。
- **B：** 第一次失败就回主架构师重派，不自动升级。
  - 价值：最省，每次换人由主架构师决定。
  - 代价：多一轮 A2A 往返延迟。
- **C：** 自动连续升级/重试直到成功。
  - 价值：最少人工干预。
  - 代价：成本不可控（不建议）。

**推荐 A。不拍的后果：** 弱 coder 失败路径无界（卡死或烧钱）。

## 3. 落点

- F092 设计：`../../features/F092-multi-agent-sop-roles.md`
- 平台契约：`../0022-sop-platform.md` §2.6 / §2.7
- 实现分期：F092.1（主架构师绑定 + 候选池 + provider/model 元数据）→
  F092.2（coder / reviewer / acceptor 选择）→ F092.3（多架构师讨论）→
  F092.4（thread 创建时可设主架构师 + 文档）

## 4. 拍板记录

- 2026-12-14：operator 拍板 `DP-F092: 1=A；2=不同 provider+同模型不存在（三档排序，
  同 provider+同模型兜底）；3=A；4=A；5=A`。
- 2026-12-14（修订）：operator 指 DP-F092-5 过度设计——弱 coder 不等于会失败；
  撤销自动升 tier。新语义：turn `failed`（provider/worker 硬失败）→ 重试 3 次 → 上报；
  任务/质量失败由主架构师显式重派。
