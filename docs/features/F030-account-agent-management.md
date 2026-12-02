---
feature_ids: [superagentteam/F030]
related_features: [superagentteam/F018, superagentteam/F020, superagentteam/F025, superagentteam/F027, superagentteam/F029]
title: "F030: Account & agent management — credential contract, account settings, agent editor"
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
reviewers: []
vision_guard: 墨墨 (Qwen 3.8 Flash)
created: 2026-11-24
updated: 2026-12-02
source_decision: "operator 2026-11-24: .env 是临时方案；正式方案参考 Clowder 的 account 配置页与 agent 创建页，两个需求合并做"
---

# F030: Account & agent management

## Why

F025 的真实 provider E2E 通过 `/home/ming/.env` 提供 key，是临时方案。正式产品需要：

1. **Account 配置**：Hub 里创建/编辑账号（provider、base URL、凭据、models），而不是手改 `accounts.json` / 环境变量。
2. **Agent 创建/编辑**：创建 agent 时选择 account + model，并补齐身份、@ 名字、角色说明等字段；现有 `AgentPopover` 小表单太简陋。
3. 两者合并：account 是 agent 的前置依赖，共用 provider/model/凭据校验，分开做会再次产生“页面有字段、运行时没接线”的半契约。

## Clowder 参考结论

- **Account 页**：`HubAccountsTab` 提供账号目录、搜索/筛选（OAuth / API Key）、新增/编辑/删除、绑定成员展示；`AccountConnectionFields` 提供 client、baseUrl、API Key、models tag editor + 推荐模型、高级 env vars。
- **Agent 编辑页**：`MemberEditorPage` 是分区页面（模型与接入 / @ 名字 / 身份 / 语音 / 上下文 / 高级），新建时有模板与头像选择；account 选项标注 OAuth / API Key / 内置，model 跟随 account 的 models 给建议。
- **数据模型**：`AccountConfig` 只存元数据（authType、clientId、baseUrl、models、envVars），secret 在独立 credentials store；agent 只持 `accountRef`。

## 用户结果

- Hub 里能看到账号列表、凭据状态（已存 / 环境变量 / 未配置）和绑定 agent。
- 新增/编辑账号：provider、models、可选 base URL、API Key（写入后不回显）；删除未被绑定的账号。
- 新建/编辑 agent：选择 account 后 model 联动，显示 provider/model；表单包含 id、显示名、@ patterns、角色说明等。
- 真实 provider 回合按 **account 的凭据与 base URL** 运行，不再依赖 daemon 的 ambient env；不同 account 可用不同 key。

## 范围

### F030.1 Account 契约 + 存储 + API

- Provider catalog（已知 provider id、默认 env、是否支持 baseUrl、常用 models）。
- F030.5 design：[plan 0045](../plans/0045-f030.5-account-provider-catalog.md)：
  固定 v1 vendor 列表后续改为从 pi catalog 派生，protocol/client 与 vendor 分层。
- `accounts.json` 元数据 + `credentials.json`（0600，按 accountRef 存 API key）。
- `AccountConfig.apiKeyRef` v1：`secret:<ref>` 或 `ENV:<NAME>`；明文 key 不写 accounts.json。
- `GET/POST/PATCH/DELETE /api/accounts`；`GET /api/providers`；响应不含明文 secret。
- 删除被 agent 绑定的账号时拒绝，并返回绑定 agent 列表。

### F030.2 Account 设置 UI

- 账号目录：列表、搜索、凭据状态、绑定 agent、provider/model。
- 新增/编辑弹窗：provider、models、baseUrl（可选）、API Key（只写）、env ref；校验错误可读。
- 删除确认；无账号时给创建引导。

### F030.3 Agent 创建/编辑升级

- 从 `AgentPopover` 小表单升级为分区编辑界面：模型与接入（account + model）、@ 名字、身份、角色说明。
- account 选择展示 provider / 凭据状态；model 跟随 account。
- 支持创建与编辑（编辑 scope 以现有 catalog 字段为准）。

### F030.4 Worker 凭据隔离 + 真实 E2E

- 每个 worker 使用独立 `PI_CODING_AGENT_DIR`（`workerAgentDir/<workerId>`）。
- spawn 前按 accountRef 解析凭据，写 `auth.json`；有 `apiUrl` 时写 `models.json` 的 provider baseUrl override。
- 真实 Kimi/Z.AI 回合验证 account key/baseUrl 生效；日志/DB/API 无明文 key。

## 非目标

- OAuth / Codex / Claude 登录、quota、model alias、多 secret provider、云 KMS、key 轮换。
- Clowder 的完整 member editor（语音、上下文、高级运行时参数、模板/头像全套）。
- 账号级并发/配额策略。

## 验收标准

- [x] 账号可在 Hub 创建/编辑/删除；secret 不回显、不写 accounts.json、不进日志。
- [x] agent 创建/编辑可选 account 与 model，provider/model 显示正确。
- [x] 新建 account 后无需改 `.env` 或重启 daemon 即可用于新 agent 回合。
- [x] 不同 account 的 key/baseUrl 在各自 worker 生效，互不串用。
- [x] 真实 provider E2E：account → agent → turn 成功；缺失/错误凭据 fail-closed。
- [x] web/daemon tests、typecheck、build、doc-index 全绿；1440/390 截图。

## 进展

- 2026-11-24：F030.1 Account store/API 与 F030.2 Account UI 完成。
  - `accounts.json` 只存元数据；`credentials.json`（0600）按 accountRef 存 API key；
  - provider catalog + `ENV:` / legacy bare env / `secret:` ref 解析；
  - `/api/providers` 与 `/api/accounts` CRUD（CSRF、绑定删除保护、响应无 secret）；
  - Hub `AccountsModal`：账号目录、新增/编辑/删除、凭据状态、绑定 agent；
  - 实机 3104 验证：新建 `OpenAI Test` 账号成功，accounts.json 无明文 key，
    credentials.json 存 `openai-test`，UI 显示「已存 API Key」。
  - 验证：daemon 134 files / 895 tests；web 99 tests；web build pass。
  - 剩余：F030.3 agent 编辑页升级。
- 2026-11-24：F030.4 per-worker 凭据隔离完成。
  - 每个 worker 使用独立 `PI_CODING_AGENT_DIR`；spawn 前把 account key 写入
    `auth.json`，有 `apiUrl` 时写 `models.json` 的 provider baseUrl override；
    基础 worker-agent 的既有 auth/models 会先复制，再被账户配置覆盖。
  - 真实 E2E：新 daemon **不带 ambient KIMI_API_KEY**，把真实 key 写入 account
    credentials；Agent A 回合成功返回「F030 account key 生效。」，worker
    `auth.json` 含 `kimi-coding` api_key。
  - 证据：`docs/design/F030/account-key-turn-1440.png`、`accounts-390-light.png`。
  - 验证：daemon 135 files / 900 tests；web 99 tests；build/doc-index pass。
- 2026-11-24：F030.3 agent 编辑页升级完成。
  - `AgentEditorModal` 分区：模型与接入（account card + model 联动）、@ 名字、
    身份（role id / 角色描述 / 启停）；
  - `PATCH /api/agents/:id` + catalog update，支持编辑现有 agent；
  - 实机 3104：新建 `Agent D` 成功；编辑 Agent A 表单正确预填；
  - 验证：daemon 135 files / 901 tests；web 99 tests；typecheck/build/doc-index pass。
  - 证据：`docs/design/F030/agent-editor-1440.png`、`agent-editor-edit-1440.png`。
- 2026-11-24：墨墨 vision/UX approve @ `12fa07ae8`；P3（未配置凭据的 account
  在 agent 编辑器里无提示）已补：选中 credential=none 的 account 时显示
  amber 提示「该账号还没有凭据，首次运行会失败」；不硬阻塞创建。
- 2026-11-24：砚砚 contract/security approve @ `12fa07ae8`（P3 备案：
  credentials.json 明文 0600 本地单用户可接受、envName 名称暴露无泄漏）；
  墨墨确认 P3 delta，approve 延伸至 `0b14e9bac`。PR #174 merged as
  `a42cfcab5`，CI 5/5。状态更新为 implemented。2026-11-24 operator batch
  close（消息 `0001795523064349-000942-d9449e06`）→ done。

- 2026-11-26（provider discoverability）：`ACCOUNT_PROVIDERS` 增加
  `suggestedModels`；`zai` 标签改为“Z.AI / 智谱 GLM”，账号表单可一键添加
  `glm-5.2` / `glm-5-turbo` / `glm-4.7`。Provider 列表仍是固定 v1 API-key
  catalog；model 仍允许自由输入。
- 2026-11-26（F030.5a）：account provider view 改为 build-time 从 pi registry 派生
  （41 个 API-key provider，`openai-codex` OAuth-only 排除）；composite-auth provider
  保留可见但 `selectable=false`；envName 从 pi `env-api-keys.ts` 解析；GLM 等
  label/models 不再手写。`check:account-provider-catalog` 加入 CI parity guard。
- 2026-11-26：F030.5a merged `b9f6e954`（PR #209，CI 7/7）；runtime ff-only 到同
  revision 并 restart。Live `/api/providers` 返回 41 项、selectable provider 的
  `envName` 全非空、6 个 special-auth provider `selectable=false`；账号表单 35 个
  可选 provider + disabled optgroup，选中 `zai` 显示 5 个 GLM chips。
  合入前一并修复：envMap bare-key 解析回退（20 个 provider 含 `zai` 的 env hint）
  与 provider 下拉分组（墨墨 P3）。

### F030.5b/c — Account protocol + endpoint metadata（2026-12-02）

- `AccountConfig` 增加显式 `protocol`：`openai-completions` / `openai-responses` /
  `anthropic-messages` / `google-generative-ai`；缺省仍按 provider catalog 的 `api`
  推导，旧 accounts.json 无需迁移。
- Settings → Accounts 新增「协议 / API 类型」选择；Provider 仍负责凭据、标签与模型建议，
  协议与 Provider 解耦。Base URL 只填到 API 根路径，store 拒绝
  `/chat/completions`、`/responses`、`/v1/messages` 后缀。
- Worker `models.json`：显式 protocol 时写 `api + baseUrl + models`，并从生成的
  provider catalog 带入推荐模型元数据（contextWindow / maxTokens / reasoning /
  input / cost / thinkingLevelMap）；跨协议不携带源 api 的 `compat`。未设置 protocol
  时保持原来的 `baseUrl`-only 行为，避免覆盖 built-in model 元数据。
- 推荐模型元数据拆到独立的 `provider-model-details.generated.ts`（每模型一行，
  只保留 runtime 需要的字段）；`provider-catalog.generated.ts` 维持 755 行，
  不再把 6000+ 行数据塞进 provider catalog。
- GLM 三个门牌的目标配置：
  - `/api/coding/paas/v4` → `openai-completions`
  - `/api/v1` → `openai-responses`
  - `/api/anthropic` → `anthropic-messages`
- 验证：daemon 104 files / 650 passed / 5 skipped；web 44 files / 236 passed；
  `npm run check` 绿；新增 `f030.5-account-protocol.test.ts` 覆盖协议持久化、
  `models.json` api/元数据、baseUrl 后缀拒绝。PR [#352](https://github.com/zhongmingLL/superagentteam/pull/352)
  merged `d6ef6a2b`；compact follow-up PR [#353](https://github.com/zhongmingLL/superagentteam/pull/353)
  merged `01b717cb`（砚砚 approve，CI 6/6）。
- 边界：未用真实 GLM key 跑 door 2/3；`openai-responses` 的 z.ai compat 仍需真实 turn
  验证。`modelAliases` / `envVars` / per-model 手填元数据未在本轮实现。

## 风险与回滚

- **凭据边界**：secret 只进 credentials.json（0600）与 worker 的 auth.json；API 响应、日志、错误信息都不含明文。回滚只影响账号/凭据读取，不改消息真相。
- **Provider 兼容**：v1 只支持 provider catalog 内的 API-key provider；未知 provider 在创建时拒绝。
- **Worker 隔离**：per-worker agent dir 是新增目录；回滚可退回共享 dir + ambient env（旧行为）。
