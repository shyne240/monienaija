# ARENA 20 — Sandbox Execution Checklist (derived from SANDBOX-ACTIVATION-PLAN.md)

Date: 2026-12-14 · Status: **CHECKLIST ONLY — nothing here has been executed. No flag enabled, no
governed row inserted, no permission granted, no secret requested or recorded.**

This is the concise, ordered checklist the owner works through. Secret **values are never
supplied via chat or Drive** — only names, custody locations and presence checks appear below.

---

## A. Inputs the owner must supply/configure securely

| # | Input | Exact name(s) | Custody / rule |
|---|---|---|---|
| A1 | Dojah sandbox credentials | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` | Environment/secret store of the authorized machine only; never committed, never on Drive, never in the app/APK |
| A2 | Monnify sandbox banking credentials | `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`, `BANKING_MONNIFY_CONTRACT_CODE`, `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` | same |
| A3 | Monnify KYC-tier verification credentials | `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY` | same |
| A4 | KYC workflow keys | `KYC_OWNERSHIP_KEY_BASE64` (≥ 32 bytes decoded), `KYC_OWNERSHIP_KEY_VERSION` | generated per environment; never committed |
| A5 | Consent/policy copy (approved) | `KYC_CONSENT_NOTICE_VERSION`, `KYC_CONSENT_NOTICE_TEXT`, `KYC_CONSENT_VALIDITY_SECONDS`, `KYC_VERIFICATION_POLICY_JSON` | policy documents, not credentials; use the proposals in SANDBOX-ACTIVATION-PLAN.md §3 or owner-edited equivalents; owner approval required before entry |
| A6 | Owner decisions | contract review recorded; explicit live-call release for sandbox; the six flag values in §B | owner-only; presence/state checks, values never read by anyone else |
| A7 | Governance approvals (§C) | maker/checker identities with distinct principals | independent actors; maker ≠ checker is enforced by the database |

Presence verification = check name exists and is non-empty only. **Do not paste values into any
conversation, document, or Drive file.**

## B. Exact proposed flag/configuration changes (owner-applied, sandbox scope only)

| Key | Current | Proposed | Effect of the change |
|---|---|---|---|
| `DOJAH_VERIFICATION_ENV` | `sandbox` | unchanged | pins Dojah to `sandbox.dojah.io` (fixed host, TLS-verified, no redirects) |
| `BANKING_ENVIRONMENT` | `sandbox` | unchanged | Monnify host becomes `sandbox.monnify.com` only |
| `DOJAH_VERIFICATION_ENABLED` | `false` | `true` | arms Dojah adapter options (fails CONFIGURATION if A1 missing) |
| `KYC_CUSTOMER_VERIFICATION_ENABLED` | `false` | `true` | enables customer verification workflow (boot fails without A4+A5 valid) |
| `KYC_PROVIDER_CONTRACTS_REVIEWED` | `false` | `true` | records contract review — necessary, not sufficient, never dials alone |
| `KYC_PROVIDER_LIVE_CALLS_ENABLED` | `false` | `true` | explicit live-call release — credential presence alone still cannot dial |
| `BANKING_ENABLED` | `false` | `true` | registers banking providers (nothing registers by default without it) |
| `BANKING_DISPATCH_WORKER_ENABLED` | `false` | `true` (explicit) | starts dispatch worker; explicit so tests never inherit it |
| `BANK_TO_WALLET_PRODUCTION_ENABLED` | unset | **must remain unset/false** | production double-gate stays shut |
| `WALLET_TRANSFER_QUOTE_TTL_SECONDS` | unset | unchanged (default 300 s) | no change |

Apply A1–A5 into the environment first, then flip the six flags as one owner action, then boot and
read back the pre-flight checklist (SANDBOX-ACTIVATION-PLAN.md §5): both environments `sandbox`,
production gate false, all six flags in the approved state, secrets present-but-unprinted.

## C. Required independent maker/checker actions (supported flow only — never direct SQL)

| Step | Flow | Payload essentials | Independence |
|---|---|---|---|
| C1 KYC route | `KycProviderGovernanceService.propose(...)` → `kyc_provider_change_proposals` (REQUESTED, 24 h) → `decide(...)` | `reason: INITIAL_SETUP`, `expectedVersion: 0`, configuration enabling `DOJAH` with routes `BVN/NIN → DOJAH` (plan §4.1) | maker ≠ checker; protected-schema triggers reject out-of-band writes |
| C2 Banking credential profile | `BankingCredentialProfileService.propose(...)` → `decide(...)` | sandbox credential bundle (A2); proposals reference it by sha256 fingerprint only — never the secret | maker ≠ checker |
| C3 Banking provider configuration | `BankingProviderGovernanceService.propose(...)` → `banking_provider_configuration_proposals` (REQUESTED, 24 h) → `decide(...)` | `providerKey: MONNIFY`, `environment: sandbox`, `operationalReady: true`, `routingApproved: true`, `definition: {schemaVersion:1, capabilities:[all stated], notes}` (plan §4.2) | maker ≠ checker enforced (`CHECK (maker_id <> checker_id)`); append-only version history |

Each step is independently reviewable and independently rejectable; rejection leaves state
unchanged (fail-closed).

## D. Acceptance steps executable after each input (in order)

| After | Executable steps | Expected evidence (real provider — official sandbox only) |
|---|---|---|
| D0 = now (no inputs) | Non-provider acceptance only — already recorded in SANDBOX-ACCEPTANCE-REPORT.md (32/32). **Do not re-run unavailable-provider tests without a new reason.** | existing evidence; `UNAVAILABLE` responses are honest refusals, **never** sandbox success |
| D1 after A1+A5+A6 + flags 1–4 | Dojah availability/consent journey (S6/S7 of plan §6) | availability flips to enabled with approved consent version shown; configuration-incomplete copy when any input is missing; **no identity number collected while incomplete** |
| D2 after C1 | Dojah verification attempt inside consent | provider's own sandbox result captured verbatim (request id + sandbox dashboard match); never a synthesized result |
| D3 after A2+C2+C3 (+flags 5–6) | To Banks S1–S5: enquiry, retry, saved recipient, review→PIN→confirm→commitment→status | `outcome=RESOLVED` with provider-returned name; commitment `RESERVED` **with provider reference, reported only as reserved**; dispatch submission to `sandbox.monnify.com` with provider status; real decline/error mapped honestly |
| D4 after each of D1–D3 | non-regression: customer suite + probe green; publish sanitized evidence per standing Drive rules | suite 41/41 (420/420) + browser evidence with verbatim provider bodies |

Never claim success from an `UNAVAILABLE` response; mocked unit tests stay labeled separately.

## E. Stop conditions

1. Any dial attempt toward a production host or any `production` value in config/rows while this
   checklist is in force.
2. Any secret value appearing in logs, evidence, screenshots or Drive content.
3. Provider lockout/rate-limit/auth-failure signals or contract violations from the sandbox.
4. Provider dashboard vs API mismatch for the same reference.
5. Any flag, row or environment value outside sections B/C.
6. Any real-money movement, real identity record, or evidence the environment is not the official
   sandbox.
7. Owner revocation of any approval.

## F. Rollback / disable procedure (ordered, evidence-preserving)

1. **Stop traffic first (env, instant):** set `BANKING_DISPATCH_WORKER_ENABLED=false` and
   `BANKING_ENABLED=false`, `DOJAH_VERIFICATION_ENABLED=false`,
   `KYC_CUSTOMER_VERIFICATION_ENABLED=false`. Nothing new is dispatched or verified; registry and
   workflow fall back to honest refusal. Leave A1–A5 values in place until step 4 (do not print
   or move them).
2. **Verify the stop:** dispatch worker observation shows disabled; capability reads
   `NOT_REGISTERED`/not usable; KYC availability shows configuration-incomplete; a probe of the
   journeys (only if a new reason exists) shows honest refusal again.
3. **Governance rollback (append-only, maker/checker):** never UPDATE/DELETE governed rows.
   - KYC: new proposal with `reason: PROVIDER_DISABLE` → independent approval → routes return to
     unrouted; version increments with history.
   - Banking: new proposal with `routingApproved: false` (and `operationalReady: false` if
     appropriate) → independent approval → readiness reports not usable; disengagement record via
     `banking_provider_disengagements` if the owner directs it.
4. **Withdraw credentials (owner):** remove A1–A3/A4 values from the environment/secret store of
   the authorized machine (presence becomes empty). Fingerprint/profile rows remain as inert
   records; readiness shows not credentialed.
5. **Preserve evidence:** keep all captured responses, decisions and versions; annotate
   supersession in new documents — never delete or rewrite prior evidence.
6. **Re-entry** repeats this checklist from section A with fresh owner approval.

## G. Boundaries (this checklist changes nothing by itself)

No flag enabled, no row inserted, no permission granted, no secret requested in chat or Drive, no
merge, no deployment, no APK, no real money, no real identity, no claim of sandbox success from
`UNAVAILABLE` responses.
