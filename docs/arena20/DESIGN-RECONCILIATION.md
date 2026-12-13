# ARENA 20 — Phase A: Design-package reconciliation (corrected, v2)

Date: 2026-12-11 · Branch `arena/3be49e6b-monienaija` · HEAD `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6` (local, never pushed; no PR; no CI) on captured `25f86fdda8ae6057e29f54dac2eba5183ecab13a`, base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`.

v2 supersedes v1: replaces approximate counts with the exact nonoverlapping mapping of all 70 approved states, records the verified credential-transition decisions, and records the verified beneficiary lifecycle. Correction requests from the reviewer are folded in; nothing from v1's package confirmation or backend-capability inspection is withdrawn.

## 1. Design package (dependency confirmed — nothing substituted)

| File                                                                     | Bytes     | Pages                                                              |
| ------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------ |
| `/tmp/arena-coding-uploads/MonieNaija-Customer-App-Final-Designs-v8.pdf` | 5,527,260 | 73                                                                 |
| `/tmp/arena-coding-uploads/Corrected-Transfer-Journeys.pdf`              | 457,286   | 7 (F01, F02, F03, F05, F06, F07, F09 — duplicates of v8 pp. 67–73) |

**Exactly 70 states, IDs preserved as printed (gaps are real):**

- **O-series: 24 IDs** — O01 … O24 (consecutive).
- **N-series: 39 IDs** — N01 … N15, then N18 … N41. **N16 and N17 do not exist in the package.**
- **F-series: 7 IDs** — F01, F02, F03, F05, F06, F07, F09. **F04 and F08 do not exist**; the seven corrected transfer frames are not consecutive.

24 + 39 + 7 = 70. Every state below carries exactly one status: **M** matches existing · **C** exists, needs correction · **X** missing (build) · **B** backend-blocked (boundary + honest failure only).

## 2. Exact state mapping (70 rows, nonoverlapping)

### O-series (24)

| ID  | Screen                            | St  | ID  | Screen                                    | St  |
| --- | --------------------------------- | --- | --- | ----------------------------------------- | --- |
| O01 | Welcome                           | M   | O13 | Verify identity                           | M   |
| O02 | Sign in — six-digit passcode      | C   | O14 | Authorise with transaction PIN (4-digit)  | C   |
| O03 | Create account — phone (5 steps)  | M   | O15 | Profile (footer-aligned)                  | C   |
| O04 | Recover account                   | M   | O16 | Help and support                          | M   |
| O05 | Set new login passcode            | C   | O17 | Report a problem                          | M   |
| O06 | Home — original style with footer | C   | O18 | Case details                              | M   |
| O07 | Transaction history               | M   | O19 | Startup                                   | M   |
| O08 | Transaction details — successful  | M   | O20 | Verify phone                              | M   |
| O09 | Receipt                           | M   | O21 | Enter amount                              | M   |
| O10 | Review transfer                   | M   | O22 | Transfer failed — confirmed no debit      | M   |
| O11 | Track transfer                    | C   | O23 | History — no matching results             | M   |
| O12 | Bank deposit details              | M   | O24 | Saved beneficiaries — optional management | X   |

O totals: M=17, C=6, X=1, B=0.

### N-series (39)

| ID  | Screen                                  | St  | ID  | Screen                          | St  |
| --- | --------------------------------------- | --- | --- | ------------------------------- | --- |
| N01 | Your personal details                   | M   | N23 | History empty                   | X   |
| N02 | Choose your identity record             | B   | N24 | History load error              | X   |
| N03 | Identity check pending                  | B   | N25 | Failed transaction details      | C   |
| N04 | Identity details need attention         | B   | N26 | Verification status unavailable | X   |
| N05 | Identity service unavailable            | B   | N27 | Upgrade unavailable             | M   |
| N06 | Secure registration (6-digit + 4-digit) | C   | N28 | Change transaction PIN          | C   |
| N07 | Onboarding saved, access pending        | X   | N29 | PIN changed                     | X   |
| N08 | Registration validation error           | C   | N30 | Current PIN rejected            | C   |
| N09 | Verification code rejected              | C   | N31 | Support empty                   | C   |
| N10 | Sign-in error                           | C   | N32 | Write a follow-up               | X   |
| N11 | Sign-in restricted                      | X   | N33 | Case submission failed          | C   |
| N12 | First-use passcode replacement          | C   | N34 | Case resolved                   | C   |
| N13 | Cards empty state                       | C   | N35 | Recovery code expired           | X   |
| N14 | Wallet connection error                 | X   | N36 | Recovery needs support          | X   |
| N15 | MonieNaija receiving number             | M   | N37 | PIN recovery purpose            | X   |
| N18 | Quote expired                           | X   | N38 | Credential replaced             | C   |
| N19 | Transfer outcome uncertain              | X   | N39 | Session ended                   | X   |
| N20 | Safe confirmation recovery              | X   | N40 | Connection unavailable          | X   |
| N21 | Recovery session changed                | X   | N41 | Set recovered transaction PIN   | X   |
| N22 | Insufficient funds rejection            | X   |     |                                 |     |

N totals: M=3, C=13, X=19, B=4.

### F-series (7)

| ID  | Screen                                 | St  |
| --- | -------------------------------------- | --- |
| F01 | To MonieNaija — account entry          | X   |
| F02 | MonieNaija match — select and continue | X   |
| F03 | Not a MonieNaija account               | X   |
| F05 | To Banks — account entry               | X   |
| F06 | To Banks — confirm verified recipient  | X   |
| F07 | MonieNaija lookup unavailable          | X   |
| F09 | To Banks — searchable bank selection   | X   |

F totals: X=7.

### Grand totals (exact, nonoverlapping)

| Status                       | Count  |
| ---------------------------- | ------ |
| M — matches existing         | 20     |
| C — exists, needs correction | 19     |
| X — missing (build)          | 27     |
| B — backend-blocked          | 4      |
| **Total**                    | **70** |

## 3. Credential transitions — inspected, decided, implemented

Inspection covered credential creation (registration/onboarding/claim), recovery, rotation, change, and existing-user login. Rules applied: (a) verification of existing credentials never tightens — nobody is stranded; (b) issuance of new/changed credentials follows the approved product contract with **authoritative backend validation**, not client-only; (c) no credential values are reproduced anywhere.

### 3.1 Six-digit login passcode

- **Verified existing state:** the app's registration path already issued `^\d{6}$` passcodes (onboarding SetupDto + service). Other issuance surfaces enforced a legacy **minimum-8** rule: `POST customers/registration` (complete), `POST customers/credentials/rotate` (newPassword), `POST customers/me/password` (change). Login verification accepts any non-empty credential (opaque hash) — including staff-issued temporary passwords (nonnumeric, longer).
- **Decision — compatible transition, implemented:** all issuance surfaces now authoritatively require `^\d{6}$` for the new login credential (complete-registration DTO, rotate DTO, change handler, plus the app UI). **Verification surfaces stay permissive**: login, current-credential proof in rotation/change, and onboarding-login keep accepting any existing credential — pre-transition and temporary credentials keep working; no user is forced to change. The sign-in field itself stays format-permissive client-side (labelled "6-digit login passcode" per O02) so temporary/non-6-digit credentials can still be typed; the six-dot mask follows the design.
- Not a blocker: supported without contract breakage.

### 3.2 Four-digit transaction PIN

- **Verified existing state:** issuance allowed 4–12 digits (transaction-pin create/change) and six digits (onboarding/synthetic/claim SetupDto); usage (transfer authorisation, withdrawal-commitments, verify endpoint, current-PIN proof) accepts 4–12. Existing provisioned PINs are six digits.
- **Decision — compatible transition, implemented:**
  - **Issuance tightened authoritatively** to `^\d{4}$`: transaction-pin create, change `newPin`, onboarding/synthetic/claim SetupDto (DTO **and** service-level validators).
  - **Usage preserved at `4–12`**: transfer PIN, withdrawal-commitment PIN, verify endpoint, change `currentPin` — pre-transition PINs continue to authorise; the change flow lets an existing holder prove the old PIN and replace it with a four-digit one.
  - **App:** new/change PIN fields enforce exactly 4 digits (client); the current-PIN field keeps 4–12; registration PIN field is exactly 4; the transfer authorisation entry is unchanged (4–12) so legacy PINs are not stranded.
  - Test/provisioning fixtures re-baselined to four-digit issuance values; usage-side legacy values kept where they exercise the preserved contract.
- Not a blocker: approved transition implemented; an eventual forced migration of remaining legacy PINs is an open product decision (recorded, not required for this scope).

### 3.3 What was NOT changed

Agent credential contracts, session/authz, MFA/compliance, ledger, idempotency, fee/limit/identity/refund/provider policy, aggregator functionality.

## 4. Beneficiary lifecycle — verified against schema and listing behavior

Verified facts (schema `customer_beneficiaries` + services):

1. Unique per customer on `normalized_destination_identifier` (= the 10-digit account number) where not deleted → **retries cannot create duplicates**; a create attempt for an existing destination returns 409 and must resolve to the existing row.
2. Bank-account beneficiaries are created only after a provider name enquiry returns RESOLVED; UNAVAILABLE refuses creation (no unverified destination is ever stored). Destination binding (owner/bank/account/name) is immutable — DB trigger `beneficiary_binding_guard`.
3. `listBeneficiaries` returns **every non-deleted row regardless of nickname or status** → **absence of a user-entered name does not mean "not saved"** (v1's nickname-filter idea is rejected). The Saved section shows all ACTIVE bank beneficiaries with their provider-resolved account name, bank and account number; `nickname` is only a user label.
4. Execution (`POST customers/me/withdrawal-commitments`) requires a `beneficiaryId`, PIN, idempotency key; it never submits to a provider and fails closed without execution authority.

**Decisions:**

- The recipient record is created as part of the verified flow (backend contract); saving never gates continuation — the user is never asked to pre-save anything.
- The F06 "Save recipient (optional)" toggle maps to post-transfer persistence state: ON → the binding stays ACTIVE (offered in Saved); OFF → after a successful transfer the binding is set SUSPENDED (kept for audit/execution history, not offered as a saved recipient; re-use later re-verifies and re-activates it). This preserves the design promise without pretending an execution-required row does not exist.
- Selecting any existing recipient (Recent or Saved) always triggers a **fresh account enquiry** before the amount stage; a changed/unavailable result blocks progression (stale verification is never reused); identity or bank changes clear the verified identity and force a fresh lookup; a same-account-number/different-bank conflict surfaces as an honest error (the unique key is the account number alone — recorded as a backend-identity observation).
- No eligibility or execution-authority bypass; provider success is impossible in this environment (no provider registered) → those paths render clear unavailable/uncertain states, evidence **fixture-labeled** (deterministic test transport) or labeled as induced failure.

## 5. Backend capabilities (unchanged from v1, confirmed)

- `GET /customers/me/banking/banks?search=` — authoritative ACTIVE+NIP directory.
- `POST /customers/me/banking/account-enquiry` → `RESOLVED | NOT_FOUND | UNAVAILABLE` (provider contract; never a local guess; no provider ⇒ UNAVAILABLE).
- `customers/me/banking/beneficiaries` (list/create bank-accounts/patch).
- `POST /customers/me/withdrawal-commitments` + `GET …/by-idempotency/:key` — the only customer-facing external-bank money-movement boundary; idempotent; PIN-gated; fails closed.
- `GET /customers/me/transfer-recipient?identifier=&currency=` — internal lookup; unknown ⇒ 404 (→ F03), other failures ⇒ F07.
- `POST /customers/me/transfers` (wallet→wallet, idempotency, PIN `4–12`), `customers/me/transfer-quotes` + confirm.

## 6. Tests & gates at this revision (this round's changes)

- Backend: tsc 0; isolated PG suites **4/4, 66/66** (`batch2-legacy-registration`, `batch2c-session-remediation`, `kyc-foundation`, `kyc-registration-api`).
- App: tsc 0; jest **30/30 suites, 277/277 tests**; prettier clean on all changed files.
- Issuance-contract test updates (customer surfaces only): batch2-legacy (PIN fixtures → 4-digit, registration password → 6-digit), batch2c (rotate/change newPasswords → 6-digit), a26 (change-password newPasswords → 6-digit, same-credential case re-expressed), arena4 (rotation newPasswords → 6-digit), v1-staff-claim (claim PINs → 4-digit, 6-digit-pin case now asserts the 400 contract boundary, setup-success proves the match was not consumed), v1-customer-credentials (rotation newPassword → 6-digit). Agent-surface tests untouched (agent contracts unchanged).
- App test updates: registration (4-digit PIN fixtures + copy), login (6-dot placeholder + copy), credential-recovery/rotation (six-digit passcode contract + labels).

## 7. Arena 22 (FCM) coordination boundary

This round touched only: `src/customer-app/*`, `src/customer-registration/*`, `src/kyc-verification/kyc-synthetic-credentials.*`, customer-app screens (`Login/Registration/CredentialRotation/TransactionPin`), their `__tests__`, `test/*` (customer issuance fixtures), and `scripts/arena20-{capture,probe-recovery}.cjs` (login placeholder). **Not touched:** `apps/customer-mobile/package.json`, Expo config (`app.json`/`app.config.*`), any push/notification/FCM service files, Metro/dependency versions — no dependency was added or upgraded, so Arena 22's FCM work has no merge collision surface beyond ordinary file-level review.

## 8. Work plan (Phases B–D) — next action

1. **Phase B (next):** shared visual system preserved (theme untouched); Home gains **To MonieNaija** and **To Banks** shortcuts + Add money; bottom footer **Home / Transfer / History / Profile**; a Transfer chooser entry exposing the two routes (never a mode-toggle form).
2. **Phase C:** To MonieNaija auto-lookup rework of `QuotedSendMoneyScreen` (F01/F02/F03/F07, stale-response guard, identity reset, no Recent/Saved bypass); new To Banks route (F05/F09/F06 + auto verification, searchable directory, fresh verification on saved-recipient selection, optional-save semantics per §4, amount → review → PIN → result via withdrawal-commitments with uncertain/rejected states).
3. **Coverage:** implement remaining X/C states per §2's exact list; keyboard/scrolling/safe-areas/footer spacing; unavailable capabilities never rendered as working.
4. **Verification:** contract tests per §3–§4; browser workflows on the exact revision; Android acceptance items remain explicitly open (no SDK/adb).
5. **Publication:** sanitized screenshots + walkthrough PDF + inventory + test summary → approved Drive folder (Anyone-with-link Viewer, verified), per capture labels.

## 9. Implementation status after Phase B entry work (this round)

**Done (working tree, uncommitted — see §10 diff identity):**

- **Home shortcuts (O06):** `HomeScreen` action row is now **To MonieNaija** (→ `SendMoney`) + **To Banks** (→ `BankTransfer`) + **Add money** (→ `AddMoney`); the single shared "Transfer" tile is gone from Home.
- **Footer (O06/O15):** new shared `src/components/TabBar.tsx` — **Home / Transfer / History / Profile** — rendered on Home, Transfer chooser, History (Transactions) and Profile. The Transfer item opens the chooser, never a toggle form.
- **Separate routes:** new `TransferChooserScreen` (`TransferChooser` route) exposing the two journeys as distinct cards; new `BankTransfer` route registered (`To Banks`).
- **To Banks entry (F05/F09/F06, automatic verification):** new `BankTransferScreen` — 10-digit account input, searchable bank directory, **automatic** name enquiry bound to the exact (account, bank) pair with stale/out-of-order discard and duplicate-lookup suppression, identity reset on any change, distinct checking / verified / not-found / could-not-check states (outage copy explicitly says it does **not** mean the account is unregistered), Saved recipients auto-trigger a fresh verification, Continue disabled until verified. **No manual "Verify recipient" button exists.** Amount → review → PIN connect next (button disabled with honest copy until then); F05 "Recent" section still outstanding.
- **Credential contracts closed:** recovery PIN issuance pattern fixed to `^\d{4}$` (service-level, was `^\d{6}$` with a six-digit message) + app recovery screen purpose-aware (4-digit PIN vs 6-digit passcode, labels/maxLength/validation).
- **Harness:** capture script home-ready waits/presses now target `To MonieNaija`.

**Evidence (this round):**

- Compat suite (new, explicit legacy regressions): `test/arena20-credential-compat.isolated-pg.test.ts` **6/6 PASS**.
- Isolated PG suites **4/4, 66/66**; backend tsc 0; app tsc 0; app jest **30/277**; eslint + prettier clean on changed files.
- Updated integration specs on a disposable loopback PG (`embedded-postgres`, run ids in session log): **a26 5/5, v1-staff 19/19, v1-customer-credentials-01 13/13, arena4 10/10 — 4/4 green** in their final state (earlier attempts in the same round exposed the missing `DB_NAME` env and two leftover fixture literals, both fixed).

**Phase C round (this revision, browser-checked):**

- **Internal automatic lookup (F01–F03/F07):** `QuotedSendMoneyScreen` no longer has a manual
  "Verify recipient" button — the resolver fires by itself on a complete 10-digit number, with
  distinct checking/verified/no-match/unavailable states, stale & out-of-order response discard,
  duplicate-lookup suppression keyed to identifier + saved binding, identity reset on any edit, and
  an explicit "Use this recipient" selection gate before amount/review (F02). Incomplete input
  issues no request at all.
- **To Banks presentation:** amount → review → PIN stages render against the clearly labeled
  isolated fixture (`bank-transfer-fixture-quote.ts`, label rendered verbatim on the card);
  **execution is not wired** — Confirm stays disabled with the approval note. F05 **Recent**
  section added with typed filtering (history exposes only last four + bank, so Recent filters
  from the 7th typed digit and preselects the bank; Saved filters by full-number prefix).
- **Proposals submitted (NOT applied):** `docs/arena20/BANK-IDENTITY-SAVING-PROPOSAL.md` —
  bounded bank+account identity migration (pre-flight, data handling, API compatibility, rollback,
  regression cases) and the separate saving-preference model that never suspends a beneficiary
  when a transfer's Save option is off.
- **Focused tests:** chooser (3), bank entry (9), send-money auto-lookup (+4, suite now 25),
  Home shortcuts/footer (+1) — app suite **32/32, 294/294** (was 277).
- **Browser probe (this revision):** `scripts/arena20-probe-phasec.cjs` → **PROBE_OK, 20/20
  checks, 11 labeled screenshots** in `docs/arena20/evidence/phasec-probe/`. Environment finding:
  the disposable database has **no bank-directory rows** (no seed migration) — the picker renders
  the honest empty state; directory/enquiry/review states were then exercised via clearly labeled
  browser route fixtures. Capture harness updated to the automatic-lookup flow (4 sites).

**Still open (next increments):** bank amount → review → PIN → result **execution** wiring (blocked
on the §BANK-IDENTITY-SAVING proposal approvals); F05 Recent full-number source if the history
projection ever gains one; publication round (consolidated capture) on this revision.

## 10. Diff identity for this revision (uncommitted working tree)

- Base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`; HEAD `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6`
  (never pushed; no PR for this branch).
- Tracked-modifications-only diff sha256:
  `563dbff0b792759fdc031acfd04c05ab856389adc7652be450cd4f3ae9cdbc21`
  (NOTE: this alone does NOT cover new files — use the manifest below).
- **Full tested source state manifest:** `docs/arena20/SOURCE-STATE-MANIFEST.sha256` —
  sha256 per source file (tracked + untracked, `node_modules` excluded), sorted by path,
  **3155 files**, combined sha256 of the hash lines:
  `3d2adddf64482165208b0af420b8376dcb276391cc6758074f3c7b54be435243`.
  The manifest itself stays in the repository — no source is bundled into Drive evidence.
