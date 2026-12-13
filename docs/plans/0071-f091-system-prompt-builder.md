---
title: "F091 SystemPromptBuilder implementation plan"
doc_kind: plan
status: done
created: 2026-12-13
updated: 2026-12-14
owner: "宪宪 (Ragdoll/DeepSeek Flash)"
related_features: [superagentteam/F091]
---

# F091 implementation plan

## 1. Scope

Build a SAT-level `SystemPromptBuilder` that produces a compact L0/system prompt and injects it into pi workers via `--append-system-prompt`, without replacing pi's default prompt, tools, or skills.

## 2. Work units

### W1 — builder + templates

- `packages/superagentteam-daemon/src/domains/system-prompt/types.ts`
- `packages/superagentteam-daemon/src/domains/system-prompt/builder.ts`
- `packages/superagentteam-daemon/src/domains/system-prompt/templates/{identity,a2a,governance,role}.md`
- `packages/superagentteam-daemon/package.json`: copy templates in build.
- Unit tests: deterministic revision, role mapping, generic fallback, no SOP narrative.

### W2 — worker injection

- `TurnContext` adds `systemPrompt` + `systemPromptRevision`.
- `createContextAssembler` calls the builder; adds trace field.
- `turn.ts` → `pool.acquire` → `pi-spawn` carries the compiled text.
- `pi-spawn` writes `system-prompt.md` under the worker agent dir (0600) and adds `--append-system-prompt <path>`.
- Tests: `buildPiWorkerArgs` args; file contents; no `--system-prompt`.

### W3 — trace + docs

- `SopTurnTrace.systemPromptRevision?: string`.
- `route_context_assembled` log includes revision, not content.
- Update 0023 Phase 4 note: F091 is the system prompt/L0 slice; 0023 remains turn-context.
- Update `docs/README.md` / BACKLOG row.

## 3. Verification

- New `f091-system-prompt` tests.
- Existing `f089-sop-turn-plan` 9/9, `f089-sop-thread-binding` 3/3.
- Daemon build / `check:doc-index` / `git diff --check`.
- If a real-worker test can capture the provider request, assert the system message contains the L0 marker; otherwise record the gap.

## 4. Rollback

- Remove the `--append-system-prompt` argument and the builder call; system prompt returns to pi default. No DB migration, no persisted schema change beyond the optional trace field.
- Keep the L0 templates if rollback is partial; they are inert without the worker injection.

## 5. Acceptance

AC-1..AC-6 in `docs/features/F091-system-prompt-builder.md`.

## Close record（2026-12-13）

- PR **#491** merged `bc2f62c70`；code review + docs continuity approved by 砚砚.
- Local verification: daemon 806 tests passed / 5 skipped; F091 4/4; real-worker
  `f089-sop-runtime` 1/1; F044 15/15; doc-index 101/91; ts-imports/biome/diff clean.
- No runtime deployment in this slice; release remains an operator hard gate.

## Follow-up — SOP stage signboard（2026-12-14）

- Operator approved adding one line from Clowder D14 parity: when the thread has an active
  SOP `bulletin.stage`, the system prompt includes `## SOP stage` / `Current SOP stage: <stage>`.
- `SystemPromptOptions.sopStageHint` is passed from `SopTurnPlan.trace.stageHint`; no bulletin
  means no section. No SOP narrative / gates / role prompt is moved into system prompt.
- Verification: `f091-system-prompt` with/without hint; `f089-sop-runtime` real-worker provider
  system prompt contains `Current SOP stage: impl`; revision changes with the stage hint.
- Audit fix (2026-12-14 review P2): the worker handle carries the spawn-time prompt revision;
  the pool retires/re-spawns when the requested revision differs (pi reads
  `--append-system-prompt` only at spawn). `SopTurnTrace.systemPromptRevision` records the
  actual injected revision and `builtSystemPromptRevision` keeps the per-turn built value.
  `f089-sop-runtime` now verifies the next turn after a stage change gets the fresh `review`
  snapshot; the pool test covers no-reuse across revisions.
- Injection guard (2026-12-14 review P2): `sopStageHint` is validated against the compiled
  SOP stage enum with a 64-char cap; unknown values throw `SystemPromptError`
  (`sop_stage_unknown`). The thread store parser drops a persisted bulletin with an invalid
  stage, and the store write returns `stage_unknown` without persisting. Negative tests cover
  newline injection, unknown stage, and overlong stage.
