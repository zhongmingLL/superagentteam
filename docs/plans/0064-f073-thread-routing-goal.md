---
title: "0064 F073 Thread P1 实施计划"
doc_kind: plan
status: active
created: 2026-12-01
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F073]
---

# F073 实施计划

1. migration 010/011 + shared Thread 类型（preferredAgents / goal）。
2. ThreadStore 读写 + resolveImplicitTargets 插入 preferredAgents 层。
3. Goal API（GET/PUT/DELETE）+ owner/CSRF/校验。
4. Prompt 注入（buildThreadPrompt + 单测）。
5. Web：thread api/store、设置 drawer 两段 UI、agent 列表加载。
6. 测试：daemon routing/API/prompt、web store/sidebar、E2E。
7. `npm run check` + 全量测试 + 视觉 1440/390。
