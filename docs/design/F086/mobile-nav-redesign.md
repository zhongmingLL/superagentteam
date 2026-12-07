# F086 mobile navigation redesign

Status: design review
Screens: `mobile-nav-drawer-390.png` (drawer), `mobile-nav-swipe-390.png` (page swipe)

## Problem

- On mobile the left nav rail is hidden. The drawer’s nav row has Threads / Tasks / Memory / Settings, but no Schedule.
- The current row is four tiny icon+label buttons; adding a fifth makes it more cramped and the two disabled placeholders compete with real destinations.
- There is no touch gesture for switching between the three real mobile surfaces.

## Proposal

### Drawer navigation

- Primary row: **Threads / Schedule / Settings** as three equal cards (icon + label, active pill).
- Secondary “更多” section: Tasks and Memory remain visible but marked “尚未开放”; they no longer compete with primary destinations.
- Active state is derived from `location.pathname` (`aria-current="page"` on links).
- The Schedule card opens `/scheduled` and closes the drawer.

### Swipe between surfaces

- On mobile, the main content supports horizontal swipe between **Threads `/` → Schedule `/scheduled` → Settings `/settings`**.
- Threshold: ~50px horizontal, must be more horizontal than vertical; ignore gestures starting inside inputs/textareas/scrollable lists.
- At the edges, no wrap-around; swipe right from Threads and left from Settings are no-ops.
- The top compact nav and drawer active state follow the page.
- Add three page dots + a first-use hint “← 左右滑动切换页面 →”; the hint can be dismissed and should not show on every page.
- Swipe is additive: all destinations remain reachable by tap/links, so no gesture-only path.

### Why this shape

- Three real destinations fit comfortably at 390px; disabled Tasks/Memory move to a secondary section instead of being fake peers.
- Swipe matches the mental model of adjacent top-level surfaces, not thread-list item navigation.
- The top nav already exists on mobile landing/standalone pages; swipe makes it feel like a page deck rather than a hidden route.

## Implementation mapping

- `ThreadSidebar`: add Schedule `Link`, derive active state from pathname, restructure mobile nav into primary/secondary sections.
- `AppShell`: add touch handlers on the mobile content area for non-thread routes; `navigate` to previous/next surface; keep horizontal scroll areas working (ignore when target is input/textarea or horizontal scroller).
- CSS: reuse `st-mobile-hub-nav`; add drawer primary/secondary styles and page dots/hint.
- E2E: drawer contains Schedule; mobile `/` → Schedule via tap; swipe left from `/` lands `/scheduled`, swipe right returns `/`; 390 screenshots.

## Open questions

1. Should Tasks/Memory stay visible as “尚未开放” (recommended) or be hidden until implemented?
2. Swipe boundaries: no wrap-around (recommended) vs cycle?
3. First-use hint: dismissible once per session (recommended) vs always visible?
