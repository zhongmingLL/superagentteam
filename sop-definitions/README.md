# SOP definitions

`develop-sop.yaml` is the canonical development SOP machine definition (F089.1).
It currently carries 4 roles / 6 stages / 6 gates / 49 rules and stays
`status: draft` until F089.4 dogfood; it is not wired into the runtime yet.

Commands:

```bash
npm run check:sop-definitions   # validate schema/references + generated type drift
npm run gen:sop-definitions     # regenerate the shared type
```

The validator lives in `scripts/sop-definitions-lib.mjs`; the generated type is
`packages/superagentteam-shared/src/types/sop-definition.generated.ts`.

## Validator coverage (F089.1)

Implemented now: unknown-key rejection, `extends: base-collaboration`,
human-only `operator` platform authority, role-constraint allowlist, id/slug
uniqueness, stage/role/gate/artifact reference integrity, gate-stage
cross-checks, predicate vocabulary/shape checks, and deterministic compile.

Deferred by phase:

- F089.2: secret scan (§2.5.9) and skill catalog membership (§2.5.5), when the
  layered catalog lands. F089.2 entry must include both.
- F089.3: `revision = sha256(canonical_json)` (§2.5.10), when thread pinning
  needs it.

`stage.description` remains optional in the validator, matching the 0022 §2.2
field table.

SOP prompts/assets (`sop-assets/<slug>/workflow-triggers.yaml`) and the human
narrative (`docs/sop/<slug>.md`) are F089.2 / F089.4 deliverables. The old
`development.yaml` + `scripts/sop-definitions.mjs` WorkflowSop orphan was
removed in F089.1; do not reintroduce that schema.
