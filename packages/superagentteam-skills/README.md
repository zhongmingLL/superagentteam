# @superagentteam/skills

Curated skill catalog for SuperAgentTeam. The manifest lists only routing metadata; the skill
`name`, `description`, and `triggers` come from each `SKILL.md` frontmatter.

The shipped catalog contains seven base collaboration skills
(`superagentteam-identity`, `superagentteam-a2a`, `superagentteam-task`,
`superagentteam-decision`, `superagentteam-evidence`, `superagentteam-safety`,
`superagentteam-context`) plus the presentation skill
`superagentteam-rich-messaging`. The
`superagentteam-verify` and `superagentteam-review` W0a placeholders were removed
in F089 because they were catalog fixtures written before the thread-first
runtime. Development SOP skills that have not passed the six-gate migration are
listed in `sop-definitions/deferrals/skill-deferrals.yaml` for F089.3.

Manifest entries now carry `layer` (`base` | `sop`), `sops` (SOP ids for
`layer: sop`), and `load` (`always` | `stage`). Base skills must not declare
`sops`; SOP skills must declare at least one.

```ts
import { loadCuratedCatalog } from "@superagentteam/skills";

const catalog = loadCuratedCatalog({ catalogRoot });
const skillPaths = catalog.skillPaths; // pass to the adapter as curatedSkillPaths
```

The resolver rejects absolute paths, `..`, symlink escapes, missing `SKILL.md`, name mismatches,
and secret-shaped file content. Warnings cover dangling `next` references. An empty manifest is a
valid allowlist and loads nothing.
