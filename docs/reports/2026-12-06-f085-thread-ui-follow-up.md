---
title: "F085 thread UI follow-up — folder browser, row density, tab border, scroll loading"
doc_kind: report
status: active
created: 2026-12-06
updated: 2026-12-06
related_features: [F085]
---

# F085 thread UI follow-up

## Delivered

- New conversation can pick a project through `GET /api/projects/browse`: parent,
  child directories, editable path, select-current; selection syncs the project list
  and path input.
- Thread rows in every sidebar view no longer render the full project path. The path
  remains available in project-group tooltips and thread settings.
- Active sidebar view tab now uses a 1px primary border (no inset underline/pill).
- Removed the 「载入更早的消息」 button; scrolling near the top auto-loads older
  messages and compensates `scrollTop` after prepending.

## API

- `GET /api/projects/browse?path=<absolute>` (default: daemon cwd).
- Response: `{ current, parent, entries: [{ name, path }], truncated }`.
- Auth: normal browser session/CSRF gate; absolute-only; `realpath` + directory
  check; directories only; 200-entry cap; no file content.

## Evidence

- Daemon: `api-projects.test.ts` 4/4; full daemon 689 passed / 5 skipped.
- Web: 49 files / 284 tests passed; typecheck + Vite build passed.
- Browser E2E: F085 1/1; full suite 47/47 in isolated 3007/3016.
- Screenshots: `docs/design/F085/`.
- Docs index: 95 feature docs / 85 BACKLOG rows.
- CI: PR #409 7/7 green; PR #410 7/7 green.

## PRs

- #409 merged `6d253cb4b` (reviewed `43768e23e` + delta `ad28162d1`).
- #410 merged `c0ef41c8e` (reviewed `1118beb8`; non-hidden directory ordering).

## Live acceptance（2026-12-05/06）

- Runtime 3005/3014 updated to `c0ef41c8e`; health `runningRevision` matches,
  bootSequence 183; `runtime status --check-write` ok.
- Real project view: rows show no project path; active tab has the 1px primary
  border; folder browser opens at `/home/ming/agent/codeteam`, supports
  parent/child/select, and syncs the selected path; after #410 normal directories
  (docs/evals/nix/...) are first and dot-directories are last.
- `queue-测试` live scroll-up: visible messages 40 → 90, `scrollTop` preserved,
  no 「载入更早」 button.
- Screenshots: `docs/design/F085/f085-live-3005-*.png`.

## Known boundaries

- Symlinked directories are not listed (`Dirent.isDirectory()` only); pass a
  symlink-resolved absolute path directly if needed.
- No create-folder or Windows drive-picker UI; Windows drive paths still work as
  absolute paths.
- Live 3005/3014 verified at `c0ef41c8e`; no test thread was created in operator data.
