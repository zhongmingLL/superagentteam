---
feature_ids: [superagentteam/F078]
related_features: [superagentteam/F018, superagentteam/F034, superagentteam/F053, superagentteam/F076]
topics: [retry, provider-error, diagnostics, message-ui, queue-ui]
doc_kind: spec
created: 2026-12-03
---

# F078: Provider failure retry policy + error diagnostics

> Status: implemented | Owner: 宪宪

## Why

operator 2026-12-03 实机反馈：

1. 一次失败会连续出现多条“回复失败”气泡，看起来像连发了 5 条消息。
2. 当前 provider 失败基本都走同一条自动重试路径，没有区分 401/403、
   `model_access_denied`、invalid baseUrl 这类不可恢复错误。
3. 失败气泡只有“回复失败”，看不到具体错误、错误码或下一步提示。
4. 自动重试次数过多（`MAX_PROVIDER_ATTEMPTS = 5`）。

Clowder AI 已有成熟方案可借鉴：

- `cli-error-patterns.ts` / `cli-diagnostics.ts`：错误分类 + 人话摘要 + 安全
  excerpt；auth / context overflow / argv 不兼容等明确不重试。
- `queue-retry-deferrals.ts`：失败后指数退避，只阻塞该 entry。
- `CliDiagnosticsPanel`：失败气泡可展开看 `reasonCode` + summary + hint +
  安全 excerpt；重试碎片折叠，不把每次 attempt 都堆成正常消息。

## What

- 自动重试上限改为 **3 次重试**（首次 + 3 次自动重试 = 最多 4 次尝试）。
- 错误分类：
  - 不自动重试：鉴权失败（401/403/invalid API key/`model_access_denied`）、
    模型不存在/无权访问、API URL/配置无效、上下文超限、参数不兼容、内容策略拒绝。
  - 可自动重试：429/配额、5xx/过载、网络错误、超时、流中断、未知 provider 错误。
- 同一 invocation + agent 的中间自动重试 attempt 标记为 retry fragment，不在聊天
  消息列表展示；最终失败气泡显示尝试次数和错误详情。
- `MessageLifecycle` response 增加 `diagnostics`：reasonCode、人话 summary/hint、
  安全 excerpt、retryable、attempt/autoRetries。excerpt 在 daemon 侧脱敏并截断，
  不暴露 API key / URL query / home path。
- 自动预算耗尽后仍允许手动重试；手动重试沿用同一 invocation / queue anchor，
  并开启新的自动重试预算。
- 附带修复 F076 执行行队列可见性：新排队出现时自动展开面板；点击 composer
  不关闭面板；A2A 状态在实时连接下最多 5s 轮询兜底。

## Acceptance Criteria

- [x] AC-1：provider 失败自动重试最多 3 次；第 4 次尝试失败后不再自动重试。
- [x] AC-2：401/403/`model_access_denied`、模型不存在、invalid baseUrl/配置、
      context overflow、不兼容参数不进入自动重试。
- [x] AC-3：中间自动重试 attempt 的 response 标记 `retryFragment=true`，聊天列表
      只显示最终一个失败/成功气泡；最终失败气泡显示自动重试次数。
- [x] AC-4：失败气泡可展开查看 reasonCode、summary、hint、安全 excerpt；不得出现
      API key、Bearer token、URL query 或 home 路径。
- [x] AC-5：自动预算耗尽后 `requestRetry` 仍可手动重试，手动重试开启新预算。
- [x] AC-6：`queue-测试` 场景（A/B 都在跑 + A 有新排队）中，新排队出现时执行行
      自动展开；点击 composer 不会关闭执行行；实时连接下 A2A 状态 5s 内刷新。
- [x] AC-7：daemon targeted/full、web unit/typecheck/build、browser E2E、
      `npm run check` 通过。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/provider-diagnostics.test.ts` +
  `packages/superagentteam-daemon/test/f018-r2a-dispatch.test.ts`
- U: `packages/superagentteam-web/test/message-list.test.tsx` +
  `packages/superagentteam-web/test/execution-row.test.tsx`
- P: `packages/superagentteam-web/e2e/tests/f076-execution-row.spec.ts`
  （queue 出现自动展开；message-list 的失败详情由 U 层覆盖）

## Dependencies

- F018：invocation/turn/attempt/queue 账本与 `convergeProviderFailure`。
- F034：自动重试预算与手动重试语义。
- F053：queued entry steer；本 feature 不改 steer 语义。
- F076：execution row；本 feature 附带队列可见性修复。
- Clowder AI F212（只读参考，不作为运行时依赖）。

## Risk

- retry fragment 只影响聊天列表投影，不删除 DB 行；diagnostics 保留可审计。
- post-prompt-delivery failure 仍不自动重试（避免重复 prompt/工具调用），只提供
  手动重试和诊断；pre-handoff failure 才走自动预算。
- 错误分类是白名单 + 保守兜底：未知错误可重试但有界；误判为不可重试时用户仍可
  手动重试。
- excerpt 脱敏必须在 daemon 侧完成，前端不做“信任原文”的兜底渲染。

## Open Questions

- “最多重试三次”按字面实现为 3 次自动重试（共 4 次尝试）；若 operator 要的是
  总共 3 次尝试，只需把常量改为 2，不影响诊断/UI。
- 是否需要在 Settings 暴露自动重试次数？当前固定 3，记 v2。

## Evidence

- Daemon：新增 `provider-diagnostics.test.ts` 6 例（分类/脱敏/attempt 元数据）；
  `f018-r2a-dispatch.test.ts` 覆盖 3 次重试后停止、non-retryable 立即停止、
  手动重试新预算、fragment 折叠；`f044-route-fullstack-e2e.test.ts` 覆盖
  prompt-delivered 500 的 diagnostics + 手动重试。全量 105 files passed /
  4 skipped；661 tests passed / 5 skipped。
- Web：`message-list.test.tsx` 覆盖 fragment 过滤 + 详情面板 + latest dispatch ref；
  `execution-row.test.tsx` 覆盖排队自动展开 + 点击 composer 保持面板。全量
  43 files / 237 tests passed；typecheck + production build 通过。
- Browser E2E：全量 29/29；`f076-execution-row.spec.ts` 2/2（F076 原用例 +
  F078 自动展开/composer 点击保持面板），F053/F056 既有用例已适配自动展开。
- 门禁：`NODE_ENV=development npm run check` 全绿（biome / doc-index /
  daemon-layout / runtime-ports / account-provider-catalog / ts-imports /
  legacy-boundary / entry-graphs / install-lock / tsc / web typecheck /
  browser-smoke）。
- Review：砚砚对 `e25ad4331` 给出 approve（无 blocking finding），P3
  `Authorization: Basic` / `credential` 脱敏已在 `3c0a2ad8d` 修复并加回归测试；
  final HEAD `3c0a2ad8d` 获 delta approve（`local-review:...approved`）。
- Delivery：PR #361 merged `beac26dda9a4d56747e115a2c2a5dbaf63112882`；CI 5/5
  （build-check-test / e2e-browser / mcp-conformance / supply-chain / changes）。
- Runtime：3005 首版部署 `beac26dda`；post-close fix 后已更新到 `f7009149`。
  `runtime status --check-write` health/write path ok，`/health.runningRevision=f7009149`。
  真实 3005 bundle + 拦截 A2A 快照复验：
  初始执行行折叠 → queue 快照出现后自动展开（在跑 2 / 排队 1 / 处理这条）→
  点击 composer 后仍保持展开；未改 runtime 数据。
  截图：`docs/design/F078/f078-live-3005-auto-expand-1440.png`。

## Post-close fix (2026-12-03): manual retry keeps the latest failure visible

operator 复测：404 → `invalid_config`，手动重试 6 次；线程侧在 retry 窗口出现
“空消息占位”，容易被误读为“没反应”。

根因：`requestRetry` 把同一 invocation + agent 的所有 failed response 都标
`retryFragment`，包括最新可见失败；新 attempt 尚未产出 response 时，聊天列表
没有失败标记。

修复：

- `requestRetry` 不再在 admission 时折叠失败 response。
- 新的 terminal failure（pre-handoff converge 或 T2 commit）到来时，
  `foldOlderFailedResponses` 只折叠旧失败，保留当前失败可见。
- T2 completed 成功时折叠旧失败，只保留成功气泡。
- 自动重试的中间 attempt 仍由 `retryFragment` 折叠。

验证：

- `f018-r2a-dispatch.test.ts` 覆盖「手动重试后始终保留一个可见失败」以及
  「新 terminal failure 折叠旧失败」。
- `f044-route-fullstack-e2e.test.ts` 覆盖成功重试后旧失败折叠为 fragment。
- Web 侧沿用 `retryFragment` 过滤，不需要新增 UI 组件。

交付：

- PR #363 merged `f700914964dfda866eb1a5c5e19d255d760ec4a2`；final HEAD
  `1efaef24b536c13b4a65d6ad207b8c7392f1df65`；砚砚 approve；CI 5/5。
- runtime 3005 已重启到 `f7009149`，health/write path ok。
