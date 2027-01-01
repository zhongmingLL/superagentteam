---
feature_ids: [superagentteam/F145]
related_features: [superagentteam/F111, superagentteam/F107, superagentteam/F058, superagentteam/F121, superagentteam/F089, superagentteam/F093]
topics: [sop, workspace, ui, observability]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：在 workspace 增加 SOP 页面，展示当前 thread SOP 轨迹图，先设计下，我需要 review → 看设计稿后「可以」。"
---

# F145: Workspace SOP 页面 — 当前 thread 的 SOP 轨迹图

> 设计稿：`docs/design/F145/sop-page-design.md` + `sop-page-mockup.html` + 2 张设计截图
> （真实数据：SuperFinaceTeam thread）；e2e 实现截图：`docs/design/F145/f145-sop-page-1440.png`。
>
> **Status: implemented — PR #680 merged `65e182b49`（reviewed exact HEAD `e0d6427df`；F144 初审
> `44e996531` + 改号 delta `61ab5a473`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run
> `53153752178` 7/7 绿、post-merge CI run `53155049890` success；runtime 部署 `65e182b49`
> （boot 381，health ready）。**
>
> **Follow-up 2027-01-01（PR #685 merged `e44add8ea`）：** operator 4 条反馈修复 —— 多 feature 全显
> （`features`）、SOP 轨迹图可滚动（section `flex: none`）、全量 stage 角色流转（`roleFlow`）、
> workspace keep-alive 切 tab 不重载；reviewed exact HEAD `6337007fb`（+ delta `f0dd52e6a`），
> runtime boot 382。见文末「Follow-up」。

## Why

- SOP trace（F111）现在只在「轨迹」面板以**逐轮** SOP 审计块呈现（每条 invocation 的 scope/role/stage/哈希）；
  要看一个 thread 的 SOP **整体走到哪、哪些 gate 签了、谁在哪些 stage 做了什么**，需要逐轮翻。
- `superagentteam_get_workflow_sop`（F107）能给 agent 读 workflow board，但 Hub 复用了它的读模型，
  一直没有一个面向 operator 的 SOP 页面。
- operator 要求：在 Workspace 增加 SOP 页面，展示当前 thread 的 SOP 轨迹图。

## What

1. **daemon 共享投影 + 只读 API**
   - 抽 `domains/sop-platform/workflow-sop-view.ts`：`buildWorkflowSopView({ thread, recentMessages, gateHistory, now })`
     供 A2A 工具 `superagentteam_get_workflow_sop` 与新的 web 路由共用（工具行为不变）。
   - `WorkflowSopView` 增量字段：`sop.roleAssignments`（role→agent）、`latestGates[].evidenceRefs`、
     `gateCounts`（全量 gate 决策计数，来自 `messages.listSopGates(threadId, 500)`）。
   - 新路由 `GET /api/threads/:threadId/workflow-sop`（owner-only：403 / 404；非 GET 不处理）。
   - 编译后的 SOP 定义（`gen:sop-definitions`）增 `stageLabels` / `roleLabels` / `gateStages`。
2. **web Workspace SOP 页面**
   - 新 surface `sop`（RightRail label「SOP」）+ Workspace Home 卡片「SOP」。
   - `SopPane`：
     - 绑定 header：`development@0.16.0` · status · revision · 刷新；角色指派 chips；当前 stage / baton / 关联 feature；
     - **SOP 轨迹图**：6 stage 纵向路径（当前/已过/未到）+ 每 stage 的 gate（最新决策 approved / changes_requested /
       blocked / 待签）+ 该 stage 的轮次聚合（role ×N）+ 签核历史计数；
     - **角色流转**：最近 20 轮（role 色点 / stageHint / 耗时 / tools / errors）→ 点轮次
       `openTrajectory(threadId, { invocationId })` 切「轨迹」并 focus；角色汇总 + degraded / truncated / 版本；
     - **健康**：4 项 checks、规则评估（F121 advisory：pass/violation/unknown + violations）、最近 review verdict。
   - 交互：点 gate → 展开详情（signer / exactRevision / evidenceRefs）+「查看签核消息」→ `?message=<id>`；
     stage 可折叠；刷新。
   - 状态：base-only → 空态；API 失败 → alert；加载中。
3. Tests + docs（本 feature doc、设计稿、BACKLOG、docs/README）。

## Acceptance Criteria

- [x] AC-1：`GET /api/threads/:threadId/workflow-sop` 返回 `WorkflowSopView`（含 `roleAssignments` / `evidenceRefs` /
      `gateCounts`）；owner-only（403/404）；非 GET 不处理；与 `superagentteam_get_workflow_sop` 共用
      `buildWorkflowSopView`（现网工具契约不破坏；f107 测试仍绿）。
- [x] AC-2：Workspace 新 surface「SOP」+ Workspace Home 卡片；`SopPane` 渲染绑定 header、6 stage 轨迹图（gate 决策 +
      stage 轮次 + 签核历史）、角色流转（最近 20 轮 + 汇总 + degraded/truncated）、健康（checks / 规则评估 / review）。
- [x] AC-3：点轮次 → 切「轨迹」surface 并 focus 该 invocation；点 gate → 详情 + 查看签核消息；base-only 空态；
      API 失败 alert。
- [x] AC-4：daemon `f145-workflow-sop-route.test.ts`、web `f145-sop-pane.test.tsx`、e2e `f145-sop-page.spec.ts`
      全绿；`npm run check` + `build:offline` 绿；非作者 exact-HEAD review。
- [x] AC-5：部署后真实页面复验（生产 runtime 的 Workspace → SOP：真实 thread 的 stage/gate/轮次）+ 截图。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f145-workflow-sop-route.test.ts`
- U: `packages/superagentteam-web/test/f145-sop-pane.test.tsx`
- P: `packages/superagentteam-web/e2e/tests/f145-sop-page.spec.ts`

## Dependencies

- F111（SopTurnTrace / trajectory sopTrace）、F107（workflow board 读模型 / 4 项 checks / feature join）、
  F058/F059（thread-trajectory API）、F121（ruleEvaluation）、F089/F093（SOP binding / bulletin）。

## Risk

- 行为面：只读投影 + 新页面；不改绑定/签核/调度逻辑。
- 数据面：无 migration；只读 `messages` / `f018.db`。
- 安全面：路由按 `thread.createdBy === session.userId` 授权（同 trajectory 路由）；不返回他人 thread。
- 不可逆：无。

## Open Questions

- 无（设计 review 已确认：stage 按定义顺序；stageHint 如实展示；v1 latestGates 取最近 200 消息 + 全量 gateCounts；
  当前 stage 以 bulletin 为准）。

## 合入与部署

- PR #680 merged `65e182b49e5fe45dfde83d7bb2efc31de2f7acab`（reviewed exact HEAD
  `e0d6427df5aa75acd76b15ba4c5b940e8c6dee0a`；早期 F144 初审 `44e996531`，F144→F145 改号 delta
  `61ab5a473`，最终 merge base 后 `e0d6427df`；砚砚 approve，P1/P2 零，3 条 P3 放行）。
- 开发期撞号：PR #679 先合入并占用 F144（SAT MCP 边界与治理）→ 本 feature 改号 **F145**
  （feature doc / design 目录 / 测试 / 注释 / BACKLOG / README 全部 F144→F145）；期间 merge base
  3 次（#679 / #681 / #682），每次 delta 均经砚砚确认。
- PR CI run `53153752178` 7/7 绿；post-merge CI run `53155049890` success。
- runtime 部署 `65e182b49`（boot 381，health ready）。
- Playwright 真实页面（`localhost:3005` · SuperFinaceTeam 开发 thread 的 Workspace → SOP）：
  - header：`development@0.14.0 · active`；角色 chips（架构师 architect-agent / 编码 coder-agent /
    检视 reviewer-agent / 验收 acceptor-agent）；当前 stage `Feature close · completion`；
    baton operator；revision `5868d6ebb8`；关联 feature `F017` · done；
  - 轨迹图：6 stage（kickoff / impl / quality_gate / review / merge 已过，completion 当前）；
    6 gate 全 approved（signer role · 2 天前 · rev 短 hash · 证据数，如 design_gate 架构师 ·
    rev a277dde1bb · 3 证据）；签核历史 98 次（quality 20 / completion 16 / acceptance 18 /
    merge 12 / review 20 / design 12）；
  - 点 `design_gate` → 详情（`signer：Architect Agent（架构师）` / exactRevision `a277…` /
    evidenceRefs）+「查看签核消息」→ 立即导航 `?message=msg:…14a06baf`，ThreadPage 找到消息后清理参数；
  - 角色流转：首屏 6 轮 +「显示全部 20 轮」→ 20 轮；汇总 `架构师 4 · 编码 7 · 检视 2 · 验收 7`；
    0 degraded；truncated 提示；
  - 点首轮 → 切「轨迹」并 focus `inv:thread:5b31…:msg:166630112d…`（Acceptor Agent Session #26），
    轨迹里 `trajectory-sop` 显示 `development@0.14.0 · acceptor · completion`；
  - 健康：checks `qualityGatePassed attested / reviewApproved unknown / visionGuardDone attested /
    branchSynced attested`；规则评估 `pass 1 / violation 0 / unknown 0`（advisory）；review verdict
    `approved · Reviewer Agent · exact HEAD dcacee0e2e`。
  - 截图：`f145-sop-page-live-1440.png` / `f145-sop-page-live-detail-1440.png`。

## Follow-up（2027-01-01，operator 4 条反馈 → PR #685）

Operator 实测 Workspace SOP 页面后反馈 4 点，逐条修复（未开新 feature 编号，按 F145 follow-up）：

1. **多 feature 只呈现最后一个** — 根因：`buildWorkflowSopView` 只查 `bulletin.featureId`。
   修复：`WorkflowSopView.features`（`thread.featureIds` ∪ `bulletin.featureId`，按 thread 顺序，
   feature index 解析；top-50 批量 + 未命中逐个精确查询兜底）；`feature`（bulletin feature）保留兼容；
   页面「关联 feature」列全部 chips（id + status，title tooltip）+「当前 feature」行。
2. **SOP 轨迹图不能滚动** — 根因：`.st-sop-section` 是 `.st-sop-pane`（flex column）子项且
   `overflow: hidden`（min-height 0）→ 被压缩裁切（实测 section 高 182 / 内容 786），pane 反无溢出。
   修复：`.st-sop-section { flex: none }`；pane 溢出可滚（实测 scrollHeight 1855–2020 > clientHeight 589）。
3. **「角色流转」看不懂（只有最近 20 轮）** — 新增 `TurnExecutionStore.listByThread(threadId)` +
   `buildWorkflowSopView.roleFlow`（全 thread 轮次按 `sopTrace.stageHint × actingRole` 汇总：
   `totalTurns` / `degradedTurns` / `stages`（definition 序，未登记 stage 末尾）/ `roles` 总计；
   计数降序、未登记最后）；A2A 工具 `get_workflow_sop` 共用 builder（deps 增 `turns`）。
   页面「角色流转」= 全量 stage 流程行（kickoff → completion，每行该 stage 各角色 ×N + 合计）+
   总计；最近 20 轮列表改标「最近轮次」；轨迹图各 stage 的轮次聚合也改用全量 flow（旧 payload 无
   `roleFlow` 时回退最近轮次聚合）。
4. **切 tab 重新加载（所有页面）** — 根因：`RightRail` 只渲染 activeSurface，切 tab 卸载 pane。
   修复：keep-alive —— 已打开 surface 全部保持挂载，非 active 用 `hidden` 隐藏
   （`.st-right-rail-surface` + `[hidden] { display: none }`）；切 tab 不重挂载、不重拉、保留状态/滚动位置
   （所有 pane 受益）。副作用：`f083` e2e 的 `rail.getByText(...).first()` 会命中隐藏 pane 的同名节点
   → 断言限定可见 surface（`.st-right-rail-surface:not([hidden])`）。

### 合入与验证（PR #685）

- PR #685 merged `e44add8ea20d33d167d1b4712429bb155554f974`（reviewed exact HEAD
  `6337007fbc02438eba2210c07b6247df6d883cc4` + delta `f0dd52e6a41bc245837b61a51679b0a1314d9379`：
  f083 e2e 断言限定可见 surface + f145 e2e 截图刷新；砚砚 approve，P1/P2 零，3 条 P3 放行）。
- PR CI run `53163370123` 7/7 绿 —— **本 PR 是新 `superagentteam` lane 首次实战**：`changes` 分类
  `superagentteam`（tests job：full suite skip、SAT workspaces 测试 ✓，3m30s）。
- Post-merge CI run `53164539334`（`e44add8ea`）被随后 #686 的并发 docs push 按
  `concurrency: cancel-in-progress` 取消（changes / verify / mcp-conformance / supply-chain 已 success；
  e2e-browser / tests 与 PR CI `53163370123` 同一 merge 内容且 7/7 绿）；#686 合入后 run `53164950968`
  （`5407b7ae`，docs lane）success。runtime 部署 `e44add8ea`（boot 382，health ready）。
- 本地：daemon 全量 201 files / 1321 tests、web 全量 84 files / 491 tests、`npm run check`、
  `build:offline`、e2e `f083` + `f145` 4/4（本地 harness）全绿。
- Playwright 真实页面复验（`localhost:3005`，`e44add8ea`）：
  - **SuperFinaceTeam 开发 · 二期**（F018/F019）：关联 feature `2 个`（F018 done · F019 done）+
    当前 feature F019；角色流转 `共 19 轮：验收 6 · 架构师 6 · 编码 4 · 检视 2 · 未登记 1`，
    stage 流程 kickoff 架构师×2/编码×2、impl 架构师×1、completion 验收×6/架构师×1；
    pane `scrollHeight 1855 / clientHeight 589` 可滚动；
  - **SuperFinaceTeam 开发**（F001–F017）：关联 feature `17 个`（F001 done … F017 done）+
    当前 feature F017；角色流转 `共 143 轮：编码 56 · 验收 36 · 架构师 30 · 检视 21`；
    stage 流程 kickoff 4 / impl 41 / quality_gate 3 / review 18 / merge 5 / completion 68 /
    未登记 4（合计 143）；`scrollHeight 2020 / clientHeight 589`；
  - **keep-alive**：打开 SOP（`/workflow-sop` 初始请求 2 次 = dev build StrictMode 双调用）→ 打开
    「文件与代码」→ 回 SOP tab：请求数不变（0 次新请求），SOP 面板保持挂载（仅 hidden 切换）；
  - 截图：`f145-sop-page-live-1440.png` / `f145-sop-page-live-detail-1440.png` 已更新；
    e2e 截图 `f145-sop-page-1440.png` 随 PR #685 更新。
- 说明：gate 仍为「每 gate 最新决策 + 全量签核历史」；逐 feature 的 gate 归属在 `SopGateRecord`
  中没有结构化字段，未做文本启发式推断（后续若要 per-feature gate 视图，需在 record_sop_gate 写入
  `featureId` — additive 字段）。

## Follow-up round 2（2027-01-01，operator 3 条反馈 → PR #688 + #689）

Operator 二轮反馈（截图）：① 不同 feature 的 SOP 轨迹图都要能呈现（如 F018 / F019），要切换 UI；
②「角色流转 · 最近轮次」改成「全部轮次」，依次展开、可折叠；③ 几处文字顶到左边框（当前 feature 行、
签核历史行等）。

1. **per-feature 轨迹 + 切换 UI**
   - 根因：`SopGateRecord` 无 featureId，视图只能给 thread 级 latest gate。
   - 归属链（`resolveGateFeatureId`，候选均经 `thread.featureIds` 白名单过滤）：结构化
     `gate.featureId`（`record_sop_gate` 写入当时 `bulletin.featureId`，新记录）→ `evidenceRefs`
     指向 feature doc（`docs/features/Fxxx-…`）→ gate 消息正文首个 `Fxxx` token。
   - 视图：`WorkflowSopView.gateDecisionsByFeature`（每 feature 每 gate 最新决策，基于全量
     `gateHistory`）、`gateCountsByFeature`；`latestGates[].featureId`；`messages.listSopGates`
     返回带 `content`（归属兜底）。
   - 页面：轨迹图头部切换器 `[全部] [F018] [F019 · 当前] …`（默认选当前 bulletin feature）+ 选中
     feature 标题行（去掉 `Fxxx:` 重复前缀）；每个 feature 各自的 gate 决策、stage 状态（当前
     feature 用 bulletin.stage；其他已 done feature 全「已过」；未完成按该 stage gate approved
     推断）、签核计数（`F019 5 次决策（…）· thread 共 10 次`）；stage 轮次 chips 仅「全部」视图
     （轮次无 feature 归属，不臆造）。
2. **全部轮次**：`roleFlow.turns`（route 专属、时间正序、紧凑字段 `invocationId/agentId/role/
   stageHint/sopVersion/startedAt/durationMs/degraded`；A2A 工具仍不带，保持 payload 精简）；
   「最近轮次」→「全部轮次」，全 thread 轮次按时间早→晚列出 + 「收起/展开」折叠；旧 payload 无
   `roleFlow.turns` 时回退原最近轮次列表（兼容）。
3. **排版**：section 内散落 note（签核历史 / 角色汇总 / 版本 / 空提示）加 `.st-sop-section-note`
   （左右 12px 边距 + 断行）；移除顶左的「当前 feature」长行；PR #689 再修「全部轮次」标题窄栏
   断行（`.st-sop-turns-head { flex-wrap: wrap }` + `.st-sop-k { flex: none; white-space: nowrap }`）。
   live 实测：section note 相对 section 边框 x-offset 13px（原 1px 顶边）；「全部轮次」label 单行 42px 宽。

### 合入与验证（round 2）

- PR #688 merged `febe44b337ac1d2339d779f7f4adc8d7f3d1e33b`（reviewed exact HEAD
  `da58ae0ea9e9f9c0ca3fda1f03e586485402a5a4`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run
  `53169693764` 7/7 绿（SAT lane）；post-merge CI run `53170268071` success；runtime 部署 `febe44b3`
  （boot 383，health ready）。
- PR #689 merged `ab6d002fba8f431dea4e6b5863be8445979cc8ff`（reviewed `8ebd92c3e3` + delta
  `b3de792f21` 空 commit；砚砚 approve；PR CI run `53170706985` success）；post-merge CI run
  `53171328824` success；runtime 部署 `ab6d002f`（boot 384，health ready）。
- 本地：daemon 201 files / 1323 tests、web 84 files / 493 tests、`npm run check`、`build:offline`、
  e2e `f145` + `f083` 4/4 全绿。
- 归属口径实测（只读现网 DB）：二期 10/10 gates 归到 F018/F019（evidenceRefs 全覆盖）；一期
  98/98（82 evidenceRefs + 16 正文兜底）。
- Playwright 真实页面复验（`localhost:3005`，`ab6d002f`）：
  - **二期**：切换器 `全部 / F018 / F019 · 当前`；默认 F019（`签核历史：F019 5 次决策（completion 1 /
    acceptance 1 / merge 1 / quality 1 / design 1）· thread 共 10 次`）；切 F018 →
    `F018 5 次决策` + design rev `69bce2c37f`（15 小时前，4 证据）≠ F019 rev `f405e04ced`（14 小时前，
    5 证据）；「全部」→ `10 次决策（completion 2 / acceptance 2 / merge 2 / quality 2 / design 2）`；
  - **全部轮次**：二期 19 轮（首行 = 最早「未登记」轮、末行 = 最新「验收 completion」）；收起 → 0 行 +
    「展开 19 轮 ▾」；展开 → 19 行；一期 143 轮（`scrollHeight 5524 / clientHeight 589`）；
  - **排版**：签核历史 / 角色汇总 offset 13px；「全部轮次」单行；
  - 截图：`f145-sop-page-live-1440.png` / `f145-sop-page-live-detail-1440.png` 更新（`ab6d002f`）。
- P3（砚砚 放行）：历史归属第三层（正文 F 号）多 feature 同 thread 可能取错（新记录已结构化）；
  `gateCountsByFeature` 只计归属成功的 gate（未归属仍在「全部」视图）；切换器选中态在组件 state
  （无 URL 深链，v1 可接受）。
