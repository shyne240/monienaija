# ARENA 20 — Round 4 Customer App Walkthrough (supported-state completion)

**Captured:** 2026-12-15T20:03:51Z (main run) · 2026-12-15T20:21Z (N14 post-fix re-capture)
**Evidence dir:** `docs/arena20/evidence/round4/` (12 PNGs + `manifest.json` +
`n14-fix/` + `comparisons/` — 14 design-vs-app composites)
**Harness:** `scripts/arena20-round4-capture.cjs` (new; the round-3 harness was **never
rerun**) · **App:** Expo web on `:8081`, API + sidecar on `:3000` / `:55445`,
disposable PG cluster `/tmp/arena20-kyc-YME0xF` (`kyc_batch2_4a06e666…`)
**Revision:** captures ran on the working tree at preserved HEAD
`ca4f59269a2fbc8f50d04458bdc6506050c5656e` plus this round's changes (recorded in the
same local commit as this document). Branch `arena/3be49e6b-monienaija` — **local
commit only, no push, no deployment.**

> **Round boundaries (asserted, not assumed):** zero financial writes (0 quote POSTs,
> 0 transfer confirms, 0 withdrawal commitments, no sidecar `/fund`), zero provider
> calls (0 account-enquiry POSTs, no KYC submission; OTPs delivered by the console
> notification provider only), zero eligibility-fixture SQL (the harness holds a
> read-only DB connection; no consent / provider-evidence / assessment validity is read
> or written), no flag or credential change, no grants or activation.

## Why this round

The state inventory (`CUSTOMER-COMPLETION-REGISTER` rev 2 — the single current view)
stands at **D=68 / P=2 / O=0 / B=0** over the 70 approved v8 states. Both Partial rows
are deliberately open (O11 provider-dependent capture, N11 decided). What remained
*supported* (no provider, no native dependency) was:

1. **Evidence enrichment:** N14 browser capture (was "pending as evidence enrichment"),
   N23 recapture (the old frame predated the approved copy alignment).
2. **Visual comparisons** of implemented screens against the v8 design pages.
3. **Navigation** presentation: footer cycle + the chooser's exactly-two-routes contract.
4. **Validation** presentation: client and server rejection paths that issue no request.
5. **Session/recovery** presentation: wrong-code rejection and durable session restore.

## Label key

- **integrated** — driven through the product's own supported UI and real API endpoints.
- **induced** — the state was forced by a harness action (network abort) so the
  product's own reaction could be observed.
- **fixture-assisted** — a fixture layer was required for the state to exist
  (staff-provisioned synthetic customers). Never the only label for a mocked path.

## The flows and their shots (main run — 11/11 shots, every assertion green)

| # | Area | Shots | How it was produced | Labels |
| - | ---- | ----- | ------------------- | ------ |
| 1 | **O02** sign-in validation | `01-validation-login-required.png` (+`-cont1`) | Empty submit on the Login screen → client validation banner, **0 session requests issued** (counted) | integrated |
| 2 | **N08** registration validation | `03-validation-registration-banner.png` | Phone step `123` → server rejects (`normalizeNigerianPhone` refuses before any OTP) → honest banner "We could not complete this step…"; **no OTP issued for the invalid phone** (verified) | integrated |
| 3 | **N23** History empty | `04-n23-history-empty.png` | Fresh provisioned customer C — **never funded, never transacted** → server's transaction list returns zero rows → approved empty copy | integrated + fixture-assisted (provisioning) |
| 4 | **Navigation** | `05-nav-transfer-chooser-two-routes.png` | Transfer tab → chooser renders **exactly 2** route entries (`route-to-monienaija`, `route-to-banks`), 0 visible "withdraw" entries, 0 mode toggles; footer cycle Home→Transfer→History→Profile→Home verified with root markers; active tab `aria-disabled=true` (non-re-clickable, known benign) | integrated |
| 5 | **Amount validation** | `06-validation-amount-zero.png` | Recipient matched locally → amount `0` → Review fees refused client-side with approved copy; **0 transfer-quote POSTs issued** (counted) | integrated |
| 6 | **F05 gating** | `07-validation-bank-account-incomplete.png` | Account `123` (incomplete) → no lookup card, Continue disabled; **0 account-enquiry POSTs issued** (counted — the enquiry is the provider leg and must not fire) | integrated |
| 7 | **N14** wallet connection error | `08-n14-wallet-connection-error.png` (+`-cont1`) | Dashboard GET aborted at the network layer on tab-focus refetch → approved banner; **Refresh wallet re-fetch recovered the balance read** | induced |
| 8 | **Session restore** | `10-session-restore-authenticated.png` | Durable session survives reload without a forced logout (pairs with `WEB-AUTH-PERSISTENCE-REVIEW.md`) | integrated |
| 9 | **N09** verification code rejected | `11-n09-verification-code-rejected.png` | Recovery → real OTP read from the console mirror → **wrong** code submitted → "That code did not match" honest rejection; the code field was **cleared before the shot** (no typed code is ever rendered) | integrated + induced (deliberate wrong code) |

One non-evidence flow hiccup is recorded as-is in `manifest.json`: after shot `07` the
harness's footer-tab exit failed on the pushed BankTransfer screen (no footer TabBar on
pushed stack screens) — the shot and all gating assertions were already captured; the
harness now exits that screen in-app (`goBackToHome`). No state was affected, so no
re-capture of flow 6 was needed.

## N14 defect found by visual comparison → fixed → re-captured

The design-vs-app composite for N14 (below) showed that the app rendered the approved
error banner **on top of** a contradictory "No wallet provisioned yet" card with a
"Contact support" button — during a *failed* read the wallet state is UNKNOWN, not
"not provisioned" (and the customer's wallet does exist). The v8 p41 state shows the
banner as the whole wallet section.

- **Fix (app, minimal):** `HomeScreen` — the no-wallet card now renders only when the
  dashboard read **succeeded** and found no wallet (`error ? null : …`), with the
  design contract recorded at the conditional.
- **Test contract added:** `home.test` N14 case now also asserts
  `No wallet provisioned yet` and `Contact support` are absent under failure.
- **Re-capture (targeted, not a round rerun):** `ARENA20_ROUND4_FLOWS=N14` →
  `evidence/round4/n14-fix/01-n14-wallet-connection-error.png` — banner present,
  card absent, refresh recovered, counters still zero. The pre-fix frame
  (`08-…`) is preserved unaltered as the as-found evidence.

## Visual comparisons (14 composites, `evidence/round4/comparisons/`)

Left = v8 design page (rendered from the approved PDF), right = app capture.

| Composite | Design page | Finding |
| --------- | ----------- | ------- |
| `01-o02-signin-validation` | p5 | Design's validation-error variant copy ("Check your details / Phone number or Customer ID is required") matches the app **verbatim** |
| `02-n08-registration-validation` | p35 | Structure matches; the app renders the generic server-rejection mapping (approved in `registration.test`) — design-specific wording delta recorded as an observation, not changed |
| `03-n23-history-empty` | p48 | Copy matches; design's "Back to Home" is served by the persistent footer tab (existing reconciliation, `STATE-PROGRESS` N23 row) |
| `04-n14-wallet-connection-error` | p41 | **Post-fix** frame: banner is the whole wallet state, matching design. Design section heading "My wallet" is part of the design frame; the app's approved Home composition (O06) carries no such heading — design-frame note only, not a regression |
| `05-n09-verification-code-rejected` | p36 | Rejection state matches the design's honest-rejection intent; body copy is the approved `describeRecoveryFailure` text |
| `06-f05-bank-account-gating` | p70 | Entry gating matches: incomplete number → no lookup, progression closed until account+bank complete |
| `07-o21-amount-validation` | p25 | Zero-amount refusal matches the design's amount-stage intent with the approved error copy |
| `08-n40-connection-unavailable` | p65 | Round-3 accepted capture **reused** (not re-run) — copy matches design |
| `09-n39-session-ended` | p64 | Round-3 accepted capture reused — banner copy matches design verbatim |
| `10-o24-saved-beneficiaries` | p13 | Round-3 accepted capture reused — list/Manage artwork matches |
| `11-n26-verification-unavailable` | p51 | Round-3 accepted capture reused — matches |
| `12-n18-quote-expired` | p43 | Round-3 accepted capture reused — matches |
| `13-n35-recovery-expired` | p60 | Round-3 accepted capture reused — matches |
| `14-n07-progress-saved` | p34 | Round-3 accepted capture reused — checklist matches |

The chooser (`05-…`) has no dedicated v8 page (the design specifies the two journeys as
separate flows, F01/F05); it is navigation evidence, not a design pairing.

## Sanitization (this package only)

- Full OCR of all 12 round-4 PNGs: **0 hex UUIDs, 0 tokens/keys, 0 unexpected six-digit
  runs** (only known placeholders `123456`, synthetic phones `080x…`).
- Every value on screen is synthetic fixture data (customers Amaka Obi / Chidi Okeke /
  Uche Nwosu, phones `0801/0802/0803…`, demo amounts, masked `8022****2222`).
- No OTP, passcode, PIN, session token or credential value is rendered; the wrong-recovery-code
  frame has the field cleared; the invalid phone frame shows the literal `123`.
- Each frame and composite was inspected before publication. This section reports only
  these scans — it is not a blanket non-leak claim about any other evidence set.

## Test gates (this round)

- Customer mobile jest: **41/41 suites, 420/420 tests PASS** (re-run after the N14 fix).
- `tsc` (customer): **0 errors** · eslint on changed files: **0** ·
  prettier on changed files: **clean** (stable). The 14 pre-existing prettier warnings
  in untouched files (bank/push services and tests) predate this round — zero files in
  `apps/customer-mobile` outside the two edited ones were touched.
- Backend: **no backend change this round** — standing 332/332 + 3,758/3,758 reused,
  never re-run. Accepted transfer/recovery evidence (J1–J3, round 3, journeys) is
  preserved and was not repeated.
- PR #113's fresh-key correction is being handled on its own branch — nothing from it
  was integrated or duplicated here.

## Open items (explicitly NOT closed by this round)

- **O11 integrated track-transfer capture** — provider-dependent (reachable provider
  responses required); stays open.
- **N02–N05 live identity reachability** — implementation + tests are done; live reach
  is a sandbox-provider matter; stays open.
- **Android/native states** (startup GIF playback, splash handoff) — no SDK/adb here;
  stays open.
- **N11 sign-in restricted** — decided under current policy (unchanged).
- **Backfill classification / F05 recent full-number source** — owner decisions,
  unchanged.
- Provider routing unchanged: **Monnify** primary BVN/NIN + banking, **Dojah** address
  verification + alternative BVN/NIN, **Robase** OTP. No provider was contacted.
