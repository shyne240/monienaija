# ARENA 20 — Provider Integration Status (Monnify banking + Dojah identity), 2026-12-14

Records, separately: **implementation** (application wiring, done locally), **sandbox
integration** (official provider test facilities — blocked only on recorded inputs), and
**production/device acceptance** (unauthorized / not attempted). No production credential,
live-money movement, or real identity record is involved anywhere in this record.

## 1. To Banks journey — IMPLEMENTATION COMPLETE (local commits `bbd311f2`, `12ef6072`)

Full path wired in `BankTransferScreen` against **existing services only** (nothing
rebuilt): 10-digit entry → Saved/Recent matches → searchable directory → **automatic
authoritative account enquiry** → amount → **server-quoted** review → transaction PIN →
**existing withdrawal-commitment execution** → result/status recovery.

| Step | Backend surface reused (all pre-existing) | Evidence |
|---|---|---|
| Directory | `GET /customers/me/banking/banks` (`BankingDirectoryService`, institution-governed truth; provider listing never merged) | `bank-transfer.test.tsx` picker tests |
| Automatic enquiry | `POST /customers/me/banking/account-enquiry` (`CustomerBankingDirectoryController` → `BankingAccountEnquiryService`, readiness-gated provider selection; RESOLVED / NOT_FOUND / UNAVAILABLE; never claims ownership) | 9 verification/stale/outage tests |
| Recipient binding | `POST /customers/me/banking/beneficiaries/bank-accounts` (`BankBeneficiaryCreationService` — re-runs the provider enquiry before storing; refuses NOT_FOUND/UNAVAILABLE; immutable destination binding) | review-creation + 404-block tests |
| Save option (v2 Part B) | `PATCH /customers/me/banking/beneficiaries/:id {saved}` — new binding only; `saved_at` preference; never suspends or unsaves an existing recipient | Save-toggle PATCH test |
| Quote | `GET /customers/me/banking/bank-transfer-preview` (`BankingTransferPricingController` — same `selectCurrentWalletToBankFeeRule` selector the commitment binds; `NO_FEE_RULE` → honest zero; no tariff invented) | server-quoted-total test |
| Execution | `POST /customers/me/withdrawal-commitments` (`FinancialCommitmentService`) | Confirm→initiate payload + idempotency-key test |
| Status recovery | `GET /customers/me/withdrawal-commitments/by-idempotency/:key`, `GET /customers/me/banking/transfers/:operationReference`, TransferStatus hand-off | track hand-off + anchor/stale tests |

**Execution authority / fees / limits inspected before Confirm was wired:**

- **Authority** — `BankingWithdrawalExecutionAuthority` is the only decision point: it
  answers AUTHORIZED solely when a governed, approved, credentialed, operationally-ready
  provider configuration for the *wallet's own institution* declares
  `OUTBOUND_TRANSFER_SUBMIT` for the configured environment; zero providers → UNAVAILABLE;
  unusable config → UNAVAILABLE; wallet/institution mismatch → DENIED. It is structurally
  incapable of being more permissive than the previous always-unavailable adapter, reads no
  fee/limit/destination (no second source of truth), and both refusal outcomes already map
  to honest customer copy. **No bypass exists or was added.**
- **Fees** — preview computes from the same approved `WALLET_TO_BANK` rule the commitment
  re-prices inside its SERIALIZABLE transaction; a stale client quote cannot be locked in.
- **Limits** — `LimitEnforcementService` runs inside the commitment (unchanged).
- **Idempotency / uncertain outcome** — durable key in the pending-intent store (process
  kill never mints a fresh key), unresolved-attempt anchoring via by-idempotency lookup
  (fail closed), 401/403, 503, 409/400 and unknown outcomes keep the recoverable identity
  and forbid resubmission; RESERVED never claims bank payment.

Verification: customer suite **41 suites / 419 tests PASS** (single run), `tsc` 0 errors;
bank-transfer 18/18 including execution contract; no backend code changed (no backend rerun
needed).

## 2. Dojah identity journey (N02–N05) — IMPLEMENTATION COMPLETE

- **Contract used (existing, documented):** `DojahTransport` — fixed origins
  `api.dojah.io` / `sandbox.dojah.io`, pinned DNS + TLS hostname verification, no redirects
  or retries, path allowlist (`/api/v1/kyc/bvn`, `/api/v1/kyc/nin/advance`, address has its
  own submit/poll transport), query-key allowlist per path, 2 MB cap; wired through
  `DojahVerificationProvider` → `DojahKycProvider` (registered in `kyc-tier.module`) under
  maker-checker `kyc-provider-configuration` routes with contract/launch/credential gates.
- **App states:** `CustomerKycVerificationPanel` (mounted in KycStatus + Registration)
  covers **N02** record choice (BVN/NIN, switch resets), **N03** pending (same-request
  re-check only, no fresh submission), **N04** details-need-attention (review copy, explicit
  no tier/limit promise), **N05** unavailable (configuration-incomplete and outage refusals
  that collect no identity number), plus consent versioning, consent resume, withdrawal,
  ambiguous-retry with durable request IDs, and unresolved-outcome locks. Identifier never
  persisted off component memory.
- Tests: `customer-kyc-verification.test.tsx` **11/11 PASS** (4 pre-existing + 7 covering
  N02–N05 states and recovery). No verification outcome, threshold, or eligibility rule is
  invented anywhere — MATCH/REVIEW come from the provider; tier changes remain the governed
  assessment's decision.

## 3. Environment audit and EXACT input/custody requirements for sandbox integration

Observed in the local `.env` (names and non-secret flags only; **values of secrets were
never read, printed, or copied**):

- Environments already point at official test facilities: `DOJAH_VERIFICATION_ENV=sandbox`,
  `BANKING_ENVIRONMENT=sandbox`.
- **All enable/governance flags are `false`:** `DOJAH_VERIFICATION_ENABLED`,
  `KYC_CUSTOMER_VERIFICATION_ENABLED`, `KYC_PROVIDER_CONTRACTS_REVIEWED`,
  `KYC_PROVIDER_LIVE_CALLS_ENABLED`, `BANKING_ENABLED`, `BANKING_DISPATCH_WORKER_ENABLED`.
- **All provider secrets are EMPTY:** `DOJAH_SECRET_KEY`, `DOJAH_APP_ID`,
  `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`,
  `BANKING_MONNIFY_CONTRACT_CODE`, `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER`.
- **Owner-copy config EMPTY:** `KYC_CONSENT_NOTICE_VERSION`, `KYC_CONSENT_NOTICE_TEXT`,
  `KYC_VERIFICATION_POLICY_JSON`.

Required inputs to start **official sandbox** integration (nothing else is missing in
application code):

1. **Owner flags (decision):** set the six flags above to `true` (sandbox scope only).
2. **Secrets custody (external):** Dojah sandbox `secret key` + `app id`, and a Monnify
   sandbox contract (`api key`, `secret key`, `client secret`, `contract code`,
   disbursement source account) issued to the owner — supplied through the environment /
   secret store of the authorized machine only; **never committed, never published to
   Drive, never embedded in the app or APK**.
3. **Owner-approved config copy:** consent notice version+text and the verification policy
   JSON (these are policy documents, not credentials).
4. **DB governance approvals (maker-checker, owner/workforce action):** a KYC provider
   route (BVN/NIN → DOJAH, versioned) and a banking provider configuration for the wallet's
   institution (credential profile approved, routing approved, operationally ready,
   `OUTBOUND_TRANSFER_SUBMIT` capability, environment `sandbox`).

Until 1–4 exist, the app behaves exactly as designed: enquiry → "could not check" (never a
no-match), KYC availability → N05 configuration-incomplete (no identity number collected),
execution → honest refusal (nothing reserved). **No provider endpoint was contacted from
this sandbox** (outbound access here is limited to GitHub/npm/PyPI; live calls remain
unauthorized regardless).

## 4. Acceptance recording (the three tiers, precisely)

| Tier | Status |
|---|---|
| **Implementation** | COMPLETE locally — commits `bbd311f2` (To Banks execution wiring) + `12ef6072` (execution + N02–N05 tests) on `arena/3be49e6b-monienaija`; customer suite 419/419, tsc 0. Published build candidate `a6b77cef…` preserved untouched. |
| **Sandbox integration** | PENDING §3 inputs (owner flags + secret custody + config copy + governance rows). Official facilities are the configured targets (`sandbox.dojah.io`, `BANKING_ENVIRONMENT=sandbox`). |
| **Production / device acceptance** | NOT AUTHORIZED / NOT ATTEMPTED — no deployment, no activation, no grants, no real messages, no APK distribution, no real-money or real-identity traffic; physical-device acceptance still requires the device environment (separate dependency). Bundled-JS launch remains inspected-not-observed. |

## 5. Boundaries honored

No push, merge, deployment, production activation, grants, real messages, or APK
distribution; no production credentials or live provider calls; no identity record, fee,
threshold, or eligibility rule invented; no provider bypassed (unavailable provider =
honest refusal); migration governance untouched (no migration added or changed); credential
containment retained (secrets stay in the environment of the authorized machine only);
published candidate preserved; tests reused with one full customer-suite run (no broad
backend/PG reruns).
