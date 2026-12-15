---
feature_ids: [superagentteam/F093]
related_features: [superagentteam/F089, superagentteam/F091, superagentteam/F092]
topics: [system-prompt, l0, turn-context, sop, roster, prompt-assembly]
doc_kind: spec
status: in-progress
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-15
updated: 2026-12-15
source_decision: "operator 2026-12-15: SAT 向 Clowder 的 L0 / D-hooks 分层靠拢——稳定的身份、家规、角色与花名册信息走 per-session L0 系统通道，动态内容每轮注入；先给方案，批准后开工。方案批准：'可以，先开工'。"
---

# F093: Per-session L0 分层与动态 turn context

> **Status: in-progress — F093.1 implemented / verified locally。** 方案已由
> operator 批准；F093.1 已落地稳定 per-session L0 + 去重，F093.2 接 `0023`
> 最小 hook pipeline，F093.3 加只读花名册工具；SOP narrative 按 stage 切片
> 留到后续。
>
> **Runtime/A2A mandatory pre-read：** 先读 `docs/architecture/0007-a2a-runtime-chain.md`、
> `0019-a2a-runtime-chain-as-built.md`、`0022-sop-platform.md`、
> `0023-turn-context-assembly.md`、`F091-system-prompt-builder.md`、
> `F092-multi-agent-sop-roles.md`。本 feature 不改 pi kernel、不引入第二套
> SOP 状态机、不新增第二套 skill registry 或第二个 system prompt。

## Why

F091 已经有 SAT L0（identity / A2A / governance / 通用 role boundary + 一行
SOP stage），但它还不是完整的 per-session 宪章：

- role base prompt、`AgentConfig.roleDescription` / `strengths` / `restrictions` /
  `capabilityTier`、SOP 的 gate authority / operator hard gates 仍在每轮
  user prompt（`sop-turn-plan.ts`）里；压缩后容易丢，且与 L0 职责重叠。
- `docs/sop/develop-sop.md` 约 23KB 每轮 prepend 到 user prompt；thread prompt
  还附带全量 enabled agents。上下文成本高，且 catalog 变动会变成每轮噪声。
- F092 已把 thread 绑定收敛为「主架构师 + 动态 coder/reviewer/acceptor」；
  但 agent 自己的 SOP role、主架构师、显式 pin、当前生效 SOP 还没有进入
  高显著度、抗压缩的系统通道。
- `0023` 的 2-stage / 12-hook 统一层仍是 proposed，尚未实现；当前 prompt
  组装没有单一 plan/trace。

Clowder 的稳定身份/家规/per-cat L0 + 动态 D hooks 分离是对的，但 SAT 不能
直接复制：SAT 的 SOP 绑定在 thread 上，且有多 agent 动态角色、显式 skill
allowlist 与 thread-first A2A。SAT 应当做的是 **per `(thread, agent)` session
编译 L0**，而不是跨 thread 的全局 per-cat L0。

## What

### F093.1 — per-session L0 扩容（本次先落地）

1. **L0 编译输入**：`AgentConfig` + 当前 thread 的 active `ThreadSopBinding` +
   匹配的 SOP definition / workflow-triggers。
2. **L0 段落**：
   - Identity：agent id、displayName、mention handles、self 声明。
   - Agent profile：`roleDescription`、`strengths`、`restrictions`、
     `capabilityTier`（有界、脱敏、禁止元数据换行注入）。
   - Active SOP role：仅在 thread binding 与 agent 的 SOP/role 匹配时，输出
     role base prompt 与精简 SOP invariants（gate authorities、human-only
     authorities、operator hard gates）；否则明确 generic / no SOP authority。
   - Thread SOP anchor：active SOP id@version、主架构师、显式 role pins。
   - Governance / A2A collaboration：沿用 F091 的平台家规与 A2A 高层纪律。
   - SOP stage：保留 F091.1 的一行 signboard（唯一允许每轮变化的 system 行）。
   - 不包含：完整 SOP narrative、全量花名册、thread history、goal、最近
     selection、secret/accountRef。
3. **去重**：role base prompt 与 agent overlay 从 `sopPromptPrefix` 移除，
   不再在 user prompt 重复注入；SOP header / stage bulletin / narrative /
   workflow hints 继续留在 turn slice（后续 F093.2 再接 hook）。
4. **可观测**：保留 `SopTurnTrace.roleBasePromptHash` / `roleOverlayHash`；
   `systemPromptRevision` / `builtSystemPromptRevision` 继续记录实际注入与
   本轮构建，revision 覆盖新增 L0 段落；不记录 prompt 正文。

### F093.2 — `0023` 最小 turn-context pipeline（下一片）

- 按 `0023` 建立 2-stage（session / turn）最小 hook pipeline（约 10 个 hook，
  不复制 Clowder 45 hooks）；session hooks 消费 F091 的 canonical L0 builder，
  turn hooks 接管 thread header / participants / goal / stage / history /
  prior responses / skill plan。
- 先以 golden prompt 对比保证迁移行为，再评估 SOP narrative 按 stage 切片。

### F093.3 — 花名册可查询工具（下一片）

- 新增只读 `superagentteam_list_agents`（按 SOP / role / capabilityTier 过滤，
  只返回 id / displayName / mentionPatterns / sop / role / capabilityTier）。
- L0 只保留 self identity；turn hook 只保留当前 thread participants +
  lead/pins；不再把全量 enabled agents 塞进每轮 prompt。

### 不在范围

- 不复制 Clowder 的 45 hooks / 48 templates / prompt overlay UI。
- 不改 pi 默认 system prompt、tools、skills XML；不改 `InvocationCredential` 工具授权。
- 不在 L0 放完整 SOP narrative、完整花名册、thread history 或 secret。
- 不把 SAT `AGENTS.md` 项目规则硬编码进 per-cat L0（项目规则仍是 project 层）。
- 不做跨 SOP `sop.import`，不做 stage 状态机。

## Acceptance Criteria

- [x] AC-1：L0 builder 以完整 `AgentConfig` + 当前 active SOP context 为输入，输出
  identity / handles、agent profile、active SOP role contract、紧凑 SOP
  invariants、lead architect / pins、governance / A2A 与可选 stage signboard。
- [x] AC-2：只有 thread active SOP 与 agent `sopDefinitionId + roleId` 匹配时才输出
  SOP role contract / invariants；generic agent、未绑定 thread 或角色不匹配时
  明确无 SOP authority，不泄露其他 SOP 的 role。
- [x] AC-3：L0 不包含完整 SOP narrative、全量 roster、thread history 或 secret；
  agent 元数据做换行清洗与长度上限；revision 确定且随身份/角色/SOP/主架构师/
  pin/stage 变化。
- [x] AC-4：`sopPromptPrefix` 不再重复 role base prompt / agent overlay；turn
  slice 继续保留 SOP header、stage bulletin、narrative、workflow hints。
- [x] AC-5：`SopTurnTrace` 继续记录 role/overlay hashes 与
  `systemPromptRevision` / `builtSystemPromptRevision`，日志不写 prompt 正文。
- [x] AC-6：现有 F091 / F089 tests 更新后全过；无 pi kernel 变更、无 DB migration。
- [ ] AC-7（F093.2）：`0023` 最小 hook pipeline 有 session/turn trace，golden prompt 通过。
- [ ] AC-8（F093.3）：`superagentteam_list_agents` 只读、有界、无 secret；H1 prompt
  不再注入全量 enabled agents。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented — `packages/superagentteam-daemon/test/f089-sop-runtime.test.ts`（真实
  daemon + 真实 pi worker + mock provider），断言 provider system prompt 含新 L0
  role/profile/SOP invariants，user prompt 不再重复 role/overlay，stage 变化仍更新
  revision；unit 覆盖 `f091-system-prompt` 与 `f089-sop-turn-plan`。
- U: n/a — 无 Hub 页面或用户可见交互变化；效果在 provider 请求与 `SopTurnTrace`
  中验证。
- P: planned — 若隔离 feature checkout 有可用测试 account，再跑真实 provider 确认
  prompt 通道；没有安全 account 时记录 known-gap，不用 mock 冒充 P 层。

> U 层在“用户能在 Hub 看见/操作”时必填；`n/a` 必须写 reason。
> 机器门禁见 `scripts/check-e2e-trigger.mjs`。

## Test design

| 层级 | 场景 | 失败判据 |
|---|---|---|
| Unit | L0 段内容 / determinism / revision / 元数据清洗 / generic vs active SOP / 不包含 roster & narrative | 缺段、重复、注入换行、revision 不变或错误 |
| Unit | `sop-turn-plan` 返回结构化 L0 context，`sopPromptPrefix` 不含 role/overlay | 仍重复或 L0 context 缺 hash/lead/pins |
| Integration | route 将 thread + SOP context 传给 system prompt builder；trace 记录 built/injected revision | system prompt 不含 role/invariant 或 revision 漂移 |
| B | 真实 daemon + pi worker + mock provider 请求体 | system prompt 缺新段或 user prompt 仍重复 |
| U | n/a | — |
| P | 隔离真实 account（可选） | 未验证记 known-gap，不冒充通过 |

## Dependencies

- F089 SOP 平台与 `sop-definitions/develop-sop.yaml` / `workflow-triggers.yaml`
- F091 SAT SystemPromptBuilder + `--append-system-prompt`
- F092 主架构师 / 动态角色 / `ThreadSopBinding`
- `0022-sop-platform.md`、`0023-turn-context-assembly.md`

## Risks

- **L0 token 膨胀**：只放稳定底线与当前 role contract；agent profile 做长度上限；
  完整 SOP narrative 与 full roster 不进 L0。
- **prompt injection**：`displayName` / `roleDescription` / `strengths` /
  `restrictions` 是 operator 可编辑元数据；清洗换行/控制字符、截断并在 L0 声明
  元数据是数据，不能覆盖 system 规则。
- **权限漂移**：只从 active thread binding + 匹配的 agent binding 编译 SOP
  authority；generic / mismatch 不留泛化 role 权限。
- **重复注入**：移动而非复制 role prompt / overlay；测试明确断言 turn prompt
  不含 `### SOP role:` / `### Agent overlay`。
- **revision 抖动**：花名册不进 L0；catalog 中其他 agent 的改动不应改变本 agent
  的 L0 revision。
- **回滚**：无 DB migration；回退 builder 参数/模板与路由传参即可回到 F091 行为。

## Open Questions

- 暂无阻塞问题；SOP narrative 按 stage 切片在 F093.2 完成 hook 迁移后用真实
  token 观测决定，不在本片改变 narrative 语义。

## Implementation record（F093.1，2026-12-15）

- 工位：`/home/ming/agent/codeteam-f093`，分支 `feat/f093-l0-session-context`，
  基于 `origin/superagentteam-work` @ `de1198869`。
- 代码：
  - `scripts/sop-definitions-lib.mjs` 编译/校验 `gateOperatorHardGates`，生成
    `packages/superagentteam-shared/src/types/sop-definition.generated.ts`。
  - `system-prompt/builder.ts` 增加 identity handles / agent profile / active
    SOP role + invariants / thread SOP anchor；保留 A2A / governance / stage
    signboard；元数据清洗与长度上限；revision 覆盖新段。
  - `sop-turn-plan.ts` 新增结构化 `l0` context；role base prompt / agent
    overlay / generic participant 从 turn slice 移出；trace hashes 保持。
  - `route.ts` 把 `sopTurnPlan.l0` 传入 system prompt builder。
- 验证（本工位 fresh run）：
  - `NODE_ENV=development npm test --workspace @superagentteam/daemon -- f091-system-prompt f089-sop-turn-plan f089-sop-runtime`：3 files / 23 tests passed（含真实 daemon + pi worker + mock provider B 层）。
  - `NODE_ENV=development npm test --workspace @superagentteam/daemon`：134 files passed / 4 skipped；843 tests passed / 5 skipped。
  - `npm run test:scripts`：101 tests passed。
  - `npm run check:sop-definitions` / `check:doc-index` / `check:ts-imports` / `check:daemon-layout` / `check:pinned-deps` / `check:runtime-deps` / `check:runtime-ports` / `check:account-provider-catalog` / `check:entry-graphs` / `check:install-lock:coding-agent` / `tsc --noEmit` / `check:web` / `check:browser-smoke`：全绿。
  - 改动文件定向 biome check（`--error-on-warnings`）：无诊断。
  - L0 体积测量（完整 coder + development SOP + stage）：2,725 chars / 约 682 tokens，低于 `0022` 的 ~1.5k token 目标。
- 已知缺口：未跑真实 provider P 层；未部署 runtime。F093.2（0023 hooks）与
  F093.3（roster 工具）待做。

