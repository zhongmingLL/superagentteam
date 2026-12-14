# MCP / Tool Description 规范

> 写新 tool 或优化现有 tool 时按需参考。原则同样适用于 `superagentteam_*`
> A2A tool surface 与 MCP tool description。

## Description 四要素 + 条件 Gotcha

```text
1. 做什么（一句话能力）
2. 什么时候用（触发关键词 / 用户常见表述）
3. 不做什么 / 不适用场景（排除错误路由）
4. 产物（调用后会发生什么 / 副作用）
5. GOTCHA（仅当存在真实常见陷阱 / 易混 tool 时）
```

1–4 是路由契约，缺一项就不完整；第 5 项由真实 failure mode 触发，不为凑模板编造。

### 模板

```text
{一句话：做什么 + 对谁有用}.
Use when: {用户常见表述 / 关键词}.
NOT for: {不适用场景，和相似 tool 的区别}.
Output: {产物 / 副作用 / 何时发生}.
GOTCHA: {可选；真实陷阱时提醒}.
```

### 好 vs 差

**差**：
```text
Record a SOP gate decision on the thread.
```

- 没说什么时候用；
- 没说谁能调用 / 哪个 gate；
- 没说产物与证据要求；
- 模型容易把它当普通消息发送。

**好**：
```text
Record one single-point SOP gate decision on the current SOP-bound thread.
Use when: 已拿到证据，需要在 design_gate / review_gate / merge_gate 等 gate 上给出结论.
NOT for: 普通进度消息（用 post_message）或没有证据的批准.
Output: 写入一条带 extra.sopGate 的 thread 消息（signer / evidenceRefs / exactRevision / consulted）.
GOTCHA: design_gate 只能由主架构师签；调用方即 signer，不能代别人签字.
```

## inputSchema 规范

| 原则 | 做法 |
|---|---|
| 能枚举就别自由文本 | 用 `enum`（例如 `light/standard/strong`） |
| 字段描述带单位 / 格式 | `"ISO 8601 timestamp"`、`"文件大小（bytes）"` |
| 拒绝额外字段 | `additionalProperties: false` |
| 一个概念只用一个名字 | 选 `offset` 或 `start_index`，不混用 |
| 必填写清 | 放进 `required` |
| 约束写进 schema / 描述 | 长度、范围、pattern、默认值；不要只在实现里校验 |

SAT tool schema 的落点通常在对应模块的 `tool-surface.ts` / `control.ts`（例如
`packages/superagentteam-daemon/src/domains/a2a/tools/tool-surface.ts`）；改 schema
时同步更新测试与消费方。

## 错误返回规范

错误消息至少说明：

1. **哪个字段 / 参数错了**；
2. **期望的类型 / 范围**；
3. **一个正确示例**。

```ts
// 差
return errorResult("Invalid format");

// 好
return errorResult(
  'Invalid format "xlsx". Expected one of: pdf, docx, md. Example: format="docx"',
);
```

## 审查检查清单

- [ ] description 有“做什么”
- [ ] description 有“什么时候用”（含用户常见表述 / 关键词）
- [ ] description 有“不做什么 / 不适用”
- [ ] description 有“产物 / 副作用”
- [ ] 有真实陷阱 / 易混 tool 时才写 GOTCHA；不编造占位
- [ ] inputSchema 参数都有描述与约束
- [ ] 枚举值用 `enum`
- [ ] 相关测试 / tool 注册清单已更新
- [ ] 若该 tool 属于 agent 的认知入口：检查 system prompt / 相关 SOP skill / refs
  是否指向它，避免模型不知道何时调用
