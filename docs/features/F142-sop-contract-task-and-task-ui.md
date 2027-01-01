---
feature_ids: [superagentteam/F142]
related_features: [superagentteam/F097, superagentteam/F098, superagentteam/F105, superagentteam/F089, superagentteam/F095]
topics: [sop, contract-task, task-ui, skill]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：1）SOP feature 开发要补契约任务要求（不是普通任务）；2）Task 页面 UI 太丑，完成态标题不要划掉，每个任务标出 task 类型（普通任务/契约任务/PR 跟踪/Issue 跟踪）；3）SuperAgentTeam Task skill 里「另一只猫」改 agent。"
---

# F142: SOP 契约任务要求 + Task 面类型/UI 打磨 + task skill 术语修正

> **Status: implemented — PR #673 merged `2eacbdea`（reviewed exact HEAD `f129cfd49` + delta
> `ce1ccace7`（e2e ci-fix），砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53127008324`
> 7/7 绿、post-merge CI run `53128079319` success；runtime 部署 `2eacbdea`（boot 372，
> health ready）；真实页面实测：/tasks 单「任务类型筛选」5 选项 + 每任务类型 chip；三期
> thread 任务面 done 标题无删除线（`textDecorationLine: none`，301×40 独占一行）+ 「普通任务」
> chip。**

## Why

- **SOP 缺契约任务要求**：F097/F098 把需求 / Feature 开发归为契约任务（`kind=work` +
  `entrustedWork`），但 `develop-sop.yaml` / `docs/sop/develop-sop.md` 完全没有 task 规则，
  `superagentteam-feat-lifecycle` 还指引普通 `create_task` + `update_task done` →
  三期 F020 的 architect 建的是普通任务（`entrusted_work_json = null`），契约任务路径
  在 dogfood 里从未被走过。
- **Task 面 UI**：thread 任务面板窄栏里任务标题被一排 badge 挤成逐字竖排；完成态标题有
  删除线（operator：不要划掉）；普通任务 / 契约任务没有统一类型标识（只有 PR / Issue
  部分有 chip）；/tasks 的「任务类型筛选」与「契约任务筛选」两个下拉语义重叠。
- **task skill 术语**：`superagentteam-task` 里写着「要叫醒另一只猫」，SAT 没有猫，应是 agent。

## What

1. **SOP 补契约任务要求**：
   - `sop-definitions/develop-sop.yaml`（version 0.16.0）：
     - kickoff 增 hard_rule `kickoff-contract-task`：Feature 开发在 kickoff 用
       `superagentteam_create_task` 建**契约任务**（`kind=work` + `entrustedWork`：
       `admission.sourceRefs` 引用同 thread operator 消息、`developmentScope` 锁定
       feature/phase/acceptedRevision、`intendedOutcome`、`closure.condition/expectedSignal`），
       不用普通任务；
     - completion 增 hard_rule `completion-contract-close`：契约任务用
       `superagentteam_close_contract_task`（satisfied + `evidenceRefs`）证据化关闭，
       不用 `update_task status=done`（会被 `contract_requires_close` 拒）。
   - `docs/sop/develop-sop.md` 同步（§7.1 Kickoff、§7.7 Acceptance / completion）；
   - `docs/architecture/0022-sop-platform.md` 版本注记；`npm run gen:sop-definitions` 重生成
     `sop-definition.generated.ts`；相关测试（rules 计数 / version / prompt prefix）更新。
2. **skills**：
   - `superagentteam-feat-lifecycle` §1.2 第 6 条：跨轮跟踪用 `create_task` + `entrustedWork`
     建契约任务，close 走 `close_contract_task` + evidenceRefs；
   - `superagentteam-task`：猫 → agent（「要叫醒另一个 agent / 派活」「另一只 agent」等）。
3. **Task 面 UI**：
   - `TasksPane`（thread Workspace 任务面）与 `TasksPage`（/tasks）：每个任务统一渲染
     类型 chip：普通任务 / 契约任务 / PR 跟踪 / Issue 跟踪（`taskTypeOf` 派生 helper）；
   - 去掉 done 任务的标题删除线（`.st-task-item.is-done .st-task-title` line-through）；
   - 任务卡布局：状态 + 标题独占一行，类型 / feature / dispatch / custody / completion
     等 badge 换到下一行（窄栏不再把标题挤成竖排）；
   - /tasks 筛选合并为单个「任务类型」select：全部类型 / 普通任务 / 契约任务 / PR 跟踪 /
     Issue 跟踪（替换语义重叠的两个下拉）；
   - badge / 卡片视觉统一（token 化，light/dark 可用）。

## Acceptance Criteria

- [x] AC-1：`develop-sop.yaml` 0.16.0 含 `kickoff-contract-task` + `completion-contract-close`
      两条 hard_rule；`docs/sop/develop-sop.md` 同步；`gen:sop-definitions` 生成物与 rules
      计数/version 测试绿。
- [x] AC-2：`superagentteam-feat-lifecycle` 指引契约任务（`create_task` + `entrustedWork`，
      `close_contract_task` 关闭）；`superagentteam-task` 中「猫」改 agent。
- [x] AC-3：TasksPane 与 TasksPage 每个任务显示类型 chip（普通任务 / 契约任务 / PR 跟踪 /
      Issue 跟踪）；done 标题无删除线；窄栏任务卡标题不再被 badge 挤压成竖排。
- [x] AC-4：/tasks 单个「任务类型」筛选 select（5 选项）生效并替换原两个下拉。
- [x] AC-5：web / daemon / scripts 测试 + `npm run check` + `build:offline` 绿；非作者
      exact-HEAD review；部署后真实页面复验（thread 任务面 + /tasks）。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `scripts/superagentteam/sop-definitions.test.mjs` + daemon `f089-sop-turn-plan` / `f121-sop-rule-eval` / `f107-workflow-board`
- U: `packages/superagentteam-web/test/f142-task-ui.test.tsx`（+ 既有 `tasks-pane` / `tasks-page` 回归）
- P: 部署后 Playwright 真实页面（thread 任务面 + /tasks）+ 截图

## Dependencies

- F097 / F098（契约任务模型与工具）、F105（task base skill）、F089（SOP 定义与生成）

## Risk

- 行为面：SOP 规则新增（manual_only） + UI 展示调整；无后端行为变化。
- 数据面：无 migration。
- 安全面：无。
- 契约面：SOP definition version 0.15.0 → 0.16.0（rules 增删 = semver minor，按 0022 §7.2）。
- 不可逆：无。

## Open Questions

- 无。

## 合入与部署

- PR #673 merged `2eacbdeaee7d2b1d74d4a9e0df11952d7e59fa2c`（reviewed exact HEAD
  `f129cfd4974419063da5fd90334ead033b8831a7`；e2e-browser 因 F098 spec 旧 testid 失败 →
  修 e2e 选择器（+3-3，生产代码零变化）→ 新 HEAD `ce1ccace7d425400595b50674f039749ad673b7e`
  砚砚 delta confirm；P1/P2 零，3 条 P3 放行）。
- PR CI run `53127008324` 7/7 绿（f080-message-actions 一次 flaky → rerun failed 通过）；
  post-merge CI run `53128079319` success。
- runtime 部署 `2eacbdea`（boot 372，health ready）；Playwright 真实页面：
  - /tasks：单「任务类型筛选」select（全部类型 / 普通任务 / 契约任务 / PR 跟踪 / Issue 跟踪），
    卡上「普通任务」chip + F 号 + 未派发；
  - 三期 thread 任务面：done 任务标题 `textDecorationLine: none`、宽 301px 高 40px（独占一行，
    不再竖排）、类型 chip「普通任务」。
  - 截图：`f142-tasks-page-before.png` / `f142-tasks-page-after.png` /
    `f142-thread-task-pane-before.png` / `f142-thread-task-pane-after.png` /
    `f142-live-task-pane.png`。
