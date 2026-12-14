# ARENA 20 — Sandbox Activation Plan (proposal for owner review)

Date: 2026-12-14 · Branch `arena/3be49e6b-monienaija` · Status: **PROPOSAL ONLY — no flag was
enabled, no governed row was inserted, no secret value was read or recorded.**

This is the single owner-reviewable plan requested by ARENA 20 Part 3. Everything below is
specified exactly so an owner can review and approve it through the **supported
proposal/approval flow** (environment changes by the owner on the authorized machine; database
changes only via the existing maker/checker services). Direct governed-row inserts and flag
enabling outside that flow are explicitly out of scope for this document.

---

## 1. The six flags — exact names, effects, and proposed sandbox scope

All six are currently `false` in the local `.env`. Effects are read from the code as it exists at
the report time.

| # | Flag (exact name) | Exact effect when set `true` | Proposed sandbox scope |
|---|---|---|---|
| 1 | `DOJAH_VERIFICATION_ENABLED` | `dojahOptionsFromEnvironment` (`src/identity-verification/dojah-verification.provider.ts`): while false/undefined it returns `{}` — the Dojah adapter is unconfigured and any attempt fails `CONFIGURATION`. When true it requires `DOJAH_VERIFICATION_ENV ∈ {sandbox, production}` plus non-empty `DOJAH_SECRET_KEY` and `DOJAH_APP_ID`, else it throws `DojahVerificationError('CONFIGURATION')` (fail-closed). Arming options alone does **not** make BVN/NIN ready — see flags 3/4. | `true` with `DOJAH_VERIFICATION_ENV=sandbox` only |
| 2 | `KYC_CUSTOMER_VERIFICATION_ENABLED` | `customerKycConfigurationFromEnvironment` (`src/kyc-verification/kyc-customer-verification.config.ts`): enables the customer verification workflow configuration. When true, boot **fails** unless `KYC_VERIFICATION_POLICY_JSON` parses, has exactly the ten required keys, and passes `assertPolicy` bounds. At runtime the workflow additionally stays `DISABLED` (fail-closed) unless consent version/text/validity and the ownership key are present (`kyc-customer-verification.service.ts` L68–85). While false the customer sees the N05 configuration-incomplete copy and no identity input exists. | `true` together with §3 consent/policy inputs |
| 3 | `KYC_PROVIDER_CONTRACTS_REVIEWED` | `kyc-tier.module.ts` `readyValues`: MONNIFY and DOJAH readiness each require `contractsReviewed && liveCallsReleased && adapter enabled && non-empty credentials`. Necessary but **not sufficient** — it records that contract review happened; it cannot alone dial a provider. | `true` only after the owner records the contract review |
| 4 | `KYC_PROVIDER_LIVE_CALLS_ENABLED` | Same `readyValues` composition: the explicit live-call release so that mere credential presence can never start provider traffic. | `true` only with the owner's explicit live-call release for sandbox |
| 5 | `BANKING_ENABLED` | `banking.module.ts`: passed to `buildBankingRegistry({enabled, …})` — **nothing is registered by default**; while false no banking provider exists, every capability reads `NOT_REGISTERED`, and all journeys honestly refuse. Also read by the execution authority and the worker supervisor. | `true` with `BANKING_ENVIRONMENT=sandbox` and sandbox credentials only |
| 6 | `BANKING_DISPATCH_WORKER_ENABLED` | `worker-supervisor.service.ts` L99–106: explicit value wins; when unset the dispatch worker runs iff `BANKING_ENABLED` and `NODE_ENV !== 'test'`. Starts the worker that polls reservations and submits them to the registered provider — only meaningful once flag 5 has registered a usable provider with `OUTBOUND_TRANSFER_SUBMIT`. | `true` (explicit) once sandbox submission is approved; keep explicit so test environments never inherit it |

**Ordering constraint:** 3 and 4 gate 1's practical effect (readiness), and 5 gates 6. Flags
must be enabled by the owner as a set only after §3–§5 inputs exist; enabling any single flag
early changes nothing by itself but is still an owner decision.

## 2. Required secret names and approved custody — names only, never values

| Secret (exact env name) | Used by | Approved custody |
|---|---|---|
| `DOJAH_APP_ID` | Dojah adapter options | Environment / secret store of the **authorized machine only** |
| `DOJAH_SECRET_KEY` | Dojah adapter options | same |
| `BANKING_MONNIFY_API_KEY` | Monnify banking registry | same |
| `BANKING_MONNIFY_SECRET_KEY` | Monnify banking registry | same |
| `BANKING_MONNIFY_CLIENT_SECRET` | Monnify banking registry | same |
| `BANKING_MONNIFY_CONTRACT_CODE` | Monnify banking registry (sandbox contract) | same |
| `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` | Monnify banking registry | same |
| `MONNIFY_API_KEY` | KYC-tier Monnify verification provider | same |
| `MONNIFY_SECRET_KEY` | KYC-tier Monnify verification provider | same |
| `KYC_OWNERSHIP_KEY_BASE64` (≥ 32 bytes decoded) | customer KYC workflow ownership binding | same — generate per environment, never commit |
| `KYC_OWNERSHIP_KEY_VERSION` (matches `^[A-Za-z0-9._-]{1,64}$`) | key rotation label | same |

Custody rules (unchanged from `ARENA20-PROVIDER-INTEGRATION-STATUS.md` §3): supplied through the
environment/secret store of the authorized machine only; **never committed to git, never
published to Google Drive, never embedded in the app or APK**. Verification of this plan must
check presence/non-emptiness only — values are never read, printed, or copied.

## 3. Proposed consent / policy copy and version (owner approval required)

These are policy documents, not credentials. Proposed values — **for owner review and approval
before entry into the environment of the authorized machine**:

### 3.1 `KYC_CONSENT_NOTICE_VERSION`

```
kyc-consent-v1
```

(matches the required pattern `^[A-Za-z0-9._-]{1,64}$`)

### 3.2 `KYC_CONSENT_NOTICE_TEXT` (draft — 20–10 000 characters; owner may edit)

```
Identity verification consent. To protect your account and transfers, MonieNaija verifies a
customer's identity before raising account limits. With your consent, the identity number you
choose to provide (for example a BVN or NIN) is sent only to the verification provider
configured for this environment, which returns a match or non-match result. Verification is
optional while your account stays at its current level; declining leaves your current limits
unchanged. You can withdraw consent at any time from the verification screen; withdrawing stops
new verification requests. Your full identity number is never shown back to you after submission.
```

### 3.3 `KYC_CONSENT_VALIDITY_SECONDS`

```
604800
```

(7 days; must be ≥ `evidenceValiditySeconds` of the policy and ≤ 31 536 000 — both hold for the
draft policy below)

### 3.4 `KYC_VERIFICATION_POLICY_JSON` — draft, exactly ten keys

Bounds are the ones `assertPolicy` enforces (`kyc-policy.ts` L7–18); the numbers below are
**draft operational limits proposed for owner approval — not approved thresholds, and not
eligibility rules**:

```json
{
  "version": "kyc-policy-v1",
  "enabled": true,
  "maxAttemptsPerConsent": 5,
  "cooldownSeconds": 60,
  "customerWindowSeconds": 86400,
  "customerWindowLimit": 10,
  "providerWindowSeconds": 86400,
  "providerWindowLimit": 1000,
  "timeoutMs": 15000,
  "evidenceValiditySeconds": 86400
}
```

## 4. Governed configuration payloads, maker/checker functions, and scope

All database state below is produced **only** through the existing maker/checker services. This
plan inserts nothing directly.

### 4.1 KYC provider route (BVN/NIN → DOJAH)

- **Flow:** `KycProviderGovernanceService.propose(principal, {requestId, expectedVersion,
  configuration, reason})` → state `REQUESTED` in `kyc_provider_change_proposals` → independent
  checker calls `…decide(...)` (append-only decision via `appendKycGovernanceDecision`, version
  bump of the `kyc_provider_configuration` singleton, history row) — `reason` must be one of
  `INITIAL_SETUP | ROUTING_CHANGE | PROVIDER_DISABLE`; maker ≠ checker is enforced by the
  authority path; protected-schema triggers (`protected_authority.kyc_provider_configuration_guard`,
  `kyc_provider_history_guard`, `kyc_proposal_transition_guard`) reject any out-of-band write.
- **Proposed configuration payload** (validated by `validateProviderConfiguration`: must contain
  `MONNIFY` and `SYNTHETIC` keys; `DOJAH` is an allowed provider code; routes are exactly
  `BVN`/`NIN`):

```json
{
  "providers": {
    "MONNIFY": { "enabled": false, "capabilities": [] },
    "SYNTHETIC": { "enabled": false, "capabilities": [] },
    "DOJAH": { "enabled": true, "capabilities": ["BVN", "NIN"] }
  },
  "routes": {
    "BVN": { "primary": "DOJAH", "fallback": null },
    "NIN": { "primary": "DOJAH", "fallback": null }
  }
}
```

- **Scope:** `reason: "INITIAL_SETUP"`, `expectedVersion: 0` on a database that is still at the
  seeded version-0 snapshot. `resolve()` additionally re-checks contract review, live-call
  release, adapter configuration and credentials on every use — the row alone never enables a
  provider call.

### 4.2 Banking provider configuration (wallet institution → MONNIFY, sandbox)

- **Flow:** `BankingCredentialProfileService.propose/decide` first (credential profile encrypted
  at rest via `BankingCredentialEncryptionService`; the proposal rows reference it by
  **sha256 fingerprint only** — never the secret), then
  `BankingProviderGovernanceService.propose(principal, command)` → `banking_provider_configuration_proposals`
  (`state=REQUESTED`, 24 h expiry) → independent `decide(principal, institutionId, proposalId,
  approve)` → append-only `banking_provider_configuration_versions` with
  `CHECK (maker_id <> checker_id)` and the protected `protected_authority.banking_provider_decisions`
  row. Service-level invariants already enforced: `environment ∈ {sandbox, production}`;
  `routingApproved ⇒ operationalReady`; `definition` must be exactly
  `{schemaVersion: 1, capabilities: [...], notes}` with every capability known to the registered
  adapter and `supported` matching the adapter's declared support.
- **Proposed command payload (fields, sandbox scope):**

```json
{
  "institutionId": "<wallet financial-institution uuid>",
  "requestId": "<fresh uuid>",
  "expectedVersion": 0,
  "providerKey": "MONNIFY",
  "environment": "sandbox",
  "routingApproved": true,
  "operationalReady": true,
  "credentialBundleFingerprint": "<sha256 hex of the sandbox credential bundle, or null until the profile is approved>",
  "definition": {
    "schemaVersion": 1,
    "capabilities": [
      { "capability": "ACCOUNT_NAME_ENQUIRY", "supported": true, "evidence": "Monnify sandbox name-enquiry API (sandbox.monnify.com)" },
      { "capability": "OUTBOUND_TRANSFER_SUBMIT", "supported": true, "evidence": "Monnify sandbox transfer API (sandbox.monnify.com)" },
      { "capability": "TRANSFER_STATUS_ENQUIRY", "supported": true, "evidence": "Monnify sandbox transfer-status API (sandbox.monnify.com)" },
      { "capability": "BANK_DIRECTORY", "supported": true, "evidence": "Monnify sandbox bank list" },
      { "capability": "WEBHOOK_INGESTION", "supported": true, "evidence": "Monnify sandbox webhook signature (sandbox tolerance per monnify-webhook.signature.ts)" }
    ],
    "notes": "ARENA 20 sandbox acceptance — sandbox environment only"
  },
  "reason": "ARENA 20 sandbox acceptance: enable account-name enquiry and outbound submission against the official Monnify sandbox"
}
```

  Every remaining capability key of `BankingCapabilityKey` must also be stated (`supported:false`
  with a short honest note) because capability declarations are all-stated, never inferred —
  the service rejects incomplete or unknown entries.

- **Scope:** `environment: "sandbox"` only; institution = the wallet's own `financial_institutions`
  row; capability set limited to what the To Banks journey needs. Readiness
  (`banking-readiness.service.capabilityUsable`) then reports `usable` only for this institution +
  provider + environment + capability combination.

### 4.3 What is deliberately NOT in scope

No production-environment proposal; no `PROVIDER_DISABLE`/rotation changes; no KYC eligibility
policy rows (`KYC_VERIFICATION_POLICY_JSON` is environment config, not a governed row); no direct
SQL of any kind.

## 5. Endpoint, transport, and environment checks that prevent production use

| Guard | Where | Effect |
|---|---|---|
| Pinned Dojah host | `dojah-transport.ts` `HOSTS = { sandbox: 'sandbox.dojah.io', production: … }` | Fixed origins and paths, pinned DNS lookup, verified TLS hostname, **no redirects, no retries, HTTPS only** — a sandbox config physically cannot dial any other host |
| Environment-chosen Monnify host | `monnify.http.ts` L179 `hostname = environment === 'production' ? 'api.monnify.com' : 'sandbox.monnify.com'` | `BANKING_ENVIRONMENT=sandbox` ⇒ only `sandbox.monnify.com` is reachable; sandbox credentials cannot address the production API |
| Environment column checks | `banking_provider_configuration_proposals/versions CHECK (environment IN ('sandbox','production'))` + readiness matches provider+environment | A sandbox acceptance run only ever reads `sandbox` readiness rows |
| Production execution gate | `banking-credential-profile.service.ts` `liveExecutionAvailable()` = `NODE_ENV === 'production' && BANK_TO_WALLET_PRODUCTION_ENABLED === true`; `bank-to-wallet.service.ts` L779–786 refuses production environment unless explicitly enabled | No process dials live execution without two independent production signals |
| Registry default-off | `banking.module.ts` "Nothing is registered by default" | Even with credentials present, `BANKING_ENABLED=false` registers nothing |
| Readiness composition | `kyc-tier.module.ts` `readyValues` | Contract review + live-call release + adapter config + credentials are four independent gates; none alone dials |
| Fail-closed config parsing | `dojahOptionsFromEnvironment`, `customerKycConfigurationFromEnvironment` | Bad/missing values throw `CONFIGURATION`/`DISABLED` — never a silent enable |
| Webhook signature | `monnify-webhook.signature.ts` | Sandbox may tolerate a missing timestamp header; a missing signature is still refused — "sandbox" is never "unauthenticated" |

**Pre-flight checklist (before any acceptance run with flags on):** assert
`DOJAH_VERIFICATION_ENV=sandbox`, `BANKING_ENVIRONMENT=sandbox`,
`BANK_TO_WALLET_PRODUCTION_ENABLED` unset/false, `NODE_ENV` ≠ `production`, all six flags in the
owner-approved state, all secrets present-but-unprinted, and no `production` value anywhere in
the governed rows (`environment='sandbox'` only).

## 6. Sandbox acceptance cases, expected provider evidence, and stop conditions

### 6.1 Acceptance cases (each through normal browser navigation against the real backend)

| # | Case | Expected evidence (real provider, official sandbox) |
|---|---|---|
| S1 | To Banks enquiry with a sandbox-valid account | HTTP 201 `outcome=RESOLVED` with the provider's returned account name matching the sandbox test account; correlation id + provider request id captured; UI shows the verified name and unlocks Continue |
| S2 | Enquiry retry / saved recipient | Fresh enquiry each time; same honest evidence class; no bypass |
| S3 | Enquiry with an invalid account | Provider's own not-found response mapped honestly (`NOT_FOUND` copy) — never inferred client-side |
| S4 | Review → PIN → Confirm → commitment | Real confirm accepted by the authority; commitment reaches `RESERVED` **with provider reference recorded**; dispatch worker submits to `sandbox.monnify.com`; status enquiry returns the provider's sandbox status. `RESERVED` is reported only as reserved, never as completed |
| S5 | Failure paths (decline, provider error, expiry) | Real provider error mapped by the existing contracts; durable-key rules as already proven in `SANDBOX-ACCEPTANCE-REPORT.md` §2.D |
| S6 | Dojah consent → availability → verification | Availability flips to enabled with the §3 consent copy (version shown); consent recorded; a sandbox identity check returns the provider's own result — **the provider's result only, never synthesized** |
| S7 | Config/consent incomplete mid-way | Honest N05/configuration-incomplete copy; no identity input rendered |
| S8 | Non-regression | Customer suite 41/41 (419/419) + probe green after each state change |

### 6.2 Expected provider evidence bundle (per case)

Verbatim HTTP request/response pairs with correlation ids, provider request/reference ids,
provider sandbox-dashboard entries matching those ids, webhook deliveries with valid signatures,
and timestamps inside the run window. Mocked unit tests remain labeled separately and are never
substituted for this bundle.

### 6.3 Stop conditions (halt immediately, preserve evidence, escalate to owner)

1. Any attempt to dial a production host (`api.monnify.com`, Dojah production origin) or any
   config containing `production` while this plan is in force.
2. Any secret value appearing in logs, evidence files, screenshots, or Drive publications.
3. Provider lockout/rate-limit signals, repeated auth failures, or contract violations from the
   sandbox facility.
4. Mismatch between provider sandbox-dashboard state and API responses for the same reference.
5. Any governed row, flag, or environment value outside the approved set in §1/§4.
6. Any movement of real money, any real identity record, or any signal that the environment is
   not the official sandbox.
7. Owner revocation of any approval in this plan.

## 7. Execution sequence (all steps owner-triggered)

1. Owner approves §3 copy/policy and records contract review (flag 3) + live-call release (flag 4).
2. Owner supplies §2 secrets into the environment/secret store of the authorized machine
   (presence verified, values never read).
3. Owner sets `KYC_CUSTOMER_VERIFICATION_ENABLED=true`, `DOJAH_VERIFICATION_ENV=sandbox`,
   `DOJAH_VERIFICATION_ENABLED=true`, `BANKING_ENVIRONMENT=sandbox`, `BANKING_ENABLED=true`,
   `BANKING_DISPATCH_WORKER_ENABLED=true` (flags 2/1/5/6) and the §3 config values; boot
   validates them fail-closed.
4. Workforce maker/checker: KYC route proposal §4.1 → independent approval.
5. Workforce maker/checker: credential profile (fingerprint) + banking provider proposal §4.2 →
   independent approval.
6. Run acceptance cases S1–S8; collect §6.2 evidence; publish sanitized evidence via the standing
   Drive rules (report-level documents only; no source, no patches, no secrets, no APKs).

## 8. Boundaries

This document changes nothing by itself: no flag enabled, no row inserted, no migration, no
secret read, no merge, no deployment, no grants, no real-money movement, no real identity record,
no APK. Activation happens only through the owner actions and maker/checker flows above.
