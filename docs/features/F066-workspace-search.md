---
feature_ids: [superagentteam/F066]
related_features: [superagentteam/F057, superagentteam/F065]
title: "F066: Workspace 搜索 — 全文内容 + 文件名模糊"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
created: 2026-11-30
updated: 2026-11-30
architecture_cell: "hub-action-surface"
map_delta: "none"
source_decision: "operator 2026-11-30：P1 第一项 workspace 全文搜索 + 文件名模糊搜索（对比 Clowder F063 Phase 1.3）"
---

# F066: Workspace 搜索

## Why

F057 的 Workspace 只有目录树浏览；猫说"看某段代码"时 operator 仍要逐层点目录。
Clowder F063 Phase 1.3 提供全文搜索 + 文件名搜索，SAT 在 REUSE-MATRIX 中记为
"搜索后续"。本 feature 补齐这一高频协作入口。

## 用户结果

- Workspace 文件 tab 顶部有搜索框；可切「内容 / 文件名」两种模式。
- 内容模式：返回 `文件:行号` + 行预览，点击在 viewer 打开并高亮定位该行。
- 文件名模式：按文件名子串/模糊匹配，点击打开文件。
- 结果有界（最多 100 条），溢出给截断提示；清空搜索恢复目录树。

## 范围

- daemon：`GET /api/workspace/search?threadId&q&mode=content|filename`。
  root 边界与 F057 一致（realpath containment / denylist / symlink skip）；
  遍历 depth ≤8、文件数 ≤2000、单文件 ≤256KB、跳过二进制；结果 ≤100。
- web：`workspaceApi.search()`；WorkspacePanel 搜索框 + 模式 chips + 结果列表；
  点击结果打开文件并高亮行（text viewer）。
- 无新存储/写路径；只读。

## 非目标

- 正则/大小写选项、跨 thread 全局搜索、搜索结果分页。
- 语义检索（向量）；仍为字面匹配。

## 验收标准

- [x] AC-1：内容搜索返回 path/line/preview，大小写不敏感；结果 ≤100。
- [x] AC-2：文件名搜索子串优先、模糊次之；返回路径。
- [x] AC-3：安全边界复用 F057（denylist/symlink/root containment）；无新增写口。
- [x] AC-4：空 query/非法 mode → 400；thread owner 校验保持。
- [x] AC-5：点击结果打开文件并高亮行；清空搜索恢复树；390 可用。
- [x] AC-6：daemon API 测试、web 组件测试、隔离栈 E2E。

## AC-E2E（0021）

- B: n/a — 无 runtime/daemon 行为语义变更，仅有界只读查询；API 测试覆盖。
- U: `packages/superagentteam-web/e2e/tests/f066-workspace-search.spec.ts`（真实
  harness：搜索 → 结果 → 打开 → 文件名模式 → 清空恢复树）。
- P: n/a — 无 daemon 协议/调度变更。

## 依赖

- F057 workspace 文件 API 与路径安全 helper；F065 右栏文件 section。

## 风险

- 大仓库遍历成本：depth/文件数/单文件大小/结果数四重上限；同步遍历在 v1 可接受，
  未命中时 `truncated` 明确提示。
- 大小写不敏感匹配对非 ASCII 边界（土耳其语 i 等）不特殊处理；记录为 v2。

## 证据

- daemon：`test/f066-workspace-search.test.ts` 5/5（内容/文件名/denylist+symlink+
  binary+oversize 跳过/400/owner）；F057 回归 7/7。
- web：workspace-panel 9/9（新增 2 条搜索用例）；全量 web 测试绿。
- E2E：`f066-workspace-search.spec.ts` 通过（隔离 harness 3007/3016）。
- 视觉：`docs/design/F066/`（1440 内容搜索、1440 打开文件、390）。

## 合入与部署

- PR #319 merged `f468b2017`；reviewed HEAD `1d279ffaa`；砚砚 approve（安全边界
  结构性等效 F057 链、`q` 与路径解析隔离、四层 cap 绑定、offset 不影响输出）；
  CI 5/5（e2e-browser 1m15s，build-check-test 3m0s）。
- runtime 3005/3014：daemon + web dist 重建后重启到 `f468b2017`，health
  `runningRevision=f468b2017`、3005 200；实机在真实项目搜索
  `thread-first-runtime` 命中 AGENTS.md/BACKLOG/docs 并显示 100 条截断提示。
