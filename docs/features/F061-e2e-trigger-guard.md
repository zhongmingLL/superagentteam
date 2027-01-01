---
feature_ids: [superagentteam/F061]
related_features: [superagentteam/F037, superagentteam/F060]
title: "F061: E2E trigger guard — 新 feature 必须显式触发 B/U/P 证据"
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-29
updated: 2026-11-29
architecture_cell: "ci-gate"
map_delta: "none"
source_decision: "operator 2026-11-29: 可以准入，如何保证新feature一定触发该测试？"
---

# F061: E2E trigger guard

## Why

F037/F056 有 E2E 标准，但标准没有被机器门禁强制：PR 模板只有人工勾选，
UI 源码变更可以不声明 U 层证据就合入。BUG-F037-006（长 thread 流式期间整页
不可点）就是这样漏掉的——功能 E2E 全绿，但没有“负载/流式 + 交互”的 U 层用例。
只靠文档和自觉不能保证下一次一定触发。

## 用户结果

- 任何改动 Hub 可见源码的 PR，CI 会要求显式 `E2E-U` 证据；没有证据或豁免
  就失败，不能合入。
- 任何改动 daemon/shared 源码的 PR，CI 会要求 `E2E-B` 证据。
- 新增 feature 文档必须带 `AC-E2E` 的 B/U/P 三行；`n/a` 必须写理由。
- 豁免不是静默跳过：必须由 operator 加 `e2e-waived` label，留下审计痕迹。

## 验收标准

- [x] AC-1：`scripts/superagentteam/check-e2e-trigger.mjs` 根据 diff 和 PR body/labels 校验
      U/B 证据；新增 feature 文档校验 `AC-E2E` B/U/P。
- [x] AC-2：CI `build-check-test` 在 PR 上运行该门禁；失败阻断合入。
- [x] AC-3：PR 模板带 `E2E-B/U/P` 机器可读字段；feature 模板带 `AC-E2E` 块。
- [x] AC-4：0021 增加 U 层准入表与机器门禁说明。
- [x] AC-5：`scripts/superagentteam/check-e2e-trigger.test.mjs` 覆盖通过/失败/豁免/占位符。

## AC-E2E

- B: n/a — 纯 CI/工具链变更，无 daemon/runtime 行为。
- U: n/a — 不改变 Hub 用户界面或交互。
- P: n/a — 不涉及模型/provider 成功路径。

## 非目标

- 不替代真实浏览器 Playwright 回归；不判断证据内容质量，只保证显式声明与
  路径存在。
- 不自动给 PR 加 label；豁免仍由 operator 控制。
- 不追溯改写历史 feature 文档；只约束新增 feature 与后续 PR。

## 证据

- 门禁脚本：`scripts/superagentteam/check-e2e-trigger.mjs`
- 单测：`scripts/superagentteam/check-e2e-trigger.test.mjs`（14 个场景；`npm run test:scripts`
  76/76 通过）
- PR #304 merged `03117941c`：`parseAttestation` 接受可选缩进与 `-`/`*` bullet，
  并补嵌套列表回归；fail-closed/重复/缺失语义不变。
- CI：`.github/workflows/ci.yml` `build-check-test` 的 E2E trigger guard step
- 标准：`docs/architecture/0021-e2e-acceptance-standard.md` §2.1/§2.2
- 真实 diff 验证：对 PR #292 的修复范围（`376c3f337...520dff69d`）无声明时
  RED（exit 1），补 `E2E-U: packages/superagentteam-web/test/message-list-live-memo.test.tsx`
  后 GREEN（exit 0）。
- Doc index：71 feature docs / 61 BACKLOG rows。

[宪宪/deepseek-flash🐾]
