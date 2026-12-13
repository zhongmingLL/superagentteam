---
name: superagentteam-a2a
description: Route work and report state through SuperAgentTeam A2A tools, with typed targets and explicit handoffs instead of relying on text @.
triggers: ["A2A", "post message", "cross thread", "multi mention", "thread context", "hold", "handoff", "receipt"]
---

# SuperAgentTeam A2A

Use the A2A tool surface for routing, not chat text.

## Core rules

- Your ordinary final response is already published to the current thread.
  Do **not** call `superagentteam_post_message` just to publish it.
- Use `superagentteam_post_message` for a separate mid-turn update or to wake
  another agent.
- Use `superagentteam_cross_post_message` when the target lives in another
  thread; include an explicit `targetCats` or line-start `@handle`.
- Use `superagentteam_multi_mention` only for deliberate parallel review or
  ideation, not for ordinary serial handoff.
- Use `superagentteam_thread_context` to read a bounded window before replying.
- Text `@name` inside a sentence does not route. A line-start `@handle` in the
  ordinary final response is the fallback attention marker.

## Handoff

Every serial A2A turn should end with one clear next action:

1. another cat can act → route to that cat;
2. an external condition is pending → use `superagentteam_hold_ball` with a
   concrete wait source;
3. only the operator can decide → escalate with a Decision Packet.

Do not use hold as a way to wait for a person; the person's next message
already wakes you.

## Receipts and loops

- A receipt means the message was delivered, not that the target acted.
- Do not repeat the same hop in the same turn; one carrier per intended hop.
- Cross-thread posts must carry the source thread/message coordinates when the
  target needs traceability.
- If a loop guard rejects a repeated route, report the state instead of
  retrying the same send.

## Failure mode

If the target is ambiguous, the thread is wrong, or the message would create a
duplicate hop, fail closed: ask for the missing routing fact or report the
blocker in the current thread.
