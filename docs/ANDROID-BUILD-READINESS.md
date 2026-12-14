# Android build readiness — Customer Mobile ONLY (Arena 20)

> **Scope correction (this revision):** this document covers **`apps/customer-mobile` only**.
> The Agent App is owned by **Arena 3** on `arena/843c38d0-monienaija`; the agent copy present
> in this checkout is an **alternative lineage**, not the consolidated Agent candidate, and is
> excluded from every statement below. Nothing here builds, tests, or describes the agent app.

Status legend: ✅ verified in this checkout · ❌ missing input · ⛔ blocked in this sandbox · 🔶 runtime-only (not needed to compile).

## 1. Identity & configuration (existing config reused, nothing replaced)

| Item | Value |
|---|---|
| App | Customer Mobile · `apps/customer-mobile` |
| Package | `ng.monienaija.customer` (`app.json` `android.package`; generated `applicationId` matches) |
| Version | `versionCode 1` / `versionName 1.0.0` (generated from `app.json`) |
| Static config | `app.json` — authoritative, byte-for-byte unchanged |
| Dynamic config | `app.config.js` — additive wrapper; **two explicit modes, no silent downgrade** (§3) |
| Expo | SDK 54 (`expo ~54.0.35`), React Native 0.79.5, Hermes ON, new-arch OFF |
| API base URL | `EXPO_PUBLIC_API_BASE_URL` (first) or `EXPO_PUBLIC_API_URL`; inlined at build time; **no fallback host** — a build without it fails at runtime (`src/config`, `src/services/api-client.ts`) |

## 2. Gradle variant inspection — `assembleDebug` does NOT embed JS

Verified by regenerating the native project (`npx expo prebuild --platform android --no-install`,
exit 0) and reading the generated configuration plus the shipped gradle-plugin source:

| Fact | Evidence |
|---|---|
| `bundleCommand = "export:embed"` (Expo CLI bundling) | `android/app/build.gradle` `react {}` block |
| **Debuggable variants are NOT bundled** — default `debuggableVariants = ["debug"]` | `node_modules/@react-native/gradle-plugin/.../ReactExtension.kt` (convention `listOf("debug")`, doc: "Variants in this list will not be bundled") and `TaskConfiguration.kt` (bundle task registered only `if (!isDebuggableVariant)`) |
| Consequence | **`./gradlew assembleDebug` produces an APK with no JS bundle** → it loads JS from a running Metro at launch. It is NOT self-contained. |
| Self-contained variant | **`assembleRelease`** → registers `createBundleReleaseJsAndAssets` (HermesC, `devEnabled=false`, `export:embed`) → JS bundle + assets embedded → **launches with Metro stopped** |
| Signing (local test build) | generated `buildTypes.release.signingConfig = signingConfigs.debug` using the template `android/app/debug.keystore` (present, standard `android`/`androiddebugkey` credentials) → **no signing credentials required** for a local test APK. Production signing is a separate, unauthorized step. |
| Alternative self-contained debug | set `debuggableVariants = []` inside the generated `react {}` block before `assembleDebug` (edits live only in the gitignored generated `android/`; a later prebuild regenerates them) |

### Exact commands (authorized machine with the toolchain in §4)

```bash
# 1) Generate the native project (from repo root)
cd apps/customer-mobile
git checkout -- package.json            # prebuild rewrites package.json scripts; restore afterwards
EXPO_PUBLIC_API_URL=http://<REACHABLE-HOST>:<PORT> npx expo prebuild --platform android --no-install

# 2) Self-contained APK (Metro NOT required at build or launch)
cd android
./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk   (debug-keystore signed)

# Optional: Metro-connected development APK instead
./gradlew assembleDebug                 # APK expects a running Metro (`npx expo start`)
```

> `example.invalid` is a **placeholder only** — never a runnable device URL (§5 R2).

## 3. Push configuration — explicit modes, fail-clearly, no silent downgrade

`app.config.js` (verified with `npx expo config --type public`):

| Mode | Trigger | Behaviour | Probe result |
|---|---|---|---|
| **Push-enabled (default)** | no flag | requires declared `android.googleServicesFile` (`./google-services.json`) to **exist** | ❌ file absent → **exit 1** with: `PUSH-ENABLED build: required Firebase config missing … Refusing to silently downgrade push-enabled to push-disabled.` |
| Push-enabled + input present | file exists | resolves unchanged (`googleServicesFile: ./google-services.json`) | ✅ exit 0 (existence probe file used, then deleted; never committed — `**/google-services.json` is gitignored) |
| **Push-disabled TEST** | `EXPO_PUSH_TEST_DISABLED=1` | explicitly omits the absent Firebase input so an unrelated test APK compiles; keeps it when present | ✅ exit 0, `googleServicesFile` omitted, package/plugins (`expo-notifications`) intact |

The old behaviour (silently deleting the reference whenever the file was absent) is **removed**.
Omission now happens only because the explicit test flag says so.

## 4. Requirement separation (do not conflate)

| ID | Requirement | Needed for | Status in this checkout |
|---|---|---|---|
| **R1** | **APK compilation**: JDK 17 (AGP-compatible), Gradle **8.10.2** (wrapper downloads from `services.gradle.org`), Android SDK **platform-35 / build-tools 35.0.0**, **NDK 26.1.10909125**, Kotlin 1.9.25 (declared), dependency network: `services.gradle.org`, Google Maven, Maven Central, `jitpack.io`, plus local npm-provided RN/JSC maven repos | producing ANY APK | ⛔ **this sandbox has no JDK/SDK** (`java` missing, `JAVA_HOME` unset, wrapper distribution unreachable) — build must run on an authorized machine; **handset NOT required for R1** |
| **R2** | **Reachable backend URL**: `EXPO_PUBLIC_API_URL` inlined at build; backend running and **handset-reachable** (LAN IP/host of the machine running it, not `example.invalid`) | app launch + every API call | 🔶 backend runnable via `node scripts/arena20-boot-api.cjs`; URL is a build+runtime input chosen on the build/handset network |
| **R3** | **Firebase push delivery**: Firebase Android app registration (`google-services.json`), FCM server credentials governed on the backend, `EXPO_PUSH_TEST_DISABLED` **unset** | push notifications ONLY | ❌ intentionally absent — test APKs use the explicit push-disabled mode; R3 is independent of R1/R2 |
| **R4** | **Physical device**: Android handset + adb install | on-device validation ONLY | 🔶 not required to compile, not required to produce an APK |

**Backend revision required by this build (exact):**

- Git revision: `ec68ce1f3b242ebaa9dfb8033816c14227e1aedd` (branch `arena/3be49e6b-monienaija`, base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`)
- Migration inventory: **197 files** in `src/migrations/`, head `1785753602006-InstallationBindingSecret.ts`
- Start: `node scripts/arena20-boot-api.cjs` (applies migrations to the configured database first)
- The 199-migration combined candidate (Arena 18 `1302` + Arena 23 `1303`) is an **experimental lab lineage** and is deliberately NOT part of this Customer build requirement.

## 5. Build checks executed in this environment

| # | Check | Result |
|---|---|---|
| 1 | `npx expo prebuild --platform android --no-install` (customer) | ✅ exit 0, native project generated, identity as tabled |
| 2 | Generated gradle read: bundling/signing/variant behaviour | ✅ §2 facts recorded from files + plugin source |
| 3 | `npx expo config` three-mode probes (§3) | ✅ fail-clearly / explicit-omit / present-keep all verified |
| 4 | `./gradlew …` | ⛔ exit ≠ 0: `JAVA_HOME is not set` / no JDK in sandbox (R1) |
| 5 | Push credentials / google-services.json | ❌ absent by design (R3) |
| 6 | Handset | ❌ none attached (R4) |

## 6. Open items (unchanged, none silently resolved)

1. R1 toolchain must be provisioned on an authorized build machine (JDK 17 + SDK 35 + NDK 26).
2. R2: choose the handset-reachable backend URL for the test network and inline it at build time.
3. R3: Firebase registration + governed FCM credentials before any push-enabled build.
4. R4: handset for on-device validation after an APK exists.
5. No signing credentials created; no external build service used; no APK distributed.
