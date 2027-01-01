# SOP definitions

`develop-sop.yaml` is the canonical development SOP machine definition (F089.1).
It currently carries 4 roles / 6 stages / 6 gates / 49 rules and stays
`status: draft` until F089.4 dogfood; it is not wired into the runtime yet.

Commands:

```bash
npm run check:sop-definitions   # validate schema/references + generated type drift
npm run gen:sop-definitions     # regenerate the shared type
```

The validator lives in `scripts/superagentteam/sop-definitions-lib.mjs`; the generated type is
`packages/superagentteam-shared/src/types/sop-definition.generated.ts`.

## Validator coverage (F089.1)

Implemented now: unknown-key rejection, `extends: base-collaboration`,
human-only `operator` platform authority, role-constraint allowlist, id/slug
uniqueness, stage/role/gate/artifact reference integrity, gate-stage
cross-checks, predicate vocabulary/shape checks, and deterministic compile.

## F089.2 additions

- Catalog entries carry `layer` / `sops` / `load`. F119 (2026-12-22): 27 base
  skills (8 original + 8 migrated Clowder development-adjacent skills + 11
  cross-cutting methods) and 13 development-SOP skills; stage `skills[]` may
  reference only `layer: sop` entries.
- `assets/sop-assets/develop-sop/workflow-triggers.yaml` is canonical and validated
  for role coverage, base prompts, stages, and next roles.
- Secret scan runs over SOP definitions, workflow-triggers assets, and the
  deferral ledger.
- Catalog membership is enforced for every stage skill. The F089.3 deferral
  ledger is now empty: all ten development SOP skills are in the curated
  catalog after the six-gate migration. A missing skill without a deferral is
  an error.

- `revision = sha256(canonical_json)` (§2.5.10) is generated into
  `sop-definition.generated.ts` and used by thread binding / runtime drift
  checks.

Static validation resolves `base_prompt_file` through `realpath` and rejects
symlink escape. Daemon injection independently re-checks containment at runtime
(`domains/sop-platform/plan.ts`); the static validator is not a runtime sandbox.

`stage.description` remains optional in the validator, matching the 0022 §2.2
field table.

SOP prompts/assets are in `assets/sop-assets/develop-sop/workflow-triggers.yaml`; the
human narrative (`docs/sop/<slug>.md`) remains F089.4. The old
`development.yaml` + `scripts/sop-definitions.mjs` WorkflowSop orphan was
removed in F089.1; do not reintroduce that schema.
