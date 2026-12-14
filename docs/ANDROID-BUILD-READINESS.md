# Android test-build readiness — Agent Mobile (Arena 3) + Customer Mobile (Arena 20)

- **Date:** 2026-12-14 · **Branch:** `arena/3be49e6b-monienaija` · **Local only.**
- **Client revision (both apps, same tree):** this document's companion commit on
  `arena/3be49e6b-monienaija` (parent chain: `69d37af6` → `3d5a3a06` → `e78582ff` →
  `ed8c9d82`; branch base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`).
- **Backend revision for the test backend:** this repository's `src/` tree at the same HEAD —
  **197 migrations, head `1785753602006-InstallationBindingSecret.ts`**; boot harness
  `scripts/arena20-boot-api.cjs` (local API sidecar used by the Arena 20 journeys).
- **Arena 22 server anchor (push provider work, not required for a push-disabled APK):**
  `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`.
- **Prohibitions honored:** no external build service, no account creation, no charges, no APK
  produced or distributed, no push/merge/deploy/activation. Signing material, config files with
  secrets and APKs stay out of Google Drive.

## 1. Configuration inspection (existing config reused, nothing replaced)

| Check | Agent Mobile (`apps/agent-mobile`) | Customer Mobile (`apps/customer-mobile`) |
| --- | --- | --- |
| Package identity | `ng.monienaija.agent` (app.json `android.package`; generated `applicationId 'ng.monienaija.agent'`) | `ng.monienaija.customer` (same pattern; generated `applicationId 'ng.monienaija.customer'`) |
| App version | `1.0.0` / versionCode `1` (generated: `versionCode 1`, `versionName "1.0.0"`) | `1.0.0` / versionCode `1` (identical after fix) |
| Expo / RN | expo `~52.0.7`, react-native `0.76.2`, react `18.3.1` | same |
| Native deps | `expo-secure-store ~14.0.0`, `expo-clipboard ~7.0.0`, `expo-asset ~11.0.5`, safe-area, screens | all of the above **plus** `expo-notifications ^0.29.14`, `expo-device ~7.0.0`, `expo-application ~6.0.2`, `expo-crypto ~14.0.2`, `expo-file-system ~18.0.12`, `expo-sharing ~13.0.1` |
| Permissions | none declared in app.json; generated manifest: `INTERNET`, `READ/WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `VIBRATE` (RN template defaults). **No `POST_NOTIFICATIONS`** — correct: this checkout has no push client | app.json declares `POST_NOTIFICATIONS` + `expo-notifications` plugin; generated manifest includes `POST_NOTIFICATIONS` (verified) |
| Splash / startup handoff | `splash.png` `#0A3D25` contain; prebuild generated `drawable-*/splashscreen_logo.png` + `Theme.App.SplashScreen` (verified). No GIF asset in this app (startup = Splash route, covered by `startup.test.tsx`) | same splash resources **plus** brand motion: `assets/monienaija-loading-logo.gif` + static frame used by `LoadingState.tsx` and `SplashScreen.tsx` (approved brand GIF preserved, not modified) |
| Environment selection | `src/config/index.ts`: `EXPO_PUBLIC_API_URL` (inlined at build time) wins; production bundle with no endpoint resolves `''` → API client **fails closed**; non-production falls back to `http://10.0.2.2:3000` (emulator-only) | `src/config/index.ts`: accepts `EXPO_PUBLIC_API_BASE_URL` **then** `EXPO_PUBLIC_API_URL` (both lineages preserved); production fails closed; non-production falls back to `10.0.2.2` |
| EAS profiles (existing, reused) | `eas.json`: `development` (dev client), **`preview` = internal distribution + `buildType: apk`** ← the internal test profile; `production` = app-bundle. Profile `env` values are `…example.invalid` placeholders (not secrets; must be set to the real test-backend URL at build time) | identical `eas.json` |

**Device-build environment rule (both apps):** a physical device is neither the emulator nor
localhost. Builds for a handset **must set `EXPO_PUBLIC_API_URL` explicitly** (customer: either
variable name) — a debug build without it falls back to the emulator loopback `10.0.2.2`, which
is wrong on a device. Production bundles without it fail closed by design (unchanged).

## 2. Build checks executed in this environment

| # | Check | Result |
| --- | --- | --- |
| 1 | `npx expo prebuild --platform android --no-install` (agent) | **PASS** — native project generated; identity/version/permissions/splash as tabled above |
| 2 | Same for customer, as-committed config | **FAIL (recorded):** `ENOENT google-services.json` — `app.json` declares `android.googleServicesFile`, file intentionally absent until Firebase registration exists |
| 3 | Empirical isolation: prebuild with only `googleServicesFile` removed | **PASS** — `expo-notifications` plugin does **not** require the file at prebuild; push-disabled path is viable |
| 4 | Fix applied (additive, non-destructive): `apps/customer-mobile/app.config.js` wrapper | **PASS** — `app.json` stays byte-for-byte identical; wrapper omits `googleServicesFile` **only while the file is absent**. When `google-services.json` arrives, resolved config is identical to `app.json` alone (production/push behaviour unchanged) |
| 5 | Customer prebuild with wrapper | **PASS** — `ng.monienaija.customer`, versionCode 1, versionName 1.0.0, `POST_NOTIFICATIONS` present, splash resources generated |
| 6 | Established-config guard | prebuild rewrote `scripts.android/ios` to `run:android/run:ios` in both `package.json`s → **reverted each time**; `git status` shows **zero tracked mutations** except the intentional additive files (`app.config.js`, `.gitignore` lines, docs) |
| 7 | Gradle attempt (`./gradlew --version`) | **BLOCKED with exact error:** `ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.` — no JDK, no Android SDK, no `adb`/`sdkmanager` anywhere in this sandbox |
| 8 | Toolchain targets recorded from generated project | Gradle wrapper `8.10.2` (downloads from `services.gradle.org`), compileSdk `35`, targetSdk `34`, minSdk `24`, buildTools `35.0.0` |

**Conclusion of §2:** every configuration-level build check that can run here has run and is
green. An APK cannot be produced **in this sandbox** because the build toolchain is absent and
the hosts it needs (`services.gradle.org`, Maven Central, `dl.google.com` Android repos) are
outside this environment's allowed network — installing a JDK/SDK is therefore not an
independently executable step here. No external build service may be used under this prompt.

## 3. Exact build commands (for an authorized machine with JDK 17 + Android SDK 35)

Push-disabled internal test APK — **debug build needs no signing custody** (auto-generated
debug keystore):

```bash
# Agent Mobile (fully push-free by design)
cd apps/agent-mobile
npx expo prebuild --platform android --no-install     # verified green above
cd android
EXPO_PUBLIC_API_URL=http://<TEST_BACKEND_HOST>:<PORT> ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk

# Customer Mobile (push-disabled via the committed app.config.js wrapper)
cd apps/customer-mobile
npx expo prebuild --platform android --no-install     # verified green above
cd android
EXPO_PUBLIC_API_URL=http://<TEST_BACKEND_HOST>:<PORT> ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Release-grade internal APK (requires signing custody first — a keystore generated with
`keytool` from the JDK and kept in the authorized workspace, or EAS-managed credentials):

```bash
npx eas-cli build --platform android --profile preview --local   # runs on the local toolchain,
                                                                 # NOT an external service
# preview profile already = internal distribution + buildType apk; set its env
# EXPO_PUBLIC_API_URL to the reachable test backend before building
```

Prohibited under this prompt: `eas build` **cloud** uploads, any other external build service,
account creation, APK distribution.

## 4. Dependency checklist — APK-build requirements vs push-delivery requirements

### A. APK-build requirements (needed to produce ANY test APK)

| ID | Requirement | State here | Concrete input needed |
| --- | --- | --- | --- |
| B1 | Build toolchain: JDK 17, Android SDK (platform 34/35, build-tools 35.0.0, platform-tools), Gradle 8.10.2 + dependency access (`services.gradle.org`, Maven Central, `dl.google.com`) | **MISSING** (no `java`, no SDK, no `adb`; hosts outside allowed network) | Install on an authorized build machine, or run the §3 commands there |
| B2 | Build account / access + signing custody | **MISSING for release-grade**; **not required for `assembleDebug`** (auto debug keystore) | For `preview`/release: a locally generated keystore (`keytool -genkeypair …`, stored in the workspace, never on Drive) or EAS-managed credentials on the authorized machine |
| B3 | Reachable test backend + `EXPO_PUBLIC_API_URL` at build time | **URL MISSING**; backend itself is runnable from this repo at the exact revision in the header (`scripts/arena20-boot-api.cjs` + disposable test PG; 197 migrations, head `1785753602006`) | A device-reachable host/port for the test backend (LAN or approved tunnel), then set it in `eas.json` preview `env` or the `gradlew` command line |
| B4 | Secrets in the build | **None required** — only the backend URL; fail-closed config verified; no key material embedded | — |

### B. Push-delivery requirements (SEPARATE — customer app only; not needed for §3 APKs)

| ID | Requirement | State here | Concrete input needed |
| --- | --- | --- | --- |
| P1 | Firebase app registration for `ng.monienaija.customer` + `google-services.json` in the app dir | **MISSING** (zero such files in the repo — by design) | Register the Firebase app, place `google-services.json` at `apps/customer-mobile/google-services.json`; the committed wrapper then re-enables `googleServicesFile` automatically for the push-enabled build |
| P2 | Governed server-side FCM credentials on the test backend | **MISSING** (subject to `docs/ARENA22-FIREBASE-SETUP-AND-SECURITY-REVIEW.md`; never embedded in the client) | Governed credential provisioning for the test backend only |
| P3 | Physical Android device + `POST_NOTIFICATIONS` runtime grant | **MISSING** | Device for the runbook (§5) |
| P4 | Agent-app push lifecycle | **N/A in this checkout** — this `apps/agent-mobile` contains **no push client** (verified: zero `*push*` files); the Agent push client lives only on the Arena 3 branch (`arena/843c38d0-monienaija`) and is out of scope here | Arena 3's own build for agent push checks |

**Separation statement:** a push-disabled APK (both apps; §3) exercises native storage,
startup/splash handoff, authentication/recovery, PIN, transaction recovery and logout/account
switching with **zero Firebase dependency**. Absent Firebase configuration blocks only the
push-delivery rows (P1–P3), and does not block any other preparation — verified by check 5 above.

## 5. What is still open after this pass

1. B1 toolchain + B3 test-backend URL (APK production).
2. B2 signing custody (only for release-grade APKs; debug APKs unaffected).
3. P1–P3 (push delivery, customer only); P4 belongs to Arena 3's branch.
4. Physical-device acceptance itself — runbook published separately as
   `ANDROID-DEVICE-RUNBOOK.md` (reuses the consolidated acceptance checklist IDs: DS-, PD-,
   NM-, GN-, A088-).

No screen, theme, navigation or established build configuration was redesigned or replaced;
`app.json` files are byte-identical to HEAD.
