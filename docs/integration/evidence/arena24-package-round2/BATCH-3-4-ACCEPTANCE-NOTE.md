# Arena 24 — Notifications batches 3–4: browser acceptance and publication note

Code under test: `04d9494` (batch 3), `97ed536` (Result rules layout and acceptance record),
`b7ff1cd` (batch 4: change result card and provider credential line). Admin-web dev server,
1440 px viewport, Chromium.

## Method

- Read-only probes. They open tabs and inspectors and close them. They never click Save, Approve,
  Reject, Execute, Submit, Send or Activate.
- Every POST, PATCH, PUT and DELETE response was recorded. All runs recorded `writes: []`.
- Redacted captures: the page is captured with Playwright's mask over every element whose text
  contains a UUID. Identifiers are masked at the DOM level, not edited into pixels.

## Browser results

| Check | Role | Result |
| --- | --- | --- |
| Inspector CURRENT \| PROPOSED (saved gate vs proposed gate) | SUPER_ADMIN | Verified. EMAIL gate: Disabled · differs → Enabled. |
| Inspector CURRENT \| PROPOSED | FINANCE_AUDITOR | Verified on open. |
| Stage card: Approval, Application, Delivery kept separate | SUPER_ADMIN, FINANCE_AUDITOR | Verified. |
| Result card per change status (7 rows) | SUPER_ADMIN | Verified. "Applied" only for APPLIED status; "Message sent: No" in every row; active version "Not loaded" on the Approvals tab, where template channels are not loaded. |
| Reopen: close inspector then open same row | SUPER_ADMIN | Verified (same comparison). |
| Reopen: Test-Send, Overview, then Test-Send again | SUPER_ADMIN | Verified. |
| Reopen (inspector and Test-Send) | FINANCE_AUDITOR | **Not exercised.** |
| Result rules aside (two-column layout after fix) | SUPER_ADMIN | Verified at 1440 px. |
| Provider configuration stage card and credential line | SUPER_ADMIN | Verified. Credential line: "provider API keys are write-only. Stored keys are never returned after save." (wording taken from the workspace). |
| Breadcrumb and heading follow the active tab | SUPER_ADMIN, FINANCE_AUDITOR | Verified. |
| Writes during the runs | all | None recorded. |

## Refusal evidence

- FINANCE_AUDITOR Test-Send write refusal: **reused** from the earlier N11 UI-disabled evidence
  (Drive, see the N11 entry in the index). Not re-run in this batch.
- No new backend refusal was tested. The change result card and stage card are display-only.

## Navigation variation

Provider settings is reached as Providers › Provider configuration. This is a documented
navigation variation. The supported flow is unchanged. No new sidebar route was added.

## Limitations and open items

- N05, N18 and N21 focused review pages are **not** implemented. The inspector already carries the
  CURRENT | PROPOSED table, stage card and result card. The separate page is still open.
- N03 (side-by-side editor and preview) and N07 (Push surface, provisioning tasks card) are not
  implemented. Push stays Not supported. No provisioning contract is recorded.
- N14 (saved-send record card) depends on Arena35's current handoff. Requested through the master
  chat; not received at the time of writing.
- No reopen or revalidate action is offered. None exists in the backend contract for these records.
- Arena33 R8 client-validation fix (`1bc383580f8eaaafd31cf4bb03792ba1a0e1788f`): pending
  independent review and integration. Not merged, not duplicated.

## Publication status

Browser results above are recorded as verified for the roles and states named. Publication to
Drive is separate: the captures and this note are uploaded in the next step, and the URLs are
recorded in the index and the overlay after upload. Until then, these captures are local only.
