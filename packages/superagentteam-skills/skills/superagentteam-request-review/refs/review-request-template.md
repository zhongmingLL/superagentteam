# Review Request 模板

> 按需参考。用于 thread 消息 / PR comment 中的 review 请求；已有更清楚的表达时
> 不必逐字段照抄。目标是让 reviewer 能独立判断，不替作者背书。

## 请求模板

```markdown
## Review Request: {标题}

- **Subject**: {PR URL | branch @ head SHA | thread ref}
- **Base**: {base branch @ SHA}
- **Head**: {完整 HEAD SHA}
- **Accepted source**: {feature doc path | threadId#messageId}
- **Accepted revision**: {doc 最后内容 SHA | 不可变 message id}

### What
{改了什么、核心变更}

### Why / Original Requirements
> {原始需求摘录 ≤5 行，或链接到原 thread / feature doc}

### Risk axes
- behavior: ...
- data: ...
- security: ...
- contract: ...
- irreversible: ...

### Verification
- 命令 / cwd / exit code / 输出摘要 / gap（本次真实运行）

### Scope boundary
- 本次改了什么；明确没改什么；哪些留给下一阶段

### Focus（2–4 个）
1. ...
2. ...

### Continuity（如有前序 review）
- 上一 verdict / reviewedHead；本次 delta 是机械派生物还是语义变化
```

## Reviewer 回传字段

reviewer 的 verdict 至少带：

| 字段 | 内容 |
|---|---|
| `reviewer` | 非作者身份 / 来源 |
| `reviewedHead` | review 覆盖的完整 SHA |
| `verdict` | `approved` / `changes_requested` / `commented` |
| `findings` | 每条 severity（P1/P2/P3）+ stance（修 / 不修 + 理由） |
| `acceptedSourceRef` | feature doc 路径或 `threadId#messageId` |
| `acceptedRevision` | 内容最后变更 SHA / 不可变 message id |
| `headChangeCause` | `review-fix` / `ci-fix` / `rebase` / `merge` / `format` / `pr-meta` |

## 注意

- reviewer 必须非作者；先回读原始需求 / 实物，再看作者摘要。
- verdict 覆盖 exact HEAD 或可机械证明的 continuity；旧 approval 不批准新实质 HEAD。
- review report 不进被审分支（MS-REVIEW-3）；用 PR comment / thread 消息承载。
- 前端 / 用户可见改动请 reviewer 打开正确环境走关键路径；未合入用当前工位 / 项目约定的隔离实例，
  SAT 项目不拿 runtime `3005/3014` 冒充，外部项目按其 profile / runbook 的 dev / preview 环境。
