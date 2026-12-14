# Arena 3 — Missing-inputs & dependency checklist (Android test build), corrected


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Sanitized. No secrets, tokens, credentials, source, signing material or APKs.

**Revisions.** Client code HEAD `e31a32ba7f64219e24a57ba79f75c5b99e2790cd` (config-only commit
`88eb6677` above it); baseline backend `a7fb62dc44e6c300a620195dd9207b65972c4128` (185 migrations,
head `1785753601300-SharedCustomerDailyOutboundAllowance`); Arena 22 push-integrated backend
`1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (195 migrations, head
`1785753602006-InstallationBindingSecret`); branch `arena/843c38d0-monienaija` (base
`c1274bca7de93355e6bcf2a3be757e445d588607`, pushed tip `354a0459aac4c64b528fc98950901ad392dbed95`).
**Authorized transport candidate (pushed):** `refs/heads/handoff/agent3-test-apk` @
`9e3b6b8844039561b51b32d47763f78e43d05b52` on `origin`. **Local reconciliation candidate (NOT
pushed):** `reconcile/agent-backend-arena22-push-scoped` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (proposed transport ref `refs/heads/handoff/agent3-backend-reconcile`, not pushed).

**Reading rule.** `COMPILE` = needed to produce an installable APK. `ACCEPTANCE` = needed to actually
test it on a handset. `PUSH` = needed only to exercise push. These are three different things and are
kept separate.

## Correction: handset is ACCEPTANCE, not COMPILE

The previous edition placed "a physical Android handset" in the APK-build requirements. Corrected:
the APK compiles and installs without a handset. A handset gates **acceptance** (`DEP-3`), not
compilation.

## The five missing-input buckets (reclassified)

| # | Bucket | Missing input | Type | Needed for | Owner |
|---|---|---|---|---|---|
| 1 | Build account / access & signing custody | **Compile:** Android toolchain — JDK 17, Android SDK 35, Build-Tools 35.0.0, NDK 26.1.10909125, Gradle 8.10.2 (wrapper). Not in this sandbox. **Sign:** for a signed release APK only — an upload keystore + custody. An EAS account is **not** required for a local build. | COMPILE | Local `prebuild` + `gradlew assembleRelease` | Build/ops |
| 2 | Reachable test backend at exact revision/migrations | A real **HTTPS** URL reachable from a handset, replacing the `.example.invalid` placeholder in `eas.json → build.testing.env.EXPO_PUBLIC_API_URL` (the placeholder compiles but cannot authenticate), plus a disposable DB migrated to the chosen backend's head: baseline **185** (`1785753601300…`) or push-integrated **195** (`1785753602006…`). The in-repo `scripts/local-dev-api-server.js` binds 127.0.0.1 only and is unreachable from a handset. | COMPILE (URL) + ACCEPTANCE | Sign-in and every authenticated flow | Backend/test-env owner |
| 3 | Firebase app registration & `google-services.json` | A Firebase project bound to `ng.monienaija.agent`; `google-services.json` via `android.googleServicesFile`. Verified absent. | PUSH | `PD-1`…`PD-7` | Release/ops |
| 4 | Governed server-side FCM credentials | Server-side FCM credentials, plus a backend revision that owns the device-token table and `POST /api/v1/agents/me/push-tokens` — Arena 22's `1d8669d7`, or the local-only reconciliation candidate `e0a21b97` once reviewed. **Absent from this branch's tree.** | PUSH | `PD-2`…`PD-7` | Arena 22 / Release-ops |
| 5 | Physical Android device | A real handset. Emulator refused. | **ACCEPTANCE** | All 32 native checks | QA / device lab |

## The two test configurations (do not conflate)

| | Baseline non-push (achievable now) | Arena 22 push-integrated (not achievable now) |
|---|---|---|
| Backend revision | `a7fb62dc44e6c300a620195dd9207b65972c4128` | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` |
| Migrations | 185 · head `1785753601300-SharedCustomerDailyOutboundAllowance` | 195 · head `1785753602006-InstallationBindingSecret` |
| Push route/table | **absent** (honestly unavailable) | owned here (`agent-push-token.controller.ts`, `CreatePushDeviceTokens`) |
| A088 recovery endpoints | present | present (identical) |
| A086 identity preflight | **present** | **absent** — client degrades to `UNABLE_TO_DETERMINE` |
| Credential format (6-digit / 4-digit PIN) | present | **absent** |

No single existing backend revision carries **both** push and A086/PIN server work. A086 device checks
need the baseline; push needs Arena 22's. Both carry A088. **Update 2026-12-14:** a local-only
reconciliation candidate (`reconcile/agent-backend-arena22-push-scoped` @ `e0a21b97`) now carries both
— not pushed, not merged, pending backend-owner review; see `TRANSPORT-AND-RECONCILIATION-EXECUTION.md`.

## APK-build vs acceptance vs push — separation

- **COMPILE:** toolchain (bucket 1) + a real `EXPO_PUBLIC_API_URL` (bucket 2). Not Firebase, not a handset.
- **ACCEPTANCE:** physical handset (bucket 5) + reachable test backend (bucket 2).
- **PUSH:** Firebase + server credentials + the push-capable backend (buckets 3, 4).
- **Proof:** `expo prebuild --platform android` succeeded with no `google-services.json`; setting
  `googleServicesFile` fails prebuild immediately (`ENOENT`). A push-disabled APK builds and tests
  non-push native behaviour.

## Dependency checklist (existing IDs)

| ID | Dependency | Status | Blocks | Type |
|---|---|---|---|---|
| `DEP-1` | `CASH_IN` recovery contract does not exist | Open — server contract | `CASH_IN` recovery ahead of a completed state | Product + Arena 22 |
| `DEP-2` | Real Firebase config + `google-services.json` | Open — absent | `PD-1`…`PD-7` | PUSH |
| `DEP-3` | Physical Android handset (emulator refused) | **Open — reclassified as ACCEPTANCE, not COMPILE** | All 32 native checks | ACCEPTANCE |
| `DEP-4` | Push provider activation and APK distribution | Open — out of scope | End-to-end delivery | PUSH |
| `DEP-5` | Resolvable customer wallet (governed synthetic fixture) | Resolved | — | — |

## What is already in place

| Ready | Where |
|---|---|
| Package identity `ng.monienaija.agent`, version 1.0.0 / versionCode 1 | `apps/agent-mobile/app.json` |
| Fail-closed URL resolution | `src/config/index.ts` + 6 pinned tests |
| Internal APK `testing` profile extending `preview` (**placeholder, not runnable**) | `apps/agent-mobile/eas.json` |
| Native splash + in-app startup handoff (both `#FFFFFF`) | `app.json` + `SplashScreen.tsx` |
| `expo-notifications` config plugin (icon + `#0A3D25`) | `app.json` |
| Authorized transport candidate on `origin` (107 app files, exact SHA) | `refs/heads/handoff/agent3-test-apk` @ `9e3b6b88` |
| Offline prebuild validation | passed (throwaway copy) |
| Unit suite / type check | 44 suites / 591 tests passed · `tsc` exit 0 |

## Acceptance status

All 32 native checks **NOT PERFORMED (0 passed):** `DS-1`…`DS-5`, `PD-1`…`PD-7`, `NM-1`…`NM-3`,
`GN-1`…`GN-6`, `A088-1`…`A088-11`. Attempt order: `DEVICE-RUNBOOK.md`.
