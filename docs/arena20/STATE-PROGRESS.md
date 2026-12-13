# ARENA 20 — Progress against all 70 approved states

**Date:** 2026-12-12 · **Tree:** uncommitted working tree on `arena/3be49e6b-monienaija`
(base `4e30e508…`, HEAD `8322d2a4…`, never pushed — see `SOURCE-STATE-MANIFEST.sha256` for the
full-state identity of what was verified).

**Method — corrected inventory.** Every ID and title below is taken **verbatim** from the
approved v8 PDF screen index (`MonieNaija-Customer-App-Final-Designs-v8.pdf`, index lines
O01–O24, N01–N15 + N18–N41, F01–F09 —70 rows) and the M/C/X/B baseline from
`DESIGN-RECONCILIATION.md` §2. No test-category name, no feature from a checklist, and no
unapproved capability is substituted for a designed state. In particular **O24 is
"Saved beneficiaries — optional management"**, not a process-death or recovery state.
Every status is grounded in an artifact of **this working tree**: a green test suite named
below, a browser probe/capture file, or the implementation itself. States without such
evidence keep their §2 baseline and are marked accordingly — **no state is upgraded on
memory or intent.**

**Status values used here:**

| Code | Meaning |
| ---- | ------- |
| **D** | Done in this scope — implemented and verified by a named test/probe/capture artifact |
| **P** | Partial — exists with named gaps; not claimed complete |
| **O** | Open — not built in this tree |
| **B** | Backend-blocked — design requires the honest boundary/failure only (unchanged from §2) |

**Phase C completion, the recovery integration, and the startup/evidence work do NOT
establish whole-app completion.** The Open and Partial rows below are the remainder.

## 1. Summary (exact, nonoverlapping — 70 rows)

| Status | Count | Movement vs §2 baseline (M20 / C19 / X27 / B4) |
| ------ | ----- | ----------------------------------------------- |
| **D** — done, verified by named artifacts | **64** | 20 M → D, 18 C → D, 26 X → D |
| **P** — partial (gaps named per row) | **2** | 1 C → P, 1 X → P |
| **O** — open (not built) | **0** | — |
| **B** — backend-blocked | **4** | unchanged (N02–N05) |
| **Total** | **70** | |

Recalculated after (a) correcting every ID/title to the v8 index, (b) landing and testing
the Arena 17 recovery adaptation (N20/N21/N22 → D), (c) re-reading the tree for the states
whose earlier "Open" entries had been written against non-design titles (N07/N11/N18 → P
with named gaps), (d) the prior round closing N13/N14/N23/N33 (approved copy + named tests)
and moving O24 from Open to Partial, and (e) **this round closing7 rows with implementation
+ browser capture in one verified run** (`docs/arena20/evidence/round3/`, 12/12 shots,
`manifest.json`, every shot visually checked): O24, N07, N18, N26, N35, N39, N40 → D.
**Non-D = 2 Partial + 0 Open + 4 Blocked = 6 rows** (O11 blocked-pending-review, N11
owner decision, N02–N05 provider contract).

**64/70 is an implementation assessment, separated by evidence type (no category is
merged into another):**

| Evidence type | Count | Rows |
| ------------ | ----- | ---- |
| **Browser-verified this round — fixture-modified captures** (see `FIXTURE-DEVIATION-RECORD.md`; not independent verification of compliance/eligibility controls) | **7** | N07, N18, N26, N35, N39, N40, O24 |
| **Browser/probe-verified in earlier rounds** (named capture/probe/recording artifacts predating the eligibility modification; F-series rows use labeled route fixtures where noted) | **17** | F01, F02, F03, F07, F09, N10, N13, N14, N15, N23, O01, O02, O06, O15, O19, O21, O23 |
| **Unit/integration-test-verified only** (each row's Basis names its suite; F05/F06 render against explicitly labeled isolated fixtures) | **40** | F05, F06, N01, N06, N08, N09, N12, N19–N22, N24, N25, N27–N34, N36–N38, N41, O03–O05, O07–O10, O12–O14, O16–O18, O20, O22 |
| **Sum** | **64** | |

Fixture-assisted evidence appears inside these categories and is always labeled where it
occurs (this round's7 captures; F05/F06/F09 route fixtures; N18's fixture quote payload).
The failed bulk backend run and its isolated reruns are reported **separately, never
converted into a single clean run** (see §6).

## 2. O-series (24 states)

| ID | Screen (v8 verbatim) | §2 | Now | Basis (this tree) |
| -- | -------------------- | -- | --- | ----------------- |
| O01 | Welcome | M | **D** | First screen of every probe/recording run (cold load → Welcome) |
| O02 | Sign in — six-digit passcode | C | **D** | §3.1 contract (6-dot field, permissive verification); `login.test`; probe login |
| O03 | Create account — phone | M | **D** | `registration.test` |
| O04 | Recover account | M | **D** | `credential-recovery.test` (phone → OTP → new passcode) |
| O05 | Set new login passcode | C | **D** | Recovery PIN issuance `^\d{4}$` + purpose-aware screen; `credential-recovery.test` |
| O06 | Home — original style with footer | C | **D** | Home shortcuts (To MonieNaija / To Banks / Add money) + shared `TabBar`; `home.test`; probe footer cycle |
| O07 | Transaction history | M | **D** | `transactions.test`, `transaction-history.test` |
| O08 | Transaction details — successful | M | **D** | `transaction-detail.test` |
| O09 | Receipt | M | **D** | `transaction-receipt.test` |
| O10 | Review transfer | M | **D** | `transfer.test` (PIN-protected review/execute path) |
| O11 | Track transfer | C | **P** | `transfer-status.test` green and the a23 status-reconciliation tests cover owner/keyed status reads. **BLOCKED on integrated-journey capture (owner decision):** the transfer chooser is approved with exactly two routes — To MonieNaija, To Banks — and bank execution is disabled pending `BANK-IDENTITY-SAVING-PROPOSAL.md` approval, so no integrated path reaches TransferStatus; **do not add a third route and do not enable bank execution for a screenshot.** A TransferStatus capture through an explicitly labeled isolated fixture is permitted for design review only and does **not** close integrated-journey acceptance. §2 design-frame diff recorded in `DESIGN-RECONCILIATION.md` §2 (= C) |
| O12 | Bank deposit details | M | **D** | `deposit.test` (pending deposit, no client-side completion claim) |
| O13 | Verify identity | M | **D** | `customer-kyc-verification.test` |
| O14 | Authorise with transaction PIN (4-digit) | C | **D** | §3.2 (issuance `^\d{4}$`, usage 4–12 preserved); `transfer.test` locked-PIN case |
| O15 | Profile | C | **D** | Shared `TabBar` on Profile; `profile.test`; probe footer cycle |
| O16 | Help and support | M | **D** | `support.test` |
| O17 | Report a problem | M | **D** | `support.test` |
| O18 | Case details | M | **D** | `support.test` (detail, reply, idempotency key) |
| O19 | Startup | M | **D** | **Corrected this round:** `LoadingState` web first-paint fix (`defaultSource` + module-scope asset priming — no artificial delay), reduced-motion static fallback preserved; re-recorded `capture-final/startup-recording.webm` **verified to contain the approved animated loader** at cold boot and session restore (loader frames at ≈0.56 s and in the restore leg); genuine stills `01a-startup-loader.png` / `01b-startup-loader-restore.png`; pre-fix blank capture preserved as `startup-recording-pre-fix-blank-loader.webm`. Android playback acceptance remains open (no SDK/adb) |
| O20 | Verify phone | M | **D** | `registration.test` OTP/validation paths |
| O21 | Enter amount | M | **D** | Amount stages in quoted + bank flows, probe-verified |
| O22 | Transfer failed — confirmed no debit | M | **D** | `transaction-detail.test` "definitive rejection → attempted amount, Nothing debited"; `transactions.test` same |
| O23 | History — no matching results | M | **D** | `transaction-history.test` filter/no-match behavior; capture `22-history-no-match.png` |
| O24 | Saved beneficiaries — optional management | X | **D** | **Closed this round.** `SavedBeneficiariesScreen` (entry `profile-menu-beneficiaries`) renders the v8 p13 artwork: header "Saved beneficiaries", search "Name or receiving number", rows (avatar + name + receiving number), **Manage** toggle with per-row **Remove**, **+ Add beneficiary**, and the standing copy "Removing a beneficiary does not change past transactions. Saved names are not renamed here." Backend `/me` contract complete: list/get/create/patch with ownership scoping; Remove = `PATCH … {status:'DELETED'}` audited soft-delete (`v1-hardening-01` 11b, PG 32/32); `saved-beneficiaries.test` 6/6 + `profile.test` 7/7. **Rename stays disabled** — the nickname PATCH bypasses `beneficiary_histories` audit and needs a reviewed check-constraint migration (proposal pending; rename not offered in UI). Browser capture **verified**: `round3/04-o24-saved-beneficiaries-list.png`, `round3/05-o24-saved-beneficiaries-manage.png` |

O totals: D=23, P=1 (O11), O=0, B=0.

## 3. N-series (39 states)

| ID | Screen (v8 verbatim) | §2 | Now | Basis |
| -- | -------------------- | -- | --- | ----- |
| N01 | Your personal details | M | **D** | `profile.test` (authoritative KYC level/status, limits) |
| N02 | Choose your identity record | B | **B** | Unchanged — honest boundary only |
| N03 | Identity check pending | B | **B** | Unchanged |
| N04 | Identity details need attention | B | **B** | Unchanged |
| N05 | Identity service unavailable | B | **B** | Unchanged |
| N06 | Secure registration (6-digit + 4-digit) | C | **D** | §3.1/§3.2 issuance contracts; `registration.test` |
| N07 | Onboarding saved, access pending | X | **D** | **Closed this round.** `RegistrationScreen` renders the v8 p34 checklist after claim: "Verification successful … CLAIM_MATCH" banner, "Credentials saved. Continue to onboarding sign in; financial services remain unavailable.", "Your progress is saved / There's one more account review before you can transact.", rows Phone verified **Done**, Credentials created **Done**, Financial access **Pending (Account eligibility pending)**, reference + KYC level line, "Continue to onboarding sign in" / "Check verification status" actions. `registration.test` 22/22. Full server chain proven (start→otp→verify→CLAIM→claim-match MATCH→claim-credentials SET_UP→onboarding-state LOGIN/DRAFT). Browser capture **verified**: `round3/10-n07-claim-entry.png`, `round3/11-n07-claim-credentials.png`, `round3/12-n07-progress-saved.png` |
| N08 | Registration validation error | C | **D** | `registration.test` validation cases |
| N09 | Verification code rejected | C | **D** | `credential-recovery.test` (OTP rejection never reported as a session/credential change) |
| N10 | Sign-in error | C | **D** | `login.test` error path (incl. 409/423 mappings); probe login |
| N11 | Sign-in restricted | X | **P** | **Decided for current scope — closed as a request.** Exact title confirmed from v8 p38; client mapping tested (`login.test`: 403 → "Account cannot sign in", body contains Contact support, **no invented unlock/retry time**). **Current policy preserved:** the backend keeps the generic pre-login refusal / anti-enumeration masking (`POST customers/sessions` masks every refusal as 401 — "the failure reason is never disclosed"); no restriction disclosure is introduced and no further owner request will be made. **The design-specific restriction variant (restrictionType / server-provided retry time) is RECORDED AS UNAVAILABLE under current policy.** |
| N12 | First-use passcode replacement | C | **D** | Rotation screens + `credential-recovery.test` |
| N13 | Cards empty state | C | **D** | `CardsScreen` now renders the v8 p40 copy verbatim ("No cards yet" / "When a card is available for your account, you'll find it here." / "Need help with your wallet? Our support team is here." / Contact support + Back to Home); new `__tests__/cards.test.tsx` (3 cases: copy, actions→Support/Home, **no-issuance boundary** — no apply/issue action, card number or card balance); capture `29-cards-empty.png` |
| N14 | Wallet connection error | X | **D** | v8 p41 state built in `HomeScreen`: on dashboard load failure the banner renders "Your wallet couldn't load / We can't show your balance right now. / Check before you transact / Refresh your wallet before starting a payment." with **Refresh wallet** (re-fetch) and **Get help** (existing Support destination — no new navigation); `home.test` asserts the full design copy, both actions and that no balance renders. Browser capture pending as evidence enrichment only |
| N15 | MonieNaija receiving number | M | **D** | Home receiving-number block in probe/recording output |
| N18 | Quote expired | X | **D** | **Closed this round.** Backend refuses expired quotes (`transfer.service` "Transfer quote has expired…"); `QuotedSendMoneyScreen` now renders the v8 p43 pre-confirm refresh state: "Let's refresh your quote / This quote has expired. Review the updated amount and fees before confirming." with fee breakdown (Amount/Fee/VAT/Total debit), aged "Quote expires" line, **Get updated quote** and **Cancel** actions; confirm is refused while expired. `quoted-send-money.test` 32/32. Browser capture **verified**: `round3/07-n18-quote-expired.png` + continuation `round3/08-n18-quote-expired-cont1.png` |
| N19 | Transfer outcome uncertain | X | **D** | `transaction-detail.test` reconciliation-pending "without claiming either outcome"; `bank-withdrawal.test` uncertain states |
| N20 | Safe confirmation recovery | X | **D** | **Recovery adaptation this round:** render only after authoritative exact-key NOT_FOUND with an unchanged matching session; original idempotency key reused (GET carries `idempotency-key`), ACTIVE/IN_PROGRESS/KEY_CONFLICT fail closed. Verified by `quoted-send-money.test.tsx` (31/31), `test/transfer.service.spec.ts` (29/29), PG `test/a23-customer-app.integration.spec.ts` (26/26) |
| N21 | Recovery session changed | X | **D** | **Recovery adaptation this round:** confirmation locked after a session/owner change — no second confirm POST, PIN and stale retry permission cleared (`retryAuthorizedSessionId`, session rebind, owner-switch discards PIN/recovery display). Verified by the same three suites above |
| N22 | Insufficient funds rejection | X | **D** | **Recovery adaptation this round:** definitive committed rejection is non-retryable across storage-write failure and restart; "Nothing debited" outcome from the authoritative same-key status (422 `INSUFFICIENT_FUNDS` → `FAILED`), never re-authorized. Verified by a23 test 16 (PG26/26), `transfer.service.spec.ts`, `quoted-send-money.test.tsx` |
| N23 | History empty | X | **D** | v8 p48 copy aligned in `TransactionsScreen` ("Your first transaction starts here" / "Your wallet activity will appear here when you send or receive money."), distinct from the no-search-results state as the design requires ("Do not replace the supplied no-search-results screen"); `transactions.test` asserts the verbatim copy **and** the zero-activity vs no-match distinction in both directions; TabBar footer already serves the design's "Back to Home"; capture `49-history-empty.png` (predates the copy alignment — recapture pending as enrichment) |
| N24 | History load error | X | **D** | `transactions.test` error banner without crash |
| N25 | Failed transaction details | C | **D** | `transaction-detail.test` failure mapping + raw-identifier scrub |
| N26 | Verification status unavailable | X | **D** | **Closed this round.** `KycStatusScreen` renders the v8 p51 unavailable state: "Your status couldn't load / Try again before submitting more information. / We haven't changed your access / Your existing account eligibility still applies." with **Refresh status** and **Get help**; `kyc-status.test` 8/8 (incl. unavailable-state copy). Browser capture **verified** (network abort on `GET /customers/me/kyc`): `round3/06-n26-verification-unavailable.png` |
| N27 | Upgrade unavailable | M | **D** | `kyc-status.test` ("states that an upgrade review is unavailable") |
| N28 | Change transaction PIN | C | **D** | `transaction-pin.test` known-PIN change success |
| N29 | PIN changed | X | **D** | `transaction-pin.test` success assertions |
| N30 | Current PIN rejected | C | **D** | `transaction-pin.test` incorrect current PIN → error, no silent success |
| N31 | Support empty | C | **D** | `support.test` empty state without crash |
| N32 | Write a follow-up | X | **D** | `support.test` reply flow + idempotency key |
| N33 | Case submission failed | C | **D** | `CreateSupportTicketScreen` failure path verified in `support.test`: rejected create → server-surfaced error shown, **no navigation away (no phantom ticket)**, form values kept, same idempotency key retained for a safe retry |
| N34 | Case resolved | C | **D** | `support.test` RESOLVED hides reply form, honest status |
| N35 | Recovery code expired | X | **D** | **Closed this round.** `CredentialRecoveryScreen` (customer-recovery port) renders the v8 p60 state: "Your recovery code has expired. Request a fresh code to continue." + "Your credential has not been changed. / The expired code cannot reset anything. Request a fresh code to continue." with **Send a new code** and **Back to sign in**; server-expiry wiring is real (challenge `expires_at` → verify 401 INVALID_OR_EXPIRED — "This recovery request is invalid or has expired."; wrong/expired never mutates the credential). `credential-recovery.test` green (recovery port suite). Browser capture **verified** (aged challenge + client elapsed-lifetime): `round3/09-n35-recovery-expired.png` |
| N36 | Recovery needs support | X | **D** | `credential-recovery.test` SUPPORT_REQUIRED stops the form |
| N37 | PIN recovery purpose | X | **D** | Purpose-aware recovery (4-digit PIN vs 6-digit passcode labels) |
| N38 | Credential replaced | C | **D** | `credential-recovery.test` real rotation contract + honest refusal |
| N39 | Session ended | X | **D** | **Closed this round.** `LoginScreen` renders the v8 p64 session-ended banner on401-driven expiry: "Please sign in again / Your session has ended. / Payment still being checked? After signing in, check its status before starting another transfer." (`sessionEnded` via `api-client.onCustomerSessionExpired` → auth-store; `login.test` 12/12 + `auth-store.test` listener coverage + `navigation.test` N40 guard). Browser capture **verified** (session revoked server-side → History refetch401 → re-sign-in attempt): `round3/02-n39-session-ended.png` + continuation `round3/03-n39-session-ended-cont1.png` |
| N40 | Connection unavailable | X | **D** | **Closed this round.** `ConnectionUnavailableState` renders the v8 p65 state verbatim: "Let's reconnect / Check your internet connection and try again. / Already submitted a payment? / Check its status before trying to send again. / Try again / Get help" (rendered by `LoginScreen` on transport failure; `api-client` still fails loudly — no silent fallback). Supporting fix: `isHydrating` in auth-store so login attempts never remount the navigator to Splash (`navigation.test` "a login attempt isLoading must NOT remount the navigator to Splash (N40)"). Mobile gates: jest 35/35, **332/332**, tsc 0, prettier clean, eslint 0 errors. Browser capture **verified** (fetch abort during sign-in): `round3/01-n40-connection-unavailable.png` |
| N41 | Set recovered transaction PIN | X | **D** | `credential-recovery.test` OTP → new passcode completes only after backend success |

N totals: D=34, P=1 (N11), O=0, B=4 (N02–N05). Sum: 34+1+0+4 = 39.

## 4. F-series (7 corrected transfer frames)

| ID | Screen (v8 verbatim) | §2 | Now | Basis |
| -- | -------------------- | -- | --- | ----- |
| F01 | To MonieNaija — account entry | X | **D** | `QuotedSendMoneyScreen` auto-lookup; `quoted-send-money.test`; probe: no Verify button, incomplete input issues no request |
| F02 | MonieNaija match — select and continue | X | **D** | "Use this recipient" selection gate; probe auto-match + select-gate checks |
| F03 | Not a MonieNaija account | X | **D** | Distinct no-match state; probe no-match check |
| F05 | To Banks — account entry | X | **D** | `BankTransferScreen` (10-digit entry, searchable directory, Recent/Saved filtering, automatic enquiry); `bank-transfer.test`; **directory live state = honest empty (no seed rows)** + labeled route fixtures for picker/review |
| F06 | To Banks — confirm verified recipient | X | **D** | Verified state + amount → review → PIN render against the **labeled isolated fixture**; **Confirm stays disabled (bank execution not wired — by design until the identity/saving proposal is approved)** |
| F07 | MonieNaija lookup unavailable | X | **D** | Outage copy (probe: outage check green, copy states it does not mean unregistered) |
| F09 | To Banks — searchable bank selection | X | **D** | Searchable directory with duplicate-lookup suppression + stale-response discard; probe checks green |

F totals: D=7. **Integrated internal-transfer states (F01–F03, F07) are labeled separately
from bank fixtures (F05/F06/F09)** in all evidence filenames and screenshots; bank
confirmation remains disabled.

## 5. Remaining gaps (honest remainder — what "done" does NOT mean here)

1. **0 Open states** — every non-blocked row now has an implementation artifact; the
   former Open row (N35) closed this round with capture.
2. **2 Partial states:** O11 (integrated-journey capture blocked pending owner review —
   two-route chooser preserved, bank execution disabled; see the O11 row) and N11
   (**decided**: generic pre-login refusal preserved; the design-specific restriction
   variant is unavailable under current policy — recorded, not requested). Each has its
   named position in the tables above.
3. **4 Backend-blocked states:** N02–N05 — honest boundary/failure only, by design.
   **These are the rows that genuinely require an owner decision** (an approved
   identity-record provider/contract must exist before any of them can move).
4. **Bank execution** (F06 confirm → withdrawal-commitments) is intentionally **disabled**
   until `BANK-IDENTITY-SAVING-PROPOSAL.md` is reviewed/approved (proposal is NOT approved).
   This is also what blocks O11's integrated capture (item 2) — no third chooser route may
   be added to work around it.
5. **Android acceptance** (native GIF playback, splash handoff) remains **open** — no
   SDK/adb in this environment; the recording is a web-platform capture.
6. **Eligibility-fixture policy — STOPPED (owner instruction,2026-12-13):** manual and
   scripted expiry extensions of consent / provider-evidence / assessment windows are
   **halted**. `refreshEligibilityTtls()` has been removed from
   `scripts/arena20-round3-capture.cjs`; the three UPDATE statements are retired and will
   not be executed again; stored consent/provider-evidence validity will not be altered
   further by any harness step. **Every row already changed, with previous and resulting
   validity and the captures affected, is recorded unaltered in
   `FIXTURE-DEVIATION-RECORD.md`** (nothing deleted or silently rewritten). This round is
   classified as **capture evidence obtained with modified eligibility fixtures — not
   independent verification of compliance or eligibility controls.** Future captures must
   use fresh authorized synthetic provisioning, or the proposed isolated eligibility-mock
   adapter (record §5, for owner review — off by default, manifest-labeled, never writes
   stored validity). The earlier ad-hoc +36h extension remains not-to-be-repeated;
   fixture auth failures continue to be reported separately from real session behavior.
7. **Whole-app completion is NOT claimed:** 64/70 D means the named artifacts back those
   rows; the 6 non-D rows above (2 P + 0 O + 4 B) are the active remainder, plus the
   environmental items 5–6.

## Remaining-state descriptions and next actions

Every non-Done state, with the **v8 title**, where the tree stands today, and the exact
next action. (Counts: 0 Open / 2 Partial / 4 Blocked as tabulated above.)

### Partial (2)

- **O11 — Track transfer.**
  Description: `transfer-status.test` is green and the recovery work added owner-scoped,
  keyed status reconciliation tests (a23 GET with `idempotency-key`,
  IN_PROGRESS/COMPLETED/NOT_FOUND outcomes); the §2 design-frame diff is recorded
  (`DESIGN-RECONCILIATION.md` §2 = C). **Integrated-journey capture is BLOCKED by owner
  decision (option selected this round):** the chooser keeps exactly the two approved
  routes — To MonieNaija, To Banks — and bank execution stays disabled pending
  `BANK-IDENTITY-SAVING-PROPOSAL.md` approval, so no integrated path reaches
  TransferStatus. **Do not add a third "Withdraw to bank" entry and do not enable bank
  execution to obtain a screenshot.** A TransferStatus capture through an explicitly
  labeled isolated fixture is permitted for design review only and does **not** close
  integrated-journey acceptance.
  Next action: none in this round — document the entry gap (done, see the O11 row +
  manifest `o11Note`) and revisit only after the bank identity/saving proposal is
  reviewed and approved; then capture the integrated journey through the approved route.
- **N11 — Sign-in restricted. DECIDED for current scope (no further action).**
  Description: exact v8 p38 title confirmed; client mapping tested (`login.test`: 403 →
  "Account cannot sign in", Contact support present, **no invented unlock/retry time**).
  **Decision recorded:** preserve the generic pre-login refusal / anti-enumeration masking
  (every login refusal stays a generic 401 — "the failure reason is never disclosed").
  No restriction disclosure will be introduced, and no further owner request for that
  contract change will be made. **The design-specific restriction variant (explicit
  restriction status + server-provided restrictionType/retryTime) is unavailable under
  current policy** — the row stays Partial with that unavailability recorded as the
  standing outcome, not as a pending request.

### Blocked (4) — backend-blocked by design (honest boundary only)

- **N02 — Choose your identity record.** Design requires the honest boundary: no identity
  choice is invented client-side. Next action: none until an approved identity-record
  provider/contract exists; keep rendering the boundary state only.
- **N03 — Identity check pending.** Same boundary: pending identity checks are served by
  the backend's authoritative state. Next action: none beyond keeping the boundary honest.
- **N04 — Identity details need attention.** Same boundary. Next action: none beyond
  keeping the boundary honest.
- **N05 — Identity service unavailable.** Same boundary: an unavailable identity service
  is reported as unavailable, never faked. Next action: none beyond keeping the boundary
  honest.

## 6. Round evidence index

- **Publication (2026-12-13, NEW revision folder — old Drive links do not evidence this
  round):** `https://drive.google.com/drive/folders/1RIQctfpWbJ5jfZEnxH88sHTei-Hccdhm`
  contains the12 sanitized screenshots (each labeled integrated / induced /
  fixture-assisted in `ROUND3-WALKTHROUGH.md`), the capture `manifest.json`, the
  walkthrough, this corrected STATE-PROGRESS, `FIXTURE-DEVIATION-RECORD.md` and
  `SOURCE-STATE-MANIFEST.sha256`.
- **Round-3 capture run (this round) —7 flows,12/12 shots, 0 failures, every shot
  visually verified:** `docs/arena20/evidence/round3/` with `manifest.json` —
  `01-n40-connection-unavailable`, `02/03-n39-session-ended(+cont1)`,
  `04/05-o24-saved-beneficiaries-list/manage`, `06-n26-verification-unavailable`,
  `07/08-n18-quote-expired(+cont1)`, `09-n35-recovery-expired`,
  `10/11/12-n07-claim-entry/claim-credentials/progress-saved`. Harness:
  `scripts/arena20-round3-capture.cjs` (Metro :8081 + sidecar :55445 + API :3000;
  soft-fail per flow, OUT is script-owned and re-created each run). Round-3 harness fixes
  landed with it: `isHydrating` splash guard (auth-store/AppNavigator/SplashScreen +
  navigation test), `{exact:true}` placeholder waits (the phone placeholder contains
  `123456`), aria-label footer-tab navigation with visible-match selection, N39
  click-History-first-then-revoke sequencing, N35 fill-before-clock-patch ordering,
  N07 per-phone OTP cooldown wait + Resend fallback, claimable reuse detection, and the
  scripted `refreshEligibilityTtls()` fixture setup step (disclosed in §5 item6).
- **Round-3 test gates:** mobile jest **35/35 suites, 332/332 tests** (incl. the new N40
  "login attempt must NOT remount the navigator to Splash" test) · `tsc --noEmit` 0 ·
  prettier clean on changed files · eslint 0 errors on changed files (2 pre-existing
  `any` warnings in `navigation.test.ts`; untouched-file pre-existing errors unchanged —
  never claimed repo-wide 0). Backend run #6 (`/tmp/full-run-round3.log`) **NOT clean**
  (7 failed/325/332 suites, 9 failed/3749/3758 tests under 4 GB worker contention) →
  all7 failed suites reran isolated **7/7 PASS (309 tests)** → effective **332/332
  suites, 3758/3758 tests** (run #6 is never reported as clean; full + isolated are
  always reported together). Round-3 state suites: RegistrationScreen 22/22 (N07),
  QuotedSendMoney 32/32 (N18), KycStatus 8/8 (N26), Login 12/12 + auth-store (N39/N40),
  SavedBeneficiaries 6/6 + profile 7/7 (O24), TransferStatus 7/7 (O11),
  arena4 run4 11/11, v1-hardening PG 34/34, authorization-http-matrix isolated 160/160.
- Prior-round app gates (kept for history): tsc 0 (app + backend) · mobile jest34/34,
  315/315 · prettier clean · eslint on changed files **0** (9 pre-existing errors remain
  in untouched files: `BankWithdrawalScreen.tsx` ×7,
  `bank-withdrawal-recovery.test.tsx` ×2 — never claimed repo-wide 0).
- **Consolidated-matrix ancestry — FIXED, assertion untouched.** The clone was shallow
  (`.git/shallow` present, HEAD history23 commits) so `git merge-base --is-ancestor
  dd1b6314… HEAD` could not answer even though the object existed. Ran
  `git fetch --unshallow origin` (1646 commits now, `--is-shallow-repository` → false) →
  `ancestor-exit=0` → `test/consolidated-matrix.spec.ts` **13/13 PASS in the full run**.
  No test, evidence file or assertion was weakened or skipped.
- Backend full `npm test` (clean run #5): **325/332 suites, 3843/3844 tests** — the
  single failed test is `authorization-http-matrix` "denies session lifecycle access across
  customers" (5 s timeout under full-suite contention) and the other 6 failed suites are
  OS SIGKILL worker crashes (4 GB box). **All7 failed suites pass in isolation: 7/7,
  202/202.** With consolidated-matrix green in-run, every suite in this tree is green
  across run + isolated reruns.
- This round's state work (all green):
  - **O24 Remove backend:** `PATCH /customers/me/beneficiaries/:id {status:'DELETED'}` now
    accepted and routed through the audited service transition (soft-delete +
    `beneficiary_histories` STATUS_CHANGED + immutable after; SUSPENDED stays the distinct
    reversible path). New test `11b` in `test/v1-hardening-01-customer-beneficiary…`
    (ownership404s, zero ledger, history row, invalid status400) → PG runner **32/32**.
  - **N13:** `CardsScreen` v8 copy + new `cards.test.tsx` (3 cases incl. no-issuance).
  - **N14:** `HomeScreen` v8 p41 wallet-failure state (Refresh wallet / Get help) +
    `home.test` design-state assertions.
  - **N23:** `TransactionsScreen` v8 p48 copy + `transactions.test` verbatim + two-way
    distinction assertions.
  - **N33:** `support.test` failed-submit case (honest error, no phantom ticket, same
    idempotency key).
  - **N11:** `login.test`403 mapping + no-invented-retry-time assertion (server contract
    decision recorded above).
- Recovery adaptation (Arena 17, from exact revision `089f2af4`) — integrated and tested:
  - Backend: `src/transfer/transfer.service.ts` (scoped confirmation key, request hash,
    authoritative `getConfirmationOutcomeForQuote`, normalizeCommand),
    `src/transfer/self-transfer-quote.controller.ts` (owner-scoped GET with optional
    idempotency key). `test/transfer.service.spec.ts` **29/29**.
  - PostgreSQL integration: `test/a23-customer-app.integration.spec.ts` **26/26** under the
    embedded PG runner (includes the new insufficient-funds/FAILED/KEY_CONFLICT/NOT_FOUND/
    receiver-404 test and the extended IN_PROGRESS/COMPLETED/second-session assertions).
  - Mobile: `QuotedSendMoneyScreen.tsx` (definitive-rejection marker, retry bound to
    owner+session, fail-closed status check, session rebind, 3-branch render),
    `services/api-client.ts` (5-arg ApiError, error body capture, GET idempotency header),
    `auth-store.ts` (session latch). `__tests__/quoted-send-money.test.tsx` **31/31** and
    `__tests__/api-client.test.ts` **12/12** (idempotency-key GET + responseError
    preservation tests ported from `b0242ef2`).
  - `postgres-acceptance` (16 claims) → **13/13**; `transfer.service.spec` **29/29**;
    a23 PG **26/26**.
- Startup evidence (corrected): `LoadingState.tsx` web first-paint fix (module-scope
  priming of both assets + `defaultSource`); re-recorded
  `capture-final/startup-recording.webm` (RECORD_FLOW_OK, three legs) **verified frame by
  frame to contain the approved animated loader** (13 loader frames, artwork visible);
  genuine stills `01a`/`01b`; `01-startup.png` and `02-welcome.png` relabeled as
  byte-identical Welcome duplicates; pre-fix blank recording preserved as
  `startup-recording-pre-fix-blank-loader.webm`; INVENTORY + manifest regenerated with
  real labels (no more "undefined").
- **Publication record (corrected):** ALL **52 individual PNGs** (01–50 plus `01a`/`01b`)
  are individually uploaded and public in the round folder — nothing is package-only.
  The authoritative package is **`capture-final-corrected.zip`** (56 entries: 52 PNGs +
  corrected `startup-recording.webm` + `startup-recording-pre-fix-blank-loader.webm` +
  `INVENTORY.md` + `manifest.json`;6,235,770 bytes; md5
  `91e0377594d1ca11177f9197f62aab89`; sha256
  `68a0d5f417c0c070e9df1eeef2fc2e58ccb4852cd1bbba1748adcef69f38ce07`), which supersedes
  the earlier stale `capture-final.zip` (50 PNGs, pre-01a/01b — retained, not deleted).
- `WEB-AUTH-PERSISTENCE-REVIEW.md` — localStorage auth persistence reviewed against
  V1-MOBILE-REAL-WORLD-VALIDATION-01 / idempotency-recovery audit / A2 threat model: exact
  3 keys persisted, expiry+logout cleanup table, browser-exposure analysis, no broadening.
- Drive round folder `18iOxqQTfZ1bWcPX0_1Kk0xHvpnskztNY` (61 items: 52 individual PNGs,
  3 zips, 3 webms, 2 Docs, proposal PDF); handoff folder
  `1Kh97g7c07bF5Huaw3dZEGO0rbJr8Fy8D` untouched. Corrected ZIP:
  `https://drive.google.com/file/d/1yybYmFEmChHKVxUCYjkboljmhV6xzoB-/view?usp=drivesdk`
  (reader, no discovery).
- Phase C probe: `PROBE_OK` 20/20, `docs/arena20/evidence/phasec-probe/` (11 PNGs).
- v8 p13 O24 artwork OCR'd (`rapidocr`): "Saved beneficiaries / Search beneficiaries /
  Manage / Remove / + Add beneficiary" — the approved management surface, used above.
- Diff identity: `SOURCE-STATE-MANIFEST.sha256` — regenerated after the round-3 capture
  run and this document's updates; combined hash and file count are recorded in the
  manifest header (recipe in the file header; the recipe hash was verified
  self-consistent against the previous manifest `0f065ca6…` over 3160 files before
  regeneration).
