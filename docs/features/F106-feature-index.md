---
feature_ids: [superagentteam/F106]
related_features: [superagentteam/F089, superagentteam/F103]
topics: [feature-index, sop-platform, discovery, a2a-tool]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21：建三个任务 1）Feature index 2）Workflow board 读取 + checks 3）Review 工具化，按照顺序依次开发完成"
---

# F106: Feature index — feat_index 等价工具

> **Status: implemented — PR #561 merged `627682dbe`（reviewed exact HEAD `e58375edc`，砚砚 approve 无 P1/P2，CI 7/7）；runtime 已部署 `627682dbe`（bootSequence 279，无新 migration）。** — 依赖 F089（开发 SOP 动作缺口 P0 #3）。
> 实施计划：`docs/plans/0087-f106-feature-index.md`。

## Why

F089 缺口复核把「Feature 索引 / 追踪链」列为 P0：kickoff 关联检测与派活引用需要
按 F 号 / 关键词查 feature、plan、BACKLOG 与状态；当前只有 `check:doc-index` 静态
校验与 `TaskItem.relatedFeatureId` / `detectedFeatureIds`，agent 在 A2A 线程里没有
可查询的 feature 索引工具，只能凭上下文记忆或手工读多个文件。

## Current State / 现状基线

- `BACKLOG.md`（105 行）+ `docs/features/`（115 篇 feature doc + 子目录 note）+
  `docs/plans/`（85 篇，其中 50 篇有 `feature:` frontmatter）是 repo-native feature
  真相；`check:doc-index` 只做静态一致性检查。
- A2A 工具面有 `thread_context` / `list_agents` / task 全家桶，但没有 feature 查询工具；
  agent 无法快速回答“F103 是什么 / 哪些 feature 是 in-progress / 有没有 review 相关的 feature”。
- Clowder 有 `feat_index`（按 F 号/关键词查 feature / plan / BACKLOG / 状态）；SAT 没有等价物。

## What

新增只读 A2A 工具 `superagentteam_feat_index`：

1. **数据源**（当前 thread `projectPath` 下）：`BACKLOG.md`、`docs/features/**`、
   `docs/plans/*.md`；不建第二套 DB / 索引，按调用即时读取 repo-native 真相。
2. **查询**：`featureId`（F 号精确查）、`query`（F 号或关键词）、`status`（短状态过滤）、
   `limit`（默认 10、上限 50）；输出 `id` / `title` / 短 `status` / `backlogStatus` /
   `owner` / `updated` / `docPath` / `relatedFeatures` / `topics` / `plans` / `notes`。
3. **只读、有界、路径 containment**；缺失来源返回空结果 + `sources` 标记，不抛错。

**明确不做**：写操作、DB 迁移、后台索引 / 缓存守护、Web UI、跨项目 / 外部检索。

## 范围

- 在范围内：shared types、daemon `domains/feature-index` 读取器、A2A tool surface /
  credential allowlist / control dispatch / L0 guideline、测试与文档。
- 不在范围内：Hub UI、REST route、自动关联检测、写回 BACKLOG / feature doc。

## Acceptance Criteria

- [x] AC-1：`superagentteam_feat_index` 注册在 `A2A_V1_TOOL_NAMES` /
  `A2A_CREDENTIAL_TOOL_NAMES` / `A2A_V1_TOOL_SPECS` / control dispatch / worker prompt
  guideline；worker credential 可调用（结构不变量 + control/extension 真实路径测试）。
- [x] AC-2：精确 F 号查询（含 `superagentteam/F106` / 小写）返回对应 feature：
  title、短状态（BACKLOG 优先）、backlogStatus、owner、updated、docPath、relatedFeatures、
  topics、plans、notes。
- [x] AC-3：关键词查询命中 id / title / topics / relatedFeatures / plans / notes /
  docPath；纯 F 号 query 只精确匹配；结果按相关性再按 F 号倒序，确定性。
- [x] AC-4：`status` 只匹配短状态（如 `implemented` / `in-progress` / `done` / `spec`），
  不被 backlog 长描述中的词误命中（如 `in-progress — F089.1 done` 不匹配 `done`）。
- [x] AC-5：只读、有界（limit 默认 10 / 上限 50；query ≤200；单文件 ≤256KB；目录条目上限）；
  缺失 `BACKLOG.md` / `docs/features` / `docs/plans` 时返回空结果 + `sources` 标记；
  projectPath 为空 → `thread_project_path_required`；路径逃逸 / symlink 不读。
- [x] AC-6：L0 `assets/l0/a2a.md` / prompt golden、f018 精确工具清单测试同步；docs /
  BACKLOG / README 更新；`check:doc-index`、targeted daemon tests、typecheck 全绿；非作者 review。

## AC-E2E

- B: covered — `packages/superagentteam-daemon/test/f106-feature-index.test.ts`（读取器 +
  tool surface + control/extension 真实路径）；f018 工具面清单与 f094 prompt golden 同步。
- U: n/a — 只读 A2A 工具，无 Hub UI 变化；真实入口为 worker A2A tool。
- P: n/a — 不新增外部 provider / 外部网络调用。

## Design decisions

1. **repo-native，无第二份索引**：每次调用读取 thread `projectPath` 下的固定文件，
   不建表、不缓存、不后台刷新；git 是 feature 真相。
2. **BACKLOG 是状态真相**：短 `status` 优先取 BACKLOG 状态首段（去掉 `— ...` 与括号），
   无 BACKLOG 行时回退 feature doc frontmatter；`backlogStatus` 保留完整原文。
3. **F 号规范化**：接受 `F106` / `f106` / `superagentteam/F106`（`F004a` 保留小写后缀），
   输出统一 `F106` 形式。
4. **读模型有界**：limit 默认 10 / 上限 50；文件大小与目录条目设上限；不读取 symlink。
5. **工具名**：`superagentteam_feat_index`（Clowder `feat_index` 的 SAT 工具命名）。

## Dependencies

- F089（gap / SOP 平台）
- F103（dispatchGate 检测 F 号；本工具为查询侧）

## Risk

- 大 repo 的 docs 目录读取：以条目 / 字节上限 + 只读固定路径控制。
- BACKLOG 与 feature doc 状态不一致：返回两者（短状态 + backlogStatus），不隐藏冲突。
- 路径逃逸：复用 `resolveWorkspaceRoot` + realpath containment，跳过 symlink。

## Open Questions

- 无阻塞项。
