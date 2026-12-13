# Frame / workflow crosswalk

**Branch:** `arena/2e7ff539-monienaija` · **base:** `aa6e706`
**Last updated at:** `2564ad6` (Slice A + B directory adoption)

Two independent fields per row, as required. They are not the same question and must not be
collapsed into one status:

- **Implementation** — `not started` · `partial` · `implemented`
- **Acceptance** — `not verified` · `fixture-tested` · `real-browser integrated` · `blocked`

"Implemented" says the code exists. It never implies the workflow was accepted end to end.
"Real-browser integrated" is the strongest acceptance available in this environment and still
means *client* acceptance through the normal entry point — not backend integration, because the
backend cannot boot here (see *Environment*).

---

## Shared foundation (Slice A)

| Capability | Implementation | Acceptance | Evidence |
|---|---|---|---|
| Loading state, retained context | implemented | real-browser integrated | gallery X01; used in inst + agent directories |
| Empty state (successful read) | implemented | real-browser integrated | 3 screens |
| Failure state, distinct from empty | implemented | real-browser integrated | 3 screens |
| Denied, names required function | implemented | real-browser integrated | gallery X03 |
| Validation, per-field + retained draft | implemented | fixture-tested | gallery X04 |
| Dependency unavailable ≠ zero | implemented | real-browser integrated | gallery X05 |
| Uncertain write, reconcile-only | implemented | fixture-tested | gallery X06 |
| Stale conflict, both versions | implemented | fixture-tested | gallery X07 |
| Unsaved marker | implemented | real-browser integrated | gallery X08 |
| Saved result receipt | implemented | fixture-tested | gallery RESULT |
| Exact naira / basis points / labelled zone | implemented | real-browser integrated | gallery X05 block |
| Searchable permission-scoped picker | implemented (pre-existing) | not verified | `ServicingTargetPicker` |
| Data table pattern | partial | not verified | per-screen tables; no shared component |
| Responsive layouts | partial | not verified | pilot CSS on 3 screens only |

## Directories

| Screen | Implementation | Acceptance | Notes |
|---|---|---|---|
| Customer Directory | implemented | real-browser integrated | 3 outcomes distinguished; 12 checks |
| Institution Directory | implemented | real-browser integrated | 4 outcomes; 10 checks; failed-refresh data loss fixed |
| Agent Network Directory | implemented | real-browser integrated | 4 outcomes; 9 checks; unnamed Agent labelled not guessed |
| Directory detail panels (agent record, outlets, limits) | partial | not verified | inline boxes remain; not yet migrated |

## Customer journeys (Slice C) — not started

Customer 360 completion, permitted servicing, confirmation, persisted/reopened result: **not
started**. Customer 360's existing depth is intact and untouched.

## Agent journeys (Slice D) — not started

Onboarding/servicing, funding initiation, independent approval, separate execution: **not started**.
Funding authorisation model untouched and not modified.

## Remaining modules (Slice E) — not started

Pricing, commissions/rewards, finance, ledger/reversals, reconciliation, compliance/KYC, support,
notifications, administration. All: implementation `not started`, acceptance `not verified`.
Existing screens in these modules were not modified in this slice and are not claimed here.

---

## Environment and its limits on acceptance

1. **Backend cannot boot.** It refuses to start while financial dependencies are unverified
   (`financial_dependencies_not_ready`). Every acceptance run stubs the API at the browser network
   layer, following the repository's own `admin-web-browser-acceptance.cjs` precedent. Reports
   record `api.origin` and `backendBooted:false`.
2. **What that means.** A production frontend bundle fed fixtures proves the client renders and
   behaves correctly for known shapes. It does **not** prove the server produces those shapes,
   that writes persist, or that a second session sees them. No row above claims otherwise.
3. **CI on this branch, honestly:** Admin Web job **green**. `Backend (isolated PostgreSQL suites)`
   is **failing** at `55bf2f8`, while the same job passed on the base `aa6e706`. This branch touches
   zero backend files (`git diff --name-only aa6e706..HEAD` filtered to non-admin-web/docs/scripts
   is empty), and the job log blob host is outside this sandbox's egress so the cause cannot be
   read from here. Recorded as **unexplained, not attributed to this branch, not reproduced
   locally** (no PostgreSQL in the sandbox).
