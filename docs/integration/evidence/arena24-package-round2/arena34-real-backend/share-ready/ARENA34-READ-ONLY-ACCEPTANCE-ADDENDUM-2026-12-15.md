# Arena 34 read-only acceptance addendum — Admin Web

- **Date:** 2026-12-15 (UTC)
- **Branch:** `arena/dcf6c215-monienaija` (**active**)
- **Acceptance type:** guarded local-browser reads and responsive checks; no business-data writes
- **Evidence:** [`../20261215T234714Z/report.json`](../20261215T234714Z/report.json)

## Executive result

The guarded browser journeys passed on the **locally modified checkout** for the CUSTOMER_SERVICE, COMPLIANCE, and RISK_FRAUD roles. The checks covered support queue state handling, read-only compliance/provider/tier-policy views, fraud-case review, directory-filter retention across navigation, role-based navigation visibility, modal focus behavior, and viewport widths from 320 px through 1440 px.

**This is not a final acceptance of the published commit `41b049ca4b62d8eef7475d67e1f6cd2a53d05935`.** The app at `127.0.0.1:5185` was a live Vite development server rooted in the local checkout, had no immutable build-SHA identifier, and served source containing both local-only fixes described below. The origin branch reference remained at the published SHA while the browser-tested checkout was at `cc01d3d1226da30902efb0beaccd5aac1c46abaa`. Therefore the browser results apply to the local follow-up source only; earlier pre-fix smokes are not retroactively certified against the published SHA.

The production build, TypeScript check, formatting check, and diff check passed. The full Admin Web Jest run was **not clean**: 5 tests failed across 4 suites. A later comparison ran only those five named cases at both the published parent and continuation. All five failed at both revisions with the same failure signatures, supporting that these specific failures predate the local continuation commits. No lane-caused regression was found in those five comparisons. This does not establish that every other test is unchanged or passing.

## Read-only and privacy boundary

- The browser guard allowed only loopback app/API origins, ordinary reads, and the local-admin-session login POST. It would abort any other API write. **Zero non-login API write attempts** and zero unexpected-origin attempts were observed.
- The support loading delay and one 503 response were injected for a GET in the browser route only. The retry then recovered from the normal local read; the backend was not instructed to fail or mutate.
- A message draft was entered only to exercise the unsaved-change prompt, preserved with **Keep editing**, cleared, and discarded before the drawer closed. No message, status change, assignment, case action, institution action, provider request, policy proposal, or transaction was submitted.
- No seed command or fixture creation was run. The evidence contains no credentials, tokens, customer/institution IDs or names, ticket subjects, or raw response payloads. No screenshots were saved.
- The local-admin-session login is the sole permitted non-read request; this report does not claim that the authentication session itself is write-free.

## Journey results

| Role / surface                             | Result                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CUSTOMER_SERVICE — Support Inbox**       | Desktop read returned 6 rows; status/search narrowing returned 3 rows. Detail-drawer focus, local draft retention/cancel, trigger focus restoration, successful empty state, retained filter during a delayed loading state, a browser-injected 503 error state, and retry recovery all passed.         |
| **COMPLIANCE — governance and case queue** | Provider page showed published routing version 0. Tier-policy head was version 0 with no proposals. The compliance queue returned 3 rows; case drawer focus containment, Escape dismissal, and focus restoration passed. The mobile queue also returned 3 rows.                                         |
| **COMPLIANCE — Institution directory**     | Search and REGISTERED status were set, an institution workspace was opened, and returning to Directory restored both filters with one matching row. Verified at 1440 px and 390 px. No search term or institution identifier is included in the evidence.                                               |
| **RISK_FRAUD — Fraud case lookup**         | FRAUD-scoped queue returned 2 rows on desktop and mobile. The desktop case drawer contained focus; Escape closed it and returned focus to the trigger.                                                                                                                                                  |
| **Role gates**                             | CUSTOMER_SERVICE showed Support only among the tested protected routes. COMPLIANCE showed Compliance cases, KYC providers, and Institutions, but not Fraud or Support. RISK_FRAUD showed Fraud only among those tested routes. The same unauthorized-item exclusions were checked in the mobile drawer. |
| **Mobile navigation**                      | At 390 px, the drawer received focus, Escape restored focus to the menu toggle, authorized navigation closed the drawer, and the document width remained 390 px for all three roles.                                                                                                                    |
| **Support responsive matrix**              | At 320, 390, 768, 1023, 1024, and 1440 px, document/body width matched the viewport. The wide queue table remained in its local horizontal scroll region; the compact top bar switched off at 1024 px.                                                                                                  |

## Local fixes made and verified

1. **Directory filter continuity** — `7f3142fdc0d1454ca4355ce21648af84c811a9bf` keeps only search/status view state in a `WeakMap` keyed by the in-memory authenticated principal. This restores an operator's directory context after the directory component unmounts for an institution workspace; it uses no browser storage or API write. Desktop and mobile workspace round-trips passed.
2. **Compact viewport containment** — `cc01d3d1226da30902efb0beaccd5aac1c46abaa` applies `overflow-x: clip` to the compact shell so wide support tables do not widen the document while the named table scroll region remains usable. The 320–1023 px support checks and desktop boundaries passed.

## Targeted Jest failure comparison

Only the five test cases that failed in the earlier full Jest run were selected for the exact parent-versus-continuation comparison. The four test files were verified identical between parent `41b049ca4b62d8eef7475d67e1f6cd2a53d05935` and continuation `7d33d3610edeeb1b48f0444e91f6bbcd5a310c39`. Each exact-filter run selected five cases: **0 passed, 5 failed**; the other 44 cases discovered in those files were filtered out. No full-suite rerun was performed.

**Scope deviation disclosure:** before the exact parent run, an initial parent-revision test-name pattern was too broad and selected 35 cases in the same four files (30 passed, 5 failed; 14 were filtered out). This exceeded the intended five-test-only parent-run scope. That broad run is excluded from the attribution conclusion; I then ran the exact five full-title cases separately at both parent and continuation. This deviation is recorded for transparency.

| Test file / case                                                                                                 | Parent `41b049ca…` | Continuation `7d33d36…` | Same observed failure                                   |
| ---------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------- | ------------------------------------------------------- |
| `ordinary-agent-v1-mission15b.test.tsx` — Mission 15B Agent onboarding submission                                | Failed             | Failed                  | Expected 1 mocked call; received 3.                     |
| `menu-visibility-11-roles.test.tsx` — agent list/lifecycle affordances use exact scopes                          | Failed             | Failed                  | Unable to find text `View`.                             |
| `sprint2-ordinary-agent-operations.test.tsx` — AgentNetworkScreen application, catalogs, wallet and Cash-to-Cash | Failed             | Failed                  | Expected 1 mocked call; received 3.                     |
| `sprint2-ordinary-agent-operations.test.tsx` — SupportTicketsScreen agent filter and PIN workflow                | Failed             | Failed                  | Unable to find accessible button `Open Agent`.          |
| `customer-360.test.tsx` — Batch 1 Customer 360 workspace                                                         | Failed             | Failed                  | Text query `WALLET TRANSFER` matched multiple elements. |

**Attribution:** the same five selected failures and signatures are present at both revisions. The comparison therefore supports classifying these five as pre-existing relative to the local continuation commits; **no lane-caused regression was found in the requested five comparisons**. This narrow result does not attribute other tests or replace the full-suite status.

## Automated checks

- Prettier check — passed.
- `git diff --check` — passed.
- `npm --prefix apps/admin-web run ts:check` — passed.
- `npm --prefix apps/admin-web run build` — passed, with the Vite CJS Node API deprecation and large-chunk warnings.
- Earlier full Admin Web Jest run — **failed**: 166/171 suites passed, 4 failed, 1 skipped; 1,742/1,754 tests passed, 5 failed, 7 pending. The five failures and their parent-versus-continuation comparison are itemized above. These results do not count the one skipped suite or seven pending tests as failures.

## Revision identity and post-test differences

The browser acceptance source revision was local commit `cc01d3d1226da30902efb0beaccd5aac1c46abaa`. Vite did not expose an immutable SHA, so the served SHA is **not independently attested**. The final continuation head is `7d33d3610edeeb1b48f0444e91f6bbcd5a310c39`; a Git diff confirms **no `apps/admin-web` files changed** between the browser-tested code commit and that head. The only intervening paths are this report and this addendum. The targeted Jest continuation comparison was run against an archive of the exact `7d33d36…` commit.

Three-commit continuation manifest (full SHAs):

1. `7f3142fdc0d1454ca4355ce21648af84c811a9bf` — `fix(admin-web): preserve institution directory filters`
2. `cc01d3d1226da30902efb0beaccd5aac1c46abaa` — `fix(admin-web): contain compact viewport overflow`
3. `7d33d3610edeeb1b48f0444e91f6bbcd5a310c39` — `docs(integration): add Arena34 read-only acceptance`

The current origin branch reference was still `41b049ca4b62d8eef7475d67e1f6cd2a53d05935`. **No push, merge, deployment, or provider activation occurred.**

## Remaining gaps and sign-off limits

- **Local follow-up UI acceptance:** passed for the guarded journeys and viewports listed above.
- **Published-SHA acceptance:** **not established**; the browser server was not SHA-pinned and did not expose a build commit identifier.
- **Full automated test acceptance:** **not established** because the full suite had five failures. The five requested failures were shown to occur at the parent as well as the continuation; the targeted comparison did not rerun the rest of the suite.
- **Visual/frame conformance:** no Arena24 `FRAME-CONFORMANCE.csv` value was promoted or changed by this addendum.
- The run does not validate prohibited institution grants, KYC assessment submission, provider activation, lifecycle changes, messages, financial transactions, or signed-out Google Drive access.
- Sharing and signed-out access are separate delivery checks; no permission change is claimed by this acceptance addendum.

No screenshot was saved. Raw session/request data remains outside this sanitized evidence.
