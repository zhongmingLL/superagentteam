# Close Gate Report — CloseGateReport Schema

> 用途：feature close 时把“AC 全打勾 = done”升级为结构化对账。`feat-lifecycle`
> completion 与 `quality-gate` 共用这份语义；`quality-gate` 只做完成前自检，
> close 的处置由 `feat-lifecycle` 负责。

## 目的

每个 Feature close 时输出一份 CloseGateReport，逐条列明 AC 的证据与处置；缺报告
或把未完成包装成“后续”都不能 close。

## Schema

```yaml
close_gate_report:
  feature_id: Fxxx
  spec_path: docs/features/Fxxx-slug.md
  head_sha: <close 时的完整 HEAD SHA>
  report_date: YYYY-MM-DD

  ac_matrix:
    - ac_id: AC-1
      status: met            # met | unmet | deleted | operator_signoff
      evidence:
        - kind: commit       # commit | test | screenshot | pr | doc | message
          ref: "<sha / path / PR / message id>"
          description: "<这条证据支持什么>"
      resolution: null       # met 时为 null

    - ac_id: AC-2
      status: operator_signoff
      evidence:
        - kind: message
          ref: "<operator 消息 / PR comment id>"
      resolution:
        kind: operator_signoff   # immediate | delete | operator_signoff
        reason: "<为什么接受降级 / 删除>"
        operator_signoff:
          proposal_ref: "<列出 tradeoff 与 AC 范围的提案 ref>"
          operator_ref: "<operator 明确表态的 ref>"
          operator_quote: "<原话>"
          accepted_scope: [AC-2]

    - ac_id: AC-3
      status: deleted
      evidence: []
      resolution:
        kind: delete
        reason: "<经判断不属于已接受需求，写清依据>"
```

## Status 枚举

| Status | 含义 | 要求 |
|---|---|---|
| `met` | AC 已达成 | 至少一条证据（commit / test / screenshot / PR / doc / message） |
| `unmet` | AC 未达成 | 必须当场处置，见 Resolution |
| `deleted` | AC 已删除 | `resolution.kind = delete`，reason 必填 |
| `operator_signoff` | operator 明确接受降级 | `resolution.kind = operator_signoff`，四件套必填 |

## Resolution（unmet AC 三选一）

| Kind | 含义 | 要求 |
|---|---|---|
| `immediate` | 当前 session 内做完 | 做完后把 status 改为 `met` 并补证据 |
| `delete` | 删除 AC | reason 必填，说明为什么不属于已接受需求；缩减已接受范围需相应授权 |
| `operator_signoff` | operator 明确同意降级 | 四件套：`proposal_ref` + `operator_ref` + `operator_quote` + `accepted_scope` |

**没有第四选项。** `follow-up` / `deferred` / `next phase` / `later` / `P2` / `stub` /
`TD` / `后续` / `下次一定` / `回头` / `next PR` 等不是合法处置。关键词本身只作
语义检查线索；硬门看结构化状态：仍有 `unmet`、`met` 缺证据、`deleted` 缺
delete+reason、`operator_signoff` 缺四件套时阻塞。

## operator signoff 机制

1. 作者先提出 tradeoff、影响范围与拟处置的 AC；
2. operator 明确表态（例如“ok / 同意 / 接受降级”）；
3. 作者记录可追溯的 `proposal_ref`、`operator_ref`、原话与 `accepted_scope`；
4. 单独一句“ok”找不到前置 proposal 时，不能当降级证据。

## 愿景守护检查项

1. CloseGateReport 是否存在；缺矩阵 → blocked。
2. 每个 unmet AC 是否已三选一处置，且证据可追溯。
3. `operator_signoff` 四件套是否完整；不能用自由文本“都做了”代替。
4. 状态标签是否如实区分 `implemented` / `verified locally` / `merged` / `live` /
   `accepted`；没有达到 accepted 不能用 merged 代替。
5. **契约漂移检查**：本 PR 改了契约（id 公式、字段语义、fallback 策略等）时，
   是否同时核了所有引用该契约的 consumer / owner，避免局部一致但整体漂移。
