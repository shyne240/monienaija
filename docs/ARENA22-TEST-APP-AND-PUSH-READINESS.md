# Arena 22 — Installable Test App & Push Notification Readiness

**Type:** read-only assessment + implementation plan.
**Date:** 2026-12-11 (UTC).
**Nothing was edited, installed, built, sent, pushed, merged or deployed.** `git status` is clean;
`node_modules/` is absent in this sandbox, so no test suite was executed — every statement below
about tests is a statement about _source that exists_, not about a run.

---

## 0. Revision assessed — and what is NOT in it

| Item                                                  | Value                                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Branch (this session)                                 | `arena/b27181af-monienaija`                                                                |
| HEAD commit                                           | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`                                                 |
| HEAD commit date                                      | 2026-12-11 18:19:12 +0100                                                                  |
| HEAD subject                                          | `Merge pull request #111 from shyne240/arena/9977994b-monienaija`                          |
| Base branch                                           | `arena/5-main-web-integration`                                                             |
| Base branch tip (re-read live during this assessment) | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` — identical to HEAD                             |
| `origin/main`                                         | `39a9e504e3881911c94438321e7c60f771469d21` (2026-09-18) — not the shipping line            |
| Clone type                                            | **shallow** (`.git/shallow` = `39a9e50…`, `aa6e706…`)                                      |
| Schema head                                           | `src/migrations/1785753601301-CustomerOneToOneNotifications.ts` (186 migrations)           |
| Backend tests present                                 | 550 `*.spec.ts`, of which 238 are `*.integration.spec.ts`, plus 15 `*.isolated-pg.test.ts` |
| Customer Mobile tests present                         | 27 files (`apps/customer-mobile/__tests__/`), 165 `it(`/`test(` blocks by count            |
| Agent Mobile tests present                            | 27 files                                                                                   |

### 0.1 Explicit limitation: this HEAD is not the newest app source

Several open pull requests are based on this same base branch and are **not** in `aa6e706`:

| PR                                                                          | Branch tip | Last update       | Why it matters here                                                                                                                                                                                                             |
| --------------------------------------------------------------------------- | ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #113 `fix(customer-mobile): surface insufficient-funds rejections`          | `089f2af4` | 2026-12-11 14:00Z | Touches `apps/customer-mobile` (screens, api-client) — mobile source is newer than this HEAD                                                                                                                                    |
| #109 `Arena 19: governed staging self-registration and acceptance evidence` | `247d0f3e` | 2026-12-10        | **Contains the two mechanisms this brief asks for and this HEAD does not have:** the SMS recipient allowlist and the four-outcome deterministic identity registry. It is a DRAFT whose own body says "keep DRAFT and UNMERGED". |
| #106 `feat(customer): complete transaction history search and receipts`     | `a5ee3edf` | 2026-12-08        | Customer Mobile navigation/history                                                                                                                                                                                              |
| #101 `Draft: Customer Mobile first visual slice`                            | `140f5d4d` | 2026-12-08        | Visual handoff work in flight                                                                                                                                                                                                   |
| #107, #105, #104, #97, #75, #52, #22, #18                                   | —          | —                 | Longer-running drafts                                                                                                                                                                                                           |

Consequences, stated plainly:

1. **The "latest" Customer Mobile source is `aa6e706` + unmerged PRs #113/#106/#101.** This
   assessment inspects `aa6e706`. Nothing here should be read as a verdict on #113's code.
2. **Restricted-recipient SMS and explicit approved/pending/rejected/unavailable identity outcomes
   are NOT on this revision.** They exist only on PR #109 (`NOTIFICATION_SMS_ALLOWED_RECIPIENTS`,
   and `PremblyDeterministicRecord` with `match | mismatch | invalid-input | provider-unavailable`).
   Section 2 and Section 1.4 below therefore separate "on this HEAD" from "on unmerged #109".
3. **No branch or PR for "Arena 20 — Customer App visual handoff" exists in the visible refs**
   (`git ls-remote --heads` and `gh pr list` searched for `arena/2*`, `visual`, `handoff`, "Arena 20"
   — no match). So: no duplicate of Arena 20's work was found, and none was touched.
4. Because the clone is shallow, ancestry claims are omitted rather than asserted. The repository has
   been bitten by this before and says so in `docs/integration/ARENA9-MONNIFY-SANDBOX-E2E-VERIFICATION-20261130.md`
   §1 ("Always unshallow before making an ancestry claim").

---

## 1. Test environment

### 1.1 What already exists (verified by inspection)

There is **no single "sandbox mode"**. Isolation is composed from independent switches, each of which
fails closed, plus several adapters that only exist inside a test process.

| Layer                             | Mechanism                                                                                                                                                    | File:line                                                                                              | Gate                                                                                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime mode                      | `NODE_ENV ∈ development \| test \| staging \| production`                                                                                                    | `src/config/environment.ts:54`                                                                         | `staging` is accepted by the schema but **no code branches on it** (only a type in `src/partner/partner-connection.types.ts:29`)                                                                                                                                                |
| Banking host                      | `BANKING_ENVIRONMENT=sandbox` → `sandbox.monnify.com`                                                                                                        | `src/config/environment.ts:264`, `src/banking/monnify/monnify.http.ts:177-179`                         | Separate production-execution flags (`BANK_TO_WALLET_ENABLED`, `BANK_TO_WALLET_PRODUCTION_ENABLED`, `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED`) default `false`                                                                                                                  |
| Identity (Prembly)                | Deterministic in-process transport from a JSON registry                                                                                                      | `src/identity-verification/prembly-transport.ts:174-228`                                               | `PREMBLY_DETERMINISTIC_FIXTURES` set **and** `NODE_ENV !== 'production'`                                                                                                                                                                                                        |
| Address (Dojah)                   | Deterministic address source from a JSON registry, with `PENDING \| COMPLETED \| FAILED`                                                                     | `src/kyc-verification/address-evidence-source.ts:95-128`                                               | `KYC_ADDRESS_DETERMINISTIC_FIXTURES` + non-production                                                                                                                                                                                                                           |
| Banking (Monnify) transport       | Canned `MonnifyHttpClient`                                                                                                                                   | `src/banking/monnify/monnify.http.ts:66-73`, impl in `test/support/deterministic-monnify-transport.ts` | `BANKING_DETERMINISTIC_PROVIDER_TRANSPORT=deterministic-canned-responses` **and** `NODE_ENV ∈ test \| development`; the transport is injected through the Nest symbol `BANKING_MONNIFY_TRANSPORT` (`src/banking/banking.module.ts:85-92`), which **has no environment binding** |
| Registration identity (synthetic) | `RegistrationSyntheticProvider` → `MATCH` only for `synthetic / person / 2000-01-01`                                                                         | `src/kyc-verification/kyc-registration-verification.service.ts:29-44`                                  | Provider code `SYNTHETIC`; readiness `NODE_ENV === 'test'` (`src/kyc-verification/kyc-tier.module.ts:137`)                                                                                                                                                                      |
| Registration UI simulation        | `simulationAvailable()`                                                                                                                                      | `src/kyc-verification/kyc-registration-session.service.ts:45-54`                                       | `NODE_ENV === 'test'` **and** the injected provider is the in-memory `TestNotificationProvider`                                                                                                                                                                                 |
| Synthetic credential setup        | Writes passcode + PIN for `is_synthetic` DRAFT customers only                                                                                                | `src/kyc-verification/kyc-synthetic-credentials.service.ts`                                            | Every call re-runs `assertDisposable()`                                                                                                                                                                                                                                         |
| Disposable-cluster pinning        | Refuses unless DB user is `kyc_synthetic`, DB name matches `kyc_batch2_[a-f0-9]{32}`, socket-only, marker file + `cluster.json` + `data_directory` all match | `src/kyc-verification/kyc-registration-completion.service.ts:48-115`                                   | Structural; not overridable by configuration                                                                                                                                                                                                                                    |
| Local HTTP launcher               | Loopback-only, synthetic-data attestation, workers/providers pinned off, emergency stop on, read-only DB probe                                               | `scripts/local-preflight.cjs:30-60`, `scripts/local-dev-api-server.js:1-30`                            | Requires `LOCAL_DB_CONFIRMED_ISOLATED=yes`, `NOTIFICATION_SMS_PROVIDER=console`, `A5_PILOT_EMERGENCY_STOP=true`                                                                                                                                                                 |
| Money fixtures                    | Real double-entry posting via `LedgerService.postJournal`, no balance writes                                                                                 | `scripts/local-dev-fund-wallet.js` header, `test/support/governed-financial-fixture.ts:1-30`           | Disposable DB only                                                                                                                                                                                                                                                              |
| Startup readiness                 | Refuses to listen while 8 financial dependencies are unverified                                                                                              | `src/production/production-readiness.service.ts:37-46`, `src/main.ts:39`                               | Hard-coded; `scripts/local-dev-api-server.js` **reports** the refusal instead of bypassing it                                                                                                                                                                                   |

### 1.2 The blocker that matters for an _installable_ test app

Every synthetic path is pinned to a **test process on a disposable, socket-only cluster**:

- `simulationAvailable()` (line 53) requires `NODE_ENV === 'test'`;
- `SYNTHETIC` provider readiness requires `NODE_ENV === 'test'`;
- the completion/credential services require a _specific_ DB user, DB name pattern, socket directory,
  marker file and manifest — i.e. a cluster the runner itself created.

A phone running an APK talks to a **hosted** API over the network. A hosted API is by definition not a
`NODE_ENV=test` process and not that socket-only cluster. **So no device can reach the synthetic
registration flow today, no matter how the app is built.** That is the single most important finding in
this section, and it is why the recommendation below is a _new, schema-registered profile_ rather than
"point the app at the existing test path".

Second blocker, same shape: the deterministic Monnify transport is injected as a Nest symbol by a test
harness. `resolveMonnifyTransport` (`src/banking/banking.config.ts:57-80`) refuses an injected transport
unless the deterministic flag is set, and **nothing in the application maps an environment variable onto
that symbol**. So a hosted server can only reach Monnify _sandbox_ (real host, real credentials) — never
the canned transport — until a governed adapter registry is added.

### 1.3 Three switches that are read but not governed

Verified by grep: `PREMBLY_DETERMINISTIC_FIXTURES`, `KYC_ADDRESS_DETERMINISTIC_FIXTURES` and
`BANKING_DETERMINISTIC_PROVIDER_TRANSPORT` are read straight from `process.env` and **do not appear in
`environmentSchema` (`src/config/environment.ts`)**. They are therefore absent from
`docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md` (168 schema-derived keys) and from
`.env.example`. They are correctly refused in production, which is good; but "a switch that changes
where identity answers come from is invisible to the environment inventory" is a governance defect worth
fixing before they are used on anything an installer can reach.

### 1.4 Outcome coverage today vs the four outcomes requested

| Requested outcome | Monnify/Dojah/Prembly on this HEAD                                                                                                                                                                                                                                                                                                             | On unmerged PR #109                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **approved**      | Prembly registry entry with exact `firstName`/`lastName`/`dateOfBirth` → `MATCH`. Synthetic provider hard-codes one identity.                                                                                                                                                                                                                  | plus `{"outcome":"match","matchSubmittedProfile":true}`                                                            |
| **pending**       | No first-class _pending identity_ outcome. The attempt model is `MATCH \| REVIEW \| UNKNOWN` (`src/kyc-verification/kyc.types.ts:19-25`); `REVIEW` is the closest state and is reached by unknown identifier → `data:null` (`prembly-transport.ts:193-196`). Address verification does have real `PENDING` (`address-evidence-source.ts:106`). | same, plus explicit `invalid-input`                                                                                |
| **rejected**      | Only as _downstream_ states: `TierEvidenceStatus.REJECTED` (`src/kyc-verification/kyc-tier-decision.ts:29`), `CustomerKycStatus.REJECTED`. The provider adapter itself only produces `MATCH`/`REVIEW`. A mismatch is expressed by returning _different_ identity attributes, which yields `REVIEW`, not a rejection.                           | `{"outcome":"mismatch"}` — still surfaces as `REVIEW`, but deliberately, and the acceptance test asserts it        |
| **unavailable**   | `PremblyVerificationError('OUTCOME_UNKNOWN')` for transport failure (`prembly-verification.provider.ts`) and `KycFoundationError` mapping; address `FAILED`.                                                                                                                                                                                   | `{"outcome":"provider-unavailable"}` → HTTP 503 → `UNKNOWN` + reconciliation case OPEN, "no invented verification" |

**Verdict:** the vocabulary is `MATCH / REVIEW / UNKNOWN` by design, and it is deliberately narrower than
approved/pending/rejected/unavailable. Mapping the business words onto it is a product decision, not a
code fix — see Decision D-4.

### 1.5 Recommendation: `SANDBOX` test profile (isolated app + API + data)

**Profile shape**

| Concern                   | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process identity          | New `NODE_ENV=sandbox` value **or** `TEST_PROFILE=SANDBOX` — but add it to `environmentSchema` and to `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md` via `node scripts/generate-env-inventory.js`. Never reuse `test`: that word is what unlocks the socket-only disposable DB paths, and those must stay unreachable from a networked process.                                                                                                 |
| Refusal gates (startup)   | Refuse to boot if any of: `NODE_ENV=production`; `BANKING_ENVIRONMENT≠sandbox`; any `*_PRODUCTION_ENABLED=true`; `BANK_TO_WALLET_PRODUCTION_ENABLED=true`; real customer rows present (count > 0); the API host is not the documented sandbox host. Fail closed at boot, not at first request.                                                                                                                                                             |
| Identity                  | Promote the deterministic adapters from `process.env` reads to **schema-registered, governed adapter registries**: `SANDBOX_IDENTITY_REGISTRY_JSON` covering `APPROVED / PENDING / REJECTED / UNAVAILABLE` per `BVN`/`NIN`/`address`, plus the existing Prembly/Dojah shapes for compatibility. Register the registry path in the schema and inventory.                                                                                                    |
| Banking                   | Add a `BANKING_SANDBOX_ADAPTER=monnify-sandbox \| deterministic` switch that is _bound from configuration_ (not a Nest symbol only a harness can supply), refuses production, and reuses `test/support/deterministic-monnify-transport.ts`'s canned envelope. Keep the path allowlist, pinned egress, signature verification (`src/banking/monnify/monnify.webhook.signature.ts`) and the "sandbox has no `monnify-signature` header" exception unchanged. |
| Synthetic identities      | `customers.is_synthetic = true` + a `sandbox_identities` table keyed to the actor, so every synthetic customer is provably synthetic in the data itself, not only by which profile is running. `assertDisposable`'s marker/manifest idea is the pattern to copy: the sandbox profile should carry its own provenance marker.                                                                                                                               |
| Synthetic wallets & money | Mint only through the real governed paths: `POST /customers/me/*` funding request through maker/checker, or `scripts/local-dev-fund-wallet.js` against the sandbox DB. **Never** write balances. Keep `A5_PILOT_EMERGENCY_STOP` and the pilot control (`src/pilot/pilot-control.service.ts:77-85`), `CUSTOMER_SHARED_DAILY_OUTBOUND_*` (`environment.ts:159-160`) and `KYC_TIER_LIMIT_ENFORCEMENT_ENABLED` exactly as production.                          |
| Authorization             | Unchanged. `RuntimeAccessGuard` + `RoutePolicyRegistry` stay authoritative; the public registration route list (`route-policy-registry.ts:60-80`) is _not_ widened. `PUT`/`POST` customer lifecycle stays workforce-only.                                                                                                                                                                                                                                  |
| Data lifetime             | Disposable database, explicit TTL, no production secrets in the profile, and the production readiness gate left intact (report it, do not bypass it).                                                                                                                                                                                                                                                                                                      |

**Explicitly rejected:** any "verification bypass" keyed on the app, the installer, the device, a header,
or a build flag; any code path that can be reached when `NODE_ENV=production`; any reuse of the
socket-only disposable-cluster assertion for a networked host (that would delete the strongest existing
control).

---

## 2. SMS — verified state, and how to bound live sending

### 2.1 What exists on this HEAD (implemented ≠ configured ≠ verified)

| Aspect                              | State                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------- | ------------------------------------------- |
| Pipeline                            | **Implemented.** `NormalizingSmsNotificationProvider` (`src/notification/normalizing-sms-notification-provider.ts`) normalizes to E.164 through the single authoritative `normalizeNigerianPhone` and delegates to `ConfigurableSmsNotificationProvider`.                                                                                                                                                         |
| Providers                           | `console` (dev/test only; rejected in production), `robase` (real adapter, `src/notification/robase-notification-provider.ts` — pinned egress, `Idempotency-Key`, closed error-code allowlist), `managed` (governed DB-encrypted credentials via maker/checker, `src/notification/notification-provider-config.service.ts`).                                                                                      |
| Configured                          | Default `NOTIFICATION_SMS_PROVIDER=console` (`.env.example:214`, `environment.ts:375`). **`robase` is not "configured" by setting an env var**: `ConfigurableSmsNotificationProvider.sendSms` returns `SMS_PROVIDER_NOT_CONFIGURED` unless a governed DB row exists, and `SMS_PROVIDER_DISABLED` if the row is disabled. Production startup refuses `console`.                                                    |
| OTP path                            | Direct, not outbox — deliberately (`notification-security.constants.ts:5-30`): an outbox row would persist the rendered OTP. `customer-registration.service.ts:411-460`.                                                                                                                                                                                                                                          |
| Ordinary-event path                 | Outbox → dispatcher → `notification_deliveries` → leased processor. `notification-dispatcher.service.ts:532+`, `notification-delivery-processor.ts:107-170`.                                                                                                                                                                                                                                                      |
| Lease/retry                         | Unique claim token, durable attempt row, `UNKNOWN` (never auto-resent) after an expired `STARTED` lease, `DEAD` at max attempts, backoff `60s × 2^n` capped 24 h, `SMS_RETRY_MAX_ATTEMPTS=3`, `SMS_RETRY_BASE_DELAY_SECONDS=60` (`environment.ts:406-407`).                                                                                                                                                       |
| Bounded sending **already present** | Per-phone cooldown 60 s, 3/hour/phone, 20/hour/IP, 10/hour verify/phone, 10/hour complete/IP (`src/customer-registration/customer-registration.constants.ts:40-78`); 5-attempt per-challenge cap; 300 s OTP TTL; provider verification/test-send cap `VERIFY_HOURLY_CAP = 10` (`notification-provider-config.service.ts:429`).                                                                                    |
| Bounded sending **absent**          | **No recipient allowlist. No global daily/per-campaign SMS budget.** Verified by grep for `SMS_DAILY                                                                                                                                                                                                                                                                                                              | DAILY_SMS | SMS_BUDGET | ALLOWED_RECIPIENTS` → nothing on this HEAD. |
| Verified functionality              | In-process only. `SENT` is provider acceptance. The repository says so repeatedly — e.g. `docs/ARENA3-SMS-EMAIL-NOTIFICATION-INTEGRATION-REPORT-20261027.md:279` ("not confirmed handset/inbox delivery") and `docs/ARENA1-NOTIFICATION-RELIABILITY-HANDOFF-20261028.md:15`. **No handset-receipt evidence exists anywhere in the repo.** 27 notification test files cover the pipeline; none is device evidence. |

**Nothing was sent during this assessment.**

### 2.2 What PR #109 adds (not on this HEAD) — and is the right shape

`git show origin/pr109:src/notification/normalizing-sms-notification-provider.ts` and
`…:test/sms-recipient-allowlist.unit.spec.ts` show an allowlist that is exactly what this brief asks for:

- `NOTIFICATION_SMS_ALLOWED_RECIPIENTS` — comma-separated, normalized to `+234…`, held as a `Set`;
- non-allowlisted destination → `{ success:false, error:'SMS_RECIPIENT_NOT_ALLOWLISTED', failureDisposition:'PERMANENT' }` and **the delegate is never called**;
- malformed entry → `SMS_RECIPIENT_ALLOWLIST_INVALID` (fail closed, never "ignore the bad one");
- schema entry + refinement on that branch (`environment.ts:389`, `612-621`) so it is validated and inventoried;
- three unit tests, including "no delegate call for a rejected recipient".

### 2.3 How to bound live SMS to approved testers (recommended design)

1. **Adopt the allowlist** (PR #109 or equivalent) into `main`-line code, and make it **in the Zod
   schema**, in `.env.example`, and in the generated environment inventory. An allowlist that is not in
   the schema is a bypass waiting to be forgotten.
2. **Default-closed for external providers.** If `NOTIFICATION_SMS_PROVIDER ∈ {robase, managed}` and the
   allowlist is empty/unset → refuse to start (or refuse every send with a distinct code). Today an empty
   allowlist means "no restriction", which is the wrong default for a test environment.
3. **Require it in the safe local launcher too.** `scripts/local-preflight.cjs:30-45` already pins
   `NOTIFICATION_SMS_PROVIDER=console`, `A5_PILOT_EMERGENCY_STOP=true` and the synthetic-data
   attestation; add "external provider ⇒ non-empty allowlist" there, so the guard exists in the launcher
   _and_ the provider, independently.
4. **Add the missing global bound**: a durable per-day counter (e.g. `SMS_DAILY_SEND_CAP`, checked in the
   provider boundary _before_ the delegate call, incremented only on a send attempt). The per-phone and
   per-IP token buckets bound one victim and one attacker; they do not bound **the bill**.
5. **Refuse the allowlist in production.** If `NODE_ENV=production` and the allowlist is non-empty →
   startup failure. Otherwise the allowlist silently becomes a production feature nobody reviewed.
6. **Keep the OTP path's existing controls untouched** (TTL, cooldown, attempt caps, security-event
   opt-out bypass, direct-not-outbox delivery). The allowlist must sit _in front of_ them, never replace
   them.
7. **Evidence discipline**: a tester's "I got the SMS" is handset evidence; provider `SENT` is not.
   Record them as separate facts, exactly as `docs/arena-21-customer-notifications-design.md` requires.

---

## 3. Push notifications — the substantive finding

**Headline (revised after the repository-wide sweep in §7): push is not implemented in any layer of
this product, on any branch, pull request, tag or commit that exists in the repository — but it is
absent _by a recorded V1 scope decision_, not by oversight, and a large amount of the surrounding
machinery is already built and reusable. See §7 for what was searched, the owning decision, the
reusable assets and the blueprint the repo already contains. Everything in §3 describes the
inspected integration HEAD and remains accurate for it.**

Implemented ✅ / Configured 🟡 / Verified ❌ — per the brief's separation.

### 3.1 Permissions and device-token registration

| Item                                | State                                                                                                                                                                                                                                                                                 | Evidence                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `expo-notifications`, `expo-device` | **Not a dependency** in either app                                                                                                                                                                                                                                                    | `grep -c expo-notifications apps/*/package.json apps/*/package-lock.json` → `0`                                                                                                                         |
| Permission request code             | **Absent** — no `requestPermissionsAsync`, no `Notifications.*` import anywhere                                                                                                                                                                                                       | grep of `apps/**` → no hits                                                                                                                                                                             |
| Token registration endpoint         | **Absent** — no `devices`, `device-tokens` or `push-tokens` controller                                                                                                                                                                                                                | only `trusted-devices` exists, and it is authentication-trust, not push: `src/customer-authentication/trusted-device.entity.ts` (`device_fingerprint_hash`, status `PENDING/TRUSTED/SUSPENDED/REVOKED`) |
| Token storage                       | **Absent** — no table, entity or migration. The only push-shaped column is a _preference_: `customer_preferences.notification_push_enabled BOOLEAN NOT NULL DEFAULT TRUE` (`src/migrations/1785753600014-CreateCustomerPreferences.ts:15`)                                            | nothing reads it except the resolver                                                                                                                                                                    |
| Token rotation/refresh              | **Absent** (no token exists)                                                                                                                                                                                                                                                          | —                                                                                                                                                                                                       |
| Opt-in UI                           | **Absent**. The DTO accepts `push?: boolean` (`src/customer-preference/dto/notification-preference.dto.ts:20-22`) and `/customers/:id/preferences` is CUSTOMER-SELF (`route-policy-registry.ts:964-990`), but **no screen in either app reads or writes it** (grep `notification_push | push_enabled`in`apps/` → 0)                                                                                                                                                                             | —   |

### 3.2 Expo / FCM / APNs configuration

| Item                                                                     | State                                                                                                                                                                                                                                                         | Evidence                                                                                  |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `plugins` in `app.json`                                                  | **Absent** (`apps/customer-mobile/app.json` is 28 lines: name, slug, version, orientation, splash, ios, android, icon)                                                                                                                                        | file inspection                                                                           |
| `notification` / `android.googleServicesFile` / `ios.googleServicesFile` | **Absent**                                                                                                                                                                                                                                                    | file inspection                                                                           |
| `extra.eas.projectId` (EAS project link)                                 | **Absent**                                                                                                                                                                                                                                                    | file inspection                                                                           |
| `google-services.json` / `GoogleService-Info.plist`                      | **Absent**                                                                                                                                                                                                                                                    | `ls apps/customer-mobile`                                                                 |
| APNs key / `aps-environment` entitlement                                 | **Absent**                                                                                                                                                                                                                                                    | grep                                                                                      |
| `eas.json`                                                               | Present but **placeholder**: `"EXPO_PUBLIC_API_URL": "https://REPLACE_WITH_STAGING_API_URL.example.invalid"` (`apps/customer-mobile/eas.json:16`), and a `development` profile with `developmentClient: true` while **`expo-dev-client` is not a dependency** | file inspection                                                                           |
| `expo` / RN versions                                                     | `expo ~52.0.7`, `react-native 0.76.2`, `jest-expo ~52.0.0`                                                                                                                                                                                                    | `apps/customer-mobile/package.json`                                                       |
| Package identifiers                                                      | `ng.monienaija.customer` (iOS + Android), `versionCode 1`, `buildNumber "1"`                                                                                                                                                                                  | `app.json`; permanence asserted in `src/mobile/mobile-release-readiness.service.ts:78-83` |
| Build toolchain                                                          | **Never run here.** `notPerformed` explicitly lists: no native build, no signing, no store submission, no install on device/emulator, no OTA, no store review (`mobile-release-readiness.service.ts:315-322`)                                                 | —                                                                                         |
| CI                                                                       | `customer-mobile` job runs `npm ci`, `npm run ts:check`, `npm test` (`.github/workflows/ci.yml:318-333`). **No EAS build job.**                                                                                                                               | —                                                                                         |

### 3.3 Event triggers, queues, workers, retries

This is the half that _is_ mature — for SMS and EMAIL, not for PUSH.

| Stage                                                      | State                                                                                                                                       | Evidence                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event → intent                                             | **SMS intents only** (+ a separate EMAIL append). PUSH is a documentation row with `possible: false`                                        | `src/notification/notification-event-map.ts:33+` (SMS), `:601-611` (PUSH "dependency")                                                                                                                                                                                      |
| Channel resolution                                         | **`PUSH` returns `PUSH_TOKEN_DEPENDENCY_MISSING` unconditionally** after honouring the preference                                           | `src/notification/notification-channel-resolver.service.ts:45-54`                                                                                                                                                                                                           |
| Outbox consumer                                            | Implemented, leased, receipted; security-critical events quarantined `SECURITY_DIRECT_ONLY`                                                 | `notification-dispatcher.service.ts:532-576`                                                                                                                                                                                                                                |
| Delivery rows                                              | Unique `(event_key, recipient_id, channel)`; `status ∈ PENDING/SENT/FAILED/SKIPPED` later widened operationally; `channel ∈ SMS/PUSH/EMAIL` | `src/migrations/1785753600065-CreateNotificationDeliveries.ts:37-46`, `…0097:21`                                                                                                                                                                                            |
| Processor                                                  | Lease token, durable attempt, `UNKNOWN` on expired-`STARTED`, `DEAD` at cap, exponential backoff                                            | `notification-delivery-processor.ts:107-170`                                                                                                                                                                                                                                |
| Worker                                                     | Interval-driven, re-entrancy-guarded, supervised, batch + poll configurable                                                                 | `notification-worker.service.ts:69-140`                                                                                                                                                                                                                                     |
| **Can PUSH be configured at all?**                         | **No.** `notification_event_configurations.channel` and `notification_templates.channel` CHECK constraints allow **only `SMS` and `EMAIL`** | `src/migrations/1785753600098-CreateNotificationTemplateRegistry.ts:13,27`                                                                                                                                                                                                  |
| **What would happen if a PUSH row reached the processor?** | `provider = row.channel === 'EMAIL' ? emailProvider : smsProvider` → a PUSH row would be handed to the **SMS** provider                     | `notification-delivery-processor.ts:319-320` (latent; unreachable today only because the resolver suppresses PUSH first, `:306-317`, and `RobaseNotificationProvider.send` refuses non-SMS with `ROBASE_UNSUPPORTED_CHANNEL:PUSH`, `robase-notification-provider.ts:82-86`) |
| Admin projections                                          | `push: { available: false }` hard-coded                                                                                                     | `src/admin/notification-operations.service.ts:715-728`, `src/admin/admin-notification-provider.controller.ts:127-142`                                                                                                                                                       |
| Staff-composed message                                     | `push` reported as "Unavailable: customer device registration and a push provider are not implemented."                                     | `src/notification/staff-customer-notification.service.ts:124-127`                                                                                                                                                                                                           |
| In-app inbox API                                           | **Implemented and tested** (`GET /customers/me/notifications`, CUSTOMER-SELF, excludes `SKIPPED`, maps status to `AVAILABLE`)               | `notification-inbox.controller.ts:16`, `notification-inbox.service.ts:78-101` + 1,105-line integration spec                                                                                                                                                                 |
| In-app inbox **client**                                    | **Absent.** Zero references in `apps/customer-mobile`                                                                                       | grep; independently recorded in `docs/V1/V1-CUSTOMER-03-GAP-AUDIT-01.md:174,221`                                                                                                                                                                                            |

### 3.4 Token refresh and logout / account-switch cleanup

**Absent, because no token exists.** The existing logout is worth reading before push is added:
`apps/customer-mobile/src/store/auth-store.ts:185-223` clears `auth_session_token`,
`auth_customer_id`, `auth_session_data`, and **deliberately does not** clear
`pending_wallet_transfer_intent:<customerId>` (documented in-place: clearing it would let a re-login
re-submit an ambiguous transfer with a fresh idempotency key). When push arrives:

- revocation must be **server-side and per `(device, customer)`**, not "wipe all local keys on logout";
- an account switch on one handset must revoke the previous customer's binding for that device, and must
  never deliver the previous customer's notification to the next one — the same class of bug the
  pending-transfer comment is protecting against;
- the device-token record must be scoped like `pending_wallet_transfer_intent` (customer-scoped) so two
  customers on one device cannot collide.

### 3.5 Foreground / background / terminated handling

**Absent.** No `setNotificationHandler`, no `addNotificationResponseReceivedListener`, no
`useLastNotificationResponse`, no `expo-notifications` background task. Navigation is a single native
stack (`apps/customer-mobile/src/navigation/AppNavigator.tsx`, route keys in `…/navigation/types.ts`) with
**no notification route**, and there is no notification/inbox screen to navigate to.

### 3.6 Notification navigation and sensitive-content protection

| Concern                          | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deep-link → route mapping        | Absent. Routes that _would_ be targets exist (`TransactionDetail`, `TransferStatus`, `SupportTicketDetail`), so the mapping is addable without new screens for those three.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Sensitive content in the payload | The backend already protects the hard cases: OTP bodies never enter the outbox (`notification-security.constants.ts:5-30`), security-critical events are quarantined from the dispatcher (`SECURITY_DIRECT_ONLY`, `notification-dispatcher.service.ts:555-557`), payloads are redacted per event (`redactPayload`, `notification-dispatcher.service.ts:214`), and the inbox hides `SKIPPED`. **Push must inherit these rules**: never put an OTP, PIN, full account/NIN/BVN or a full balance in a push body or title, because push payloads land on a lock screen and in a third-party push service. |
| Lock-screen visibility           | Not implemented (nothing to configure). Android channel importance and iOS `interruptionLevel`/`content-available` are the controls to set deliberately, with a generic body + deep link as the default.                                                                                                                                                                                                                                                                                                                                                                                              |
| Provider-reference hygiene       | Robust for SMS/EMAIL (`SAFE_PROVIDER_REF_PATTERN`, `pvr1:<vendor>:<hmac>`; `provider-security.ts`). A push vendor id must go through the same helper — raw FCM/Expo message ids must never be persisted or logged.                                                                                                                                                                                                                                                                                                                                                                                    |

### 3.7 Existing tests and actual device-delivery evidence

- **27 notification test files** exist (unit, integration, isolated-pg), including
  `test/notification-reliability.integration.spec.ts`, `test/notification-receipts.integration.spec.ts`,
  `test/v1-005-notification-delivery.integration.spec.ts`,
  `test/v1-006-customer-notification-inbox.integration.spec.ts`,
  `test/robase-notification-provider.unit.spec.ts`.
- **Two of them assert push is unavailable**: `test/v1-005-…:661`
  (`expect(pushRes.reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING')`) and
  `test/v1-006-…:733` (a row inserted as `'PUSH','SKIPPED:PUSH_TOKEN_DEPENDENCY_MISSING'`).
  Implementing push therefore **requires changing tests that encode the current (correct) behaviour** —
  a planned, reviewed change, not a surprise failure.
- **Zero mobile tests reference notifications.**
- **Zero device-delivery evidence** of any kind — push or SMS — exists in the repository. The only
  device-related artifacts are runbooks that state the omission
  (e.g. `docs/V1/V1-AGENT-MOBILE-15-STAGING-DEVICE-UAT.md`, `docs/V1/V1-AGENT-MOBILE-16-STAGING-DEPLOYMENT-UAT.md`
  and `mobile-release-readiness.service.ts:315-322`).

### 3.8 One informational defect noticed

`NotificationReceiptService` is listed twice in the same `providers` array
(`src/notification/notification.module.ts:52` and `:70`). Nest collapses it by token, so behaviour is
unchanged; it is dead duplication that will confuse the next reader of that module when push work lands.

---

## 4. Plan

### 4.1 Workstreams, gaps and exact files

**W1 — Sandbox/test profile (prerequisite for everything an installer can reach).**

| Gap                                                                               | Files                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No schema-registered sandbox profile                                              | `src/config/environment.ts` (add profile + refinements), `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md` (regenerate via `scripts/generate-env-inventory.js`), `.env.example`                                                                             |
| Deterministic identity adapters are env-read, ungoverned, and `MATCH/REVIEW`-only | `src/identity-verification/prembly-transport.ts`, `src/kyc-verification/address-evidence-source.ts`, new `SANDBOX_IDENTITY_REGISTRY_JSON` handling, `src/kyc-verification/kyc-tier.module.ts:115-137`                                                               |
| Deterministic banking transport unreachable by a networked process                | `src/banking/banking.config.ts:57-145`, `src/banking/banking.module.ts:85-300`; move the canned envelope out of `test/support/` into a non-test module so it is not test-only code                                                                                  |
| Synthetic registration/credentials pinned to a disposable socket-only cluster     | `src/kyc-verification/kyc-registration-completion.service.ts:48-115`, `kyc-registration-session.service.ts:45-54`, `kyc-synthetic-credentials.service.ts` — **do not loosen these**; instead add a _separate_, equally strict provenance check for the sandbox host |
| Money minting                                                                     | `scripts/local-dev-fund-wallet.js` pattern (`LedgerService.postJournal`), `test/support/governed-financial-fixture.ts`                                                                                                                                              |
| Refusal gates + runbook                                                           | new boot guard beside `src/production/production-readiness.service.ts`; `docs/ARENA22-…` runbook section                                                                                                                                                            |

**W2 — SMS restriction (small, high value).**

Adopt the allowlist from PR #109 (or re-implement identically): `src/notification/normalizing-sms-notification-provider.ts`,
`src/config/environment.ts` (+refinement), `.env.example`, `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md`,
`scripts/local-preflight.cjs`, plus the new `SMS_DAILY_SEND_CAP` counter in the provider boundary and a
migration if the counter is durable. Tests: adopt `test/sms-recipient-allowlist.unit.spec.ts` and add
"empty allowlist + external provider ⇒ refuse", "allowlist present + `NODE_ENV=production` ⇒ refuse",
"daily cap reached ⇒ delegate never called".

**W3 — Push, backend.**

| Gap                                     | Files                                                                                                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Device-token model                      | new entity + migration (customer_id, device_id, platform, token hash/cipher, app version, status, last_seen, revoked_at, `UNIQUE(device_id, customer_id) WHERE revoked_at IS NULL`)                                                  |
| Registration / refresh / revocation API | new controller under `customers/me/` (CUSTOMER-SELF, matching `customers/me/*` policy at `route-policy-registry.ts:987`)                                                                                                             |
| Channel vocabulary                      | `src/migrations/1785753600098-…` follow-up migration to allow `PUSH` in `notification_event_configurations` + `notification_templates`, plus a seed (mirror `notification-defaults-v1/v2/v3.ts`)                                     |
| Resolver                                | `src/notification/notification-channel-resolver.service.ts:45-54` — replace the hard-coded `PUSH_TOKEN_DEPENDENCY_MISSING` with real token lookup + preference + `REVOKED` handling                                                  |
| Provider adapter                        | new `src/notification/<vendor>-push-notification-provider.ts` following `robase-notification-provider.ts` (pinned egress, closed error allowlist, `pvr1:` ref, never throws into finance) + `provider-security.ts` allowlist entries |
| Processor routing                       | `src/notification/notification-delivery-processor.ts:319-320` — route by channel explicitly; **this is a correctness fix even if push is never enabled**                                                                             |
| Event map                               | `src/notification/notification-event-map.ts:601-611` — replace the "dependency" documentation row with real intents                                                                                                                  |
| Admin projections                       | `src/admin/notification-operations.service.ts:715-728`, `src/admin/admin-notification-provider.controller.ts:127-142`                                                                                                                |
| Worker/retries                          | Reuse `notification-delivery-processor.ts` unchanged (leases, `UNKNOWN`, `DEAD`, backoff) — push must not invent a second retry model                                                                                                |
| Sensitive content                       | sanitizers beside `src/notification/provider-security.ts`; quarantine push for security-critical events exactly as SMS                                                                                                               |

**W4 — Push, mobile.**

| Gap                              | Files                                                                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependencies                     | `apps/customer-mobile/package.json` (`expo-notifications`, `expo-device`, `expo-constants`)                                                                 |
| Expo config                      | `apps/customer-mobile/app.json` (`plugins`, `extra.eas.projectId`, Android notification icon/colour), `eas.json` (real API host per profile)                |
| Permission + registration        | new `src/services/push-registration.ts`, wired from `App.tsx` / `auth-store.ts` after session accept                                                        |
| Token lifecycle                  | `src/store/auth-store.ts:185-223` (revoke on logout and on account switch) + server call                                                                    |
| Foreground/background/terminated | `setNotificationHandler`, `getLastNotificationResponse` on cold start, response listener in `App.tsx`                                                       |
| Navigation                       | `src/navigation/types.ts` + `AppNavigator.tsx` (deep-link map to `TransactionDetail`, `TransferStatus`, `SupportTicketDetail`, a new `Notifications` route) |
| Inbox screen                     | new screen consuming the already-working `GET /customers/me/notifications`                                                                                  |
| Preference toggle                | `ProfileScreen.tsx` → `PATCH /customers/:id/preferences` (`push`)                                                                                           |

**W5 — Android test build (external dependencies).**

Requires, none of which exist in this repository or sandbox: an Expo account + EAS project (`projectId`),
a Firebase project + `google-services.json` (Android push), an APNs key (iOS), an Android keystore
(`eas credentials`), and either Google Play Console internal-testing access or an APK sideload path. Note
`sms-v1-01`-style strictness applies: no credential may be requested or pasted into chat; they belong in
the CI/secret store, and `.env` values are supplied by the owner.

Suggested steps (to be executed by the owner/engineer with those accounts, not here):

1. Create the EAS project, set `extra.eas.projectId`, keep a **separate Android package id** for the test
   app (see D-2) so `ng.monienaija.customer` is never re-listed.
2. `npx eas-cli@latest init` → commit the resulting `projectId` (no secret).
3. Add `google-services.json` (git-ignored, injected at build time) and create the FCM credential in
   EAS credentials.
4. `eas build --platform android --profile preview` (`buildType: "apk"`, `distribution: "internal"`) with
   the sandbox API host pinned in the profile — **never an `example.invalid` placeholder**.
5. Distribute via the internal-testing track or the APK link; record `versionCode`, build id, and the API
   host the build was compiled against.
6. Run the device matrix: installed-and-foreground, backgrounded, force-stopped (terminated), and
   cold start after tapping the notification.

### 4.2 External dependencies and required configuration

| Dependency                                                                                    | Needed for                                                               | Owner               | Notes                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosted test API with TLS + DNS                                                                | anything installable                                                     | Platform            | Cannot be `127.0.0.1`; `local-dev-api-server.js` binds loopback by design and loads the egress guard                                                                                                                                                      |
| Expo account / EAS project                                                                    | test build                                                               | Mobile owner        | `eas.json` currently placeholder                                                                                                                                                                                                                          |
| Firebase project + `google-services.json`                                                     | Android push                                                             | Mobile owner        | Must be a _test_ Firebase project if the production one is not yet approved                                                                                                                                                                               |
| APNs key + Apple developer account                                                            | iOS push                                                                 | Mobile owner        | Blocked on paid Apple account                                                                                                                                                                                                                             |
| Android keystore + Play internal testing (or APK host)                                        | installable artifact                                                     | Mobile owner        |                                                                                                                                                                                                                                                           |
| Prembly sandbox credentials + encryption keyring (`KYC_PROVIDER_ENCRYPTION_KEYRING_JSON`)     | real sandbox identity (optional if deterministic registry is accepted)   | Compliance/Platform | Gates: `PREMBLY_SANDBOX_CALLS_ENABLED`, `KYC_PROVIDER_CONTRACTS_REVIEWED`, `KYC_PROVIDER_LIVE_CALLS_ENABLED`, `KYC_OWNERSHIP_KEY_BASE64`/`_VERSION`, `KYC_VERIFICATION_POLICY_JSON`, `KYC_CONSENT_NOTICE_VERSION`/`_TEXT`, `KYC_CONSENT_VALIDITY_SECONDS` |
| Monnify sandbox credentials + contract code + disbursement source                             | real sandbox banking (optional if canned transport is bound from config) | Finance/Platform    | `BANKING_ENABLED`, `BANKING_ENVIRONMENT=sandbox`, `BANKING_MONNIFY_*`; production flags must stay `false`                                                                                                                                                 |
| Robase account + budget + governed DB provider row                                            | live SMS to testers                                                      | Ops + Finance       | Env var alone is **not** enablement (`ConfigurableSmsNotificationProvider`)                                                                                                                                                                               |
| Named tester phone numbers (E.164)                                                            | allowlist                                                                | Owner               | Never in chat; into the secret store                                                                                                                                                                                                                      |
| `NOTIFICATION_PROVIDER_ENCRYPTION_KEYRING_JSON`, `NOTIFICATION_PROVIDER_BINDING_KEYRING_JSON` | managed provider credentials                                             | Platform            | Independent, 32-byte, per version                                                                                                                                                                                                                         |

### 4.3 Regression tests to add or amend

**Backend**

1. Sandbox profile: refuses boot when `NODE_ENV=production`, when `BANKING_ENVIRONMENT≠sandbox`, when any
   `*_PRODUCTION_ENABLED` is true, or when real customer rows exist.
2. Sandbox identity registry yields all four business outcomes for BVN and NIN, and each maps to the
   _documented_ governed state (`MATCH`/`REVIEW`/`UNKNOWN`) with an audit row and no invented evidence.
3. Sandbox profile cannot be selected by a request header, query parameter, device or build flag.
4. SMS: allowlist allow/deny/malformed; empty allowlist + external provider ⇒ refuse; allowlist +
   `NODE_ENV=production` ⇒ refuse; daily cap ⇒ no delegate call; and the existing per-phone/per-IP limits
   still fire independently.
5. Push: `POST` registration is CUSTOMER-SELF only (401/403 for workforce, agent, other customer);
   token for customer A never delivers to customer B; revocation on logout stops delivery immediately;
   account switch revokes the prior binding.
6. Push: resolver returns `PUSH_OPT_OUT` / `PUSH_PREFERENCE_UNAVAILABLE` before any token lookup
   (order must match SMS); revoked/expired token ⇒ `SKIPPED` with a closed-set reason code.
7. Push: processor routes by channel (kills the `PUSH→smsProvider` mis-route); expired `STARTED` lease ⇒
   `UNKNOWN`, never auto-resent; cap ⇒ `DEAD`; provider throw never reaches finance.
8. Push: security-critical events are quarantined (`SECURITY_DIRECT_ONLY`) and no OTP/PIN ever appears in
   a push payload (assert on the sanitizer, not on prose).
9. Migrations: `channel='PUSH'` accepted in the registry tables after the follow-up migration, and the old
   CHECK constraints still reject nonsense values.
10. **Amend** `test/v1-005-…:661` and `test/v1-006-…:733` — they currently assert push is unavailable.

**Mobile**

11. Permission denied ⇒ no registration call, and the app remains fully usable.
12. Token registration retries on transient failure and never blocks login.
13. Deep link from a terminated state opens the intended route with a valid session; an expired session
    re-authenticates and then lands on the route (or a safe default).
14. Notification with an unknown/invalid target degrades to Home — never a crash.
15. Logout removes the token locally **and** calls the revocation endpoint (best-effort, like the existing
    logout).

**Evidence**

16. Device matrix (foreground / background / terminated / cold-start-from-tap) on at least two Android
    versions, with screenshots and the exact build id + API host recorded. This is the only thing that
    converts "implemented" into "verified".

### 4.4 Delivery estimate (engineering effort, one senior engineer, existing codebase familiarity)

| Phase     | Scope                                                                                                                                | Effort                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| P0        | Revision reconciliation: unshallow, adopt/annex PR #109's allowlist + fixtures, close the surviving drafts that touch the same files | 1–2 days                                                              |
| P1        | Sandbox profile (W1) + SMS bounds (W2) + runbook + env inventory                                                                     | 5–7 days                                                              |
| P2        | Push backend (W3)                                                                                                                    | 6–9 days                                                              |
| P3        | Push mobile + inbox screen (W4)                                                                                                      | 5–8 days                                                              |
| P4        | Test build + credentials + device matrix (W5)                                                                                        | 2–4 days effort, **2–4 weeks elapsed** (Play/Firebase/APNs lead time) |
| P5        | Verification pack, amendments to the two push-absent tests, regression run                                                           | 2–3 days                                                              |
| **Total** |                                                                                                                                      | **~21–33 engineering days; 5–7 calendar weeks**                       |

Assumptions, stated so the estimate can be argued with:

- one senior engineer, full-time, already familiar with this codebase;
- deterministic identity/banking adapters are accepted instead of live sandbox credentials (if real
  Prembly/Monnify sandbox credentials and approvals are required, add 3–5 days of contract work and an
  external approval wait);
- Expo Push Service is **not** used (see D-1) — if it is, subtract ~2 days of FCM server work and add an
  EAS/third-party dependency;
- no redesign of the notification pipeline (it is reused as-is, which is why P2 is days and not weeks);
- the device matrix is executed by someone with the handsets; the estimate covers the engineer's work.

A useful split if the owner wants value sooner: **P0+P1 alone (≈6–9 days)** delivers an installable app
against a sandbox API with bounded, allowlisted SMS and four-outcome identity — without push. That is the
minimum that unblocks testing while Monnify and Dojah onboarding is unfinished.

---

## 5. Recommended next action, owner, decisions

**Recommended next action.** Approve a _two-slice_ delivery rather than one: (1) the sandbox profile plus
SMS restriction (P0+P1), which is independent of push and of Monnify/Dojah onboarding; then (2) push, as
its own change set, because it is a genuine new feature across three layers (DB, backend, mobile
lifecycle) and must not be smuggled into the test-app build. Before either starts, reconcile the revision:
fetch unshallow, then decide the fate of PR #109 — its allowlist and four-outcome registry are exactly
what was asked for, and they are not on `aa6e706`.

**Owner.** Owner of this brief (product/engineering lead) for the plan; Platform/Backend for P1+P2; Mobile
for P3+P4; Security/Compliance for the refusal gates and the sensitive-content rules; Ops/Finance for the
Robase account, budget and the governed provider row. No single team can close this alone — the external
credential chain (EAS, Firebase, APNs, Play) is the critical path, not the code.

**Decisions required**

| #       | Decision                                                                                                                           | Recommendation                                                                                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D-1** | Push transport: **Expo Push Service** vs **direct FCM/APNs**                                                                       | Direct FCM HTTP v1 + APNs, so payloads do not transit a third party and the pinned-egress/closed-error-code culture is preserved. Revisit if EAS credentials become burdensome.                   |
| **D-2** | Test app identity: **reuse `ng.monienaija.customer`** or a **separate package id** (e.g. `ng.monienaija.customer.test`)            | Separate id and separate EAS project. `mobile-release-readiness.service.ts:78-83` records that the shipping identifiers are permanent after first submission; a test build must never touch them. |
| **D-3** | Hosted test API: which host/TLS, and is the outbound egress guard relaxed there?                                                   | A dedicated sandbox host, TLS, no production network path, guard left enabled with an explicit allowlist for `sandbox.monnify.com` / `sandbox.dojah.io` only.                                     |
| **D-4** | Business vocabulary: map **approved/pending/rejected/unavailable** onto `MATCH/REVIEW/UNKNOWN`, or extend the domain model?        | Map in the _presentation_ layer only. Do not widen `AttemptOutcome` — the existing narrowness is a deliberate control against inventing verification evidence.                                    |
| **D-5** | Is PR #109 authorised for adoption into this line (allowlist + four-outcome fixtures), given it is a DRAFT marked "keep unmerged"? | Adopt the two mechanisms as a small, reviewed change on a normal branch, with its three allowlist tests. Do not merge the whole draft.                                                            |
| **D-6** | Real sandbox credentials (Prembly/Monnify) or deterministic adapters only, for the test app?                                       | Deterministic first (unblocks P1 in days, no external wait); real sandbox credentials as a separate, approved follow-up with the release gates intact.                                            |
| **D-7** | Who owns EAS / Firebase / APNs / Play accounts and the tester list?                                                                | Named owner + a secret-store location, agreed before P4 starts — this is the long-lead item.                                                                                                      |

**Not done, and not claimed:** no code edited, no dependencies installed, no test suite executed, no build
produced, no SMS or push sent, nothing pushed/merged/deployed, no production data touched, no secret read
or requested.

---

## 6. Reference URLs

Plaintext, complete; labels on their own lines.

```
Repository
https://github.com/shyne240/monienaija
```

```
Arena 19 — governed staging self-registration (contains the SMS allowlist and four-outcome fixtures discussed above)
https://github.com/shyne240/monienaija/pull/109
```

```
Customer Mobile — surface insufficient-funds rejections (newest mobile source, open)
https://github.com/shyne240/monienaija/pull/113
```

```
Customer Mobile first visual slice (open draft)
https://github.com/shyne240/monienaija/pull/101
```

```
Customer transaction history search and receipts (open)
https://github.com/shyne240/monienaija/pull/106
```

---

## 7. Repository-wide push sweep — "has this work already started somewhere?"

The owner's recollection was that push work had begun. That recollection was checked against every
place work could hide, rather than only against the integration HEAD. Conclusion first:

> **No push code, configuration, schema, test or design document beyond a plan exists anywhere in the
> repository's 108 pull requests, 20 tags, 136 remote branches, full 2,073-commit history, reflog,
> stash list or `git fsck` lost-and-found. The absence is a ratified V1 deferral with a written
> blueprint, not lost work.** The owner's recollection is best explained by memory of _that blueprint
> plus the working SMS substrate it was written against_ — those are real and substantial; the code
> is not.

### 7.1 What was searched, and how

| Surface                                                     | Method                                                                                                                                                                                                          | Result                                                                                                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Working tree + history                                      | `git grep` and `git log --all -S` for `expo-notifications`, `getExpoPushToken`, `getDevicePushToken`, `PushNotificationProvider`, `aps-environment`, `fcm.googleapis`, `api.push.apple`, `device_registrations` | **0 hits** in code, over the whole history                                                                     |
| All 136 remote branch tips (+5 stale local `origin/*` refs) | per-ref `git grep` with a narrow pattern set (`-I` to skip binaries)                                                                                                                                            | no tip exceeds HEAD's 7 benign hits (`git push` prose, `Array.push`)                                           |
| All 108 PR heads (open, merged, closed)                     | fetched `refs/pull/*/head`, same per-ref sweep                                                                                                                                                                  | no hits above baseline                                                                                         |
| 20 tags                                                     | `git show <tag>:apps/*/mobile/package.json \| grep expo-notifications`                                                                                                                                          | no match                                                                                                       |
| Mobile dependencies, every ref                              | `expo-notifications` in `apps/{customer,agent}-mobile/package.json`                                                                                                                                             | **no match on any ref**                                                                                        |
| Files ever added                                            | `git log --all --diff-filter=A --name-only \| grep -iE "push\|fcm\|apns\|firebase\|google-services"`                                                                                                            | **empty** — no such file was ever committed                                                                    |
| Migrations, every ref                                       | `git ls-tree -r <ref> -- src/migrations \| grep -iE "push\|device\|token\|notif"`                                                                                                                               | only the 10 existing notification/SMS migrations; **no device-token migration**                                |
| Mobile UI, every ref                                        | `git ls-tree -r <ref> -- apps/ \| grep -iE "Notification\|Inbox"`                                                                                                                                               | admin-web notification screens only; **no mobile inbox or notification screen on any branch**                  |
| PR titles/bodies                                            | `gh pr list --state all` (108) + `gh search prs`                                                                                                                                                                | notification PRs are #111, #109, #37, #30, #15, #11, #8, #2 — SMS, email, in-app inbox, admin diagnostics only |
| Local-only state                                            | `git stash list`, `git worktree list`, `git reflog`, `git fsck --lost-found`                                                                                                                                    | no stashes; one worktree (this one); the single dangling blob is this document itself                          |
| Other checkouts on the sandbox                              | scan of `/home/user`, `/tmp`                                                                                                                                                                                    | no second clone, no preserved worktree, no stray patch containing push code                                    |

`origin/main` is an older, diverged lineage (`39a9e504`); the newest merged state is this HEAD, so the
sweep is not missing a newer trunk. The one surface that could not be interrogated is GitHub's own
code search (`gh search code` is unavailable for this repo in this environment); it was replaced by
the local per-ref scans above, which cover every object the repository contains.

### 7.2 Why it is absent — the recorded decision (this is the owning trail)

| Document                                                       | Line         | Ruling                                                                                                                                                                                   |
| -------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/V1/V1-SCOPE-CHALLENGE-01.md`                             | `:43`        | "Push notifications / device tokens" listed **DEFER TO V2**, with the evidence chain in `:53-62` and the summary at `:195`                                                               |
| `docs/V1/V1-AGENT-MOBILE-17-RELEASE-INFRASTRUCTURE-HANDOFF.md` | `:277`       | push is "OUTSIDE V1 ACCEPTANCE CRITERIA"                                                                                                                                                 |
| `docs/archive/v1-implementation/V1-005-VERIFICATION-REPORT.md` | `:112`       | the team explicitly **refused to invent** the schema — "DO NOT invent arbitrary push-token schema"                                                                                       |
| `docs/archive/v1-implementation/V1-008-DEPENDENCY-RE-AUDIT.md` | `:460`       | "not a V1 code blocker"                                                                                                                                                                  |
| `docs/V1/A23-CUSTOMER-APP-CONTRACT.md`                         | `:32`        | records `push_tokens` as a _read surface that does not exist_                                                                                                                            |
| `docs/arena-21-customer-notifications-design.md`               | `:8, 37, 78` | Arena 21 (the owning design chat) records "Phone push — Unavailable — Customer Mobile has no device registration or push provider"; the resolver returns `PUSH_TOKEN_DEPENDENCY_MISSING` |

So the correct statement is **"absent repository-wide by documented V2 deferral"**, not "nobody got to
it". No Arena/chat owns an implementation, because none was ever started: every commit in the
repository is authored by `shyne240`, and no branch, PR or doc names a push work stream.

Classification of the workstream, per the brief's scale:

| Plan                       | Scaffolding                                                                              | Partial | Integrated | Verified device delivery |
| -------------------------- | ---------------------------------------------------------------------------------------- | ------- | ---------- | ------------------------ |
| **Yes** — `V1-008:243-250` | **Yes** — preference flag, `PUSH` channel enum, resolver branch, delivery-table contract | **No**  | **No**     | **No**                   |

### 7.3 What is genuinely reusable (do not rebuild any of this)

- **Transport pipeline** already handles any channel: outbox row → dispatcher → channel resolver →
  provider adapter → `notification_deliveries` row, driven by `notification-delivery-processor.ts`.
- **Delivery contract**: `notification_deliveries` enforces per-recipient/per-channel uniqueness and
  the `SENT / FAILED / SKIPPED / UNKNOWN / DEAD` lifecycle, with lease, attempt-count and backoff in
  `notification-worker.service.ts` (worker defaults **OFF**).
- **Event catalogue**: 13-entry `notification-event-map.ts`, seeded into the capability registry —
  push would attach to events that already exist, not invent new ones.
- **Preferences**: `customer_preferences.notification_push_enabled` already exists (default `TRUE`),
  is exposed over `PATCH /customers/:id/preferences` (CUSTOMER-SELF), and the resolver already
  branches on it before skipping PUSH.
- **Credentials & redaction**: `provider-security.ts`, `notification-secret-encryption.service.ts`
  (`pvr1:` envelope) and the governed provider-configuration table already support a fourth channel;
  FCM service-account JSON would land in that existing custody path, not a new one.
- **In-app inbox**: `GET /customers/me/notifications` is complete with a 1,105-line spec — push
  delivery has somewhere to deep-link _into_ on day one.
- **Acceptance pattern**: V1-005 / V1-006 / SMS-V1 verification reports give the exact test shape to
  copy for a push acceptance report.

### 7.4 The blueprint already written — reuse it verbatim instead of designing anew

`docs/archive/v1-implementation/V1-008-DEPENDENCY-RE-AUDIT.md:243-250` already specifies the smallest
coherent slice:

1. `push_device_tokens` entity + migration `CreatePushDeviceTokens` (token, platform, customer,
   `last_seen_at`, revoked-at — no invented schema, matching the V1-005 prohibition by keeping only
   what FCM/APNs actually return).
2. `POST /customers/me/push-tokens` (and `POST /agents/me/push-tokens` only if agent push is wanted —
   `V1-005:245`).
3. Resolver query filtered on `notification_push_enabled` and on an active token.
4. An FCM adapter behind the existing provider interface — Expo Push is the alternative, and this is a
   decision, not an implementation detail (see D-1).

### 7.5 Smallest next step (no new investigation required)

Nothing further needs to be searched. The next action is a **decision**, not code:

1. Confirm push is in scope for the test app (it is deferred for V1, so this is a scope change).
2. Raise **D-1 (FCM vs Expo Push)** first — it gates both the backend adapter and the mobile
   dependency, and choosing late means writing the adapter twice.
3. Then, in this order: widening migration for the channel `CHECK` constraint (SMS/EMAIL → +PUSH),
   `CreatePushDeviceTokens` + registration/unregistration endpoints (≈2–3 days together), resolver
   branch, then the provider adapter, then all mobile-side work (permission prompt, token refresh,
   logout/account-switch cleanup, foreground/background/terminated handling, deep links, and the
   sensitive-content rule that push payloads carry no amounts, balances or account digits).

Real device-delivery evidence must come last and must be produced on a physical Android build; it
cannot be inferred from unit tests, and no such evidence exists today.

### 7.6 Cross-references

- Section 3 above — per-layer state on the inspected HEAD (unchanged, still accurate).
- `docs/V1/V1-SCOPE-CHALLENGE-01.md` — the deferral ruling this section rests on.
- `docs/archive/v1-implementation/V1-008-DEPENDENCY-RE-AUDIT.md:243-250` — the blueprint.
- `docs/arena-21-customer-notifications-design.md` — the owning design chat's "Unavailable" record.
