---
feature_ids: [F087]
related_features: [F086, F018, F008, F010, F075]
topics: [hold-ball, wait, wake, managed-command, thread-first]
doc_kind: spec
status: done
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2026-12-06
updated: 2026-12-07
source_mission: "F086 Hold Ball 调研与设计（renumbered to F087；F086=scheduler）"
---

# F087: Agent Hold Ball — 有界自唤醒等待（F086 scheduler consumer）

> **Runtime/A2A feature mandatory pre-read（强制）**：实现前先读
> `docs/architecture/0005-thread-first-runtime.md`、
> `docs/architecture/0007-a2a-runtime-chain.md`、`docs/architecture/0013-idempotency-key-map.md`、
> `docs/architecture/0016-turn-terminal-and-settlement-design.md`、F018/F075 现状。
> 本设计不得与 0007 的 thread-first / InvocationQueue / TurnExecution 契约冲突；
> 若冲突，先改 0007 或本设计，不在代码里另造语义。
>
> **状态：done（H1-H4 + fullstack E2E merged）。** F086 scheduler merged into
> `superagentteam-work` at `f3ec041d` (PR #427, reviewed head `769a3c131`, CI 7/7).
> F087 H1 merged at `e6592d5b`; H2 at `24730a4d`; H3 at `682d4e86`; H4 managed command at
> `1e23e020` (PR #432, reviewed head `f4b3c81f8`, CI 7/7); fullstack command E2E at
> `4493ace0` (PR #434, head `8a6209bd4`, CI 7/7). H5 event is deferred: no real source
> adapter exists, so no idle capability is built.
>
> **编号/依赖（2026-12-07）**：F086 现在是 Scheduled Trigger Engine；本文件是 F087 Hold Ball。
> F087 消费 F086 scheduler：timer 通过 F086 的 once trigger 触发；本文原专用 `HoldScheduler` 段落
> 由 F086 `ScheduledTriggerEngine` 取代，hold domain 仍拥有 `holds`、状态、取消、配额和 UI。
> 代码基线更新为 `f3ec041d`。

## 0.1 F086 scheduler integration（implementation contract）

F087 does not own a timer loop. The exact integration with the implemented F086 engine:

- `HoldService.arm` registers one F086 `once` trigger:
  - `handlerKind: "hold_wake"`, `payload: { holdId }`;
  - `trigger: { kind: "once", fireAt: wakeAt }`.
- Hold wake does **not** use F086 fire-time defer. A due hold wakes and enqueues even when
  the thread is busy; `invocation_queue` / `QueueProcessor` serialize delivery until the
  agent is free. Defer would only add latency and conflict with the recovery sweep.
- Runtime calls `SchedulerService.registerHandler("hold_wake", holdWakeHandler)` after the hold
  service is constructed; `hold_wake` is a supported `ScheduledHandlerKind` and payload
  `{ holdId }` is validated by F086. The handler calls `HoldService.wake(holdId, runId)`.
- `holds.scheduler_trigger_id` stores the F086 trigger id; cancel/supersede/auto-retire cancels it.
- `HoldService.wake` owns the hold status + wake message + `message_wake` admission; F086 owns
  trigger claim/run/ledger settlement.
- Managed-command fallback deadline also uses an F086 `once` trigger; the command runner owns
  execution and terminal result, and calls `HoldService.wake` on completion.
- Event mode remains F087 Phase 3; no source adapter means no arm.

## 0. 结论先行

1. **hold_ball 是“有界自唤醒租约”，不是球权转移、不是 Task、不是第二队列。**
   它只回答一件事：当前 agent 还要继续负责，但需要等一个短暂、可界定的外部条件；
   条件满足或到期后，把自己重新叫醒。
2. **hold 不创建 queue entry；wake 才创建恰好一条 `message_wake` queue entry。**
   `invocation_queue` 仍是唯一 pending-wake 账本；hold 是独立的等待责任记录。
3. **v1 只开放两种 wake：timer 与 managed command。**
   event 模式保留契约与扩展点，但没有真实 source adapter 前不开放，避免空转等待。
4. **保留 Clowder 的单槽语义：** 同一 `(thread, agent)` 同时最多一个 active hold；
   再调一次原子替换旧 hold，并在结果与时间线里显式说明 `supersededHoldId`。
5. **保留反滥用配额，但不照抄硬编码：** 默认 3 次 timer/event hold / 滚动 1h /
   `(thread, agent)`；managed command hold 不计入该配额，另受命令并发上限约束。
6. **等待人类或另一只猫回复不是 hold。** 他们发消息天然会创建 queue entry 并唤醒；
   hold 只用于 harness 不可见的外部条件（CI / remote review / build 等）。
7. **operator 必须看得见、能取消：** 时间线显示“等什么、何时醒、之后做什么”，
   不是通用定时任务；取消是 owner/operator 权限，agent 没有 cancel 工具。
8. **不做通用 scheduler。** hold ≤ 1h、单槽、绑定当前 thread/agent；
   不提供 cron、周期任务、任意延迟队列或跨 thread 等待。

## 1. 为什么需要 hold

### 1.1 问题

SuperAgentTeam v1 的一次 `TurnExecution` 终态后，agent 进程退出；只有新的
message/queue 输入才会再次唤醒。于是出现一个真实缺口：

```text
agent：CI 还在跑 / remote review 还没回 / build 还没结束
  → 现在没有可继续做的事
  → 但如果直接结束回合，条件满足后没有人再叫醒我
```

在 Clowder 里这叫“真持球”：球还在当前猫手上，但执行层已经退出，球掉地上。
`hold_ball` 补的是**执行层**，不是语义层：让 agent 明确声明“我在等什么、等多久、
醒来做什么”，并由系统在条件满足时重新入队。

### 1.2 产品语义

| 维度 | 定义 |
|---|---|
| 谁可以 hold | 任意 enabled agent，在其 `TurnExecution` 内、持有有效 invocation credential；不要求 Task/role |
| 持的是什么 | 当前 agent 对当前 thread 的**自我续办责任**；不是对其他 agent 的球权 |
| hold 期间谁在跑 | 通常没有该 agent 的 running turn；hold 是 durable 等待记录 |
| wake 是什么 | 一条 system 产出的 thread message + 一条 `message_wake` queue entry，target 仍是同一 agent |
| 何时结束 | wake 入队成功（`woken`）、取消、过期、被替换、失败 |
| 是否转移责任 | 否。hold 不授权其他 agent，也不改变 thread participants |

### 1.3 什么时候用 / 不用

**用**：

- harness 不会自动回调的外部条件：remote CI、云端 review、外部 webhook、长时间 build。
- 本地命令完成：`pnpm test`、`pnpm build`、只读统计命令；命令本身是等待源。
- 当前 agent 明确知道条件满足后的下一步，且这个下一步仍由自己执行。

**不用**：

- 等 operator / 另一只猫回复、拍板、验收 → 用行首 `@` / `post_message` / `cross_post_message`；
  对方消息本身会创建 queue entry 并唤醒，hold 只会叠加第二次触发。
- “我再想想”“我先 hold 一下”“我还在跟进” → 这是犹豫或状态描述，不是持球。
- 状态汇报、结论交付 → 直接回复或 `post_message`。
- 交接责任给别的 agent → 这不是 v1 能力；用 A2A message 请求对方行动。
- 周期任务、cron、长期后台任务、跨 thread 等待 → 不属于 hold；后续另立 feature。

### 1.4 与既有对象的关系

| 对象 | hold 的关系 |
|---|---|
| `Thread` | hold 属于一个 thread；不跨 thread |
| `InvocationRecord` / `TurnExecution` | hold 由某个 exact TurnExecution 创建；wake 会创建新的 parent/child |
| `invocation_queue` | hold 本身不入队；wake 入队一条 `message_wake` |
| `Message` | hold 有 waiting message + wake/terminal system message |
| `TaskItem` | v1 没有 Task；hold 不创建 Task，也不读 legacy task 表 |
| handoff / custody | v1 没有；hold 不是 handoff，不转移 holder |
| `multi_mention` | 多 agent fan-out + aggregate；hold 是单 agent 自等待 |
| scheduled task | 通用周期/延迟任务；hold 是 ≤1h、单槽、绑定当前会话的自唤醒 |

## 2. Clowder 参考真值（2026-12 源码核对）

> Clowder 只读；以下结论来自当前源码与 feature doc，不引入 Clowder 包/数据/凭据。

### 2.1 工具与语义

- `cat_cafe_hold_ball` 的参数：`reason` / `nextStep`（各 1–500 字符）、
  `wakeAfterMs`（5s–1h）或 `wakeWhen`（互斥）、可选 `waitSourceRef`。
- `wakeAfterMs` 必须带 `waitSourceRef`（source/SLA/expectedSignal），
  否则 schema 拒绝；`pending_input` 已被移除，等待人类回复不是 hold。
- `wakeWhen` 运行本地命令，命令完成/超时后带 exit code、耗时、output tail 唤醒；
  这是“命令托管”，不是通用智能等待。
- 单槽：同一 `(thread, cat)` 同时只有一个 pending hold；再次调用替换旧 wake
  （KD-23，不提供 append/replace 参数）。
- 配额：默认 3 次成功 hold / 滚动 1h / `(thread, cat)`；第 4 次 429，
  rejected 调用不计数；full gate 命令豁免。
- 工具描述明确：等 operator/另一只猫、review/approval、状态汇报、犹豫都不该 hold；
  背景工作若 harness 已会回调，也不该 hold。

### 2.2 生命周期与持久化

Clowder 的 hold lifecycle（`hold-ball-cancel.ts`）：

```text
not_started | active | retired_by_event | retired_by_replacement |
retired_expired | retired_invalid | cancel_requested | cancelled_by_user |
escalated | fired
```

实现上 hold 是一条 `reminder` dynamic task（`hold-ball-*`），带
`SchedulerAwaitStateV1`、`waitSourceRef`、`wakeAt`、managed command projection；
状态真相在 durable task store，不是内存。关键行为：

- **fire-time defer**：目标 thread 忙时先 re-arm（默认 30s，最多 10 次），
  避免 stale wake 在 agent 正在工作时重放。
- **missed window**：服务停机错过 fireAt；timer hold 在 SLA 内可补发（带 lateness），
  超过 SLA 标 expired；managed command 结果另行恢复，不伪造成功。
- **event-backed retirement**：只认 exact structured signal key
  （assignment / review_posted / ci_complete / comment_posted /
  managed_command_complete / user_message）；free-text 不会自动 retire。
- **user message auto-cancel**：同 thread 用户新消息会 retire pending timer hold；
  managed command 只 retire wake carrier，不中止正在跑的命令（F295）。
- **cancel vs wake 竞态**：F280 先 reserve timer + managed delivery 边界，再提交
  `wait.terminated(user_cancel)`，避免 false cancel / after-cancel wake。
- **命令失败语义**：非零 exit 仍是一次真实结果，会唤醒并带输出；只有 spawn 失败、
  runner lost、结果不确定才不伪造成功。

### 2.3 访问与可见性

`hold-ball-access-policy.ts` 区分三种角色：

| 角色 | 可见性 | 可取消 |
|---|---|---|
| `trigger_principal`（创建者 cat） | full lifecycle + 命令输出 tail | 是 |
| `thread_collaborator`（同 thread 其他 cat） | summary（mode/status） | 可 rescue-cancel 普通 hold；不能读命令输出 |
| `operator` | full | 是 |

无 `taskId` 的 current hold status 是 invocation-scoped；`agent_key` 不能读。
按 `taskId` 读 exact status 仍受 hold-access policy 约束。
Clowder 没有 agent-facing cancel 工具，取消走 Hub/API。

### 2.4 复用 / 适配 / 不照搬

| 项 | 立场 | SuperAgentTeam 处理 |
|---|---|---|
| `reason` + `nextStep` 契约 | reuse | 保留，长度上限相同 |
| timer / command 两模式 | reuse | v1 保留；event 延后 |
| `wakeAfterMs` 必须有等待源 | reuse | 改为 `wake.waitFor` 结构，timer 必填 |
| 单槽语义 | reuse | 保留；原子替换并回传 `supersededHoldId` |
| 3 次/小时配额 | adapt | 默认 3，可配置；command hold 豁免（见 §9 DP） |
| `waitSourceRef` 六种 kind | adapt | v1 收窄为 external subject + expectedSignal；不开放 human/cat kind |
| dynamic task + reminder scheduler | drop | 不引入第二 scheduler；用 `holds` + `invocation_queue` |
| Redis Lua 配额 | drop | SQLite `BEGIN IMMEDIATE` + durable rows |
| managed command durable gate 全套 | defer | Phase 2 做最小 `HoldCommandRunner`；不复用 legacy managed-work |
| 3h durable gate / execution SLA | out-of-scope | v1 命令 timeout ≤1h；不做 gate 语义 |
| event-backed retirement | defer | Phase 3 随 source adapter 一起做 |
| `pending_input` 类等待 | drop | 永不开放；等待人/猫用消息路由 |
| Clowder Hub 专用 taskId / connector bubble | adapt | SuperAgentTeam 用 `extra.hold` + 自有 HoldCard |

### 2.5 与 W5a typed wait 的关系

W5a 的 `WaitContractService` 属于 task-first legacy（`docs/architecture/0006-task-first-legacy.md`；
`docs/reuse/REUSE-MATRIX.md` 已把 ball-custody 标为 deferred），v1 不读 `waits` / handoff 表。
本设计复用它的三条语义：**typed source + SLA + exact owner**；但 owner fence 改为
`(sourceTurnExecutionId, threadId, agentId, userId)`，不依赖 task/action lease。
hold 不裁决 task/handoff expiry；wake 后由 `invocation_queue` / `InvocationRecord` /
`TurnExecution` 负责执行。timer 的 `waitFor` 只做 grounding/telemetry，不是机器裁决的
predicate；event predicate 是 Phase 3。参考：`docs/reports/2026-10-28-w5a-a2a-dispatch-custody.md`、
`docs/plans/0010-w5a-a2a-dispatch-custody.md`。

## 3. 目标与非目标

### 3.1 目标

- 让 agent 能声明一个有界等待，并在条件满足/到期时可靠地重新入队。
- hold 的生命周期可持久化、可恢复、可审计、可取消。
- operator 能在 thread 时间线看懂“在等什么、何时醒、之后做什么、命令进展”。
- 与 v1 thread-first runtime 一致：不引入 Task、不引入第二队列、不引入第二
  custody/handoff 账本。

### 3.2 非目标

- 不做通用 scheduler / cron / 周期任务。
- 不做跨 thread、跨 user、跨 agent 的 hold。
- 不做球权转移、handoff、claim/return/replace、action successor。
- 不做“等 operator/另一只猫回复”的 hold。
- 不做自动判断外部条件是否满足的语义分类器；timer 的等待源是 agent 自己声明的
  grounding，不是机器验证的 predicate（event 模式除外，Phase 3）。
- 不做无限等待；最长 1h。

## 4. 目标架构

```text
pi worker
  └─ superagentteam_hold_ball tool call
        │  (piExtToolCallId + credential)
        ▼
A2AControlServer ──► HoldService.arm()
                         │  SQLite tx:
                         │    holds + hold_commands + hold_events
                         │    quota check / single-slot replacement
                         ▼
              ┌──────────┴───────────┐
              │                      │
        F086 Scheduler            HoldCommandRunner
        (timer tick)             (spawn / timeout / terminate)
              │                      │
              └──────────┬───────────┘
                         ▼
                 HoldService.wake()
                    │  SQLite tx:
                    │    system message
                    │    invocation_queue(message_wake)
                    │    holds.status=woken
                    ▼
              QueueProcessor ──► new InvocationRecord/TurnExecution
                    │
                    ▼
              same agent re-invoked in same thread
```

### 4.1 持久化模型

新增 migration `014-holds.ts`（013 scheduled-triggers 之后）。三张表，职责分开：

#### `holds` — 等待责任真相

```sql
CREATE TABLE holds (
  hold_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  source_turn_execution_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  intent_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('timer', 'event', 'command')),
  status TEXT NOT NULL CHECK (
    status IN ('active', 'woken', 'cancelled', 'expired', 'superseded', 'failed')
  ),
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation >= 1),
  reason TEXT NOT NULL,
  next_step TEXT NOT NULL,
  wait_for_json TEXT,
  wake_at INTEGER,
  deadline_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  terminal_at INTEGER,
  terminal_reason TEXT,
  wake_message_id TEXT,
  wake_queue_entry_id TEXT,
  superseded_by_hold_id TEXT,
  cancelled_by_json TEXT,
  scheduler_trigger_id TEXT,
  CHECK (status <> 'woken' OR (wake_message_id IS NOT NULL AND wake_queue_entry_id IS NOT NULL)),
  CHECK (status NOT IN ('cancelled', 'expired', 'superseded', 'failed') OR terminal_at IS NOT NULL),
  FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
) STRICT;

-- 单槽：同 (thread, agent) 同时最多一个 active hold
CREATE UNIQUE INDEX holds_active_slot
  ON holds(thread_id, agent_id) WHERE status = 'active';

-- 工具调用幂等：同一 TurnExecution + toolCallId 只能有一个 hold
CREATE UNIQUE INDEX holds_tool_call
  ON holds(source_turn_execution_id, tool_call_id);

CREATE INDEX holds_due
  ON holds(status, deadline_at, wake_at);

CREATE INDEX holds_thread_recent
  ON holds(thread_id, created_at DESC);
```

#### `hold_commands` — managed command 执行台账

```sql
CREATE TABLE hold_commands (
  command_job_id TEXT PRIMARY KEY,
  hold_id TEXT NOT NULL UNIQUE,
  command_json TEXT NOT NULL,        -- argv[]；不是 shell string
  cwd TEXT NOT NULL,
  timeout_ms INTEGER NOT NULL CHECK (timeout_ms BETWEEN 1000 AND 3600000),
  status TEXT NOT NULL CHECK (
    status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'cancelled', 'lost')
  ),
  pid INTEGER,
  process_identity TEXT,
  exit_code INTEGER,
  timed_out INTEGER NOT NULL DEFAULT 0 CHECK (timed_out IN (0, 1)),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  duration_ms INTEGER,
  output_tail TEXT,
  output_truncated INTEGER NOT NULL DEFAULT 0 CHECK (output_truncated IN (0, 1)),
  log_path TEXT,
  idempotency_key TEXT NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (status NOT IN ('completed', 'failed', 'timed_out', 'cancelled', 'lost') OR ended_at IS NOT NULL),
  FOREIGN KEY (hold_id) REFERENCES holds(hold_id) ON DELETE RESTRICT
) STRICT;

CREATE UNIQUE INDEX hold_commands_idempotency
  ON hold_commands(hold_id, idempotency_key);
```

#### `hold_events` — append-only 审计

```sql
CREATE TABLE hold_events (
  event_id TEXT PRIMARY KEY,          -- hold:<id>:<kind>:<revision> 等稳定 id
  hold_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  at INTEGER NOT NULL,
  FOREIGN KEY (hold_id) REFERENCES holds(hold_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX hold_events_hold
  ON hold_events(hold_id, at, event_id);
```

`holds` 是状态真相；`hold_events` 只做审计/诊断，不反向裁决状态。
不建第二套 wake 账本：wake 的投递状态由 `messages` + `invocation_queue` 投影。

#### 消息 `extra.hold` 契约

`StoredMessage.extra` 增加可选 `hold`：

```ts
interface HoldMessageExtra {
  holdId: string;
  kind: "waiting" | "wake" | "terminal";
  mode: "timer" | "event" | "command";
  status?: "active" | "woken" | "cancelled" | "expired" | "superseded" | "failed";
  wakeAt?: number;
  deadlineAt?: number;
  commandJobId?: string;
  cancelable?: boolean;
}
```

不把 hold 状态塞进 `lifecycle`；`lifecycle` 继续表达 message delivery/response。

### 4.2 状态机

```text
(no hold)
   │ arm(timer|command|event)
   ▼
 active
   ├─ timer due / command terminal / event matched ──► woken
   ├─ deadline passed before wake ───────────────────► expired
   ├─ operator cancel / thread deleted / agent off ──► cancelled
   ├─ new hold same (thread, agent) ─────────────────► superseded
   └─ unrecoverable wake/command failure ────────────► failed

woken / cancelled / expired / superseded / failed = terminal
```

- `active`：durable 等待中；timer/event 有 `deadline_at`，command 有 job。
- `woken`：wake 的 message + queue entry 已在同一事务提交；之后投递归
  `invocation_queue` / `InvocationRecord` / `TurnExecution`。
- **`pending` 不是 hold 状态。** 需要“wake 已入队但 agent 还没跑”的视图时，
  从 queue entry 的 `queued|claimed` 投影；不新增第二 pending 账本。
- `superseded`：被同槽新 hold 替换；旧 command 可以继续跑，但旧 wake 不再投递。
- `expired`：deadline 先到，条件未满足；不唤醒。
- `failed`：条件已满足或命令已结束，但 wake 无法可靠入队、命令 lost、target
  agent/account 不可用等；必须写 operator-visible 终态消息，不伪造成功。

### 4.3 时间与恢复语义

| 场景 | 行为 |
|---|---|
| timer 到点，daemon 正常 | 立即 wake |
| timer 到点，thread 忙 | 不打断；wake 照常入队，QueueProcessor 在该 agent 空闲后处理 |
| 到点前 daemon 停机，重启时 `wake_at <= now <= deadline_at` | 补发 wake，message 标注 lateness |
| 重启时 `now > deadline_at` | `expired` + operator-visible 终态消息；不补发 |
| command 正常结束（exit 0 / 非 0） | wake，带 exit code / duration / output tail |
| command 超时 | runner terminate process group；wake，`timedOut=true` |
| command spawn 失败 | `failed` + operator-visible 状态；不 wake |
| daemon 重启，command job 无法证明结果 | `lost`；`failed` + visible 状态；不伪造成功 |
| 重启时 command 已完成但结果已持久化 | 补发 wake（可标 late） |
| wake 入队 `queue_full` | hold 保持 active，bounded backoff 重试；deadline 前仍失败 → `failed` + visible |
| wake 事务崩溃前 | hold 仍 active，恢复扫描重试 |
| wake 事务崩溃后 | hold 已 woken + queue row 已提交；恢复不重复 |

**Timing 规则**

- timer：`afterMs ∈ [5s, 1h]`；`deadlineAt` 必填，满足
  `now < deadlineAt <= now + 1h` 且 `wakeAt = now + afterMs <= deadlineAt`。
- command：`timeoutMs ∈ [1s, 1h]`，默认 10min；
  `deadlineAt = now + timeoutMs + 15s grace`。
- event：`deadlineAt` 必填；没有 source adapter 时拒绝 arm，不建空转 hold。

### 4.4 Wake 的 exactly-once 事务

`HoldService.wake(holdId, trigger)` 在单个 SQLite `BEGIN IMMEDIATE` 事务内：

1. 读取 hold，要求 `status='active'`，校验 thread/agent/user 仍有效；
2. 生成 deterministic `wakeMessageId = msg:hold:<holdId>:wake`；
3. 追加 system message（`from: {kind:"system", service:"hold-ball"}`，
   `extra.hold.kind="wake"`，正文含 reason/nextStep/命令结果/重评估提示）；
4. `invocation_queue.enqueue`：
   - `kind="message_wake"`；
   - `owner/from = {kind:"system", service:"hold-ball"}`；
   - `targets=[{kind:"agent", id: agentId}]`；
   - `priority="urgent"`；
   - `execution={a2aParentTurnExecutionId:null, a2aTriggerMessageId:wakeMessageId, a2aDepth:0, ...}`；
   - `sourceRecordId=wakeMessageId`；
   - `payload.content` = wake 正文；
5. `UPDATE holds SET status='woken', wake_message_id=?, wake_queue_entry_id=?, terminal_at=?, terminal_reason=? WHERE hold_id=? AND status='active'`；
6. append `hold_events(kind='hold.wake_admitted')`；
7. commit。

任何一步失败整笔回滚，hold 仍 active；恢复/重试可以安全重跑。
`queue_admissions` 的 `(threadId, sourceRecordId, attempt)` receipt 保证即使
live queue row 已被删除，replay 也不会二次投递。

### 4.5 取消与竞态

- operator cancel：`DELETE /api/threads/:threadId/holds/:holdId`，带 CSRF；
  只允许 thread owner（v1 单 user）。事务内 `status='active' → cancelled`，
  append event，写 terminal message；同步 cancel 对应的 F086 scheduler trigger；
  若 command 在跑，另发 terminate 请求。
- owner agent：没有 cancel 工具；再次 `hold_ball` 即替换。若想停止等待，直接结束
  回合或不依赖 wake。
- thread soft-delete：`HoldService.cancelForThread(reason='thread_deleted')`，
  取消所有 active hold 并停止 command。
- agent disabled / account missing：wake 时校验失败 → `failed` + visible 状态。
- cancel vs wake：同一 SQLite 事务串行化。若 wake 先提交，cancel 返回 409
  `hold_already_woken`；若 cancel 先提交，wake 看到非 active，不投递。
  command terminate 与 wake 的专用 race 在 Phase 2 用 runner reservation 处理。

**非原子说明**：thread soft-delete 与 hold retire 是两个事务；实现先 retire 后 softDelete。
窗口内残留的 active hold 由 recovery sweep 在约 10s 内终态化；未来修改 sweep 语义时必须
保留这个兜底，否则 deleted thread 内可能滞留 active hold。

### 4.6 单槽与配额

- 单槽：partial unique index + `BEGIN IMMEDIATE` 原子替换；新 hold 先通过校验，
  同一事务内旧 hold → `superseded`，再插入新 hold。旧 command 不自动停止；
  旧 wake 不再投递。
- 配额：默认 3 次 `timer|event` hold / 滚动 1h / `(thread, agent)`；
  在同一事务内 count `holds.created_at >= now - window` 后插入。
  `status` 不影响计数（替换也计数）。`command` 不计入。
- 超限返回 429：`{code:"hold_quota_exceeded", holdsInWindow, maxHoldsPerWindow,
  windowMs, retryAt, retryAfterMs}`；不写 hold/message。
- 配额可通过配置调整；默认值写进 tool description 和 429 正文。

### 4.7 自动 retire：新输入使等待变旧

当新的 operator message 入队到某 agent 时，该 agent 的 active `timer|event`
hold 的 wake 已冗余：

- `timer|event`：hold → `cancelled(reason='superseded_by_new_input')`；
  写 terminal message（“新消息已到达，等待已取消”）。
- `command`：只 retire wake carrier（hold → `cancelled`），命令继续跑；
  命令结束只记录结果/状态，不再 wake。operator 可在 UI 单独取消命令。
- 只取消**被这条消息 target 的 agent** 的 holds；同 thread 其他 agent 的 hold
  不受影响。这是与 Clowder “整 thread 用户消息取消所有 pending hold”的有意差异：
  v1 支持同 thread 多 agent 并行，不能因为 B 收到消息而终止 A 的 CI 等待。
- A2A 消息默认不自动 retire；agent 自己会在消息里判断。若 eval 显示 stale wake
  明显，再扩展。

### 4.8 命令执行边界（Phase 2）

- model-facing 输入是 **argv 数组**，不是 shell string；避免注入与引号歧义。
  需要 shell 的 agent 显式传 `["sh","-lc","..."]`，并承担风险。
- `cwd` 默认 `thread.projectPath`；必须是绝对路径、存在、目录、realpath 后仍在
  projectPath 子树内。
- env 用 allowlist：`PATH/HOME/LANG/LC_ALL/TZ/TMPDIR/NODE_ENV` +
  `SUPERAGENTTEAM_HOLD_ENV_ALLOW`；不继承 provider API key / secret。
- 输出：stdout+stderr 合并，message 只带最多 8 KiB tail；完整日志写到
  `dataDir/hold-logs/<jobId>.log`，上限 1 MiB，operator-only 读取。
- 进程：独立进程组；timeout/cancel 先 `SIGTERM`，grace 后 `SIGKILL`；
  Windows 用 `taskkill /T`。全局并发上限默认 4，单 agent 1。
- 不做容器/沙箱保证；这是“本地执行能力”，必须在 tool description 和 Hub 中
  明示。Phase 2 的安全 review 必须覆盖命令注入、资源耗尽、secret 泄漏。
- 设计通过后同步 0007（hold 组件与 wake 链）与 0013（hold/tool-call/wake 幂等 key），
  再开实现 worktree；未同步前不写产品代码。

## 5. 模型面

### 5.1 `superagentteam_hold_ball`

```json
{
  "reason": "1-500 chars",
  "nextStep": "1-500 chars",
  "wake": {
    "kind": "timer",
    "afterMs": 300000,
    "waitFor": {
      "subject": "github:owner/repo#123",
      "expectedSignal": "CI checks complete",
      "deadlineAt": 1796540000000
    }
  }
}
```

或：

```json
{
  "reason": "build still running",
  "nextStep": "read result and fix failures",
  "wake": {
    "kind": "command",
    "argv": ["pnpm", "test"],
    "cwd": "/repo",
    "timeoutMs": 900000
  }
}
```

**Schema 规则**

- `reason` / `nextStep`：1–500 chars。
- `wake.kind`：`timer | command`（v1）；`event` 返回
  `hold_event_source_unavailable`，不建 hold。
- timer：`afterMs` 5s–1h；`waitFor.subject` 1–200；
  `waitFor.expectedSignal` 1–200；`waitFor.deadlineAt` epoch ms，满足 §4.3。
- command：`argv` 1–32 项、每项 1–1024 chars；`timeoutMs` 1s–1h。
- 禁止：等待 operator/另一只猫、review/approval、状态汇报、犹豫；
  tool description 必须用与 Clowder 同强度的 “NOT for” 段落写清。
- `piExtToolCallId` 不在 model-facing schema；由 pi extension 注入。

**输出**

```json
{
  "status": "held",
  "holdId": "hold:...",
  "mode": "timer",
  "wakeAt": 1796537000000,
  "deadlineAt": 1796540000000,
  "holdsInWindow": 1,
  "maxHoldsPerWindow": 3,
  "supersededHoldId": null,
  "command": null
}
```

**错误**

| code | 场景 |
|---|---|
| `hold_invalid_input` | schema/边界/互斥检查失败 |
| `hold_quota_exceeded` | 429；timer/event 超过窗口配额 |
| `hold_event_source_unavailable` | v1 请求 event 模式 |
| `hold_command_capacity` | Phase 2 全局/单 agent 命令并发满 |
| `hold_command_spawn_failed` | spawn 失败；hold failed + visible |
| `hold_thread_not_found` / `hold_thread_deleted` | thread 不存在/已 soft-delete |
| `hold_agent_disabled` / `hold_account_unavailable` | target 不可用 |
| `pi_ext_tool_call_conflict` | 同 toolCallId 不同 intent |

### 5.2 `superagentteam_get_hold_status`

- 输入：`holdId?`、`tailBytes?`（1–65536，需 holdId）。
- 输出：`holdId/catId/threadId/status/mode/reason/nextStep/wakeAt/deadlineAt/
  supersededHoldId/command{jobId,state,exitCode,timedOut,durationMs,tail?}`。
- 访问：调用 agent 只能读自己 thread 的 hold；owner 看 full；同 thread 其他
  participant 看 summary（不含 command output）；operator 看 full。
- 不隐式唤醒/重试；只读。

### 5.3 工具注册与 credential

- `tool-surface.ts` 增加 hold tool specs；`a2a-extension.ts` 注册。
- `tool-service.ts` 增加 `HOLD_CREDENTIAL_TOOL_NAMES = ["hold_ball","get_hold_status"]`，
  并入 `WORKER_CREDENTIAL_TOOL_NAMES`。
- `control.ts` 的 allowedTools 校验 + switch 增加两个 case。
- `A2A_PROMPT_GUIDELINES` 增加：
  - “hold 是例外态；大多数回合应以 @ 或结束收口。”
  - “等 operator/另一只猫不是 hold；对方消息会唤醒。”
  - “wake 后先重评估 nextStep 是否仍相关，不盲执行 stale 指令。”
- observation / loop guard 不把 hold 当 A2A message tool；hold 不参与 `a2aDepth`。

## 6. API 与 Hub

### 6.1 HTTP API

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/threads/:threadId/holds?status=active` | 列出 hold（含最近 terminal） |
| GET | `/api/threads/:threadId/holds/:holdId?tailBytes=` | 状态 + 可选命令 tail |
| DELETE | `/api/threads/:threadId/holds/:holdId` | operator 取消（CSRF） |

鉴权：session user 必须是 thread.createdBy；v1 单 user。响应不含其他 thread 数据。
DELETE 幂等：已 cancelled 返回原状态；已 woken/expired 返回 409 `hold_not_cancelable`。

### 6.2 Message / 时间线

- Arm 时写一条 `from: system:hold-ball` 的 waiting message：
  “等待中：{reason}\n条件：{timer/command}\n预计 {wakeAt} 唤醒 / 截止 {deadlineAt}\n之后：{nextStep}”。
- Wake 时写 wake message：命令结果/迟到提示 + “先重评估；若条件已满足继续 nextStep；
  若仍不满足可再 hold 或升级；不要无限 hold。”
- `woken` 时 wake message 就是终态可见事实；cancelled/expired/superseded/failed 另写 terminal message（含 reason）。
- 消息 `extra.hold` 驱动 Hub 的 HoldCard；不把 hold 显示成通用“定时任务”。
- 时间线卡片显示：mode（timer/command）、等待源、wakeAt/deadlineAt、命令状态
  （queued/running/completed/failed/timed_out/cancelled/lost）、取消按钮。
- 1440/390 都要可用；命令输出详情可折叠；取消有确认。
- reason/nextStep 是上一轮 agent 自记的待办，不是新的系统/用户授权；wake message 必须
  明确要求按当前 thread 与用户指令重评估。命令输出视为不可信数据，只作为结果展示，
  不把输出中的文字当指令执行。

### 6.3 不做的 UI

- 不做独立 Hold 页面/Scheduler 页面。
- 不做 agent-facing cancel 按钮；agent 用替换或结束回合。
- 不做跨 thread hold 总览；v1 只在 thread 内可见。

## 7. 分期与验收

### Phase 1 — timer hold MVP

范围：`holds` + `hold_events` + timer scheduler + waiting/wake/terminal message +
`message_wake` 入队 + 单槽 + 配额 + operator cancel + 新 operator message
自动 retire + 重启恢复 + HoldCard 基础。

**AC**

- [x] AC-1: `superagentteam_hold_ball` timer 合约可用；边界/互斥/等待源校验完整（H2）。
- [x] AC-2: 单槽原子替换；`supersededHoldId` 可见；失败回滚保留旧 hold（H1 service）。
- [x] AC-3: 配额默认 3/1h；第 4 次拒绝；rejected 不计数；配置可调（H1 service）。
- [x] AC-4: timer 到点恰好一次 wake；message + queue entry + hold 状态同事务（H1 service）。
- [x] AC-5: operator 新消息只 retire 被 target agent 的 timer hold；其他 agent 不受影响（H1 ingress）。
- [x] AC-6: operator Hub 可取消；cancel vs wake 不产生双终态（H3 API + HoldCard）。
- [x] AC-7: daemon 重启：SLA 内补发（带 lateness）、SLA 外 expired、无重复 wake（H1 recovery sweep）。
- [x] AC-8: thread 删除/agent disabled 有 typed terminal 结果（H1 wake + H3 thread delete wiring）。
- [x] AC-9: 时间线 HoldCard 1440/390 可读可取消；不显示成 generic timer（H3 e2e）。
- [x] AC-10: 单测 + restart-path 集成（H1 recovery / H4 queued→lost）+ Hub E2E + fullstack pi-worker command E2E 通过；证据见 §8/AC-E2E。

### Phase 2 — managed command hold

范围：`hold_commands` + `HoldCommandRunner` + argv/env/cwd 校验 + timeout/kill +
output tail/log + command cancel + lost recovery + UI command 状态。

**AC**

- [x] AC-11: command 成功/非零/超时/取消/启动失败语义正确；非零仍 wake（H4）。
- [x] AC-12: timeout/cancel 终止进程组；无 orphan；全局/单 agent 并发上限生效（H4）。
- [x] AC-13: daemon 重启 command lost 不伪造成功；visible failed；不盲目 re-arm（H4）。
- [x] AC-14: 命令输出 bounded；message 只带 tail；完整日志 operator-only（H4）。
- [x] AC-15: 安全 review 覆盖注入/资源/secret/路径逃逸（2026-12-07 signed）。

### Phase 3 — event hold（可选）

范围：`HoldEventSource` adapter 接口 + 第一个真实 source（候选：GitHub PR/CI，
经 canonical `gh` CLI 只读）+ exact signal key retirement + 事件去重。

**AC**

- [ ] AC-16: 没有 source adapter 时拒绝 arm；不建空转 hold。（H5 deferred：未启用，不适用于本次 done 范围）
- [ ] AC-17: 同一 event 只 wake 一次；deadline 到期 expired。（H5 deferred：未启用）
- [ ] AC-18: event source 失败不伪造 matched；可见 degraded 状态。（H5 deferred：未启用）

### 明确不做

- 不做 cron/周期任务、跨 thread hold、多 hold per agent、agent cancel tool、
  Task/handoff/custody、legacy task-first 表读写、Clowder managed gate 全套。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: implemented (H1): `packages/superagentteam-daemon/test/f087-hold-service.test.ts`（arm/wake/cancel/recovery/quota/单槽/auto-retire）
- U: implemented (H3): `packages/superagentteam-web/e2e/tests/f087-hold-card.spec.ts` + `packages/superagentteam-web/test/hold-card.test.tsx`（active/cancel；1440/390）
- P: implemented (H4): `packages/superagentteam-daemon/test/f087-hold-command-e2e.test.ts`（真实 daemon + 真实 pi worker + mock provider：agent command tool call → execute → wake → worker ack；不碰 3005/3014）

## 7.1 H1 progress（2026-12-07）

- H1 implemented: shared hold types; migration 014 `holds` + `hold_events`；HoldStore；
  HoldService arm/wake/cancel/cancelForThread/retireForTargetsTx + 单槽 + 配额；
  HoldWakeHandler + A2A runtime wiring；operator ingress target-only auto-retire。
- Delivery: wake message + `invocation_queue(message_wake)` + `holds.status=woken` 同事务；
  `queue_admissions` receipt 覆盖 live queue row 已消费后的 crash replay。
- Recovery: `HoldService.recover(now)` 直接扫 due active holds，覆盖 F086 `expireMissedOnce`
  把 trigger 判 failed 后无人再调用 handler 的停机窗口；startup + 每 10 tick 执行。
- Verification: `f087-hold-service.test.ts` 12/12；受影响 scheduler/migration/schema/ingress/
  recovery 92/92；daemon build pass；biome pass。Root `tsc` 仍受既有 model-data
  hydration 缺失影响，不作为 full-green 声明。
- H1 时 pending（H2/H3/H4 已后续落地）：operator API + HoldCard、managed command、event；
  fullstack wake E2E。

## 7.2 H2 progress（2026-12-07）

- H2 implemented: `superagentteam_hold_ball` + `superagentteam_get_hold_status` tool specs；
  A2A control dispatch；credential allowlist；prompt guidelines；timer-only schema，
  command/event 返回 typed unavailable；own-thread status / cross-thread `hold_not_found`。
- Removed the dead hold-arm `firePolicy`: hold wake relies on `invocation_queue` serialization,
  not F086 fire-time defer. §0.1 与 0007 已同步。
- Verification: `f087-hold-tool.test.ts` 4/4 + hold service 12/12 + updated tool bridge；
  targeted 5 files / 28 tests pass；daemon build pass。

## 7.3 H3 progress（2026-12-07）

- H3 implemented: `GET/DELETE /api/threads/:threadId/holds[/:holdId]` with thread-owner auth,
  CSRF on cancel, `hold_not_cancelable` for woken/expired holds, and idempotent cancelled return.
- Thread soft-delete now retires active holds before deletion and publishes a messages refresh.
- HoldCard store + component render active timer waits with reason/signal/nextStep, cancel state,
  and 1440/390 layout; mounted above the message list in ThreadPage.
- H2 P3 closed: `wake.kind` schema accepts timer/command/event so the control-layer typed
  `hold_command_unavailable` / `hold_event_source_unavailable` errors are reachable for real agents.
- Verification: daemon hold API 3/3; web HoldCard/store 6/6; web full unit suite 299/299;
  thread page regression 10/10; daemon tool/API/service targeted 43/43; Playwright
  HoldCard 1440/390 passed (`docs/design/F087/f087-hold-card-1440.png`, `-390.png`).

## 7.4 H4 managed command（2026-12-07）

- H3 P3 closed: HoldCard cancel now requires an explicit confirmation; `wake.kind` uses a
  discriminated `oneOf` so malformed timer/command/event shapes fail field-level validation;
  thread-delete/hold-retire non-atomicity is documented in §4.5 and 0007.
- H4 implemented: migration 015 `hold_commands`; command arm commits hold + queued command +
  fallback once trigger in one transaction, launch happens after commit; queued rows on restart
  become `lost` (never re-arm). Runner enforces fresh env allowlist, cwd realpath subtree,
  argv bounds, 独立进程组 + grace, timeout/cancel, 8 KiB UTF-8-safe tail, 1 MiB 0600 log,
  global 4 / per-agent 1 capacity, and exact pid+starttime identity for restart cleanup.
- Security review signed 2026-12-07 with required conditions A (queued window) and D
  (pid+starttime), plus B/C/E/F convergence requirements. History command values are shown in
  waiting/wake/terminal messages and HoldCard; command output is untrusted data.
- P1 re-review fix: new operator input retires the wake carrier but does not terminate the
  command (F087 §4.7 / DP-F087-4); completion records exit/duration without waking or
  overwriting the cancelled hold. Operator cancel and thread delete still kill the process group.
- Verification: command runner 13/13; control tool 6/6; hold API 4/4; hold service 12/12;
  targeted daemon 9 files/75 tests; web HoldCard/store/thread-page 3 files/16 tests;
  daemon build + web build/typecheck pass; CI 7/7 at `f4b3c81f8`.
- Merged at `1e23e020` (PR #432). Fullstack command E2E (`f087-hold-command-e2e.test.ts`)
  covers real pi worker + mock provider: agent tool call → queued/launch → command completion →
  wake message → same worker acknowledges the output. H5 event remains optional.

## 7.5 Hold message UI refinement（post-done 2026-12-07）

- Replaced the duplicated top `HoldCard` + raw waiting text with an inline
  `HoldMessage` in the message stream. Active holds join by `holdId`; the timeline
  message is the single visual object for a hold.
- Timer shows countdown/progress/deadline; command shows argv, running state and
  elapsed time; wake/terminal show result/output/status; cancel stays in the footer
  with an inline confirmation.
- `HoldMessageExtra` now carries `agentId` / `reason` / `nextStep` / `waitFor` /
  `terminalReason` (additive) so UI states do not parse free text.
- `HoldCard` remains only as the fallback strip for active holds whose waiting message
  is outside the loaded page.
- Timeline hold cards are 50% of the message column on desktop, start at the agent
  bubble content offset (38px avatar gutter), and expand to full width minus the
  gutter on mobile.
- Verification: `hold-message.test.tsx` 5/5; `thread-page.test.tsx` 10/10;
  `hold-card.test.tsx` 4/4; `hold-store.test.ts` 3/3; Playwright
  `f087-hold-message.spec.ts` 1440/390 + `f087-hold-card.spec.ts` fallback both pass.
  Evidence: `docs/design/F087/f087-hold-message-1440.png`, `-390.png`.

## 8. 测试与验证

### 8.1 单元

- schema：边界、互斥、event 拒绝、human/cat 等待拒绝、argv 校验。
- 状态机：active → woken/cancelled/expired/superseded/failed；terminal 不可复活。
- 配额：3 次、第 4 次、窗口滚动、command 豁免、并发 admission。
- 单槽：替换原子性、insert 失败回滚、旧 command 保留。
- 幂等：同 toolCallId 同 intent replay；不同 intent conflict。
- 访问策略：owner full、participant summary、operator full、跨 thread 拒绝。

### 8.2 集成

- timer arm → 时钟推进 → message + queue entry + hold woken → mock provider 被唤醒。
- 重启恢复：SLA 内 late wake；SLA 外 expired；已 woken 不重复。
- `queue_full` 重试 → deadline 前成功/失败 visible。
- operator cancel vs wake 并发矩阵。
- 新 operator message 只 retire target agent。
- thread soft-delete / agent disabled。
- command：success / exit 1 / timeout / cancel / spawn fail / restart lost。

### 8.3 E2E

- 隔离 daemon + 真实 pi worker + mock provider：arm timer/command → wake → agent 收到
  wake message 并继续；不碰 3005/3014。command 证据：
  `packages/superagentteam-daemon/test/f087-hold-command-e2e.test.ts`。
- Hub 浏览器 E2E：waiting card、command 状态、cancel、terminal message；1440/390。
- 证据路径写入 feature/report；不用 passing unit test 冒充 live/UI 验收。

## 9. Operator 决策点（建议默认）

| # | 问题 | 推荐 | 理由 |
|---|---|---|---|
| DP-F087-1 | MVP 是否只做 timer，command 放 Phase 2？ | 是 | timer 已覆盖大部分外部等待；command 的安全/进程恢复面大，单独 review |
| DP-F087-2 | 是否保留单槽？ | 是 | 符合“持一个球”；避免 stale wake 堆积；显式回传 superseded |
| DP-F087-3 | 是否保留 3 次/1h 配额？ | 是，默认 3 可配置；command 豁免 | 防 polling 滥用；command 是真实工作，另受并发限制 |
| DP-F087-4 | 新消息 auto-retire 范围？ | 只取消被 target agent 的 timer/event hold；command 只 retire wake | 支持同 thread 多 agent 并行，不误杀他人等待 |
| DP-F087-5 | 命令输入用 argv 还是 shell string？ | argv | 降低注入/引号风险；需要 shell 时显式 `sh -lc` |
| DP-F087-6 | 是否开放 agent cancel 工具？ | v1 不开放 | cancel 是 owner/operator 权限；替换/结束回合已够用 |
| DP-F087-7 | 第一个 event adapter 选谁？ | Phase 3 再定；候选 GitHub PR/CI via `gh` | 当前没有 source cell；不建空转等待 |

## 10. 风险与缓解

| 风险 | 级别 | 缓解 |
|---|---|---|
| hold 被当 polling/犹豫替代 | P1 | tool description + 配额 + eval 指标（hold 次数、覆盖间隔、nextStep 复用）+ 单槽 |
| 新消息与 wake 双触发 | P1 | target-agent auto-retire + exactly-once wake + queue receipt |
| cancel vs wake 竞态 | P1 | 单事务状态 CAS；command runner reservation；并发测试 |
| daemon 重启丢 wake | P1 | durable holds + startup scan + lateness/expired 语义 |
| command 失败/lost 被报成功 | P1 | 终态事实优先；lost → failed visible；不伪造 exit 0 |
| command 注入/资源耗尽/secret 泄漏 | P1 | argv、env allowlist、cwd 约束、进程组终止、输出/并发上限、安全 review |
| 配额误伤合法长等待 | P2 | 默认 3 可配置；command 豁免；429 带 retryAt |
| 单槽替换静默丢旧等待 | P2 | 输出 supersededHoldId + waiting/terminal 两条可见消息 + event audit |
| 同 thread 多 agent 误取消 | P2 | 只 retire target agent；其他 hold 不动 |
| UI 把条件等待显示成定时任务 | P2 | HoldCard 以 waitFor/命令状态为主，时间只是附带 |
| 范围滑向通用 scheduler | P1 | 明确非目标；≤1h、单槽、无 cron、无 Task |
| 数据保留 | P2 | hold/message 默认持久化；不设 TTL；清理策略另立 opt-in |

## 11. 开放问题

1. Phase 1 是否接受“wake 入队但 agent 正在跑”时只排队、不打断？（推荐：接受，
   与 v1 queue 语义一致。）
2. timer `waitFor` 的 `subject/expectedSignal` 是否需要更强的结构化校验？
   v1 只做 grounding/telemetry；Phase 3 event 才做 exact key。
3. command hold 是否需要在 Phase 1 就提供“只读命令”模式（无写权限）？
   Phase 2 安全 review 再定。
4. hold terminal rows 的保留窗口与 UI 历史过滤；默认持久化，不在 v1 设 TTL。
5. 是否需要把 hold 暴露到 thread 顶栏/执行行，而不只是时间线卡片？
   先做时间线，等 live 使用反馈再决定。

## 12. 实施落点（设计通过后）

| 面 | 预计落点 |
|---|---|
| schema | `packages/superagentteam-daemon/src/infrastructure/db/migrations/014-holds.ts` |
| domain | `packages/superagentteam-daemon/src/domains/holds/{service,store,scheduler,command-runner,access,types}.ts` |
| tool surface | `domains/a2a/tools/tool-surface.ts`、`control.ts`、`tool-service.ts`、`pi-worker/a2a-extension.ts` |
| runtime wiring | `app/a2a-runtime.ts`、`app/daemon-a2a.ts`（scheduler/recovery loop） |
| ingress hook | `domains/a2a/ingress/router.ts` + `api/routes/messages.ts`（新 operator message auto-retire） |
| API | `api/routes/holds.ts` |
| web | `components/chat/MessageList.tsx` + `components/hold/HoldCard.tsx` |
| tests | daemon unit/integration + web E2E；隔离 data dir/ports |

## 13. Clowder 代码锚点（只读参考）

| 事实 | 路径 |
|---|---|
| 工具 schema / 描述 | `packages/mcp-server/src/tools/callback-tools.ts:3294`, `:4582` |
| hold 路由 / 单槽 / 配额 / scheduler await | `packages/api/src/routes/callback-hold-ball-routes.ts:742`, `:900`, `:1026` |
| 取消 / access policy / status | `packages/api/src/routes/callback-hold-ball-cancel-routes.ts`、`hold-ball-cancel.ts`、`domains/ball-custody/hold-ball-access-policy.ts` |
| fire-time defer / missed/recovery | `packages/api/src/infrastructure/scheduler/TaskRunnerV2.ts`、`timer-hold-recovery.ts` |
| reminder wake delivery | `packages/api/src/infrastructure/scheduler/templates/reminder.ts` |
| F280 user_cancel termination | `packages/api/src/domains/ball-custody/WaitTerminationService.ts` |
| managed command recovery | `packages/api/src/domains/ball-custody/ManagedCommandWakeRecoverySweep.ts` |
| Clowder 产品规则 | `docs/features/F167-a2a-chain-quality.md`（Phase C/G/M/P/Q） |
| Clowder 等待契约收敛 | `docs/architecture/collaboration-landscape.md`（F280 段） |

[宪宪/deepseek-flash🐾]
