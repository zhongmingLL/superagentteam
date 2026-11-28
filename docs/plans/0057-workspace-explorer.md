---
title: "0057: Workspace Explorer v1 plan"
doc_kind: plan
status: active
created: 2026-11-28
updated: 2026-11-28
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
source_decision: "operator 2026-11-28: 先做只读 Workspace Explorer"
---

# 0057: Workspace Explorer v1 plan

## 目标

在 thread 右侧提供只读项目文件树与查看器；root 固定为 thread.projectPath，
安全边界按 Clowder F063 的 read-only slice 实现。

## 现有契约

- `threads.projectPath` 必填绝对目录；thread owner = session user。
- `memory/redaction.ts` 已有 `evaluateMemoryPath`（realpath containment /
  denylist / symlink escape）与 denied dir/name/suffix 集合。
- `memory/sources/file.ts` 已有递归 walk（可参考 skip 逻辑）。
- F052 MarkdownContent 可渲染 md；F055 telemetry 可记录 span。
- Web：AppShell 顶栏已有 Observability/Sessions 按钮；ThreadPage 单列布局。

## 工作单元

### W1 — 路径与文件策略

1. `memory/redaction.ts` 导出 workspace 可复用的 denied-entry helper。
2. 新增 `domains/workspace/files.ts`：
   - `resolveWorkspaceRoot(projectPath)`：realpath + directory check；
   - `resolveWorkspacePath(root, rel)`：拒绝绝对路径/`..`；复用
     `evaluateMemoryPath`；root 空路径特判；
   - `listWorkspaceTree(root, rel, depth)`：目录优先排序、denylist/symlink skip、
     500 项上限；
   - `readWorkspaceText(root, rel)`：≤512KB、UTF-8/NUL 检测、sha256、mime；
   - `resolveWorkspaceMedia(root, rel)`：mime 白名单、≤10MB。
3. 单测：traversal、absolute、symlink escape、denied、size、binary、root 空路径。

### W2 — API route

1. `api/routes/workspace.ts`：tree/file/file/raw；session auth + thread owner；
   GET only；typed errors；F055 span（workspace.kind / entry.count）。
2. `browser.ts` 接线；trace allowlist 补 `workspace.kind` / `entry.count`。
3. API 测试（startDaemon + 临时项目目录）。

### W3 — Hub panel

1. `domains/workspace/api.ts`：tree/file/raw URL + 类型。
2. `components/workspace/WorkspacePanel.tsx` + tree/viewer 子组件；thread-scoped
   open store；AppShell 顶栏按钮；ThreadPage 右侧渲染。
3. CSS：桌面右栏、≤900px 全屏 overlay、390 无横向滚动。
4. 组件测试。

### W4 — 验证与收口

1. daemon full + web tests/build。
2. 隔离栈 3007/3016 + 真实目录；1440/390 截图 `docs/design/F057/`。
3. **部署复核 checklist**：tree 与直接 file/raw 的 denylist 必须一致
   （`.git`/`node_modules`/构建目录/agent 状态目录）；用一条 denied 直读 + 一条
   allowed 直读验证。
4. F057 feature/report/BACKLOG/docs index；reuse card 更新；review + CI + merge +
   runtime 部署。

## 验证命令

- `NODE_ENV=development npx vitest --run test/f057-workspace-api.test.ts`（daemon）
- `NODE_ENV=development npx vitest --run test/workspace-panel.test.tsx`（web）
- daemon full / web full + build

## 风险与回滚

- 回滚：移除 workspace 路由 + 面板即回到现状；无 DDL、无消息/队列写路径。

[宪宪/deepseek-flash🐾]
