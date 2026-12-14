# Arena 3 — Android test-build readiness (Agent Mobile)

Sanitized build-readiness summary. No secrets, tokens, credentials, source, signing material or
APKs are included in this document or in anything published to Drive from it.

**Published 2026-12-05. Local work only:** nothing pushed, merged, deployed, activated, uploaded or
distributed. No account was created and no charge was incurred.

## Revisions

| Item | Value |
|---|---|
| **Client code HEAD** (last commit touching application code) | `e31a32ba7f64219e24a57ba79f75c5b99e2790cd` |
| Preserved lineage commit | `a7fb62dc44e6c300a620195dd9207b65972c4128` (still an ancestor) |
| Documentation / config commits | sit above the code HEAD; full HEAD is reported in the covering message |
| Branch | `arena/843c38d0-monienaija` |
| Branch base | `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`) |
| **Server revision tested** | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (`refs/heads/arena/b27181af-monienaija`) |
| Parallel owner | **Arena 20 (Customer Mobile)** — same `eas.json` shape; shares version `1.0.0` |

## 1. What was verified, and by what method

Inspection only, plus one offline validation. Nothing here is a device result.

| Area | Verified value | Method |
|---|---|---|
| Package identity | `ng.monienaija.agent` (android package and iOS bundle identifier agree); slug `moneynaija-agent`; name "MonieNaija Agent" | Read `app.json`; confirmed in generated `build.gradle` (`applicationId`, `namespace`) |
| Version | `version 1.0.0`, `android.versionCode 1`, `ios.buildNumber "1"`; `cli.appVersionSource: local` | Read `app.json`, `eas.json`; confirmed in generated Gradle |
| Framework | Expo SDK `52.0.0`, React Native `0.76.2`, React `18.3.1` | `EXPO_OFFLINE=1 npx expo config --type public --json` |
| Workflow | Managed — no `android/` or `ios/` directory is committed | `ls`; generated offline via `expo prebuild` in a throwaway copy |
| Native dependencies | `expo-secure-store`, `expo-notifications`, `expo-crypto`, `expo-device`, `expo-application`, `expo-asset`, `expo-clipboard`, `expo-font`, `expo-status-bar`, `react-native-screens`, `react-native-safe-area-context` | Read `package.json` / `expo config` |
| Permissions (declared) | **only** `android.permission.POST_NOTIFICATIONS` | Read `app.json` |
| Permissions (generated manifest) | `INTERNET`, `POST_NOTIFICATIONS`, `READ_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`, `WRITE_EXTERNAL_STORAGE` | `expo prebuild` output |
| Splash / startup | native splash bg `#FFFFFF`, image `./assets/splash-logo.png`, `contain`; in-app startup bg also `#FFFFFF`; native theme `Theme.App.SplashScreen` | Read `app.json`, `SplashScreen.tsx`, `brand.ts`; generated `styles.xml` / `ic_launcher_background.xml` |
| Environment selection | explicit `EXPO_PUBLIC_API_URL` wins; production with no value → `''` (client fails closed); non-production → `http://10.0.2.2:3000` | Read `src/config/index.ts`; 6 tests pin it in `__tests__/config-endpoint.test.ts` |
| Firebase in build | **0** `google-services.json`; no `googleServicesFile`; no google-services Gradle plugin; `firebase-messaging` present only transitively via `expo-notifications` | Repository grep; generated Gradle; a controlled prebuild with `googleServicesFile` set |

### Permission provenance — important, so it is not overstated

Of the six permissions in the generated manifest, **only `POST_NOTIFICATIONS` is declared by the
project**. The other five come from Expo's prebuild base-manifest template
(`@expo/config-plugins` `withAndroidBaseMods`): `INTERNET`, `VIBRATE`, `READ_EXTERNAL_STORAGE`,
`WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`. Removing the `expo-notifications` plugin from a
scratch copy produced the **identical six permissions**, so the permission set is not what creates
the Firebase requirement. No permission was broadened this round.

### Splash handoff

- Native splash background is `#FFFFFF`; the in-app startup screen background is the brand page
  colour `#FFFFFF`. The two agree, so the native→JS handoff should not flash between colours.
  (`#0A3D25` is the adaptive-icon and notification-icon colour, not the splash.)
- `expo-splash-screen` is **not** installed. The native splash is configured through `app.json` and
  auto-hides on the first JS frame; the in-app `Splash` route then holds until session restore
  settles (`AppNavigator` holds Splash while `isLoading`; `useSessionRestore` clears it in `finally`).
- Brand loader is the animated GIF with a static-PNG fallback under reduce-motion; testIDs
  `startup-screen`, `startup-loader`, `startup-status`.

## 2. Environment selection and the isolated-test profile

**Variable.** Agent Mobile reads **`EXPO_PUBLIC_API_URL` only**. Customer Mobile additionally accepts
`EXPO_PUBLIC_API_BASE_URL`. The two apps are intentionally not identical here.

**Rule** (`resolveApiBaseUrl`, pinned by 6 tests):

1. an explicit value always wins (trailing slash stripped);
2. production with no value → `''`, so the API client refuses to issue a request;
3. non-production with no value → `http://10.0.2.2:3000` (Android emulator alias for the host).

**Profiles.** `development` (dev client, internal), `preview` (internal, `android.buildType: apk`),
`production` (`app-bundle`, placeholder URL) — all existed and are preserved unchanged.

**Added this round:** a `testing` profile that **extends `preview`** and changes only the API URL to
a placeholder:

```json
"testing": {
  "extends": "preview",
  "env": {
    "EXPO_PUBLIC_API_URL": "https://REPLACE_WITH_ISOLATED_TEST_API_URL.example.invalid"
  }
}
```

Resolved with `@expo/eas-json` (`resolveBuildProfile`): `distribution: internal`,
`buildType: apk`, `credentialsSource: remote`, `env.EXPO_PUBLIC_API_URL` = the placeholder. The
`production` profile is untouched and still resolves to its own placeholder; production readiness
and authorization are preserved.

**No secret is embedded.** The placeholder is a non-resolvable `.example.invalid` host; the real
isolated-test-backend URL is a missing input (§3), not a committed value.

## 3. What is missing — build requirements separated from push-delivery requirements

The instruction was explicit: report APK-build prerequisites separately from push-delivery
prerequisites, and do not let absent Firebase block unrelated preparation.

### 3.1 APK-build requirements (needed to produce an installable APK)

| # | Missing input | Why it is needed | Owner |
|---|---|---|---|
| B1 | **Android build toolchain** — JDK 17, Android SDK, Gradle | This environment has no `java`, no `ANDROID_HOME`, no `gradle`. Without them no local APK can be built. | Build/ops |
| B2 | **A real isolated-test-backend URL** | `testing` carries only a placeholder. The app fails closed on an empty URL — a build with the placeholder cannot authenticate. Must be reachable from a physical handset (see 3.1.1). | Backend/test-env owner |
| B3 | **`testing` profile needs a reachable URL** — either an HTTPS origin, or an explicit cleartext exception for a test build | Release builds do not allow cleartext HTTP by default (`usesCleartextTraffic` is set only in the debug source set). Plain-HTTP test backend needs one of those two. | Build/ops |
| B4 | **Signing** — an upload keystore if a *signed release* APK is wanted | For a dev/test debug-signed APK the generated `debug.keystore` suffices; for a distributable signed APK, a keystore and its custody are needed. Keystore material must never enter Drive or Git. | Release/ops |
| B5 | **Build account/access** — an Expo/EAS account or a local toolchain | Only if building on EAS (out of scope: no upload to any external build service this round). A local toolchain (B1) avoids it. | Release/ops |
| B6 | **Isolated test database at an exact revision** | The backend needs a disposable database with migrations applied to the head (`src/migrations`, 185 migrations, head `1785753601300-SharedCustomerDailyOutboundAllowance`). | Backend/test-env owner |
| B7 | **A physical Android handset** | To exercise anything (emulator is refused by the client's own policy: a delivery failure on an emulator would prove nothing either way). | QA / device lab |

> **Not an APK-build requirement:** Firebase, `google-services.json`, or FCM credentials. Confirmed
> empirically: `expo prebuild` succeeds with no `google-services.json` and no google-services plugin,
> and the only difference between a push-enabled and push-disabled prebuild is the notification
> icon/colour metadata. A **push-disabled APK builds without any Firebase configuration.**

#### 3.1.1 Why the in-repo test backend cannot be used as-is

`scripts/local-dev-api-server.js` (`npm run local:api`) binds **127.0.0.1 only** and requires a
loopback DB, a disposable-cluster attestation, a development/test `NODE_ENV`, and providers/workers
pinned off — all deliberate safety controls. A physical handset cannot reach `127.0.0.1` on the
sandbox, and a release APK would additionally refuse plain HTTP. This is why B2/B3 exist: an
isolated test backend needs a reachable HTTPS origin (or a scoped cleartext exception).

### 3.2 Push-delivery requirements (needed only to exercise push `PD-1`…`PD-7`)

| # | Missing input | Owner |
|---|---|---|
| P1 | **Firebase project bound to `ng.monienaija.agent`** and a `google-services.json` placed via `android.googleServicesFile` | Release/ops |
| P2 | **Server-side FCM credentials** for the server's push adapter | Arena 22 / Release-ops |
| P3 | **Server-side device-token model and registration endpoint** — `POST /api/v1/agents/me/push-tokens` and a `push_device_tokens` table. **Neither exists in this repository's `src/`** (no controller, no entity, no migration, no FCM provider; notification providers are SMS/EMAIL and PUSH returns `PUSH_TOKEN_DEPENDENCY_MISSING`). The client path targeting that endpoint was exercised earlier against another server (201/200/401 recorded in `.handoff/push/evidence/real-client-to-server.json`, server at 127.0.0.1:8120), so that endpoint belongs to Arena 22's server, not this tree. | **Arena 22** |
| P4 | **Push provider activation** (FCM dispatch) | Out of scope this round |

Setting `googleServicesFile` is exactly what triggers the build-time Firebase requirement: a
controlled prebuild with it set failed immediately with `ENOENT google-services.json` and the
google-services Gradle plugin would be added. That is why P1 is a push prerequisite and is **not**
in §3.1.

## 4. Independently executable work completed this round

| Step | Result |
|---|---|
| `EXPO_OFFLINE=1 npx expo config --type public --json` | resolved; SDK 52.0.0, platforms `ios,android,web` |
| `EXPO_OFFLINE=1 npx expo prebuild --platform android --no-install` (throwaway copy) | **succeeded**; warning: `userInterfaceStyle: Install expo-system-ui`; generated `applicationId ng.monienaija.agent`, `versionCode 1`, minSdk 24 / compileSdk 35 / targetSdk 34, Gradle wrapper 8.10.2 |
| `testing` profile added + resolved with `@expo/eas-json` | inherits `distribution: internal`, `buildType: apk`; `production` unchanged |
| Agent Mobile unit suite | **44 suites / 591 tests passed** |
| Agent Mobile type check (`npm run ts:check`) | **exit 0** |
| Existing release-readiness evaluator (`evaluateRepositoryMobileRelease`) | verdict **WARNING** (not PASS) — see §5 |
| Root `test/mobile-release-readiness.spec.ts` | 21 passed |

### APK build command and the concrete missing input

No APK was produced: there is no JDK, Android SDK, or Gradle here, and uploading to EAS is out of
scope. The exact commands, ready to run once the missing input is supplied:

```bash
# A) Local build (needs B1: JDK 17 + Android SDK + Gradle, or a dev machine with them)
cd apps/agent-mobile
npx expo prebuild --platform android --clean
cd android && ./gradlew :app:assembleRelease      # produces app/build/outputs/apk/release/app-release.apk
# (for a debug-signed test APK that needs no keystore: ./gradlew :app:assembleDebug)

# B) EAS internal APK (needs B5: an Expo/EAS account — OUT OF SCOPE toward an external service)
cd apps/agent-mobile
eas build --platform android --profile testing --local   # --local builds without uploading the build
```

**Concrete missing input for the APK itself:** a real isolated-test-backend URL in place of the
placeholder in `apps/agent-mobile/eas.json` → `build.testing.env.EXPO_PUBLIC_API_URL` (`B2`), plus
the Android toolchain (`B1`). Everything else needed to *build a push-disabled APK* is present.

## 5. Existing release-readiness verdict (reused, not reinvented)

`src/mobile/mobile-release-readiness.service.ts` → `evaluateRepositoryMobileRelease`:

- **verdict: WARNING** (not PASS)
- `PASS version-format` (both apps, `1.0.0` registerable)
- `PASS identifier-stability` (both apps)
- `WARNING cross-app-version-collision` — Agent and Customer Mobile both declare `1.0.0`
- `WARNING runtime-version` — no `runtimeVersion` declared (OTA updates must not be enabled until decided)

`notPerformed` (the evaluator's own list): no native build, no signing, no store submission, no
device/emulator install, no OTA update, no store review.

## 6. Acceptance status — unchanged

**All 32 native checks remain NOT PERFORMED (0 passed):** `DS-1`…`DS-5`, `PD-1`…`PD-7`,
`NM-1`…`NM-3`, `GN-1`…`GN-6`, `A088-1`…`A088-11`. No native or device check was marked passed this
round; inspection and offline prebuild validation are not acceptance evidence.

Dependencies `DEP-1`…`DEP-4` remain open; `DEP-2` (Firebase) is a push-delivery prerequisite only,
consistent with §3. `DEP-5` remains resolved.

## 7. Files in this delivery

| File | Contents |
|---|---|
| `BUILD-READINESS-EVIDENCE.json` | machine-readable capture of every value in §1–§5 |
| `MISSING-INPUTS-AND-DEPENDENCY-CHECKLIST.md` | the five missing-input buckets + runbook-ordered checklist |
| `DEVICE-RUNBOOK.md` | prioritized physical-device runbook reusing `DS-`, `NM-`, `A088-`, `GN-`, `PD-` |

**Kept out of Drive (by instruction):** all source code, secret-bearing configuration, signing
material (keystores/`.jks`), and any APK or build artifact. Build artifacts remain in the authorized
workspace only.
