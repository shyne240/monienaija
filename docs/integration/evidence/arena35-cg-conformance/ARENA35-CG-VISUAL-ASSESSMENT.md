# Arena35 — Customer and Agent C/G visual comparison record

- Scope: Admin Web Customers + Agents C/G conformance (56 frames) per the ownership manifest (Google Doc `1-f0BOeHZ-zRuyKVNdHxr8RiAQF125w5B`). Mobile app and Access U/W are out of scope.
- Baseline: `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` (branch `arena/519c280c-monienaija`, fast-forwarded and verified before editing; verified `git status` clean of code edits at capture time).
- Method: approved C/G renders (`approved-renders/cfg/`, 63 files, from `MonieNaija-Full-Size-Design-Screens.zip`) vs live captures at 1440×1000 from the disposable stack (PG :5432, API :3100, vite :5185) via headless Chromium journeys from normal navigation with intended roles and synthetic records. Pixel stats via `arena24-package-round2/tools/pixel-compare.py` (threshold 24). Montage triples (approved | implemented | diff overlay) in `comparisons/`.
- Per-frame verdicts, evidence paths and retained differences: `ARENA35-CG-FRAME-RESULTS.csv` (this lane's own file; Arena24's `FRAME-CONFORMANCE.csv` and the master crosswalk were NOT modified).
- Journey logs: `/tmp/arena35/captures/journey-log.json` (agent write run), `journey-customers-log.json`, `journey-customers-3-log.json`, `journey-final-log.json`, `read-frames-log.json`, `read-frames-2-log.json`, `read-frames-3-log.json`, `pixel-stats.csv`.

## Cross-cutting retained differences (recorded explicitly)

1. **Shared-shell residual (Arena24-owned).** Every compared frame retains sidebar 6.8–7.4% and top-bar 10.9–11.3% over-threshold residual against the renders — the known `one-shell.css` residual documented in the round-4 records. Per the ownership manifest this is lead-owned; coordinated, not edited by this lane.
2. **Composition pattern.** The approved C/G renders compose flows as dedicated full-page screens with breadcrumbs and step rails; the implementation composes the same load-bearing content inside workspace tabs and in-place dialogs/drawers (customer wizard in the directory drawer; lifecycle reviews as dialogs; agent workspace split over the record tabs). Content deltas below are per-frame in the CSV; composition is the main driver of the 25–35% pixel figures on agent frames G02–G04, G08–G10, G15–G17, G19, G22–G25.
3. **Design placeholder data.** The renders show design fixtures (Adaeze N. Okonkwo, Bola Adeyemi, MN-DEMO-1045, AG-DEMO-042). Evidence journeys use synthetic records created through the product or the repo's own disposable seeds; the design placeholder names were deliberately not reproduced (no invented customer names).
4. **C04 Reason persistence remains an OPEN backend-contract dependency** (`docs/integration/arena24/C04-REASON-CONTRACT-PROPOSAL.md`). The C04 review states this explicitly in-product ("Reason for this change is optional: the profile update contract does not require a separate audit reason. C04: Reason persistence is a backend-contract dependency."). Nothing in this lane's evidence implies reason persistence is implemented.

## Notable per-frame findings

- **C17 / C19 (suspension).** The exact effect pair (Active → Suspended) and the exact consequence sentence ("Account suspension restricts operations according to the backend contract. It is not a refund, reversal or deletion.") match the approved render verbatim; presentation is the in-place "LIFECYCLE CHANGE / Confirm suspended" dialog, and the reason is entered on the Access & support panel before review. C19's recorded-change card fields and "Refresh and verify" guidance match; the capture was verified by reopening the suspended record from the directory (C21 shows "Suspended").
- **C18.** The comparison pair for C18 used the C29 refusal-correction state and is a capture-state mismatch (90% figure is void). The recorded-change receipt pattern is verified via C19/C28; a dedicated C18 scenario capture remains outstanding and is NOT claimed conforming.
- **C27 (phone ownership).** "OTP request accepted" + one-time-code form captured. Verification completion is blocked at an environment boundary *by design*: the OTP is never stored (salted PBKDF2 digest only; `customer-registration-phone-challenge.entity.ts` states this explicitly) and the disposable launcher safety guard refuses `NOTIFICATION_WORKER_ENABLED`, so no readable test-channel delivery exists in this sandbox. The UI's own recovery path ("request a readable test-channel delivery") is the customer action. Security-boundary behaviour conforms (code never rendered in UI).
- **G13 (funding executed).** No Execute/execution control was found on the funding panel or the agent record after checker approval; the request remains approved-not-executed and G13 is marked `wired-write-partial / driven-partial` with the gap recorded. Not treated as conforming.
- **G25 (temporary credential).** "Issue initial credential" was clicked during the agent journey; the one-time credential receipt itself was not independently verified in-session. Boundary text (returned once, 12h expiry, rotate at first sign-in, never stored on screen) conforms.
- **C06 (wallets).** Capture is the empty-state variant; the populated "Wallet activity" table from the render is not visually verified in populated form.
- **C16 (class assignment).** First capture hit a dirty-state dialog; replaced by an in-view recapture of the "Class of service" card (Target class + reason + PROPOSED ASSIGNMENT review; 9.33% vs the render).
- **C13 (identity step).** Heading renders "Identity documents"; per-document entry cards (type / masked number / issuing country + "Save this document") replace the render's single category/reference form. The "No provider result inverted" boundary text conforms.

## Refusal and recovery paths verified in-browser

- Submitter approval of own agent application refused (403) — reused unchanged-code chain evidence `arena24-package-round2/G06-G07-GOVERNED-CHAIN.md`.
- Activation of unapproved application refused (409); double activation idempotent — `G06-G07-WALKTHROUGH.md`.
- Unverified-phone activation refusal: "The status change was blocked by a customer lifecycle rule." (customer remains DRAFT) — journey logs.
- Profile-edit dirty-state guard: "Leave personal information?" with Keep working / Discard and leave (C16 first capture incident).
- CUSTOMER_SERVICE role: no New Customer, no Edit/Add controls (identity gated on `customer.view_identity_documents`) — read-frame probes.
- Draft-scoping copy enforced throughout: "Continuing the saved registration does not imply activation, wallet creation or financial eligibility" (C22); "A request is not a credit" (G08/G10); "Configuration is not eligibility" (C15).

## Verdict summary (56 frames) — after handoff review 2026-12-15

- layout: conforming-with-retained-differences 1 (C22) · partial 54 · not-verified 1 (C18).
- wiring: wired-write-verified 32 · wired-write-partial 3 (C27, G13, G25) · wired-read-verified 21.
- browser: driven 52 · driven-partial 4 (C18, C27, G13, G25).
- No row is labeled conforming without a visual comparison against the actual approved render; retained differences are recorded explicitly per row in the CSV.

## Handoff review of the proposed conforming rows (2026-12-15)

An earlier pass proposed seven rows as "conforming-with-retained-differences" (C04, C19, C22, C28, G06, G07, G27); the frame-results CSV also carried G12 and G20 at that verdict. On review against the rule that a **material layout difference keeps a row at partial** and that a row is never promoted on pixel statistics alone, every row except C22 was held at or demoted to partial. C18 remains not-verified. Per-row reasoning (full notes in the CSV):

| Row | Retained difference | Verdict |
|---|---|---|
| C04 | Approved = dedicated review page with a required Reason input; implemented = inline editor card **without** the reason field (C04 backend-contract dependency), same before/after table and effect language | partial (material: composition + missing required field) |
| C19 | Approved = dedicated recorded-change page ("Reopen Customer 360"); implemented = inline receipt card on the Access & support tab ("Refresh and verify / Dismiss recorded change"); card fields and refresh-and-verify guidance conform verbatim | partial (material: dedicated screen → in-place banner) |
| C22 | Same composition (workspace overview): status triple, saved-profile provenance, wallet & operating decision, activity, "Continue contact step" all match; deltas are one additive section ("Registration record and activation requirements") and a state-dependent next-action label | conforming-with-retained-differences (additive/label deltas only) |
| C28 | Approved = dedicated saved-result page ("Reopen personal information"); implemented = inline receipt card atop the personal tab ("Reopen profile / Dismiss saved confirmation"); both card texts conform verbatim. Original verdict rested partly on a 9.08% pixel figure; corrected | partial (material: dedicated screen → in-place banner) |
| G06 | Approved = dedicated "Review Agent application" page (Decision reason + Review evidence cards); implemented = onboarding applications list on the Agent network page with the review detail opened in place, load-bearing cards only partially visible in the capture; governed chain behavior journey-verified | partial (material: composition; original verdict rested partly on pixel statistics) |
| G07 | Approved = dedicated "Approved application · activate" page (After activation card); implemented = in-place activation from the onboarding detail/record; no dedicated activation surface in the capture; chain behavior verified (idempotent double-activate, unapproved-activate 409) | partial (material: composition; original verdict rested partly on pixel statistics) |
| G12 | Approved = dedicated approved-instruction page (Approved instruction + Execution contract cards, "Execute approved funding" action); implemented = Approvals inbox with "Approved – not applied" filter chip + Generic checker decision panel; capture shows the inbox. The approved design carries the Execute action on this page; the implemented inbox exposes no execute control — consistent with the recorded G13 gap | partial (material: composition; original verdict rested partly on pixel statistics) |
| G20 | Approved = Agent workspace with post-funding ledger-derived balance; compared capture shows the Agent network directory (onboarding list), not the reopened agent record | partial (material: capture/composition; original verdict rested partly on pixel statistics) |
| G27 | Approved = dedicated "Agent class configuration saved" receipt page (Saved class / After write cards); implemented = class editor surface with a "saved at version 2" banner; server-returned version and description change journey-verified | partial (material: composition; original verdict rested partly on pixel statistics) |
