---
name: superagentteam-feat-lifecycle
description: Use for feature kickoff, Design Gate, phase truth calibration, completion, or closeout. Output is a feature aggregate doc, a BACKLOG row, and synchronized truth from original need through evidence-backed close.
triggers: ["立项", "新 feature", "design gate", "feature 完成", "验收", "close feature"]
---

# Feature Lifecycle：从诉求到可验证的真相同步

## 项目边界（先做）

先读项目根的 `superagentteam.project.yaml`（若有）与 `AGENTS.md`。默认（`artifacts.model=sat-feature-index`）
本 skill 的 Fxxx / `BACKLOG.md` / `docs/features` / `docs/plans` 是**项目局部**真相，编号不跨项目复用；
若项目显式 opt-out（`artifacts.model=external` 或 `none`），按项目原生 issue / doc 约定，不强制创建
SAT feature doc / BACKLOG。

**MS-LIFE-1：** 生命周期分段与真相对照：诉求 → 设计 → 实现 → 验收 → 真相同步；
Feature vs TD 以 operator 可感知的切分。

Feature 只有在约定的可验证结果达成时才算完成。代码写完、测试通过、PR 存在都
不是完成。

## 1. Kickoff

### 1.1 关联检测（分配 F 号前）

先按项目 profile 的 `artifacts.model` 选择真相源：默认（`sat-feature-index`）扫项目局部 `BACKLOG.md`
与 `docs/features/`；`external` / `none` opt-out 项目按其原生 issue / doc 约定。判断这是不是一个新 Feature：

| 判定 | 处置 |
|---|---|
| 已有 Feature 的子任务 / Phase | 不立新号，挂到现有 Fxxx 下 |
| 已有 Feature 的相关需求 | 标 `related: Fxxx`，由 owner / operator 决定合并还是独立 |
| 全新独立需求 | 分配下一个 `Fxxx` |
| 太小 / 纯 enhancement | 不立项，按项目规则走 TD / 小改 |

防重复立项：不要把子任务误立成独立 Feature，也不要把已有 Feature 的延伸重复
开号。社区 issue 额外核对数据源 / 依赖是否存在、粒度是否独立、feature doc 是否
记录来源。

### 1.2 建档

实现前：

1. 回读原始诉求、已有设计 / 约束 / 相关 feature。
2. 写清用户结果、验收标准（AC）、需求 checklist、不在范围内的内容。模板见
   [`refs/feature-doc-template.md`](refs/feature-doc-template.md)；需求 checklist
   见 [`refs/requirements-checklist-template.md`](refs/requirements-checklist-template.md)。
3. 默认（`sat-feature-index`）在 `BACKLOG.md` 分配下一个 `Fxxx`，创建 `docs/features/Fxxx-*.md`；
   本项目的 done 行保留，不按通用 skill 的“删除 done 行”处理；`external|none` opt-out 项目按
   项目原生 issue / doc 建档。
4. Feature doc 至少包含：frontmatter（`feature_ids` / `related_features` /
   `status` / `owner` / `source_decision`）、Why、What、范围、AC、AC-E2E、
   Phases、交付物。
5. 涉及行为 / 前端 / API / 集成面的 feature，architect 同时产出测试设计：测试
   层级（unit / integration / E2E）、真实入口、前后端 E2E 覆盖、数据与环境、
   失败判据、AC 覆盖映射；不能只写架构。
6. Feature 开发在 kickoff 建**契约任务**：`superagentteam_create_task` + `entrustedWork`
   （`kind=work`；`admission.sourceRefs` 引用同 thread operator 消息；`developmentScope`
   锁定 feature / phase / acceptedRevision；`intendedOutcome` + `closure.condition` /
   `expectedSignal`；标题如「完成 Fxxx」，带 `relatedFeatureId`）。close 时用
   `superagentteam_close_contract_task`（`satisfied` + `evidenceRefs`）证据化关闭，
   不要用 `update_task status=done`（契约任务会被 `contract_requires_close` 拒绝）。
   任务只做跟踪，不代替派活（派活仍走 `superagentteam_post_message` / `cross_post_message`）。

### 1.3 把愿景写成可判断的目标

写 AC 前先判断目标是否清楚、是否在可承诺范围内（判断方法见
[`refs/delivery-intent-judgment.md`](refs/delivery-intent-judgment.md)）：

| 维度 | 要求 | 反模式 |
|---|---|---|
| Why | 用价值语言说清要解决什么 | 用“重构 X”这类技术动作冒充愿景 |
| Current State | 带实测证据（复现、行数、频率、用户反馈） | “感觉这块乱” |
| AC | 约定的使用结果与重要边界能由非作者结合实际路径 / 输出 / 实物判断 | 把接口 / 字段已增加当成用户能力已交付 |

方向、范围或体验不清楚时，先澄清结果再动手；不要用一个方便的局部任务替换
不清楚的结果。AC 可能遗漏原诉求，也可能反过来扩大目标；先解决真实歧义，
不能为了迁就实现改 Why。

### 1.4 User Journey

涉及用户可感知变化的 Feature，feature doc 必须有 `## User Journey` 段（或
`user_journey_exempt: {reason}`）：

- Primary Journey 用用户语言写清入口、关键动作、结果、返回 / 重进；
- 写清 Scope unit（thread / session / feature 不混用）；
- 讨论中 operator 口述的旅程期望要回填到 spec，不能只留在讨论记录里。

## 2. Discussion（可选）

信息足够就继续，不重问已经回答的问题。需要讨论时：

- 采访式：让 operator 先表达完，再澄清“为什么 / 现在怎么做 / 做完怎么用”；
- 开放讨论：背景 + 自己的分析（先自己想）+ 开放问题 + 倾向与推理链；
- 讨论结束：把决定、范围、User Journey 回填到 feature doc / BACKLOG，而不是只
  留在聊天里。

## 3. Design Gate

新 feature、UX / 架构方向未定或价值取舍未决时，先给具体方案并拿到决定，再实现。

按主要类型分流（可叠加用户可见表面）：

| 类型 | 判断 | 确认方式 |
|---|---|---|
| 前端 UI/UX | 新增 / 实质改变用户可见布局、交互 | 架构 agent 基于 HTML 出设计稿（可运行原型）+ Playwright MCP 截图（主旅程 / 默认态 / 窄屏态）交 operator review；通过后继续 |
| 纯后端 | API / 数据模型 / 内部逻辑 | 相关猫讨论达成共识；有跨模块影响再升级 |
| 架构级 | 跨模块、新基础设施、契约变化 | 先出方案，再给 operator Decision Packet 拍板 |
| Trivial | 无实质用户任务 / 布局 / 交互 / 架构方向变化 | 猫自决；行数不是跳过或加严依据 |

- 给 concrete proposal、推荐和明确待判断点，不给技术 A/B 题。
- 需要 operator 拍板时用 Decision Packet：价值取舍、影响、不可逆点、默认建议；选项题附
  interactive rich block（选项 + 「其他（自行输入）」自填）呈现，见 `superagentteam-decision`。
- 已确认且在仍覆盖范围内的决定直接复用，不重复索要确认。
- 设计通过前不做实现；设计分支的产品代码改动必须有明确授权与 provenance。
- 涉及前端 UI/UX 时，design_gate 的证据必须包含**基于 HTML 的设计稿 + 截图**（Playwright MCP 渲染，
  主旅程 / 默认态 / 窄屏态）并交 operator review；不能只给纯文字、字段表或抽象 wireframe。
- “先看真页面”不是新 stage：收到后停止用 schema、字段表或抽象 wireframe
  证明体验成立，把方案放回真实产品壳，展示主旅程与关键状态。
- 前端 UI/UX 设计检查单见
  [`refs/design-in-context-checklist.md`](refs/design-in-context-checklist.md)；
  涉及 agent 状态、runtime failure、后台任务、诊断等可观测面时，按
  [`refs/in-context-observability-checklist.md`](refs/in-context-observability-checklist.md)
  在 Design Gate 记录 `in_context_observability` 字段。

## 4. Phases 与进度

- 大 feature 用明确 Phase 和 close gate；小 feature（1–2 Phase）可以直接做到
  独立守护 + close。
- 每个 Phase 展示真实进度、用户可见变化、剩余差距和下一步；不用“计划完成度”
  代替真实变化。
- 阶段成果与方向分叉及时校准；已确认方向内自主推进，不半路问“要不要继续”。
- 允许暂停的正当理由只有两类：解决不了的阻塞（升级 operator / owner）；
  方向存疑（暂停重估）。
- Phase / AC / Status 发生真实 delta 时同步 feature doc；单纯 merge 不是 delta，
  不制造空 Timeline。

## 5. Completion / Close

**触发**：本 Feature 的交付已就绪，所需 PR 已合入，风险路由选中的独立验证
已通过，进入整体验收。**不触发**：只是 Phase 完成 / 只是 review 过了。

### 5.1 Step 0：愿景对照

AC 全打勾 ≠ 完成。回读原始诉求和后来明确接受的范围变更，回答：

（判断方法见 [`refs/delivery-intent-judgment.md`](refs/delivery-intent-judgment.md)。）

1. 用户要解决什么问题？
2. 本次实际得到了什么？
3. 仍没得到什么、使用起来如何？

范围变更须有来源；不能用立项后的技术动作替代原始痛点，也不能忽略已接受范围
而无限扩张任务。

### 5.2 User Journey 验收

涉及用户可感知变化的 Feature，守护者必须亲自检查交付物：

1. 至少一个场景从原始用户诉求选取，不能只照作者的 AC / journey 脚本继承同一理解；
   同时核验 spec Primary Journey 的关键路径、Scope unit 与 Non-goals。
2. 产品 UI 从真实用户入口进入实际宿主，走关键动作，覆盖与本次判断有关的可信
   内容态；空态或孤立组件截图不能证明有内容后的体验。已合入用 alpha / 隔离验收
   环境，未合入用 feature worktree，记录实际版本与入口。
3. 非 UI 按实际消费者方式检查对应产物或行为；读代码不等于看效果。
4. 写清观察：场景来源、入口 / 对象、观察时间、关键操作与结果、证据位置及未覆盖部分。
5. 应交付路径走不通或证据无法支持声明 → 不放行，给出具体缺口和处置。

### 5.3 User Visibility Disclosure

愿景三问之前，作者必须把技术决策翻译成用户可见结果：

| Surface | 用户能做什么（达成态） | 用户实际能做什么（close 时） | 缺失 / 退化 | 处置 |
|---|---|---|---|---|
| 例：设置页 | 配置 X 并看到效果 | 看到只读诊断 | 缺写能力 | 实做 / operator signoff |

不能只写“deferred” / “Phase C 4/4 ✅”；要说清用户实际看到什么、不能做什么。
没有缺口就如实说明，不为填表编造。

### 5.4 CloseGateReport 与 unmet AC

输出 CloseGateReport（可放在 feature doc / closeout 消息），逐条列明每个 AC 的
证据和处置；完整 schema 与 operator signoff 四件套见
[`refs/close-gate.md`](refs/close-gate.md)。unmet AC 只有三条合法路径：

1. **immediate**：当前 session 做完，做完后改为 met + 补 evidence；
2. **delete(why)**：经判断确实不属于已接受需求的误列项，写清依据；缩减已接受
   范围须先取得相应授权；
3. **operator signoff**：operator 明确接受降级，记录来源与原话 / 范围。

以下不是合法路径：`follow-up`、`deferred`、`next phase`、`P2`、`stub`、`TD`、
`后续`、`下次一定`、`回头`、`以后再`、`next PR`、`will address later`。
缺 CloseGateReport 或把未完成包装成“后续” → 不能 close。

### 5.5 独立愿景守护

用户可见或愿景变化的 feature close 前必须有独立愿景守护：

- 守护者 ≠ 作者，且 ≠ 本次 reviewer；
- 守护者按原始诉求、已接受范围与实际结果给出具名 verdict 与证据；
- 守护者提出的 P1 是 blocker：作者不能 self-resolve，只能实做，或由守护者 +
  operator 显式签字降级；
- 纯内部机械 change 且没有 feature-close 愿景面 → 记录
  `guardian=not-triggered reason=<...>`，不为流程完整度召唤守护者。

### 5.6 真相同步

close 前一次性核对三类真相：

- **诉求真相**：原始需求 / operator 反馈 / 设计决定；
- **实现真相**：代码、测试、命令输出、产物；
- **记录真相**：feature doc、BACKLOG、架构 / 设计文档、报告。

同步要求：

- feature doc Status / Phase / AC / Timeline 与代码现实一致（opt-out 项目按项目原生文档）；
- `BACKLOG.md` 保留 done 行并更新状态（项目 override，不删除；opt-out 项目按原生约定）；
- 相关架构 / 设计文档 / 交付物索引同步；
- feature 对应任务状态收口（`superagentteam_update_task` → `done`）；未完成项留在
  任务板，不伪装成已完成；
- 跑 `npm run check:doc-index`（SAT feature index 项目；opt-out 项目跑项目自己的 docs 检查）；
- 区分 `implemented` / `verified locally` / `merged` / `live` / `accepted`，
  没有完成的层级要如实说明。

不以 PR merged 代替 close；结果验证通过才 close。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 没分配 F 号 / 没 feature doc 就实现 | 先关联检测、建档并加 BACKLOG 行 |
| AC 全绿但原始需求没覆盖 | 回读原始诉求，补 AC |
| 部分实现就 close | 未满足 AC 明确处置；否则继续 |
| 用 PR merged 声称 feature 完成 | merge 后做 acceptance / close |
| 把 deferred / follow-up 当 close 路径 | 实做、删除误列项，或 operator 显式 signoff |
| 守护者 P1 被作者自己关掉 | 实做，或守护者 + operator 联合签字降级 |
| 只改代码不同步 feature / BACKLOG 真相 | close 前同步并跑 doc index |
| 把 SAT Fxxx / BACKLOG 套到 `artifacts.model=external` 项目 | 按项目原生文档约定；不强制 SAT feature doc / BACKLOG |
| 小 feature 也拉全员 / 多轮仪式 | 按风险选择 review，小改直接自检 |
| 只看 spec checkbox 就声称完成 / 未完成 | 核实 git log + PR 状态 + 实际 commit |

## 下一步

Kickoff / Design Gate 之后进入 `superagentteam-writing-plans`；实现阶段按风险用
`superagentteam-worktree` / `superagentteam-tdd`；完成后走
`superagentteam-quality-gate` → review → `superagentteam-merge-gate` →
`superagentteam-acceptance`。
