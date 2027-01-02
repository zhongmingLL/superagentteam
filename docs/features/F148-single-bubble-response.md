---
feature_ids: [superagentteam/F148]
related_features: [superagentteam/F018, superagentteam/F031, superagentteam/F056, superagentteam/F115]
topics: [response, rich-block, chat-ux, streaming, publish-image]
doc_kind: spec
status: implemented
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
created: 2027-01-02
source_decision: "operator 2027-01-02（四期 thread 反馈）：architect 首次回复被拆成多个气泡、最终回答只在轨迹里看到；应像 Clowder 一样一个气泡包含最终回答 + 拍板 rich block 选项 + 前端设计截图 rich block。"
---

# F148: 响应单气泡 — 正文跨 assistant 消息累积 + publish_image 挂当前响应 rich block

> **Status: implemented — PR #694 merged `7a153fe40`（reviewed exact HEAD `0f5a90c04`，砚砚 approve，P1/P2 零，3 条 P3 放行）；PR CI run `53251797290` 7/7 绿、post-merge CI run `53252282786` success；runtime 部署 `7a153fe40`（boot 387，health ready）。**

## Why

- operator 2027-01-02 反馈（SuperFinaceTeam 四期 thread `thread:8ae8d063242cd0e72e4d950fb35b461e`）：architect kickoff 回复被拆成 7 个气泡——1 条响应消息（短文本「两个拍板卡片已附上…」+ 2 张 interactive 拍板卡）+ 6 条 `publish_image` 独立图片消息；真正的「最终回答」（`## F021 设计稿已就绪…` 汇总，轨迹里可见）没有进入聊天消息正文。
- 根因 ①（正文丢失）：`ResponseEventSink.handleMessageEnd` 每收到一条 assistant `message_end` 就 `finalContent = texts.join("\n\n")` **覆盖**；pi 在多步 tool loop 里每条 assistant 消息都会发 `message_end` → 最终正文只剩最后一条 assistant 短文本，前面所有 assistant 文本段被丢。原架构假设每 turn 一次 `message_end`（0007 §3.6.1「使用最终值覆盖」）；Clowder 的语义是 `textParts` 跨 turn **append**、段间 `\n\n`（codex-event-transform `hadPriorTextTurn`）。
- 根因 ②（多气泡）：`superagentteam_publish_image`（F115）每张图 `messages.append` 一条独立消息 → 6 张截图 6 个气泡；Clowder 的 rich block 挂在当前响应消息上（`create_rich_block` → draft → 随响应落成 `extra.rich.blocks`），一次回复一个气泡。
- operator 期望（Clowder 对齐）：一次回复 = **一个气泡**，包含最终回答正文 + 拍板 interactive rich block + 截图 media_gallery rich block。

## What

1. **正文跨 assistant 消息累积**（`domains/streaming/sink.ts`）：
   - `finalContent: string | null` 覆盖语义 → `finalTexts: string[]` 累积语义：每条 assistant `message_end` 的文本 join `"\n\n"` 后 push；`flush()` / `summary()` 用 `finalTexts.join("\n\n")`（无 message_end 回退 delta 累积 `this.text`）。
   - 流式 `text_delta` 事件不变；单条 assistant 消息的 turn 结果与旧行为一致。
2. **`publish_image` 挂当前响应**（`domains/media/publish-image.ts`、`tool-service.ts`、`app/a2a-runtime.ts`）：
   - 不再 `messages.append` 独立消息；改为把 `media_gallery` rich block `upsertRichBlock` 到当前 turn 的 response draft（与 `create_rich_block` 同一挂载通道）→ settlement 时随响应消息落成 `extra.rich.blocks`（同一气泡）。
   - block id 确定性：`img:${digest}`（`sha256(turnExecutionId:toolCallId)` 前 24 hex）；重放同一 tool call 命中既有 block（读回 attachment meta）→ `replayed: true`，不重复存 attachment。
   - 返回 `messageId` = `resp:${turnExecutionId}`（当前响应消息 id）；attachment / url / path / alt / title 不变。
   - `A2AToolServiceDeps` 增 `drafts`（`ResponseDraftStore`）；无 draft（turn 已结算）→ 明确报错 `invalid_input`。
   - artifacts 投影不变：`collectThreadArtifacts` 扫每条消息 `extra.rich.blocks` → 响应消息上的 media_gallery 照常投影 image artifact。
3. **指引与文案**：`superagentteam_publish_image` 的 guideline + tool description 改为「挂到当前响应（同一气泡），不是独立消息」；`superagentteam-workspace-navigator` skill 措辞同步。
4. **文档**：`docs/architecture/0007-a2a-runtime-chain.md` §3.6.1 `message_end` 语义改为累积；`docs/features/F115-publish-image.md` 加 F148 变更注记。

## Acceptance Criteria

- [ ] AC-1：多 assistant 消息 turn（text+tool_call → tool_result → text）的响应正文 = 各 assistant 文本段按序 join `"\n\n"`（不再只剩最后一段）。
- [ ] AC-2：`publish_image` 成功时不再新增独立消息；media_gallery block 进入当前响应 draft 的 richBlocks；settlement 后出现在响应消息 `extra.rich.blocks`。
- [ ] AC-3：artifact 投影仍从响应消息的 media_gallery 得到 image artifact。
- [ ] AC-4：幂等：同 tool call 重放返回 `replayed: true` 且不重复存 attachment / block；不同 tool call 追加新 block（≤20 上限）。
- [ ] AC-5：`superagentteam_publish_image` guideline / description 与 skill 措辞更新；`check:sop-doc-sync` / `check:prompt-assets` 绿。
- [ ] AC-6：daemon 定向测试（f018-r2b-worker-stream / f115-publish-image / f031）全绿 + `npm run check` + `build:offline`。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/f018-r2b-worker-stream.test.ts` + `packages/superagentteam-daemon/test/f115-publish-image.test.ts`
- U: n/a — 复用既有 MessageList `RichBlocks` 渲染（不改 UI）
- P: n/a — 无外部 provider 调用；live 复验靠后续 agent turn

## Dependencies

- F031 rich block producer（draft richBlocks 通道）；F018 response draft / settlement；F115 publish_image（契约变更）；F056 interactive rich block（同一响应消息的既有消费方）。

## Risk

- 行为面：响应正文变长（包含中间叙述，Clowder 同语义）；旧测试「单 message_end 覆盖」断言需改（单段 turn 结果不变）。
- 契约面：`publish_image` 返回 `messageId` 语义变为响应消息 id（`resp:<turnExecutionId>`）；`PublishedImageExtra` 写路径移除（类型/读兼容保留）。
- 上限：响应 rich blocks 共 20 个上限（F031）；超限 → `invalid_input`。
- 数据面 / 安全面 / 不可逆：无。

## Open Questions

- 无。
