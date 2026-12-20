---
title: "F106 feature index — superagentteam_feat_index"
doc_kind: report
status: active
created: 2026-12-21
updated: 2026-12-21
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F106, superagentteam/F089, superagentteam/F103]
---

# F106 feature index — implementation & verification evidence

> Worktree: `/home/ming/agent/codeteam-f106-feature-index`, branch `feat/f106-feature-index`,
> base `c216d4e10`（F089 gap 复核文档）。
> Direction: operator 2026-12-21「建三个任务 1）Feature index 2）Workflow board 读取 + checks
> 3）Review 工具化，按照顺序依次开发完成」。
> PR / merge 记录合入后 closeout 补。

## 1. 交付（W1–W6）

- **W1 shared types**：`packages/superagentteam-shared/src/types/feature-index.ts`
  （`FeatureIndexEntry` / `FeatureIndexPlanRef` / `FeatureIndexNoteRef` /
  `FeatureIndexSources` / `FeatureIndexResult` / `FeatureIndexInput`），types 入口导出。
- **W2 reader**：`packages/superagentteam-daemon/src/domains/feature-index/index.ts`：
  - `BACKLOG.md` 行解析（id / name / status / owner / link）、`docs/features` 主文档 +
    `Fxxx/` 子目录 note、`docs/plans/*.md`（`feature:` frontmatter）。
  - 短状态取 BACKLOG 首段（去 `— ...` 与括号），无 BACKLOG 行回退 feature doc status；
    `backlogStatus` 保留完整原文。
  - 查询：`featureId` 精确（normalize `F106` / `f106` / `superagentteam/F106`）、
    `query`（纯 F 号精确；关键词按 id/title/topics/related/plans/notes/docPath 评分）、
    `status`（只匹配短状态）、`limit`（默认 10 / 上限 50），确定性 F 号倒序 / 相关性排序。
  - 只读有界：单文件 256KB、feature docs 500、plans 1000、notes 500；复用
    `resolveWorkspaceRoot` + realpath containment，跳过 symlink；缺失来源返回空结果 +
    `sources`。
- **W3 tool surface**：`superagentteam_feat_index` 加入 `A2A_V1_TOOL_NAMES`、
  `A2A_CREDENTIAL_TOOL_NAMES`、`A2A_V1_TOOL_SPECS`、control dispatch、
  `A2A_PROMPT_GUIDELINES`；新增错误码 `feature_index_unavailable`。
- **W4 L0 / prompt**：`assets/l0/a2a.md` 新增一行 guideline；`f094-prompt-assets.test.ts`
  golden 文本 + revision 更新；f018 精确工具清单测试同步。
- **W5 tests**：`packages/superagentteam-daemon/test/f106-feature-index.test.ts`
  （reader 单测 + tool surface + 输入校验 + control/extension 真实路径）。
- **W6 docs**：F106 spec、`0087` plan、本报告、BACKLOG、docs/README、
  `docs/sop/develop-sop.md` kickoff 关联检测一行。

## 2. Verification

- targeted（daemon）：`f106-feature-index` / `f025-tool-schema` /
  `f018-r3-b-multi-mention` / `f018-r5-a-tool-bridge` / `f094-prompt-assets` /
  `f093-agent-roster` / `f104.2-lease-return-custody` **7 files / 62 tests passed**。
- daemon 全量：**155 files passed / 4 skipped；1032 tests passed / 5 skipped**（先按 CI
  方式从 pinned catalog hydrate model data + `build:offline`）。
- 类型 / 构建：`tsc --noEmit` 通过；`superagentteam-shared` / `superagentteam-daemon`
  build 通过；`npm run build:offline` 通过。
- 静态门禁：`check:doc-index`（116 feature docs / 106 BACKLOG rows）、
  `check:prompt-assets`、`check:sop-definitions`、`check:daemon-layout`、
  `check:ts-imports`、`check-legacy-boundary`、`git diff --check` 全绿；biome 检查通过。

## 3. Rollback

- 回滚 = revert F106 commit；只读工具 + 文档，无 migration / 运行时状态。

## 4. Review / merge

- Review：砚砚（缅因猫 glm5.3f）approve，exact HEAD `e58375edc`，无 P1/P2（2 条非阻塞 P3：`readFeatureIndex` 无缓存、status 长度帽）。
- CI：PR #561 首跑 `e2e-browser` 失败于已知无关 flake `f087-hold-message.spec.ts`（390px 遮罩点击竞态，73/74 通过）；重跑 failed job 后 7/7 全绿（run `50656790339`）。
- Merge：PR #561 merged `627682dbe`（merge tree `4b8f3f4f` 与 PR head tree 一致）；post-merge push CI `50658098964` success。
- Runtime：已部署 `627682dbe`（bootSequence 279，health ready，web 200，write path ok；无新 migration；备份 `f018.db.bak-f106-runtime-20261220T1741Z`）。
