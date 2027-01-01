---
feature_ids: [superagentteam/F141]
related_features: [superagentteam/F140, superagentteam/F137, superagentteam/F139, superagentteam/F058]
topics: [workspace, artifacts, git, preview, design]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-01
updated: 2027-01-01
source_decision: "operator 2027-01-01（带图）：1）产物页面要提供能够预览内容；「跳回原消息」「在文件系统打开」两个按钮太丑了 2）Git 页面就一个提交记录啊"
---

# F141: Workspace 三面打磨 — 产物内容预览 / 操作按钮 / Git 提交详情

> **Status: implemented — PR #671 merged `1f40bc332`（reviewed exact HEAD `c2ffa5bcd`，砚砚
> approve，P1/P2 零，3 条 P3 放行）；PR CI run `53111624279` 7/7 绿、post-merge CI run
> `53111958148` success；runtime 部署 `1f40bc332`（boot 370，health ready / check-write ok）；
> 真实页面实测三期 thread：产物 `src/ledger-web.js` 直接显示源码内容（Markdown 预览 + 源码
> 切换；紧凑 `.st-artifact-action` 按钮）、Git 点提交 `8f49f57f` 在该行下内联展开文件列表
> + DiffViewer 提交 diff。**

## Why

- **产物没有内容预览**：F140 的 file-touch 产物（`code` / `file`）详情只有「改动 edit / 工作区路径
  BACKLOG.md」和一个重复的文件名——拿 `workspacePath` 去读内容即可预览，却什么都没显示。
- **操作按钮太丑**：详情里「下载 / 跳回原消息 / 在文件系统打开」是三个大号带边框按钮，视觉上
  压过了内容本身（operator 带图指出）。
- **Git 页面「就一个提交记录」**：提交文件摘录整块渲染在 30 条提交列表**之后**——点顶部提交后
  要滚过整张列表才看得到，实际等于点了没反应；也没有提交改动 diff，只能看到提交记录行。

## What

1. **产物内容预览**（`ArtifactsPane`）：
   - `ArtifactsPane` 增 `workspaceApi` 注入（`RightRail` 传真实 `workspaceApi`）。
   - file-touch 产物（有 `workspacePath`）：调 `workspaceApi.file(threadId, workspacePath)` 读内容：
     - Markdown（`.md`/`.mdx` / `text/markdown`）→ 复用 `MessageContent` 渲染预览（可切「源码」）；
     - 源码 / 文本（`text/*`）→ `<pre>` 等宽内容（可滚动）；
     - 图片（`image/*`）→ `rawUrl` 图片预览；
     - 二进制 / 过大 / 读取失败 → 明确提示（`binary_file` / `file_too_large` / error.message）；
     - loading 态 `正在读取 <path>…`。
   - 非 file-touch 产物（rich image/audio/diff/text/file url/pr）保持既有预览。
2. **操作按钮重设计**：
   - 新 `.st-artifact-action`（紧凑无边框 icon+文字链接按钮，hover 浅底）：下载 / 跳回原消息 /
     在文件系统打开；位置移到详情头部下方工具条，不再是大号 `st-button-secondary`。
3. **Git 提交内联展开 + 提交 diff**：
   - `GitPane`：点击提交后在**该提交行下**内联展开（手风琴，再点收起）：提交文件列表
     （path + 增删统计）+ `DiffViewer` 渲染该提交 diff；列表末尾不再出现游离的文件块。
   - 后端 `collectWorkspaceGitShow` 扩展返回 `{ files, diff, truncated }`（additive）：
     `git show -m --first-parent --format= --unified=3 <hash> -- <allowed files>`（merge 取 first-parent
     diff；沿用 deny 路径过滤；diff 超 256k 字符截断并标 `truncated`）。
4. **Docs**：feature doc + BACKLOG + docs/README。

## Acceptance Criteria

- [x] AC-1：产物详情对 file-touch 产物展示真实内容预览（文本 / Markdown / 源码 / 图片；二进制/过大/失败提示；loading）。
- [x] AC-2：产物操作按钮改为紧凑 `.st-artifact-action` icon-link 样式（下载 / 跳回原消息 / 在文件系统打开），不再是三个大号带边框按钮。
- [x] AC-3：GitPane 点击提交后在该提交行下内联展开文件列表 + 提交 diff（DiffViewer），再点收起；
      展开块不再渲染在整个列表末尾。
- [x] AC-4：`/api/workspace/git-show` 返回提交 `diff` + `truncated`（merge 提交取 first-parent diff；deny 路径过滤；超限截断）。
- [x] AC-5：daemon + web 测试（含新 F141 测试）+ `npm run check` + `build:offline` 绿；非作者 exact-HEAD review；
      部署后真实页面复验（产物预览 + 按钮、Git 提交内联展开 + diff）。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f137-workspace-git.test.ts`（git-show diff 断言）+ `f141`（如有）
- U: `packages/superagentteam-web/test/f141-workspace-pane-polish.test.tsx`
- P: 部署后 Playwright 真实页面验证（三期 thread 产物预览 + Git 提交展开/diff）+ 截图

## Dependencies

- F140（file-touch 产物 + 三面样式）、F137（workspace git routes）、F139（workspaceApi 接线）

## Risk

- 行为面：只读派生 + UI；无新存储、无 migration。
- 安全面：`git-show` diff 只对已过 deny 过滤的文件路径做 pathspec；产物预览走既有
  `/api/workspace/file`（read-only + deny policy）。
- 契约面：`WorkspaceGitShowView` 增 `diff?: string` / `truncated?: boolean`（additive）。
- 不可逆：无。

## Open Questions

- 无。

## 合入与部署

- PR #671 merged `1f40bc33244db395b7d385659ad143177c0a127c`（reviewed exact HEAD
  `c2ffa5bcd1274d147ed0a5f9159e1e818ea7d884`，砚砚 approve，P1/P2 零，3 条 P3 放行：
  octopus merge 只取 first-parent diff / 图片 EXIF / 最后请求赢）。
- PR CI run `53111624279` 7/7 全绿；post-merge CI run `53111958148` success。
- runtime 部署 `1f40bc332`（boot 370，health ready / check-write ok）；Playwright 真实打开
  `thread:dfa01d143120999138f72da01f244b73`（三期）：
  - 产物：`src/ledger-web.js` 详情直接显示源码内容（不再只有「改动 / 工作区路径」）；
    `BACKLOG.md` 渲染 Markdown 预览（可切源码）；按钮紧凑（跳回原消息 / 在文件系统打开）；
  - Git：点击提交 `8f49f57f` 在该行下内联展开（`BACKLOG.md 2 +-` /
    `docs/features/F020-web-panel.md 58 +...`）+ Diff 预览（Side-by-side / Unified）。
  - 截图：`f141-preview-code.png` / `f141-preview-markdown.png` / `f141-git-commit-expanded.png`
    （隔离实例）+ `f141-live-git-commit-expanded.png`（runtime）。
