---
feature_ids: [superagentteam/F070]
related_features: [superagentteam/F057, superagentteam/F058, superagentteam/F065, superagentteam/F066, superagentteam/F067, superagentteam/F068, superagentteam/F069]
title: "F070: Workspace Workbench — 拖拽/全屏/多页 + VSCode 式文件页"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-01
updated: 2026-12-01
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：① 右栏不可拖拽改大小、不可全屏；② 文件区点击没有跳转查看，希望做成 VSCode 页面；③ 像 Clowder 那样多页排列，选择一个打开一页。先用 HTML 原型 review，pencil 正式稿待 pen.dev 额度恢复。"
---

# F070: Workspace Workbench

## Why

F065 的右侧栏是固定宽度的单页三 tab；operator 实际使用中三个痛点：

1. 不能拖拽调整边界宽度，也没有全屏模式；
2. 文件区缺少「编辑器页」的阅读体验（跳转查看、面包屑、文件 tab、行号、高亮）；
3. 不能像 Clowder F307 那样多页并存——多个功能（文件/变更/Git/预览/状态/任务）
   应作为一个工作台页面集合，选择一个打开一页。

## 设计（HTML 原型，operator 已确认 2026-12-01）

原型：`docs/prototypes/F070-workspace-workbench/index.html`（单文件可交互）；
截图：`docs/prototypes/F070-workspace-workbench/screenshots/`。

交互决策：

- **拖拽与全屏**：右栏左边缘拖拽调宽（320–760px），双击复位 420px；
  tab 条 `⤢` 全屏（Workspace 占满主区，Chat/侧栏让位，Escape 退出）；
  `◱` 原位专注（收起导航 chrome，原型占位）。
- **VSCode 式文件页**：面包屑 + 文件树 + 编辑器（文件 tab、行号、语法高亮）；
  点击树中文件直接在编辑器切换。
- **多页工作台**：tab 条（可关闭/切换）+ `+` 打开 Home 功能卡片页
  （文件与代码 / 变更 / Git / 页面预览 / 状态与会话 / 任务），选择一个在右栏
  打开一页；对应 Clowder F307 的 surface 模型（Home → tab）。
- 390：工作台全屏、树与编辑器上下分栏。

## 原型阶段范围（历史）

- 仅 HTML 原型 + 本 doc/BACKLOG 登记；不改产品代码。
- 原型确认后正式立项实现：F065 右栏布局升级（拖拽/全屏/多 tab）+ 文件页
  编辑器化；现有 F057/F058/F059/F066/F067/F068/F069 能力作为 surface 内容接入。

## 原型阶段非目标（历史）

- 正式产品实现、状态持久化、split/sidecar 完整拓扑（F307 级）。
- pencil 正式设计稿（pen.dev free plan 额度用尽，恢复后补）。

## 验收（原型 review）

- [x] operator 确认三个交互方向（拖拽+全屏 / 编辑器页 / 多页 Home）。

## 实现（产品）

2026-12-01 实现完成（PR #328，exact HEAD `df266368e`）：布局（拖拽/全屏）→
多页 tab → 文件页编辑器化。

- `domains/workspace/store.ts`：surface 模型（files/sessions/observability/changes/
  git/preview/tasks）、activeSurface、fullscreen、width（localStorage 持久化）、
  pendingOpen；surface 开关/关闭回退。
- `components/layout/RightRail.tsx`：Workspace 标题置顶（header → tabs → content）、
  左边缘拖拽 320–760px + 双击复位、全屏（fixed inset，Escape 退出）、多 tab
  （关闭/切换）、`+` 打开 Home；Sessions/Observability/占位 surface。
- `components/workspace/WorkspaceHome.tsx`：功能卡片（无字符图标）。
- `WorkspacePanel`：embedded 模式（去掉自身 header，refresh 移入子 tabs 行）；
  文件页改为面包屑 + 左树（170px）+ 右编辑器布局；搜索栏移到 body 外。
- 390：右栏全屏；文件页树/编辑器上下分栏（40%）。

## 证据（实现）

- web 单测 **206/206（43 files）**（right-rail 6 条重写：header 置顶/Home 卡片/
  tab 关闭/拖拽复位/全屏 Escape/关闭）。
- E2E **19/19**：新增 `f070-workspace-workbench.spec.ts`（拖拽/复位/全屏/Home/
  tab 关闭）；F054/F055/F065 适配 Home 卡片入口。
- 视觉：`docs/design/F070/`（1440 文件页、1440 Home、1440 全屏、390 文件页）。

## 验收（实现）

- [x] 拖拽 320–760px、双击复位 420、宽度 localStorage 持久化。
- [x] 全屏 fixed inset + Escape 退出；Chat 保持 mounted，退出后状态无损。
- [x] surface tab 切换/关闭 + `+` Home 功能卡片入口；关闭 active 时回退相邻或 home。
- [x] VSCode 式文件页（面包屑 + 左树 170px + 编辑器 tab/行号/高亮）。
- [x] 390：右栏全屏；文件页树/编辑器上下分栏。
- [x] F054/F055/F065 经 Home 卡片入口等价覆盖。

## AC-E2E（0021）

- B: n/a — web-only，无 daemon/API 行为变更。
- U: `packages/superagentteam-web/e2e/tests/f070-workspace-workbench.spec.ts`
  （拖拽/复位/全屏/Home/tab 关闭）；F054/F055/F065 适配 Home 入口；视觉证据
  `docs/design/F070/`。
- P: n/a — 无调度/写路径变更。

## 合入与部署

- PR #328 merged `f57dda74f`；reviewed HEAD `df266368e`；砚砚 approve（布局回归 /
  store 生命周期 / 拖拽全屏 / e2e 适配四项通过，无 P1/P2）；CI 6/6。
- web-only 部署：runtime worktree ff-only 到 `f57dda74f` 并重建 web dist；3005
  已实服新 bundle（含 F070 文案），health ready；daemon 无变更未重启，
  `runningRevision` 仍为 `ea3b60426`。
- 两个 non-blocking nano 记 v2：拖拽中每像素 localStorage 写（改为 drag end 写
  一次）；resize handle 无键盘 resize（a11y）。

## Follow-up（2026-12-01：Workspace UX bugs）

operator 实机反馈 4 项，均已修复（web-only）：

1. **打开 Workspace 先进导航 Home**：store 初始 `surfaces=[]`、`activeSurface=home`；
   点击 Workspace 按钮打开时回到 Home 卡片列表。F067 直接文件跳转仍走
   `openFor(threadId,"files")`，直接打开文件页。
2. **文件树/内容区滚动**：根因是嵌入右栏的 `.st-workspace-panel` 仍 `flex:none`，
   被内容撑到 8973px（父容器仅 564px），内部 `overflow:auto` 永不触发。修复为
   `flex:1; min-height:0; overflow:hidden`，并给 `.st-right-rail-body` 加
   `overflow:hidden`；树与 viewer 各自滚动。
3. **搜索模式移到搜索框右侧**：参考 Clowder 的 All/File/Aa 循环按钮，改为输入框
   右侧单按钮循环「内容 / 文件名」，placeholder 随模式变化。
4. **Markdown 相对链接**：`workspace-links.ts` 把相对/根相对链接解析到工作区路径，
   点击后在同一 viewer 打开（支持 `../`、query/hash、percent decode）；外部链接、
   anchor 保持默认；越界路径阻止跳转并提示。修复 `docs/README.md` 等链接跳首页。

验证：web 215/215（44 files），新增 `workspace-links.test.ts` 与面板链接测试；
E2E 21/21，F057 增加相对链接打开与树/viewer 双向滚动断言；`npm run check` 绿。

Review 修复（2026-12-01）：Markdown 链接 handler 改为 ref + 稳定 callback，避免
每次 WorkspacePanel 渲染重建 `MarkdownContent` components 导致 ReactMarkdown 全量
重解析（拖拽/搜索输入同族卡顿）；markdown `path:line` 路由到 `openFile(path,line)`；
external-link 判定收敛到 `workspace-links.ts` 单一实现。P3-3（重开回 Home 丢失上次
页面）保持当前语义，不记录为 bug。

### 合入与部署（follow-up）

- PR #332 merged `3ba14cdb2`；reviewed HEAD `0134e4b8c`；砚砚 approve（P2/P3
  修复 + test-only 连续性核验）；CI 6/6。
- runtime worktree ff-only 到 `3ba14cdb2`；web 生产 build 热更新 3005；daemon
  无变更未重启，`runningRevision` 仍为 `44b099f62`；3005 返回 200。
- 实机验收：Workspace 首屏为 Home 卡片；面板高度 564px = rail body（不再被内容
  撑开）；树 `scrollHeight 3423 > clientHeight 482`、viewer `15822 > 452` 且
  scrollTop 可生效；搜索模式切到「文件名」且 placeholder 同步；
  `SUPERAGENTTEAM.md → docs/README.md` 在 viewer 内打开，URL 保持 `/thread/`。
- 截图：`docs/design/F070/f070-followup-home-1440.png`、
  `f070-followup-file-1440.png`、`f070-followup-home-390.png`。

## Follow-up #2（2026-12-01：VSCode 式文件页）

operator 三项交互升级（web-only）：

1. **文件树宽度可拖拽**：树右侧 separator 140–360px 拖拽，双击复位 170，
   localStorage 持久化；390 下隐藏 separator、保持 40% 上下分栏。
2. **多文件 tab**：打开新文件不再覆盖当前文件；tab 可切换/关闭；关闭 active
   tab 回退相邻 tab；无 tab 时显示“打开一个文件开始编辑”。
3. **内联编辑**：文件内容区默认即可编辑（不再有「编辑」按钮）；透明 textarea
   覆盖在语法高亮层上，保留 F068 高亮与行号；Markdown 默认源码编辑 + 预览切换；
   Ctrl/Cmd+S 保存；dirty 时 tab 的 × 变实心 ●，关闭时弹「保存并关闭 / 不保存 /
   取消」；编辑会话在首次保存时惰性签发。

验证：web 220/220（44 files）；E2E 22/22（F071 三项：内联编辑+多 tab+409、
dirty 关闭保存、390）；F070 E2E 增加树宽拖拽/复位断言；`npm run check` 绿。
视觉：`docs/design/F071/f071-edit-1440.png`、`f071-edit-390.png` 已更新。

### 合入与部署（follow-up #2）

- PR #334 merged `e509f3136`；reviewed HEAD `8b7f354c3`（初审 `6205e6c23`，
  base-only 连续性继承）；砚砚 approve；CI 6/6。
- runtime worktree ff-only 到 `e509f3136`；`npm install` 激活 cross-spawn 7.1.0
  supply-chain hotfix；`build:offline` + web 生产 build；按 runbook 重启后
  health `runningRevision=e509f3136`、3005 200。
- 实机验收：树宽拖拽 170→240、双击复位 170；README + AGENTS 双 tab；内容区
  直接编辑，dirty 时 tab ×→●；关闭弹「保存并关闭 / 不保存 / 取消」，选择不保存
  未写盘。
- 截图：`docs/design/F070/f070-followup2-tabs-1440.png`、
  `f070-followup2-close-dialog-1440.png`。

## Follow-up #3（2026-12-01：树展开联动 + 字号/编辑光标）

operator 实机反馈两项（web-only）：

1. **消息内文件路径打开后左侧树未展开**：`openTab` 现在自动展开目标文件的全部
   祖先目录并按需加载对应 `tree`；选中行 `scrollIntoView({ block: "nearest" })`
   保证在可视区内。深层链接（如 `docs/guide.md:1`）与树内点击同一路径行为一致。
2. **文件页字号偏小 + 内联编辑光标错位**：
   - Markdown 预览字号对齐消息正文（14px；移除旧的 12px 覆盖）；文件树行
     11→13px，代码/编辑器 10.5→12.5px，tab/搜索/状态文案同步上调。
   - textarea 增加 `wrap="off"`，高亮层补 `tab-size: 2`，与 `white-space: pre`
     的 `<pre>` 层保持同一字体、字号、行高与 padding；长缩进行不再软换行，
     caret 与高亮文本对齐。

验证：web 222/222（44 files）；E2E 23/23（新增 F071 光标层一致性断言；
F067 增加深层链接自动展开断言）；`npm run check` 绿。
视觉：`docs/design/F070/f070-followup3-tree-reveal-1440.png`、
`f070-followup3-caret-1440.png`、`f070-followup3-caret-390.png`。

### 合入与部署（follow-up #3）

- PR #337 merged `ab347d821`；reviewed HEAD `77be9ecab`（初审 `863ecac8c`，
  P3 delta 复审 `77be9ecab`，空提交 `f09e228f9` 连续性继承）；砚砚 approve；
  CI 6/6。
- CI 首轮红在 F061 E2E trigger guard（PR body 缺 `E2E-U` 证明行）；补 body 后
  以空提交触发新的 synchronize 事件，guard 与全量检查重跑通过。
- runtime worktree ff-only 到 `ab347d821`；web 生产构建；重启后 health
  `runningRevision=ab347d821`，入口返回 200。
- 实机验收（a2a-测试 thread）：点击消息内
  `packages/superagentteam-shared/src/types/message.ts:46` 后，
  `packages → superagentteam-shared → src → types` 逐级展开，`message.ts`
  选中高亮，树自动滚到 `scrollTop 1578`；编辑器 computed 字号 12.5px、
  line-height 20px、`wrap=off`。
- 截图：`docs/design/F070/f070-followup3-live-evidence.png`。
