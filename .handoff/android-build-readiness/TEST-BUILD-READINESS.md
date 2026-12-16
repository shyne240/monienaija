# Arena 3 — Android test-build readiness (Agent Mobile), corrected


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Sanitized build-readiness handoff. No secrets, tokens, credentials, source, signing material or
APKs are included in this document or in anything published to Drive from it.

**Published 2026-12-05; updated 2026-12-14.** The authorized transport push is done —
`refs/heads/handoff/agent3-test-apk` @ `9e3b6b88` is on `origin` (one new ref; see
`TRANSPORT-AND-RECONCILIATION-EXECUTION.md`, Drive doc `AGENT-ANDROID-TRANSPORT-EXECUTION-AND-RECONCILIATION-CANDIDATE`).
No APK was built, no merge into a shared branch, no deployment, no activation, no distribution; no
account was created and no charge was incurred.

## Revisions

| Item | Value |
|---|---|
| **Client code HEAD** (last commit touching `apps/agent-mobile/src`, `App.tsx`, `assets`, `package.json`) | `e31a32ba7f64219e24a57ba79f75c5b99e2790cd` |
| Config-only commit above it | `88eb6677981296976000910d3790d44b41e2f331` (`eas.json` + readiness docs; no app source) |
| Documentation commits above that | sit above `88eb6677`; the exact full HEAD is reported in the covering message |
| Server code HEAD in this branch's tree | `a7fb62dc44e6c300a620195dd9207b65972c4128` (no `src/`/`test/` change after it) |
| Preserved lineage commit | `a7fb62dc44e6c300a620195dd9207b65972c4128` (still an ancestor) |
| Branch | `arena/843c38d0-monienaija` |
| Branch base | `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`) |
| Pushed tip of this branch (remote ref) | `354a0459aac4c64b528fc98950901ad392dbed95` |
| **Authorized transport candidate (pushed)** | `refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52` on `origin` (parent `354a0459`; `apps/agent-mobile/**` only, 107 files) |
| **Local reconciliation candidate (NOT pushed)** | `reconcile/agent-backend-arena22-push-scoped` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` — merge of `1d8669d7` into `a7fb62dc` (`e134c3ee`) plus a test-only ledger-tail fix; server scope only; proposed transport ref `refs/heads/handoff/agent3-backend-reconcile` (not pushed) |
| **Baseline (non-push) backend revision** | `a7fb62dc44e6c300a620195dd9207b65972c4128` — this branch's tree, **185** migrations, head `1785753601300-SharedCustomerDailyOutboundAllowance` |
| **Arena 22 push-integrated backend revision** | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` — **195** migrations, head `1785753602006-InstallationBindingSecret` |
| Parallel owner | Arena 20 (Customer Mobile) — same `eas.json` shape; shares version `1.0.0` |

## 1. Correction: a handset is an acceptance dependency, not a compilation dependency

The previous edition listed "a physical Android handset" inside the APK-build requirements. That was
wrong. Corrected:

| Dependency | Blocks compilation? | Blocks acceptance? |
|---|---|---|
| Android toolchain (JDK 17, Android SDK 35, Build-Tools 35.0.0, NDK 26.1.10909125, Gradle wrapper 8.10.2) | **YES** | no |
| Handset-reachable isolated-test API URL | **YES** — the image compiles without it, but with the placeholder it cannot authenticate (see §4) | yes |
| A physical Android handset (**emulator refused** by the client's own policy) | **NO** — an APK compiles and installs without one | **YES** — all 32 native checks (`DS-`, `PD-`, `NM-`, `GN-`, `A088-`) |
| Upload keystore | **NO** for a debug-signed test APK; yes for a signed release artifact | no |
| Firebase project + `google-services.json` | **NO** (push-disabled build) | yes, for push only (`PD-1`…`PD-7`) |
| Server-side FCM credentials / push migrations | **NO** | yes, for push only |

A physical device is therefore an **acceptance (test) dependency** (existing `DEP-3`), not part of the
toolchain needed to compile. The compilation prerequisites are: the Android toolchain and a real
`EXPO_PUBLIC_API_URL`.

## 2. The two intended test configurations

The client consumes two **different** backend revisions. They are not interchangeable and must be
named explicitly.

### Baseline non-push configuration (supported, achievable now)

| Item | Value |
|---|---|
| Client revision | `88eb6677` app tree (app code at `e31a32ba`) |
| Backend revision | **`a7fb62dc44e6c300a620195dd9207b65972c4128`** — this branch's tree |
| Migrations | **185**, head `1785753601300-SharedCustomerDailyOutboundAllowance` |
| Push | **unavailable honestly** — no `POST /api/v1/agents/me/push-tokens` route exists, no device-token table |
| Provides | `A088` recovery endpoints, `A086` identity-eligibility preflight, six-digit/two-pin credential rules — **all present** |
| Suits | `NM-`, `DS-`, `A088-`, `GN-` (non-push) — a push-disabled APK |

### Arena 22 push-integrated configuration (NOT achievable now)

| Item | Value |
|---|---|
| Backend revision | **`1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`** (`refs/heads/arena/b27181af-monienaija`; present in this clone's object store, no local ref holds it) |
| Migrations | **195** — the 185 above plus **10** push/app-scope migrations: `1785753601001-CreatePushDeviceTokens`, `…1002-PushNotificationProviderChannel`, `…1301-CustomerOneToOneNotifications`, `…2000-BindPushTokenToInstallationSession`, `…2001-AuthenticationSessionLineage`, `…2002-PushPendingRevocations`, `…2003-ExpandPushAppScopesAndAudiences`, `…2004-WorkforcePushSendPreviews`, `…2005-WorkforcePushMessageEvent`, `…2006-InstallationBindingSecret` |
| Push surface | `POST/GET/DELETE /agents/me/push-tokens` (`agent-push-token.controller.ts`), `fcm-notification-provider.ts`, `push-device-token.service.ts` — **present here** |
| **Does NOT provide** | **`A086` identity-eligibility preflight** (`GET /agents/me/transfer-recipient/identity-eligibility`, `src/agent/identity-eligibility.service.ts` — **absent** on `1d8669d7`) and the **six-digit passcode / four-digit PIN contract** (`credential-format.ts` — absent). The server-side A086 predicate refactor in the claim path is also absent. |
| Client degradation | On `1d8669d7` the `A086` preflight call 404s and the client shows the honest `UNABLE_TO_DETERMINE` notice — it does **not** block the claim and does **not** claim the customer is ineligible. No crash. |
| Suits | `PD-1`…`PD-7` once Firebase + server credentials exist; **not** `A086` device evidence |

**Key collision to state plainly:** of the two existing revisions, no single one carries both push
and the `A086`/PIN server work. Both revisions **do** carry the `A088` recovery endpoints (identical),
so `A088` device checks work on either. `A086` device checks need the baseline; push needs Arena 22's.
This is a real cross-arena gap, not a configuration detail.

**Update 2026-12-14:** a **local-only reconciliation candidate** now exists — branch
`reconcile/agent-backend-arena22-push-scoped` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (merge of `1d8669d7` into `a7fb62dc` plus a test-only ledger-tail fix,
server scope only, 185 → 195 migrations), verified with `tsc` exit 0, 16 unique unit suites / 159 tests,
41 unique real-PostgreSQL integration suites / 714 tests, and 12 isolated-PG suites passed (one
pre-existing baseline failure, two environmental not-completed — see
`BACKEND-RECONCILIATION-CANDIDATE-REVIEW.md`). It is **not pushed and not merged into any shared
branch**, so the two-revision rule above still applies to any acceptance run until a backend owner
reviews it. Proposed transport ref (not pushed): `refs/heads/handoff/agent3-backend-reconcile` @
`e0a21b9732171c96c53fa4d3b92b90c544aa01a1`. Record: `TRANSPORT-AND-RECONCILIATION-EXECUTION.md`.

### Migration parity

The baseline migration set is a **strict prefix** of the push-integrated set (0 migrations in the
baseline are missing from `1d8669d7`). Migration numbers interleave, so the head is ordered by the
numeric file prefix, not by count.

## 3. Build-readiness state

| Area | Verified value | Method |
|---|---|---|
| Package identity | `ng.monienaija.agent` (package and bundle id agree); slug `moneynaija-agent` | Read `app.json`; confirmed in generated `build.gradle` |
| Version | `version 1.0.0`, `android.versionCode 1`, `ios.buildNumber "1"`; `appVersionSource: local` | Read `app.json`, `eas.json`; generated Gradle |
| Framework | Expo SDK `52.0.0` (`expo` installed `52.0.49`), React Native `0.76.2`, React `18.3.1` | `expo config`; `node_modules` |
| Workflow | Managed — no `android/`/`ios/` committed | `ls`; generated in a throwaway copy |
| Declared permissions | **`app.json` declares only** `android.permission.POST_NOTIFICATIONS`; the generated manifest also carries Expo's base-template defaults (`INTERNET`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`). No permission was added by this app. | `app.json`; generated `AndroidManifest.xml` from a candidate prebuild |
| Splash/startup | native splash bg `#FFFFFF` equals in-app startup bg `#FFFFFF`; brand loader GIF with static fallback | `app.json`, `SplashScreen.tsx`, `brand.ts` |
| Environment selection | `EXPO_PUBLIC_API_URL` only; production with no value → `''` (fails closed); non-production → `http://10.0.2.2:3000` | `src/config/index.ts` + 6 pinned tests |
| Firebase in build | 0 `google-services.json`; no `googleServicesFile`; no google-services Gradle plugin | grep; generated Gradle; controlled prebuild |
| Unit suite / types | **44 suites / 591 tests passed**; `tsc` exit 0 | `npx jest`; `npm run ts:check` |
| Release-readiness evaluator | verdict **WARNING** (shared 1.0.0; no `runtimeVersion`) | `evaluateRepositoryMobileRelease` |

## 4. The `testing` profile is a safe placeholder, NOT runnable

`eas.json` → `build.testing` extends `preview` and carries
`EXPO_PUBLIC_API_URL: https://REPLACE_WITH_ISOLATED_TEST_API_URL.example.invalid`. That host is
**non-resolvable**. A build made with it compiles and installs, but **every request fails**: the
bundler sets `NODE_ENV=production` for a release bundle, the explicit placeholder is accepted, and
`fetch` cannot resolve `.example.invalid`. **Do not label it ready for device testing.** Replace the
value with a real handset-reachable HTTPS URL before any device run. Keep `production` untouched.

## 5. Push-disabled APK — honest push state, safeguards preserved

A **push-disabled APK is the available supported path**. On it:

- With no `google-services.json`, push registration is **unavailable**: `getDevicePushTokenAsync`
  rejects, `register()` returns `TOKEN_UNAVAILABLE`, nothing is written, no token-refresh listener is
  started, and no push request is sent.
- **One behavioural caveat:** `register()` checks/requests `POST_NOTIFICATIONS` **before** attempting
  token acquisition, so the first post-sign-in on a push-disabled build may still show the Android 13+
  permission prompt once (never re-prompting in a loop). Record it; do not count it as `PD-1` pass.
- No financial safeguard is weakened, no permission broadened, no developer bypass introduced.
- **Real FCM is not enabled** and no `google-services.json` is embedded.

## 6. Build requirements confirmed

| Concern | Confirmed |
|---|---|
| Toolchain | **JDK 17** (source/targetCompatibility 17, `jvmToolchain(17)` forced by RN Gradle plugin); **Android SDK platform 35**, **Build-Tools 35.0.0**, **NDK 26.1.10909125**; **Gradle 8.10.2** wrapper (auto-downloaded); AGP **8.6.0**; Kotlin **1.9.25**; Node **22** (CI pins 22; sandbox 22.22.3), npm ≥10 |
| Signing | A debug.keystore is generated locally by `expo prebuild`; the generated **release** buildType also signs with `signingConfigs.debug`. For a distributable signed release APK, add an upload keystore (`keytool`, 25+ yr validity) and wire it through `credentials.json` `android.keystore` with `credentialsSource: local`, or EAS-managed remote credentials. Keystore/custody: release/ops; **never** in Git or Drive. |
| `testing` remote credentials | `credentialsSource` defaults to **`remote`**; EAS CLI is **not installed** here. A **local** `testing` build (`eas build --local`, or `gradlew assembleRelease` directly) does **not** require an EAS account, only an EAS CLI install (or skip EAS entirely and use Gradle). **Only** `eas build` without `--local` (remote EAS servers) requires an Expo/EAS account + project — out of scope and not needed. |
| Exact local build command | see below |
| Required handset-reachable test API URL | real HTTPS origin of the isolated test backend (§2); the `.example.invalid` placeholder must be replaced before any device run |

### Exact local build command (push-disabled, debug-signed test APK)

Run on an **authorized** machine that has JDK 17 + Android SDK 35 + the NDK (the sandbox has none;
no external build was attempted). Requires network only for `npm ci` and the Gradle wrapper.

```bash
git fetch origin refs/heads/handoff/agent3-test-apk      # pushed at 9e3b6b88
cd apps/agent-mobile
npm ci                                                   # install deps from the committed lockfile
npx expo prebuild --platform android --clean            # generate the native project (managed)
cd android
EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" \
  ./gradlew :app:assembleRelease
# output: android/app/build/outputs/apk/release/app-release.apk
```

`EXPO_PUBLIC_API_URL` must be a real, reachable **HTTPS** URL: release builds do not allow cleartext
HTTP (only the debug source set sets `usesCleartextTraffic=true`), and the placeholder is not
resolvable.

## 7. Independently executable work done this round

| Step | Result |
|---|---|
| Branch-diff inventory for transport | see `SOURCE-TRANSPORT-HANDOFF.md` (§ exact ref, SHA, file boundaries) |
| Throwaway `expo prebuild --platform android --no-install` | **succeeded**; generated `debug.keystore`; `applicationId ng.monienaija.agent`; `versionCode 1`; minSdk 24 / compile 35 / target 34; Gradle 8.10.2 |
| Agent Mobile unit suite | **44 suites / 591 tests passed** |
| Agent Mobile `tsc` | **exit 0** |
| Existing release-readiness evaluator | **WARNING** (not PASS) |
| APK compilation | **NOT performed** — no JDK/SDK/Gradle in this environment; no external build run |

## 8. Missing inputs (APK-build separated from push-delivery)

**APK-BUILD (compilation):**
1. Android toolchain — JDK 17, Android SDK 35 + Build-Tools 35.0.0 + NDK 26.1.10909125, Gradle 8.10.2 (wrapper). Not in this sandbox.
2. A real handset-reachable **HTTPS** isolated-test API URL replacing the placeholder in
   `eas.json → build.testing.env.EXPO_PUBLIC_API_URL`, plus a disposable DB migrated to the chosen
   backend's head (`1785753601300…` baseline or `1785753602006…` push-integrated).
3. Optionally: an upload keystore + custody, only for a signed release artifact.

**ACCEPTANCE (testing) only:**
4. A physical Android handset (emulator refused).

**PUSH-DELIVERY only (not built this round):**
5. Firebase project bound to `ng.monienaija.agent` + `google-services.json` via `android.googleServicesFile`.
6. Server-side FCM credentials, and the Arena 22 push-integrated backend (`1d8669d7`) with its 10 push migrations.

## 9. Acceptance status — unchanged

**All 32 native checks remain NOT PERFORMED (0 passed):** `DS-1`…`DS-5`, `PD-1`…`PD-7`,
`NM-1`…`NM-3`, `GN-1`…`GN-6`, `A088-1`…`A088-11`. Inspection and offline prebuild validation are
not acceptance evidence. `DEP-1`/`DEP-3`/`DEP-4` open; `DEP-2` (Firebase) is push-only; `DEP-5`
resolved.
