# Requirements Checklist Template

> 用途：kickoff / spec 阶段把原始需求点结构化，避免 AC 漏项。可按项目需要
> 简化；它是查漏工具，不是额外审批。

## 使用时机

- `superagentteam-feat-lifecycle` kickoff 创建 feature doc 时；
- `superagentteam-quality-gate` 自检前补齐验收口径时。

## 模板

```markdown
## 需求点 Checklist

| ID | 需求点（operator 原话 / 场景） | AC 编号 | 验证方式 | 状态 |
|----|------------------------------|---------|----------|------|
| R1 | “...” | AC-1 | test / screenshot / manual | [ ] |
| R2 | “...” | AC-2 | test / screenshot / manual | [ ] |
| R3 | “...” | AC-3 | test / screenshot / manual | [ ] |

### 覆盖检查

- [ ] 每个需求点都能映射到至少一个 AC
- [ ] 每个 AC 都有验证方式
- [ ] 前端 / 用户可见需求有足以判断实际结果的证据（若适用）
```

## 填写规则

1. “需求点”优先保留 operator 的原始表述，必要时补一句工程化转述。
2. “验证方式”必须可执行：测试名 / 截图 / 录屏 / 人工步骤至少一种；真正执行后再打勾。
3. 状态在 kickoff 时默认 `[ ]`，quality gate / completion 时按实际证据更新。
4. 发现需求点与 AC 对不上时，回到原始诉求修正 AC，不反过来缩需求。
