# ARENA 20 — Provider-Call Authorization Package (exact changes + test actions)

Date: 2026-12-14 · Status: **PRESENTED FOR AUTHORIZATION — nothing enabled, nothing configured,
no provider call made.** Values of secrets are never requested in chat or Drive; the owner
supplies them privately through the mechanisms in §1.

This package is what must be authorized **before** any provider call is enabled: the exact
configuration/flag changes (§3), the exact test actions (§4), and the pre-verification of
sandbox endpoints, credential custody and production separation already completed (§2).

---

## 1. Supported private credential-entry mechanisms (field names only)

| Mechanism | Use for | How (no hosted login required) |
|---|---|---|
| **A. Admin Web "Monnify credentials" screen** (`Finance → Monnify credentials`, `http://localhost:5173` when started) | banking profile | Local-admin login → form → SET proposal → independent approve |
| **B. Direct API, same endpoint** — `POST /api/v1/internal/banking/credential-profiles/proposals` with a testbed workforce bearer token | banking profile, **without any login page** | The testbed sidecar `POST http://127.0.0.1:55445/staff-token` (`{"role":"SUPER_ADMIN","label":"<maker-label>"}`) mints a real MFA session with a **unique principalId per label**; two distinct labels give maker + checker principals (self-approval is refused). The operator's terminal reads the owner's private value file and sends it — values never enter chat, documents, or Drive |
| **C. Environment of the authorized machine** (testbed process env / local gitignored `.env`) | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, consent/policy copy, ownership key, `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` | Owner sets values locally; verification is presence/non-emptiness only |

**Required field names — banking profile (A/B):** `credentials.apiKey`,
`credentials.secretKey`, `credentials.clientSecret`, `credentials.contractCode`,
`credentials.disbursementSourceAccountNumber` (optional), `reason`, with
`environment:"sandbox"`, `operation:"SET"`, `requestId` (generated).
**Required names — environment (C):** listed above plus `KYC_CONSENT_NOTICE_VERSION`,
`KYC_CONSENT_NOTICE_TEXT`, `KYC_CONSENT_VALIDITY_SECONDS`, `KYC_VERIFICATION_POLICY_JSON`,
`KYC_OWNERSHIP_KEY_BASE64`, `KYC_OWNERSHIP_KEY_VERSION`, `KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION`
(already set), `BANKING_MONNIFY_{API_KEY,SECRET_KEY,CLIENT_SECRET,CONTRACT_CODE,DISBURSEMENT_SOURCE_ACCOUNT_NUMBER}`
(registry construction names). **No value is requested here.**

## 2. Pre-verification already completed (no credentials needed)

### 2.1 Sandbox endpoint pinning (source-verified)

| Control | Evidence |
|---|---|
| Dojah host pinned | `dojah-transport.ts`: `HOSTS.sandbox = 'sandbox.dojah.io'`; "Fixed Dojah origins and paths, pinned DNS, verified TLS hostname, no redirects or retries" |
| Monnify host chosen by environment | `monnify.http.ts` L179: `hostname = environment === 'production' ? 'api.monnify.com' : 'sandbox.monnify.com'` — current `BANKING_ENVIRONMENT=sandbox` ⇒ only `sandbox.monnify.com` reachable |
| Governance rows constrained | `banking_provider_configuration_* CHECK (environment IN ('sandbox','production'))`; readiness matches provider + environment |
| Identity env pinned | `DOJAH_VERIFICATION_ENV=sandbox` (current value) |

### 2.2 Credential custody (source + repository verified)

- `.env` matched by `.gitignore:6 (*.env)` and **untracked**; only templates are tracked
  (`.env.example`, `*.env.template`, `.env.acceptance.example`).
- Credential profile `SET` encrypts immediately — *"the plaintext never reaches the database, an
  audit row, or a log line"*; controller — *"No response from this controller contains a
  credential"* (masked fingerprints only); audit payloads carry fingerprint + proposal id only;
  `src/common/sensitive-data-redaction.ts` present.
- Key material for profiles at rest: `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON` (owner-set, presence
  checked only; currently empty — M2 of the credential-entry handoff).

### 2.3 Separation from production (current configuration + source)

| Check | Result |
|---|---|
| `DOJAH_VERIFICATION_ENV` | `sandbox` |
| `BANKING_ENVIRONMENT` | `sandbox` |
| Six enable/governance flags | all `false` |
| `BANK_TO_WALLET_PRODUCTION_ENABLED` | `false` |
| `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED` | `false` |
| Live dial gate | `liveExecutionAvailable()` requires `NODE_ENV=production` **and** `BANK_TO_WALLET_PRODUCTION_ENABLED=true` — a test process can never dial Live, even with an approved Live profile |
| Provider traffic while flags off | registry empty / workflow configuration-incomplete — no dialing occurs |

**Conclusion: endpoints pinned to sandbox, custody is encrypted/masked/gitignored, production is
triple-gated. Ready for the configuration phase once private values arrive.**

## 3. Exact configuration/flag changes proposed (for authorization — not applied)

**Order matters: secrets/copy first (C + screen), governance second (D), flags last (E).**

| Step | Change | Exact names / values |
|---|---|---|
| C1 | Owner sets private values (mechanism B/C) | §1 names; values never displayed, only presence + masked fingerprints verified |
| C2 | Consent/policy copy entered | `KYC_CONSENT_NOTICE_VERSION=kyc-consent-v1`, `KYC_CONSENT_NOTICE_TEXT` (owner-approved), `KYC_CONSENT_VALIDITY_SECONDS=604800`, `KYC_VERIFICATION_POLICY_JSON` (owner-approved draft from activation plan §3) |
| D1 | KYC route proposal → independent approve | payload C1 of the credential-entry handoff (`INITIAL_SETUP`, v0, DOJAH enabled, BVN/NIN → DOJAH) |
| D2 | Banking credential profile SET → independent approve | payload C2 (sandbox fields above); maker ≠ checker enforced (`Self-approval is prohibited`) |
| D3 | Banking provider configuration proposal → independent approve | payload C3 (MONNIFY, sandbox, all twelve capabilities stated, fingerprint only, `routingApproved:true`, `operationalReady:true`) |
| E1 | Flag: `KYC_PROVIDER_CONTRACTS_REVIEWED` | `false → true` (owner records contract review) |
| E2 | Flag: `KYC_PROVIDER_LIVE_CALLS_ENABLED` | `false → true` (owner's explicit sandbox live-call release) |
| E3 | Flag: `DOJAH_VERIFICATION_ENABLED` | `false → true` (requires `DOJAH_APP_ID`/`DOJAH_SECRET_KEY` non-empty or boot fails CONFIGURATION) |
| E4 | Flag: `KYC_CUSTOMER_VERIFICATION_ENABLED` | `false → true` (requires valid policy JSON + consent copy + ownership key or boot/runtime fails closed) |
| E5 | Flag: `BANKING_ENABLED` | `false → true` (registers providers; dialing still requires approved profile D2) |
| E6 | Flag: `BANKING_DISPATCH_WORKER_ENABLED` | `false → true` (explicit, so tests never inherit it) |
| E7 | Must stay unchanged | `BANK_TO_WALLET_PRODUCTION_ENABLED=false`, `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false`, `DOJAH_VERIFICATION_ENV=sandbox`, `BANKING_ENVIRONMENT=sandbox`, quote TTL default |

Restart of the testbed applies C/E (fresh disposable DB; provision refs unique). No other
configuration differs from the audited baseline.

## 4. Exact test actions proposed (staged; run only after §3 authorization)

Precondition: §2 re-checked post-change (sandbox pins intact, production gates `false`, secrets
present-only, no value printed). Each stage stops on the stop-conditions of
`SANDBOX-EXECUTION-CHECKLIST.md` §E.

| Stage | Actions | Expected evidence (real provider, official sandbox) |
|---|---|---|
| **T-A (no dial)** | Boot with §3 applied; read back config presence; `GET /internal/banking/credential-profiles` (masked); KYC availability probe (customer app, no identity input yet) | flags in approved state; masked profile `APPROVED`; consent version rendered; **zero** provider HTTP calls |
| **T-B Dojah availability + consent** | Customer app: verification screen → consent (approved copy) → availability check | availability flips to enabled with consent version shown; if any input missing → honest configuration-incomplete; **no identity number collected while incomplete** |
| **T-C Dojah verification (first dial)** | Inside consent, submit a sandbox identity check | provider's **own** sandbox result captured verbatim (request id + sandbox dashboard match); never synthesized; on refusal → honest failure, no bypass |
| **T-D To Banks enquiry (first banking dial)** | Customer app: To Banks → account + sandbox bank → automatic enquiry; "Try again"; saved recipient | `outcome=RESOLVED` with provider-returned name (or provider's own decline mapped honestly); correlation id + provider request id; progression gated on real result |
| **T-E Review → PIN → commitment → status** | Amount → review → PIN → confirm; observe commitment; "Check transfer status"; dispatch worker submission | commitment `RESERVED` **with provider reference, reported only as reserved**; submission to `sandbox.monnify.com`; provider status enquiry result verbatim; never described as completed until provider says so |
| **T-F Failure/rollback drills** | Wrong PIN; over-balance confirm; deliberate provider-error case; then rollback drill per checklist §F steps 1–2 | existing honest contracts (401/422 etc.); after flags-off, journeys return to honest refusal with no dispatch |
| **T-G Non-regression** | Customer suite + acceptance probe (only with new reason) + evidence export | 41/41 (420/420) green; sanitized evidence published per standing Drive rules |

Authorization requested at two points: **(1)** apply §3 configuration/flag changes + run T-A;
**(2)** after T-A passes, enable actual provider calls T-B…T-E. Nothing runs before point 1 is
granted.

## 5. Boundaries

No values requested in chat or Drive; no configuration or flag changed under this package; no
provider call made; no governed row inserted outside the maker/checker flows; production remains
owner-managed — no production access, real-money movement, real identity records, deployment, or
APK distribution.
