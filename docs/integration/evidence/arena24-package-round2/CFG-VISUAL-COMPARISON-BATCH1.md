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
