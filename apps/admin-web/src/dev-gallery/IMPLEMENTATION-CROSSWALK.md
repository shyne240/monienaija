# Frame / workflow crosswalk

**Tested revision:** `d258b4c` on `arena/2e7ff539-monienaija`, branched from `aa6e706`.
**Base reconciled:** checkout was clean at `aa6e706`, no stashes, one worktree, only untracked
`design-proposals/` (historical Arena 20-24 artefacts, deliberately preserved, not copied).

Status vocabulary, as required by the brief:

- **Implemented + browser-verified** — live in the app, exercised in real Chromium on this revision
- **Implemented, acceptance open** — code exists, the full operator journey is not yet verified end to end
- **Blocked** — waiting on a named contract or environment dependency
- **Not yet implemented** — not started

---

## Shared foundation (Slice A)

| Ref | Frame / capability | Status | Evidence |
|---|---|---|---|
| X01 | Loading state, retained context | Implemented + browser-verified | gallery frame X01, `/tmp` run d258b4c |
| X02 | Empty state (successful read, nothing found) | Implemented + browser-verified | gallery X02 |
| X03 | Denied, names required function | Implemented + browser-verified | gallery X03 |
| X04 | Validation, per-field + draft retained | Implemented + browser-verified | gallery X04, interaction exercised |
| X05 | Dependency unavailable, **not zero** | Implemented + browser-verified | gallery X05 |
| X06 | Uncertain write, reconcile-only | Implemented + browser-verified | gallery X06 |
| X07 | Stale conflict, both versions | Implemented + browser-verified | gallery X07 |
| X08 | Unsaved changes marker | Implemented + browser-verified | gallery X08 |
| — | Saved result receipt | Implemented + browser-verified | gallery RESULT |
| — | Exact naira / % / labelled timezone | Implemented + browser-verified | gallery X05 amounts block |
| — | Failure kept distinct from empty | Implemented + browser-verified | gallery FAIL frame |

Note on scope of "browser-verified": these are verified *as components* in a real browser, on a
development-only route. They are not yet wired into the 168 product frames — that is what the
module slices do. Reporting them as product acceptance would be false.

## Navigation and shell

| Ref | Capability | Status | Note |
|---|---|---|---|
| — | Seven-section navigation | Exists, unchanged | `Layout.tsx` sections; 35 destinations |
| — | Eleven role dashboards retained | Exists, unchanged | Not redesigned, per brief |
| — | Permission-composed menu | Exists, unchanged | `canAccessAdminView` over real function codes |

## Module coverage — not yet started

All ten modules (00 blueprints through 09 notification administration) are **not yet
implemented** beyond the shared foundation above. The package's 168 primary frames remain to be
worked through in the dependency order set by the brief.

---

## Environment findings that shape the plan

1. **Real browser now available.** Chromium 153 (`@sparticuz/chromium`) runs with
   `LD_LIBRARY_PATH=/tmp/al2023/lib`. Every prior round in this session recorded browser capture
   as impossible; that is no longer true, so browser acceptance is now the standard for this work.
2. **Backend cannot start.** The NestJS API refuses to boot while financial dependencies are
   unverified (`financial_dependencies_not_ready`). Browser acceptance therefore runs against
   stubbed API responses at the network layer, following the repository's own established
   `admin-web-browser-acceptance.cjs` pattern. This is client acceptance, not server acceptance,
   and every report says so.
3. **`tokens.css` scope is a production invariant.** Its custom properties may exist only on
   `.mn-shell`, `.mn-login`, `.mn-dir-header`, `.mn-dir-panel`, enforced by
   `m1-style-isolation.test.tsx`. New surfaces either live inside those scopes or bridge tokens
   locally. I broke this once and reverted rather than weakening the test.
