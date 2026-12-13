---
feature_ids: [superagentteam/F081]
related_features: [superagentteam/F059, superagentteam/F065, superagentteam/F070, superagentteam/F080]
title: "F081: Trajectory UX v2 — 独立 Workspace 入口 + 消息气泡轨迹 + 能看懂的调用"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: ["砚砚 (Maine Coon/GLM 5.3 Flash)"]
created: 2026-12-05
updated: 2026-12-05
architecture_cell: "hub-action-surface + observability"
map_delta: "update required"
source_decision: "operator 2026-12-05: 轨迹选项为什么和文件在一起？消息气泡上加个轨迹，同时 workspace 增加选项；轨迹内容没有看懂，借鉴 Clowder"
---

# F081: Trajectory UX v2

## Why

F059 把 invocation trajectory 做成了 Workspace「文件与代码」面板里的第三个 tab。
operator 2026-12-05 反馈三点：

1. 轨迹和文件/产物混在一个面板里，语义不对；
2. 消息气泡没有「看这轮轨迹」入口，必须先去 Workspace 翻；
3. 轨迹内容只有英文状态、步骤名和 id，看不懂这轮猫到底做了什么。

Clowder F299 的可用形态是：Workspace 有独立「轨迹」入口；消息上能直接打开对应
invocation；列表先讲清「哪只猫、多久、几次工具、回复了什么」，点进去再用语义时间线
展示过程。本 feature 把 F059 的只读投影升级成这个形态，不新增执行真相。

## 用户结果

- Workspace 首页有独立的「轨迹」卡片；右栏打开后是单列调用列表，不再藏在「文件与代码」里。
- agent / operator 消息的 hover 工具条和手机操作面板都有「轨迹」；点击直接打开 Workspace
  轨迹并定位到这条消息所属的 invocation。
- 调用列表每行先用一句人话说明：谁、状态、耗时、几次工具、回复预览；点进去才看详情。
- 详情顶部有摘要（状态/耗时/工具/回复/开始时间）；先展示触发消息，再按语义时间线展示
  派发、开始处理、Prompt 送达、工具、结束、回复；每步可跳回原消息。
- 状态、按钮和空态全部中文；invocation id 默认收起，仅提供复制。

## 验收标准

- [x] AC-1：Workspace 首页卡片新增「轨迹」；`WorkspaceSurface` 支持独立 `trajectory`；
      「文件与代码」面板只保留文件，不再出现轨迹 tab；产物后续由 F083 提升为独立 surface。
- [x] AC-2：消息 hover 工具条与手机底部操作面板在可归属消息上显示「轨迹」；点击后
      Workspace 打开轨迹 surface，并选中该消息对应 invocation（input/userMessageId 或
      step.messageId 匹配）；无归属时显示可理解的提示，不静默失败。
- [x] AC-3：轨迹列表为单列卡片：中文状态、agent 名称、相对时间、耗时、工具次数、
      回复次数、首条回复/输入预览、短 invocation id；空/加载/错误/截断状态完整。
- [x] AC-4：轨迹详情有可读摘要与语义时间线；工具显示名称/状态/耗时；回复与触发消息
      可跳回；支持返回列表与刷新。
- [x] AC-5：1440 与 390 布局可用；手机端轨迹为全宽覆盖，不横向滚动。
- [x] AC-6：web 定向测试、typecheck/build、E2E 全绿；3005 实机完成 Workspace 入口、
      消息入口与一个真实 invocation 的详情验收；独立 review 覆盖最终 HEAD。

## AC-E2E

- B: docs/reports/2026-12-05-f081-trajectory-ux.md
- U: docs/reports/2026-12-05-f081-trajectory-ux.md (browser spec `packages/superagentteam-web/e2e/tests/f081-trajectory-ux.spec.ts`)
- P: docs/design/F081/f081-live-3005-trajectory-list-1440.png, docs/design/F081/f081-live-3005-trajectory-detail-1440.png, docs/design/F081/f081-live-3005-trajectory-detail-390.png

## 范围

### 入口

- `WorkspaceSurface` 增加 `trajectory`；`WorkspaceHome` 增加卡片。
- `RightRail` 独立渲染 `TrajectoryPane`；`WorkspacePanel` 删除 trajectory prop/tab。
- `workspace` store 增加 `openTrajectory(threadId, focus)` 与 `trajectoryFocus`。

### 消息入口

- `MessageList` / `MessageHoverActions` / `MessageActions` 增加可选 `onTrajectory`。
- 只对 user / agent 消息提供；点击写入 `{ messageId }` focus 并打开 Workspace。
- `TrajectoryPane` 用现有 `ThreadTrajectoryView` 按 `userMessageId` / `step.messageId` 定位，
  不需要新 API 或第二存储。

### 可读轨迹

- 列表卡片：状态中文化、agent、时间、耗时、工具/回复计数、输出预览、短 id。
- 详情：摘要 tiles + 触发消息卡 + 语义时间线（带角色色块/图标/中文标签）+ 工具详情 +
  跳回消息 + 返回列表。
- 单列 list → detail，参考 Clowder；不照搬英文 `Invocations / Sessions / Input generations`。

## 非目标

- 不新增 raw transcript / prompt X-Ray / request generations；这些仍归 F054/F055/F299 参考层。
- 不做跨 thread 全局轨迹、搜索、会话子 tab；现有 Sessions surface 继续独立存在。
- 不改 `GET /api/thread-trajectory` 合同与投影语义；本 feature 是 web-only UX 重排。
- 不做控制面（重试/取消/接管）。

## 风险

- 消息可能没有 trajectory（system/复杂卡片）：入口只在 user/agent 消息出现，找不到时给提示。
- 20 条 invocation 截断时旧消息可能找不到归属：focus 加载上限提升并在未命中时说明。
- 右栏 420px 宽度：使用单列布局，不用左右分栏。

## 验证

- TrajectoryPane：列表摘要、详情、返回、focus 命中/未命中、空/错误/刷新。
- workspace store：独立 surface + focus 生命周期。
- RightRail：轨迹卡片/标签/内容；WorkspacePanel：不再有轨迹 tab。
- MessageList：hover 与手机面板的轨迹动作回调。
- E2E：Workspace 卡片 → 列表 → 详情；消息 hover → 轨迹 focus。
- 3005 实机截图与独立 review。

## 实施与证据（2026-12-05）

- PR #382 merged `6b17c7198`；reviewed HEAD `9b4949f66` + delta `cb081d836`；
  砚砚 approve；CI 5/5。
- Follow-up PR #383 merged `e5844611`；reviewed HEAD `d262c6532`；砚砚 approve；
  CI 5/5；修复长 invocation id 共享 `inv:thread:` 前缀导致短 id 全部相同的问题，
  并补 iPhone 13 手机操作面板轨迹入口 E2E。
- web 46 files / 258 tests；F081 E2E 3/3；全量浏览器 E2E **41/41**；typecheck、
  build、doc-index green。
- runtime 3005/3014 已部署 `e5844611`（daemonBootId `a6489970-c14e-4856-b7e0-b5a38ee6b432`），
  health 双绿、write path ok。
- 实机 thread「F080 实机验收」`thread:f4ded21c-af06-47ca-b2b9-17f8d647a169`：
  消息 hover 与手机 action sheet 均能打开 owning invocation；「文件与代码」不再有轨迹 tab；
  列表/详情 1440、手机 action sheet/详情/列表 390 已实拍。
- 截图：`docs/design/F081/f081-live-3005-*.png`。
