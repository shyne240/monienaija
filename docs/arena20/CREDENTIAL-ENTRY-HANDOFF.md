# ARENA 20 — Credential-Entry Handoff (Monnify + Dojah sandbox, isolated testbed)

Date: 2026-12-14 · Status: **PREPARATION ONLY — no credential requested in chat or Drive, no
testbed change executed, no flag enabled, no governed row inserted, no approval performed.**

Rules in force: the owner types credentials only into the protected mechanisms below; this
document and any chat/Drive exchange contain **field names only, never values**. No new
secret-collection page is created. Production configuration remains owner-managed — no
production credentials, live-money movement, real identity records, production deployment, or
provider activation outside the isolated sandbox.

---

## A. Existing protected mechanism #1 — Admin Web "Monnify credentials" screen (banking)

This screen already exists; nothing new is built.

| Item | Exact detail |
|---|---|
| Screen | `BankingCredentialSettings` — Admin Web view key `bankingCredentials`, menu label **"Monnify credentials"** |
| Navigation | Admin Web login → left navigation section **Finance** → click **"Monnify credentials"** (sibling of "Banking operations") |
| Accessible URL | Admin Web dev server: `http://localhost:5173` (binds `0.0.0.0`; when started as a live preview: `https://5173-<sandboxId>.e2b.app`). API calls go through the Vite dev proxy `/api/v1` → `http://127.0.0.1:3000` (default `ADMIN_WEB_DEV_PROXY_TARGET`; same-origin, so backend CORS is not involved) |
| Login | Local administrator (V1-ADMIN-LOCAL-LOGIN-01): `POST /api/v1/internal/a2/workforce/local-admin-sessions` with `email` + `password` — produces a real A2 workforce session with `assuranceLevel: MFA`. Route guard satisfied: `A2_WORKFORCE_ENABLED=true`, `NODE_ENV=test` in the testbed |
| Authorization required | principal type OPERATOR/PRIVILEGED, function `banking.provider.propose` (submit) / `banking.provider.approve` (independent approval), minimum assurance MFA; route-policy entries for `/api/v1/internal/banking/credential-profiles*` already allowlisted |

**Form fields (per environment; Sandbox and Live are both displayed — use Sandbox):**

| UI label | Field name sent | Notes |
|---|---|---|
| API key | `credentials.apiKey` | password input, `autoComplete="off"`; ≥ 8 chars, ≤ 512, no control characters |
| Secret key | `credentials.secretKey` | same constraints |
| Client secret | `credentials.clientSecret` | same constraints |
| Contract code | `credentials.contractCode` | must match the provider's sandbox contract-code format |
| Disbursement source account number | `credentials.disbursementSourceAccountNumber` | optional |
| Reason for change | `reason` | optional (defaults to "Sandbox profile set from Admin Web") |
| (implicit) | `environment: "sandbox"` · `operation: "SET"` · `requestId` | generated/selected by the screen; the API host is displayed but **not editable** (pinned server-side per environment) |

**Flow:** Submit → `POST /api/v1/internal/banking/credential-profiles/proposals` → secrets are
encrypted inside the service immediately (plaintext never reaches database, audit row, or log)
→ responses contain only proposal id + **masked fingerprints** → an **independent** checker
approves (`…/proposals/{id}/approve`); self-approval is refused (`Self-approval is prohibited`)
→ only then does the adapter resolve credentials on every call
(`GovernedMonnifyCredentialSource`, source `APPROVED_PROFILE`). Startup log states it plainly:
*"calls will be refused locally until one is approved in the Admin Web"* — an approved profile
is the required dialing path in this build (static env secrets are not the fallback).

## B. Existing supported mechanism #2 — environment entry (Dojah + KYC-tier + consent/policy)

**There is no configuration screen for these — by design, not by defect.** The supported
mechanism is the environment / secret store of the authorized machine (for the testbed: the
environment of the `scripts/arena20-boot-api.cjs` process, or the local gitignored `.env` it
loads — never committed, never published). Field names, presence-only:

| Purpose | Exact names |
|---|---|
| Dojah sandbox adapter | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` (with `DOJAH_VERIFICATION_ENV=sandbox`, already set) |
| KYC-tier Monnify verification | `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY` |
| Consent / policy copy (owner-approved) | `KYC_CONSENT_NOTICE_VERSION`, `KYC_CONSENT_NOTICE_TEXT`, `KYC_CONSENT_VALIDITY_SECONDS`, `KYC_VERIFICATION_POLICY_JSON` |
| Workflow ownership key | `KYC_OWNERSHIP_KEY_BASE64`, `KYC_OWNERSHIP_KEY_VERSION` |
| Banking credential encryption keyring (testbed-only) | `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` (+ `KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION`, already set) — encrypts banking profiles at rest; absent ⇒ `propose(SET)` refuses with "Credential encryption is not configured" |
| Banking static names (registry construction) | `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`, `BANKING_MONNIFY_CONTRACT_CODE`, `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` |

Values enter only through the owner's terminal/environment — **never through chat, documents, or
Drive.** Verification of entry is presence/non-emptiness and masked fingerprints only.

## C. Missing pieces — precise inventory (nothing executed yet)

| # | Missing item | Exact status | Resolution (testbed-only, for review) |
|---|---|---|---|
| M1 | Local administrator account for the screen login | Not provisioned — boot-api does not run `scripts/local-dev-seed-admin.js` against the disposable testbed DB | Run the **existing** script against the testbed DB: `node scripts/local-dev-seed-admin.js <email> <password>` (owner-chosen arguments or script defaults; idempotent). Because self-approval is prohibited, seed **two distinct administrators** (maker + checker) — the script is safe to run once per email |
| M2 | Banking credential encryption keyring | `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` present-but-empty in `.env` | Owner generates testbed-only key material and sets it in the environment of the authorized machine (name above; value never shared) |
| M3 | Provider secrets | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `BANKING_MONNIFY_*`, `MONNIFY_*` all present-but-empty | Owner supplies sandbox values via mechanism B (banking secrets also land in the M4 screen form) |
| M4 | Consent/policy copy | `KYC_CONSENT_NOTICE_*`, `KYC_CONSENT_VALIDITY_SECONDS`, `KYC_VERIFICATION_POLICY_JSON` empty | Owner approves copy (drafts in SANDBOX-ACTIVATION-PLAN.md §3) and sets values via mechanism B |
| M5 | Services | boot-api and Admin Web are stopped (by design at last cleanup) | Start boot-api (fresh disposable DB — provision refs are unique) and Admin Web (`cd apps/admin-web && npm run dev`, proxy default `http://127.0.0.1:3000`) — no code changes |
| M6 | Runtime permission mapping | `banking.provider.propose/approve` function resolution from the fixture role scopes has never been exercised in this testbed | Verify at first use (expect success for the seeded SUPER_ADMIN principals; if refused, that is a precise new finding — do not patch guards) |
| M7 | Dojah screen | **No screen exists** (mechanism B is the supported path) | None — no new secret-collection page may be created |

## D. Exact governed configuration proposals (for review — nothing submitted)

1. **C1 — KYC provider route** via `KycProviderGovernanceService.propose` → independent `decide`:
   `reason: "INITIAL_SETUP"`, `expectedVersion: 0`, configuration =
   `{providers:{MONNIFY:{enabled:false,capabilities:[]},SYNTHETIC:{enabled:false,capabilities:[]},DOJAH:{enabled:true,capabilities:["BVN","NIN"]}},routes:{BVN:{primary:"DOJAH",fallback:null},NIN:{primary:"DOJAH",fallback:null}}}`.
2. **C2 — banking credential profile** via the screen in §A (or `POST …/credential-profiles/proposals`):
   `environment:"sandbox"`, `operation:"SET"`, `credentials:{apiKey,secretKey,clientSecret,contractCode,disbursementSourceAccountNumber?}`, `reason`, `requestId` — then **independent** approve by a second principal.
3. **C3 — banking provider configuration** via `BankingProviderGovernanceService.propose` → independent `decide`:
   `providerKey:"MONNIFY"`, `environment:"sandbox"`, `operationalReady:true`, `routingApproved:true`,
   `credentialBundleFingerprint` (sha256 of the approved bundle — computed by the tooling, never the secret),
   `definition:{schemaVersion:1,capabilities:[all twelve BankingCapabilityKey entries stated, supported flags matching the adapter],notes:"ARENA 20 sandbox acceptance"}`,
   `expectedVersion:0`, `institutionId:<wallet institution uuid>`, `requestId:<uuid>`, `reason:<3–500 chars>`.

All three are maker/checker (maker ≠ checker enforced by service and database); no direct SQL.

## E. Testbed-only changes for review (none executed)

- **T1:** run the existing local-admin seed twice with two distinct emails (M1).
- **T2:** set `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` in the testbed environment (M2).
- **T3:** owner supplies M3/M4 values into the testbed environment (presence verified only).
- **T4:** start boot-api and Admin Web (M5); record the Admin Web URL actually served.
- **T5:** **no flag changes** — all six flags remain `false` until the post-entry verification
  below is complete and separate authorization is requested.
- **T6:** no governed rows inserted directly; everything through §D flows.

## F. After entry — verification before requesting authorization for staged tests

1. **Entry proof:** `GET /internal/banking/credential-profiles` shows the sandbox profile with
   **masked fingerprints only** and state `REQUESTED`/pending — never a secret; Dojah presence
   check is name+non-empty only.
2. **Approval integrity:** independent checker approves; confirm `hasApprovedProfile("sandbox")`
   becomes true and the maker/checker principal ids differ in the proposal record.
3. **Endpoint pinning:** confirm transport config resolves `sandbox.monnify.com` (banking) and
   `sandbox.dojah.io` (identity) — environment fields still `sandbox`; no production host appears
   in any configuration or attempt.
4. **Isolation:** all six enable flags still `false`; `BANK_TO_WALLET_PRODUCTION_ENABLED` unset;
   balance unchanged; no provider call has been made yet (no dialing occurs while flags are off).
5. Only then **request authorization** to enable the staged tests (checklist §B/§D) — this
   handoff itself authorizes nothing.

## G. Boundaries

No credentials requested or received in chat or Drive; no new secret-collection page; no testbed
change executed under this handoff; no flag activation; no direct governance SQL; no production
configuration, production credentials, live money, real identity records, deployment, or provider
activation outside the isolated sandbox.
