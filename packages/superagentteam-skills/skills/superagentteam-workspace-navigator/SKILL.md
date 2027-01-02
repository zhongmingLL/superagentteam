---
name: superagentteam-workspace-navigator
description: >
  把“打开文档 / 代码 / 日志 / 设计 / 证据”的模糊意图解析成当前 thread workspace
  内的路径，并用 superagentteam_workspace_navigate 让 Hub Workspace 面板定位。
  Use when: 用户说打开 / 看看 / 帮我找到 / 一起看看 / 打开设计图 / 看看 spec 或 feature。
  Not for: 编辑文件；启动或预览 localhost 页面（用 preview_open）；外部 URL。
  Output: 精确路径 + workspace_navigate 调用 + deliveryStatus 解释。
triggers: ["打开文件", "看看代码", "看日志", "帮我打开", "一起看看", "打开设计图", "看看这个文档", "看看 feature", "看看 spec", "帮我找到", "打开那个", "workspace"]
---

# Workspace Navigator — 让 Hub 打开你找到的文件

operator 说“帮我看看 X”时，通常不会给精确路径。你的活是找到路径，然后让 Hub
Workspace 面板定位；不是把一长串路径丢回聊天。

## 三步流程

1. **解析意图**：要打开的是文档、代码、日志、diff、设计图还是证据文件？
2. **找精确路径**：以当前 thread 的 `projectPath` / workspace 为根，用 `rg` / glob /
   read 找到文件；确认是文件还是目录、需要定位到哪一行。
3. **调用工具**：`superagentteam_workspace_navigate({ path, action: "open" | "reveal", line? })`。
   - `action: "open"`（默认）：打开文件 tab；`line` 可选（正整数）。
   - `action: "reveal"`：展开 Workspace 树定位目标，不打开 tab。
   - `path` 可以是 workspace-relative，或 thread workspace 内的绝对路径；越界、
     denied path、symlink escape 会被拒绝。

## 投递状态必须如实

`workspace_navigate` 返回 `deliveryStatus`：

- `applied`：Hub client 确认已执行；此时才可以说“已打开 / 已定位”。
- `blocked`：client 无法执行；告诉用户原因与可选下一步。
- `queued`：有连接的 client 但未在超时前 ack；只能描述“已投递，待确认”。
- `unconfirmed`：当前没有连接的 Hub client；不要说用户看到了。

没有 `applied` 时不要反复重试刷状态；可确认 Hub 连接或让用户打开 Workspace 面板。

## 什么时候主动用

- 刚写完 / 更新 feature doc、报告、日志、diff、验收证据，适合让 operator 直接看。
- review / quality_gate / closeout 里需要指出 exact 文件或行号时。
- operator 明确说“打开 / 看看 / 一起看 / 帮我找到”。

## 与其他工具的分工

| 需求 | 用什么 |
|---|---|
| 打开本地文件 / 目录到 Workspace | `superagentteam_workspace_navigate` |
| 展示图片证据并留在 thread（挂当前响应同一气泡） | `superagentteam_publish_image` |
| 打开本地 dev server 页面 | `superagentteam_preview_open` |
| 读内容做分析 | `superagentteam_memory_read` / `thread_context` / 直接 read |
| 修改文件 | 直接编辑工具；workspace_navigate 只导航，不改文件 |

## 常见错误

| 错误 | 后果 | 正确做法 |
|---|---|---|
| 没确认路径就调用 | 打开错误文件或报错 | 先用 `rg` / glob 核实存在与范围 |
| 把 `queued` / `unconfirmed` 说成已打开 | 虚假 UI 状态 | 只有 `applied` 才声称用户看到了 |
| 多个同名文件猜一个就开 | 打开错版本 | 选最具体匹配；不确定时说明候选 |
| 用 workspace_navigate 打开 localhost 页面 | 工具不接受 URL | 用 `superagentteam_preview_open` |
| 把绝对路径写到 workspace 外 | containment 拒绝 | 保持在 thread workspace 内 |

## 下一步

找到并投递后，继续完成用户要看的动作（总结、review、定位问题）；若用户需要的是
页面而不是文件，改用 `preview_open`；需要保留视觉证据时用 `publish_image`。
