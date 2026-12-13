---
title: "Hub typography standard"
doc_kind: design
status: active
created: 2026-12-05
updated: 2026-12-05
source_decision: "operator 2026-12-05: Observability 字体太小；以轨迹页为标准统一文字大小，后续页面开发按此准则"
---

# Hub typography standard

## 为什么有这份标准

Observability 和轨迹页都承载高密度运行信息，但此前各自使用了 8.5–12.5px 的零散字号，
同一层级在不同面板大小不一，用户需要费力辨认。operator 在 2026-12-05 明确：
**以轨迹页（F082 字号 follow-up 后的实际观感）为标准统一文字大小，并作为后续页面准则。**

这份文档是 Hub / Workspace 面板的字号真相源；视觉 token 在
`packages/superagentteam-web/src/styles/tokens.css`。

## 字号层级

| Token | 字号 | 语义 | 典型用途 |
|---|---:|---|---|
| `--st-text-page-title` | 16px | 页面/详情标题 | 轨迹详情标题 |
| `--st-text-title` | 15px | 面板/区块标题 | 轨迹面板标题 |
| `--st-text-body` | 13px | 可阅读正文 | 模型输出、回复预览、详情正文 |
| `--st-text-list-title` | 12.5px | 列表主标题 | 轨迹卡片 agent 名、Observability trace 名 |
| `--st-text-value` | 12px | 值/工具标题 | 指标值、工具名、摘要值、语义行值 |
| `--st-text-ui` | 11.5px | 控件与密集型导航 | tabs、过滤器、按钮、字段说明 |
| `--st-text-meta` | 11px | 辅助信息 | 时间、notice、raw 记录、思考/输入结果 |
| `--st-text-caption` | 10.5px | 最小说明层（下限） | ID、badge、表头、日志级别 |

主对话气泡正文保持 F052 的 14px；它是 conversation surface，不属于 Workspace 面板层级。

## 规则

1. **10.5px 是可读下限。** 任何用户可见文字不得低于 10.5px；原 8/8.5/9/9.5/10px
   一律提升到 `caption` 或 `meta`。
2. **新代码只使用 token。** 新增或修改的 Hub / Workspace 样式不写裸 `font-size: 11px`；
   同一语义层跨面板必须使用同一个 token。
3. **正文优先，不为塞下内容缩字。** 空间不足时使用换行、截断、滚动或折叠，不把正文降到
   `caption`。13px 用于可阅读正文，12px 是值/标题的最低层。
4. **ID 与时间用 caption。** HMAC/短 ID、时间戳、日志级别、badge 使用
   `--st-text-caption`，等宽字体配合使用。
5. **标题保持层级。** 页面/详情标题 16px，面板标题 15px；不要用 13px 冒充标题。
6. **新旧映射。** 8.5–10px → `caption`（10.5）或 `meta`（11）；10.5/11/11.5/12/12.5/13
   分别保持 caption/meta/ui/value/list-title/body。
7. **迁移策略。** 轨迹页是当前基线，已有硬编码字号在下次触碰该面板时收敛到 token；
   不做无关的全仓字号重构。Observability 已作为第一个完整迁移面板。

8. **头像 initials 不破下限。** 成员头像的 initials 使用 `--st-text-caption`（10.5px），
   并放在不小于 20px 的圆形内；不为了塞进更小的圆而把字号降到 caption 以下。

## 护栏与验证

- `packages/superagentteam-web/test/typography-standard.test.ts` 锁定 token 值，并禁止
  `.st-observability-*`、artifacts 面板以及 thread/header 新面板使用裸 px；新增面板应
  复用同一测试模式。
- UI 验收至少在 1440 和 390 两个宽度检查：无小于 10.5px 的可见文字、无横向溢出、
  正文可读。
