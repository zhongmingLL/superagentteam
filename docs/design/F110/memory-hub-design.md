# F110 Memory Hub 页面设计

Status: implemented（PR #575 merged `0f7260ae6`；operator 2026-12-21 Design Gate 通过）· 2026-12-21 · 宪宪

- Feature spec：`docs/features/F110-memory-hub-page.md`
- Mock：`memory-hub-mock.html`（可切换 `证据检索` / `索引状态`）
- 截图：`memory-hub-1440.png` · `memory-hub-status-1440.png` · `memory-hub-dark-1440.png` · `memory-hub-390.png`
- 实现截图（e2e 实拍）：`f110-memory-1440.png` · `f110-memory-status-1440.png` · `f110-memory-dark-1440.png` · `f110-memory-390.png`

## 0. 一句话

**Memory 是证据索引的只读窗口**：先看索引覆盖与健康，再搜/看最近，点开一条读原文与坐标，
跳回 thread 原文。它不生产知识，不写 `memory.db`，也不假装「没索引到 = 不存在」。

设计基调沿用 Hub：浅蓝理性工作台、发丝线、四级表面、单一蓝强调；信息密度参考 Tasks / Custody
（`st-tasks-page` 壳），字号遵守 `docs/design/typography.md`（下限 10.5px，只用 token）。

## 1. Clowder 参考与隔离

Clowder 的 Memory Hub（`packages/web/src/components/memory/MemoryHub.tsx`）有六个 tab：
知识动态 / 搜索 / 索引状态 / 健康度 / 图书馆 / 知识图谱。它服务于「个人记忆 + 团队知识 +
embedding + graph」的产品面。

SAT 的 F109 v1 是**项目/团队证据索引**（docs / thread messages / sealed sessions，lexical），
没有个人记忆、没有 embedding、没有多 collection。因此本页只保留与 SAT 数据面对应的两段：

| Clowder | SAT F110 | 原因 |
|---|---|---|
| 搜索（EvidenceSearch：source chip + snippet + degraded 横幅） | **借用**：结果行 kind chip + snippet + FTS/lexical + stale | 同名数据语义（anchor / snippet / source） |
| 索引状态（IndexStatus：计数、最近重建、healthy/degraded） | **借用**：覆盖度条 + 索引状态视图 | SAT coverage 有等价字段 |
| 知识动态 / 记忆账本 | 不采用；用「最近更新」（`list_recent`）替代 | SAT 没有 recall ledger |
| 图书馆 / 知识图谱 / collections | 不采用（F109.4 v2） | 单 project collection；无 graph |
| 健康度 / 服务状态 / 用量指标 / 重建按钮 | 不采用；只做只读状态 + CLI 提示 | SAT 无 embedding 服务；写面留 v2 |
| 个人记忆（person / diary / taste / profile / 审批） | 不采用 | SAT memory 明确不做个人产品面 |

## 2. 页面结构（1440）

```
┌ NavRail 72px ┬──────────────────────────────────────────────────────────────────────────────┐
│  S           │  Memory                                                          [ 刷新 ]     │
│  Threads     │  项目与团队的证据记忆：docs、thread 消息、封存 session 的只读索引。              │
│  Schedule    │  真相在原文；memory.db 可删可重建。                                            │
│  Needs Me    │                                                                                │
│  Tasks       │  [ 证据检索 ] [ 索引状态 ]                                                     │
│  Custody     │  ┌──────────────────────────────────────────────────────────────────────────┐  │
│  Memory ◀    │  │ ⚠ 索引降级   Docs 437 · Threads 426 · Sessions 1 · 最近索引 14:28          │  │
│              │  │ 4 条敏感内容已跳过（secret_redacted）                   查看索引状态 →    │  │
│  ─────       │  └──────────────────────────────────────────────────────────────────────────┘  │
│  Theme       │                                                                                │
│  Settings    │  [ 🔍 搜索标题、正文、路径或会话…                    ]  [全部|Docs|Threads|Sessions]  [全部类型 ▾] │
│              │  共 6 条结果 · FTS trigram（短查询 lexical fallback）                             │
│              │                                                                                │
│              │  ┌─ 结果列表 ───────────────────────────┐ ┌─ 详情 ─────────────────────────────┐ │
│              │  │ [feature] F109 Memory 重新设计  …     │ │ [feature] [active]                 │ │
│              │  │ 项目 / 团队证据记忆 ……                │ │ F109 Memory 重新设计                │ │
│              │  │ docs/features/F109-… · 2h · FTS 0.91  │ │ anchor  file:docs/features/F109-… ⧉ │ │
│              │  ├───────────────────────────────────────┤ │ ─────────────────────────────────  │ │
│              │  │ [research] F109.3 turn-context …      │ │ 来源 docs/features/F109-… · 2h 前  │ │
│              │  │ deterministic retrieval eval …        │ │ 层级 authoritative · 状态 active   │ │
│              │  ├───────────────────────────────────────┤ │ 脱敏 否 · 截断 否                   │ │
│              │  │ [thread] F109.3 PR #572 review …      │ │ ─────────────────────────────────  │ │
│              │  │ F109.3 PR #572 review 完成 — 放行 …  │ │ 正文（≤8KB，pre-wrap）              │ │
│              │  │ session:… · 1h · FTS 0.84             │ │ ……                                 │ │
│              │  └───────────────────────────────────────┘ └────────────────────────────────────┘ │
└──────────────┴──────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 顶部

1. **Header**：标题 `Memory`（`--st-text-page-title` / 页面标题 24px，与 Tasks/Custody 一致）+ 两行定位
   副标题 + 右上 `刷新`（`st-button-secondary`）。副标题把边界说死：只读索引、真相在原文。
2. **视图切换**：`证据检索` / `索引状态` 两个 tab（复用 `st-scheduled-tabs` 风格，可深链 `?tab=`）。
   不用 Clowder 的六个 tab：v1 只有两种真实内容。
3. **Coverage strip**：一张横向卡片（surface-1 + hairline + radius-lg）：
   - 左：状态 pill（`索引已就绪` / `索引降级` / `索引过期` / `尚未索引` / `索引中` / `索引失败`）；
   - 中：`Docs 437` · `Threads 426` · `Sessions 1`（可点，切 scope 并回证据视图）；
   - 右：`最近索引 2 小时前 · 14:28`；
   - 第二行（仅 degraded / stale）：原因胶囊（`index_degraded` 等）+ 人话摘要 + `查看索引状态 →`。

### 2.2 搜索工具栏

- 搜索框：`st-input` 风格，左侧 search 图标，placeholder
  `搜索标题、正文、路径或会话…（Enter 搜索，清空回到最近）`；右侧清空 `×`。
- scope 分段：`全部` / `Docs` / `Threads` / `Sessions`（带小计数可省略，避免噪音）。
- kind 下拉：`全部类型` + 14 个 evidence kind 的中文/英文短标签（feature / decision / plan /
  lesson / architecture / research / discussion / thread / session / task / artifact / review /
  verification / merge）。
- 结果摘要行（caption）：`共 N 条结果 · FTS trigram` + 有降级时 `（短查询 lexical fallback）`。
  无 query 时：`最近更新 · 共 N 条`。

### 2.3 结果列表（左）

每行是一张 surface-1 卡片（border hairline，hover surface-2，选中时左侧 2px 主色 accent + 选中底色）：

1. **第一行**：kind chip（如 `FEATURE`、`THREAD`、`SESSION`）+ 标题（`--st-text-list-title` 12.5px，
   最多 1 行省略）+ `stale` 小徽标（仅 stale 时）。
2. **第二行**：snippet（`--st-text-body` 13px，2 行 clamp，灰 body 色）。
3. **第三行**（`--st-text-caption` 10.5px，muted）：来源短路径 / `thread:<short>` / `session:<short>`
   · 相对时间 · match chip（`FTS` / `LEXICAL`）· score（等宽，如 `0.91`）。

空态：

- 无 query 且无最近项：`索引里还没有证据` + 引导看索引状态 / 运行 index 命令。
- 有 query 无命中：`在已索引范围内没有命中` + `这不表示原文不存在——可能尚未索引、已删除，或换一个关键词。`
  + `清空搜索`。

### 2.4 详情检查器（右）

选中一条结果后：

1. **头部**：kind chip + status chip（如 `active`）；标题（`--st-text-title` 15px）；
   anchor 行（`--st-text-caption` 等宽，截断）+ 复制按钮；移动端右上 `关闭`。
2. **元信息网格**（2 列，caption 标签 + value 12px）：
   - 来源：`docs/features/F109-memory-redesign.md` / `thread:<id> · <title>` / `session:<id>`；
   - 更新时间：相对 + 绝对；
   - provenance：`authoritative` / `derived` / `soft_clue`（缺失显示 `—`）；
   - 状态：`active` / `done` / `stale` 等；
   - 脱敏：`否` 或 `是（n 条命中）`（不展示 secret 值，只展示 findings 类别）；
   - 截断：`否` 或 `是（>8KB）`。
3. **告警条**（条件）：
   - stale：`源已变化（source_changed）——内容可能过期，重建索引后刷新。`
   - `not_indexed`：`当前索引里没有这条 anchor；不表示原文不存在。`
4. **正文**：`--st-text-body` 13px / line-height 1.6，`white-space: pre-wrap`，最长 8KB；
   >8KB 时底部一行 `内容已截断（memory_read 上限 8KB）`。
5. **行动条**：
   - message → `打开 thread 消息`（primary；`/thread/<threadId>?message=<messageId>`）；
   - session → `打开 thread`（primary；`/thread/<threadId>?pane=sessions`）；
   - file → `复制路径`（primary；Hub 无独立文件路由，正文已在面板内可读）；
   - 次级：`复制 anchor`。

未选中时：居中空态——`选择一条证据查看原文与来源` + `Memory 是只读索引；所有内容来自原文。`

### 2.5 索引状态视图（`?tab=status`）

1. **4 张计数卡**：总证据 / Docs / Threads / Sessions（数字 `--st-text-title` 15px，标签 caption）。
2. **索引概览卡**：状态 pill、最近索引（相对 + 绝对）、`indexRunId`（等宽 caption）、
   reasons 列表（如 `index_degraded`）、workspace/collection id（短哈希）。
3. **最近运行**（≤5 行）：状态 pill、mode（incremental / full）、sourceKind、开始时间、
   耗时（ms）、`sources / skipped / errors` 三个计数。
4. **索引错误**（最新 run，≤20 行）：`errorKind` chip（如 `secret_redacted`）、`sourcePath`、
   `detail`、时间；脚注：`错误只记录路径与类型，不记录敏感内容。`
5. **覆盖范围与刷新方式**：三张源说明卡（Docs / Threads / Sessions）+ 刷新说明
   （daemon 启动与 session 封存后自动增量）+ 代码块
   `superagentteam memory index --scope all` + `复制命令`。
   明确写：`本页只读；重建走 CLI，不在页面里写 memory.db。`

## 3. 状态矩阵

| indexStatus | pill 文案 | 颜色 | 额外提示 |
|---|---|---|---|
| `fresh` | 索引已就绪 | success | — |
| `degraded` | 索引降级 | warning | reasons + `查看索引状态 →` |
| `stale`（或 `stale=true`） | 索引已过期 | warning | `index_stale` / `source_changed` |
| `indexing` | 索引中 | info | 最近 run 进行中 |
| `failed` | 索引失败 | danger | 最近 run 失败，指向状态视图 |
| `interrupted` | 索引中断 | warning | 最近 run 被中断 |
| `never_run` / `memory_db_absent` | 尚未建立索引 | neutral | 空态 + 命令提示 |

其他状态：

- **加载中**：骨架/`加载中…`（不闪错误）；
- **请求错误**：inline error + `重试`；
- **无命中**：见 2.3；
- **empty（db 缺）**：整页空态卡——`还没有可检索的 memory 索引` + 三步（daemon 自动增量 /
  CLI 命令 / 刷新），**不显示假 0 计数**。

## 4. 视觉与字号

- 字号只用 `tokens.css`：页面标题 24px（沿用 Tasks/Custody 的 h1）、section 标题 15px、
  列表标题 12.5px、正文 13px、控件 11.5px、meta 11px、caption 10.5px（下限）。
- 颜色只用 token：状态 success / warning / info / danger；kind chip 用中性 surface-3 + 文本，
  仅按族给轻微色差（docs = primary 系，runtime = info 系，work = warning 系），不引入新色板。
- 圆角：卡片 `--st-radius-md`，大容器 `--st-radius-lg`；1px hairline；轻阴影仅浮层。
- 深色模式自动反转（`[data-theme="dark"]` token）；不硬编码颜色。

## 5. 响应式

- **≥1180px**：结果列表（约 56%）+ 详情检查器（约 44%）双栏；覆盖度条单行。
- **900–1179px**：单列结果；点选后详情以右侧抽屉（宽 420px，遮罩）出现；Esc / 遮罩关闭。
- **≤760px（390 验收）**：单列；页边距 14px；工具栏纵向堆叠（搜索框全宽、scope 横滑不折行、kind 下拉全宽）；
  详情改为全屏 sheet（顶部返回/关闭）；覆盖度条 2×2 计数；无横向滚动。

## 6. 交互

- 输入 query 按 Enter 提交；清空输入回到「最近更新」；scope/kind 变更立即重查。
- 点击结果 → 选中并加载详情（同时写 `?anchor=`，可分享/刷新保留）。
- 键盘：Tab 可达所有控件；Esc 关闭移动端详情；按钮有 `aria-label`。
- 刷新按钮：重新拉 status + 当前列表/详情，保留 query 与选中。
- 不做自动轮询（避免页面自己跳）；索引变化由手动刷新或再次进入页面感知。

## 7. 文案速查

| 位置 | 文案 |
|---|---|
| 副标题 | 项目与团队的证据记忆：docs、thread 消息、封存 session 的只读索引。真相在原文；memory.db 可删可重建。 |
| 覆盖度（degraded） | 最新一次索引有 N 条敏感内容已跳过（secret_redacted） |
| 无命中 | 在已索引范围内没有命中。这不表示原文不存在——可能尚未索引、已删除，或换一个关键词。 |
| 详情空态 | 选择一条证据查看原文与来源 |
| 未索引空态 | 还没有可检索的 memory 索引 |
| 重建提示 | 完整重建：`superagentteam memory index --scope all`（本页只读，不在页面里写 memory.db） |

## 8. 明确不做

- 不把 `score` 做成大数字/仪表盘；它只是 caption 里的排序提示。
- 不做「AI 总结 / 智能推荐」之类承诺——Memory 只显示索引事实与原文。
- 不做写入口、不做自动重建、不做个人记忆面。
- 不新增第三个/第四个 tab；v1 只有「证据检索」「索引状态」。
