# ARENA 20 — T-A Configuration Validation Report (zero provider calls)

Date: 2026-12-15 (UTC, machine-verified from testbed boot log) · Scope: **only** the
already-authorized presence/configuration checks and stage T-A. No provider call was made,
no flag was changed, no governed row was created. Testbed-only — production remains
owner-managed.

## 1. Consent text verification against actual product behavior (done before install)

Each statement of the proposed `KYC_CONSENT_NOTICE_TEXT` was checked against the code.

| # | Proposed statement | Verdict | Evidence |
|---|---|---|---|
| 1 | Purpose: verify identity before raising account limits | **Supported** | Tier flow: `GET /customers/me/kyc` returns tier requirements/assessment; MATCH result copy: "tier and financial eligibility change only after the governed assessment is applied" (`CustomerKycVerificationPanel.tsx`) |
| 2 | Identity number sent only to the provider configured for this environment (e.g. BVN/NIN) | **Supported** | Availability probe is local (no send); verify dispatches to the governance-routed provider only (`kyc-orchestrator.ts`); audit rows store `identity_mac`/`identifier_mac` HMACs, never plaintext (`postgres-kyc.store.ts` L629–654) |
| 3 | "returns a match or non-match result" | **UNSUPPORTED — corrected** | Actual vocabulary is `MATCH` \| `REVIEW` \| `UNKNOWN` (`dojah-kyc.provider.ts`, orchestrator L191–211); outages are explicitly "never classified as a mismatch" (L206) |
| 4 | Verification optional; declining leaves limits unchanged | **Supported — tightened** | Customer-initiated, consent-bound flow; product's own REVIEW copy: "Your current tier and limits remain unchanged while it is reviewed"; testbed has `KYC_TIER_LIMIT_ENFORCEMENT_ENABLED=false` |
| 5 | Withdraw any time from the verification screen; stops new requests | **Supported** | `CustomerKycVerificationPanel.tsx` L214–229/L466; service blocks withdrawn consents (`kyc-customer-verification.service.ts` L279/L438) |
| 6 | Full identity number never shown back after submission | **Supported** | No customer surface renders the number; input is secure-entry and cleared on every outcome; only HMACs persisted; workforce views are masked (`kyc-workforce-review.service.ts` L61) |
| 7 | (missing) Sandbox/synthetic-identity disclosure | **Added per owner instruction** | Testbed runs provider-approved test identities only |

### Material changes applied (shown as required)

1. **Match/non-match → actual outcomes:** "…which reports whether your details matched its
   records; a request can also come back as needing review, and a provider outage is reported
   as unavailable rather than guessed."
2. **Limits sentence tightened to the product's own wording:** "…if you decline, or a check
   needs review, your current limits remain unchanged."
3. **New final sentence (sandbox disclosure):** "This is a sandbox environment: verification
   runs against the provider's sandbox using provider-approved test identities rather than any
   real person's identity."

No other wording changed. Installed text = 973 characters (bounds 20–10 000), starts/ends as
drafted, old phrase absent (in-memory check: OK).

## 2. Test-only keys (generated, never printed)

| Key | Generation | Validation (in memory) | App-side evidence |
|---|---|---|---|
| `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` | `crypto.randomBytes(32)` → base64, single entry at existing active version `v1`, written raw dotenv-safe into gitignored `.env` (mode 600) | JSON parses; 32-byte canonical base64 round-trip; active version present | `GET /internal/banking/credential-profiles` → **`encryptionAvailable: true`** (the running service loaded it) |
| `KYC_OWNERSHIP_KEY_BASE64` | `crypto.randomBytes(32)` → base64 (≥ 32 bytes required by `kyc-customer-verification.config.ts` L102) | ≥ 32 bytes | No value ever printed or logged; generator refuses silent rotation (`scripts/arena20-generate-test-keys.cjs`) |

No provider was asked for these keys. Values exist only in the local gitignored `.env`.

## 3. Presence-only configuration results (T-A)

Testbed: `node scripts/arena20-boot-api.cjs` → `ARENA20_API_READY on 3000 (fund sidecar
55445, db kyc_batch2_7a612c6239fb4c67a9c6fd3363edf392)`; boot log shows no CONFIGURATION
failure and no provider traffic (app log level silent; zero-dial is also structural — see §5).

| Name | Status after this authorization |
|---|---|
| `KYC_CONSENT_NOTICE_VERSION` | installed (`kyc-consent-v1`, owner-approved draft) |
| `KYC_CONSENT_NOTICE_TEXT` | installed (973 ch, corrected §1) |
| `KYC_CONSENT_VALIDITY_SECONDS` | `604800` (owner-approved draft) |
| `KYC_VERIFICATION_POLICY_JSON` | installed (10-key owner-approved draft; `JSON.parse` OK) |
| `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` | generated (32-byte `v1`); app reports `encryptionAvailable: true` |
| `KYC_OWNERSHIP_KEY_BASE64` | generated (32 bytes); version label `1` unchanged |
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` | **absent** (owner supply pending) |
| `BANKING_MONNIFY_{API_KEY,SECRET_KEY,CLIENT_SECRET,CONTRACT_CODE}` | **absent** (owner supply pending) |
| `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` | absent — **optional** (see §7) |
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY` (KYC tier) | absent — not required for the approved DOJAH-only KYC route (C1 disables Monnify KYC) |

Session-environment channel probe: `ARENA20_CHANNEL_PROBE` **unset** (see §7).

## 4. Sandbox endpoint and production-isolation checks

| Check | Result |
|---|---|
| Monnify host pinned (live readback) | `sandbox.apiHost = "sandbox.monnify.com"`; `activeEnvironment: "sandbox"` |
| Production host never selectable here | `liveExecutionAvailable: false`; `production.selectable: false`; `sandbox.selectable: false` (no configured profile) |
| Dojah pin (config) | `DOJAH_VERIFICATION_ENV=sandbox` |
| Environment pins | `BANKING_ENVIRONMENT=sandbox` |
| Six provider-call flags | all `false` (live env re-read: `KYC_PROVIDER_CONTRACTS_REVIEWED=false KYC_PROVIDER_LIVE_CALLS_ENABLED=false DOJAH_VERIFICATION_ENABLED=false KYC_CUSTOMER_VERIFICATION_ENABLED=false BANKING_ENABLED=false BANKING_DISPATCH_WORKER_ENABLED=false`) |
| Production money gates | `BANK_TO_WALLET_PRODUCTION_ENABLED=false`, `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false` |
| Provider registry | `adapter.adapterRegistered: false`, `describeConfiguration: null` — no adapter configured, no dial path exists |
| Credentials in shell/session env | `DOJAH_APP_ID`/`MONNIFY_API_KEY` absent (presence-only checks) |

## 5. T-A readbacks (zero provider calls)

All identity inputs: none. No consent granted, no verification submitted, no proposal created.

1. **Banking credential status** (masked): see §4 rows — `configured: false`, all
   fingerprints `null`, `encryptionAvailable: true`, `version: 0`, `lastProposalId: null`.
2. **KYC BVN availability** (authenticated disposable fixture customer):
   `{status: "CONFIGURATION_INCOMPLETE", provider: null, routeVersion: null,
   consentNotice: {version: "kyc-consent-v1", textLength: 973, sandboxDisclosure: true}}`
   — consent copy present and visible to the customer, workflow **closed** (flags false),
   **no route resolved, no provider dial** (availability is local; the policy gate throws
   `DISABLED` before any route lookup).
3. **KYC status view**: customer `LEVEL_1 / APPROVED`, tier policy `configured: true`
   (seeded tier policy version 1 — distinct from the verification policy of §3), consent
   notice served. No identity fields in the response.

## 6. Actual vs synthetic authentication/approval evidence

| Evidence | Class | Detail |
|---|---|---|
| Config readbacks (`encryptionAvailable`, apiHost, flags, availability/status responses) | **Actual** | Served by the real running application services over the real HTTP API |
| Customer session | **Actual auth path, synthetic human** | Real `POST /customers/:id/authenticate` endpoint and real session token (value suppressed); the account itself is a **disposable testbed fixture** provisioned by the sidecar (`/provision`) |
| Staff readback token | **SYNTHETIC FIXTURE — explicitly labeled** | Minted by the testbed sidecar `POST /staff-token`, principalId `arena20:ta-readback-20261215:81256d99-…`; distinct synthetic principals are **not independently authenticated humans** and harness-established MFA is **not real assurance**. Used for read-only T-A readbacks only |
| Maker/checker approvals | **None in T-A** | No proposal or decision was created. The later governed proposals (D1–D3) will use the supported local-admin login path with two seeded fixture identities (maker ≠ checker enforced server-side), labeled as testbed fixtures |
| Provider results | **None** | Zero provider calls; no result of any kind was produced or simulated |

## 7. Remaining missing inputs (credentials separated from optional fields)

**Required before the next stage (owner supplies privately — never in chat):**

| Names | Needed for |
|---|---|
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` | flag `DOJAH_VERIFICATION_ENABLED` (E3) + availability flip + verification calls (T-B/T-C) |
| `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`, `BANKING_MONNIFY_CONTRACT_CODE` | credential profile SET (D2) + enquiry/submit/status calls (T-D/T-E) |

**Optional — never a universal blocker:**

| Name | Scope |
|---|---|
| `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` | Only the outbound-transfer submission step (T-E); profile SET accepts it as optional and T-A/T-B/T-C/T-D do not need it |
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY` (KYC tier names) | Only if a KYC route ever enables Monnify; approved route C1 is DOJAH-only |

**Credential-entry channel confirmation (as requested):** I cannot see Arena's settings UI
from the sandbox, and the session-environment channel is **not yet demonstrated** — the
zero-secret probe `ARENA20_CHANNEL_PROBE` is unset, as are all credential names. Confirmation
protocol: set `ARENA20_CHANNEL_PROBE` (any harmless value) in the session environment and I
re-probe; if it does not appear, the available fallback channel that needs no special setting
is a **private file attached to this conversation** (it lands in the workspace; I install it
with `--source` presence-only and delete it on request). Values are never requested in chat
under either channel.

## 8. Exact next items requiring authorization (nothing below is enabled)

**Flags (all currently `false`; applied only under a specific future authorization):**
E1 `KYC_PROVIDER_CONTRACTS_REVIEWED` → E2 `KYC_PROVIDER_LIVE_CALLS_ENABLED` (owner records
contract review / sandbox live-call release) → E3 `DOJAH_VERIFICATION_ENABLED` (requires the
two Dojah names present) → E4 `KYC_CUSTOMER_VERIFICATION_ENABLED` (**config preconditions now
met**: policy + consent + ownership key installed; only authorization remains) → E5
`BANKING_ENABLED` (requires the four banking names present) → E6
`BANKING_DISPATCH_WORKER_ENABLED`. Must stay unchanged: production gates `false`, both
environment pins `sandbox`.

**Governed proposals (maker ≠ checker, supported local-admin login path):** D1 KYC route
(`INITIAL_SETUP`, DOJAH BVN/NIN), D2 credential profile SET + independent approve, D3 banking
provider configuration (sandbox).

**Minimum provider-call test set proposed for the NEXT authorization** — with explicit counts
(this is the operative limit; `providerWindowLimit: 1000/day` is a **safety ceiling only, never
a spending authorization**):

| Provider | Calls | Cases |
|---|---|---|
| Dojah sandbox | **≤ 3** | 1× BVN happy path (provider's own result verbatim) · 1× deliberate failure drill (provider's own error) · 1× optional NIN |
| Monnify sandbox | **≤ 6** | 1× bank directory · 2× name enquiry (fresh + saved recipient) · 1× outbound submit · 2× status enquiry |
| **Total** | **≤ 9 initiated calls** | Availability/consent/status probes are local (0 calls); any excess requires fresh authorization |

**Sandbox charges:** this repository documents no provider sandbox pricing. Monnify/Dojah
sandboxes are commonly free, but exact charge exposure will be confirmed from official provider
documentation and presented in the pre-call package; **no charge-liable call will be made
without explicit approval.**

## 9. Boundaries

No secret value in chat, logs, Git, Drive, or any artifact; no provider call; no flag change;
no governed row; no production access, real money, real identity record, deployment, or APK
activity. Consent/policy approval applied to the isolated testbed only.
