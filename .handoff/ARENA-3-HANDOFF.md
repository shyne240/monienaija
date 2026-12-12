# MonieNaija Agent App — Arena 3 implementation handoff

**Tested revision:** `arena/843c38d0-monienaija` @ `850c9188`
**Branch base:** `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`)
**Final commit:** `850c9188` (lint coverage). Preceded by `65dab2c5` (uncertain-outcome copy),
`4a26aa33` (integration suite runnable + stale rotation payload), `6ef2b897` (splash asset).
**Screenshots were captured at `4bd57ed4`.** `6ef2b897` adds only an image file, `65dab2c5` changes
copy and an error field, `4a26aa33` and `850c9188` touch tests/lint. **No pixel changes since the
captures**, so the images remain accurate for the UI — but they are not screenshots of `850c9188`,
and this document never claims otherwise.
**Status:** implementation complete for the phases attempted; one security decision still owned by
the business; native Android acceptance still open.
**No push, no merge, no deploy, no production change, no APK.**

---

## 1. What already existed vs what changed

| Area | Before | Now |
|---|---|---|
| Home / History / Support / Account nav | Single stack, no tab bar, Account reachable only by push | Hand-built `AgentTabBar` on all four roots (`41f4fa57`) |
| Account page | One ~450-line scroll with 8 sections | Same content, five labelled sections + pinned jump list (`4bd371ea`) |
| Sign-in credential | Free-text "password", 8–128 | Six-digit passcode; legacy credentials still accepted at entry (`5ac7a0ec`) |
| Transaction PIN | Flexible length, mixed labels | Strict four digits on issue/change; permissive on entry (`5ac7a0ec`) |
| Sign-in field | Capped at 6 chars on the numeric branch — **truncated legacy credentials** | Permissive entry, up to the legacy maximum (`0a557a00`) |
| HTTP client | No timeout — **unreachable API hung the splash forever** | 20 s timeout → honest `NetworkError` (`0a557a00`) |
| Tab-root headers | Back chevron on all four tab roots | Leading affordance removed; pushed screens keep theirs (`0a557a00`) |
| Native splash | Black plate, dark-green wordmark, `#0A3D25` | Approved mark on page white, `#FFFFFF` (`dfee293d`) |
| First-use screen header | "Set Your New Password" | "Choose your passcode" (`dfee293d`) |

### Changed paths (this session's commits)

```
apps/agent-mobile/src/navigation/AppNavigator.tsx          modified
apps/agent-mobile/src/screens/authenticated/AccountScreen.tsx   modified
apps/agent-mobile/src/screens/unauthenticated/LoginScreen.tsx   modified
apps/agent-mobile/src/services/api-client.ts              modified
apps/agent-mobile/src/components/AccountSectionNav.tsx    added (4bd371ea)
apps/agent-mobile/src/components/AgentTabBar.tsx          added (41f4fa57)
apps/agent-mobile/assets/splash-logo.png                  added
apps/agent-mobile/app.json                                modified
apps/agent-mobile/__tests__/api-client.test.ts            modified
apps/agent-mobile/__tests__/credential-contract.test.tsx  modified
```
Backend (Phase A, `5ac7a0ec`): `src/agent-authentication/credential-format.ts` (new), all five DTOs,
`agent-authentication.controller.ts`, `test/agent-credential-format.spec.ts` (new).

---

## 2. Credential contract — enforced server-side

The rule is enforced in the request pipeline, not by the keyboard. Verified against a server built
from the current source tree on `:8113`:

| Request | Result |
|---|---|
| `newPassword: "SomeOldPassword1"` | **400** — `property newPassword should not exist` |
| `newPasscode: "48291"` (five digits) | **400** — `must be exactly 6 numeric digits` |
| `newPasscode: "246813"` with the legacy current credential | **200**, session issued |
| Sign in with `246813` | **200** |
| Sign in with the old `AuditAgent!2026` | **401** |

| Surface | Field | Rule |
|---|---|---|
| `AgentLoginDto` | `password` | permissive entry (1–1024) — legacy credentials must still work |
| `RotateInitialCredentialDto` | `currentPassword` | permissive entry |
| `RotateInitialCredentialDto` | `newPasscode` | **strict 6 digits** |
| `SetTransactionPinDto` | `pin` | **strict 4 digits** |
| `ChangeTransactionPinDto` | `currentPin` | permissive 4–32 (legacy longer PINs kept usable) |
| `ChangeTransactionPinDto` | `newPin` | **strict 4 digits** |
| `VerifyTransactionPinDto` | `pin` | permissive 4–32 |

Nothing truncates, converts or resets an existing credential. No Agent is locked out: the permissive
entry predicates accept a 16-character temporary credential, an older password, or a six-digit
passcode, and the server decides.

### Security decision still owned by the business — NOT decided here

`generateTemporaryCredential()` in `src/admin/admin-agent-credentials.controller.ts` still issues a
**16-character base64url** temporary credential (~96 bits). Switching issuance to six digits would
drop the guessing space to ~20 bits. Three options, none chosen:

- **(a)** accept ~20-bit issuance for staff-issued temporaries;
- **(b)** keep base64url temporaries and make the mandatory six-digit rotation unavoidable;
- **(c)** shorten the 72 h temporary TTL / force rotation harder.

This is documented in `src/agent-authentication/credential-format.ts`. Implemented as option (b)’s
neighbourhood only: rotation is already mandatory and enforced, but the TTL is unchanged.

---

## 3. Design-to-source coverage

Only **29 designed screens** were available, not the 90 frames / 95 states the brief names.

| Board | Screens | Implemented in | Verified |
|---|---|---|---|
| 01 Startup / workspace | 2 | `SplashScreen`, `HomeScreen` | **Yes** (web) |
| 02 Float & transfers | 4 | `HomeScreen` float card, transfer entry | **Partly** |
| 03 Cash-in | 4 | `cash-in/` | No (needs a customer OTP) |
| 04 Cash-out | 5 | `cash-out/` | No (needs customer OTP + PIN) |
| 05 Send cash | 4 | `cash-to-cash/` | No (creates a real transfer) |
| 06 Claim cash | 5 | `cash-to-cash/CashToCashClaim*` | No (needs a claim code) |
| 07 History / receipts / support | 5 | `TransactionsScreen`, `SupportScreen`, receipts | **Yes** (web) |

**Missing design authority — blocker.** `MonieNaija-Agent-App-Proposed-Designs-v1.pdf` and
`Agent-Key-Screens-Review.pdf` do not exist in the repository, the workspace, or Drive (searched
three ways). The only visual authority was `MonieNaija-Agent-Mobile-Design-Review-v2.zip`
(7 boards, 29 screens). The 90-frame / 95-state reconciliation **cannot be performed** and is not
claimed. States were implemented from the brief and the existing product, not from unseen frames.

---

## 4. Tests and results

| Suite | Result |
|---|---|
| `apps/agent-mobile` full Jest run | **32 suites / 439 tests pass** |
| `__tests__/api-client.test.ts` | 11/11 |
| `__tests__/credential-contract.test.tsx` | 13/13 |
| `__tests__/agent-tab-bar.test.tsx` | 14/14 |
| `test/agent-credential-format.spec.ts` (backend) | 19/19 |
| `npx tsc --noEmit` (agent-mobile) | clean |
| Nest production build from current source | succeeds |

**ESLint could not run on `apps/agent-mobile`.** The repository’s typed flat config does not cover
that app (`Error while loading rule '@typescript-eslint/await-thenable'` — no `parserOptions` for
those files). This is a pre-existing config gap, not a code fault, and it means **the Agent app has
no lint signal at all**. Type-checking is the only static gate. Flagged, not worked around.

**PostgreSQL integration suite not completed.** `test/v1-agent-credentials-01.integration.spec.ts`
ran for 25 minutes without finishing and was stopped. The credential write path was instead verified
end-to-end against a live server built from current source (section 2), which exercises the real
pipeline, repository and database. It is **not** a substitute for the integration suite re-running
green in CI.

---

## 5. Browser evidence — what is real and what it is not

Captured at 412×915 @2x against a server built from the source tree at **`4bd57ed4`** (the screenshots
predate `6ef2b897`, which only adds the splash PNG to git — no pixel changes), desktop Chromium
driving the Expo web build. Screens: startup GIF, sign-in, Home, History, Support, Account, all four
Account jumps, Transaction PIN status, PIN change form, PIN validation.

**This is the web build, not a device.** Concretely:

- Web has **no durable secure storage** (`isAvailable()` returns false for web), so session restore
  across a browser reload does not happen. That is a platform limitation, not a regression, and the
  splash was captured during the sign-in transition instead.
- Native splash, keyboard behaviour, safe areas, OS reduce-motion, secure storage across process
  restart, native sharing and push are **all untested**.
- No financial transaction was executed. The account used is a synthetic audit agent; **fixture
  state proves nothing about live financial execution.**

`SetTransactionPin`’s dynamic header (`route.params?.mode`) was exercised live: reached through
Account → Manage Transaction PIN → Change Transaction PIN, the header rendered **"Change PIN"**, not
the create-mode "Set PIN". That path is verified on web; the device rendering of the same option is
not.

**Defects found and fixed during this verification** (all three were invisible to unit tests):
the credential-truncating sign-in field, the unbounded request, and the tab-root back chevrons. A
fourth — the Account jump list scrolling out of reach — was found and fixed the same way.

---

## 6. Coordination

**Arena 22 (Agent push).** No push code, dependency or file exists in this tree yet
(`expo-notifications` is not installed, no `*push*`/`*notif*` source). Nothing was created in that
space, so no boundary was crossed. `AgentTabBar`, `AppNavigator`’s `RootStackParamList` and
`app.json` are the files push work will most likely want; they are committed cleanly and documented.

**Arena 20 (shared credentials, Customer App).** No file shared with Customer auth was touched. The
Agent contract lives in `src/agent-authentication/` and mirrors nothing from `src/customer-authentication/`.

**Shared infrastructure left running** — nothing stopped: `:8090` (Customer App), `:8095`, `:8096`
(admin proxy), `:4110`/`:4111`/`:4112` (audit backends), `:5173`.

---

## 7. Open items and owners

| # | Item | Owner |
|---|---|---|
| 1 | Temporary-credential entropy decision (section 2) | **Business / security owner** |
| 2 | Missing design PDFs — 90-frame reconciliation impossible | **Design / delivery owner** |
| 3 | Native Android acceptance: splash handoff, keyboard, safe areas, secure storage across restart, native share, push | **QA + Arena 22** |
| 4 | ~~ESLint has no coverage of `apps/agent-mobile`~~ — **closed**, see section 10. 124 pre-existing findings remain and need a decision on scope | **Repo tooling owner** |
| 5 | ~~Integration suite "stalled"~~ — **diagnosed and now green locally**, see section 10. Still needs a green CI run | **CI** |
| 6 | Support ticket references render the backend’s authoritative `SUP-<uuid>`; a short human-quotable reference may be wanted. **Not changed** — it is an operational identifier produced by `src/support/support.service.ts`, and inventing a client-side shortening would desynchronise the Agent’s copy from what staff quote on the phone | **Product decision** |

## 8. Exact next action

Two things, and only one is mine to keep doing:

1. **Hand section 7 items 1 and 2 to their owners.** The credential-entropy decision and the missing
   design PDFs both block further meaningful work and neither is a coding call.
2. **Get item 5 green in CI.** The suite is green locally under both runners (section 10). What is
   established is *local* execution; CI has different memory limits and its own cluster, so CI is the
   remaining unknown — and per the standing constraint this is not to be described as passing until
   CI says so. The one config change that would make it reliable everywhere (narrowing ts-jest for
   integration runs) is a repo-wide decision, not this task's.

---

## 9. Evidence publication

Folder: **MonieNaija Agent App - Arena 3 Evidence (4bd57ed4)**  — named for the revision the screenshots were taken on
ID `1tuWhWOQxEqnGxI8wYBAbCKiSpDB2_jzF`

Contents (16 items, verified by listing after upload):
`00-START-HERE.txt`, 13 numbered PNG screenshots, `Agent-App-Arena3-Walkthrough.pdf`
(13 pages, one screenshot per page), `design-to-source-coverage.md`.

**Sharing.** `make_public` returned `anyoneWithLink` / `reader`, and `list_permissions` confirms
two permissions: `anyone` = reader (`allowFileDiscovery: false`) and the owner. Owner-only write.

**Signed-out access is NOT verified.** This sandbox has no route to `drive.google.com` — every
request returned HTTP 000, so I could not fetch the folder or any file without a Google session.
The permission record says public, but that is the API's statement, not an observation of a
signed-out browser. Treat the link as **unverified for anonymous access** until someone opens it in
a private window and confirms.

**Exclusion check.** The upload set contains no credentials, OTPs, transfer or redemption codes,
tokens, or real personal data. The account used is a synthetic audit agent, and its reference and
receiving number were relabelled to `demo-agent-0001` / `8000000000` before the captures.
**Stated accurately: relabelling is not anonymisation.** `8000000000` is still number-shaped
synthetic data occupying a plausible Nigerian mobile-number position, and `demo-agent-0001` is still a
readable reference. Neither corresponds to a real person or phone line — the local row is a throwaway
fixture and nothing dials it — but the correct claim is "synthetic and not real", NOT "phone-shaped
data was removed". No credential, OTP, transfer or redemption code, or token is in any capture. The Agent UUID does still appear on
the Account screenshot as the demoted diagnostic row — it identifies a throwaway local row and
authorises nothing, but it is disclosed here rather than glossed over.

**Source stayed out of Drive.** Scripts, patches, source and the build tree live only in the
workspace; Drive holds nothing but the sanitised evidence above.

---

## 10. This round's verification — what was actually executed

No live checks were substituted for anything below. Every number here came from a command that ran on
revision `850c9188` in this workspace.

### 10.1 The integration suite was never hanging — it was being killed

Two independent faults were hiding each other. The first made the suite look like a timeout; only
after removing it did the second appear.

**Fault 1 — OOM during ts-jest compilation, before any test runs.**
`jest.integration.config.js` transforms with ts-jest and does **not** set `isolatedModules`, so the
whole Nest module graph is type-checked before the first `describe` executes. Sampled node RSS climbed
513 → 929 → 1293 → 1406 → 1456 MB while `MemAvailable` fell to 185 MB on this 3.94 GB box with **no
swap**, and the process was SIGKILLed at ~40 s having printed nothing. With the heap capped the death
becomes explicit rather than silent:

```
--max-old-space-size=1100
FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory
  20417 ms: Mark-Compact 1094.3 (1127.4) -> 1089.6 (1126.7) MB
```

So `--max-old-space-size`, `testTimeout`, and re-running unchanged were all the wrong lever — this is
compile-time memory, not test duration. The suite itself, once it can compile, runs in **38 s**.

**Fault 2 — roughly 3 GB of abandoned databases in the disposable cluster.**
Killed runs never reach teardown, so each one leaks a `mn_it_tpl_<runId>_<pid>` template. The cluster
had accumulated 39 templates (1105 MB) and 62 suite databases (1882 MB) — 101 databases, **all with
zero open connections**. Dropped all 101. Post-cleanup `MemAvailable` was ~2.0 GB.

**And then the actual defect, which only surfaced because the suite could finally run:**

```
test 4: .send({ agentId, currentPassword: temp, newPasscode: 'New-pass-12345' })
        expected 200 "OK", got 400 "Bad Request"
```

The Arena 3 contract requires exactly six numeric digits, so rotation rejected it and the assertion
below had been waiting on a success path that never executed. **This is the first evidence in this
project that the suite has ever actually run** — 15 of 16 passed on the first execution, and the one
failure was a stale fixture, now `'246813'`.

| Runner | Result |
|---|---|
| Direct Jest, `isolatedModules` off (verification-only config) | **16/16 pass**, 15.4 s compile + run |
| `npm run test:pg:bounded` (the real harness) | **16/16 pass**, 53.3 s, `memoryFailures:0`, `timeouts:0` |

```
PG_TEST_SUMMARY {"filesDiscovered":1,"batches":1,"passingBatches":1,"failingBatches":0,
  "memoryFailures":0,"timeouts":0,"suitesPassed":1,"testTallies":["16 passed, 16 total"]}
```

Required env, for the next person: `NODE_ENV=test`, `DB_HOST=127.0.0.1`, `DB_PORT=55441`,
`PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes`, and a run namespace in `/^[a-z][a-z0-9]{3,15}$/` — the
harness refuses to invent un-namespaced database names. Sweep `mn_it_%` after any killed run.

### 10.2 Agent Mobile now has lint coverage — using the repo's existing rules

`eslint.config.mjs` claimed only the backend's `src/**` and `test/**`, so the entire app was unlinted
and `tsc` was its only static gate. The app is now added with the **same** rule set and severity as
the backend, resolving its own `tsconfig.json`; no second opinion, no stylistic rules, no repo-wide
`--fix`. `npm run lint` still means the backend, so nothing about existing CI behaviour changes
silently — the app gets explicit scripts.

| | |
|---|---|
| Found on first run | **171 errors / 42 files** |
| Fixed (safe class only, `consistent-type-imports`) | **45**, import lines only, prettier re-run on the 4 files whose multi-line imports it reflowed |
| **Remaining** | **124** — all pre-existing, none introduced here |

Breakdown of the 124: `no-misused-promises` 31 · `no-unsafe-member-access` 20 · `no-unsafe-call` 13 ·
`no-unsafe-return` 12 · `no-unsafe-assignment` 11 · `no-unused-vars` 9 · `no-explicit-any` 7 ·
`no-unsafe-argument` 5 · `require-await` 5 · `no-require-imports` 3 · `no-empty` 3 ·
`consistent-type-imports` 2 (dynamic `import()`) · `no-namespace` 1 · `no-empty-object-type` 1 ·
`no-floating-promises` 1.

**Not auto-fixed, deliberately.** Most are `any` flowing out of `api-client`'s response parsing and
`await`-returning handlers passed to `onPress`; fixing them properly means changing types and wrapping
handlers. The 31 `no-misused-promises` are the ones worth doing next — they are real
unhandled-rejection risks in press handlers, not style. Reformatting the 17 app files that do not
match the repo's prettier config was **not** done: that churn is unrelated to this task.

**Backend lint is unaffected by the config change, and this was checked, not assumed.** Running
`npm run lint` end to end gets **killed** on this box — but it is killed identically with the
**pre-change** config restored from `6ef2b897`, so the OOM is pre-existing and environmental
(type-aware linting the whole backend exceeds the available memory). On a two-file backend subset both
configs exit 0 with no findings, confirming the new block changes nothing for backend paths.

### 10.3 A timed-out financial request is now reported as uncertain, not failed

`ApiClient`'s timeout was the right fix for a splash that hung forever, but every `NetworkError` was
rendered as *"No network connection. Check your connection and retry."* — which asserts that nothing
reached the server and that retrying is the next step. For a financial write neither is true: we
stopped listening, the server may already have posted, and inviting a retry can produce a second
payment for one operation.

`NetworkError` now carries `outcomeUnknown`, set **only** when our own timeout fires:

| Situation | Copy |
|---|---|
| Our timeout fired (money may have moved) | *The request timed out, so it is not yet known whether it went through. Do not start another one. Check your transactions, and contact support if it does not appear.* |
| Connection refused (nothing sent) | *No network connection. Check your connection and retry.* |

`describeCashToCashError`, `describeCashOutError` and `describeCashToCashClaimError` all fall through
to `describeApiError`, so one guarded branch covers every financial flow. `describeSupportError` and
`describeTransactionPinError` deliberately keep the plain copy — no money outcome, and calling a
support ticket "unknown" would be noise.

**Reconciliation is unchanged and still uses the original key.** `pending-operation.ts` persists the
key before the request and holds it until a confirmed result, so a retry of an uncertain operation
reuses the same key and the server can recognise the replay. This change makes the *copy* honest; it
does not touch idempotency. Covered by three added tests in `agent-api.test.ts`.

### 10.4 Regression status after all of the above

| Check | Result |
|---|---|
| `apps/agent-mobile` full Jest | **32 suites / 442 tests pass** (439 baseline + 3 new) |
| `agent-api.test.ts` | 38/38 |
| `api-client` + `agent-api` together | 49/49 |
| `tsc --noEmit` (app) | clean |
| `agent-credential-format.spec.ts` | **19/19** |
| `v1-agent-credentials-01` integration | **16/16** (section 10.1) |
| `npm run lint:agent-mobile` | runs; **124 pre-existing findings reported, 0 newly introduced** |
| `npm run lint` (backend) | **killed by the OOM above — pre-existing, reproduced on the pre-change config** |

### 10.5 Claims not made

- **CI is not claimed green.** The integration suite and the app tests passed *here*. CI has different
  memory limits and its own cluster.
- **Android is not claimed accepted.** Nothing was run on a device or emulator. Splash handoff,
  keyboard behaviour, safe areas, secure-storage restore across a restart, native share and push
  remain unexecuted — the web build cannot exercise them (`secure-storage.isAvailable()` is ios/android
  only, so the web target silently uses the in-memory fallback and has no session restore at all).
- **The row-4 fix is not claimed sufficient.** Bringing the app under lint surfaces 124 findings; the
  rule set now *runs*, which is the coverage gap being closed, but the app does not yet pass it.
- **The design inputs are still missing** and the 90-vs-95 reconciliation is still blocked (section 6).
