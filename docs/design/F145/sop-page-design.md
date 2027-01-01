# Workspace「SOP」页面设计（当前 thread 的 SOP 轨迹图）— 待 review

> 设计稿：`sop-page-mockup.html`（真实数据来自 SuperFinaceTeam 开发 thread：development@0.14.0）。
> 截图：`sop-page-mockup-1440.png`（浅色）/ `sop-page-mockup-dark-1440.png`（暗色）。

## 0. 一句话

在 Workspace 右栏新增一个只读 surface「SOP」：把当前 thread 的 SOP 走法画成一张
「stage 路径 + gate 签核 + 轮次」的轨迹图，并带上 4 项 checks / 规则评估 / review verdict；
点轮次跳进「轨迹」，点 gate 跳回签核消息。

## 1. 入口与位置

- Workspace 右栏（`RightRail`）新增 surface `sop`（label「SOP」），与 轨迹 / Observability / 任务 / 产物 并列。
- Workspace Home（右栏 tabs 的 `+`）新增卡片「SOP · 当前 thread 的 SOP 轨迹图（stage / gate / 轮次）」。
- 不做顶栏独立按钮（避免顶栏拥挤）。

## 2. 页面结构（从上到下）

1. **Header / 绑定**
   - `SOP` 标题 + `development@0.14.0` chip + `active` 状态点 + `revision 5868d6e…` + 刷新。
   - 角色指派：架构师 / 编码 / 检视 / 验收 → 对应 agent（`sopBinding.roleAssignments`）。
   - 当前 stage（`bulletin.stage`）+ `batonHolder` + 关联 feature（`bulletin.featureId` +
     feature index 的 status/title）。
2. **SOP 轨迹图**（核心）——6 个 stage 的纵向路径（顺序取编译后 `sop.stages`）：
   - 节点状态：已过 / 当前（= `bulletin.stage`）/ 未到；
   - 每个 stage 挂它的 gate（`sop.gates`）：**gate chip = 最新决策**（`latestGates`：
     approved / changes_requested / blocked），meta = signer role · 时间 · exactRevision 短 hash ·
     evidence 数；无记录 →「待签」；
   - 该 stage 的轮次：按 `sopTrace.stageHint` 聚合（role ×N chips）；
   - 底部：签核历史计数（design 12 / quality 20 / review 20 / merge 12 / acceptance 18 /
     completion 16 = 98，全量来自 `messages/store.listSopGates`）。
3. **角色流转（轮次时间线）**——最近 20 轮（`/api/thread-trajectory`）：
   - 每行：role 色点 + role + `stageHint`（mono）+ 耗时 / tools / errors；点击 →
     `openTrajectory(threadId, { invocationId })` 打开「轨迹」并 focus 该轮；
   - 「显示全部 20 轮」→ 聚合统计（architect 4 / coder 7 / reviewer 2 / acceptor 7）；
   - 截断提示「仅加载最近 20 轮」；degraded 轮次以 warn 色标出。
4. **健康**
   - 4 项 checks（attested / verified / unknown，来自 `materializeWorkflowChecks(bulletin.checks)`）；
   - 规则评估（F121 advisory）：pass / violation / unknown 计数 + 违规列表（点开看证据）；
     无绑定/无评估时显示「—」；
   - 最近 review：latestRequest 状态（pending / acknowledged / verdicted）+ latestVerdict
     （approved / changes_requested、reviewer、exact HEAD）。

## 3. 交互

- 点 gate 行 → 展开详情（decision / signer agent+role / exactRevision / recordedAt /
  evidenceRefs）+「跳回原消息」（`/thread/:id?message=<messageId>`）。
- 点轮次行 → 切到「轨迹」surface 并 focus 该 invocation。
- 点 stage 头 → 折叠/展开该 stage（默认全展开）。
- 刷新 → 重拉 workflow-sop + trajectory。

## 4. 数据契约

- **新增只读 API**：`GET /api/threads/:threadId/workflow-sop` → `WorkflowSopView`
  （与 A2A 工具 `superagentteam_get_workflow_sop` 同一投影：把 `tool-service.getWorkflowSop` 的组装逻辑
  抽成共享函数，工具与路由共用；权限同 `thread.createdBy === session.userId`）。
  - 返回：`sop`（definition@version / revision / status / stages / gates）、`bulletin`、`checks`、
    `feature`、`latestGates`、`review`、`ruleEvaluation`（`projectProfile` 可暂不展示）。
  - 扩展字段：`gateCounts`（全量 gate 计数，`messages/store.listSopGates` 已有）。
- **复用现有**：`GET /api/thread-trajectory?threadId=…`（`trajectoryApi.get`）→ 每轮
  `agents[].sopTrace`（role / stageHint / sopVersion / degraded / hashes）+ 时长/tools/errors。
- **web**：新增 `domains/workflow-sop/api.ts` + `SopPane`（挂 `RightRail` surface `sop`）+
  `WorkspaceHome` 卡片。

## 5. 状态与边界

- **base-only（未绑定 SOP）**：空态「此 thread 未绑定 SOP（base-only）—— 绑定后这里显示
  stage / gate / 轮次轨迹」。
- **无 gate 记录**：gate 行显示「待签」。
- **trajectory 截断**（默认 20 轮分页）：顶部提示「仅加载最近 N 轮」。
- **版本漂移**：轮次 `sopVersion` ≠ binding 版本 → chip 提示（如 v0.14.0 ×18 · v0.16.0 ×2）。
- **degraded**：`sopTrace.degraded`（sop_invalid / sop_narrative_missing / task_invalid）→ warn chip。
- **不做**：绑定/解绑 SOP（继续走 agent 工具）、gate 编辑、跨 thread 汇总、规则评估升级为阻断。

## 6. 待拍板 / 数据口径

1. **stage 顺序**：按编译后 definition 顺序（kickoff → impl → quality_gate → review → merge →
   completion），不按「实际走过」重排 —— 可以吗？
2. **stageHint 口径**：`stageHint` 是「该轮开始时」的告示牌；实测 SuperFinaceTeam thread 20 轮里
   12 轮是 `completion`（后期多轮收尾都落在 completion）。v1 如实展示，不重新推断轮次属于哪个 stage —— 接受吗？
3. **gate 窗口**：工具版 `latestGates` 只看最近 200 条消息；页面 v1 沿用（标「最近」），另补
   `gateCounts` 全量计数。要全量 gate 历史的话再扩（`listSopGates` 已支持）。
4. **当前 stage**：以 `bulletin.stage` 为准（可能滞后于最新 gate 记录）—— 要不要同时高亮「最新 gate 所属 stage」？
5. **ruleEvaluation**（advisory）是否要显眼位置（违规数徽标）？

## 7. Follow-up（2027-01-01，PR #685）

Operator 实测反馈 4 点 → 已改：

1. **关联 feature 全量**：`WorkflowSopView.features`（`thread.featureIds` ∪ `bulletin.featureId`）；
   「关联 feature」列全部 chips（id + status）+「当前 feature」行（title）；`feature` 保留。
2. **可滚动**：`.st-sop-section { flex: none }`（原为 flex 子项 + `overflow: hidden` 被压缩裁切）。
3. **角色流转改全量 stage 流程**：`roleFlow` = 全 thread 轮次按 `stageHint × actingRole` 汇总
   （definition 序）→ 页面上方全量 stage 流程行（kickoff → completion）+ 总计；最近 20 轮列表
   改标「最近轮次」；轨迹图 stage 轮次聚合同用全量 flow。
4. **keep-alive**：RightRail 已打开 surface 全部保持挂载（`hidden` 切换），切 tab 不重载、不丢状态。

（原第 2/3 节的「bulletin.featureId 单 feature」「最近 20 轮角色流转」口径以本节为准。）

## 8. Follow-up round 2（2027-01-01，PR #688 + #689）

Operator 二轮反馈：per-feature 轨迹切换 / 全部轮次 / 排版。口径：

- **feature 切换器**（SOP 轨迹图头部）：`[全部] [F018] [F019 · 当前] …`，默认选当前 feature；
  选中后显示该 feature 的 gate 决策（`gateDecisionsByFeature`，归属链：结构化 `featureId` →
  `evidenceRefs` feature doc → gate 正文 F 号，白名单 ∈ `thread.featureIds`）、stage 状态与
  `gateCountsByFeature` 计数（+ thread 总数）；`全部` = thread 级（latest gate + stage 轮次聚合）。
  stage 轮次 chips 只在「全部」视图（轮次无 feature 归属）。
- **全部轮次**：`roleFlow.turns`（route 专属，全量时间正序）替换「最近轮次」；列表默认展开、可
  「收起/展开」；旧 payload 回退最近轮次。
- **排版**：section note 左右 12px（`.st-sop-section-note`）；「全部轮次」header 允许整组换行 +
  label nowrap。
