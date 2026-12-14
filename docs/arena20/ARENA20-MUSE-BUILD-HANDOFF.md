# ARENA 20 — Muse Build Handoff (sanitized; Customer build candidate)

Transport completed: refs/heads/arena/20-customer-build-candidate pushed once, remote SHA
verified. Source stays in GitHub; this document is the only artifact published to Drive
(no source, patches, builds, keystores or archives on Drive). No merge, deployment,
activation, capability grants, external build submission or APK distribution.

## 1. Revisions and migration inventory (build candidate)

CLIENT_SHA
a6b77cefc5494a943a341bdaad14fca58daf519a

BACKEND_SHA
a6b77cefc5494a943a341bdaad14fca58daf519a
(backend code byte-identical to parent 6499766261bc302f20a1709278e6bb4a444bc4bd and to
ec68ce1f3b242ebaa9dfb8033816c14227e1aedd — the candidate commit touched only
apps/agent-mobile)

BRANCH
refs/heads/arena/20-customer-build-candidate
(parent 6499766261bc302f20a1709278e6bb4a444bc4bd; base 4e30e508ce405fdf19986cebc0d8f8ba6e1f440e)

MIGRATION_INVENTORY (build candidate)
197 migration files in src/migrations/ (+ .gitkeep), head
1785753602006-InstallationBindingSecret.ts. Contains NO 1302/1303.

## 2. Exact push-disabled, self-contained APK build command

Run on an authorized build machine (toolchain per §3), from the candidate checkout:

```bash
cd apps/customer-mobile
git checkout -- package.json                       # prebuild rewrites scripts; restore after
EXPO_PUSH_TEST_DISABLED=1 npx expo prebuild --platform android --no-install
cd android
EXPO_PUBLIC_API_URL=http://<REACHABLE-HOST>:<PORT> ./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

- EXPO_PUSH_TEST_DISABLED=1 is the explicit push-disabled test config (omits the absent
  google-services.json only because the flag says so; push-enabled mode without the file
  fails clearly — verified both directions).
- EXPO_PUBLIC_API_URL must be inlined at bundle time for every API call; no fallback host.
- The self-contained variant is assembleRelease because the generated Gradle registers
  createBundleReleaseJsAndAssets (bundleCommand export:embed, Hermes, devEnabled=false)
  for every non-debuggable variant, while assembleDebug is debuggable and skips bundling.

BUNDLED-JAVASCRIPT STATUS: INSPECTED, NOT OBSERVED. The Metro-free bundling behaviour above
is reported from inspection of the generated android/app/build.gradle (react{} block,
debuggableVariants default ["debug"]) and the shipped @react-native/gradle-plugin sources
(ReactExtension.kt convention, TaskConfiguration.kt registers the bundle task only
if (!isDebuggableVariant)). No APK has been compiled or launched in this sandbox (no
JDK/SDK present), so a Metro-free launch has NOT yet been demonstrated — it must be
confirmed on the build machine and, if required, on a handset.

## 3. Required toolchain and actual test-signing configuration

TOOLCHAIN (required)
- JDK 17 (AGP-compatible)
- Gradle 8.10.2 via the committed wrapper (downloads from services.gradle.org)
- Android SDK platform-35, build-tools 35.0.0, NDK 26.1.10909125, Kotlin 1.9.25 (declared)
- Dependency network: services.gradle.org, Google Maven, Maven Central, jitpack.io, plus
  the npm-provided local React Native / JSC maven repos
- Node + the candidate's npm ci installs (root and apps/customer-mobile; lockfiles carried)

SIGNING (actual configuration, as generated)
- buildTypes.debug AND buildTypes.release both sign with the template
  android/app/debug.keystore (storeFile android/app/debug.keystore, storePassword "android",
  keyAlias "androiddebugkey", keyPassword "android") — standard debug-key material shipped
  with the generated project.
- DEBUG-KEY SIGNING IS INTERNAL-TEST-ONLY. No production keystore is configured; production
  signing is a separate, unauthorized step. No signing credentials were created.

## 4. Required handset-reachable isolated backend URL

- Start the isolated test backend from the SAME revision as the client build:
  node scripts/arena20-boot-api.cjs   (at a6b77cefc5494a943a341bdaad14fca58daf519a;
  applies the 197 migrations to the configured loopback test database first)
- The APK must be built with EXPO_PUBLIC_API_URL=http://<REACHABLE-HOST>:<PORT> where
  <REACHABLE-HOST> is an address the handset can actually reach on the test network
  (LAN IP of the backend machine). example.invalid is a placeholder only and is never a
  runnable device URL.
- This is a runtime requirement, separate from APK compilation (compilation needs no
  handset and no backend).

## 5. The three known root-test failures (evidence)

Spec: test/postgres-acceptance.spec.ts — the only failing tests in the candidate's root
unit suite (3892/3895 passed; the 4 suites initially SIGKILLed by sandbox memory pressure
passed on serial re-run).

FAILURE 1 — "finds every isolated suite claimed by the separate CI runner" (line 49)
  expect(received).toBe(expected) — Expected: 16, Received: 17
FAILURE 2 — "reports an isolated suite as unclaimed when its script is absent" (line 84)
  expect(received).toBe(expected) — Expected: 16, Received: 17
FAILURE 3 — "reports a suite as unclaimed when CI stops invoking its script" (line 100)
  expect(received).toBe(expected) — Expected: 16, Received: 17

EVIDENCE / CLASSIFICATION
- Root cause: the isolated-PG suite count pin is 16 while 17 *.isolated-pg.test.ts files
  exist; the branch added test/arena20-bank-identity-saving.isolated-pg.test.ts and
  test/arena20-credential-compat.isolated-pg.test.ts without raising the pin.
- Pre-existing: the identical failure (same three assertions, same 16 vs 17) was reproduced
  at the parent branch head 6499766261bc302f20a1709278e6bb4a444bc4bd, before the candidate
  exclusion existed. It is unrelated to the agent-mobile exclusion and to the migration lab.
- Not silently patched: the candidate does not modify the pin; raising it to 17 is an
  owner decision in a separate authorized change.

## 6. 197-migration build candidate vs 199-migration lab result (do not conflate)

BUILD CANDIDATE (this transport)
- 197 migrations, head 1785753602006; NO 1302/1303; this is what any APK built per §2
  talks to. Backend revision a6b77cef… with this inventory.

LAB RESULT (experimental, NOT transportable)
- /tmp/mig-lab: isolated detached worktree combining this lineage's 197 + Arena 18's 1302
  + Arena 23's 1303 = 199 migrations. Proven to apply from empty on disposable namespaced
  PostgreSQL 18.4 databases (ledger evidence EXIT=0) with unit 43/43 and PG 8/8 suites
  green AFTER lab-only reconciliation of additive companion hunks and mechanical pins.
- The lab is excluded from this branch and from the candidate. Migration compatibility of
  the 199-chain is NOT governance acceptance; PR #116 / 7921721e remains INCOMPLETE,
  FAIL-CLOSED, NOT FOR MERGE; Arena 23's approval-to-revocation journey remains unfinished
  (1303 = storage foundation only).

## 7. Outstanding cross-owner decisions (D1–D4)

D1. Whether the Customer lineage adopts Arena 23's additive catalogue seed entries
    (customer.credentials.issue function + SUPER_ADMIN EXECUTE grant).
D2. Whether the Customer lineage adopts Arena 23's additive route-policy deny block
    (legacy credential mutations) and the issuance-policy tightening.
D3. Whether the Customer lineage ever adopts migrations 1302/1303 — and with them the five
    spec pin updates (migration-inventory, migration-chain, stage10, stage8,
    identity-renumber).
D4. The remaining non-failing divergences (customer-app.controller,
    rotate-initial-customer-credential.dto, production-readiness.service,
    arena4-customer-journey spec) stay Customer-owned as-is pending owner review.

None of D1–D4 were applied to arena/3be49e6b-monienaija or to this candidate. They stay
isolated in the lab findings (compatibility disposition document).

## 8. URLs

BRANCH
https://github.com/shyne240/monienaija/tree/arena/20-customer-build-candidate

COMMIT
https://github.com/shyne240/monienaija/commit/a6b77cefc5494a943a341bdaad14fca58daf519a
