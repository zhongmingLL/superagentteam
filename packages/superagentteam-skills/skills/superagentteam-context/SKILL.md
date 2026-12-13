---
name: superagentteam-context
description: Manage context, compression, handoff, memory routing, and skill loading at clean boundaries without losing in-flight intent.
triggers: ["context", "compression", "handoff", "memory recall", "skill loading", "context warning"]
---

# SuperAgentTeam context

Context management is a judgment, not a reflex. A warning is a prompt to
inspect the work, not an automatic handoff.

## Three-question check

1. **Line or tree?** Is this one coherent line, or unrelated topics mixed into
   one session? Check for repo/project-path confusion and repeated context
   switching.
2. **Clean breakpoint?** Has the current unit reached a state that can be
   handed off without losing half-finished intent?
3. **Fill confidence?** Trust exact token data; treat approximate or unavailable
   data as weak.

Then:

- clean + not much compression → continue;
- dirty + clean breakpoint → handoff;
- dirty + half-finished → sprint to the nearest breakpoint, then handoff;
- clean + half-finished → keep the in-flight context; compress/continue.

## Handoff packet

When you do hand off, write:

- what is done;
- what is in progress;
- the exact next step;
- key decisions and traps;
- what must not be touched.

The packet is for a fresh continuation of yourself, not for another cat.

## Memory and skills

- Read the source of truth before recalling from chat.
- Use bounded memory search/drill tools; do not dump whole histories.
- Load the smallest skill that matches the task, and keep the base/domain
  boundary explicit.

## Failure mode

Do not hand off just because the context number is high. Do not wait for
automatic compression when the current unit is already half-finished and dirty;
finish to a safe point first.
