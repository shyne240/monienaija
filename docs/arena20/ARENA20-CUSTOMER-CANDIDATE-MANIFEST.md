# ARENA 20 — Customer Build-Candidate Manifest (local ref; NOT pushed)

## 1. Candidate ref (awaiting separate transport authorization)

CANDIDATE_BRANCH
arena/20-customer-build-candidate (local only; no upstream; NOT pushed)

CANDIDATE_SHA
a6b77cefc5494a943a341bdaad14fca58daf519a

PARENT
6499766261bc302f20a1709278e6bb4a444bc4bd (the transported branch head)

COMMIT
"Customer build candidate: exclude alternative Agent implementation (apps/agent-mobile)"
— 11 files changed, 10 insertions, 1511 deletions.

BASE (branch root)
4e30e508ce405fdf19986cebc0d8f8ba6e1f440e

## 2. Inclusion / exclusion boundaries

INCLUDED (carried from the transported branch):
- Customer Mobile implementation + app dependency/lockfile changes
  (apps/customer-mobile: @expo/metro-runtime, @expo/vector-icons, expo-application,
  expo-device, expo-file-system, expo-notifications, expo-sharing, react-native-web;
  root: @sparticuz/chromium range change + puppeteer-core — capture harness only;
  both package-lock.json files; verified installed with npm ci, zero manifest drift).
- Shared backend (src/, test/, scripts/) including the push stack and Customer endpoints.
- Corrected Customer-only build docs and the explicit-mode app.config.js.
- Arena 20 documentation and capture evidence archives as transported.

EXCLUDED:
- Alternative Agent implementation: apps/agent-mobile restored to base 4e30e508
  (8 modified files reverted; 3 A088-added files removed: a088-expiry-recovery-chain.test.tsx,
  PendingOperationRecoveryScreen.tsx, session-expiry.ts). Verified:
  `git diff 4e30e508 -- apps/agent-mobile` = EMPTY (identical to base).
  The alternative lineage remains preserved on arena/3be49e6b-monienaija; the authoritative
  Agent application is Arena 3's arena/843c38d0-monienaija.
- Experimental migration lab: the199-migration candidate (1302/1303) and every lab-only
  reconciliation file live only in /tmp/mig-lab. Candidate keeps the Customer inventory:
  197 migrations, head 1785753602006-InstallationBindingSecret.ts.

## 3. Verification results (executed in an isolated worktree of the candidate)

CHECK 1 — installation: npm ci (root) EXIT=0 (1020 packages);
          npm ci (apps/customer-mobile) EXIT=0 (1191 packages); no lockfile/manifest drift.
CHECK 2 — push-disabled config: EXPO_PUSH_TEST_DISABLED=1 npx expo config --type public
          EXIT=0; resolved config has NO android.googleServicesFile, package
          ng.monienaija.customer, plugins [expo-notifications].
          Push-enabled (no flag) still FAILS CLEARLY (EXIT=1, "Refusing to silently
          downgrade push-enabled to push-disabled").
CHECK 3 — type checks: backend `npx tsc -p tsconfig.build.json --noEmit` EXIT=0;
          customer `npm run ts:check` (tsc) EXIT=0.
CHECK 4 — tests:
          - root unit suite: 3895 tests — 3892 passed; the only failures are the
            pre-existing postgres-acceptance count pin (see §4) plus4 suites initially
            SIGKILLed by sandbox memory pressure, all4 of which PASSED on serial re-run
            (environment-inventory, customer-authentication.service,
            controller-promise-contract, a7-product-notification-delivery.module).
          - customer unit suite: 41/41 suites, 405/405 tests PASSED (EXIT=0).

## 4. Pre-existing issue inherited from the parent branch (NOT caused by the candidate)

postgres-acceptance.spec.ts fails identically at parent 6499766261bc302f20a1709278e6bb4a444bc4bd:
isolated-PG suite count pinned at 16, discovered 17 (branch added
test/arena20-bank-identity-saving.isolated-pg.test.ts and
test/arena20-credential-compat.isolated-pg.test.ts; the count pin was not raised).
Verified byte-identical failure at the parent → pre-existing branch state, unrelated to the
agent-mobile exclusion. Owner decision: raise the pin to17 in a separate authorized change.
The candidate does not silently patch it.

## 5. Required revisions for a build from this candidate

CLIENT_REVISION
a6b77cefc5494a943a341bdaad14fca58daf519a

BACKEND_REVISION
a6b77cefc5494a943a341bdaad14fca58daf519a
(backend code byte-identical to 64997662… and ec68ce1f… — the candidate commit touched
only apps/agent-mobile)

MIGRATION_INVENTORY
197 files; head 1785753602006-InstallationBindingSecret.ts; start via
`node scripts/arena20-boot-api.cjs`; handset-reachable EXPO_PUBLIC_API_URL required
(example.invalid is a placeholder only).

## 6. APK facts (from generated Gradle inspection; unchanged by the exclusion)

- JavaScript bundling: `assembleDebug` does NOT embed JS (debuggableVariants default
  ["debug"] skips bundling). Self-contained, Metro-free variant = `./gradlew assembleRelease`
  (registers createBundleReleaseJsAndAssets via `export:embed`, Hermes, devEnabled=false).
  The intended APK therefore bundles JavaScript and launches without Metro.
- Signing (ACTUAL): generated buildTypes.debug AND buildTypes.release both sign with the
  template `android/app/debug.keystore` (standard android/androiddebugkey credentials).
  DEBUG-KEY SIGNING IS INTERNAL-TEST-ONLY — no production keystore configured; production
  signing is a separate, unauthorized step.
- Toolchain: JDK17, Gradle 8.10.2 wrapper, SDK platform-35 / build-tools 35.0.0,
  NDK 26.1.10909125; dependency network: services.gradle.org, Google Maven, Maven Central,
  jitpack.io. Not available in this sandbox (no JDK/SDK) — build runs on an authorized
  machine. Handset not required to compile.

## 7. Transport status

No push performed for this candidate (no additional push authorized).
Proposed transport (awaiting authorization):
ref:    refs/heads/arena/20-customer-build-candidate
sha:    a6b77cefc5494a943a341bdaad14fca58daf519a

No merge; no PR; no deployment; no APK distribution; lab and its findings preserved.
