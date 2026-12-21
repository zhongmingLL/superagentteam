---
feature_ids: [superagentteam/F109]
related_features: [superagentteam/F089, superagentteam/F012, superagentteam/F054, superagentteam/F106, superagentteam/F107, superagentteam/F108]
topics: [memory, evidence, recall, thread-first, sop-platform, clowder-parity]
doc_kind: spec
status: spec
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-21
updated: 2026-12-21
source_decision: "operator 2026-12-21「下一个memory相关的，之前在task-first时设计，现在要全部重新设计下，调研下clowder，先给出设计」；同日 Design Gate 通过六项推荐并「开工」"
---

# F109: Memory 重新设计 — thread-first 证据记忆（Clowder 调研）

> **Status: v1 implemented & deployed — operator 2026-12-21 Design Gate 通过（六项全按推荐）；
> F109.1 索引基座（PR #568 merged `b4dfe3e3b`，bootSequence 284）；F109.2 A2A 三工具（PR #570
> merged `061251f4e`，bootSequence 285）；F109.3 turn-context + eval（PR #572 merged `8895600fb`，
> reviewed exact HEAD `ea54886e7`，砚砚 approve 无 P1/P2；CI 7/7；bootSequence 286）。
> F109.4（v2：graph / embeddings / namespace）未立项；Hub UI 页面由 F110 承接（design）。**
> 旧 task-first 设计：`docs/features/F012-w6a-memory-evidence.md` /
> `docs/architecture/memory-schema.md`；Clowder 对照见 §2。

## 0. 结论先行

1. **SAT memory = 项目 / 团队证据记忆（evidence-first），不是 Clowder 的个人记忆产品面。**
   系统给证据 + 坐标 + 可打开的原文窗口；agent 读原文、判断、沉淀 artifact。
2. **保留 F012 的独立 `memory.db` 派生索引**（SQLite FTS5 + passages + redaction +
   coverage），重写为 thread-first 三源：**repo docs + thread messages + sealed
   session artifacts**。
3. **Agent-facing A2A 工具三件套**（补 F089 P0 缺口）：
   `superagentteam_search_evidence` / `superagentteam_memory_read` /
   `superagentteam_list_recent`。
4. **Turn context 做有界 stage-trigger recall**：按 SOP stage（kickoff/design/impl/
   review/verify/merge/completion）注入 ≤6 条指针 + 摘要；细节靠工具 drill；
   无索引/过期时诚实降级，不伪造命中。
5. **真相源不变**：repo docs / thread messages / session artifacts 是真相；
   `memory.db` 永远是可删可重建的派生索引；**v1 不做 agent 直写 memory 库**
   （F102 的 retain 教训：碎片化垃圾入库）。
6. **明确不做（Clowder 个人产品面）**：F276 个人关系、F282 主动记忆、F287 cue plane、
   F255 diary/auto-dream、F221 taste、F227 event memory、F231 profile、F321 memory sky；
   graph / Perspective / embeddings / library 联邦放 v2。

## 1. 为什么重新设计

### 1.1 现状（2026-12-21，`superagentteam-work` @ `e30579aa3`）

- **F012（task-first 时代）**：`packages/superagentteam-daemon/src/memory/` 已有独立
  `memory.db`（FTS5 trigram + passages + `index_runs`/`index_errors`）、file /
  control 两类 source、secret redaction、coverage/degraded/stale、7 个 retrieval
  trigger（`memory/triggers.ts`）、CLI `superagentteam memory index|status|recall|read|trigger`。
- **但**：
  - `control` source（task/artifact/review/verification/merge）是旧 task-first 表，
    已随 F032 退役；F012 的 `sources/control.ts` 已不在当前代码。
  - **只索引 repo 文件**；thread messages、sealed session artifacts 不在索引里。
  - **只有 CLI**：A2A 工具面没有 search/recall/read；turn context 不注入 recall；
    `superagentteam-context` skill 只能口头说“用有界 memory search / drill 工具”。
  - 可见性/作用域仍是 task-first 的 workspace 模型，没对齐 thread-first 的
    user / thread / agent 边界。
- **F089 缺口表**：Memory A2A 工具化是当前 **唯一剩余 P0**（F106–F108 已补齐
  feature index / workflow board / review tooling）。

### 1.2 要解决的真实问题

1. 冷启动（新 session / 压缩后 / 交接后）：agent 找不到之前的讨论、决定、教训，只能重新问人。
2. 结论不可追溯：聊天记忆 / 摘要没有坐标，无法 drill 回原文确认。
3. 已封存 session（F054 `session_artifacts` 有 digest + transcript）在运行时不可检索。
4. SOP stage trigger 已有定义（`memory/triggers.ts`），但没接入 turn context，等于没跑。

## 2. Clowder memory 调研（一手对照）

Clowder 的 memory 是「证据检索 + 个人记忆 lane」的组合；SAT 只复用前者。

| Clowder 能力 | 作用 | SAT 处置 |
|---|---|---|
| F102 `IEvidenceStore` / `IIndexBuilder` / `evidence.sqlite` / FTS5 / passages / coverage | 项目证据索引，索引可重建 | **R1 沿用基座**：继续用独立 `memory.db`，重写 sources 为 thread-first |
| F152 scanner / provenance tier | 扫描、来源分级 | **适配**：file scanner 保留；新增 message / session scanner |
| F209 passage recall / entity anchor / typed drill-down / Perspective | passage 级召回、锚点、原文窗口 | **v1 取 passage recall + typed drill-down**；entity anchor / Perspective → v2 |
| F188 `graph_resolve` / `list_recent` / library health | 精确 anchor 邻居、零先验浏览、健康度 | **v1 取 `list_recent`**；`graph_resolve` → v2；library 联邦不做 |
| F211 session transcript / digest 作为 evidence source | 运行时 session 可检索 | **适配进 v1**：F054 sealed `session_artifacts`（digest + transcript）入索引 |
| F322 message search | 消息级检索 | **部分复用**：thread messages 进 `search_evidence`；answer card 不做 |
| F102 `retain_memory_callback`（及教训） | agent 主动写长期记忆 | **不做**：直写长期库会碎片化；持久知识写 docs/lessons 或 thread message，由索引回读 |
| F263 lifecycle traces / metrics | 检索质量指标 | v2 |
| F287 cue plane | execution-time bounded cue | v2（v1 用简化的 stage-trigger bounded recall） |
| F186/F188 collections / library | 多 collection 联邦 | v1 只保留 project collection；联邦 v2 |
| F276/F282/F255/F221/F227/F231/F321 | 个人关系 / 主动 / 日记 / 品味 / 事件 / 画像 / memory sky | **drop**（个人产品面，不进 SAT） |

**Clowder 的三条核心经验，SAT 直接继承：**

1. **证据优先，不做摘要真相**：结果带 `anchor` + `sourceRef` + `drillDown`；摘要只是线索，
   agent 必须能打开原文。
2. **三入口路由**：精确 anchor / 语义模糊 / 零先验浏览分开（`graph_resolve` /
   `search_evidence` / `list_recent`）；SAT v1 先做后两者。
3. **诚实降级**：空结果不是“不存在”，必须带 `coverage=indexed_scope_only` 与
   `stale/degraded` 原因；embedding 不可用不伪造 semantic 命中。

## 3. 设计目标与非目标

### 目标

1. 冷启动 / 压缩后 / 交接后，1–2 次调用找到相关 docs、旧讨论、封存 session 证据，并能 drill 原文。
2. 每条 hit 可追溯：`anchor` / `kind` / `sourceRef` / `drillDown` / `score` / `match` / `stale` + `coverage`。
3. 零第二真相：`memory.db` 可删除重建，不写 control DB，不引入新 truth store。
4. 安全：沿用 secret redaction / path deny / 文件大小上限；消息与 session 同样过 redaction；
   只索引本用户可见、未删除的 thread / message / session。
5. 与已有能力不重叠：当前窗口 → `thread_context`；任务/PR → `list_tasks`/`track_pr`；
   workflow/checks → `get_workflow_sop`；review → F108；memory 只负责**历史证据召回**。

### 非目标（v1 明确不做）

- 个人记忆 / person relationship / diary / auto-dream / taste / profile / event memory /
  proactive memory / cue plane / memory sky（Clowder 个人产品面）。
- 摘要当真相、自动 topic map、LLM 生成 canonical memory。
- agent 直写 memory 库（`retain_memory`）；持久知识走 `docs/lessons/` / feature doc /
  thread message，由索引回读。
- graph knowledge base、Perspective、向量 embedding 依赖、跨项目 library 联邦、Hub UI。
- 把 tasks / PR / issues 再复制成 memory source（它们已有 first-class 查询面；需要时 v2）。

## 4. 数据模型（sources → evidence）

### 4.1 三类 source（v1）

| Source | 真相位置 | anchor | kind | 增量方式 |
|---|---|---|---|---|
| `file`（现有） | repo `docs/**/*.md` + root docs（AGENTS / SUPERAGENTTEAM / README / UPSTREAM / KERNEL_GAPS） | `file:<relative-path>` | feature/decision/plan/lesson/architecture/research/discussion | 文件 hash / mtime |
| `message`（新） | canonical `messages`（thread-first control DB） | `message:<threadId>#<messageId>` | `thread`（gate 记录可标 `review`/`verification`，task dispatch 可标 `task`，v1 可统一 `thread` + metadata） | 每 thread 的 `seq` 游标 |
| `session`（新） | F054 `session_artifacts`（sealed digest + transcript） | `session:<sessionId>`（passages `session:<sessionId>:<ordinal>`） | `session` | 已封存 session 增量 / 重建 |

**v1 不索引**：tasks / PRs / issues（first-class 查询已覆盖）；任意源码文件（只索引 docs）；
home / secret / 其他用户数据。

### 4.2 存储 schema（`memory.db` v2，additive）

沿用 F012 表（`collections` / `evidence_items` / `evidence_fts` / `evidence_passages` /
`evidence_passage_fts` / `passage_vectors` / `index_runs` / `index_errors`），做 additive 迁移：

- `evidence_items.source_kind` CHECK 增加 `message`、`session`（保留 `control` 仅为旧 DB 兼容，
  不再写入；`memory.db` 可重建）。
- `index_runs.source_kind` 增加 `message`、`session`、`mixed`。
- 新增 `index_cursors(source_kind, source_key, cursor_json, updated_at)`：
  message 按 thread 记 last seq；session 记 last sealedAt / sessionId。
- `metadata_json`：`{ threadId, seq, authorKind, authorId, messageId, sessionId, agentId, sealReason }`。
- `source_hash`：message 用 content hash；session 用 artifact digest/transcript hash；file 用 file sha。

**不变量**：`memory.db` 是派生索引；`PRAGMA database_list` 禁 ATTACH；删除 `memory.db` 后
`superagentteam memory index` 可完全重建；`memory.db` 不进 control DB 备份。

### 4.3 原文 drill-down（typed）

| anchor | drillDown | `memory_read` 返回 |
|---|---|---|
| `file:...` | `{ kind: "file", path, line? }` | 原文片段 + 行号范围（redacted） |
| `message:...` | `{ kind: "message", threadId, messageId }` | 完整 message 内容 + 作者/时间/seq（≤8KB，redacted） |
| `session:...` | `{ kind: "session", sessionId, threadId, seq }` | digest 摘要 + transcript 指定片段（redacted） |

## 5. 索引与生命周期

1. **写者**：单写者 `memory.db.lock`（沿用 F012）；索引任务不阻塞 control plane。
2. **构建入口**：
   - CLI：`superagentteam memory index [--full|--incremental] [--scope file|message|session|all]`（完整重建）；
   - daemon：**有界增量刷新**——boot 后 + session seal 后（debounce）跑增量（file hash /
     message cursor / session artifact），失败隔离、不阻塞 turn；保证 A2A 检索基本新鲜。
   - 设计上仍允许只跑 CLI（部署/测试）；coverage 会显式标 stale。
3. **增量语义**：file 按 hash；message 按 thread seq 游标；session 按新 sealed artifact。
4. **删除 / prune**：软删除 thread / 删除 message → 不再进入索引，增量/全量时 prune；
   file 删除 → full 模式 prune。
5. **Coverage**：`index_runs` 记录每次 run；搜索返回 `scope: "indexed_scope_only"`、
   `indexedAt`、`indexStatus`、`stale`、`degraded`、`reasons`、按 source 计数。
6. **Stale**：源 hash/updatedAt 变化但未重建 → `stale=true` + 理由；读取不静默把旧证据当 current。

## 6. 检索模型（A2A 工具）

### 6.1 `superagentteam_search_evidence`

输入：

- `query`（必填，1–2000 字符；BM25/FTS trigram，短查询 lexical fallback）
- `scope`：`docs | threads | sessions | all`（默认 `all`；工具描述写明“结论→docs，过程→threads，封存执行→sessions”）
- `threadId`（可选；限制 threads scope 到指定 thread；必须同 user / 可见）
- `kinds`（可选；过滤 evidence kind）
- `mode`：`lexical`（默认）| `hybrid`（v1 无 vector 时返回 degraded + effectiveMode=lexical）
- `limit`：默认 8 / 上限 20

输出：`{ query, scope, effectiveMode, hits[], coverage }`；每条 hit：
`anchor / kind / title / snippet / score / match (fts|lexical_fallback) / sourceRef /
drillDown / stale / staleReasons`。结果有界（snippet ≤ 300 字符，总输出预算对齐现有工具）。

### 6.2 `superagentteam_memory_read`

输入：`anchor`（必填）。输出：`found:true` → item + 原文片段 + typed 坐标 + `redacted` /
`stale`；`found:false` → `reason: not_indexed` + `coverage`（**不等于源不存在**）。

### 6.3 `superagentteam_list_recent`

输入：`scope`（`docs|threads|sessions|all`）、`since`（ISO 日期或 `24h`/`7d` 窗口）、
`kinds`、`limit`（默认 20 / 上限 50）。输出按内容时间倒序（file mtime / thread
lastActiveAt / session sealedAt）；threads 项带 `threadId` + title + 最近活跃，方便跳
`thread_context`。

### 6.4 暂不做

- `graph_resolve`（frontmatter `related_features` / links / wikilinks 的图邻居）→ v2；
- `retain_memory` / 直写 memory → 不做；
- Perspective / multi-collection / library federation → v2。

## 7. Turn-context 与 SOP 集成

1. **复用 `memory/triggers.ts` 的 7 个 trigger**（kickoff/design/impl/review/verify/merge/completion）。
2. 每轮在 SOP stage / task / feature 解析后，生成 bounded trigger query（stage + featureId +
   task title/why + files 词元），查 memory 索引；取 top ≤6（或现有 maxItems），生成
   `### Memory cues (indexed scope only)` 块：
   - 每条：`[kind] title — 1 行 snippet (anchor)`；
   - 末尾一行提示：`Drill with superagentteam_memory_read; search more with superagentteam_search_evidence.`
   - 默认排除当前 thread 最近窗口（已在 `thread_context` 里，避免重复）。
3. **预算**：≤1.5KB / 轮；不把整篇文档或整段 transcript 注入 prompt。
4. **降级**：无索引 / stale / degraded → 不注入噪音（或 1 行“memory index stale”）；turn 不失败。
5. **Skill / L0**：`superagentteam-context` 更新为明确工具名；L0 A2A guideline 增 1–2 行
   （`search_evidence` 找历史证据、`memory_read` 读原文、`list_recent` 零先验浏览；
   “不要倾倒整段历史”）。
6. **SOP 隔离**：v1 读共享项目证据；不自动跨 SOP 写；SOP 专属教训/产物写
   `docs/lessons/<sop>/` 或 tagged ref（0022 §4.2 v2 再考虑 namespace 列）。

## 8. 安全、隐私、可见性

- **路径**：沿用 `evaluateMemoryPath` / 绝对前缀 deny / 文件大小上限；不扫 home / secret /
  node_modules / build / dist。
- **内容**：file / message / session 在索引与 read/recall 出口都过 `redaction`（pattern +
  entropy）；命中 skip 或 redact + `index_errors`（不记 secret 值）。
- **可见性**：只索引本用户（thread.createdBy = user）且未删除的 thread / message / session；
  显式 `threadId` 过滤必须同 user；已删除 thread/message 不返回。
- **无个人记忆**：不建 person / relationship / diary / taste / profile 表；不读跨项目私有数据。
- **可回滚**：删 `memory.db` + 停索引即回滚，control plane 零改动。

## 9. 验证与评测

- 单元 / 集成：
  - 索引：file + message + session 增量/全量、删除 prune、游标续扫、重建一致；
  - 检索：docs/threads/sessions scope、threadId 过滤、short-query fallback、coverage/degraded/stale；
  - 安全：secret redaction（索引 + 出口）、deleted thread/message 不泄漏、跨 user 拒绝；
  - 工具面：names / credential / SPECS / control dispatch / guideline / L0 + golden；
  - turn-context：trigger cue 有界、排除当前窗口、无索引时干净降级。
- **检索评测集（v1 起）**：固定 ~20 条 query（docs / 旧讨论 / 封存 session 各若干）+ 期望
  anchor；度量 `hit@5`、drill 成功率、zero-hit 率、延迟；作为回归 fixture（不依赖 LLM 外网）。
- 真实 dogfood：在 F089 v0.9.0 dogfood / 后续 feature 上验证“压缩后找回旧决定”的闭环。

## AC-E2E

- B: planned — `packages/superagentteam-daemon/test/f109-memory.test.ts`（三源索引 + 检索 + 权限 + turn-context cue，实现阶段落地）。
- U: n/a — v1 只做 A2A 工具 + CLI + turn context，无 Hub UI 变化。
- P: n/a — v1 lexical-first，不新增外部 provider / 外部网络调用。

## 10. 分期建议

| Phase | 内容 | 出口 |
|---|---|---|
| F109.1 索引基座 | `memory.db` v2 additive（message/session source + cursors）；message / session indexer；daemon 增量刷新；coverage/stale/prune；测试 | ✅ implemented — PR #568 merged `b4dfe3e3b`（reviewed exact HEAD `29e8e4598`，砚砚 approve 无 P1/P2；CI 7/7）；runtime 已部署 `b4dfe3e3b`（bootSequence 284，boot 自动刷新 memory.db v2：file 433 / message 426 / session 1） |
| F109.2 A2A 工具 | `search_evidence` / `memory_read` / `list_recent` 注册 + credential + control + guideline + L0 + golden；`thread_context`/`get_workflow_sop` 不重复 | ✅ implemented — PR #570 merged `061251f4e`（reviewed exact HEAD `726d71f9`，砚砚 approve 无 P1/P2；CI 7/7）；runtime 已部署 `061251f4e`（bootSequence 285） |
| F109.3 Turn context + eval | stage-trigger bounded recall 注入；`superagentteam-context` skill 更新；评测 fixture + 真实 dogfood | ✅ implemented — PR #572 merged `8895600fb`（reviewed exact HEAD `ea54886e7`，砚砚 approve 无 P1/P2；CI 7/7）；runtime 已部署 `8895600fb`（bootSequence 286）；T11 Memory cues（≤6 条 / ≤1536B / 当前 thread 窗口排除 / 失败隔离）+ eval fixture 20 queries hit@5 20/20 + drill 20/20 + negative 3/3 |
| F109.4（v2，另行立项） | `graph_resolve`、hybrid embeddings、SOP memory namespace、collections/library、lifecycle metrics、Perspective（Hub UI 页面由 F110 承接，基于 v1 数据） | 按需 |

## 11. Design Gate（2026-12-21 已拍板）

operator 2026-12-21 通过 Decision Packet 拍板：**六项全部按推荐执行**并「开工」。

1. **v1 source 范围**：docs + thread messages + sealed session artifacts 三源。✅
2. **写面**：v1 不做 agent 直写 memory（持久知识 → `docs/lessons/` / feature doc / thread
   message）。✅
3. **检索模式**：v1 lexical BM25 优先、embeddings/hybrid 放 v2。✅
4. **Turn context**：v1 就接 stage-trigger bounded recall（≤6 条 / ≤1.5KB）。✅
5. **刷新方式**：daemon 增量刷新（boot + session seal）+ CLI full rebuild。✅
6. **F109 分期**：按 §10 推进（F109.1 → F109.2 → F109.3）。✅

## 12. 风险

- **索引新鲜度**：daemon 增量做不好会读到旧证据；以 coverage/stale 显式暴露，失败隔离不阻塞 turn。
- **消息量增长**：长 thread 全量索引成本；按 seq 游标增量 + 每 message 有界 passage。
- **范围回流**：个人记忆/主动 cue 容易混入；本文明确 drop，实现时用 source/kind 白名单守住。
- **评测缺位**：没有固定 query set 会退化成“感觉能搜到”；F109.3 强制 fixture。
- **隐私**：message/session 比 docs 更敏感；redaction + 同 user 过滤 + 删除 prune 必须同时覆盖索引与出口。

## 13. F109.1 实现记录（2026-12-21）

- **schema v2（additive）**：`MEMORY_SCHEMA_VERSION=2`；`evidence_items.source_kind` 增加
  `message`/`session`（`source_path` 仅 file 非空）；`index_runs.source_kind` 增加
  `message`/`session`/`mixed`；新增 `index_cursors(source_kind, source_key, cursor_json, updated_at)`；
  v1 → v2 自动迁移（FK-off 重建表、保留 rowid/passages/FTS、`PRAGMA foreign_key_check` 后恢复 FK）。
- **message source**：索引未删除 thread 的未删除 message；`anchor=message:<threadId>#<messageId>`，
  `kind=thread`、`metadata` 含 `threadId/messageId/seq/authorKind/authorId/threadOwnerId`；
  按 thread 游标 `{lastSeq, lastUpdatedAt}` 增量；编辑更新、软删/删 thread prune（删 thread 时清游标，
  restore 后可重建）。
- **session source**：索引 F054 `session_artifacts`（digest 文本 + transcript）；
  `anchor=session:<sessionId>`、`kind=session`、`provenance=derived`；
  `metadata` 含 `sessionId/threadId/agentId/seq/sealReason/...`；thread 软删后 prune。
- **安全**：message/session 走同一 `scanSecrets`/`redactSecrets`；skip 默认、`--redact-secrets`
  脱敏；删除/跳过不残留旧 anchor；`index_errors` 不记 secret 值。
- **recall**：`MemoryRecall` 支持 message/session 的 source/drillDown/coverage 计数；
  `controlDb` 可选校验 source 变更/删除（`source_changed`/`source_deleted`/`source_missing`）。
- **daemon 刷新**：`MemoryRefreshService`（debounce 1500ms、单并发、失败隔离、默认子进程
  `dist/cli.js memory index`）；`A2ADaemonControlPlane` boot + `SessionSealService.onSealed`
  触发；`close()` 等待进行中刷新。
- **CLI**：`memory index --scope file|message|session|all`；默认自动发现 `dataDir/f018.db`
  并覆盖三源；显式 scope 需要 control DB 缺失时 fail closed；`status` 输出三源 counts。
- **AC-F109.1**：`memory index` 重建三源 ✓；增量/删除/restore 正确 ✓；v1 旧数据不丢 ✓；
  secret 不泄漏 ✓；daemon boot/seal 刷新链路 ✓；`test/f109-memory.test.ts` 7 tests + CLI 2 tests。
- **合并与部署**：PR #568 merged `b4dfe3e3b`（merge tree `36aa50d5c` 与 PR head tree 一致；
  reviewed exact HEAD `29e8e4598`，砚砚 approve 无 P1/P2；CI 7/7 run `50734669232`）；
  post-merge push CI `50735174915` success；runtime 已部署 `b4dfe3e3b`（bootSequence 284，
  health ready，web/threads 200，write path ok；无 control migration；部署前备份
  `f018.db.bak-f109.1-runtime-20261221T052636Z`，integrity ok）。

### 13.1 F109.2 实现记录（2026-12-21）

- **MemoryRecall 过滤 + listRecent**：`search` 支持 `sourceKinds`（docs→file / threads→message /
  sessions→session / all）、`threadId`、`ownerId`（message/session 按 `metadata.threadOwnerId`）；
  新增 `listRecent`（按 `COALESCE(source_updated_at, updated_at)` 倒序，threads 按 thread 去重）。
- **MemoryToolService**：`searchEvidence` / `memoryRead` / `listRecent`；输入校验
  （query≤2000、scope/mode/kinds/limit、since ISO 或 24h/7d）；`threadId` 校验 owner/未删除；
  输出有界（snippet≤300、content≤8KB + truncated、limit 20/50）；memory.db 缺失时返回空结果 +
  `coverage.reasons=["memory_db_absent"]`；`mode=hybrid` 诚实返回
  `degraded=true, effectiveMode=lexical, degradeReason="hybrid_unavailable_v1"`。
- **A2A surface**：`superagentteam_search_evidence` / `superagentteam_memory_read` /
  `superagentteam_list_recent` 进 `A2A_V1_TOOL_NAMES`、`WORKER_CREDENTIAL_TOOL_NAMES`、
  `A2A_V1_TOOL_SPECS`、control dispatch、`A2A_PROMPT_GUIDELINES`、`assets/l0/a2a.md` +
  `f094` golden；`buildA2ARuntime` 注入 `MemoryToolService`；新增 `memory_unavailable` 错误码。
- **权限/安全**：message/session 仅返回调用者 owner 的 thread；显式 threadId 校验
  `thread_not_found`/`thread_deleted`/`thread_access_denied`；文件证据保持项目可见；
  删除 thread/message 不返回；read 出口 redaction + 8KB 截断。
- **AC-F109.2**：三工具注册/credential/control/guideline/L0 ✓；scope/threadId/kinds/hybrid/
  coverage/owner 过滤 ✓；read typed 坐标 + stale + bounded ✓；list_recent 去重/since/排序 ✓；
  `test/f109-memory-tools.test.ts` 7 tests（含 control/extension 实链）。
- **合并与部署**：PR #570 merged `061251f4e`（merge tree `cb269260` 与 PR head tree 一致；
  reviewed exact HEAD `726d71f9`，砚砚 approve 无 P1/P2；3 条非阻塞 P3；CI 7/7 run
  `50736854614`）；post-merge push CI `50738002805` success；runtime 已部署 `061251f4e`
  （bootSequence 285，health ready，web/threads 200，write path ok；新三工具在 runtime dist
  surface 可见；无 control migration；部署前备份 `f018.db.bak-f109.2-runtime-20261221T054833Z`，
  integrity ok）。

### 13.2 F109.3 实现记录（2026-12-21）

- **MemoryRecall**：`search` 增 `excludeThreadId`（当前 thread message/session 不进入 cue，
  file 保持项目可见）。
- **MemoryCueService**（`memory/turn-cues.ts`）：复用 7 triggers；SOP stage 映射
  kickoff/impl/quality_gate→verify/review/merge/completion（无 stage 时 SOP active→design、
  有 task→impl）；query 由 thread title/goal + task title/why/feature + window file tokens 组成；
  top ≤6、≤1536 bytes、header `### Memory cues (indexed scope only; indexStatus=...)`（stale 标记）、
  每条 `[kind] title — snippet (anchor)` + 固定 footer；owner/未删过滤；无索引/无命中/异常 → null。
- **Turn-context T11**：`TurnContextInput.memoryCuesBlock` + optional readonly hook T11（order 760，
  T10 之后、T8 之前）；`createContextAssembler` 调 `forTurn`（异常仅记 `memory_cues_unavailable`，
  turn 不失败）；`A2ARuntime` 注入 `MemoryCueService`；无 block 时旧 prompt 字节不变。
- **Skill/L0**：`superagentteam-context` 明确三工具 + Memory cues 语义 + 只读写面；L0 a2a 行 +
  guideline 增 Memory cues 提示；f094 golden/revision 同步。
- **Eval fixture**：`test/fixtures/f109-memory-eval.json` 20 queries（docs/threads/sessions/all）+
  3 negative queries；`f109-memory-eval.test.ts` 断言 hit@5 20/20、drill 20/20、negative zero-hit 3/3、
  总延迟 <5s（不依赖 LLM/网络）。
- **AC-F109.3**：每轮有界 cue ✓；排除当前 thread 窗口 ✓；无索引/null 不注入 ✓；失败隔离 ✓；
  skill/L0 更新 ✓；eval fixture 可回归 ✓；`f109-turn-cues.test.ts` 5 tests。
- **合并与部署**：PR #572 merged `8895600fb`（merge tree `8cd5b5d8` 与 PR head tree 一致；
  reviewed exact HEAD `ea54886e7`，砚砚 approve 无 P1/P2；2 条非阻塞 P3；CI 7/7 run
  `50740248093`）；post-merge push CI `50741452100` success；runtime 已部署 `8895600fb`
  （bootSequence 286，health ready，web/threads 200，write path ok；T11/MemoryCueService 在
  runtime dist 可见；无 control migration；部署前备份 `f018.db.bak-f109.3-runtime-20261221T061541Z`，
  integrity ok）。

[宪宪/deepseek-flash🐾]
