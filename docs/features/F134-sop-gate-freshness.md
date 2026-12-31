---
feature_ids: [superagentteam/F134]
related_features: [superagentteam/F089, superagentteam/F092, superagentteam/F108, superagentteam/F130, superagentteam/F053]
topics: [sop, gate, freshness, operator, stale-context, acceptance]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-31
updated: 2026-12-31
source_decision: "operator 2026-12-31：F-12 的 A 方案（gate 提交前检查更新的 operator 消息）有必要做；开工。"
---

# F134: SOP gate 上下文新鲜度保护 — 运行中到达的 operator 消息阻止旧 turn 落 gate

> **Status: implemented — PR #657 merged `259d66be3`（reviewed exact HEAD `9d44e8748`；F134 `2f6001e60` + supply-chain delta）；PR CI run `52908136252` 全绿、post-merge CI run `52909475535` success；runtime 部署 `259d66be3`（boot 357，health ready / check-write ok）。** 来源：SuperFinaceTeam SOP 三轮 dogfood
> findings F-12。operator 明确：现有停止/steer interrupt 只是手动逃生口，gate 写入前的
> 服务端 freshness 检查（A 方案）必须做。关联：F089（SOP 平台）、F092（gate 授权与角色）、
> F108（review gate / verdict）、F130（review 结果回传）、F053（stop / steer interrupt）。

## Why

SuperFinaceTeam F008 复现了一个真实时序问题：

- 17:56:19 acceptor 开始 acceptance turn，prompt 在这一刻组装并固定；
- 17:57:03 operator 发出 acceptance rework 指令；
- 17:58:35 acceptor 仍按旧上下文签了 `acceptance_gate approved`；
- 18:00:29 下一轮开始后，acceptor 才读到 17:57:03 的 operator 消息并更正。

现有「停止」与「处理这条 → 停下并处理这条」（F053 steer interrupt）可以先中止当前
turn、再用新消息启动下一轮；但它们是**手动逃生口**：operator 必须知道 turn 还在跑，
并在 gate 写入前及时点击。若 gate 已经落库，停止无法回滚；若 operator 只是发了一条
新消息，按 F018 设计普通消息默认不抢占当前 turn，旧 turn 仍会按旧上下文跑完。

因此需要一个服务端不变量：**当 agent 的 turn 上下文早于一条 operator 指令时，不允许
它继续落 SOP gate**。这不改变「普通消息默认不抢占」的设计，也不替代现有手动停止；
它只阻止旧上下文产生错误的签核事实。

## What

1. **使用已持久化的上下文边界。** 每个 turn 的 prompt 交付时，
   `invocation_attempts.delivery_boundary_seq` 已记录本次历史窗口的边界（包含被可见性
   过滤的消息）。`record_sop_gate` 通过 `callerTurnExecutionId` 读取该边界。
2. **gate 写入前检查更新的 operator 消息。**
   - 在 `record_sop_gate` 的写事务中、写入 gate 消息与 tool-call claim 之前，查询同
     thread 内 `author_kind = 'user'`、未删除且 `seq > delivery_boundary_seq` 的消息；
   - 若存在，返回 typed error `sop_gate_stale_operator_message`；
   - 不写 gate 消息、不 reserve tool-call claim、不触发 review 回传或其他后续副作用。
3. **幂等重放优先。** 已记录 gate 的同一 tool-call replay 仍返回既有 gate；只有新的
   gate 写入才做 freshness 检查。
4. **保守线程级判定。** 当前不区分 operator 消息是否对当前 agent 可见；任何未删除的
   operator 消息都会触发保护，下一次 prompt 交付边界推进后自然解除。agent / system
   消息不触发保护。
5. **兼容性。** 若 turn 没有已交付的 `delivery_boundary_seq`（例如旧数据或直接构造的
   单元测试上下文），保持原有行为，不阻塞 gate；正常 worker gate 调用都发生在 prompt
   交付之后。

## AC

- [x] AC-1：当 thread 中存在 `seq > delivery_boundary_seq` 的未删除 operator 消息时，
      `record_sop_gate` 拒绝写入并返回 `sop_gate_stale_operator_message`；不产生 gate 消息、
      tool-call claim 或 review 回传。
- [x] AC-2：没有更新的 operator 消息（含 operator 消息恰在边界内）时，gate 按现有行为
      正常记录；agent / system 消息不阻塞 gate。
- [x] AC-3：已记录 gate 的同一 tool-call replay 在新 operator 消息到达后仍返回
      `replayed: true` 和原 gate，不重复写入或报 stale。
- [x] AC-4：被 stale 拦截的 turn 结束后，下一轮 prompt 交付边界推进过该 operator 消息，
      gate 可以重新正常记录（不是永久锁死）。
- [x] AC-5：现有 stop / steer interrupt 语义、普通消息不抢占语义、API / tool schema
      与数据库 schema 均不变（无 migration）。
- [x] AC-6：targeted tests + daemon 全量回归 + `npm run check` + `build:offline` 绿；
      非作者 exact-HEAD review 通过（PR CI + post-merge CI 全绿）。

## AC-E2E

- B: `packages/superagentteam-daemon/test/f134-sop-gate-freshness.test.ts`
- U: n/a — 本 feature 无 Hub web 源码变化（仅 runtime daemon）
- P: n/a — 本 feature 无浏览器页面行为变化；B 层使用真实 runtime + mock provider 覆盖
  prompt 交付边界与 gate 写入时序

## Non-goals / Risks

- 不自动抢占普通消息所在 turn；需要立即重跑时仍用现有 stop / steer interrupt。
- 不撤销已写 gate，也不撤销已经通过外部 `gh pr merge` 发生的合并。若 `merge_gate` 在
  合并之后才记录，A 只能拒绝记录，拦不住已经发生的 merge；merge 的前置保护是后续独立
  设计，不混入本 feature。
- 当前按线程级保守判定，不做 operator 消息 visibility 过滤；如后续出现明确误拦场景，
  再基于 `visibleTo` 收敛。
- 依赖 `delivery_boundary_seq`；缺失时不阻塞以保持旧数据/测试兼容。该值是历史窗口的
  ack 边界；在极少数 `post_message` source 早于 delivery cursor 的情况下可能比 prompt
  实际最大 seq 更小，从而保守拦截一次 gate，下一轮交付边界推进后解除。

## 需求点 Checklist

- [x] 立项文档 + BACKLOG 行 + docs/README 索引先于实现
- [x] `MessageStore` 增加按 thread / seq 查询未删除 operator 消息的能力
- [x] `record_sop_gate` 在写事务中执行 freshness 检查，错误码进入 `A2AToolErrorCode`
- [x] 测试覆盖：stale 拦截、正常 gate、agent/system 不阻塞、replay、下一轮恢复
- [x] 回归：targeted + daemon full + `npm run check` + `build:offline`
- [x] 非作者 exact-HEAD review、merge、部署/验收、BACKLOG/README 真相同步

## Evidence

- **实现位置**：`packages/superagentteam-daemon/src/domains/messages/store.ts`
  （`latestOperatorMessageAfter`）与
  `packages/superagentteam-daemon/src/domains/a2a/tools/tool-service.ts`
  （`recordSopGate` 写事务前 freshness 检查、`deliveredContextBoundary`）。
- **TDD RED**：`npm test --workspace @superagentteam/daemon -- f134-sop-gate-freshness`
  在实现前失败：`expected undefined to be 'sop_gate_stale_operator_message'`。
- **TDD GREEN**：`NODE_ENV=development npm test --workspace @superagentteam/daemon --
  f134-sop-gate-freshness`，4 tests 通过（stale 拦截、正常 gate / 非 operator 不误拦、
  replay 幂等、review successor 不误入队）。
- **受影响回归**：`f134-sop-gate-freshness f130-review-return-routing
  f092-design-discussion-gate f108-review-tooling f089-sop-runtime`，5 files / 19 tests 通过。
- **daemon 全量**：192 files passed / 4 skipped；1250 tests passed / 5 skipped。
- **工程检查**：`NODE_ENV=development npm run check` exit 0；`NODE_ENV=development
  npm run build:offline` exit 0（使用 `nix/model-catalog.json` pinned revision hydrate）。
- **Review**：砚砚 F134 代码 exact-HEAD `2f6001e60` approve（P1/P2 零，3 条 P3 放行）；
  supply-chain delta exact-HEAD `9d44e8748` approve（`headChangeCause: ci-fix`）。
- **PR / CI**：PR #657 merged `259d66be37918cf8a1901eb5b3a32b6dd29e092b`；PR CI run
  `52908136252`（changes / generate / verify / tests / supply-chain / mcp-conformance /
  e2e-browser / build-check-test）全绿；post-merge CI run `52909475535` success。
- **Supply-chain hygiene（同 PR）**：`ws` `8.23.1 → 8.23.4`（patch-compatible），清四个
  新 high advisories；`npm ci` + `node scripts/npm-audit.mjs` 仅剩 accepted zod；
  `UPSTREAM.md` 已记 downstream divergence。
- **部署验证**：runtime 更新到 `259d66be3`，bootSequence 357；`/health` ready，
  `runtime status --check-write` ok。未将 runtime 作为首次测试靶子；行为验收由 B 层
  test + PR/post-merge CI 覆盖。
