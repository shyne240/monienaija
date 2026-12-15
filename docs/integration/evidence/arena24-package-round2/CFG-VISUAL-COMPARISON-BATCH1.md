# C/F/G visual comparison: batch 1 (updated after 20d0217)

Viewport 1440x1000. Reference: approved renders extracted from `google_drive/MonieNaija-Full-Size-Design-Screens.zip` (`proposed/C01..G01`), kept local in `approved-renders/cfg/` (untracked, 9.1 MB; not committed). No checksums were recorded for this extraction.

Live captures are read-only (navigation only, zero writes recorded). Fixture roles used: agent-network-manager, customer-service, operations, finance-preparer.

## Results

| Frame | Live capture | Result | Layout status | Action |
|---|---|---|---|---|
| G01 Agent directory | `assets/g01-agent-directory-live-1440x1000.png` (sanitized, synthetic data) | Directory leads; Agent/business with reference; class names from catalogue; "Open Agent"; onboarding entry. Differences: accessible status tabs kept (implemented variation); "Current scope" not implemented; design footer markers not reproduced | partial | Fixed in 865b0c0, 20d0217 |
| C15 Customer classes | `/tmp/vis2/cs-customer-classes-1440.png` (not yet published as an asset) | Two-column layout present. Heading was "Commercial dependencies" and is now "Dependency checklist". Lifecycle and rename controls moved into a closed "Manage class" disclosure. Eligibility callout is present below the rows. "Class editor proposal" footer not implemented (no supported endpoint; design limitation) | partial | Fixed in 20d0217 |
| C01 Customer directory | Not valid. The earlier `cs-customers-1440.png` captured the dashboard, not the directory | Not compared | visual-unverified | Re-capture the customer directory via the Customers group before comparing |
| F01 Trace screen | Not valid. The earlier `ops-transaction-history-1440.png` is operations Transaction History, not the F01 trace screen | Not compared. F01 lives in the Finance money-workspace Transaction trace tab (FINANCE_AUDITOR) | visual-unverified | Re-capture from the correct role and route |
| F02 Trace detail | Same as F01 | Not compared | visual-unverified | As F01 |

## Notes on what this batch does not show
- No C01, F01 or F02 comparison was made, because the captures taken earlier were of the wrong screens. They were not treated as evidence.
- Statuses stay honest: no frame here is "conforming". G01 and C15 are "partial", not owner-approved conformance.

## Drive publication (anyone-with-link reader, not discoverable)

| File | Literal URL |
|---|---|
| G01 live capture | https://drive.google.com/file/d/1llxbTi_9g_IqNBnyj4nn4AdqZVSmDkX3/view?usp=drivesdk |
| C15 live capture | https://drive.google.com/file/d/1CGamAipS6dkAaj7VACvg6luGQ_gI9-0i/view?usp=drivesdk |
| C01 live capture | https://drive.google.com/file/d/1s1jdAaIlJBkB2h6GdYOSaY2VUik4NmqQ/view?usp=drivesdk |
| F01 live capture | https://drive.google.com/file/d/1h_NhP5NwnCuuNzLJp5O8sFpM9oKPL0g6/view?usp=drivesdk |
| This batch record | https://docs.google.com/document/d/1QpOb4gFrVI5btke5xA8HqqKicO8Pgv_8/edit?usp=drivesdk |

Sharing confirmed on each file: permission `anyoneWithLink`, role reader, allow_file_discovery false.

## Round 3 addendum: F01 v2 and F02 (code SHA bb87f42, captures 96afb7c)

Drive (anyone-with-link reader, not discoverable), literal URLs:

- F01 trace v2, 1440×1000, synthetic:
```
https://drive.google.com/file/d/1jb0HZ_zcX6Lc8lt4nDY2PH0n-wii5ENm/view?usp=drivesdk
```
- F02 transaction detail, read-only auditor, 1440×1000, synthetic:
```
https://drive.google.com/file/d/1qOE3tVQb2UBPBk0roGxt0M--AvC1ZWtO/view?usp=drivesdk
```
- F02 refusal (same existing ID under a mismatched type; server 404 shown as "Transaction not found"):
```
https://drive.google.com/file/d/1V5wnvQODbA4vXvHGUVc-n4oZ9P_2UIOr/view?usp=drivesdk
```

Diagnosis of the earlier F02 failure: a probe defect, not a product defect. The History "View details" control is an `<a href="#transaction-history/<TYPE>/<UUID>">`. The probe searched for `role=button` and swallowed the error. The product path works: link → one scoped detail GET (200) → drawer → Close → reopen (200). Regression test: `apps/admin-web/__tests__/transaction-history-link-navigation.test.tsx`.

Layout status for F01 remains `partial`. Layout status for F02 is `partial` (detail and refusal verified live; not a rendered comparison against an approved F02 frame, because no approved F02 render was located in the archive).

## Round 4 addendum: F02 approved render located and compared (code 86f5c4e, capture 7cfa319)

Correction: the Round 3 statement "no approved F02 render was located in the archive" was wrong. The archive contains `proposed/F02.png` (126,128 bytes). It was extracted from `google_drive/MonieNaija-Full-Size-Design-Screens.zip` by exact member name. Its SHA-256 `f1cc147fb86e37d03f6a9c2ee4bead6ed289c08a9f82d12ab21d54df8d911dd5` matches the existing copy at `approved-renders/cfg/F02.png`. The approved archive link is:
```
https://drive.google.com/file/d/1_zUt-Ml9V5MF39ZOCMo9hdCRChA9e7WB/view?usp=drivesdk
```
The approved frame is a standalone "Transaction trace" page (Wallet transfer, "Recorded transfer", trace events, "No manual replay", "Open posted journal" and "Back to customer"). Its footer reads "NOT IMPLEMENTED", and it shows "Design preview · no request is sent".

Live surface compared: History → View details drawer for an existing synthetic Agent Funding record (read-only auditor), capture v2:
```
https://drive.google.com/file/d/1Tj3-STDvbkj-x_bGyuESMxEUTKKOxyEq/view?usp=drivesdk
```

Implemented material differences (code 86f5c4e):
- Summary header with type, reference and status pill (approved: header card).
- "Recorded transaction" rows: Amount, Status, Created, Completed, Fee, VAT, Institution, Created by, Approved by, rejection reason when present.
- Maker and checker are shown as roles. The contract returns only principal identifiers and no display name, so no name is shown and no identity lookup was added.
- Raw principal, approval, agent, customer, channel, external-reference and scope-evidence identifiers are in a labelled "Diagnostics · raw identifiers" disclosure. Audit attribution is kept.
- Trace events are built only from recorded data: Request accepted (created), Approved (time not recorded), Posted (only when a journal is linked and ledger.view is held), Completed (completed time).
- "No manual replay" statement: this read-only screen does not resubmit the transaction.
- Journal action relabelled "Open posted journal" (approved label).

Remaining differences, recorded, not implemented:
- Container: approved F02 is a standalone trace page. The live surface is the History drawer. A route change is outside this presentation pass.
- Header customer name and account reference (approved "Adaeze N. Okonkwo", "MN-DEMO-0582"): not in the History contract for this record type. Not invented.
- "Back to customer": not implemented. This Agent Funding record has no customer context in the contract.
- "Design preview · no request is sent" footer and "NOT IMPLEMENTED" footer: design annotations, not product behaviour.
- Layout status remains `partial`. Visual conformance is not claimed; functional acceptance is separate.

Live verification (code 86f5c4e, read-only auditor): list → detail (200) → Close → reopen (200) → mismatched-type refusal (404, shown as "Transaction not found"). No non-GET requests.

## Round 5 addendum: F02 wording v3 (code 040a491)

Primary rows now read "Recorded maker" and "Recorded checker", because the contract records who acted and does not establish authority. Current capture:
```
https://drive.google.com/file/d/1-aDwl8nVqh2fl4g3sN38h5Seawh61-ux/view?usp=drivesdk
```
Standalone trace page capture (Round 5): `https://drive.google.com/file/d/1pW8elQkHBeMnDhUw9tj-0nwCB23gM7q5/view?usp=drivesdk`
