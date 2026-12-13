---
feature_ids: [superagentteam/F071]
related_features: [superagentteam/F057, superagentteam/F065, superagentteam/F066, superagentteam/F067, superagentteam/F068, superagentteam/F070]
title: "F071: Workspace 文件编辑 — 写接口 + 编辑会话 + 冲突/审计"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-12-01
updated: 2026-12-01
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：F070 做完后做可编辑；按 Clowder F063 写契约适配 SAT thread/root 模型。"
---

# F071: Workspace 文件编辑

## Why

SAT Workspace 全链路目前只读：F057 只有 `GET tree/file/raw`，F066 搜索、F067
联动、F068 高亮、F069 diff、F070 工作台都不产生写。operator 明确需要把
Workspace 从「查看面板」升级为可编辑工作台。

参考 Clowder F063 AC-9：默认只读 + 短期编辑会话 + `baseSha256` 并发控制 +
路径安全与审计。SAT 不复用 worktreeId 抽象，root 仍是 `thread.projectPath`，
客户端只传相对路径。

## 用户结果

- 文件页内容区直接可编辑；首次保存时惰性签发 30 分钟编辑会话（F070 follow-up #2
  起不再需要「编辑」按钮）。
- 文本白名单文件可编辑（ts/tsx/js/jsx/json/md/css/html/yaml/yml/toml/sh/
  py/txt + 常见 dotfile）；Markdown 保存后回到渲染预览。
- `Ctrl/Cmd+S` 或「保存」提交；成功返回新 `sha256`/大小，dirty 指示清除。
- `baseSha256` 不一致返回 409；UI 显示冲突 banner，可「重新加载」或「保留我的
  修改」，不静默覆盖。
- 编辑会话过期/被撤销返回 401；UI 退出编辑态并提示重新进入。
- 保存后文件内容、大小、sha256 与预览同步刷新。
- 1440/390 均可完成编辑与保存。

## API 契约

所有端点复用 F057 的会话认证与 thread 归属校验；thread 必须存在、未删除、
`createdBy === session.userId`。

```
POST   /api/workspace/edit-session  { threadId }
  -> 200 { token, expiresAt }            # HMAC, 30min TTL
DELETE /api/workspace/edit-session  { threadId, token }
  -> 200 { revoked: true }               # 幂等；无效 token 也返回 revoked

PUT    /api/workspace/file          { threadId, path, content, baseSha256, editSessionToken }
  -> 200 { path, sha256, size }
  -> 400 invalid_input / not_editable
  -> 401 edit_session_invalid
  -> 403 forbidden / path_denied
  -> 404 thread_not_found / path_not_found / not_a_file
  -> 409 conflict { error: "conflict", message, currentSha256 }
  -> 413 file_too_large
  -> 422 binary_file
```

`PUT` 只更新已存在的普通文件；本 feature 不提供创建/删除/重命名/上传。

## 安全模型

1. **路径**：只接受相对路径；拒绝绝对路径、`..`、NUL；逐段 `lstat` 拒绝
   symlink；`realpath` 后必须仍在 real root 内。
2. **denylist**：读写共用 F057 的目录/文件名拒绝集（`.git`、`node_modules`、
   `.env*`、`*.pem`、`*.key`、`credentials*`、`secrets*` 等），输入路径与
   realpath 结果都检查。
3. **默认只读**：编辑需 `edit-session` token；token 含 threadId、rootHash、
   jti、exp，HMAC 签名；进程内可撤销，重启即全部失效。
4. **并发**：写入必须带 `baseSha256`；当前文件字节 sha256 不一致返回 409。
   进程内写入串行化，避免同进程两次写都通过校验后互相覆盖。
5. **内容**：仅 UTF-8 文本；拒绝 NUL；上限 512KB；扩展名白名单。
6. **审计**：`superagentteam.workspace.write` / `.conflict` / `.denied` span，
   记录 threadId、userId、path、结果/原因；不记录文件内容。

## 范围

- daemon：`api/routes/workspace.ts` 增加 POST/DELETE edit-session、PUT file；
  `domains/workspace/files.ts` 增加写路径解析、可编辑策略、CAS 写入与串行化。
- web：`domains/workspace/api.ts` 增加 editSession/write/revoke；
  `WorkspacePanel` 提供内联编辑器（透明 textarea + 高亮层 + 行号 + 快捷键）、
  多文件 tab、dirty/保存/冲突/过期状态；保存后刷新内容。
- 测试：daemon HTTP/域单测、web 组件单测、隔离栈 E2E、1440/390 截图。

## 实现

- daemon：`domains/workspace/edit-session.ts`（HMAC token + 30min + 撤销）、
  `domains/workspace/files.ts`（lstat/realpath、denylist、白名单、512KB、
  sha256 CAS、进程内串行化）、`api/routes/workspace.ts`（三个端点 + 审计 span）。
- web：`lib/api/client.ts` 增加 put/delete；`domains/workspace/api.ts` 增加
  editSession/revokeEditSession/write；`WorkspacePanel` 编辑态隐藏搜索/文件树，
  编辑器全宽，支持 Ctrl/Cmd+S、dirty、409 重载/保留、401 退出编辑。
- 审计白名单：`workspace.path` / `workspace.reason` / `workspace.bytes`。

## 非目标

- 新建/删除/重命名/上传文件；二进制/图片编辑。
- CodeMirror/Monaco 级编辑器；v1 用轻量 textarea + 行号，保留 F068 只读高亮。
- 多用户/猫猫编辑 presence（编辑中指示只反映当前 UI 会话）。
- 自动 git commit、diff 暂存区、撤销/重做栈。

## 验收标准

- [x] AC-1：默认只读；未持有效 token 的 PUT 返回 401。
- [x] AC-2：有效 token + 正确 baseSha256 更新文本文件，返回新 sha256/size。
- [x] AC-3：baseSha256 不一致返回 409 与 currentSha256；文件字节不被覆盖。
- [x] AC-4：绝对路径/`..`/NUL/symlink/denylist 读写均拒绝；缺失文件 404。
- [x] AC-5：token 过期、被撤销、thread 不匹配或缺失均 401。
- [x] AC-6：非 owner thread 403；不存在/已删除 thread 404。
- [x] AC-7：超 512KB 413；二进制/非白名单 422/400。
- [x] AC-8：write/conflict/denied 审计 span 可观测。
- [x] AC-9：web 编辑/保存/冲突重载/会话过期/390 交互通过测试与截图。

## AC-E2E（0021）

- B: `packages/superagentteam-daemon/test/f071-workspace-write.test.ts`
  （真实 daemon HTTP + 临时 project：owner/traversal/denylist/409/token/审计）。
- U: `packages/superagentteam-web/e2e/tests/f071-workspace-edit.spec.ts`
  （隔离栈：进入编辑 → 修改 → 保存 → 重载；外部写入触发 409 → 重新加载；
  1440/390 截图）。冲突/过期 UI 状态另有 web 单测覆盖。
- P: n/a — 不改变调度/队列/写路径，只新增 workspace 文件写端点。

## 风险与回滚

- P2：编辑态没有 F068 语法高亮（只读态保留）；v2 可换 CodeMirror。
- P2：token 撤销表在进程内，重启后全部失效；这是预期的 fail-closed。
- P2：跨进程写只靠 sha256 CAS 发现冲突，不提供文件锁；冲突不静默覆盖。
- 回滚：移除三个写端点与 web 编辑态即可回到纯只读；不迁移数据。

## 证据

- daemon：`f071-workspace-write.test.ts` 11/11（token/撤销/过期/thread 绑定、
  CAS 409、并发串行、traversal/absolute/symlink/denylist、大小/二进制/NUL、
  owner 隔离、write/conflict/denied 审计 span）；daemon 全量 627 passed /
  5 skipped。
- web：`workspace-panel.test.tsx` 新增编辑/保存/Ctrl+S/409 重载/401 退出/
  图片不可编辑；web 全量 210/210（43 files），typecheck 通过。
- E2E：完整套件 21/21；新增 `f071-workspace-edit.spec.ts` 覆盖编辑→保存→
  重载持久化、外部写 409→重载、390 编辑保存。
- `npm run check` 全绿（biome / 依赖 / 文档索引 / daemon layout / runtime ports /
  ts imports / legacy boundary / entry graphs / tsc / web typecheck / browser
  smoke）。
- 视觉：`docs/design/F071/f071-edit-1440.png`、`f071-edit-390.png`。

## 合入与部署

- PR #330 merged `44b099f62`；reviewed HEAD `3b5088d46`；砚砚 approve（路径安全 /
  CAS 并发 / API 契约 / Web 生命周期 / 测试真实性五项通过，无 P1/P2）；CI 6/6
  （含 e2e-browser 59s）。
- Review P3 处置（均不阻塞）：
  - P3-1：锁内 lstat 复查到 `writeFileSync` 之间仍有微秒级 TOCTOU 窗口；同 uid
    本地行为者可直接写文件，不在 web 威胁模型内。v2 可用 `O_NOFOLLOW` 闭合。
  - P3-2：thread 切换/卸载时未保存 draft 直接丢弃、无确认；本轮 UX 取舍接受，
    v2 增加确认提示。
- runtime 部署：worktree ff-only 到 `44b099f62`；`build:offline` 重建 daemon，
  web 用生产 build（`npm run build --workspace @superagentteam/web`，659KB）；
  `runtime restart` 后 health `runningRevision=44b099f62`、3005 200。
- 实机非破坏性验收：3005 打开真实 thread → Workspace → README.md → 编辑（textarea
  出现）→ 取消（未写盘、token 撤销），通过。
