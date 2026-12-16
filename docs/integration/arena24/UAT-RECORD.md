# ARENA 24 — consolidated UAT record (Pricing closeout)

Scope: Pricing rows used in this round. Environment: disposable test database on port 5433, synthetic data only, local admin sessions. Nothing here is live-provider acceptance. Simulated and fixture evidence is labelled as such.

Revision key: `24e997c` = P17/P18 page composition and tests; `c1a3e45` = P18/P19 closeout and conformance overlay; `e9e1aa0` = index Drive link. Revisions are the commit that holds the code or evidence the row relies on.

| # | Use case | Expected result | Actual result | Outcome | Evidence type | Revision | Remaining gaps |
|---|---|---|---|---|---|---|---|
| 1 | P17 commission page: prepare → review exact payload → submit | Page composition, exact payload shown, one governed request | Page heading and side panel present, no dialog. Review shows Platform, 0.30%, effective 2026-12-28 09:00 WAT. Submit `POST /internal/commission-rules -> 201` | Pass | Real backend, browser, disposable DB, synthetic | 24e997c | Element-level comparison documented in `APPROVED-VS-IMPLEMENTED-P15-P21.md`; no pixel comparison |
| 2 | P17 controller approve and apply | Approval recorded by an independent controller; create executed once | Approve `…/approve -> 201`; `execute-create -> 201` | Pass | Real backend, browser, disposable DB | 24e997c | None for the flow |
| 3 | P17 reopened result | Saved rule visible with server state | Rule `bbf99025-ed78-494f-8f22-14d6236b5914`, 0.30%, "Not applied yet: starts later" | Pass | Real backend, browser read | 24e997c | None |
| 4 | P17 agent-recipient proposal | Refusal at the form, or server refusal | Not a refusal. Proposal accepted `POST /internal/commission-rules -> 201`, then rejected by the controller. The earlier probe was not a server-side refusal | Recorded, not a refusal test | Real backend, browser | earlier `d73b926b` chain | No clean refusal test for the Agent recipient on the page |
| 5 | P18 aborted run recovered without a new write | Persisted records prove the outcome | Request `5b581dc7…` requested by the preparer session, approved 11:39:18 by a different principal, consumed 11:39:20, rule `9672aaf5…` version 1. Maker list shows "Applied — rule saved" | Pass (from records) | Real backend, database read, disposable DB | c1a3e45 | Maker receipt text for that run was never captured |
| 6 | P18 fresh complete run | Receipt, independent approval and execute, reopened row | Receipt "Your proposal is with an independent Finance Controller" (`cb616304…`). Approve 201, `execute-create` 201. Reopened `9b843099…`, effective 2026-12-30 | Pass | Real backend, browser, disposable DB | c1a3e45 | Refusal attempt (no reason) produced no captured alert, so no validation message is claimed |
| 7 | P19 product configuration: normal navigation to the editor | Products → row details → Propose a governed change | Editor reached, page composition present | Pass | Real backend, browser | c1a3e45 | Maker receipt text not captured. Request sent as `PATCH … -> 200` |
| 8 | P19 apply through the owning workflow | Approved change applied once through the Products apply panel | `execute-modify -> 200`, "Commercial change applied", product version 4 with the page-run description | Pass | Real backend, browser, disposable DB | c1a3e45 | None for this flow |
| 9 | P19 stale-version application | Refused by the version check, approval stays open | `execute-modify -> 409`. Alert: "The server refused this application (for example, the record changed since approval). The approval is still open." DB confirms `055804de…` APPROVED, unconsumed | Pass (refusal) | Real backend, browser, disposable DB | c1a3e45 | See rows 10–11 |
| 10 | Open approval `055804de…` (stale) | Withdraw or cancel if supported, otherwise let expire | Cancel is only for REQUESTED approvals by the requester. This approval is APPROVED, so no supported cancel path exists. It expires at 2026-12-15 12:04:13Z. Not replayed | Open, labelled stale | Database read | this record | Expires at 12:04:13Z. Not re-executed |
| 11 | Open approval `b4302554…` (earlier probe) | Withdraw or cancel if supported, otherwise let expire | Expired at 10:50:56Z. The stored status is still APPROVED: expiry is evaluated when read, not written back. Not replayed | Open, labelled expired | Database read | this record | Stored status not transitioned. Cancel not supported for APPROVED |
| 12 | P15 fee detail exact API conversion | Exact conversion shown from saved values | ₦25.00 = 2,500 kobo; 0.50% = 50 bps shown | Pass | Real backend, browser, read only | a500bfb | Renders show a side column; implementation is a drawer section |
| 13 | P16 profile editor actual-policy and separation callouts | Callouts present, no write | Present, `writes []` | Pass | Real backend, browser, read only | 87562fb / a500bfb | Side-column layout not reproduced |
| 14 | P20/P21 "No estimated policy" callout | Callout present on detail | Implemented. Not re-verified in the browser this round | Not verified in browser | Code only | a500bfb | Browser check and render comparison pending |
| 15 | "Save preview" control on P16 | Supported contract | No backend preview contract exists | Boundary, not implemented | Design contract | — | Documented limitation. Do not invent an endpoint |
| 16 | Shared independent-review pattern button | Supported contract | No backend contract for this control | Boundary, not implemented | Design contract | — | Documented limitation |
| 17 | F02 History → View details → Open full trace → Back | Same scoped read; list filter preserved on return; no write | Filter applied, 1 row. Drawer and standalone page each read the same record once (200). Back restored the list with the reference filter. Mismatched-type request returned 404, shown as "Transaction not found". Auditor, no non-GET request | Pass | Real backend, browser, read only, synthetic | 5311de7 (code d7467e1, d502d6f, 86f5c4e) | Two-column split of the approved frame not reproduced; customer name and account reference not in the contract; "Back to customer" not applicable to this record |
| 18 | Maker and checker display on F02 | Roles, not raw principals, in primary rows; raw identifiers in a labelled disclosure | Primary rows say "Recorded maker" and "Recorded checker". Raw identifiers in "Diagnostics · raw identifiers". No display name invented, no identity lookup added | Pass (code test and live read) | Jest and browser read, synthetic | 86f5c4e | Role wording is "Recorded maker/checker". The contract records who acted; it does not establish authority, so no authority wording is used. |

## Corrections in this record (round 4)

- P17 agent-recipient: the proposal was accepted (201) and rejected by the controller. It was not a server authorization refusal. The Agent-target 404 ("Commission agent unavailable") is a separate server response.
- P15–P21 overlay notes: the placeholder `approved-renders/Pxx.png` is replaced with the real files `P15.png`–`P21.png`. The comparison is element-level, not pixel-level.

## Conformance status (layout axis, 168 frames)


- Verified conforming against an approved render: **0**.
- Partial: **57**. Visually unverified: **43**. Not assessed: **68**. Total: 168.
- Layout status is separate from functional acceptance. Rows 1–18 above are functional or code evidence and do not change the layout counts.
- Per-module counts and the exact unassessed IDs are in `docs/integration/evidence/arena24-package-round2/MODULE-RECONCILIATION-R4.md`.

## Not done in this record (reconciled)

- Pixel-level renders for P15–P21 and N01–N25 are not documented. Element-level comparisons exist for P15–P21 (`APPROVED-VS-IMPLEMENTED-P15-P21.md`). Notification frames have no comparison document in this record.
- P20/P21 "No estimated policy" callout: browser check still pending (row 14).
- Module status is no longer "not started". Administration, Support, Institutions, Risk and shared states all have source screens and implementation commits. Their remaining work is listed frame by frame in `MODULE-RECONCILIATION-R4.md`.
- Live-provider acceptance is not claimed anywhere in this record. Simulated and fixture evidence is labelled as such.

## Notifications N13/N14 and shared typography (coordinator, this batch)

- Functional evidence for N13/N14 is the historical Arena 21 browser run (`docs/integration/arena-21-customer-notifications-acceptance.md`) and the captures in `docs/integration/evidence/arena24-package-round2/assets/n13-customer-c1` to `c6`. Not re-run in this batch.
- Layout comparison for N13/N14 is not done. The approved N13 is a standalone page; the implementation is the Customer 360 panel (Arena 35 ownership). The request is recorded in `docs/integration/evidence/arena24-package-round2/ARENA35-DEPENDENCY-REQUEST-CUSTOMER-NOTIFICATIONS.md`.
- Capability boundary: customer custom messaging supports SMS only. The Notifications module includes email template and configuration workflows with Email delivery disabled. Push, in-app, agent, staff and group messaging remain closed.
- Typography: Inter is loaded via `@fontsource/inter` (verified in Chromium on a static build; no page errors). Authenticated shell comparison is not done.
- Authenticated browser acceptance for this batch: not run (no fixture credentials set in the sandbox).

## Notifications N01 comparison and read-only permission checks (this batch, local `91d6393`)

- N01 layout: moved from `visual-unverified` to `partial`. Rendered comparison in `docs/integration/evidence/arena24-package-round2/N01-COMPARISON-THIS-BATCH.md` identifies a structural deviation (8 approved tabs against 10 implemented; channel cards differ). All live functions are retained. Shell top-bar and sidebar geometry match the measured approved render.
- Read-only browser checks, normal navigation, no writes: SUPER_ADMIN (test-send enabled; template propose-rollback enabled; send-test controls enabled); FINANCE_AUDITOR and FINANCE_CONTROLLER (test-send disabled with the notification.test_send permission text; no template or provider actions). Reopen restored the screen for all three roles.
- Server: GET responses 200 for all three roles. A server refusal for an unauthorised write is not exercised in this batch; historical refusals for N11 remain as recorded.
- Finding: the Provider Configuration tab (SUPER_ADMIN view) shows an inline activation attribution with a raw principal-style identifier. Owner review pending. Value not reproduced.
- Sends, channel or provider enablement, grants: none.

## Notification comparisons batch (local, after 4ac4ea5)

- Arena 33 fetch: `git fetch origin refs/heads/arena/68f7b849-monienaija` succeeded; `FETCH_HEAD` resolved to `c06fd4461e2c395f79d80501ca08eccbb956a828`, and `git show --stat` matched the expected commit. R6 is NOT integrated here: the delta has not been reviewed against the current shell, and R6 remains partial acceptance including an unverified changed P19 receipt.
- N02 and N09: layout comparisons recorded in `N02-N09-COMPARISON-THIS-BATCH.md`. Both remain `partial`. Deviations are recorded in the overlay; no frame conforms.
- N01: top-level navigation follows the approved eight sections (4ac4ea5). Overview layout deviation remains and is recorded as partial.
- N25: not compared in this batch. Remaining N-frames: not compared in this batch.
- N11: UI refusal (disabled controls) is recorded separately from historical server-refusal evidence. This batch did not run a new backend refusal.
- Read-only browser checks: 0 non-GET requests for every capture in this batch.

## N09 row level and N25 inspector comparison (after ad31c9d)

- N09 row-level and N25 inspector comparisons recorded in `N09-N25-ROW-COMPARISON-THIS-BATCH.md`. Both remain `partial`.
- Finding for owner review: the live Deliveries table shows a recipient UUID in the list; the approved frame masks the destination. Not changed.
- N25 presentation is a drawer over the list rather than a full page; state vocabulary follows the recorded ACCEPTED classification. Recorded, not changed.
- Read-only: 0 non-GET requests. Raw delivery and recipient identifiers were not reproduced in documentation.
- Not done in this batch: N02 Actions overflow fix, N01 overview composition, remaining N-frame comparisons, N11 historical-versus-UI separation section, redacted capture publication, live-index full-text update, and the Arena 33 R6 integration.

## Recipient presentation, N02 Actions, Arena 33 R6 local integration (after 3cc4616)

- Deliveries recipient: the delivery contract has no masked destination, so the table shows the recipient type and the UUID sits in a labelled Diagnostics disclosure (table and inspector). Read-only probe: 1 disclosure, UUID not in the visible type cell, 0 writes.
- N02 Actions: column widened; Events table scroll width equals client width at 1440px (read-only probe, 0 writes).
- Notification and provider suites: 12/12 suites, 132/132 tests. tsc exit 0.
- Arena 33 commit c06fd4461e2c395f79d80501ca08eccbb956a828: fetched by the named branch; `merge-tree` clean; integrated locally as a no-fast-forward merge (local only). Affected suites (commercial, pricing, P15-P21 composition, shell, transaction-history, G01 layout, limit): 26/26 suites, 258/258 tests. tsc exit 0.
- R6 browser verification: NOT run in this batch. The R6 frame results are not treated as accepted here.
- P19 changed receipt: browser acceptance OPEN. Not exercised; not accepted.
- Not done in this batch: N01 overview composition, N11 separated sections (recorded below in outline), redacted captures publication, live-index full-text update, remaining N-frame comparisons.

## R6 read-only browser checks and N01 overview composition (after ebfa390)

- R6 read-only probe (`r6_probe.cjs`, normal navigation, View details and Back only, 0 writes): SUPER_ADMIN, FINANCE_AUDITOR, FINANCE_PREPARER. Fee rule, commission rule and reward rule detail pages show no "Configuration workflow" aside and no apply panel; the registry header returns on Back. Propose buttons: enabled for FINANCE_PREPARER only (per the earlier summary; per-button state for other roles not re-recorded here). Limit rules nav item not found in this navigation; products row landed on reward rule details (known selector issue). P16-P19 editor pages not opened in this probe.
- P19 changed receipt: NOT exercised. Acceptance remains OPEN. Exercising it needs a governed maker submission; none was executed.
- N01 overview: approved composition implemented (channel summary row, Manage messages, Operational work), using existing tabs; read-only capture, 0 writes. Jest overview test adjusted to match the duplicate status text (findAllByText; stale-value check unchanged). Re-run: 16 suites, 152 tests passed (notification and m1-shell selection, log /tmp/vis3/notif-full.log); tsc 0.

## N01 acceptance, PUSH wording, N11 separation and publication (60c303c)

- PUSH card reads "Not supported / Unavailable" (no longer "Inactive").
- Read-only browser checks, SUPER_ADMIN and FINANCE_AUDITOR: overview, navigate-away (System health) and reopen, role-gated tabs; zero writes. Record: `NOTIFICATIONS-PUBLICATION-BATCH-60C303C.md`.
- Maker-checker attribution: raw principals moved to labelled Diagnostics (approvals queue, inspector, governance panel, audit actor). Visible raw principal count 0.
- N11: historical server refusal and current UI-disabled control recorded separately (`N11-EVIDENCE-SEPARATION.md`).
- Drive uploads (anyone-with-link reader, not discoverable): literal URLs in `NOTIFICATIONS-PUBLICATION-BATCH-60C303C.md`. Signed-out fetch of the N01 overview link returned HTTP 500; not verified signed out.
- Not done: live index in-place update and totals; Arena 21 reconciliation; remaining N-frame comparisons.

## Arena 21 matrix dispositions, Arena 33 R7 integration and batch 2 (ebcacd1)

- P19 receipt: superseded at Arena 33 level only. Arena 24 has NOT re-run the P19 maker receipt, return reload, refusal or create/modify receipt flows in its integrated shell; that browser acceptance remains unverified here (see `docs/integration/evidence/arena24-package-round2/PUBLICATION-CORRECTIONS-2026-12-16.md`). Arena 33 completed P19 and P17 maker receipt acceptance at `arena/68f7b849-monienaija` (`d46d9ee`, `fecdab8`; published tip `fecdab826b2c185d60cffa57004174330c2c71e6`). Integrated locally as `4929f71` after review. Arena 33 ran the maker-side receipt, return, refusal and reload checks on disposable local PostgreSQL. No approval or execution was made. This record does not re-run them. The earlier "acceptance remains OPEN" statement above is withdrawn.
- F1 (EMAIL `customer.staff_message` fan-out 400): verified closed at `fa5dbc6`. Not rerun.
- Arena 21 matrix dispositions: every item in sections 1–3 classified against current source in `ARENA21-MATRIX-DISPOSITIONS-THIS-BATCH.md`. Classes: fixed (F1), partial, remaining, present in source (browser re-check pending), environmental, contract-dependent.
- Batch 2 (`ebcacd1`): event drawer shows "Unchanged until application" and "Gate is not delivery … Message sent: No"; approvals panel shows decision checks; APPLIED rows show "Applied to the saved configuration. Message sent: No."
- Browser check (SUPER_ADMIN, read-only, 0 writes): all three additions present. FINANCE_CONTROLLER normal navigation has no Notifications entry; not widened.
- Verification: `tsc` 0; 22 Jest suites / 192 tests (notification, arena4, arena6, m1-shell); 9 suites / 126 tests (commercial and composition, after R7 merge).
- Not done in this batch: CURRENT|PROPOSED diff and focused review pages (N05, N18, N21); activation and receipt cards (N06, N15, N19, N22, N23); N09 masked destination column; N07/N08/N20 provisioning, stage and review cards; N03 layout; N11 Result rules; shared shell S1–S3 (coordinator); N14 saved-send card (Arena 35). Customer 360 "Preview message" and "Confirm and send" preserved; Arena 35 decisions A and B not reopened.

## Notifications batches 3–4 (04d9494, 97ed536, b7ff1cd)

- Browser results (read-only, 1440 px, 0 writes): inspector CURRENT | PROPOSED with saved vs proposed gate (SUPER_ADMIN verified, FINANCE_AUDITOR opened); stage card keeps Approval, Application and Delivery separate; result card per change status (Applied only for APPLIED; Message sent: No in every row; active template version Not loaded on the Approvals tab); Test-Send Result rules; Provider configuration stage card and write-only credential line; breadcrumb and heading follow the active tab.
- Reopen: SUPER_ADMIN verified (inspector and Test-Send). FINANCE_AUDITOR reopen not exercised.
- Refusal: FINANCE_AUDITOR Test-Send write refusal reused from the earlier N11 UI-disabled evidence; not re-run. No new backend refusal was tested.
- Navigation variation: Provider settings is Providers > Provider configuration (documented; no new sidebar route).
- Publication (Drive, anyone-with-link reader, not discoverable): inspector compare https://drive.google.com/file/d/1x_amu9CtjFz8O7NN0RJfVvnmKrEJXzzR/view?usp=drivesdk ; result card https://drive.google.com/file/d/1-B0xkNNwHsnrT4EbASnKuwGMJ0_d0HR9/view?usp=drivesdk ; Test-Send Result rules https://drive.google.com/file/d/1xDA9gugX4TYR0IGgreWNO7ca-fr_5Vk7/view?usp=drivesdk ; provider stage card https://drive.google.com/file/d/1NvSdw-Bd6xsU7-7rLrF37s1GQh2Pe_xP/view?usp=drivesdk ; acceptance note https://docs.google.com/document/d/1eCwfqm40kBxno6NRr3qaoS84JX2cWqUV3lsdFSgnQJA/edit?usp=drivesdk
- Frame status after this batch: layout partial 71, not-assessed 55, visual-unverified 42, conforming 0 (CSV 168 rows; `--check` exit 0). Components verified in browser are not layout conformance; each affected frame remains partial with its open gaps in the overlay.
- Still open: focused review pages (N05, N18, N21); activation and receipt pages (N06, N15, N19, N22, N23); N03, N07 composition; N08/N20 provider review card and browser approval; N14 saved-send card (waiting for Arena35 handoff).
- Arena 33 R8 client-validation fix `1bc383580f8eaaafd31cf4bb03792ba1a0e1788f`: integrated locally at `5f02cd4` (not pushed).
- Arena 33 R9–R11 `c80d0c53e10863dd753f170ef18558954c155aa9`: independently reviewed by Arena 21 (no blocking findings); integrated locally at `6b12b43` (not pushed). Limit-rule and product-create UI refusals verified on a disposable stack with zero writes (`PRICING-R9-R11-INTEGRATION-ARENA24-RECORD.md`). Not verified: governed P19 approval/execution, server-side product-create refusal in browser, P15 walk (no fee-rule fixture). Admin Web: 23 pre-existing failing tests in 7 suites, identical at baseline `95e95ab`.
- Verification: `tsc` 0; 3 suites / 49 tests on the change-review helper and the workspace and management suites; unit tests for the result card added (4 cases).

## Arena 33 R8 integration and batch 5 (5f02cd4, dfb58c7)

- R8 integrated locally from `arena/68f7b849-monienaija` at `1bc3835` (merge `5f02cd4`, base `fecdab8`). `tsc` 0; 20 Pricing and composition suites / 222 tests pass.
- Browser check (FINANCE_PREPARER, read-only, reason-only product create submitted): 7 required-field errors and the summary alert shown; `writes: []`; no request made. Screenshot https://drive.google.com/file/d/1DjmyUHvO5Cbiy7v_S4A8Iia3ZLwxnyYB/view?usp=drivesdk . Complete-proposal evidence is reused from the R8 record (`PRICING-R8-F1-VALIDATION-AND-REVIEW-RECONCILIATION-ARENA33-RECORD.md`).
- Client F1 verified fixed. Backend request-time validation remains OPEN (not closed by this batch).
- Focused review (N21): Based-on line added to the change inspector (`dfb58c7`), unit tests 2 cases added. Browser re-check of the inspector after this change: not re-run for the Based-on line; the Based-on line is unit-tested only.
- "Message sent: No" audited. Used only in change-governance copy (approval, execution, result card, stage card). `executeChange` writes only event configuration, template registry and change-request rows; it does not insert into the outbox or call a provider. Not used for test-send or delivery outcomes.
- Provider credential wording corrected to returned fields: the key value is not returned; the overview returns a stored flag and a key fingerprint. The shared workspace sentence in `ProviderConfigurationWorkspace.tsx` (line ~1087) still says "Stored keys are never returned" and is recorded for coordinator review.
- Live index: NOT updated in this batch (see repository index).
- Still open: N05/N18/N21 separate route; N06/N15/N19/N22/N23 activation pages; N03/N07 composition; N20 provider-proposal review card; N14 (Arena35 handoff pending).

## Notifications batch 6: Based-on browser check and provider wording (this batch)

- Based-on line (N21), read-only SUPER_ADMIN, writes `[]`: not-loaded state (fresh Approvals load) shows "Based on: Not loaded." for all three template rows; loaded state (SMS and Email template tabs visited) shows "Based on active version 3 (loaded)." for the EMAIL rows and "Based on active version 2 (loaded)." for the SMS row, taken from the loaded template list. No version was invented.
- Captures (redacted): loaded https://drive.google.com/file/d/1T-p60ocOmAmBWzEjMds0TtN0vy080gQu/view?usp=drivesdk ; not-loaded https://drive.google.com/file/d/1cffsJN10kpgRqv-21E9mfQPVudLcEL3r/view?usp=drivesdk
- Provider credential wording in `ProviderConfigurationWorkspace.tsx` corrected to the returned fields: the key value is not returned in GET responses; status shows a stored flag and a key fingerprint. The unverified "logs or audit trails" claim was removed.
- Focused review (N05/N18/N21) and activation/result (N06/N15/N19/N22/N23): composition remains the in-tab inspector. Separate routes are NOT built; this is a retained difference, not conformance.
- Auditor reopen limitation preserved: FINANCE_AUDITOR reopen not exercised. N11 refusal reused.
- Not done in this batch: N03 layout vs approved renders; N20 provider-proposal review card; live index addendum and index link; N14 (Arena35 handoff pending).

## Notifications batch 7: reproducible browser harness, N14 fixture-render, credential line, Drive status (this batch)

Harness: `scripts/arena24-notification-browser-checks.cjs` (modes `based-on`, `credential`, `n14`, `n14-readonly`). Credentials come only from `MN_<ROLE>_PASSWORD` in the environment. Browser from `BROWSER_EXECUTABLE_PATH` and `BROWSER_LIBRARY_PATH`. Opens tabs, drawers and forms; never clicks Save, Approve, Reject, Execute, Submit, Send or Apply. Sanitised outputs: `docs/integration/evidence/arena24-package-round2/batch-7/`.

- Based-on line (`change-based-on`), real API, read-only: SUPER_ADMIN PASS and FINANCE_AUDITOR PASS. Unloaded state reads "Active version loaded in this browser: Not loaded. This is not the proposal's original base version." on all three template rows. Loaded state (SMS and Email tabs visited) reads "Active version loaded in this browser: version N. This is not the proposal's original base version and has not been revalidated." Writes: none. The batch-6 wording "Based on: Not loaded." recorded above is superseded.
- Credential line (`provider-credential-handling`), real API, read-only: SUPER_ADMIN PASS and FINANCE_AUDITOR PASS. Rendered text: "Credential handling: the key value is write-only and is not returned after save. The status shows only whether a credential is configured and a key fingerprint." The retired "Stored keys are never returned" text is absent. Writes: none. Limitation: the batch-6 encryption-available sentence is not rendered in this environment (encryption not configured), so it is not browser-verified.
- N14 saved-send card, SUPER_ADMIN, fixture-render (route-intercepted; the history GET and preview/confirm POSTs were answered in the browser and did not reach the API): PASS. Fields: Outcome Simulated; Mode Simulated (console); Handset receipt Not confirmed; Saved at; simulation note. Diagnostics closed by default. Reopen from history issued a GET and zero POSTs. After reload the history row was unchanged (fixture state only). Actual-send evidence: none. Server check: `customer_notification_send_previews` and `customer_notification_send_attributions` both 0 rows before and after. No saved record existed in the local database, so no existing-record reopen was possible.
- N14 read-only, FINANCE_AUDITOR, real API: PASS. History panel visible; send control absent or disabled; no saved card; no writes.
- Drive state checked by metadata only (md5). Batch-5 `ARENA24-R8-product-create-incomplete-FINANCE_PREPARER.png` (`1DjmyUHvO5Cbiy7v_S4A8Iia3ZLwxnyYB`) is present, not trashed, md5 `a8f5a887…` matching the local file. No duplicate upload. The batch-4 "result card" file (`1-B0xkNNwHsnrT4EbASnKuwGMJ0_d0HR9`) has the same md5 as the inspector capture (`20400a5d…`). It is a copy of the inspector, not a result-card capture, and is recorded as a publication defect. The provider stage card (`1NvSdw-Bd6xsU7-7rLrF37s1GQh2Pe_xP`) shows the retired credential wording. Neither has been replaced.
- Three unchecked redacted captures were viewed: no visible UUIDs. The provider stage card shows the retired wording above.
- Tests: `tsc` 0. Jest `customer-360-workspace` 61/61; `customer-360-workspace` + `m2-customer-directory-safety` + notification suites 9 suites / 157 tests passing.
- Pre-existing failure, not altered: `apps/admin-web/__tests__/customer-360.test.tsx` "shows ledger-backed balances, masked phone, readiness, eligibility and recent transactions" fails at c972f4d with the N14 changes stashed: `Found multiple elements with the text: WALLET TRANSFER` (a filter option and a row). Product text was not changed to satisfy this selector.
- Not done in this batch: N03 layout vs approved renders; N20 provider-proposal review card; N05/N18/N21 and N06/N15/N19/N22/N23 result composition; live-index addendum link (the live index is a 22 KB Google Doc, and a minimal edit needs a full-content replacement; not done); CSV totals re-reviewed only by `--check` exit 0.

## Batch 8–9 (N14 stabilisation, N20 review card, FINANCE_AUDITOR reopen)

Code: `4f97a71` (N20 read-only provider proposal review card), `3f2261f` (N14 saved send record card, committed earlier and confirmed as an ancestor of HEAD), `840b1a2` (harness and evidence). Overlay and CSV regenerated; `--check` exit 0; 168 rows; layout totals unchanged (partial 71, visual-unverified 42, not-assessed 55, conforming 0).

| Check | Role | Evidence class | Result | Writes |
| --- | --- | --- | --- | --- |
| N14 saved-card jsdom test (`customer-360-workspace.test.tsx`, 61/61 passing at HEAD) | jest | jest | PASS | none |
| N14 saved card rendered after fixture send; asserted in viewport before panel capture | SUPER_ADMIN | browser-intercepted fixture | PASS | none to API (2 route-intercepted POSTs, not persisted) |
| N14 reopen from history by GET; history row after reopen and after reload | SUPER_ADMIN | browser-intercepted fixture | PASS | none |
| N14 auditor: history visible, send unavailable | FINANCE_AUDITOR | real API, read-only | PASS | none |
| N20 review card (recorded fields, no governance actions) | SUPER_ADMIN, FINANCE_AUDITOR | real API, read-only | PASS | none |
| FINANCE_AUDITOR inspector and Test-Send reopen | FINANCE_AUDITOR | real API, read-only; Test-Send not submitted | PASS | none |

Limits: no persisted N14 record exists, so real populated-record reopen is not verified. Layout of N14 and N20 is not compared to an approved frame; both stay `visual-unverified`. Test-Send was not submitted. No real message was sent.

## Batch 10: group 2 focused review (N05, N18, N21)

Code: `apps/admin-web` NotificationManagementScreen.tsx (focused-review grid, Decision checks aside, raw approval ID in Diagnostics). Harness mode `n05` (`REVIEW_ROW_FILTER` selects SMS, TEMPLATE or event rows). Overlay, CSV regenerated; `--check` exit 0; layout totals unchanged (partial 71, visual-unverified 42, not-assessed 55, conforming 0).

| Check | Role | Row | Result | Writes |
| --- | --- | --- | --- | --- |
| Inspection opens; focused grid and decision checks render; raw ID not in heading | SUPER_ADMIN | SMS template (N05) | PASS | none |
| Same checks | SUPER_ADMIN | EMAIL template (N21) | PASS | none |
| Same checks; event payload | SUPER_ADMIN | EVENT_TRIGGER_CONFIG (N18) | PASS | none |
| Same checks | FINANCE_AUDITOR | EMAIL template (N21) | PASS | none |
| Same checks | FINANCE_AUDITOR | EVENT (N18) | PASS | none |
| Approve control disabled (not the authorised checker; read-only role) | both | all | refusal state recorded | none |
| Close and reopen the same row | SUPER_ADMIN, FINANCE_AUDITOR | EVENT, EMAIL | PASS | none |

Limits: the governed approve, reject and execute actions were not clicked. No proposal was created or executed. Layout stays partial: the standalone approved page and the checker comment inside the card are not built.

## Batch 10: group 3 activation and result (N06, N15, N19, N22, N23)

Code: inspection composition in NotificationManagementScreen.tsx (activation card: No delivery side effect for APPROVED, Verification for APPLIED; Reopen to the existing tab for APPLIED only). Helpers in notification-change-review.ts (`reopenTarget`, `activationAside`; Reopen wording now states navigation). Harness mode `g3` (`REVIEW_ROW_FILTER` tokens joined by `&`; `G3_FIXTURE=APPROVED-SMS|APPROVED-EMAIL` for route-intercepted fixtures) and `g3-list`. Overlay and CSV regenerated; `--check` exit 0; layout totals unchanged (partial 71, visual-unverified 42, not-assessed 55, conforming 0). `tsc` 0; notification jest suites 101/101.

| Frame | Row | Role | Result | Writes |
| --- | --- | --- | --- | --- |
| N15 | TEMPLATE_CREATE SMS APPLIED (real) | SUPER_ADMIN, FINANCE_AUDITOR | PASS; Reopen to SMS | none |
| N23 | TEMPLATE_CREATE EMAIL APPLIED (real) | SUPER_ADMIN, FINANCE_AUDITOR | PASS; Reopen to Email | none |
| N19 | EVENT_TRIGGER_CONFIG APPLIED (real) | SUPER_ADMIN, FINANCE_AUDITOR | PASS; Reopen to Events | none |
| N22 | APPROVED EMAIL (route-intercepted fixture, not persisted) | SUPER_ADMIN, FINANCE_AUDITOR | PASS; no Reopen | none |
| N06 | APPROVED SMS (route-intercepted fixture, not persisted) | SUPER_ADMIN, FINANCE_AUDITOR | PASS; no Reopen | none |

Group 2 regression at this revision: n05 event (SUPER_ADMIN, FINANCE_AUDITOR) and n05 SMS applied (SUPER_ADMIN) PASS, writes none.

Limits: no real APPROVED record existed in the queue, so N06 and N22 are fixture-only. Approve and execute were never clicked. Disabled controls do not establish checker authority. Layout stays partial for all five frames: the standalone activation and receipt pages are not built, and Revalidate, Preview active-version result and the Proposed version line are not built (no backend contract).
