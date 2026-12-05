---
title: "CI duration audit and parallelization"
doc_kind: report
status: active
created: 2026-12-05
updated: 2026-12-05
related_features: [superagentteam/F002]
---

# CI duration audit and parallelization

## Baseline（2026-12-05）

Recent successful runs on `superagentteam-work`:

| Scenario | Wall time | Critical path |
|---|---:|---|
| SuperAgentTeam code PR | 2m27–3m28 (typical ~3m10) | `build-check-test` 184–190s |
| Code merge push | 2m43–3m33 | `build-check-test` |
| docs-only PR | 49–65s | `mcp-conformance` 42–62s / `supply-chain` 22–30s |
| docs merge push | 47–66s | same |

`build-check-test` serial breakdown: install 14s, build 17–18s, check 60–62s,
SuperAgentTeam package tests 77–80s. E2E runs in parallel at 99–108s (51–56s tests,
17–29s Chromium install). `changes` is 10–16s.

## Change

- Keep the required check name `build-check-test` as a small fan-in job.
- Split the actual work into parallel jobs:
  - `verify`: scope guard, E2E trigger guard, doc index/whitespace, install, hydrate,
    `build:offline`, `npm run check`; upstream also builds the pi-env daemon.
  - `tests`: install, hydrate, `build:offline`, then either `npm test` (upstream) or the
    SuperAgentTeam package tests.
- `build-check-test` requires both results and fails closed. For `mode=docs`, `verify`
  runs doc checks, `tests` is skipped by design, and the aggregator passes.
- `supply-chain` and `mcp-conformance` keep their required check names. On docs-only
  changes they run a no-op success step instead of installing dependencies; the daily
  `npm-audit` workflow continues to cover the dependency audit.

## Safety invariants

- Required checks remain `build-check-test`, `supply-chain`, `mcp-conformance`.
- Code/upstream lanes still run `npm run check`, full package tests, full build, E2E,
  MCP conformance, and supply-chain audit.
- Docs lane still runs document index and whitespace checks; only dependency/MCP work
  that cannot be affected by docs is skipped.
- No test or E2E coverage was removed.

## Expected result

- Code PR: critical path from ~190s to ~105–120s; total ~2m–2m20.
- Docs PR: from ~50–65s to ~15–20s.
- Runner minutes: adds one extra install/build in the `tests` job for code PRs, but
  removes the long serial tail; docs PRs use fewer runners.
