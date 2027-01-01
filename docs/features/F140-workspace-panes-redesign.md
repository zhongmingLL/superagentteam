---
feature_ids: [superagentteam/F140]
related_features: [superagentteam/F137, superagentteam/F058, superagentteam/F139, superagentteam/F113]
topics: [workspace, artifacts, changes, git, design, clowder-parity]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01：产物定义太窄（代码修改/文件创建也算产物，看 Clowder）；变更 vs Git 定义；Git 页面难看 →「可以，把这几个页面都好好设计下」。"
---

# F140: Workspace 三面（变更 / 产物 / Git）重设计 + 产物补「文件改动」来源

> **Status: implemented — PR #669 merged `6015d5747`（reviewed exact HEAD `b4043fa10`，砚砚
> approve，P1/P2 零，3 条 P3 放行）；PR CI run `53108104884` 7/7 绿、post-merge CI run
> `53108569702` success；runtime 部署 `6015d5747`（boot 368，health ready / check-write ok）；
> 真实页面实测三期 thread：产物 13 条（代码 6 / 文件 7，含 `src/ledger-web.js` 等 file-touch
> 产物，详情显示改动 create + 工作区路径）、变更「工作区干净，没有未提交的变更。」、Git
> 分支 `main` + 最近提交 30 条（新样式）。**

> 设计稿：`docs/design/F140/workspace-panes-design.md`。

## Why

- **产物定义太窄**：operator 指出代码修改、文件创建也算产物。Clowder 产物聚合器
  （`thread-artifacts-aggregator`）有第三来源：`threadMemory.recentArtifacts`，由 transcript 的
  `filesTouched`（Write/Edit/Delete，read/grep 不算）派生 → `code`/`file` 产物。SAT
  `collectThreadArtifacts` 只有 rich blocks + `pr_tracking` → F020 里写下的 `src/ledger-web.js`、
  `test/ledger-web.test.js`、`docs/features/F020-web-panel.md` 全不算产物 → 0。
- **变更 vs Git**：Clowder 里「变更」= 工作区未提交 diff 审阅面；「Git」= 分支/状态/提交历史/健康。
  SAT 定义一致，但 F137 的 `GitPane` / `ChangesPane` 只有组件、**没有 CSS 规则** → 页面是浏览器裸列表，
  「Git 页面太难看」。
- operator 2027-01-01：「可以，把这几个页面都好好设计下」。

## What

1. **产物补 file-touch 来源（Clowder parity）**：
   - `collectThreadArtifacts` 增加 `toolEvents` 扫描：`write`→create、`edit`→edit、`delete`→delete
     （`read`/`bash` 等不算），忽略 `isError` 的失败调用；
   - 路径归一化到 thread projectPath 相对路径（含 worktree 前缀 `<projectBasename>-*` 剥离）；
   - 分类：源码扩展名（对齐 Clowder `SOURCE_CODE_EXTENSIONS`）→ `code`，其余 → `file`；
   - 同路径去重取最新（时间倒序），`workspacePath` 供「在文件系统打开」，`fileOps` 记录改动类型。
2. **Workspace 三面样式重做**（`docs/design/F140/workspace-panes-design.md`）：
   - `ChangesPane`：文件状态 badge（M/A/D/R/ALL）+ 等宽路径 + 选中态 + diff 区；
   - `GitPane`：分支 chip + 干净/脏 badge、状态分组（badge + 路径）、提交卡片行（hash 徽章 + subject +
     author·相对时间）、选中态 + 提交文件摘要；
   - `ArtifactsPane`：file-touch 产物展示 / 详情（改动类型 + 工作区路径），其余沿用既有样式；
   - 全部走 `tokens.css`（light/dark 自动），字号遵守 typography 下限 10.5px。
3. **Docs**：design doc + feature doc + BACKLOG + docs/README。

## Acceptance Criteria

- [x] AC-1：`collectThreadArtifacts` 从 `toolEvents` 产出 file-touch 产物（write/edit/delete）；
      `read`/`bash` 不产出；`isError` 调用忽略；路径归一化（projectPath 与 worktree 前缀）；源码→`code`、其余→`file`；
      同路径去重取最新。
- [x] AC-2：产物面展示 file-touch 产物（当前会话 / 全局），类型 chips 计数正确，详情可「跳回原消息 / 在文件系统打开」。
- [x] AC-3：变更面有样式（状态 badge、路径行、选中态、空/错/加载态），diff 正常显示。
- [x] AC-4：Git 面有样式（分支 chip、干净/脏 badge、状态分组、提交卡片行、选中提交文件摘要），
      light + dark 都可读。
- [x] AC-5：web 测试 + daemon 测试（含新 f140 测试）+ `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review；部署后真实页面截图验证（变更 / 产物 / Git，1440 + dark）。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f140-artifact-file-touches.test.ts`
- U: `packages/superagentteam-web/test/f140-workspace-panes.test.tsx`（+ 既有 `workspace-git-panes` / `restart` 回归）
- P: 部署后 Playwright 真实页面截图（`docs/design/F140/`）

## Dependencies

- F137（Changes/Git pane + artifact pr source）、F058（artifacts）、F139（workspaceApi 接线）

## Risk

- 行为面：artifacts 投影新增来源（只读派生自 message toolEvents，无新存储）；UI 样式补全 + 小结构改动。
- 数据面：无 migration。
- 安全面：路径归一化拒绝 `..`；只接受 message toolEvents 中的路径字符串，无 fs 访问。
- 契约面：`ThreadArtifact` 增 optional `fileOps?: string[]`（additive）。
- 不可逆：无。

## Open Questions

- 无（operator 已确认设计方向并授权开工）。

## 实现与验证

- **后端**：`domains/artifacts/collect.ts` 新增 `collectFileTouchArtifacts`（write→create / edit→edit /
  delete→delete，忽略 isError，路径归一化 + `..` 拒绝，源码扩展名→`code`、其余→`file`，
  同路径合并 ops 取最新；与 rich diff 同 `workspacePath` 去重取最新）；`artifacts` 路由传
  `projectPath`；`ThreadArtifact.fileOps?: string[]`（additive）。
- **前端**：`global.css` 新增 F140 workspace panes 样式段（全部 token、light/dark 自动）；
  `GitPane`（分支 chip / 干净·脏 badge / 状态分组 badge / 提交卡片行 / 文件摘要）、
  `ChangesPane`（计数 + 状态 badge + 选中态 + diff area）、`ArtifactsPane`（file-touch 详情：
  改动 + 工作区路径）。
- **测试**：`f140-artifact-file-touches.test.ts`（4 例）+ `f140-workspace-panes.test.tsx`（4 例）；
  web 全量 79 files / 464 passed；daemon targeted 19 passed（f140/f058/f137）。
- **真实页面截图**：隔离实例（`/tmp/f140-data` 复制的 runtime 数据 + F140 worktree，3064/3065）
  Playwright 1440：产物（13 条 file-touch，代码 6 / 文件 7）、变更（M/?? badge + diff）、
  Git（main + 3 项未提交 + 提交卡片）、Git 暗色；截图存 `docs/design/F140/`。

## 合入与部署

- PR #669 merged `6015d5747b55d1c28df2f43c2c52cd53adc1170a`（reviewed exact HEAD
  `b4043fa10acedc9e538976dbc91050a2f5a59931`，砚砚 approve，P1/P2 零，3 条 P3 放行：
  worktree 前缀兄弟目录误归 / 同毫秒事件竞争 / 无视觉回归门）。
- PR CI run `53108104884` 7/7 全绿（changes / verify / tests / supply-chain /
  mcp-conformance / e2e-browser / build-check-test）；post-merge CI run `53108569702` success。
- runtime 部署 `6015d5747`（boot 368，health ready / check-write ok）；Playwright 真实打开
  `thread:dfa01d143120999138f72da01f244b73`（三期）→ 打开 Workspace：
  - 产物面：全部 13（文件 7），含 file-touch 产物（`README.md`、`test/ledger-web.test.js`、
    `examples/web-sample-ledger.csv`、`package.json`、`scripts/ledger-web.mjs`、`public/app.js`、
    `public/styles.css`、`src/ledger-web.js`）；选中 `src/ledger-web.js` 详情显示
    「改动：create」「工作区路径：src/ledger-web.js」+ 跳回原消息 / 在文件系统打开；
  - 变更面：「工作区干净，没有未提交的变更。」；
  - Git 面：当前分支 `main`、工作区干净、最近提交 30 条（hash 徽章 + subject + author·相对时间）。
  - 截图：`f140-live-artifacts-pane.png` / `f140-live-changes-pane.png` / `f140-live-git-pane.png`
    （`/home/ming/agent/codeteam/`）。
