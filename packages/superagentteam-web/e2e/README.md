# F064 browser E2E

Real-browser coverage for the SuperAgentTeam Hub. The harness starts a fresh
`mkdtemp` data dir, seeds two threads, runs an isolated runtime on `3007/3016`
in preview mode, and cleans up on exit. It never reads the operator runtime data
dir or ports `3005/3014`.

## Run

```bash
npm run build --workspace @superagentteam/daemon --workspace @superagentteam/web
npx playwright install chromium
npm run e2e --workspace @superagentteam/web
```

`npm run e2e:install --workspace @superagentteam/web` installs Chromium if needed.

## Scope (F064a)

- `tests/f052-markdown.spec.ts`: GFM table, fenced code, task list, mention.
- `tests/f062-thread-cache.spec.ts`: IndexedDB snapshot while the messages API is
  slow; `到最新` FAB; scrolled-up position across reload.

The stack uses fixed test ports `3007/3016`; stop any developer stack on those
ports before running. Playwright artifacts go to `e2e/test-results/`.
