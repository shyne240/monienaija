# Frame / workflow crosswalk

**Branch:** `arena/2e7ff539-monienaija` · **base:** `aa6e706`
**Last updated at:** `a4e836d` (Slice D — funding workflow B1–B3, C1, C3)

Two independent fields per row, as required. They are not the same question and must not be
collapsed into one status:

- **Implementation** — `not started` · `partial` · `implemented`
- **Acceptance** — `not verified` · `fixture-tested` · `real-browser integrated` · `blocked`

"Implemented" says the code exists. It never implies the workflow was accepted end to end.
"Real-browser integrated" means the client was driven through its normal entry point by a real
browser. Since Slice D it can also mean **the client against a real API and real PostgreSQL**, and
where it does, the row says so. Rows accepted before Slice D were driven with the API stubbed at
the browser network layer, and are labelled **fixture-tested** or **mocked-API** rather than
upgraded by association — a fresh browser context proves frontend reopening behaviour, not server
persistence.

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

## Customer journeys (Slice C)

| Capability | Implementation | Acceptance | Notes |
|---|---|---|---|
| Customer 360 record depth | implemented | real-browser integrated | profile, KYC, eligibility, class, readiness, wallet, transactions, notifications |
| Exact naira in record | implemented | real-browser integrated | ₦157,500.50 balance, ₦25,000.00 transaction |
| Class of service resolution | implemented | real-browser integrated | **defect fixed**: printed `undefined (undefined)` on an unexpected envelope |
| Permission-scoped panels | implemented | real-browser integrated | restricted is named, never blank or zeroed |
| Reopen in a fresh session | implemented | real-browser integrated | same confirmed values, 1 history row |
| Servicing writes (status, class, notification send) | partial | not verified | read-side panels verified; **write journeys need a persisting backend and are not claimed** |
| Confirmation before send | implemented | fixture-tested | preview panel exists; not exercised end to end |
| Persisted/reopened result of a WRITE | partial | **blocked for Slice C journeys** | Slice D proves the backend persists writes, but not *these* writes: Customer 360 servicing writes were not re-driven |

## Agent funding workflow (Slice D) — frames B1–B3, C1, C3

Evidence: `docs/integration/evidence/arena24-slice-d/`. All "real-browser integrated" rows below are
**real-backend integrated** — real API, real PostgreSQL, no route interception.

| Frame / capability | Implementation | Acceptance | Notes |
|---|---|---|---|
| B1 Choose an Agent by business name | implemented | real-browser integrated | search + status filter on real `GET /internal/agents`; eligibility from real `financial-position` reads |
| B1 eligibility verdicts | implemented | real-browser integrated | non-ACTIVE → ineligible; unreadable position → **unknown**, unselectable; never a green tick over an unperformed check |
| B1 pre-check wallet attribution / class capability | **blocked** | blocked | no read contract exists. Declared on screen; API fails closed (`403 SERVICE_NOT_PERMITTED`, recorded) |
| B2 Prepare request (naira → kobo) | implemented | real-browser integrated | `1250.50` → `125050` minor units, read back from the API |
| B2 approver preview | implemented | real-browser integrated | built from the submitted values, cannot drift |
| B2 fees / commission estimate | **blocked** | blocked | no pricing contract at prepare time; shown as "Not estimated here" |
| B3 Review before submit | implemented | real-browser integrated | exact values in naira + minor units, three attestations, submit gated |
| B3 "agent float after posting" projection | partial | not verified | shown as **not shown**, with reason; deliberately not computed |
| Submit a funding request (maker) | implemented | real-browser integrated | UI click → `201 POST …/fund-request` |
| Independent approval (checker) | implemented | real-browser integrated | UI click → `201 …/approvals/{id}/approve`; approver ≠ requester in the audit trail |
| Separate execution (checker) | implemented | real-browser integrated | UI click → `201 …/execute`; `EXECUTED / CONSUMED` |
| Persisted result of the write | implemented | real-browser integrated | balance `0 → 5,000,000 → 5,125,050`, exactly two postings, no double-post |
| C1 queue as primary destination | implemented | real-browser integrated | moved from Administration to a leading "Decide" section; no grant widened |
| C1 decision window | implemented | real-browser integrated | remaining time from server `approvalExpiresAt`; 5 cases pin the countdown |
| C1 never a bare identifier | partial | real-browser integrated | business name unreadable without `agent.view`; row names the short id **and says why** rather than passing it off as a name |
| C3 journal receipt in the queue | implemented | real-browser integrated | `journalId` shown where the decision is read; withheld stated when withheld |
| B4 Result-and-reopen frame | partial | not verified | functionally carried by retained-instruction + recovery controls; **not drawn to the frame** |
| C2 Request detail frame | partial | not verified | carried by the existing checker panel; **not drawn to the frame** |
| Masked identifiers (`AG-••••1042`, `FR-••••9182`) | not started | not verified | API sends full values; masking not implemented |
| C1 badge counts + grouped queue | not started | not verified | one flat server-filtered list |
| Agent onboarding / servicing journeys | not started | not verified | not in this slice |

## Remaining modules (Slice E) — not started

Pricing, commissions/rewards, finance, ledger/reversals, reconciliation, compliance/KYC, support,
notifications, administration. All: implementation `not started`, acceptance `not verified`.
Existing screens in these modules were not modified in this slice and are not claimed here.

---

## Environment and its limits on acceptance

1. **The backend now boots, on a disposable local configuration.** This section previously said it
   could not. That was wrong for this sandbox: `dist/main.js` still refuses to listen while
   financial dependencies are unverified (`financial_dependencies_not_ready`), and that refusal is
   correct and untouched, but the supported local launcher
   (`scripts/local-dev-api-server.js` + embedded PostgreSQL) runs the real API. The blocker was a
   configuration gap, not a missing capability: `SUPER_ADMIN role is disabled or undefined in
   configuration` came from an empty `A2_FINANCE_ROLES_JSON`, and the supported
   `scripts/prepare-pg-test-env.js --create-if-missing` supplies it. See
   `docs/integration/arena24/BACKEND-BOOT-HANDOFF.md`.
2. **Two acceptance modes, never merged.** *Mocked API* — the client renders correct states for
   known shapes. *Real backend integrated* — the client works against real contracts and writes
   persist and are read back. Every run before `69a0bfa` is mode 1 regardless of how it was
   labelled; Slice D is mode 2 and carries the read-backs that prove it.
3. **CI claims are about the REMOTE revision only, and that is a different revision.**
   `Backend (isolated PostgreSQL suites)` is **failing** at remote `55bf2f8` while the same job
   passed on the base `aa6e706`. This branch touches zero backend files
   (`git diff --name-only aa6e706..HEAD` filtered to non-admin-web/docs/scripts is empty), and the
   job log blob host is outside this sandbox's egress, so the cause cannot be read from here.
   Recorded as **unexplained, not attributed to this branch, not reproduced locally**.
   **Remote CI has not seen the eleven local commits on top of `55bf2f8`.** Nothing in this
   document is a CI claim about local HEAD; local verification is the test runs recorded in the
   slice evidence directories, not a green check.
