# F087 hold-ball message redesign

Status: design review
Mock: `hold-message-redesign.html` · 1440 `hold-message-redesign-1440.png` · 390 `hold-message-redesign-390.png`

## Current problems

1. The waiting message is raw multi-line system text: reason, condition, timestamps and next step all have the same weight.
2. A separate `HoldCard` above the message list repeats the same hold. One hold appears twice.
3. Absolute timestamps only; no countdown or progress, so an active wait is hard to scan.
4. `timer` / `command` / subject / expected signal are plain strings, not scannable chips.
5. Command status and output are buried in prose, not shown as execution state.
6. Cancel is a generic button detached from the hold object.

## Clowder reference

Clowder renders a hold as a **connector message in the timeline**, not as a separate panel:

- same message shell as normal messages (name, time, bubble), so it does not feel bolted on;
- one visual object per hold;
- status is textual and compact; terminal states replace the cancel action;
- cancel lives in the message footer, with one owning card for duplicate messages;
- managed command gets an execution card (status/elapsed/output), not only prose.

## Proposed SAT design

Replace the top `HoldCard` with an inline `HoldMessage` rendered from the existing
`msg:hold:<holdId>:waiting|wake|terminal` messages:

- `MessageList` detects `extra.hold.kind` and renders `HoldMessage` instead of plain `MessageContent`.
- Active hold data is joined from the existing holds store by `holdId`; the message extra is the fallback/history.
- One hold = one visual object. The waiting message becomes the hold card; no duplicate top card.
- Terminal (`wake`/`terminal`) messages render their own compact terminal state.
- If the waiting message is outside the loaded page, a slim active-hold strip can remain as a fallback (only for holds without a visible waiting message).

### Anatomy

1. Header: `hold-ball` icon + name + relative time + status pill (`等待中` / `运行中`).
2. Title: `reason` (the human question being waited on).
3. Chips: mode, `waitFor.subject`, `waitFor.expectedSignal`; command adds cwd/timeout.
4. Timer: countdown + thin progress bar + absolute deadline.
5. Command: dark code block with argv, live status/elapsed, output tail in the wake message.
6. Next step: `唤醒后 → ...` one line, muted.
7. Footer: compact hold id + single cancel action; confirmation replaces the action inline.
8. Terminal: status pill (`已唤醒` / `已取消` / `已过期`), result summary, no dead buttons.

### Responsive

At 390px: countdown stacks, chips wrap, footer keeps one cancel action; no horizontal scroll.

## Implementation notes

- New `packages/superagentteam-web/src/components/holds/HoldMessage.tsx` (presentation) + `hold-message.css` or tokens in `global.css`.
- `MessageList` gets active holds + `onCancelHold`; hold messages bypass normal markdown rendering.
- `ThreadPage` stops rendering `HoldCard` above the list except as the fallback strip.
- Tests: hold message states (timer/command/confirm/terminal), `MessageList` integration, 1440/390 browser e2e screenshots.
- Keep `HoldCard` component only if the fallback strip needs it; otherwise delete to avoid two designs.

## Open questions for review

1. Keep a slim active-hold strip when the waiting message is outside the loaded page, or only rely on the timeline?
2. Should terminal wake messages collapse the output tail by default (expand for full tail), or show it open?
3. Is `hold:<id>` in the footer useful, or should it be replaced with "单槽 / 1/1" capacity only?
