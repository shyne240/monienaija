# Arena 3 — Agent test-APK candidate handoff (transport PUSHED at the authorized SHA)


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Sanitized. No secrets, tokens, signing material, keystore contents, APKs or source code are included.
The candidate commit was created in an isolated worktree and is now on `origin` at the authorized SHA.

**Status: authorized transport push DONE** — `refs/heads/handoff/agent3-test-apk` @
`9e3b6b8844039561b51b32d47763f78e43d05b52` is on `origin` (one new ref, exact SHA, no force).
No external build, no EAS upload, no signing for production, no distribution, no FCM, no merge.
See `TRANSPORT-AND-RECONCILIATION-EXECUTION.md` for the pre-push checks and the push record
(Drive doc `AGENT-ANDROID-TRANSPORT-EXECUTION-AND-RECONCILIATION-CANDIDATE`).

## 1. Base and candidate revisions

| Item | Value |
|---|---|
| Base commit (parent of the candidate) | **`354a0459aac4c64b528fc98950901ad392dbed95`** |
| Why this base | The **pushed tip** of `origin/arena/843c38d0-monienaija` — a documented, remote-reachable commit, so the one-commit candidate sits directly on top of it (changes only `apps/agent-mobile/**` relative to remote history). |
| Candidate branch (pushed) | `handoff/agent3-test-apk` → **`refs/heads/handoff/agent3-test-apk`** on `origin` |
| **Candidate commit (full SHA)** | **`9e3b6b8844039561b51b32d47763f78e43d05b52`** |
| Change scope | `apps/agent-mobile/**` only — **107 files** (`43 A`, `64 M`) |
| Source tree commit | App tree taken from `128e050fc11ef0c65fb15efc0acaa56ec7dccc4a` |
| **App subtree tree-SHA** | **`b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe`** — verified identical to the workspace HEAD app tree, 163 files |
| Candidate created in | isolated worktree `/tmp/arena3-candidate`, on the existing clone |

Verification commands:

```bash
git rev-parse handoff/agent3-test-apk                # 9e3b6b8844039561b51b32d47763f78e43d05b52
git rev-parse handoff/agent3-test-apk^               # 354a0459aac4c64b528fc98950901ad392dbed95
git rev-parse handoff/agent3-test-apk:apps/agent-mobile   # b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe
git diff --name-only 354a0459..handoff/agent3-test-apk -- . ':(exclude)apps/agent-mobile/**'   # empty
```

## 2. Dependency / workspace inspection (done before excluding anything)

"Agent-only" means **independently installable**, not just a copied directory:

| Check | Result |
|---|---|
| Root `package.json` `workspaces` | **None** |
| Root `package-lock.json` entries for `apps/*` | **0** (1071 packages, none under `apps/`) |
| `apps/agent-mobile/package.json` + `package-lock.json` | **Own lockfile** (lockfileVersion 3); no `file:`/`link:`/`workspace:` refs |
| App relative imports escaping the app directory | **0** |
| App `tsconfig.json` | extends `expo/tsconfig.base` only |
| CI install (`.github/workflows/ci.yml`) | `working-directory: apps/agent-mobile` → `npm ci` → `ts:check` → `test`; no root install |

**Required lockfile/dependency changes:** the app's own `package.json` adds 4 runtime dependencies —
`expo-application ~6.0.0`, `expo-crypto ~14.0.2`, `expo-device ~7.0.0`, `expo-notifications ^0.29.14` —
with the matching content-addressed `apps/agent-mobile/package-lock.json` (+445 lines). Both are
carried in the candidate. **No root dependency is required.**

**Excluded root wiring (dev-lint only, not an install/build dependency):** root `package.json`
`lint:agent-mobile` / `lint:agent-mobile:tests` scripts and the `eslint.config.mjs` Agent Mobile block
(commit `850c9188222f149ede9fad08d51110ac100e3e22`). Three dev scripts under
`apps/agent-mobile/scripts/` reference an absolute root `node_modules/pg` path; they are not referenced
by any package script, are not compile inputs, and were not run.

## 3. Changed-file manifest (candidate vs base)

**Included — `apps/agent-mobile/**` (107 files):** `43 added`, `64 modified`.
`app.json`, `eas.json`, `package.json`, `package-lock.json`, `tsconfig.json`, `A088-RECOVERY.md`,
`App.tsx`, `src/**`, `__tests__/**`, `fixture/**`, `scripts/**`, `assets/**` (1 changed).

**Excluded — shared/backend changes, with exact source SHAs:**

| Source commit | Excluded files (workspace HEAD blob SHA) |
|---|---|
| **`5ac7a0ecf81075c4e9c22af92ad14ce4171881b0`** — credential format | `src/agent-authentication/credential-format.ts` (new, `1a984371…`), `agent-authentication.controller.ts` (`af6f452b…`), `dto/{agent-login,change-transaction-pin,rotate-initial-credential,set-transaction-pin,verify-transaction-pin}.dto.ts`, `test/agent-credential-format.spec.ts`, `test/v1-agent-credentials-01.integration.spec.ts` |
| **`f62e0286fddd6ffe7d7cb5aa9db635e81c9e83ee`** — A086 preflight | `src/agent/identity-eligibility.service.ts` (new, `f02fc3e3…`), `agent-app.controller.ts` (`08bd1a1d…`), `agent-cash-to-cash-claim.service.ts` (`5928da42…`), `agent.module.ts` (`272413c8…`), `agent-cash-to-cash-claim-transaction.spec.ts`, `test/{agent-identity-eligibility,agent-identity-eligibility-preflight,agent-cash-to-cash-precondition-codes}.spec.ts` |
| **`f1285b4584275d20fca9edeffc8c949488412473`** — machine-readable refusals | `src/agent/agent-cash-to-cash-claim.service.ts`, `test/agent-cash-to-cash-precondition-codes.spec.ts` |
| **`4238b3116a3bbc3dbdbdfbb8b92edfdee5b071d8`** — A088 HTTP tests | `test/a088-session-expiry-recovery.integration.spec.ts` (new) |
| **`a7fb62dc44e6c300a620195dd9207b65972c4128`** — A088 semantics | `test/a088-session-semantics.integration.spec.ts` (new) |
| **`80988d57ad3c3ca981d36e7f23eb5b4a508b1239`** — lint config touch | `eslint.config.mjs` |
| **`850c9188222f149ede9fad08d51110ac100e3e22`** — lint wiring | `package.json` (root `f61d2ff0…`), `eslint.config.mjs` (`77472d74…`) |
| **`4a26aa33c343b7119d392aff44f349825c6e2ad7`** — credentials test | `test/v1-agent-credentials-01.integration.spec.ts` |

Earlier server work already on the base (not in this delta): agent identity/authorization, A088 recovery
endpoints, `agent-cash-to-cash-claim.service.ts` original shape, all 185 baseline migrations.

**Remaining untracked files:** the candidate worktree `/tmp/arena3-candidate` has **none** — `git status`
is clean after the commit and after `npm ci`/build checks. (The workspace checkout `/home/user/monienaija`
still has its pre-existing untracked scratch: `.handoff/CUSTOMER-MOBILE-*`, `.handoff/HANDOFF.md`,
`.handoff/MANIFEST.txt`, `.handoff/PUBLISH-MANIFEST.md`, `.handoff/combined-1ddb759b.patch`,
`.handoff/customer-mobile-1ddb759b.tar.gz`, `.review/`, `google_drive/`. None were touched or staged.)

## 4. Checks run **inside the candidate** (tied to `9e3b6b88`)

The candidate worktree has **no root `node_modules`** — everything ran from the candidate's own install.

| Check | Command | Result |
|---|---|---|
| Install | `cd apps/agent-mobile && npm ci` | **PASS** — 1106 packages, exit 0 |
| Types | `npm run ts:check` | **exit 0** |
| Unit tests | `npx jest --watchAll=false --runInBand` | **44 suites / 591 tests passed** |

## 5. Android build inspection (throwaway copy of the candidate; no JDK/SDK → no APK produced)

Generated with `EXPO_OFFLINE=1 npx expo prebuild --platform android --no-install` from a copy of the
candidate app tree. No Gradle task ran here (no JDK / Android SDK in this environment).

| Question | Verified answer | Evidence |
|---|---|---|
| **Chosen variant** | `release` (`:app:assembleRelease`); `buildType: apk` | `eas.json` `preview`/`testing` |
| **Embeds JavaScript?** | **YES** | `debuggableVariants` defaults to `['debug']` only, so the release variant runs `createReleaseJsAndAssets` → `expo export:embed --dev false`; `bundleAssetName` default `index.android.bundle`; `getUseDeveloperSupport() = BuildConfig.DEBUG` (false in release); no `expo-updates` installed; main manifest has no `usesCleartextTraffic` |
| **Launches without Metro?** | **YES** — release loads the embedded asset bundle, developer support off. **Caveat:** cannot be *observed* launching without a device (no handset here). | `MainApplication.kt`, `DefaultReactNativeHost`, RN Gradle plugin source |
| **Bundle produced from candidate** | `expo export:embed --platform android --dev false` → `index.android.bundle` **2,219,366 bytes**, 1079 modules; placeholder URL embedded; sha256 recorded below and in BUILD-READINESS-EVIDENCE.json | ran from candidate tree |
| **Hermes bytecode** | `hermesc -emit-binary -out …hbc` exit 0 → **3,057,734 bytes** (magic `c6 1f bc 03`) | ran from candidate tree |
| Bundle sha256 | `17ae60c0ba1c31a6176cffa83d2d6e0c547bd84af747518d8efcbf10f92879d9` (`index.android.bundle`) | `sha256sum` |
| Hermes `.hbc` sha256 | `9f1f0ed89a11ed32e498e029254f0c035833aca80d466641d46154c15876c68a` | `sha256sum` |
| **Actual signing config** | **release buildType → `signingConfigs.debug`** (`storeFile android/app/debug.keystore`, `keyAlias androiddebugkey`; the standard public debug-key credentials). **Not** a production keystore; debug keystore generated locally by prebuild. | generated `android/app/build.gradle` |
| `applicationId` / version | `ng.monienaija.agent` / versionCode 1 / versionName 1.0.0 | generated `build.gradle` |
| Toolchain in generated project | AGP 8.6.0, Gradle wrapper 8.10.2, Kotlin 1.9.25, compileSdk 35, targetSdk 34, minSdk 24, buildTools 35.0.0, NDK 26.1.10909125 | generated files |
| Google services / Firebase plugin | **Absent** (no `google-services.json`, no plugin) — push-disabled build | generated Gradle |
| Permissions in generated `AndroidManifest.xml` | `INTERNET`, `POST_NOTIFICATIONS`, `READ_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`, `WRITE_EXTERNAL_STORAGE` | generated manifest |

**Permission note (correction to the earlier "only POST_NOTIFICATIONS" wording):** `POST_NOTIFICATIONS` is
the only permission **declared in `app.json`**. Four more (`INTERNET`, `SYSTEM_ALERT_WINDOW`, `VIBRATE`,
`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`) are injected by Expo's prebuild **base manifest
template** (`@expo/config-plugins` `withAndroidBaseMods.js`), not by this app's config or code. They are
standard Expo defaults and no permission was added by this candidate. This is recorded as an
observation for the owner, not a change.

Artifacts are local `/tmp` only and were not uploaded anywhere. Recorded checksums:
`index.android.bundle` sha256 `17ae60c0ba1c31a6176cffa83d2d6e0c547bd84af747518d8efcbf10f92879d9`; Hermes `.hbc` sha256 `9f1f0ed89a11ed32e498e029254f0c035833aca80d466641d46154c15876c68a`.

## 6. Exact build command (push-disabled, debug-key-signed, test-only)

Run on an authorized machine with **JDK 17 + Android SDK 35 + NDK 26.1.10909125** (none exist here).
Replace the placeholder with the real handset-reachable **HTTPS** test API URL.

```bash
git fetch origin refs/heads/handoff/agent3-test-apk     # pushed at 9e3b6b88
git checkout -b handoff/agent3-test-apk FETCH_HEAD      # 9e3b6b8844039561b51b32d47763f78e43d05b52

cd apps/agent-mobile
npm ci                                                  # installs from the app's own lockfile

EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" \
  npx expo prebuild --platform android --clean

cd android
EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" \
  ./gradlew :app:assembleRelease
# output: android/app/build/outputs/apk/release/app-release.apk
```

- `EXPO_PUBLIC_*` is **inlined at bundle time** (the `prebuild` step's env does not matter for the
  value; the `gradlew` env does). The bundler sets `NODE_ENV=production` for a release bundle.
- The URL must be **HTTPS**: release builds do not allow cleartext HTTP (only the debug source set
  sets `usesCleartextTraffic="true"`).
- The APK is signed with the **debug keystore** — **test-only**. No production signing, no upload, no
  distribution.
- Do **not** add `google-services.json` (real FCM stays disabled). A push-disabled build cannot pass
  any `PD-` check.

## 6a. Build-operator handoff (Muse) — exact inputs

| Item | Exact value |
|---|---|
| Source revision | `refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52` (on `origin`, verified; parent `354a0459`) |
| Build command | `git fetch origin refs/heads/handoff/agent3-test-apk` → `git checkout -b handoff/agent3-test-apk FETCH_HEAD` → `cd apps/agent-mobile` → `npm ci` → `EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" npx expo prebuild --platform android --clean` → `cd android` → `EXPO_PUBLIC_API_URL="https://<REAL-ISOLATED-TEST-API>" ./gradlew :app:assembleRelease` |
| Output | `apps/agent-mobile/android/app/build/outputs/apk/release/app-release.apk` |
| Test-signing configuration | Release buildType signs with `signingConfigs.debug`: `storeFile android/app/debug.keystore`, `keyAlias androiddebugkey` (standard public debug key, generated locally by `expo prebuild`). **Test-only — not a production keystore; no upload, no distribution.** |
| Required backend URL | A **real handset-reachable HTTPS** isolated-test API origin, replacing the `.example.invalid` placeholder (`eas.json` `build.testing`). Must be HTTPS — release builds refuse cleartext. **Do not label a build with the placeholder device-ready.** |
| Which backend the URL points at | Either `a7fb62dc` (185 migrations, baseline contracts, push honestly unavailable) or the local reconciliation candidate `e0a21b97` once a backend owner publishes it (has push + baseline contracts). See §7. |
| Toolchain on the build machine | JDK 17, Android SDK 35, Build-Tools 35.0.0, NDK 26.1.10909125, Gradle wrapper 8.10.2; network for `npm ci` + Gradle wrapper |
| Push / Firebase | **Push-disabled**: do not add `google-services.json`, do not add the google-services plugin. A push-disabled APK cannot pass any `PD-` check. |

## 7. Backend compatibility — neither backend is the complete acceptance candidate

The candidate app talks to whichever backend URL it embeds. Route comparison of all **41** `api/v1/...`
paths extracted from the pushed client (`9e3b6b88:apps/agent-mobile/src`) against both revisions:
**all 41 are served by both**; the two revisions differ only in the push routes and the A086
path listed below (the candidate server serves 41/41 and adds 18 push/notification route-method
pairs on top of the baseline). (An earlier note said "31 endpoints / 30 served" — that count omitted
the contact, banking and support-ticket paths; corrected to 41/41.)

| Client capability | Baseline non-push `a7fb62dc` (185 migrations) | Arena 22 push `1d8669d7` (195 migrations) | Classification |
|---|---|---|---|
| Sign-in `POST /agents/sessions` (`{agentId, password}`, 1–1024) | present, accepts all legacy shapes | present, 1–1024 | **Compatible** |
| Transaction PIN set/verify/change (`pin`, `currentPin`, `newPin`) | present | present (4–32 chars; permissive) | **Compatible** (baseline enforces 4-digit on new PIN) |
| **Credential rotation** `POST /agents/credentials/rotate` | expects **`newPasscode`** (6 digits) | expects **`newPassword`** (8–128 chars); `whitelist + forbidNonWhitelisted` **rejects** `newPasscode` | **INCOMPATIBLE** on A22 — honest failure, weakens nothing; rotation requires the baseline |
| **A086 preflight** `GET /me/transfer-recipient/identity-eligibility` | present | **404** | **Honest unavailable advisory** — client shows `UNABLE_TO_DETERMINE` (non-blocking, not "ineligible", no crash) |
| A088 recovery endpoints (cash-out / cash-to-cash recover) | present | present (identical controllers) | **Compatible** — both |
| Machine-readable `CUSTOMER_IDENTITY_NOT_APPROVED` (403) | present | absent (prose `ForbiddenException`, code not machine-readable) | **Degraded UX only** — claim is still refused; not an incompatible transaction contract |
| Push `POST/GET/DELETE /agents/me/push-tokens` | **404** (no controller, no table) | present | Missing on baseline — **honest unavailability**; a push-disabled APK returns `TOKEN_UNAVAILABLE` before any request |
| Push revocation/claim endpoints | absent | present | Push-only |

**Absent from Arena 22 (`1d8669d7`), by exact source commit:**
`5ac7a0ec` (credential format), `f62e0286` (A086 preflight), `f1285b45` (machine-readable refusals),
`4238b311` + `a7fb62dc` (A088 HTTP/semantics tests). All A088 recovery controllers are already identical.

**Verdict:** compilation is independent of backend. **Device acceptance (`A088-`, `GN-`, `DS-`, `NM-` and
the 6-digit/4-digit PIN + rotation checks) requires the baseline backend.** Push (`PD-`) requires
Arena 22. **Neither revision is the complete acceptance candidate**; do not merge them wholesale.

### Dependency integration plan — now partially EXECUTED locally (see §8)

1. **Integrate Arena 22's push work onto a backend branch** — the push controller/service, the 10 push
   migrations (`…1001`…`…2006`), notification defaults, route-policy/env additions — as a
   backend-reviewed merge; keep the baseline `agent-authentication` DTO contract (6-digit passcode /
   4-digit PIN, `newPasscode`). → **Done as a local-only merge `e134c3ee`, candidate HEAD `e0a21b97`.**
2. **Re-run the migration chain** on a disposable DB from 185 → 195 (ordered by numeric prefix; 2 before
   the baseline head `…1300`, 8 after). → **Run and passed (20 tests).**
3. **Run the legacy server suites** (A086, credential-format, A088) against the merged backend. → **Run
   and passed (see §8).**
4. **Status:** the local reconciliation candidate passes the checks in §8; it is **not pushed and not
   merged into any shared branch**, and until a backend owner reviews it the two configuration
   split below still applies to acceptance runs.

## 8. Local reconciliation candidate — EXECUTED (this round), local only

- Branch: `reconcile/agent-backend-arena22-push-scoped` (worktree `/tmp/reconcile-scoped`).
- Merge commit: `e134c3eec151d6edd42f86d874f0832d3f9d31ef` — a true merge of `1d8669d7` into `a7fb62dc`
  (parents `a7fb62dc` + `1d8669d7`), then narrowed to server scope: kept Arena 22's `src/**` and
  `test/**` plus `.env.example`, `.gitignore` and `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md`;
  reverted all `apps/admin-web/**`, all `apps/customer-mobile/**` and every other `docs/**` path to baseline.
- **Candidate HEAD: `e0a21b9732171c96c53fa4d3b92b90c544aa01a1`** — `e134c3ee` plus one test-only commit
  (`test/nigeria-mobile-money-admin-workflow.isolated-pg.test.ts`: 195-row migration ledger tail).
- Net diff vs baseline: **44 A / 48 M** (92 files: 89 + 3 companions). Migrations **185 → 195**; zero renames.
- Contracts kept: credential format (`newPasscode`), A086 preflight, `CUSTOMER_IDENTITY_NOT_APPROVED`,
  A088 suites; customer credential DTOs/services/controllers byte-identical to baseline; push arrived from
  the merged side; **41 of 41** client paths served.
- Checks on `e0a21b97`: `tsc --noEmit` **exit 0**; **16 unique unit suites / 159 tests**;
  **41 unique real-PostgreSQL integration suites / 714 tests**; 12 isolated-PG suites passed. Two isolated
  suites not completed (one OOM, one browser-leg timeout) and one pre-existing baseline failure
  (`kyc-tier-transition`, fails identically on `a7fb62dc`) — full detail in `BACKEND-RECONCILIATION-CANDIDATE-REVIEW.md`.
- One combined batch was killed by this sandbox's OOM (`exit 137`); the affected suites were re-run alone
  with `--max-old-space-size=3072` and passed.
- **Not pushed. Not merged into any shared branch.** Proposed transport ref (awaiting authorization):
  `refs/heads/handoff/agent3-backend-reconcile` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1`.
  Review by a backend owner is required before any acceptance run uses it.

## 9. What is NOT done (authorization gates)

- **Push done, nothing else.** `handoff/agent3-test-apk` (`9e3b6b88`) is on `origin` at the exact authorized SHA; no other ref was changed.
- **No APK was compiled** (no JDK/SDK/Gradle here); no external build/EAS upload; no account; no charge.
- **No production signing, no FCM, no distribution.**
- **All 32 native checks remain NOT PERFORMED (0 passed).**
- Nothing is merged into a shared branch. The backend reconciliation candidate is a **local**
  branch (`reconcile/agent-backend-arena22-push-scoped` @ `e0a21b97`), not pushed. Proposed transport
  ref: `refs/heads/handoff/agent3-backend-reconcile` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1`.

**Authorized transport (on `origin`):**
`refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52`
(parent `354a0459aac4c64b528fc98950901ad392dbed95`; app tree `b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe`).
