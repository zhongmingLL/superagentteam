# Vision Evidence Workflow

> 用途：把“前端功能看起来对了”变成可审计证据。按需参考；证据层级遵循
> `docs/architecture/0021-e2e-acceptance-standard.md`。

## 第 0 步：先判适用，再谈证据

**本改动有视觉面吗？** 没有（后端 bug / API / 纯逻辑）→ 本 workflow 不适用，
证据 = 命令输出 / 测试结果；**不得以“缺视觉证据”阻塞无视觉面的改动**。
有视觉面 → 继续。

## 按判断问题选择最少证据

- **外观 / 空间关系**：截图或短录屏；
- **状态变化 / 交互语义**：真实操作记录、DOM assertion 或浏览器 journey；
- **保存 / 恢复 / 持久化**：真实数据与刷新 / 重进后的结果，截图不能单独证明。

先用已接受的参考与实际页面判断操作和结果是否一致；已有适用证据直接引用，不规定
截图 / 录屏数量或必须填表。

## 默认落点

- 临时截图 / 录屏：`${TMPDIR}/superagentteam-evidence/<branch-or-feature>/<date>/`；
- 需要长期保留的验收证据：`docs/design/Fxxx/`，并在 feature doc / PR 引用实际路径；
- 仓库根目录禁止媒体 / 设计工件（见 quality-gate 的 Artifact hygiene）。
- 截图 / 导出命令显式设置输出路径，禁止依赖工具默认落到 cwd。

## Runtime Guard

- 以下 SAT runtime / Alpha 端口与 runbook 仅适用于 SAT 项目；外部项目按项目 profile / runbook 的验收环境，不套用 SAT 端口。
- 不为截图重启正式 runtime（`3005/3014`）；重启 / 激活需要 operator 明确授权。
- SAT 仓库未合入改动在 feature worktree 的独立端口（如 `3007/3016`）走真实入口；
  已合入改动在 Alpha 验收栈验证（见 `docs/runbooks/F033-local-runtime.md`）；外部项目按项目自己的验收实例与命令。
- 不要把 shell 开关 / 本机端口当成授权凭据。

## 可选的需求 → 证据映射

| # | 需求点 | 证据 | 结论 |
|---|---|---|---|
| 1 | “用户能看到任务状态” | screenshot-1.png | ✅ |
| 2 | “失败有明确提示” | screenshot-2.png | ✅ |
| 3 | “切换时状态不闪烁” | recording-1.mp4 (00:04-00:10) | ✅ |

## 常见错误

- 只贴截图，不说明它支持哪项判断；
- 录屏太长，关键行为难定位；
- 后端任务也被要求截图；
- 为截图在 runtime 上重启服务，导致在线实例中断；
- 临时截图落在仓库根目录；
- 截图命令没写输出路径。
