---
name: superagentteam-merge-gate
description: Use when a change is ready to enter a protected branch. Output is a risk-matched merge-owner runbook with review / verification evidence, operator hard gates, and the actual merge result.
triggers: ["合入", "merge", "准备 merge", "merge gate", "PR 合入"]
---

# Merge Gate：合入前的证据与授权

合入不是“PR 开了就合”，也不是“review 说了 approve 就合”。先确认五条同时成立：

1. PR / 变更说明写清五轴风险，以及所选的验证和 review 来源。
2. 产品快车道有作者自检；否则至少有一个非作者独立 review verdict 覆盖本次变更。
3. 所有 P1 / P2 已修复，并由 active source 覆盖。
4. Feature / backlog 真相不过度声称；变更集与实际文件、声明的结果一致。
5. 验证与影响面匹配。纯文档做文档检查；窄改跑受影响检查；targeted 覆盖不了风险时才跑全量。

## 分支与检查

- Feature 分支 target `superagentteam-work`；合入 `main` 是单独 release PR。
- 受保护分支的必过检查以仓库真相源为准（当前为 `build-check-test` / `supply-chain` / `mcp-conformance`）；`gh pr checks <n>` 必须全绿。
- 不 force push、不改写 `main` / `superagentteam-work`、不绕过 hooks。
- docs 变更可在可逆且保护规则允许时走短 PR / direct docs lane；不因此放宽安全、身份、review、不可逆边界。

## Merge-owner runbook

**DP-MERGE-1=D：** routine own-PR merge 由通过 gate 的 merge owner 执行；operator 只守硬门。C 类自动合并不做；A 仅零-secret 临时偏差。

1. 核对 PR head SHA、base、mergeable 状态与 CI。
2. 核对 review verdict 覆盖的 exact HEAD；若 HEAD 变化，按 continuity 判定是机械派生物还是语义 delta。
3. 核对 P1 / P2 全关闭；P3 有 disposition。
4. 核对 feature / BACKLOG 真相没有过度声称。
5. 用仓库 canonical merge 命令合入；不做 self-merge（hotfix 与风险要求时尤其如此）。
6. 合入后核对 merge commit、目标分支内容与 CI；main 不等于 live，live 激活另走授权。
7. 在隔离验收环境验证；不拿生产用户数据做第一次测试。

**MS-MERGE-1：** exact HEAD + review provenance：review 覆盖精确 HEAD；HEAD 变化只触发 provenance 判定，不自动 re-review。

**MS-MERGE-2：** continuityProof C1/C2/C3：作者 delta / base 相关性 / targeted gates；机械派生物可桥接，语义 delta 回 active source。

**MS-MERGE-3：** Report 载体铁则：verdict 后、merge 前不得向被审分支 commit review report（SHA 自噬环）。

**MS-MERGE-4：** 封板协议：无状态信号源的“0 findings”没有不动点；5 轮 / 假阳性 > 50% 硬上限，终局交本地有状态 reviewer。

**MS-MERGE-5：** 循环驱动指令改写：拉闸第一动作是改写持久化指令里的“0 P1/P2→merge”，否则会复活循环。

**MS-MERGE-6：** E1–E5 evidence validation 硬条件：任一适用项不满足即 BLOCKED。

**MS-MERGE-7：** “动作类型不是选择或叠加理由”：风险分流，不是开了 PR 就三连。

## Operator 硬门（MS-MERGE-8）

以下七类必须 operator 明确授权，不由 merge owner 自行放行：

1. 第三方 PR；
2. 不可逆 Git（force push / 改写受保护分支 / 删除仓库状态）；
3. close feature；
4. 圣域 / 生产数据边界；
5. runtime 生命周期（重启 / 激活 / 停服）；
6. 凭证 / secret；
7. 外部发布。

需要 operator 决定时给 Decision Packet：价值取舍、影响、不可逆点、建议与不答的后果；不给技术 A/B 题。

## 常见错误

| 错误 | 正确做法 |
|---|---|
| 开了 PR 就自动三连 | 先按五轴风险选择验证与 review |
| review approve 旧 HEAD，直接合新 HEAD | 核对 exact HEAD 或 continuity |
| P2 留到下一 PR | P1 / P2 必须当轮关闭 |
| 作者自己 merge 高风险 / hotfix | 非作者 review；merge 与 review 分离 |
| main 合入就宣称 live | main / live 分开声明，激活另走授权 |
| 用生产数据做第一次验收 | 隔离验收环境 |
| 隐去相关红灯 | 先修相关失败；已证实无关的失败交原 owner 并保留 |

## 下一步

合入后在隔离验收环境进入 `superagentteam-acceptance`；feature close 再回 `superagentteam-feat-lifecycle` 的 completion / close gate。
