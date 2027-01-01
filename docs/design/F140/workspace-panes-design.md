# F140 Workspace 三面（变更 / 产物 / Git）设计

Status: implemented（F140；截图见下）· 2027-01-01 · 宪宪

- Feature spec：`docs/features/F140-workspace-panes-redesign.md`
- 截图（隔离实例真实页面，Playwright 1440）：
  - `f140-artifacts-1440.png`（产物：13 条 file-touch，含代码 6 / 文件 7，详情含改动 + 工作区路径）
  - `f140-changes-1440.png`（变更：状态 badge + 文件行 + DiffViewer side-by-side）
  - `f140-git-1440.png`（Git：分支 chip + 3 项未提交 + 状态分组 + 提交卡片 + 文件摘要）
  - `f140-git-dark-1440.png`（Git 暗色主题）

## 0. 一句话

**Workspace 侧栏是 thread 的「工地面」**：变更看未提交 diff、产物看这次会话产出了什么、Git 看分支与提交历史。
三面共用一套节奏：发丝线、四级表面、状态 badge + 等宽路径、紧凑列表行；只用 `tokens.css` 变量，
字号下限 10.5px（`docs/design/typography.md`）。

## 1. 现状与问题

- F137 接入了 `ChangesPane` / `GitPane`，但只写了组件、**没写 CSS**（`st-workspace-pane*` /
  `st-workspace-commit-*` / `st-workspace-changed-*` 在 `global.css` 零规则）→ 浏览器默认 bullet 列表。
- 产物面（`ArtifactsPane`）有样式，但数据源只有 rich blocks + `pr_tracking` → F020 里真实写下的
  `src/ledger-web.js`、`test/ledger-web.test.js`、`docs/features/F020-web-panel.md` 都不算产物。
- 「变更」与「Git」职责边界模糊：Git 面板里也列了 staged/unstaged/untracked 状态。

## 2. Clowder 参考与隔离

| Clowder | SAT F140 | 决定 |
|---|---|---|
| `ChangesPanelV2`：working-tree diff（状态字母 + 增删行数 + 合并/并排 + per-file diff） | 复用 SAT `/api/workspace/diff`（文件列表 + diff，DiffViewer 已带 merged/split） | 借鉴布局：状态 badge + 文件行 + diff；行数统计暂不做 |
| `GitPanelV2`：branch、status 分组、提交历史、git-show、git-health | branch + status 分组 + 最近提交 + 提交文件摘要；无 worktree registry / runtime drift → git-health 不做 | 借鉴卡片行层次 |
| `thread-artifacts-aggregator`：rich blocks + PR tasks + **filesTouched ledger**（Write/Edit/Delete） | 加 `toolEvents`（write/edit/delete）→ `code`/`file` 产物 | 直接对齐 |
| 产物类型 `image/file/code/pr/audio/video/widget` | SAT：`image/file/audio/code/text/pr` | 复用现有类型；file-touch：源码扩展名→`code`，其余→`file` |

## 3. 三面结构（1440）

### 3.1 变更（Changes）

```
┌ 变更 · 2 个文件                                    [ 刷新 ] ┐
│ [ ALL ] 全部变更 diff                                      │
│ [ M ]  docs/features/F020-web-panel.md                    │
│ [ M ]  src/ledger-web.js                                  │
├────────────────────────────────────────────────────────────┤
│ DiffViewer（merged / split，既有样式）                      │
└────────────────────────────────────────────────────────────┘
```

- 文件行：状态 badge（M 琥珀 / A 绿 / D 红 / R 蓝 / ? 灰；ALL 主色）+ 等宽相对路径；选中主色浅底。
- 空：`工作区干净，没有未提交的变更。`；加载/错误沿用 `st-workspace-note/error`。

### 3.2 产物（Artifacts）

沿用 `ArtifactsPane` 现有骨架（范围 tab / 搜索 / 类型 chips / 列表 + 详情）：
- file-touch 产物：`code`（源码扩展名）或 `file`（其余）；行名 = 相对路径，详情显示「改动 create/edit」+ 工作区路径，
  可「跳回原消息 / 在文件系统打开」。
- 空态、计数不变；代码/文件过滤器直接覆盖新来源。

### 3.3 Git

```
┌ Git                                                [ 刷新 ] ┐
│ ⎇ main                                     [ 工作区干净 ]    │
│  已暂存 (0) · 未暂存 (0) · 未跟踪 (0)                       │
│  最近提交 · 30                                              │
│  [8f49f57]  Merge pull request #39 from …      ming · 2 小时前 │
│  [99dc672]  docs(F020): completion truth …    zhongmingLL · … │
│  └ (选中) 2 个文件：path | summary                           │
└────────────────────────────────────────────────────────────┘
```

- 顶部：分支 chip（等宽）+ 干净/脏 badge（绿/琥珀）。
- 状态分组（有内容才显示）：组标题 + 计数；行 = 状态 badge + 等宽路径。
- 提交行：hash 徽章（等宽 10.5px）+ subject（12px）+ `author · 相对时间`（10.5px muted）；
  hover surface-2，选中主色浅底 + 左侧 2px 主色条。
- 选中提交展开文件摘要（卡片，surface-2）。

## 4. 视觉规范（全部走 token）

| 元素 | 规格 |
|---|---|
| pane 容器 | padding 12px 14px；gap 10px；`--st-surface-1` |
| pane 标题 | 13px/600 `--st-ink`；右侧按钮 `st-button st-button-secondary` |
| badge | 10.5px/600 等宽；radius-sm；padding 1px 6px |
| M | `--st-warning` 浅底；A → `--st-success`；D → `--st-danger`；R → `--st-info`；? → `--st-surface-3` + muted |
| 列表行 | 12px；hover `--st-surface-2`；selected `--st-primary-soft` + `--st-primary` |
| 等宽路径/hash | `--st-font-mono` 11px / 10.5px |
| 元信息 | 10.5px `--st-muted` |
| 空/错误 | `st-workspace-empty` / `st-workspace-error`（既有） |

## 5. 状态矩阵

| 状态 | 变更 | Git | 产物 |
|---|---|---|---|
| loading | `正在读取工作区变更…` | `正在读取 Git 状态…` | `加载产物…` |
| empty | `工作区干净，没有未提交的变更。` | `工作区干净。` + `没有提交记录。` | `还没有当前会话产物` |
| error | `st-workspace-error` + 刷新重试 | 同左 | 同左 |
| 选中 | 文件行高亮 + diff | 提交行高亮 + 文件摘要 | 行高亮 + 详情 |
