---
title: "0065 F074 Settings UX + 思考强度实施计划"
doc_kind: plan
status: active
created: 2026-12-02
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F074]
---

# F074 实施计划

## Phase A（web-only）
1. SettingsPage：nav width state/localStorage/拖动 handle/双击复位；CSS var。
2. CSS：nav 280 对齐 thread sidebar；品牌位置；Accounts/Agents 字体/行高/对齐统一。
3. 单测/E2E + 1440/390 截图。

## Phase B（daemon + web + migration）
1. shared AgentConfig `thinkingLevel`；catalog/API 读写与校验。
2. migration 012：workers.thinking_level；WorkerPoolKey/WorkerStore/spawn。
3. QueueProcessor prepared target 传 thinkingLevel；PiWorkerSpawnPort `--thinking`。
4. AgentEditorModal 下拉；AgentView/Settings 列表展示。
5. daemon/web tests + E2E；`npm run check`。
