---
name: superagentteam-evidence
description: Make claims traceable with fresh commands, revision-bound evidence, explicit gaps, and honest state labels.
triggers: ["evidence", "verification", "claim", "fresh run", "source audit", "completion proof"]
---

# SuperAgentTeam evidence

Evidence is what a fresh run actually shows, not what a plan or an old test
suggests.

## Evidence packet

Record at least:

- command and cwd;
- repository revision / base revision;
- result and relevant output summary;
- what was not verified (gap);
- the exact artifact or path a reader can inspect.

## State labels

Keep these distinct:

- `implemented` — the code/docs exist;
- `verified locally` — fresh checks passed;
- `merged` — integrated into the target branch;
- `live` — the running surface actually serves it;
- `accepted` — the agreed result was validated.

Never collapse `merged` into `live` or `accepted`.

## Claim boundaries

- A plan, a passing unrelated test, or a code read is not proof of the result.
- External numbers, benchmarks, causal claims, and trend claims need a source
  audit: first-party source, conflict of interest, freshness, and applicability.
- If evidence is missing, say so and do not make the completion claim. A known
  gap is better than a fabricated proof.

## Reporting

Tell the reader what changed, what was verified, what remains, and who should
act next. Avoid process narration that does not change the truth.
