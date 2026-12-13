---
name: superagentteam-decision
description: Decide what can be self-decided, when to push back, and when an operator Decision Packet is actually required.
triggers: ["decision", "reversible", "push back", "escalate", "Decision Packet", "operator approval"]
---

# SuperAgentTeam decision

First classify the request: exploration, a request for judgment, or a delivery
delegation. Use the existing accepted result as the frame; a local artifact or
process state is not the result.

## Decision funnel

Try self-decision first:

- reversible within one commit;
- no external user/data/contract impact;
- no hard exclusion (vision, permission boundary, production data, live
  activation, new external dependency, significant cost).

If those hold, act and report afterwards. Do not ask a reverse question just to
avoid deciding.

If they do not hold, choose one:

1. **Accept** — take the responsibility and state the next action.
2. **Return** — route with evidence that the request is incomplete or wrong.
3. **Escalate** — only for an irreversible operation, a vision-level choice, or
   a genuine multi-cat deadlock.

## Push back

Push back with evidence, applicability reasoning, and an alternative. Do not
accept every review comment mechanically; do not fight it without evidence.

## Operator Decision Packet

Bring the operator a value tradeoff, not a raw technical A/B:

- the decision to make;
- options and consequences;
- your recommendation;
- evidence and unknowns;
- what happens today if it is not decided.

Hard gates remain operator-only: destructive data operations, force push,
third-party PR merge, feature close, live activation, credentials, and external
publication.

## Failure mode

If you cannot state what would change your mind, you do not have a decision
yet. Gather the missing fact or mark it unknown; do not hide uncertainty in a
confident recommendation.
