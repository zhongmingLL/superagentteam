---
feature_ids: [superagentteam/F120]
related_features: [superagentteam/F089, superagentteam/F095, superagentteam/F113]
topics: [worktree, sandbox, isolation, lifecycle, sop, cli]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-23
updated: 2026-12-23
source_decision: "operator 2026-12-23：开工补齐 F089 gap P1 Worktree / sandbox 工具化（worktree:new 等价工具）"
---

# F120: Worktree lifecycle — 隔离工位出生、端口/数据隔离、TTL 沙盒与 released 回执

> **Status: implemented — PR #607 merged `35bf1bb91`（reviewed exact HEAD `af1d2f7a8`，砚砚 approve
> 无 P1/P2；CI 7/7 run `51327819119`）；runtime 已部署 `35bf1bb91`（bootSequence 312，health ready，
> web 200，`--check-write` ok；skill 已更新，无 migration）。** — operator 2026-12-23 在 F089 gap P1
> 「Worktree / sandbox 工具化」详细说明后拍板「开工」。

## Why

SAT 的 `superagentteam-worktree` skill 已经写了隔离纪律，但执行面还是手工 `git worktree add`
和人工清理：

- 没有 `worktree:new` 等价工具：base 同步、在飞 PR 文件重叠、保护路径、端口 / 数据目录隔离
  全靠 agent 记忆与手敲命令；
- 没有出生登记（owner / sourceRef / policy / TTL / base SHA），无法判断工位归属和生命周期；
- 没有 review TTL 沙盒：reviewer 只能临时 `/tmp` checkout，审完没有统一收尾；
- 没有 `finish` / `released` 回执：PR 合入后工位要么手工删除，要么长期堆积。当前仓库已有
  129 个注册工位（116 个带分支，其中 107 个分支已可从 `origin/superagentteam-work` 到达；
  13 个 detached），没有任何系统收尾。

Clowder 参考实现（`cat-cafe-skills/worktree` + `scripts/worktree-*.mjs`）把工位当作有生命的
对象：出生登记、policy（merged / ttl / never）、端口 offset、finish/released 回执、reaper。
SAT 需要迁其**契约与生命周期语义**，适配 SAT 的 SQLite data dir、固定 runtime/alpha 端口与
GitHub PR 流程；不照搬 Redis / Next 媒体 / Clowder 专属保护名单。

## What

新增 repo-local operator CLI：`npm run worktree:*`（`scripts/superagentteam/worktree.mjs` +
`worktree-lib.mjs`），并在 `superagentteam-worktree` skill 中改为教学新入口。

1. **`worktree:new <path>`**（出生 + 门禁 + 隔离）：
   - path 必须在主仓与所有既有 worktree 之外，不能是主仓 / `superagentteam-runtime*` /
     `superagentteam-alpha*`；分支必须不存在且未被 checkout；
   - base 默认 `origin/superagentteam-work`：默认 `git fetch origin` 后检查本地
     `superagentteam-work` 与远端双向同步（ahead/behind 必须为 0），`--no-fetch` 可离线跳过
     网络 fetch 但仍做本地 ref 校验；记录 `baseRef` / `baseSha`；
   - 可选 `--paths a,b,c`：用 `gh pr list --state open --json files` 检查在飞 PR 的文件重叠；
     命中默认阻断（先协调），`--allow-overlap` 可显式放行；`gh` 不可用时记录 `unavailable`
     并继续（不把离线环境卡死）；
   - 分配独立 `webPort` / `daemonPort`（3200/3201 起步的偶数/奇数对，避开 runtime
     3005/3014、alpha 3007/3016、reserved 3003/3004、e2e 3011、Windows proxy 3103）与独立
     data dir（默认 `<git-common-dir>/superagentteam/worktree-data/<id>`）；
   - 在工位私有 gitdir 写 `superagentteam-worktree.json`（owner / policy / role / sourceRef /
     createdAt / expiresAt / base / ports / dataDir）并向公共 ledger 追加 `born` 记录；任何
     一步失败回滚新工位与新建分支；
   - `--role review --policy ttl --ttl-days 7` 创建 review 沙盒；`--policy merged|ttl|never`。
2. **`worktree:bind-pr <path> pr:owner/repo#n --owner <id>`**：核 PR commits 包含当前 exact
   HEAD 后绑定 `prSource`；不覆盖原出生来源；不一致 / 已绑其他 PR 时拒绝。
3. **`worktree:inventory [--json] [--deep]`**：只读列出主仓 / 已登记 / 未登记工位，含
   owner、policy、role、branch、HEAD、base、merged、ports、dataDir、retention 与 blocker；
   未登记 legacy 工位只报告、永不被工具清理。
4. **`worktree:finish <path>`**（释放 / 具名续留 / 回执）：
   - 必须已登记、owner 匹配、非保护工位；检查 dirty / 非 disposable ignored 文件 / locked /
     busy 进程；`policy=merged` 还必须 HEAD 已进入 base（默认 fetch，`--no-fetch` 可跳过）；
   - `--check` 只读给出 `releasable` / `retained` / `blocked`；
   - 释放：使用无 force 的 Git worktree 移除，**确认目录消失**后才写 ledger `released` 并
     返回 `state: released`；`--remove-data` 可显式清理工具生成的 data dir（默认保留）；
   - `--retain --reason ... --until ...`：写有界 retention（≤30 天，须带时区）并返回
     `state: retained`；`--check` 核 until/HEAD 是否仍有效。
5. **`worktree:trim <path>`**：仅回收已知构建缓存（`node_modules/.cache` / `.vite` /
   `coverage` / test-results 等），保留依赖、dist、配置与证据；回执列出实际移除路径与大小。
6. **文档 / skill / 测试**：`superagentteam-worktree` skill 教学 `npm run worktree:*`；F089 gap
   doc 标 P1 worktree 工具化已补；新增 `scripts/superagentteam/worktree.test.mjs`，接入
   `test:scripts`。

## Non-goals（本 feature 不做）

- **不清理历史 129 个未登记 worktree**：inventory 只报告；清理需 operator 明确授权/逐个处理。
- **不做自动 reaper / quarantine / 物理 purge**：v1 以显式 owner `finish` + `inventory`
  提供可审计收尾；自动清理等 dogfood 摩擦后另立项。
- **不归档未知 ignored 文件**：SAT v1 遇到非 disposable 的 ignored/untracked 文件直接 block
  并列出，不删除也不擅自归档（Clowder 的 archive/restore 是后续增强）。
- **不照搬 Clowder Redis / Next 媒体 / sidecar / worktree assets**：SAT 无 Redis；等价面是
  端口 + data dir。
- **不做 daemon HTTP / Hub UI / A2A 工具**：工位是本地开发者 CLI 面；`superagentteam` skill
  仍是 agent 入口。

## Acceptance Criteria

- [x] AC-1：`worktree:new` 默认基于 `origin/superagentteam-work` 做 fetch + 本地双向同步校验；
  拒绝主仓 / runtime / alpha / 已存在 / 嵌套工位与已存在分支；`--no-fetch` 可离线工作；
  记录 baseRef/baseSha 与出生 metadata；任一步失败回滚干净。
- [x] AC-2：`--paths` 传入时通过 `gh` 检查在飞 PR 文件重叠；重叠默认阻断、`--allow-overlap`
  放行、`gh` 不可用记录 warning 继续；`bind-pr` 校验 PR commits 包含 exact HEAD。
- [x] AC-3：新建工位自动获得唯一 `webPort`/`daemonPort`（避开 3003/3004/3005/3007/3011/
  3014/3016/3103）与独立 data dir；显式端口校验拒绝保留/占用端口；不同工位不重复。
- [x] AC-4：`--role review --policy ttl --ttl-days 7` 记录 role/ttl/expiresAt；
  `inventory` 显示声明状态与 retention/expiry；未登记工位只报告不管理。
- [x] AC-5：`finish --check` 与 `finish` 执行 owner / 保护 / dirty / ignored / locked / busy /
  merged 检查；只在真实移除后返回 `state: released` 并写 ledger；`--retain` 返回
  `state: retained` 且有界（≤30d）；blocked 不返回成功；`trim` 只删缓存。
- [x] AC-6：skill / F089 gap doc / BACKLOG / docs 索引更新；`worktree.test.mjs` 覆盖上述行为；
  `npm run test:scripts`、`npm run check`、`build:offline` 全绿；非作者 review 通过。

## 实施记录

- 2026-12-23 实现：新增 `scripts/superagentteam/worktree-lib.mjs` / `worktree.mjs` 与
  `package.json` `worktree:new` / `bind-pr` / `inventory` / `check` / `finish` / `trim`；
  `new` 做 base 同步、保护路径 / 嵌套 / 分支校验、可选 `gh` 在飞 PR 重叠、3200+ 端口对 +
  独立 data dir、gitdir metadata + ledger + 失败回滚；`bind-pr` 核 PR 包含 exact HEAD；
  `inventory` 只读报告 declared / legacy；`finish` 执行 protected / owner / locked / dirty /
  blocking ignored / busy / merged 检查，确认移除后才写 `released` receipt；`--retain` 有界
  ≤30 天；`trim` 只回收缓存；`superagentteam-worktree` skill 改为教学新 CLI。
- 本地验证：`node --test scripts/superagentteam/worktree.test.mjs` 12/12；`npm run test:scripts`
  116/116；skills 2 files / 18 tests；`NODE_ENV=development npm run build:offline` + 全量
  `npm run check` 全绿（biome 无关格式化已还原）；`check:doc-index` 130/120、
  `check:sop-doc-sync` 40 skills。
- 非作者 review：PR #607 exact HEAD `af1d2f7a8d1f967316a95554bd5b54b126940565`，砚砚 approve
  无 P1/P2；3 条非阻塞 P3（protected path 字符串段 vs realpath；`/proc` Linux-only；
  retain 30 天上限无延长路径）。
- CI：7/7 run `51327819119` 全绿；合入：PR #607 merged
  `35bf1bb91b5b69dc503f85e6aae9f50aba329dd9`；post-merge push CI `51330019399` 全绿。
- Runtime 部署：`35bf1bb91b5b69dc503f85e6aae9f50aba329dd9`，bootSequence 312，health ready，
  web 200，`/api/threads` 200，`runtime status --check-write` ok；runtime worktree skill 已
  更新、catalog 40 skills（27 base / 13 SOP）；无 migration；部署前备份
  `f018.db.bak-f120-runtime-20261223T1225Z`（integrity ok）。

## AC-E2E

- B: covered — `scripts/superagentteam/worktree.test.mjs`（临时 git repo + bare origin +
  fake gh；验证 new / sync / overlap / ports / metadata / inventory / bind-pr / finish /
  retain / trim / rollback）。
- U: n/a — repo-local CLI，不改 Hub Web。
- P: n/a — 无外部 provider 网络调用；仅本地 git 与可选 `gh` PR 读取。

## Dependencies

- F089（SOP platform / worktree skill / gap 文档）
- F095–F105（工位归属与任务语义参考；无直接代码依赖）
- `scripts/superagentteam/runtime-ports.mjs`（保留端口单一真相源）
- 本地 `git`、`gh` CLI（`gh` 为可选增强：不可用时降级）

## Risks

- **误删风险**：只有声明工位、owner 匹配、非保护、clean、非 locked/busy、满足 policy 才允许
  移除；移除用无 force Git worktree 移除并在目录真正消失后才写 `released`。
- **base 同步过严**：默认 fetch + 双向同步校验会阻挡本地 ahead/behind；提供 `--no-fetch`
  支持离线，错误消息给出同步命令。
- **端口静态分配**：只做已登记工位间的唯一性 + 保留端口排除，不主动探测 OS 端口占用（避免
  TOCTOU 假安全）；显式端口由用户负责确认可用。
- **迁移旧工位**：129 个未登记 legacy 工位不会自动获得元数据；inventory 只报告，避免
  伪造出生记录或误清理。
- **ignored 文件判定**：disposable allowlist 可能漏掉某些构建产物；保守 block 比误删安全。

## Open Questions

无阻塞项；自动 reaper / archived ignored 文件 / daemon UI 留后续。
