---
cell: approval-index
title: "P0 复用卡：Approval Index"
doc_kind: reuse-card
status: approved
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: [烁烁 (Kimi K3), 砚砚 (GLM 5.3 Flash), 墨墨 (Qwen 3.8 Flash)]
operator_signoff: "approved 2026-10-24"
created: 2026-10-24
updated: 2026-12-11
---

# P0 复用卡：Approval Index

> **Thread-first revalidation (2026-11-24): deferred / not-in-v1.** F018 v1 没有
> `approvals` 表，也没有 runtime approval producer registry；审批仍由 operator/human
> 流程承担，`approval` rich block 明确禁止（F031）。等 runtime approval store 重新立项
> 再复用。详见 `../reports/2026-11-24-reuse-thread-first-revalidation.md`。

> **F090 revalidation (2026-12-11, implemented).** SAT 重新立项 F090：只复用
> producer-owned decision、`originRef` + `approvalCardRef` 双锚、operator-only decide、
> read-through projection 与 decision receipt 的契约；**不**建 Clowder proposal 总表，
> **不**引入 task/custody/action lease。v1 producer 是通用 `approval.request`，
> canonical store 归它自己；Needs Me 无表，只做读投影。详见
> `../features/F090-approval-hub-needs-me.md`。v1 已合入 `df0eb182b`（PR #456）；
> v2（mention + scheduler proposal/materialization）已合入 `b73aab792`（PR #459）。
> 当前状态 implemented/merged；runtime live acceptance 未声明。

> **DP-MERGE-1=D 影响注（2026-10-25）**：Q3 已冻结——approval decide（operator-only）与 merge:execute（daemon service principal，无 MCP/REST 暴露）是两个 auth 面。详见 `../architecture/merge-authority-drift-audit.md` §9。

## 结论

| 项 | 值 |
|---|---|
| decision | **R0/R1 契约复用；F090 只接 generic `approval.request`（v1+v2 implemented `b73aab792`；live acceptance pending）** |
| priority | **P0** |
| codeteam W | W4 / W7 |
| 一句话 | producer 拥有决定真相；operator 是唯一 decide 身份；Hub 只做统一投影、精确来源与回执。 |
| operator 签字 | [x] 已签（2026-10-24） |

## 覆盖

- canonical: F246
- explicit: F139 / F246 / F260 / F292 / F306
- Batch 0 legacy 归属：授权请求跨渠道通知、Design Gate、Magic Words/愿景 gate 等（见 inventory 中 `architecture_cell=approval-index`）。

## Current truth

- **单一聚合层**：F246 拥有 one shared producer catalog + exhaustive runtime registry；各 producer 把 canonical store 投影成统一 approval item，不能各自造审批中心。
- **双锚与两段状态**：`origin_ref` + `card_ref` 双锚；`resolution(open|accepted|rejected|closed_without_decision)` 与 `materialization(not_started|in_progress|succeeded|failed)` 分离；过期变 stale，不自动 reject。
- **代码面**：`ApprovalPanel`、`ApprovalItemCard`、`ApprovalProvenanceLinks`、`F306ApprovalAdapter`、`DispatchProposalStore`、`F139ApprovalAdapter`。
- **不采用**：聊天里的 approval rich block、agent 通过正文伪造审批、approved 但无 effect proof、中央 proposal 总表、把 Task/custody 当审批前置。

## F090 design delta（2026-12-12；v1+v2 implemented `b73aab792`）

| Clowder 契约 | SAT F090 v1 | 说明 |
|---|---|---|
| producer catalog + adapter | `NeedsMeCatalog` + 一个 `approval.request` 实现 | 先接一类；接口留 seam，不做动态插件系统 |
| producer canonical store | `approval_requests` 归 `approval.request` 自己 | 不是所有未来审批的中央表；未来 producer 自建 store + adapter，或显式 adopt |
| `originRef` + `approvalCardRef` | `source_message_id` + `card_message_id` | 双锚；卡片消息与 approval 行同事务 |
| `ApprovalIngress` publication | `ApprovalService.request()` 单 SQLite 事务 | 卡片是 commit point；失败整体回滚 |
| `Resolution × Materialization` | v1 只落 `resolution`；v2 scheduler proposal 增加 materialization state（`not_started/in_progress/succeeded/failed`）；accepted ≠ executed | 不建通用 effect engine；scheduler proposal 的执行结果单独记录、失败可重试 |
| decision receipt outbox | 决定行 + deterministic receipt message 同事务 | SAT 单 SQLite，无需 outbox |
| Needs Me producer receipt | `NeedsMeProducer` 接口 + 读投影 | unread 复用 `thread_read_state`；不建 attention 表 |
| F306 runtime interaction | 不接 | v1 是审批，不是通用 question broker |
| F310 Task ref | 不接 Task；用 thread/message 坐标 | SAT 没有 TaskItem |

**不复制**：Clowder 的 11-producer registry、task-first approvals 表、custody/action lease、
classic Hub 兼容。**复用**：双锚、producer-owned truth、operator-only decide、
read-through projection、coverage/unavailable 语义、receipt 与 exact return。

**Implementation record (2026-12-11)**：`approval_requests` 表（migration 017）、
approvals service/store、browser routes、Needs Me 读投影与 A2A tools 已随 PR #456
合入 `df0eb182b`；review 修复 F1/F2/F4/R1 一并合入。未部署 runtime，live acceptance
仍未声明；Deferred 项见 feature doc。

**v2 implementation record (2026-12-12)**：L1 mention 读投影、Needs Me umbrella、
L3 scheduler proposal（migration 018 + `superagentteam_propose_schedule` + materialization
retry）与 R2–R5 已随 PR #459 合入 `b73aab792`；砚砚 PASS @ `4515a337c`。
runtime 3005/3014 已部署 v2 `1f44313bd`；live acceptance 进行中（mention 已有真实
open item，scheduler proposal 待实测）。

## Historical task-first mapping (superseded; not v1)

- W1/W4 建 `approvals`；覆盖 critical design / spec_change / merge / blocker / budget-pause；approval decide 只接受 operator credential；routine merge 按 `DP-MERGE-1=D` 由 daemon `service:merge-owner` 执行（无 MCP/REST 暴露）。
- W1 `approvals` 先加 `decided_note` 自由文本；dogfood 期 reject/changes_requested 必须带 note；结构化 F281 why 在 W4+ 接入。
- W7 Hub Approval 面板只读投影 `approvals`；agent 侧只写 request，不写 decision。
- `messages.rich_blocks_json` 的 kind 不含 approval；审批项只能来自 `approvals`。
- 不新增：第二套审批表、agent 可调用的 approve/reject 工具面、自动 merge 路径。

## 风险与回滚

- **风险 P1**：审批请求与决策混在一个 resolution 字段，出现 approved 但未 materialize 的假完成。
- **风险 P2**：过期自动 reject 或聊天卡伪造审批项。
- **回滚**：`approvals` 是新增表；回滚到 W1 基线即可；CLI/Hub 只是投影，不影响其他真相源。

## Review

| 角色 | 关注面 | 结论 |
|---|---|---|
| 烁烁 | W4/W7 approval adapter、producer registry | accept（本轮已处置） |
| 砚砚 | operator-only 权限、双锚、materialization | accept（本轮已处置） |
| 墨墨 | 审批卡/CLI 体验、过期与提醒 | accept（本轮已处置） |
| operator | cell 级决策 | [x] 已签（2026-10-24） |

[宪宪/deepseek-flash🐾]
