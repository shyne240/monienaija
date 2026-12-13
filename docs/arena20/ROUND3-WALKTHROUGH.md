# ARENA 20 — Round 3 Browser Walkthrough (7 flows, 12 captures)

**Captured:** 2026-12-12T23:49:41.787Z (final run #7, `failures: []`) · **Evidence dir:**
`docs/arena20/evidence/round3/` (12 PNGs + `manifest.json`) · **Harness:**
`scripts/arena20-round3-capture.cjs` · **App:** Expo web on `:8081`, API + sidecar on
`:3000` / `:55445`, disposable PG cluster `/tmp/arena20-kyc-6Q207n`.
**Drive revision folder:** `https://drive.google.com/drive/folders/1RIQctfpWbJ5jfZEnxH88sHTei-Hccdhm`

> **Evidence class for the whole round:** capture evidence obtained with **modified
> eligibility fixtures** (see `FIXTURE-DEVIATION-RECORD.md`). Not independent verification
> of compliance or eligibility controls.

## Label key

- **integrated** — driven through the product's own supported UI journey and real API
  endpoints end-to-end (no mocked response on the path being demonstrated).
- **induced** — the state was forced by a harness action (network abort, server-side
  revocation/aging, clock shift) so the product's own reaction could be observed.
- **fixture-assisted** — a fixture layer was required for the state to exist at all
  (extended eligibility fixtures, staff-provisioned claimable account, fixture API
  payload). Never the only label for a mocked response on the demonstrated path.

## The seven flows and their labels

| # | State | Shots | How it was produced | Labels |
| - | ----- | ----- | -------------------- | ------ |
| 1 | **N40** Connection unavailable (v8 p65) | `01-n40-connection-unavailable.png` | Login attempt with all `**/api/v1/**` requests aborted at the network layer → transport failure → `ConnectionUnavailableState` renders | **induced** (network abort) + **fixture-assisted** (login needed extended eligibility) |
| 2 | **N39** Session ended (v8 p64) | `02-n39-session-ended.png`, `03-…-cont1.png` | Sign in with valid session → open History → **SQL revoke** of `authentication_sessions` → History refetch returns 401 → api-client purges session → re-attempt sign-in shows the banner | **induced** (server-side session revocation via SQL) + **fixture-assisted** (eligibility) |
| 3 | **O24** Saved beneficiaries (v8 p13) | `04-o24-saved-beneficiaries-list.png`, `05-…-manage.png` | Full supported path: Home → To MonieNaija → enter number → Use this recipient → **Save recipient** (real `POST /customers/me/beneficiaries`) → Profile → Saved beneficiaries → list + Manage mode | **integrated** (real save + real `/me` reads) + **fixture-assisted** (eligibility) |
| 4 | **N26** Verification status unavailable (v8 p51) | `06-n26-verification-unavailable.png` | Sign in → Profile → Verification, with `GET /customers/me/kyc` aborted → unavailable state with Refresh status / Get help | **induced** (endpoint abort) + **fixture-assisted** (eligibility) |
| 5 | **N18** Quote expired (v8 p43) | `07-n18-quote-expired.png`, `08-…-cont1.png` | To MonieNaija → recipient → amount → Review fees, with the **transfer-quotes POST fulfilled by a fixture payload** (`expiresAt: 2020-01-01`) → product renders the refresh state (Get updated quote / Cancel) | **fixture-assisted** (mocked quote response — the demonstrated path itself is mocked) + **induced** (aged expiry inside the payload) |
| 6 | **N35** Recovery code expired (v8 p60) | `09-n35-recovery-expired.png` | Sign in → Forgot passcode → phone → Send recovery code → **SQL aging** of the challenge (`expires_at −10 min`) → fill code → **client clock +1 h** → verify → server 401 INVALID_OR_EXPIRED → expired copy | **induced** (server-side challenge aging + clock shift) + **fixture-assisted** (eligibility) |
| 7 | **N07** Onboarding saved, access pending (v8 p34) | `10-n07-claim-entry.png`, `11-n07-claim-credentials.png`, `12-n07-progress-saved.png` | Authorized synthetic journey: staff-provisioned claimable account (register-claimable, activate:false) → Create account → OTP verify → existing-account route → BVN match → save credentials → result checklist | **integrated** (supported claim journey, real endpoints) + **fixture-assisted** (staff-provisioned claimable + extended eligibility) |

## Sanitization basis (all 12 screenshots)

- Every value on screen is **synthetic fixture data**: phone numbers `0801…/0809…/0802…`,
  masked receiving numbers (`8022****2222`), synthetic customer references
  (`mn-cus-…`), display name "Walkthrough B", demo amounts (₦100.50).
- **No secrets appear in any shot**: no access tokens, session ids, ops tokens, BVNs
  (the claim-entry shot shows the BVN field **empty**, taken before entry), password/PIN
  values (credential fields empty), hashes or API keys.
- No real personal data of any natural person is present.
- Each shot was opened and visually inspected before publication.

## N07 checklist — observed transition basis (persisted state)

Customer `6823da58-9ef0-4ed6-b9f4-520e224e6ff7` (reference `mn-cus-c1b82a5c0fcdaf668be81880`,
phone `08099999999`), captured journey 2026-12-12T23:49:39–41Z:

| Checklist row | Screen gate (`RegistrationScreen`) | Observed persisted basis |
| --- | --- | --- |
| **Phone verified — Done** | Block renders only after the claim flow returns the server's "Credentials saved" success on an OTP-verified session | Registration session `7145ea96-a0e2-4299-8b6a-ac6d2efeb163` **status VERIFIED**, created `2026-12-12T23:49:39.120Z` in the captured run; contact row `PHONE +2348099999999`, **`verified_at = 2026-12-12T22:51:20.940Z`** (primary, not deleted) — verified during the supported staff-provisioning leg and re-validated by the browser leg's OTP verify |
| **Credentials created — Done** | Same gate: `result.startsWith('Credentials saved')` (server response of claim-credentials) | `customer_authentication_credentials` row `3c0cea71-…`, type PASSWORD, **status ACTIVE**, **`password_changed_at = 2026-12-12T23:49:41.034Z`** — written by the claim-credentials step of the captured journey (screenshot taken 0.75 s later) |
| **Financial access — Pending** | `onboardingState?.customer?.status !== 'ACTIVE'` from the **server** onboarding-state read | `customers.status = 'DRAFT'` (claim deliberately not activated, `activate:false`), while `kyc_level = LEVEL_1`, `kyc_status = APPROVED` — exactly the reference/KYC line rendered from the same server read (`mn-cus-c1b82a5c0fcda668be81880 · KYC APPROVED LEVEL_1`) |

Claim evidence: `kyc_identity_claims` row `32451807-…`, kind BVN, **status VERIFIED**
(identifier stored as MAC, never plaintext). Honest limits: the two Done chips are static
within a block whose gates are server-confirmed (credentials-success response + non-ACTIVE
status read); they are not re-polled per row. Financial access correctly remains Pending —
nothing in this journey granted financial capability.

## Results

- `manifest.json`: **12 files, status ok, `failures: []`, `notes: []`**, plus `o11Note`
  (O11 integrated journey blocked per owner decision — two routes preserved, bank execution
  disabled; isolated fixture capture would be design-review-only).
- All7 design states shown match the v8 copy (visually verified shot by shot).
- **Rerun constraint (post-deviation):** the recipe no longer extends eligibility TTLs.
  A rerun must start from **fresh synthetic provisioning** or run under the proposed
  labeled eligibility-mock adapter (`FIXTURE-DEVIATION-RECORD.md` §5). If login returns
  the generic 401 after **2026-12-14T23:18Z**, that is fixture TTL expiry — do not extend
  the rows; re-provision.
