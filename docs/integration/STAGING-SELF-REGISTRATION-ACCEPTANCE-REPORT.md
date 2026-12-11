# Arena 19 — Staging Registration Acceptance & Real-OTP Runbook

Report date: 2026-12-09 (UTC). Branch: `arena/6b0d32bd-monienaija`.

## Verdict and scope

**PASS for disposable, staging-equivalent acceptance; NOT a deployed-staging or live-provider certification.** Real NestJS AppModule, migrations, PostgreSQL, Customer Mobile Web bundle, Admin Web bundle, and headless Chromium were exercised. SMS was captured in memory; Prembly responses were deterministic and in-process. No live SMS was sent, no live BVN/NIN was submitted, and no live money moved. The active NGN wallet is a real application database record in the disposable test database, not an external bank account or production wallet.

The environment clock reports `2026-12-10T09:19:57.887Z` for the final browser run; screenshots use that sandbox clock. This is a clock discrepancy, not a claim that the report was performed on a later calendar date.

The final browser customer was the fictional **Ngozi Chiamaka Okafor**, customer ID `678c9570-d91d-4e2b-a303-3422bb7d9e26`, phone ending `1901`. It was created through the normal non-synthetic registration path (`is_synthetic=false`) in an isolated disposable database. That flag exercises normal lifecycle gates; it does not make the fictional identity real. The database was destroyed after the run.

## Acceptance results

| Check                                          | Result / evidence                                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer starts registration in app            | PASS: Create New Wallet → phone challenge                                                                                                                             |
| Phone OTP                                      | PASS: actual generated OTP delivered only to an in-memory SMS sink, entered in the browser; 2 synthetic SMS total including later login                               |
| Profile, address, passcode and transaction PIN | PASS: app submits self-register; customer is DRAFT with an onboarding-only session                                                                                    |
| NDPR consent                                   | PASS: provider and versioned consent notice displayed; affirmative acceptance and persisted consent precede verification                                              |
| BVN invalid input                              | PASS: HTTP 400 before attempt reservation; no attempt consumed                                                                                                        |
| BVN match                                      | PASS: MATCH via deterministic Prembly; app says queued for staff review, not auto-approved                                                                            |
| Compliance review                              | PASS: real Compliance login, explicit customer UUID dossier lookup, eligible LEVEL_1, Submit Assessment → Confirm KYC decision; APPROVED persisted                    |
| Staff activation                               | PASS: Super Admin searches same customer in directory, opens Customer 360°, Activate → Confirm change                                                                 |
| Wallet remains separate                        | PASS: database assertion finds **zero wallets immediately after staff activation**                                                                                    |
| Explicit sign-out and fresh Admin sign-in      | PASS: Account menu → Log out → unauthenticated login → credentials submitted again → directory search → same Customer 360°                                            |
| Staff result after fresh sign-in               | PASS: badge `Activated`; `STAFF ACTIVATION Complete Activated. Lifecycle status is ACTIVE.`; readiness headline `Staff activation complete`; wallet still outstanding |
| Customer-owned wallet setup                    | PASS: sign out of onboarding, repeat phone OTP, enter passcode, obtain customer-api session, Home → Set up my wallet                                                  |
| Final wallet                                   | PASS: exactly one ACTIVE NGN wallet; visible in Customer Mobile Home and Admin Customer 360°                                                                          |
| Browser runtime errors                         | PASS: mobile 0; admin 0                                                                                                                                               |
| BVN/NIN four-outcome coverage                  | PASS: both kinds exercised through real consent-bound API and PostgreSQL integration, plus adapter unit tests                                                         |
| Production fixture rejection                   | PASS: environment validation refuses both Prembly and address deterministic fixture paths; Prembly transport also refuses production selection/execution              |
| SMS recipient boundary                         | PASS: Nigerian E.164 normalization, non-allowlisted rejection, malformed-list fail-closed, no delegate call for rejected recipient                                    |

### Verification commands and counts

- `npm run build` — PASS.
- `ADMIN_WEB_API_BASE_URL=/api/v1 ADMIN_WEB_DEV_AUTH_MOCK=false npm --prefix apps/admin-web run build` — PASS; existing large-bundle warning only.
- Customer Mobile Web export — PASS with `EXPO_OFFLINE=1 EXPO_PUBLIC_API_URL=/api/v1`, using Expo 52 web dependencies installed locally without saving package changes.
- `npm test -- test/prembly-environment.spec.ts test/prembly-verification.unit.spec.ts test/sms-recipient-allowlist.unit.spec.ts test/environment-inventory.spec.ts` — **38/38 tests, 4/4 suites**.
- `npm --prefix apps/customer-mobile test` — **250/250 tests, 27/27 suites**.
- `KYC_ISOLATED_CONFIRM_DISPOSABLE=yes node scripts/run-isolated-kyc-tests.js test/staging-customer-self-registration.isolated-pg.test.ts` — **1/1 integration test**, including all eight BVN/NIN outcome cases, Compliance approval, activation and wallet creation.
- `LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena19-staging-registration-acceptance.cjs` — PASS; **15 screenshots**, final summary JSON, zero browser page errors.
- ESLint on changed backend TypeScript and the three new backend files — PASS. Invoking the root ESLint config on mobile TSX cannot supply type information for `@typescript-eslint/await-thenable`; this cross-project lint invocation is not claimed as passing. Mobile Jest is passing.
- Environment inventory spec — PASS, no undocumented environment keys. `git diff --check` used as final whitespace gate.

The browser harness requires built backend/Admin/Mobile bundles, Playwright Chromium (or the repository's Sparticuz fallback), and embedded PostgreSQL runtime libraries. It seeds local disposable workforce accounts and governed policy/commercial prerequisites; never run its seeding logic against a shared database. Its rate-bucket deletions apply ONLY inside its freshly created disposable cluster. Never delete rate limits in staging or production to speed up an OTP test.

## Deterministic BVN/NIN fixture contract

**Important:** in the actual checked-out implementation, `PREMBLY_DETERMINISTIC_FIXTURES` is a **JSON registry file path**, not a boolean and not a built-in list of magic numbers. The harness writes the registry before bootstrapping AppModule. Do not set it to `true`. The registry is synthetic test data, not a provider credential.

| Outcome              | BVN integration/browser registry | NIN integration registry | Governed result                                                  |
| -------------------- | -------------------------------- | ------------------------ | ---------------------------------------------------------------- |
| match                | `22000000001`                    | `33000000001`            | MATCH; trust evidence is recorded, staff approval still required |
| mismatch             | `22000000002`                    | `33000000002`            | REVIEW, not verified                                             |
| invalid-input        | `22000000003`                    | `33000000003`            | HTTP 400, zero verification attempts reserved                    |
| provider-unavailable | `22000000004`                    | `33000000004`            | UNKNOWN; reconciliation case OPEN, no invented verification      |

The browser run exercises BVN invalid-input and match. All four outcomes for **both BVN and NIN** are asserted by the isolated PostgreSQL integration test. Its NIN match uses an explicitly synthetic `matchSubmittedProfile: true` registry entry; its BVN match uses an exact fictional name/DOB. The browser registry uses submitted-profile matching for its fictional BVN customer and includes a separate NIN match entry `77000000001` that is not exercised in the browser.

A minimal registry example (synthetic values only):

```json
{
  "22000000001": {
    "outcome": "match",
    "firstName": "Adaeze",
    "lastName": "Nwosu",
    "dateOfBirth": "1994-06-15",
    "kind": "BVN"
  },
  "22000000002": { "outcome": "mismatch", "kind": "BVN" },
  "22000000003": { "outcome": "invalid-input", "kind": "BVN" },
  "22000000004": { "outcome": "provider-unavailable", "kind": "BVN" }
}
```

Non-production deterministic settings:

```dotenv
NODE_ENV=development
PREMBLY_DETERMINISTIC_FIXTURES=/absolute/path/to/synthetic-prembly-registry.json
KYC_CUSTOMER_VERIFICATION_ENABLED=true
KYC_PROVIDER_CONTRACTS_REVIEWED=true
KYC_PROVIDER_LIVE_CALLS_ENABLED=true
PREMBLY_SANDBOX_CALLS_ENABLED=true
PREMBLY_PRODUCTION_RELEASE_ENABLED=false
NOTIFICATION_WORKER_ENABLED=false
```

Despite the general provider gate's `LIVE_CALLS_ENABLED` name, the selected deterministic transport does no networking. Governed sandbox credential approval, route publication, active tier policy, KYC ownership keys and consent configuration are still required; the harness provisions them using disposable values. Disabling these gates is not a substitute for route governance.

For `NODE_ENV=production`, any nonempty Prembly or address fixture path is refused at environment validation. `deterministicPremblyTransportFromEnvironment()` and deterministic transport execution independently refuse production. These are negative tests, not a production deployment. Normal production secret requirements still apply.

No raw BVN is displayed in screenshots: the input is masked and successful submission clears it. The browser checks that the synthetic BVN is absent from `identifier_mac` in the claim row; this is a **targeted assertion, not a forensic scan of every database field**. Raw request logs and fixture files are not published.

## Real OTP configuration runbook — manual authorization required

**Not executed in this task. Do not send a live test until the handset owner and provider operator authorize it. Do not paste credentials or OTPs into chat.** This environment cannot reach the SMS/Prembly provider hosts; use the deployed staging server with approved outbound connectivity.

### Exact server settings

The SMS selector in this repository is **`NOTIFICATION_SMS_PROVIDER`**, not `NOTIFICATION_PROVIDER`. `NOTIFICATION_PROVIDER_TOKEN` is a Nest dependency-injection token used by the test sink, not a dotenv setting.

For a single, owner-controlled staging handset:

```dotenv
NODE_ENV=development
NOTIFICATION_SMS_PROVIDER=managed
NOTIFICATION_SMS_ALLOWED_RECIPIENTS=+2348012345678
NOTIFICATION_WORKER_ENABLED=true
NOTIFICATION_WORKER_POLL_INTERVAL_MS=5000
NOTIFICATION_WORKER_BATCH_SIZE=10
ROBASE_API_BASE_URL=https://api.robase.dev
ROBASE_REQUEST_TIMEOUT_MS=10000
SMS_RETRY_MAX_ATTEMPTS=3
SMS_RETRY_BASE_DELAY_SECONDS=60
NOTIFICATION_EMAIL_PROVIDER=none
```

`+2348012345678` is a **format example only**, not an authorized recipient: replace it privately on the server with the consenting handset owner's number. Configure exactly one number, not a broad list. Local `080...`, `234...`, and `+234...` inputs normalize to the same Nigerian E.164 number. An unset/blank allowlist is unrestricted and must NOT be used for this test. Non-allowlisted delivery returns `SMS_RECIPIENT_NOT_ALLOWLISTED`; an invalid list returns `SMS_RECIPIENT_ALLOWLIST_INVALID` (environment validation also rejects malformed configured lists).

Secrets must be injected by the deployment secret manager, not committed or shared in chat:

- `NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON`: versioned, independently generated 32-byte base64 AES keys; set `NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION=v1` to the actual active version. The legacy alternative is `NOTIFICATION_PROVIDER_ENCRYPTION_KEY`; prefer the keyring, not both mechanisms.
- `NOTIFICATION_PROVIDER_BINDING_KEYRING_JSON`: a separate versioned set of independently generated 32-byte base64 keys; `NOTIFICATION_PROVIDER_BINDING_ACTIVE_KEY_VERSION=v1` (or your actual version). Do not reuse encryption keys or vendor credentials.
- Robase credential: enter through governed Admin Web encrypted credential management, or inject `ROBASE_API_KEY` via secret manager only if using the governed `USE_ENV_SECRET` credential source. Credentials must pass provider validation and approval binding.

**Environment variables alone do not enable delivery.** `ConfigurableSmsNotificationProvider` refuses external SMS without a governed database provider row. Configure SMS provider `robase`, pinned base URL, approved credential source and required verification/approval/enablement lifecycle in Admin Web. Respect maker/checker separation. `NOTIFICATION_SMS_PROVIDER=robase` with only a raw env API key is not a bypass. A configured-but-disabled row returns `SMS_PROVIDER_DISABLED`; missing governance returns `SMS_PROVIDER_NOT_CONFIGURED`. The worker flag enables background processing but does not itself prove successful OTP delivery; direct security OTPs also use the normalizing SMS boundary.

For real identity verification as well as real SMS, separately unset both `PREMBLY_DETERMINISTIC_FIXTURES` and `KYC_ADDRESS_DETERMINISTIC_FIXTURES`, use the actual approved Prembly sandbox credential and routing, and preserve versioned NDPR consent. Do not reuse the synthetic fixture IDs with a live provider. Existing KYC release gates, ownership key, encryption keyring, current tier policy, active commercial configuration and provider contracts must be ready. Never enable `PREMBLY_PRODUCTION_RELEASE_ENABLED` merely to conduct a sandbox test.

### Single-phone procedure

1. Obtain handset-owner consent and provider-account authorization. Confirm staging isolation, SMS budget, approved provider route and available credit. Keep the allowlist set to that one private E.164 number before enabling any external provider.
2. Confirm worker health and provider lifecycle in Admin Web, and verify all security OTP sends resolve through `NormalizingSmsNotificationProvider`. First exercise allowlist rejection using a mocked adapter/unit test; do not send a negative live SMS to somebody else's phone.
3. Open the real Customer app on the owner's physical handset (or approved mobile web client). Select Create New Wallet and enter only that allowlisted number. Request one OTP.
4. The owner checks the actual SMS inbox and arrival time and enters the code privately. Do not infer handset receipt from an API 200 or provider `SENT` alone. Record only masked number, provider reference, delivery state and latency; never capture the code or message body in evidence.
5. Respect the 60-second resend cooldown, five-minute code validity and fifteen-minute registration-session expiry shown in the app. If delayed or unknown, investigate delivery state before retrying; do not bypass buckets or issue repeated sends.
6. Complete profile and distinct passcode/PIN, grant the versioned consent, and use only provider-approved sandbox identity data (or lawfully consented live data in an approved live workflow). A mismatch/unavailable response must not become an approval.
7. Compliance reviews the same customer and confirms the appropriate assessment. An authorized activation operator activates separately. Sign out of Admin Web, sign in freshly, search the same customer and recheck the persisted result and wallet setup status.
8. The customer signs in through OTP/passcode and chooses Set up my wallet separately. Verify the resulting wallet in both views. No transfer, funding, cash-out or real money movement is needed for this OTP check.
9. Disable the worker/external provider when the authorized test window ends if no further delivery is approved. Retain the single-recipient restriction during staging; remove it only through an explicit general-delivery rollout decision. Retain sanitized evidence and normal audit history; do not delete rate-limit or audit tables.

### Still requires the owner/operator

- [ ] Actual SMS delivery, carrier latency/filtering, handset inbox receipt and OTP entry on the user's physical phone.
- [ ] Approved Robase account, budget and secret-manager credentials, governed provider enablement, and staging outbound network access.
- [ ] Live/sandbox Prembly credentials, contracted capabilities, approved test identity data and provider connectivity; no external provider response was certified here.
- [ ] Native Android/iOS device validation (keyboard, secure storage, navigation/resume); the automated UI journey ran Customer Mobile **Web**, not a physical native build.
- [ ] Deployment to the intended shared staging instance, clock synchronization, and a fresh run against its actual governance/commercial state.

## Evidence, sanitization and rendering observations

15 screenshots were visually reviewed. All names, email/address details and customer records are fictional fixtures. No bearer tokens, provider secrets, entered OTP, raw BVN/NIN, passcode or PIN are visible. The phone-derived receiving number in screenshot 14 is explicitly redacted by the screenshot mask (magenta rectangle). Screenshots do show disposable UUIDs, fictional profile data and masked phone suffixes. The report and screenshots are intentionally public read-only by link; no raw logs, credential templates or fixture registry files were uploaded.

Not a pixel-perfect UI sign-off: the Chromium/Linux welcome screen has a missing decorative glyph, mobile React Native Web screenshots capture the current scroll viewport rather than the entire internal ScrollView, and long Admin full-page captures place fixed/sticky shell elements partway down the image. They do not block the tested journey. Tier 3 address-provider/lifetime warnings in the Compliance dossier are expected: this run configures Level 1 identity verification, not a Tier 3 release.

Public evidence folder (all 15 individual PNGs):
https://drive.google.com/drive/folders/1Vfq0MEuz-6kfHO1V7578YYJXllrGjJb9?usp=sharing

Signed-out verification: the unauthenticated web fetch of this folder with `?usp=sharing` returned all 15 named images with owner hidden and download actions, without a login wall. Drive connector enumeration independently returned the same 15 files; the fresh-sign-in screenshot has `anyone`/`reader` permission inherited from the public folder. Direct sandbox `curl -fsSLI` was blocked by outbound networking (TLS exit 35); individual image-page text fetches returned HTTP 500. Therefore anonymous **folder listing/access** and permission metadata are verified, not byte-for-byte anonymous downloads of every PNG. Report listing verification is recorded in the final delivery note after upload.

### Individual screenshot URLs

1. Welcome: https://drive.google.com/file/d/1MvgZr4ReHhU_H5OpBX7AoJNoKUExnLuK/view?usp=drivesdk
2. OTP prompt: https://drive.google.com/file/d/1_1c-KAQfV1MB_7lBQnzVrtbFC2TuQUSB/view?usp=drivesdk
3. Registration form: https://drive.google.com/file/d/1zYlSjjpp8F-adjmpeqaooqLys40x2DON/view?usp=drivesdk
4. Consent: https://drive.google.com/file/d/1vOwwx3_kIKrnPVMvujtEUdlaTbd0w-sK/view?usp=drivesdk
5. Invalid input: https://drive.google.com/file/d/1KFF6sjoX7649OKipxHvVJPXWDp7B1TJ5/view?usp=drivesdk
6. Match awaiting review: https://drive.google.com/file/d/1r3EHBuxpM-NqXzhU9EMnDsfPBoye5_DK/view?usp=drivesdk
7. Compliance dossier: https://drive.google.com/file/d/1wyJ4uhrANHhm9dW74O1wqyndpTUc0fpP/view?usp=drivesdk
8. Compliance approval: https://drive.google.com/file/d/1b_fObGhUpP66d7tj2zq3WcN5kLgpLZEr/view?usp=drivesdk
9. Ready to activate: https://drive.google.com/file/d/1WhYerbSrtWvNuflu3-zVwvR8uIZSofko/view?usp=drivesdk
10. Staff activated: https://drive.google.com/file/d/1CDy8W6Fp8Byt5IWGu7hrTIGJ0-TC4D5j/view?usp=drivesdk
11. Signed out: https://drive.google.com/file/d/1TUoITyf3p7HFFGHDJWfvKmgPe6hOXtXq/view?usp=drivesdk
12. Same customer after fresh sign-in: https://drive.google.com/file/d/1t3yZ8fk3bzcQ6w_hrwf9mB8CnKLUcuFh/view?usp=drivesdk
13. Customer ready for wallet: https://drive.google.com/file/d/1LvmFkHhbQM_ZAOuttNEahjSytIxELbH_/view?usp=drivesdk
14. Customer NGN wallet: https://drive.google.com/file/d/1RVpI4-wTiWuB2XLUCIFCn5_Yb3v0Sp_U/view?usp=drivesdk
15. Admin confirms wallet: https://drive.google.com/file/d/1YHM1NW2aL9jutk51Lc3Xuxq2dxijFpXL/view?usp=drivesdk

## Review and release posture

Keep the pull request **draft and unmerged**. This work is acceptance tooling and guarded registration support, not permission to deploy or turn on live providers. Preserve consent, OTP, Compliance assessment, staff activation and customer-owned wallet creation as separate governed steps. Review the new public self-register endpoint and production fixture refusals before release.
