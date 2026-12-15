# Connected limit workflow: P10 labels, P11 / P13 / P14 Agent assignment, N09 filter return

Synthetic data only. Disposable environment. Tested code: see the commit that adds this note (after `1ab57a4`, `ebe0e7a`).

## 1. P10 labels and disclosure

- Search control is labelled "Search this page", with the accessible name "Search this page (profile code and name)".
- Disclosure: "Searches code and name on the rows loaded for page N only. Other pages are not searched."
- No-match message on the profile table: "No profile on this page matches. Other pages are not searched."
- Proposal entry renamed "Propose limit rule" (aria: "Propose a limit rule for an existing profile"). The drawer creates a governed rule inside an existing profile. It does not create or configure profiles. Profile create/edit stays a separate direct `limit.modify` action, labelled as such.
- Capture: `assets/p10-labels-recap-1440.png`.

## 2. Synthetic fixture

- Profile `SYN_AGENT_LIMIT_P11` (kind AGENT, ACTIVE, enabled, NOT_CONFIGURED, no thresholds) created with the existing direct profile-create route (`POST /internal/limit-profiles`, `limit.modify`) by the FINANCE_PREPARER maker session. No rule was created and no threshold was invented.
- The seeded catalogue has no AGENT profile, so the synthetic one is the only option in the dropdown. The dropdown is the authorised, active, enabled AGENT list.

## 3. Agent assignment flow (P11 → P13 → P14)

Write contract (verified in `src/limit-catalog/limit-assignment.controller.ts`): `POST /internal/limit-assignments` with `subjectType: AGENT` needs `agent.assign_limit` for OPERATOR/SERVICE/PRIVILEGED principals. It is a single-actor supported write. No maker/checker was added or bypassed.

Browser journey, normal navigation (Products & pricing → Limit assignments):

| Step | Session | Result |
| --- | --- | --- |
| Select Agent `4461abe3-…` | FINANCE_PREPARER | Profile dropdown shows the synthetic profile. Denied note shown (no `agent.assign_limit`). Save disabled. **No write request.** |
| Select Agent | SUPER_ADMIN | Current assignment "Not configured". |
| Choose profile, Review | SUPER_ADMIN | Review shows subject, current profile, requested profile. Reason field is labelled "review only", with the note that the contract has no reason field. The reason is not sent. |
| Save | SUPER_ADMIN | `POST /internal/limit-assignments → 201`. "Recorded" notice. Register re-read. |
| Full reload, select Agent again | SUPER_ADMIN | Current assignment reads `SYN_AGENT_LIMIT_P11 (version 1)` from the server. |

Server-side refusals (API):

- FINANCE_PREPARER `POST /internal/limit-assignments` (AGENT) → **403** `FUNCTION_MISSING`.
- SUPER_ADMIN with an unknown profile code → **404** "Limit profile … not found". No assignment was created.

Captures: `assets/p11-agent-assignment-denied-fp.png`, `assets/p13-agent-assignment-review.png`, `assets/p14-agent-assignment-saved.png`, `assets/p14-agent-assignment-reopened.png`.

Recorded deviations and dependencies:

- P13 "Preview saved result" is replaced by a real save. This is an implemented deviation, pending owner review.
- The reason is not persisted. Dependency: a persisted assignment-reason contract. Not approved, not sent.
- P11 "Search by display name" is not supported. The contract accepts Agent UUIDs only.
- P11 "Inspect usage & reservations" is not wired to the diagnostics tab in this flow. P12 is not browser-verified here.
- The seeded catalogue has no AGENT profile. Dependency: profile authoring/seed for real Agent profiles.
- The synthetic assignment remains ACTIVE on the disposable Agent. It was not deactivated.

## 4. N09 delivery-filter return (separate from N02)

Bounded run, SUPER_ADMIN, Notifications → Deliveries:

- Before filter: 1 row.
- Delivery channel = SMS: 1 row.
- Inspect (`inspect-delivery-*`) opened the inspector. Closed with the first "Close" control.
- Channel after return: SMS. Rows after return: 1. Writes: none.
- Capture: `assets/n09-delivery-filter-return.png`.

This is the N09 check only. The N02 event-catalogue return (`1572667`) is a different screen and is not credited here.

## Status

- P10: labels and governed proposal entry corrected; partial pending owner review (catalogue sample data differs from the frame; server name search is a dependency).
- P11: implemented and browser-verified for selection and denial. Partial: display-name search and usage link not wired.
- P13: review implemented; reason not persisted; deviation pending owner review.
- P14: recorded state verified after reload. Partial pending the usage/diagnostics link.
- P12: not browser-verified in this batch.
- N09 filter return: verified (bounded).
