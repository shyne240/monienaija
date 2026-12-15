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
