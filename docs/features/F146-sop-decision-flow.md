---
feature_ids: [superagentteam/F146]
related_features: [superagentteam/F056, superagentteam/F089, superagentteam/F092, superagentteam/F142]
topics: [sop, decision, rich-block, interactive]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
source_decision: "operator 2027-01-01（17:29 UTC）3 task 第 1 条：拍板流程，参考 Clowder decision（interactive rich block），用 rich block 可交互呈现——可选选项或输入自己的选项。"
---

# F146: 拍板流程 — operator 决策用 interactive rich block 呈现（选项 / 自填）

> **Status: implemented — PR #691 merged `dff75cef8`（reviewed exact HEAD `bb7346b18`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53174410866` 7/7 绿、post-merge CI run `53175530850` success；runtime 部署 `dff75cef8`（boot 385，health ready，SOP 0.17.0 生效）。**

## Why

- operator 拍板（design_gate 开放问题、Decision Packet 取舍）目前只有纯文本：architect 把开放问题写成文字，operator 只能手打「1A 2A 3A」回复。
- SAT 已有 `interactive` rich block（F056：select / multi-select / card-grid / confirm + `customInput` 自填 + 选择结果作为用户消息返回），但 SOP / skill 没有把「拍板」接到它上面。
- Clowder 参考：F096 interactive rich blocks（选项 + `customInput` 自填）+ F322 conversation decision（live interactive block 常驻 Chat / Needs Me，durable）。

## What

1. SOP 定义（`sop-definitions/develop-sop.yaml` 0.16.0 → 0.17.0）：kickoff 阶段硬规则 `kickoff-operator-decision-interactive` —— 需要 operator 拍板的开放问题 / 取舍必须用 interactive rich block 呈现（每问题一个 select/multi-select block：2–6 选项含推荐 + 「其他（自行输入）」customInput 选项 + messageTemplate）；operator 可选选项或自填，结果作为用户消息返回。
2. Skill 拍板流程：
   - `superagentteam-decision`：新增「拍板流程（interactive rich block）」——block 形状、推荐标注、自填选项、messageTemplate、收到回答后回填决议 + evidenceRefs。
   - `superagentteam-rich-messaging`：interactive 支持 `customInput` 选项；拍板用法指向 `superagentteam-decision`。
   - `superagentteam-plain-language` / `superagentteam-feat-lifecycle`：Decision Packet 处补 interactive 拍板卡指引。
3. 角色基础 prompt（`assets/sop-assets/develop-sop/workflow-triggers.yaml` architect）：拍板用 interactive block 呈现，不用纯文本提问。
4. 参考记录：`docs/reuse/hub-action-surface.md` 补 F146（Clowder F096 + F322 参考）。

（产品面复用既有 F056：web `RichBlocks.tsx` interactive 渲染 + `POST /api/messages/:id/rich-blocks/:blockId/respond` 已支持 select + customInput → 用户消息。）

## Acceptance Criteria

- [ ] AC-1：`develop-sop.yaml` 0.17.0 含 `kickoff-operator-decision-interactive`（blocker / manual_only）；`gen:sop-definitions` 生成文件更新；`check:sop-definitions` / `check:sop-doc-sync` 绿。
- [ ] AC-2：`superagentteam-decision` skill 有「拍板流程（interactive rich block）」：选项 + 「其他（自行输入）」customInput + messageTemplate + 回答回填。
- [ ] AC-3：`rich-messaging` / `plain-language` / `feat-lifecycle` / architect base_prompt 同步指引。
- [ ] AC-4：f121 rule 评估测试（53 rules：52 manual_only + 1 command_pattern）、f089 turn plan（0.17.0）更新并全绿。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: n/a — SOP 规则 / skill / prompt 文案变更，无 runtime 行为代码；由 daemon sop-definitions / turn-plan 测试覆盖
- U: n/a — 无 Hub 界面改动；interactive 渲染复用 F056 既有实现
- P: n/a — 端到端交互（operator 点选/自填 → 用户消息回传）由 Task 3 SuperFinaceTeam 开发需求题实测验证

## Dependencies

- F056 interactive rich blocks（web 渲染 + respond 路由 + customInput 到用户消息）。
- F089/F092 SOP 定义与 skill 装配；F142 SOP contract task。

## Risk

- 行为面：SOP 规则 + skill 文案（角色行为约束）；无代码路径改动。规则是 manual_only，由 operator / reviewer 在 gate 时人工核对。
- 契约面：`develop-sop` 0.16.0 → 0.17.0（旧 binding 钉版本仍可读，drift warning 预期）；generated type 更新。
- 数据面 / 安全面 / 不可逆：无。

## Open Questions

- 无（operator 指示：参考 Clowder decision，interactive rich block 选项 + 自填）。
