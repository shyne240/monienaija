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
| Reopen (inspector and Test-Send) | FINANCE_AUDITOR | Verified in batch 8 (`4f97a71`, harness mode `fa-reopen`, read-only; Test-Send not submitted). |
| Result rules aside (two-column layout after fix) | SUPER_ADMIN | Verified at 1440 px. |
| Provider configuration stage card and credential line | SUPER_ADMIN | Stage card verified at batch 3–4 with the retired wording "Stored keys are never returned after save" (superseded; see below). The current line (`ProviderConfigurationWorkspace.tsx`, `provider-credential-handling`) reads "Credential handling: the key value is write-only and is not returned after save." Re-verified in batch 7 (`3e88d11`, SUPER_ADMIN and FINANCE_AUDITOR). |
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
- N14 (saved-send record card): the card was committed in `3f2261f` with a jsdom test (reopen by GET,
  no POST). That test passes at HEAD (61/61). Browser evidence is fixture-intercepted for the send and
  preview POSTs only; the history panel and access checks are real API. No persisted send record was
  created, and real populated-record reopen is not verified. Earlier notes that Arena35 made no
  Customer 360 changes were not re-verified from this repository and are withdrawn.
- No reopen or revalidate action is offered. None exists in the backend contract for these records.
- Arena33 R8 client-validation fix (`1bc383580f8eaaafd31cf4bb03792ba1a0e1788f`): integrated at
  `5f02cd4` after independent review. Backend request-time validation remains open.

## Publication status

Browser results above are recorded as verified for the roles and states named. Publication to
Drive is separate: the captures and this note are uploaded in the next step, and the URLs are
recorded in the index and the overlay after upload. Until then, these captures are local only.

## Supersession record (Drive, batch 8)

The Drive files below were checked against local captures and superseded. The superseded files
were made private, so links already shared will no longer open. They are not restored.

| Superseded file (Drive id) | Problem | Replacement |
| --- | --- | --- |
| `1-B0xkNNwHsnrT4EbASnKuwGMJ0_d0HR9` (named "result card") | Byte-identical to the batch 3–4 inspector capture (md5 `20400a5d…`), not a result card. | `1PH_knzlU4AUt80rwMze8fJ4z8kfe9xaV` (batch 8 result card, md5 `8ed2c3c0…`) |
| `1NvSdw-Bd6xsU7-7rLrF37s1GQh2Pe_xP` (provider stage card) | Shows retired credential wording. | `1GerfAsKCmIwo0n2o69PwG4E4ISApnwkc` (batch 8, md5 `06476043…`) |

Batch-8 checks run in this round (harness `scripts/arena24-notification-browser-checks.cjs`, no
writes, fixture-intercepted N14 send only): `captures`, `fa-reopen`, `n20` (both roles); N14 panel
captures re-run with the saved card asserted in the viewport before capture.
