# Arena 20 — MonieNaija customer app: page-by-page evidence index

**Evidence type:** BROWSER (Chromium, viewport 412×915 @2x DPR, full-page captures).
No Android/device captures were produced — this environment has no Android SDK, adb, or
emulator, and no replacement APK was built (per review rules).

**Exact review revision:** `859d9ada` on `arena/3be49e6b-monienaija` (base `4e30e508`), composed of:
application fixes `f9265076` (app/tests, second review) + whitespace-only follow-up
`25f86fdd` (no render delta), backend finding-3 fix `859d9ada` (onboarding KYC status for
synthetic/DRAFT test accounts), and capture harness `01cb41ff` (exact KYC error copy,
bundle-freshness probe, failure-flow diagnostics; earlier harness `1624c393`). Captures were
taken at this code state. PR stays draft and unmerged.

**Capture run:** single green run — **37/37 shots, 0 failures**, on a fresh isolated API
database and a Metro bundle verified in-session as current (`STEPPER …5Set password BUNDLE fresh`;
registration shows "Step 4 of 5"). The live transfer contract was exercised end-to-end: first
confirm returned `422 INSUFFICIENT_FUNDS` (definitive rejection, nothing debited → shot 16),
the wallet was then funded, a fresh quote was confirmed and returned `201 COMPLETED` (shot 17).
The onboarding KYC status read was asserted **HTTP 200** twice (normal state shot 09, post-retry
state after shot 10). The machine-readable manifest for this run is `manifest.json` in this folder.

All screenshots are sanitized product UI: an OCR sweep of all 37 captures plus the automated
non-leak test pins found no UUIDs, JWTs, credentials, account/session identifiers, or
configuration values (only the placeholder example number `08012345678` and the deliberate
synthetic test identifiers/`SIMULATED_MATCH` test-mode disclosure appear, as approved).

## Second-review findings verified in this run

1. **Internal identifiers / raw errors on failed-transfer details (finding 1):** the failed
   transaction detail (shot 24) now shows only customer-facing copy — "Attempted amount",
   "Nothing debited ₦0.00", "Status: Failed", the reference `MN000000000002`, and the human
   explanation ("This transaction failed. Nothing was debited…", "The available balance was
   too low for this transfer.") — no raw error text, codes, or internal IDs (OCR-verified).
   The definitive rejection in history shows the attempted **₦500.00 unsigned** with
   **"Nothing debited."** (shots 18 and 23) and Home's recent activity (shot 22); successful
   transfers keep their debit sign (−₦500.00, shots 18 and 22). Regression pinned in
   `transactions.test.tsx` ("definitive rejection shows the attempted amount unsigned").
2. **Support input overlap and badge wrapping (finding 2):** the ticket layout renders the
   form without overlap — Subject input, category chips (TRANSFER…OTHER), Description and
   Submit all intact (shot 31), and the case detail shows the status badge, conversation and
   reply composer without wrapped/truncated badges (shot 32; empty state shot 30). The
   empty/typed/saved reply states are pinned by `support.test.tsx` ("reply states — empty,
   typed, and a saved follow-up after reopening").
3. **Onboarding status-load failure (finding 3):** normal state (shot 09) loads from a real
   `GET …/customer-kyc/status` **200** and renders the honest "Identity verification is not
   currently enabled…" note for the synthetic DRAFT account (backend fix `859d9ada`); the
   failure/retry state (shot 10) is captured separately by forcing the read to fail — red
   "KYC status could not be loaded. Retry before submitting any information." plus the
   "Refresh verification status" affordance — then the read is restored (second 200 logged).
   Consent/availability/verify and financial-audience eligibility remain blocked for
   synthetic customers (backend isolated tests pass with decisions intact).
4. **Verification jargon (finding 4):** Profile and Verification show only product language —
   "Verification level · Tier 1 · Verified", "Verification status · Approved", "Latest
   identity review", "Verification evidence" (shots 27 and 28, OCR-verified); no internal IDs,
   status codes, or configuration keys. The non-leak test pins assert the same.
5. **Inconsistent registration steps (finding 5):** the stepper and step labels now match the
   real flow — five steps, "Step 4 of 5: Synthetic identity" (shots 04 and 07, verified by
   the in-session `STEPPER …5Set password BUNDLE fresh` probe and OCR).

## Captured pages and key states (37)

| # | File (this folder) | Page / state | Approved board frame |
| 01 | `01-startup.png` | Startup / loader | Board 06 — Startup (approved loader) |
| 02 | `02-welcome.png` | Welcome | Board 01 — Welcome |
| 03 | `03-sign-in.png` | Sign in | Board 01 — Sign in |
| 04 | `04-registration-phone.png` | Registration — phone | Board 01 — Registration (phone) |
| 05 | `05-registration-verify-phone.png` | Registration — OTP | Board 01 — Registration (OTP) |
| 06 | `06-registration-details.png` | Registration — details | Board 01 — Registration (details) |
| 07 | `07-registration-synthetic.png` | Registration — synthetic identity | Board 01 — Registration (synthetic identity) |
| 08 | `08-registration-credentials.png` | Registration — passcode/PIN setup | Board 01 — Registration (credentials) |
| 09 | `09-onboarding-only.png` | Onboarding-only state (synthetic customer) | No board frame (beyond approved boards) — Board 01 theme |
| 10 | `10-onboarding-kyc-error.png` | Onboarding-only KYC status **failure/retry state** (finding 3, forced read failure) | No board frame (beyond approved boards) — Board 01 theme |
| 11 | `11-transfer-initial.png` | Transfer — 10-digit account field + recipients | Board 03 — Transfer (field + recipients) |
| 12 | `12-transfer-match.png` | Transfer — verified MonieNaija match (icon, name, masked number) | Board 03 — Transfer (verified match) |
| 13 | `13-transfer-no-match.png` | Transfer — confirmed no-match | Board 03 — Transfer (confirmed no-match) |
| 14 | `14-transfer-beneficiary-search.png` | Transfer — searchable Recent/Saved recipients | Board 03 — Transfer (beneficiary search) |
| 15 | `15-transfer-review.png` | Transfer — fee review | Board 03 — Transfer (fee review) |
| 16 | `16-transfer-unfunded-rejection.png` | Transfer — unfunded, definitive rejection (nothing debited) | Board 06 — Transfer failed (failure styling) |
| 17 | `17-transfer-receipt.png` | Transfer receipt — completed (after funding) | Board 02 — Receipt |
| 18 | `18-history.png` | Transaction history (rejected row = unsigned attempt + "Nothing debited") | Board 02 — Transaction history |
| 19 | `19-history-no-match.png` | History — search, no results | Board 06 — History no results |
| 20 | `20-transaction-detail.png` | Transaction details (settled transfer) | Board 02 — Transaction details |
| 21 | `21-receipt.png` | Receipt (from detail) | Board 02 — Receipt |
| 22 | `22-home.png` | Home — funded balance ₦4,500.00 + recent activity | Board 02 — Home |
| 23 | `23-history-reopened-failed-row.png` | History reopened from Home — rejected row verified | Board 02 — Transaction history |
| 24 | `24-transaction-detail-failed.png` | Transaction details — rejected transfer ("Attempted amount" / "Nothing debited") | Board 02 — Transaction details |
| 25 | `25-cards-empty.png` | Cards — empty | No board frame (Cards not on boards) — Board 02 theme |
| 26 | `26-add-money.png` | Add money — receiving number + Copy/Share | Board 04 — Add money |
| 27 | `27-profile.png` | Profile | Board 05 — Profile |
| 28 | `28-verification.png` | Verification & limits | Board 04 — Verify identity |
| 29 | `29-transaction-pin.png` | Transaction PIN | Board 04 — Transaction PIN |
| 30 | `30-support.png` | Help and support | Board 05 — Help and support |
| 31 | `31-report-a-problem.png` | Report a problem (new ticket) | Board 05 — Report a problem |
| 32 | `32-support-ticket-detail.png` | Support ticket detail | Board 05 — Support ticket detail |
| 33 | `33-credential-recovery.png` | Recovery — login passcode purpose | Board 01 — Recovery |
| 34 | `34-credential-recovery-pin.png` | Recovery — transaction PIN purpose | Board 01 — Recovery (PIN purpose) |
| 35 | `35-home-secondary-empty.png` | Home (secondary customer, no activity) | Board 02 — Home (empty) |
| 36 | `36-history-empty.png` | History (no records yet) | Board 02 — History (empty) |
| 37 | `37-credential-rotation.png` | First-login rotation (temporary password) | Board 01 — Rotation |

Board source images (approved visual standard) are uploaded alongside this index:
`board-01-account-access-1200.png` … `board-06-startup-and-recovery-1200.png`.

## Page-by-page board comparison (all 37 states)

Every captured page was compared against its approved board frame for theme, hierarchy,
icons, colour and copy style (visual spot-checks of the captures plus an OCR sweep of all
37 shots and all 6 boards):

| Board | Frames on the board | Captured counterparts | Verdict |
|---|---|---|---|
| 01 Account access | Welcome, Sign in, Create account, Recover account, Set new password | 02, 03, 04–08, 33, 34, 37 (+09, 10 onboarding) | Consistent — same green/white theme, stepper, buttons. **Directed deviation:** the stepper shows all **5 real steps** (finding 5) where the board sketch shows a simplified 3-step strip. Onboarding states 09/10 have no board frame; they follow Board 01 typography/controls. |
| 02 Home and history | Home, Transaction history, Transaction details, Receipt | 17, 18, 20, 21, 22, 23, 24, 35, 36 (+25 cards) | Consistent — balance hero, row layout, badges, receipt card match. Failed-detail (24) keeps the board's detail structure with the corrected failure copy (finding 1). Cards (25) has no board frame; uses Board 02 tile/empty styling. |
| 03 Send money and beneficiaries | Choose recipient, Verify beneficiary, Saved beneficiaries, Review transfer, Track transfer | 11, 12, 13, 14, 15 | Consistent — account field, verified-match card (icon/name/masked number), searchable saved list, fee review match. Rejection (16) and Track-transfer frames: see "not captured" table. |
| 04 Wallet and security | Add money, Bank deposit details, Withdraw to bank, Verify identity, Transaction PIN | 26, 28, 29 | Consistent — receiving number + Copy/Share (26), verification language without jargon (28, finding 4), PIN screen (29). Bank-deposit-details is the same Add-money state (26); Withdraw to bank deferred. |
| 05 Profile and support | Profile, Help and support, Report a problem, Case details | 27, 30, 31, 32 | Consistent — profile rows/badges (27, badge on one line, no wrapping), support empty state (30), new-ticket form without input overlap (31), case detail with status badge + reply composer (32, finding 2). |
| 06 Startup and recovery | Startup, Verify phone, Enter amount, Transfer failed, History no results | 01, 05, 19, 16 (failure styling) | Consistent — approved loader (01), OTP (05), no-results (19), failure styling (16). Enter-amount is captured inside the in-scope Send flow (15). |

State-level coverage beyond the boards (onboarding normal/error 09–10, empty Home 35,
empty history 36, empty Cards 25, rotation 37) all reuse the same palette, typography and
control styles as their nearest board — no page renders a divergent theme.

## Pages not captured, and why

| Page / frame | Reason |
|---|---|
| Bank withdrawal — "Withdraw to Bank" (Board 04) | Not reachable: the approved scope has no navigation entry to this screen (deferred pending page-by-page approval). |
| BankTransferAddBeneficiarySheet (Board 03 sheet) | Rendered only inside the deferred bank-withdrawal flow; not reachable from the approved Transfer entry. Saved recipients are captured instead (shot 14 — saved recipient in the searchable Recent/Saved list, with the "Saved:" confirmation). |
| TransferStatus — "Still confirming / failed" frames (Board 03/06) | The only navigation route into TransferStatus is the deferred bank-withdrawal flow. In-scope transfers resolve through the Send Money rejection/receipt states (shots 16–17) and the history/detail rejection states (shots 18, 23, 24), which are captured. |
| Android device captures | No Android SDK/adb/emulator in this environment; no replacement APK may be built before page-by-page approval. Browser evidence only. |

## How to review

Open each numbered PNG full-size next to its board frame from the board set (the
comparison table above records the verdict for every state). The automated suite at this
revision is green: application — TypeScript 0 errors, **30 suites / 277 tests passed**,
prettier clean on all changed files (8 pre-existing unformatted files elsewhere remain
untouched); backend — isolated Postgres suites **2 passed / 48 tests passed**
(`kyc-foundation`, `kyc-registration-api`) covering the rejection-display pins (unsigned
attempt + "Nothing debited", settled debits preserved, unknown outcomes unchanged), the
Home focus-reload pin, the non-leak pins (no internal IDs or configuration jargon on
Profile/Verification), the support reply-states pin, and the synthetic onboarding status
read with financial/consent gates intact.
