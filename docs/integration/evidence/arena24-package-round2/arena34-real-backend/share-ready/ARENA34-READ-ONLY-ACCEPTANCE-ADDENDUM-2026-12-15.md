# Arena 34 read-only acceptance addendum — Admin Web

- **Date:** 2026-12-15 (UTC)
- **Branch:** `arena/dcf6c215-monienaija` (**active**)
- **Acceptance type:** guarded local-browser reads and responsive checks; no business-data writes
- **Evidence:** [`../20261215T234714Z/report.json`](../20261215T234714Z/report.json)

## Executive result

The guarded browser journeys passed on the **locally modified checkout** for the CUSTOMER_SERVICE, COMPLIANCE, and RISK_FRAUD roles. The checks covered support queue state handling, read-only compliance/provider/tier-policy views, fraud-case review, directory-filter retention across navigation, role-based navigation visibility, modal focus behavior, and viewport widths from 320 px through 1440 px.

**This is not a final acceptance of the published commit `41b049ca4b62d8eef7475d67e1f6cd2a53d05935`.** The app at `127.0.0.1:5185` is a live Vite development server rooted in the current checkout, has no immutable build-SHA identifier, and served source containing both local-only fixes described below. The remote branch ref remained at the published SHA while the tested checkout was at local commit `cc01d3d1226da30902efb0beaccd5aac1c46abaa`. Therefore the browser results apply to the local follow-up source only; the earlier pre-fix smokes are also not retroactively certified against the published SHA.

The production build, TypeScript check, formatting check, and diff check passed. The full Admin Web Jest run was **not clean**: 5 tests failed across 4 suites. No failure attribution was established in this run.

## Read-only and privacy boundary

- The browser guard allowed only loopback app/API origins, ordinary reads, and the local-admin-session login POST. It would abort any other API write. **Zero non-login API write attempts** and zero unexpected-origin attempts were observed.
- The support loading delay and one 503 response were injected for a GET in the browser route only. The retry then recovered from the normal local read; the backend was not instructed to fail or mutate.
- A message draft was entered only to exercise the unsaved-change prompt, preserved with **Keep editing**, cleared, and discarded before the drawer closed. No message, status change, assignment, case action, institution action, provider request, policy proposal, or transaction was submitted.
- No seed command or fixture creation was run. The evidence contains no credentials, tokens, customer/institution IDs or names, ticket subjects, or raw response payloads. No screenshots were saved.
- The local-admin-session login is the sole permitted non-read request; this report does not claim that the authentication session itself is write-free.

## Journey results

| Role / surface                             | Result                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CUSTOMER_SERVICE — Support Inbox**       | Desktop read returned 6 rows; status/search narrowing returned rows. Detail-drawer focus, local draft retention/cancel, trigger focus restoration, successful empty state, retained filter during a delayed loading state, a browser-injected 503 error state, and retry recovery all passed.           |
| **COMPLIANCE — governance and case queue** | Provider page showed published routing version 0. Tier-policy head was version 0 with no proposals. The compliance queue returned 3 rows; case drawer focus containment, Escape dismissal, and focus restoration passed. The mobile queue also returned 3 rows.                                         |
| **COMPLIANCE — Institution directory**     | Search and REGISTERED status were set, an institution workspace was opened, and returning to Directory restored both filters with one matching row. Verified at 1440 px and 390 px. No search term or institution identifier is included in the evidence.                                               |
| **RISK_FRAUD — Fraud case lookup**         | FRAUD-scoped queue returned 2 rows on desktop and mobile. The desktop case drawer contained focus; Escape closed it and returned focus to the trigger.                                                                                                                                                  |
| **Role gates**                             | CUSTOMER_SERVICE showed Support only among the tested protected routes. COMPLIANCE showed Compliance cases, KYC providers, and Institutions, but not Fraud or Support. RISK_FRAUD showed Fraud only among those tested routes. The same unauthorized-item exclusions were checked in the mobile drawer. |
| **Mobile navigation**                      | At 390 px, the drawer received focus, Escape restored focus to the menu toggle, authorized navigation closed the drawer, and the document width remained 390 px for all three roles.                                                                                                                    |
| **Support responsive matrix**              | At 320, 390, 768, 1023, 1024, and 1440 px, document/body width matched the viewport. The wide queue table remained in its local horizontal scroll region; the compact top bar switched off at 1024 px.                                                                                                  |

## Local fixes made and verified

1. **Directory filter continuity** — `7f3142fdc0d1454ca4355ce21648af84c811a9bf` keeps only search/status view state in a `WeakMap` keyed by the in-memory authenticated principal. This restores an operator's directory context after the directory component unmounts for an institution workspace; it uses no browser storage or API write. Desktop and mobile workspace round-trips passed.
2. **Compact viewport containment** — `cc01d3d1226da30902efb0beaccd5aac1c46abaa` applies `overflow-x: clip` to the compact shell so wide support tables do not widen the document while the named table scroll region remains usable. The 320–1023 px support checks and desktop boundaries passed.

Both code commits are local to the active branch and remain unpublished. The current origin branch reference was still `41b049ca4b62d8eef7475d67e1f6cd2a53d05935`; **no push, merge, deployment, or provider activation occurred**.

## Automated checks

- Prettier check — passed.
- `git diff --check` — passed.
- `npm --prefix apps/admin-web run ts:check` — passed.
- `npm --prefix apps/admin-web run build` — passed, with the Vite CJS Node API deprecation and large-chunk warnings.
- `npm --prefix apps/admin-web test -- --runInBand --json` — **failed**: 166/171 suites passed, 4 failed, 1 skipped; 1,742/1,754 tests passed, 5 failed, 7 pending. Failing suites were `ordinary-agent-v1-mission15b.test.tsx` (one mocked-call count), `menu-visibility-11-roles.test.tsx` (expected “View” text), `sprint2-ordinary-agent-operations.test.tsx` (mocked-call count and expected “Open Agent” button), and `customer-360.test.tsx` (ambiguous duplicate “WALLET TRANSFER” text). These failures were recorded, not repaired or attributed to this acceptance.

## Revision and sign-off limits

The local Vite process serves the workspace source, and its transformed modules showed the WeakMap and compact-overflow fixes. The published commit does not contain the directory fix; there is no build metadata in the dev-server response to certify an exact SHA. Accordingly:

- **Local follow-up UI acceptance:** passed for the guarded journeys and viewports listed above.
- **Published-SHA acceptance:** **not established**.
- **Full automated test acceptance:** **not established** because of the five Jest failures.
- **Visual/frame conformance:** no Arena24 `FRAME-CONFORMANCE.csv` value was promoted or changed by this addendum.

A published-revision sign-off would require serving a SHA-pinned artifact built from `41b049ca4b62d8eef7475d67e1f6cd2a53d05935` and repeating the guarded reads against that artifact. That was intentionally not done here. The report and this addendum are committed locally only; they were not uploaded or shared externally in this follow-up.
