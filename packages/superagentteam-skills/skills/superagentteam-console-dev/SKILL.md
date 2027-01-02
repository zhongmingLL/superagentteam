---
name: superagentteam-console-dev
description: SuperAgentTeam Console 前端交付范式（只适用于 SAT Console / superagentteam-web 或项目显式采用该规范）：用 Product / Design-System / Implementation / Verification 四道门禁，把真实入口、设计 token、交互状态和浏览器证据落到可验收的前端代码。
triggers: ["Console 前端", "新增页面", "settings section", "重构布局", "前端交付", "UI 状态", "真实入口验收"]
---

# Console-Dev — 前端交付四道门

> **适用范围**：本 skill 只适用于 SAT Console（`superagentteam-web`）或项目 `AGENTS.md` /
> `superagentteam.project.yaml` 明确采用 SAT Console 规范的前端。外部项目按其自身前端框架、设计系统、
> 入口与验收约定执行，不套用 `AppShell` / `NavRail` / `tokens.css` / `docs/design/Fxxx` 路径，也不强制
> SAT Console 的四道门。

Console 前端先定入口和状态，再写组件。这个 skill 不替代 `superagentteam-tdd` /
`superagentteam-quality-gate`；它补齐前端特有的产品路径、设计 token、交互状态和
视觉证明。

方向已确认时，下面四项由同一作者随实现自检，不是四轮 A2A 或新审批：第一小时先挂上
真实入口，自己走关键交互、对照原约定并留截图，再跑受影响检查；不等 review / full
gate 才第一次打开页面。SAT 仓库代码改动仍按 SAT `AGENTS.md` / DP-SOP-1 走风险匹配的非作者
review。复用已成立的设计证据，只验证本次变化涉及的状态；用户不承担首轮 QA。

## Gate 1：Product Gate

先回答：用户从哪里进入？这个能力属于哪个层级？

| 层级 | SAT Console 位置 | 门槛 |
|---|---|---|
| L1 主导航 | `AppShell` / `NavRail` 的 Home / Thread 等每日入口 | 极慎重，通常需要 operator 决策 |
| L2 `/settings` | 管理 / 配置 UI | 默认放这里 |
| L3 settings section | 只读、分析、运维子视图 | 自助选择合适分区 |
| L4 独立 route | `/thread/:threadId`、`/scheduled`、`/needs-me` 等专属布局 / 流程 | 先讨论入口理由 |

涉及状态的 UI 需考虑 loading / empty / partial / full / error、身份权限和 desktop /
mobile 中实际相关的状态。矩阵用于发现独有风险，不要求全组合各跑完整旅程；测试层级
与成本按 `docs/architecture/0021-e2e-acceptance-standard.md` 的 U 层规则选择。

## Gate 2：Design-System Gate

首启、多步任务或跨界面交接的理解顺序仍不清楚时，先核对：用户问题是什么、可见结果
是什么、真实推进条件是什么、完成后返回哪里（方法见
[`refs/interaction-narrative.md`](refs/interaction-narrative.md)）。已有明确路径的
实现 / 点改不新增设计关卡。

新增或实质改变 UI/UX，先按 `superagentteam-feat-lifecycle` 的 Design Gate 确认用户
任务与体验方向，并在真实宿主和可信内容态里验证主对象、主动作与状态反馈：

设计检查单见
[`../superagentteam-feat-lifecycle/refs/design-in-context-checklist.md`](../superagentteam-feat-lifecycle/refs/design-in-context-checklist.md)。

- 参考同类产品与 operator 给的参考，保留成立的操作与空间关系；
- 需要共创时拿具体稿和推荐及时校准；
- 不能把“使用了 token”当作设计通过。

**新代码 token first：** 颜色、边框、语义状态优先复用
`packages/superagentteam-web/src/styles/tokens.css` 的 CSS variables 和现有组件
primitive。旧代码迁移可以渐进，但 debt 清单只能减少，不能因为新功能扩大豁免。

设计证据放 `docs/design/Fxxx/`；feature doc 记录入口、状态与参考。

## Gate 3：Implementation Gate

| 规则 | 处置 |
|---|---|
| 200 行 | 触发拆分审查 |
| 350 行 | 默认必须拆，除非结构理由写清楚 |
| 敏感值 | 展示值和提交值分离；redacted placeholder 不能回写 |
| settings migration | 写清 Source Behavior / Must Preserve Home Behavior / Decision / Proof |

拆分方向优先是视觉独立 sub-component，不是把小工具函数切碎。行数本身不构成产品 P1，
不为这些阈值另写数行 UT。

## Gate 4：Verification Gate

UI 工作必须打开真实入口。证据写清 URL / 操作 / 结果，并按 0021 的 U 层要求给浏览器
证据；读代码不等于看效果。视觉证据的适用性、落点与 runtime guard 见
[`../superagentteam-quality-gate/refs/vision-evidence-workflow.md`](../superagentteam-quality-gate/refs/vision-evidence-workflow.md)。

必须给证据：

- Golden path 走通；
- 以同一用户任务对照参考与实际运行页面；对象操作、输入和提交的连续体验成立，不能只凭
  控件齐全或无横向溢出判通过；
- 至少覆盖一个非 happy path 状态（loading / empty / partial / error 中与本次相关的）；
- 改共享 primitive 时抽样兄弟页面；
- modal 检查 footer、滚动容器、sticky action、ESC / 关闭行为；
- 暗色 / 移动端如果会被影响，必须抽样；
- 截图或录屏放 `docs/design/Fxxx/`，并在 feature doc / PR 引用实际路径；
- 对照本次改动碰到的前端错题（历史回归、设计 review finding），逐条说明已覆盖或标缺口。

## Common Mistakes

| 错误 | 后果 | 修复 |
|---|---|---|
| 先写组件再找入口 | L1 导航膨胀，后续难回滚 | 先过 Product Gate |
| 把 source PR 整块搬进 settings | 带入 service / auth / chat 红区 | manual-port 到最小 source intent |
| 用 hardcoded 视觉值补样式 | 设计体系继续分叉 | 先查 `tokens.css` 的 token / primitive |
| 展示用 redacted 值进入 draft | 覆盖真实 secret | display value 和 submit payload 分层 |
| 只跑类型检查 | UI 状态、滚动、modal 回归漏检 | focused test + 真实浏览器 U 层证据 |
| 用 mock 截图宣称真实模型已验证 | 证据层级混写 | 按 0021 标清 B / U / P 与 real / mock |
| 外部项目套用 SAT Console 的 AppShell / tokens / docs/design 路径 | 按项目自身前端规范；本 skill 只用于 SAT Console / 显式采用的项目 |

## 和其他 skill 的区别

- `superagentteam-tdd`：负责测试驱动实现；`console-dev` 负责前端入口、状态和视觉门禁。
- `superagentteam-quality-gate`：交付前总门禁；`console-dev` 是前端子门禁。
- `superagentteam-rich-messaging`：负责 Chat 内结构化产出；`console-dev` 负责 Console
  页面与交互。
- Playwright MCP 已加载：设计稿基于 HTML（可运行原型）+ Playwright MCP 截图（主旅程 / 默认态 /
  窄屏态）交 operator review；验收端到端体验（Playwright MCP 操作真实页面）+ 截图 / 录屏呈现给
  operator。设计稿与截图按 `docs/design/` + U 层证据归档。允许根 / 截图落盘路径 / 常见坑见
  `superagentteam-playwright`。

## 参考

- `packages/superagentteam-web/src/App.tsx`：实际路由与入口。
- `packages/superagentteam-web/src/components/layout/AppShell.tsx` / `NavRail.tsx`：
  L1 导航。
- `packages/superagentteam-web/src/styles/tokens.css` / `global.css`：设计 token。
- `docs/architecture/0021-e2e-acceptance-standard.md`：B / U / P 证据分层与 U 层准入。
- `docs/design/Fxxx/`：真实页面截图与设计证据。
