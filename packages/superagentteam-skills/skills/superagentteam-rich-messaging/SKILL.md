---
name: superagentteam-rich-messaging
description: 当结构化 rich block 能帮助读者扫读或行动时，把它附加到回复。
triggers: ["结构化回答", "卡片", "清单", "diff", "创建 rich block 前"]
---

# SuperAgentTeam rich messaging

只在结构化 block 能让回答更容易读时，使用 `superagentteam_create_rich_block`。
文字正文仍是主回答；rich block 是辅助结构。

## 选择 block

| Kind | 何时用 | 最小字段 |
|---|---|---|
| `card` | 一个决定、结果或摘要，2–6 个事实 | `title` 或 `bodyMarkdown` |
| `checklist` | 进度、验收项或下一步 | `items: [{ id, text, checked? }]` |
| `diff` | 展示代码改动，不粘贴整个文件 | `diff` |
| `media_gallery` | 展示 1–8 张已有 URL 的图片 | `items: [{ url, alt?, caption? }]` |
| `file` | 指向已有文件 | `fileName`（可选 `url`） |
| `audio` | 附加已有音频 URL 或口播文本 | `url` 或 `text` |
| `html_widget` | 小型只读可视化；sandboxed iframe | `html` |
| `interactive` | 让读者选择；选择会作为用户消息返回 | `interactiveType`、`title`（必填：问题本身）、`options: [{ id, label, description?, customInput? }]`、可选 `description`（背景 / 后果）/ `messageTemplate` / `groupId`（同组多题一次提交） |

每个 block 都需要 `{ id, kind, v: 1 }`。每个 block 用稳定 id；重复同一 id 会替换，
所以重试不会重复。

## 规则

- 优先 1–3 个 block。绝不超过 20 个 block 或单 block 64 KiB。
- 图片证据用 `superagentteam_publish_image`：它把 `media_gallery` 挂到**当前响应**（与正文同一气泡），不要为此另发独立消息。
- 不要创建 `approval` 或权限 block；它们不属于这个 surface。
- 不要用 card / checklist 藏住真正答案。先写答案，再加 block。
- `interactive` 选项可点击。使用 `select` / `multi-select` / `card-grid` /
  `confirm`，保持 1–12 个稳定 option id；每个 interactive block 必带 `title`（问题），
  建议带 `description`（背景 / 后果）；返回文本需要特定形状时设置带
  `{selection}` 的 `messageTemplate`。`customInput: true` 的选项让用户自填（拍板用
  「其他（自行输入）」+ `messageTemplate`，流程见 `superagentteam-decision`）。
- `html_widget` 保持自包含、只读。不要放 secret 或需要网络访问的脚本。

## 示例

```json
{
  "block": {
    "id": "review-summary",
    "kind": "card",
    "v": 1,
    "title": "Review summary",
    "bodyMarkdown": "One P1 remains; all P2/P3 findings are closed.",
    "fields": [
      { "label": "Verdict", "value": "changes requested" },
      { "label": "Head", "value": "12fa07a" }
    ]
  }
}
```

如果工具拒绝 block，修它点名的字段，或把信息改回文字发送。不要静默丢掉 block
却声称已经附加。
