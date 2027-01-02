# @superagentteam/skills

Curated skill catalog for SuperAgentTeam. The manifest lists only routing metadata; the skill
`name`, `description`, and `triggers` come from each `SKILL.md` frontmatter.

The shipped catalog contains 41 skills (F152): **20 base** + **21 development-SOP**
skills. Base skills are loaded for every worker (including generic / unbound
threads); current base list is in `manifest.yaml` (identity / A2A / task / decision /
evidence / safety / context / rich-messaging / memory / workspace / schedule /
cross-thread / handoff / orchestration / collaborative-thinking / plain-language /
writing-skills / playwright …). Development-SOP skills are only
loaded when the `development` SOP is bound and must declare
`layer: sop` + `sops: [development]`.

The `superagentteam-verify` and `superagentteam-review` W0a placeholders were removed
in F089 because they were catalog fixtures written before the thread-first
runtime. The F089.3 deferral ledger is empty; all development-SOP skills are in
the catalog.

Manifest entries carry `layer` (`base` | `sop`), `sops` (SOP ids for
`layer: sop`), and `load` (`always` | `stage`). Base skills must not declare
`sops`; SOP skills must declare at least one. `sop-definitions/develop-sop.yaml`
stage `skills[]` may reference only `layer: sop` skills; base skills are injected
separately by the SOP turn planner.

```ts
import { loadCuratedCatalog } from "@superagentteam/skills";

const catalog = loadCuratedCatalog({ catalogRoot });
const skillPaths = catalog.skillPaths; // pass to the adapter as curatedSkillPaths
```

The resolver rejects absolute paths, `..`, symlink escapes, missing `SKILL.md`, name mismatches,
and secret-shaped file content. Warnings cover dangling `next` references. An empty manifest is a
valid allowlist and loads nothing.
