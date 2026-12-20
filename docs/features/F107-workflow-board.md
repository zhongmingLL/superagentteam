---
feature_ids: [superagentteam/F107]
related_features: [superagentteam/F089, superagentteam/F106]
topics: [workflow-board, sop-platform, stage-bulletin, checks, a2a-tool]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21：建三个任务 1）Feature index 2）Workflow board 读取 + checks 3）Review 工具化，按照顺序依次开发完成"
---

# F107: Workflow board 读取 + checks

> **Status: implemented — PR #563 merged `5fbba53a3`（reviewed exact HEAD `f7746dfc8`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `5fbba53a3`（bootSequence 281，无新 migration）。** — 依赖 F089（SOP 平台 / stage bulletin）与 F106（feature index）。
> 实施计划：`docs/plans/0088-f107-workflow-board.md`。

## Why

F089 缺口复核把「Workflow board 读取 / checks」列为 P0：当前只有写入侧
`superagentteam_update_workflow_stage`（stage / baton / resumeCapsule），没有
`get_workflow_sop` 等价读模型；`thread_context` 不返回 stage bulletin（stage 只在
system prompt）；bulletin 没有 checks、也没有 feature / BACKLOG 关联。agent 与 operator
无法快速回答「现在在哪个 stage、谁持棒、四项检查到哪了、对应哪个 feature / BACKLOG 状态」。

## Current State / 现状基线

- `ThreadSopStageBulletin`：`stage` / `version` / `updatedAt` / `updatedBy` /
  `batonHolder?` / `nextSkill?` / `resumeCapsule?`（`sop_binding_json.bulletin`）。
- `update_workflow_stage`：校验 stage ∈ 编译定义、`expectedVersion` CAS、写
  stage/baton/nextSkill/resumeCapsule；无 checks / feature 字段。
- `thread_context`：只返回消息窗口（`threadId` / `messages` / `hasMore` / `nextCursor`），
  不返回 SOP / stage / bulletin。
- `record_sop_gate`：把 gate 决策写入 thread message 的 `extra.sopGate`；没有聚合读。
- F106 已提供只读 `superagentteam_feat_index`（BACKLOG + `docs/features/**` +
  `docs/plans/*.md`），可作为 feature/BACKLOG 关联的数据源。

## What

1. **4 项 checks**（Clowder `WorkflowSop.checks` 的 SAT 适配）：
   `qualityGatePassed` / `reviewApproved` / `visionGuardDone` / `branchSynced`；
   状态 `unknown`（默认）/ `attested` / `verified`。agent 经 `update_workflow_stage`
   只能写 `attested` / `unknown`；`verified` 保留给 daemon 侧机器证据（当前无 writer，不伪造）。
2. **feature / BACKLOG 关联**：bulletin 增加 `featureId?: string | null`（F 号规范化）；
   更新时用 F106 `readFeatureIndex` 校验存在；读模型 join 出 title / status /
   backlogStatus / docPath / plans。
3. **只读工具 `superagentteam_get_workflow_sop`**：返回 sop binding（id/version/revision/
   status）、stages / gates、bulletin、materialized checks、feature、latestGates
   （最近 200 条消息按 gateId 取最新 `extra.sopGate`）。
4. **`thread_context` 附带 workflow 摘要**：有 active SOP binding 时返回 stage / baton /
   nextSkill / checks / featureId / bulletinVersion。
5. **写入侧扩展**：`update_workflow_stage` 接受可选 `checks`（partial）与 `featureId`
   （F 号或 null 清除）；未提供字段保持；CAS 沿用。
6. **prompt**：`sop-turn-plan` 的 stage bulletin 段追加 checks / feature 行（有值时）。

**明确不做**：不建第二套 workflow / checks 表；不做 Hub UI；不自动推进 stage 或 gate；
不把 `verified` 写成 agent 可写值；不改 SOP binding revision / session seal。

## 范围

- 在范围内：shared types（checks / bulletin / workflow view）、thread store bulletin
  解析与更新、`update_workflow_stage` 扩展、`get_workflow_sop` 新工具、`thread_context`
  workflow 摘要、prompt 渲染、tool surface / credential allowlist / control dispatch /
  L0 guideline、测试与文档。
- 不在范围内：Hub / Web UI、gate 自动求值器（predicate evaluator）、`verified` 机器
  回写、跨 thread workflow 聚合、Clowder WorkflowSop 表迁移。

## Acceptance Criteria

- [x] AC-1：`superagentteam_get_workflow_sop` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / guideline /
  L0 + prompt golden；默认当前 thread，显式 `threadId` 需同 user；无 SOP binding 返回
  `sop:null` / `bulletin:null` / checks 全 `unknown` 的空视图（不报错）。
- [x] AC-2：`update_workflow_stage` 接受可选 `checks`（partial）与 `featureId`（F 号或
  null）；agent 只能写 `attested` / `unknown`，`verified` → `invalid_input`；未给出字段
  保持；初始 checks 全 `unknown`；`featureId` 经 F106 index 校验，未知 F 号拒绝；
  `expectedVersion` CAS 保持。
- [x] AC-3：读模型返回 sop（id/version/revision/status）、stages / gates、bulletin
  （含 checks/featureId）、materialized checks、feature（F106 entry：title / status /
  backlogStatus / docPath）、latestGates（最近 200 条消息按 gateId 取最新 sopGate，
  确定性有界）。
- [x] AC-4：`thread_context` 在有 active SOP binding 时附带 `workflow` 摘要，无 binding
  时不添加；不泄露消息正文或 secret。
- [x] AC-5：`sop-turn-plan` 的 stage bulletin prompt 在有 checks / featureId 时输出对应
  行，既有无 checks 场景字节不变（golden 更新）。
- [x] AC-6：新增 `f107-workflow-board.test.ts`（store / tool service / control-extension
  真实路径 / thread_context / prompt）；f018/f025/f094 精确清单与 golden 同步；
  `tsc --noEmit`、targeted/full daemon tests、doc/static 门禁全绿；非作者 review。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f107-workflow-board.test.ts`
  （store + tool service + control/extension 真实路径 + thread_context + prompt）。
- U: n/a — 只读 A2A 工具与读模型，无 Hub UI 变化。
- P: n/a — 不新增外部 provider / 外部网络调用。

## Design decisions

1. **复用现有真相，不建第二套表**：bulletin 仍在 `threads.sop_binding_json`；gate
   决策仍以 thread message `extra.sopGate` 为真相；feature/BACKLOG 仍由 F106 读 repo 文档。
2. **checks 写边界**：agent 只能写 `attested` / `unknown`；`verified` 保留给 daemon 机器
   证据（当前不写，避免「人工判断包装成机器 gate」）。
3. **第 4 项 check 用 `branchSynced`**：Clowder 的 `remoteMainSynced` 对应 SAT 的
   `superagentteam-work` 目标分支同步（SAT `main` 是 release baseline，不混用）。
4. **feature 关联显式**：只认 bulletin.featureId，不按 thread 内容猜 feature；未知 F 号
   fail closed。
5. **读模型有界**：`latestGates` 只扫最近 200 条消息、最多 20 个 gate；不扫全历史。

## Dependencies

- F089（SOP binding / stage bulletin / gates / `record_sop_gate`）
- F106（`superagentteam_feat_index` 读模型，用于 feature 校验与 join）

## Risk

- 旧 binding 没有 checks / featureId：读模型给默认 `unknown` / `null`，不迁移、不改写。
- `verified` 暂时没有 writer：文档明确保留，不能把 attestation 冒充 verified。
- `latestGates` 只覆盖最近 200 条消息：长 thread 的旧 gate 可能不在窗口内（返回窗口内
  最新；文档说明边界）。

## Open Questions

- 无阻塞项。
