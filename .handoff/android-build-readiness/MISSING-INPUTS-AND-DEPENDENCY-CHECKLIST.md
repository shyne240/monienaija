# Arena 3 — Missing-inputs & dependency checklist (Android test build)

Sanitized. No secrets, tokens, credentials, source, signing material or APKs.

**Revisions.** Client code HEAD `e31a32ba7f64219e24a57ba79f75c5b99e2790cd`; preserved lineage
`a7fb62dc44e6c300a620195dd9207b65972c4128`; server tested `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`;
branch `arena/843c38d0-monienaija` (base `c1274bca7de93355e6bcf2a3be757e445d588607`).

**Reading rule.** `APK-BUILD` = needed to produce an installable APK. `PUSH` = needed only to
exercise push. The two are separated on purpose: a push-disabled APK builds and tests non-push native
behaviour, so absent Firebase does **not** block APK prep.

## The five missing-input buckets

| # | Bucket | Missing input | Type | Needed for | Owner | Ready to run once supplied |
|---|---|---|---|---|---|---|
| 1 | Build account / access & signing custody | Android toolchain (JDK 17, Android SDK, Gradle) — none in this environment. For a *signed* release APK: an upload keystore plus custody. An EAS account is optional (no external upload this round). | APK-BUILD | Local `prebuild` + `gradlew assembleRelease` | Build/ops | Yes — build commands in `TEST-BUILD-READINESS.md` §4 |
| 2 | Reachable test backend at exact revision/migrations | A real **https** URL reachable from a physical handset for the isolated test API, replacing the placeholder in `eas.json → build.testing.env.EXPO_PUBLIC_API_URL`. Alternatively a scoped cleartext exception for a test build. Plus a disposable DB migrated to head `1785753601300-SharedCustomerDailyOutboundAllowance` (185 migrations). The in-repo `scripts/local-dev-api-server.js` binds 127.0.0.1 only and cannot be reached from a handset. | APK-BUILD | Sign-in and every authenticated flow | Backend/test-env owner | Yes |
| 3 | Firebase app registration & `google-services.json` | A Firebase project bound to `ng.monienaija.agent`, and `google-services.json` wired through `android.googleServicesFile`. **Verified absent** (0 files, no plugin; prebuild succeeds without it, and fails with `ENOENT` the moment `googleServicesFile` is set). | PUSH | `PD-1`…`PD-7` | Release/ops | Yes — but only after (1)(2) |
| 4 | Governed server-side FCM credentials | Server-side FCM credentials for the dispatcher, and a server-side device-token model + `POST /api/v1/agents/me/push-tokens`. **Neither the table nor the endpoint exists in this repository's `src/`** — they are Arena 22's server. | PUSH | `PD-2`…`PD-7` | Arena 22 / Release-ops | Yes — Arena 22 owns it |
| 5 | Physical Android device | A real handset. **An emulator is refused** by the client's own policy. | APK-BUILD + PUSH | All 32 native checks | QA / device lab | Yes |

## APK-build vs push-delivery — the separation, stated plainly

- **APK-BUILD (buckets 1, 2, 5):** the toolchain, a reachable isolated-test URL, a physical device.
  None of these is Firebase.
- **PUSH (buckets 3, 4):** Firebase registration + `google-services.json`, server-side FCM
  credentials and the device-token endpoint/table.
- **Empirical proof of separation (this round):** `expo prebuild --platform android` **succeeded**
  with no `google-services.json` and no google-services Gradle plugin; the only manifest difference
  was notification icon/colour metadata. A controlled prebuild that *sets* `googleServicesFile`
  failed immediately with `ENOENT` — so binding the file is what introduces the build-time Firebase
  requirement.

## Dependency checklist (existing IDs, unchanged)

| ID | Dependency | Status | Blocks | Type |
|---|---|---|---|---|
| `DEP-1` | `CASH_IN` recovery contract does not exist | Open — server contract, not client-fixable | `CASH_IN` recovery ahead of a completed state | Product + Arena 22 |
| `DEP-2` | Real Firebase project config + `google-services.json` | **Open** — confirmed absent (0 files) | `PD-1`…`PD-7` | PUSH |
| `DEP-3` | Physical Android handset (emulator refused) | **Open** | All 32 native checks | APK-BUILD + PUSH |
| `DEP-4` | Push provider activation and APK distribution | Open — out of scope this round | End-to-end delivery | PUSH |
| `DEP-5` | Resolvable customer wallet (governed synthetic fixture) | **Resolved** | — | — |

`DEP-2` is a PUSH dependency; it is **not** a blocker for building a push-disabled APK or for the
`DS-`, `NM-`, `GN-`, `A088-` (non-push) checks.

## What is already in place (not missing)

| Ready | Where |
|---|---|
| Package identity `ng.monienaija.agent`, version 1.0.0 / versionCode 1 | `apps/agent-mobile/app.json` |
| Fail-closed production URL resolution | `src/config/index.ts` + 6 pinned tests |
| Internal APK `testing` profile extending `preview` (placeholder URL) | `apps/agent-mobile/eas.json` |
| Native splash + in-app startup handoff (both `#FFFFFF`) | `app.json` + `SplashScreen.tsx` |
| `expo-notifications` config plugin (icon + `#0A3D25`) | `app.json` |
| Offline prebuild validation | passed (throwaway copy) |
| Unit suite / type check | 44 suites / 591 tests passed · `tsc` exit 0 |

## Acceptance status

All 32 native checks **NOT PERFORMED (0 passed):** `DS-1`…`DS-5`, `PD-1`…`PD-7`, `NM-1`…`NM-3`,
`GN-1`…`GN-6`, `A088-1`…`A088-11`. Attempt order: see `DEVICE-RUNBOOK.md`.
