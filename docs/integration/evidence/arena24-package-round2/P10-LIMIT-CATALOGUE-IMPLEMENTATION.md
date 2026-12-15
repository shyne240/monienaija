# P10 Limit catalogue — implementation and browser evidence

Tested code: `5a6dedb` (on top of `efa7da9`). Synthetic data only. No writes were issued in any run except the login POST.

## What changed

| Frame element | Implementation | Status |
| --- | --- | --- |
| Profile table, Status column clipped at 1440px | Registry table fits its container (`fitWidth`). Scroll width 748 equals client width 748. Details actions stacked. Codes wrap at underscores only where unavoidable. | implemented; visual deviation remains (see below) |
| "Search active profile names" | Page-scoped search on profile **code and name** only. The backend `GET /internal/limit-profiles` has no free-text parameter, so server-side name search is not offered. | implemented as page search, pending owner review |
| Per-row "Assignments" | Opens Limit assignments with the profile filter seeded (`limitProfileCode`) through navigation context. | implemented, browser-verified |
| "Propose limit rule" (renamed; see P11-P14-CONNECTED-LIMIT-JOURNEY.md) | Opens the existing governed limit-rule drawer (`POST /internal/limit-profiles/:code/rules`, `LIMIT_RULE_CREATE`, `limit.modify`). The drawer requires an existing profile code; profiles are not created there. | implemented, enabled only where `limit.modify` is held |

## Browser evidence (1440px, local admin, real backend)

- SUPER_ADMIN session: proposal button disabled, tooltip gives the entitlement reason (`limit.modify` not held). Scope refusal shown as designed.
- FINANCE_PREPARER session (documented disposable maker account): proposal button enabled; drawer shows the required "Limit profile code" field; Escape closes it without a request.
- Profile search: `zzz-none` → "No records match this search on the current page." `internal` → 1 row.
- Assignments row action: opens Limit assignments with the filter `CUSTOMER_SHARED_OUTBOUND` applied; result "0 assignments · Page 1 (no results)" is the real backend answer for that profile.
- Requests issued by these runs: GET reads and the login POST only.

## Captures (sanitised)

- `assets/p10-limit-catalogue-fit-1440.png`
- `assets/p10-limit-proposal-drawer.png`
- `assets/p10-assignments-deeplink.png`

## Remaining P10 deviations (pending owner review)

- The frame's page-level "Propose limit rule" (renamed; see P11-P14-CONNECTED-LIMIT-JOURNEY.md) button sits in the profile section header, and the live layout keeps the Configuration workflow side card and rule table below. These are implemented deviations, not approvals.
- The frame shows "Standard Agent" and "Thresholds not supplied". The seeded registry has one SYSTEM profile (`CUSTOMER_SHARED_OUTBOUND`), so the sample data differs.
- Server-side profile-name search needs a backend query parameter that does not exist yet. Dependency: a `name` or `search` filter on `GET /internal/limit-profiles`.

## P11–P14 status

Not completed in this round. The existing `LimitAssignmentScreen` covers assignment review, the usage and reservation diagnostics, and direct assignment writes gated by `limit.modify` and `agent.assign_limit`. None of P11–P14 has yet been browser-run against its frame for scoped selection, details, reopen, and refusal. Those runs remain open.
