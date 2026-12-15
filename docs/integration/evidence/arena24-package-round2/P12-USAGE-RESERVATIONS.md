# P12 — Limit usage & reservations (Agent), connected read

Branch `arena/2e7ff539-monienaija`. Local only. Nothing pushed, granted, or sent.

## What was built
- `apps/admin-web/src/screens/authenticated/AgentLimitUsagePanel.tsx`: read-only panel for one Agent.
- `AgentLimitAssignmentFlow.tsx`: the dead text "Use Usage & reservations below" is replaced by a real control, **Inspect usage & reservations** (`aria-expanded`), that opens the panel below the summary. The panel resets when the Agent changes.
- The P11 Reason field is removed. The assignment DTO has no reason field, so nothing persisted it.

## Contracts used (verified in source)
- `GET /internal/limit-usages?principalType=AGENT&principalId=<id>&page&limit` (`limit.view`)
- `GET /internal/limit-reservations?principalType=AGENT&principalId=<id>&page&limit` (`limit.view`); the response carries `stale` and `staleThresholdMinutes`.
- No write is sent. No release action exists on the screen. No remaining balance is computed.

## Rules applied
- A failed read shows an error. It is never rendered as an empty list.
- An absent amount shows "Not reported", never 0.
- An empty result is a successful read with no records and is worded as not a zero balance.
- A stale reservation is labelled "Diagnostic only; age alone is not proof that the reservation is orphaned. No action is taken here."

## Browser run (1440px, admin-web 5185, API 3100, DB 5433, SUPER_ADMIN)
Script: `tools/p12-usage-run.cjs`.
- Populated: 1 usage row, 1 reservation, stale note shown, 0 release buttons, 0 "remaining" labels. Capture `assets/p12-agent-usage-populated-1440.png`.
- Reopened after full reload: same usage row and stale note.
- Empty (Agent `9b807e34-bead-4f23-b029-1c75a8085429`): both empty states shown, no "0 minor" text. Capture `assets/p12-agent-usage-empty-1440.png`.
- Forced failure (browser route fulfil 500, nothing reaches the server): error shown, empty state absent. Capture `assets/p12-agent-usage-error-1440.png`.
- Writes sent: none (login only).
- Observation: each open sends each read twice (development double effect). Not a correctness fault; recorded for the performance review.

## Disposable fixture (test database 5433 only, not production data)
One `limit_usages` row (`5fd9bdab-2461-4dc1-8289-ce310a5cc929`) and one RESERVED `limit_reservations` row (`364e3dfe-29fc-4659-b6d4-1315962ac94d`, reserved 3 hours before insert, key `P12-SYN-STALE-1`) for synthetic Agent `4461abe3-ae8c-401d-a70f-549e91a4fa5c` on profile `SYN_AGENT_LIMIT_P11`. Inserted by `/tmp/p12/seed.cjs`.

## Tests
- `apps/admin-web/__tests__/arena24-p12-agent-usage-panel.test.tsx`: AGENT-scoped reads only, no POST; error not shown as empty; "Not reported" for absent amounts; stale flagged diagnostic only; no release control; no read without `limit.view`. 4/4.
- Related limit suites (diagnostics, agent limit safety): 17/17 with the new suite. `tsc --noEmit` exit 0.

## Frame status
P12: layout partial, API wired-read, browser driven (real backend), dependency: a standalone page is not built. It is reached from the Agent flow only; owner to decide whether a separate page is required.
P13: no reason input (review only). P14: the usage link is now wired and browser-checked here.

## Not re-run
The P11/P13 save journey was not re-run after the Reason field was removed. The change is a removal only, and tsc passes. A re-run would post another assignment, so it is left for a deliberate run.

## Conformance and evidence distinctions (added)
- Design check: the approved design (DESIGN-COVERAGE, WORKSPACE-STATE) specifies read-only semantics and states X01–X08. It names no standalone route. Diagnostics stay a section inside `limitAssignments`, matching the A18 precedent. No route conflict exists; no standalone page is required by the frame.
- The usage and reservation rows are directly inserted synthetic read fixtures. They prove that the diagnostics read and render such rows. They do not prove that real financial operations create those rows correctly.
- Forced failure induction: a Playwright route handler on `**/internal/limit-usages?*` fulfilled HTTP 500 with a synthetic message, in the browser context only. The request never reached the server; the server state was unchanged.
- Reason-input removal is covered by `apps/admin-web/__tests__/arena24-p13-reason-removal-payload.test.tsx` (no reason control; payload exactly `{limitProfileCode, subjectType, subjectId}`). No additional assignment was posted.
