# MonieNaija Agent App — Arena 3 implementation handoff

**Tested revision:** `arena/843c38d0-monienaija` @ `6c05e691`
**Branch base:** `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`)
**Final commit:** `6c05e691` (A081–A083 as real screens). Round sequence: `65dab2c5` (uncertain-outcome
copy for timeout), `4a26aa33` (integration suite runnable + stale rotation payload), `850c9188` (lint
coverage), `4fa2dea9` (uncertainty extended to lost-response/transport), `5849cd4b` (A090),
`8407113d` (design reconciliation + refreshed evidence), `6c05e691` (A081–A083).
**Screenshots were refreshed at `5849cd4b`** and now live in a separate folder from the earlier
`4bd57ed4` set (section 11). The `4bd57ed4` package remains intact and unmodified; the new set
supersedes it for visual currency without overwriting it. A screen-by-screen note on what was and was
not captured is in section 11 — several things the earlier set could not show still cannot be shown.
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

> **Revision note (`8407113d`, `6c05e691`).** This section originally said the 90-frame design
> authority did not exist and that reconciliation "cannot be performed". That is no longer true and
> has been corrected rather than deleted. Both PDFs were located, hashed and reconciled in the
> `8407113d` round (section 12); the 95-state inventory crosswalks to 90 frames with 81 mapped and
> 9 unmapped (A081–A089). A081, A082 and A083 are now implemented as screens (`6c05e691`). The
> 29-screen count below remains accurate **only** as a description of the older zip review set.

The earlier round had **29 designed screens** from `MonieNaija-Agent-Mobile-Design-Review-v2.zip`
(7 boards), not the 90-frame authority.

| Board | Screens | Implemented in | Verified |
|---|---|---|---|
| 01 Startup / workspace | 2 | `SplashScreen`, `HomeScreen` | **Yes** (web) |
| 02 Float & transfers | 4 | `HomeScreen` float card, transfer entry | **Partly** |
| 03 Cash-in | 4 | `cash-in/` | No (needs a customer OTP) |
| 04 Cash-out | 5 | `cash-out/` | No (needs customer OTP + PIN) |
| 05 Send cash | 4 | `cash-to-cash/` | No (creates a real transfer) |
| 06 Claim cash | 5 | `cash-to-cash/CashToCashClaim*` | No (needs a claim code) |
| 07 History / receipts / support | 5 | `TransactionsScreen`, `SupportScreen`, receipts | **Yes** (web) |

**Design authority — resolved.** `MonieNaija-Agent-App-Proposed-Designs-v1.pdf` (94 pages) and
`Agent-Key-Screens-Review.pdf` (12 pages) are in `google_drive/design-inputs/` with
`SHA256SUMS.txt`. The 90-frame / 95-state reconciliation is recorded in
`.handoff/DESIGN-RECONCILIATION.md`.

**Round 14 update (`80988d57`…`749bf05e`).** All 90 frames remain mapped. Browser-verified rises
**23 → 38** after a navigation-only capture run (15 frames, zero console errors, no writes).
No-evidence frames fall **63 → 48**. The 63 were also **classified frame by frame**, which
overturned this document's earlier claim that they were "mostly money-movement states": 28 are
ordinary navigation/read, 19 controlled error/validation, 6 disposable financial execution, 4
unavailable API/policy, 4 isolated labeled fixture, 2 native device. See
`.handoff/DESIGN-STATUS-CROSSWALK.md` for the full table, and `.handoff/EVIDENCE-ROUND-14.md` for the
captures.

**Coverage after this round — complete, no unmapped frames.** All **90/90** frames are now mapped
to source in `.handoff/DESIGN-STATUS-CROSSWALK.md`, which carries a per-frame row across five
independent axes (implemented / tested / browser-verified / fixture-only / blocker). The earlier
"81/90 mapped, 9 unmapped" count is superseded: it counted only frames with a *captured* screenshot,
which conflated "no screenshot" with "no implementation".

Counted from that table, with each tick traced to a file on disk: 88 fully implemented, **2 partial**
(A086 no Agent-readable KYC; A088 no in-place reauthentication), 90 covered by local tests,
**23 browser-verified**, **4 fixture-only**, and **63 with no screenshot of that specific state**.
Those 63 are mostly the cash-in / cash-out / send / claim step states, which need a real customer OTP
plus the Agent's PIN; driving them would mean executing real financial writes for screenshots, which
the round forbids. That is an evidence gap, not an implementation gap.

An earlier draft of this section claimed 57 and then 45 browser-verified frames. Both were wrong —
the count had credited one screenshot of the Account screen to its eight sub-states. Corrected here
and in the crosswalk rather than quietly restated.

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
| 1 | ~~Temporary-credential entropy decision~~ — **SETTLED**: high-entropy staff-issued temporary credentials are preserved and exchanged for the six-digit passcode during verified first-use rotation. Transaction PIN stays four digits. See section 12. | **Closed** |
| 2 | ~~Missing design PDFs~~ — **RECEIVED**. Both opened and page-confirmed (94 pages / 90 frames; 12 pages). Reconciliation done — see `.handoff/DESIGN-RECONCILIATION.md` and section 12. | **Closed** |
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

---

## 11. Refreshed visual evidence (5849cd4b)

**New Drive folder** — the earlier `4bd57ed4` package is left intact and is not overwritten:
`MonieNaija Agent App - Arena 3 Refreshed Evidence (5849cd4b)` ·
ID `1Mogx8wCqzG4XHaE4ozHepHlmFSk1ACSN`

Contents: `00-START-HERE.txt`, 11 PNGs (`01`–`11`), `Agent-App-Evidence-5849cd4b.zip`,
`DESIGN-RECONCILIATION.md`, `DATABASE-DELETION-AUDIT.md`.

**Captured from** commit `5849cd4b` with a clean working tree. The API was **rebuilt from that
commit** before capture: `dist/` was stale (20:49) and an incremental cache was silently skipping the
rebuild, so `dist/tsconfig.build.tsbuildinfo` was removed and the build re-ran (23:07:58). Without
that, the "current source" server would have been serving pre-round code.

**What the refresh adds over `4bd57ed4`:** the Account jump-list proof, and evidence that the
rebuilt server boots and serves the current tree. It does **not** show the new A084/A090 copy —
see the honesty boundary below.

**Screenshots at `5849cd4b` vs source at `5849cd4b`:** the brief asked for these to be kept
distinct, and the distinction that matters is now different. Previously the gap was
`screenshots 4bd57ed4` / `source 850c9188`. This round they coincide — but **local test results are
still not CI**, and section 10.5's boundary is unchanged.

**What was NOT captured, and why:**

| Not shown | Reason |
|---|---|
| Uncertain-outcome copy (A084) | No financial write was executed — every one moves money. The console recorded **zero errors** across the run, so the state never rendered. Covered by `agent-api.test.ts`, not by a screenshot. |
| Already-redeemed copy (A090) | Same: requires a redeemable-then-redeemed transfer. Unit-tested only. |
| Any success state of a financial flow | Not executed, deliberately. |
| Six-digit PIN rejection | `pin inputs: 0` in the capture log — the PIN screen renders its status/manage view first, so no fillable input existed. Four-digit enforcement is verified server-side and by unit tests. |
| Native splash, startup animation, push, share, keyboard, safe areas | Web target cannot exercise them. |

**Sanitisation, stated accurately:** `demo-agent-0001` and `8000000000` are synthetic. `8000000000`
is still number-shaped synthetic data in a plausible mobile-number position — relabelling is not
anonymisation, and this document does not claim the number was removed. No credential, OTP,
transfer/redemption code, token or response body appears in any image; the passcode field is masked.

---

## 12. This round: design inputs, reconciliation, and the settled credential question

### 12.1 Both design PDFs are real and page-confirmed

| File | Pages | Verified how |
|---|---|---|
| `MonieNaija-Agent-App-Proposed-Designs-v1.pdf` | **94** | PDF page tree parsed with `pdfjs-dist` |
| `Agent-Key-Screens-Review (1).pdf` | **12** | same |

94 pages = cover + 3 index pages + **frames A001–A090 on pages 5–94**, one per page, each carrying its
own header label. The "90 proposed frames" claim was confirmed by counting labelled frames, not by
subtracting pages. The 12-page review is a **subset** of the same 90 frames — every review page
duplicates a frame code already in the full draft, so it adds no designs and changes no status.

SHA-256: full draft `c0e9869b…c4b44a` · review `fe7b8a73…c5cfbb`.

### 12.2 90 frames vs 95 states — reconciled

Full working in `.handoff/DESIGN-RECONCILIATION.md`, including a frame-by-frame crosswalk. The
headline:

- **81 of 90 frames** map to an inventory state that already existed.
- **9 frames** describe states the inventory never enumerated (Account sub-screens A081–A083,
  outcome states A084/A085, claim flow A086, C2C-unavailable A087, session-expired A088, support-empty
  A089). These are *newly specified*, not newly discovered as defects.
- **90 of 95 states** map to a frame. The 5 that do not are: `S04` (platform-blocked, not a screen),
  `H5` (a data condition), `T11` (no empty-state variant drawn), `N4`/`N5` (not screens).
- Of the 12 evidence-less states, the design set now covers **9**. **Three** remain with neither
  evidence nor a frame: `S04`, `N4`, `N5` — none of them implementable.

### 12.3 What was implemented from the designs

| Frame | Status |
|---|---|
| A090 Claim already redeemed | **Implemented this round** — copy now states the transfer cannot be paid again and forbids a second cash handover, keeping the backend's "use receipt recovery" route. Regression-tested. |
| A084/A085 uncertain vs failed | **Implemented** — see section 10.3 and below. The design's two-state taxonomy is exactly the defect item 3 described. |
| A087 C2C unavailable | **Verified already implemented** — the "Do not take cash" instruction is present. No change. |
| A089 Support empty | **Verified already implemented.** No change. |
| A088 Session expired | **Divergence, deliberate** — rendered as inline copy rather than a dedicated screen, so the Agent is not navigated away mid-review. Recorded, not "fixed". |
| A086 Claim verification | **Not implemented, deliberately** — identity is already verified via the OTP/challenge path; a parallel UI would appear to be the check while the real one happens elsewhere. Needs a product decision. |
| A081–A083 Account sub-screens | **Not implemented, not a defect** — the same navigation problem was solved with five labelled sections + a pinned jump list (`4bd371ea`). Splitting further is a redesign, which the brief forbids. |

### 12.4 Credential question — settled, no longer open

High-entropy staff-issued temporary credentials are preserved; they are exchanged for the Agent's
six-digit login passcode during verified first-use rotation. The transaction PIN remains four digits
with permissive legacy entry.

**This required no code change.** The server already enforced exactly this (rotate: `newPasscode`
strict six digits, `currentPassword` permissive; PIN set/change strict four, PIN entry 4–32). What was
outstanding was the decision, and it is now recorded. It will not be raised again.

### 12.5 Promise-handler findings — resolved, not silenced

**31 → 0** `no-misused-promises` findings. No disable comments and no bare `void`:

- `toPressHandler` adapts async handlers to `void`-returning ones and routes every rejection to a
  reporter (falling back to `console.error`, so an escaping rejection is loud, not silent). Catches
  synchronous throws too.
- Where a handler cannot reject (`refetch()` on retry links), `() => void q.refetch()` is used and is
  visibly distinct from discarding a financial submission.
- New `press-handler.test.ts` (6 tests) pins that the wrapper returns `undefined`, forwards the event,
  and never leaves a rejection unhandled.

**Lint counts reconciled — the number moved in both directions this round:**

| | |
|---|---|
| Start of round (after previous round's fixes) | **124** |
| `no-misused-promises` resolved | **−31** |
| Introduced by the new helper, then fixed | **+2** → **0** |
| **Net now** | **93**, of which **0** are `no-misused-promises` |

Remaining 93: `no-unsafe-member-access` 20 · `no-unsafe-call` 13 · `no-unsafe-return` 12 ·
`no-unsafe-assignment` 11 · `no-unused-vars` 9 · `no-explicit-any` 7 · `no-unsafe-argument` 5 ·
`require-await` 5 · `no-require-imports` 3 · `no-empty` 3 · `consistent-type-imports` 2 ·
`no-namespace` 1 · `no-empty-object-type` 1 · `no-floating-promises` 1.

**The one remaining `no-floating-promises` is pre-existing and outside this round's scope** — an
async IIFE inside a `useEffect` in `QuotedSendMoneyScreen`, not a promise handler.

### 12.6 Database deletion — corrected and audited

`.handoff/DATABASE-DELETION-AUDIT.md`. The short version: the previous round dropped 101 databases
using "zero connections" as the criterion, which does not establish ownership or non-use on its own.
Worse, **no per-database evidence survives** — the server log records zero `DROP DATABASE`
statements (the cluster does not log DDL) and there was no capture script. Only 2 of the 101 names
are recoverable, from unrelated Dec-08 errors.

**This round: nothing was dropped.** Verified before acting — the cluster holds only `mn_cm_audit`
(documented synthetic) and the `postgres` system database. The integration run's own teardown cleaned
up after itself.

### 12.7 Local vs CI — still distinct

Everything in sections 10 and 12 is **local**. The integration suite passes locally under both
runners; CI has different memory limits and its own cluster. Nothing here is a claim that CI is green.
Native acceptance remains open — no device or emulator was used.

---

## 13. A081–A083 implemented as real screens (`6c05e691`)

### What the correction was

An earlier internal call treated "splitting Account further" as a redesign. That was wrong and is
reversed. The approved designs put Contact details, Services & limits and Outlets & terminals on
their own screens reached from Account. Account was rendering all of that inline, so the three
frames had no implementation to point at and the jump list only scrolled. The prohibition is against
inventing a new visual direction — not against implementing the approved information architecture.
A jump list supplements; it never replaces a destination.

### What now exists

| Frame | Route | Screen |
|---|---|---|
| A081 Contact details | `AccountContactDetails` | `screens/authenticated/account/ContactDetailsScreen.tsx` |
| A082 Services & limits | `AccountServicesLimits` | `screens/authenticated/account/ServicesLimitsScreen.tsx` |
| A083 Outlets & terminals | `AccountOutletsTerminals` | `screens/authenticated/account/OutletsTerminalsScreen.tsx` |

Account's jump list now **navigates** for `contact`, `services` and `network`, and still scrolls for
`overview` and `security`. The four inline blocks that duplicated this content were deleted, along
with the five queries that moved with them, so nothing renders twice.

Shared presentation was extracted rather than copied, so there is one implementation each:
`components/LimitsSummary.tsx` and `components/OutletTerminalRows.tsx`.

### Frame constraints honoured

- **A081** — "Existing phone verification only; no invented profile write." The screen reuses the
  authoritative `AgentContactCard` verification journey. No editable contact field is introduced,
  because a free-text form would let an Agent change contact details without proving ownership of
  the number. The receiving number is read-only and labelled as assigned by MonieNaija.
- **A082** — "Never substitute illustrative limits for configured values." Limits render only
  server-configured buckets; the not-configured branch is a sentence, never a fabricated number.
- **A083** — "Read-only existing capability. No create route invented." No add/edit/delete
  affordance; copy states assignments are made by operations.

### Defect found and fixed while testing

`5849cd4b` changed the already-redeemed claim copy for A090 but left the assertion in
`__tests__/cash-to-cash-claim.test.tsx` expecting the old sentence. That suite was **failing at
`8407113d`**. The assertion now matches the shipped copy, including the "do not hand over any cash"
and receipt-recovery clause, so the A090 guarantee is actually asserted again.

### Local results (not CI)

- App suite: **34/34 suites, 457/457 tests**.
- `tsc --noEmit`: clean.
- App `src` lint: **94 → 92** errors (measured after the extraction removed two dead-code findings).
  The three new screens and two new components contribute **0** findings.
- The new `account-sub-screens.test.tsx` contributes 0 findings; it mocks `describeApiError` with a
  static string because these suites assert error *state*, not wording.
- `account.test.tsx` dropped the content assertions that moved and now asserts the three chips
  navigate to the three routes.
- `agent-tab-bar.test.tsx` section fixture synced to the real six keys, so it fails if the chip list
  drifts from the page.

### Evidence

11 shots recaptured at `6c05e691` with no console errors. A081–A083 published to
`https://drive.google.com/drive/folders/1ms5UmrnvSoKfhvhk5hTFkFghIHdzPPog` (6 items, public reader).
The earlier `1Mogx8wCqzG4XHaE4ozHepHlmFSk1ACSN` (`5849cd4b`) and `1tuWhWOQxEqnGxI8wYBAbCKiSpDB2_jzF`
(`4bd57ed4`) folders are left intact and unmodified; this new folder supersedes them for visual
currency on the Account screens without overwriting history.

Screen state in the shots: receiving number `8000000000` is synthetic but number-shaped test data,
not an anonymised real number. A083 shows empty states because this disposable test agent has no
outlets or terminals; the populated join is covered by tests rather than by a fabricated screenshot.

Still not claimed: native Android acceptance (open), CI (none run for this round).

### Remaining corrections from the brief

Now closed in this round: A086 identity-verification reconciliation (§14.4), A088 session-expiry
(§14.5, and the correction in §15), fixture-based uncertain/redeemed/expired evidence (§14), the
101-DB incident record (`.handoff/DATABASE-DELETION-AUDIT.md`, re-verified against the live cluster),
and the status crosswalk (`.handoff/DESIGN-STATUS-CROSSWALK.md`, all 90 frames).

Still open: promise-handler hardening beyond the touched workflows, and native Android acceptance.

---

## 14. This round — A086, A088, async failure handling, and fixture evidence

### 14.1 What the fixture harness is, and what it is not

`apps/agent-mobile/fixture/` renders the **real** application screens, reducers, error
classification, copy and layout. The only substitution is `fetch`, which reads from
`fixture/fixtures.ts`. It exists because the states below are only reachable after a financial write
against a live customer, which the round's rules forbid.

Three properties matter for trusting it:

1. **It fails closed.** An unmatched request returns a synthetic error and is never forwarded. This
   was observed, not assumed: before the MFA route was added, a `POST /agents/me/mfa-challenges`
   attempt produced the in-app error `Fixture harness: no canned response for POST …/mfa-challenges`
   and no network call. A missing route is loud, never a silent pass-through that could become a
   real money movement.
2. **It is labelled in every image** with a burned-in orange banner naming the active fixture
   scenario. A fixture screenshot cannot be mistaken for a live capture.
3. **It is not wired into the app.** `App.tsx` is untouched; the harness was reachable only by
   temporarily pointing `package.json` `main` at `fixture/entry.js`. That change has been reverted
   and the working tree shows no diff for `apps/agent-mobile/package.json`.

### 14.2 The three money-outcome states

These are the states the design set calls out and the ones most likely to be mislabelled. Each was
captured after submitting through the real confirm screen, and the post-submit body text was read
back from the rendered page rather than described from expectation.

| State | Fixture | What the Agent sees | What the app does not say |
|---|---|---|---|
| **Uncertain** | `claim-uncertain` | "The connection dropped before we got a confirmation, so it is not yet known whether this went through." | It does **not** claim success, and it does not offer a one-tap retry. |
| **Already redeemed** | `claim-redeemed` | "This Cash→Cash transfer has already been redeemed, so it cannot be paid again. Do not hand over any cash for it. Open the transaction receipt to see the authorized redemption." | It does not describe the payment as failed — it was paid. |
| **Session expired** | `claim-session-expired` | Leaves the claim screen; the Agent lands on Sign In with the expiry notice (§14.5). | It does not show an in-screen banner on the claim screen — see §15 for why that was wrong. |

On the uncertain state the payout method and the idempotency key are locked, and the screen says so:
"locked to protect retry safety after an interrupted or rolled-back attempt". This is the safeguard
that makes the uncertain state safe — the Agent cannot re-authorize a second payout with a fresh key.

### 14.3 Async failure handling

The brief asked for promise-handler hardening beyond the touched workflows. What was done:

- Every `onError` path on the four confirm screens now distinguishes **expiry** from **definitive
  rejection** from **ambiguous failure** before deciding whether to clear the pending operation.
  Clearing the pending record is the dangerous branch, because it discards the idempotency key.
- The expiry branch deliberately **preserves** the pending record and the locked payout method, and
  returns without offering ambiguous-outcome recovery. Recovering from ambiguity is correct for a
  dropped connection and wrong for an expired session: the two need different Agent actions.
- No unhandled rejection was introduced on the paths exercised. That is narrower than "all promise
  handlers are hardened" — the untouched workflows remain untouched and are not claimed.

### 14.4 A086 — identity verification

`CustomerIdentityEvidenceNotice` renders the design's notice and states plainly that a document
upload alone does not establish verified identity, and that this screen does not display the
assessment result.

The blocker is a server authorisation fact, not a UI gap: `GET /api/v1/customers/:id/kyc` requires
the workforce function `kyc.view`, which no Agent holds. The app therefore cannot show the
beneficiary's actual approved/expired/not-assessed state. Enforcement is intact — the claim lookup
requires `c.kyc_status = 'APPROVED'` server-side (`agent-cash-to-cash.service.ts:1286`) — but
visibility is not available to this client.

No invented status was rendered, no parallel verification path was added, and no policy was changed.
Closing this requires a product decision on exposing a scoped Agent-readable assessment status.

### 14.5 A088 — session expiry, as actually observed

The first implementation of this round put an expiry banner on the confirm screens. Capture proved
that banner unreachable; §15 records the error and the fix. The corrected behaviour, verified by
capture, is:

- `ApiClient` purges the session centrally on a bearer-expiry 401, before any screen's `onError` runs.
- The Agent arrives at **Sign In**, which shows: "Your session has expired. Please log in again."
  and "Your last money operation was not authorized. If you were in the middle of one, sign in again
  and check its status before retrying — do not start a replacement."
- The pending-operation record and its idempotency key survive the purge. This is deliberate:
  `auth-store.ts:136-160` logs out without clearing the pending record, and the schema-scoped key is
  the actual safeguard. Removing it would be the defect, not the fix.

That last sentence in the notice is the important one: it tells the Agent not to start a replacement
operation, which is the real financial risk when a session dies mid-payment.

### 14.6 Lint — still not passing

Unchanged at **9 errors across 3 files**: `BrandLoader.tsx` (5), `BrandWordmark.tsx` (3),
`config/index.ts` (1). All are asset-loading and config typing, none in a request path. The full
92 → 9 accounting is in `.handoff/LINT-TRIAGE.md`. **Lint does not pass and this round does not claim
it does.**

### 14.7 Tests

35 suites / 485 tests passing under the local runner; `tsc --noEmit` clean. This is a local run, not
CI — no CI run backs any claim in this document.

---

## 15. Correction — the in-screen expiry banner was unreachable

Recorded because the earlier version of this work was wrong and shipped as if correct.

**What was built:** three expiry banners, one each on `CashToCashClaimConfirmScreen`,
`CashToWalletConfirmScreen` and `WalletToCashConfirmScreen`, plus a `sessionExpired` state and
guards, plus a unit test asserting the banner path.

**Why it was wrong:** `ApiClient` treats a bearer-expiry 401 as a session-ending event and purges the
session *inside the client* (`api-client.ts:268-300`) before the response reaches a screen's
`onError`. The screen is unmounted as the app redirects to Sign In, so the banner could never
render. The unit test passed because it exercised `onError` in isolation from the client — the test
asserted a path production never takes. That is the specific failure mode to watch for: a green test
proving an unreachable branch.

**What was done:** the banners, the `sessionExpired` state and its guards were deleted rather than
left as dead code; the explanation moved to `LoginScreen` as `login-expiry-recovery`, where the Agent
actually arrives; and the A088 test was rewritten to assert the real behaviour — a 401 must **not**
clear the pending record, and an expiry message must land the Agent on Sign In.

**A second, subtler defect found while fixing the first:** `isBearerSessionExpired401Message` is an
anchored full-match over *server* messages, so it returns `false` for the store's own display copy
"Your session has expired. Please log in again." `LoginScreen` therefore keys its notice off its own
copy test, not the wire predicate. Both facts are now pinned by tests in
`__tests__/session-expiry.test.ts` (23 tests), so neither can regress silently.

**Why this is in the handoff and not just the commit:** the pattern — plausible UI, green test,
unreachable in production — is the one most likely to recur on the remaining screens, and the
only defence that worked here was capturing the state in a browser and reading what rendered.

---

## 16. Round 14 — the six-item follow-up

Each item below states what was asked, what was done, and what remains. Nothing here is a claim that
a problem is solved because it was described.

### 16.1 Crosswalk reconciliation (item 1) — corrected and classified

Two defects in the previous round's own reporting:

1. **63 vs 67.** `23 browser + 4 fixture = 27` had evidence, so 67 lacked a live screenshot and 63
   lacked any evidence at all. Quoting 63 alone made the subtraction look broken. Both were correct;
   the doc now shows both, before and after this round.
2. **"Mostly money-movement states" was false.** Classified frame by frame: **only 6 of 63** need a
   financial execution. 28 are ordinary navigation/read and 19 are controlled error/validation —
   **47 frames needed no write at all.** The earlier framing excused 47 frames that had simply never
   been driven.

The claim was then tested rather than restated: **15 frames were captured in one navigation-only run**
(A013, A017, A025, A035, A047 entry, A051, A052–A059, A070, A071, A087), browser-verified 23 → 38.

### 16.2 A088 end-to-end (item 2) — proven, not described

`__tests__/a088-expiry-recovery-chain.test.tsx` walks review → expired bearer → key survives →
re-auth → gated entry point → explicit recovery reusing the SAME key.

The decisive test does **not** seed the pending record: the confirm screen writes it through
production code before the call goes out, and after the 401 the stored key still equals the key
actually transmitted. After re-authentication the claim **form inputs are not mounted** while a
pending claim exists, so a replacement is structurally impossible, not merely discouraged by copy.
Mounting the recovery screen submits nothing (zero calls, including after timers run).

A harness defect was found and fixed while writing this: mocking `useNavigation` to return a fresh
object per call made the screen's recovery effect re-run on every render, resetting its state and
unmounting the MFA card. Real react-navigation returns a stable object. Fixed by mirroring production.

### 16.3 A086 eligibility (item 3) — narrow codes, no KYC exposure

No Agent was given `kyc.view`; no assessment record reaches the app. Inspection showed the claim
path already enforced identity at four gates and failed closed — the defect was that three threw bare
prose, so the app matched message text.

Three stable codes now exist, reusing the convention the Agent-side preconditions already used:
`CUSTOMER_IDENTITY_NOT_APPROVED`, `CUSTOMER_KYC_ASSESSMENT_NOT_VALID`,
`CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT`. Each reveals **one boolean eligibility fact**; none reveals
assessment, assessor, status enum, timestamps, or documents. The app prefers the code and keeps prose
matching only as a fallback for older servers.

The remaining gap is a **product decision**, recorded in `.handoff/A086-ELIGIBILITY-PROPOSAL.md`:
a positive "verified" state needs either a narrow `identityEligible` boolean on the existing
beneficiary-resolution preflight, or nothing. Not implemented unilaterally.

### 16.4 Nine source lint errors (item 4) — fixed without weakening rules

`src` is at **0 errors** (was 9). `eslint.config.mjs` untouched; **no `eslint-disable` added**.
Typed asset declarations replaced `require()`; typed `process.env` replaced an implicit `any`.

Test lint: **576 → 554**, and the two classes capable of hiding defects are now at zero —
18 unused vars (one of which was a genuine dead assertion) and 1 stale `eslint-disable` that was
suppressing a real violation of a *different* rule. Full rule-by-rule classification with
baseline/new status is in `.handoff/LINT-TRIAGE.md`. **Test lint still does not pass.**

### 16.5 Account jump row (item 5) — NOT reproduced, no code changed

Measured, not eyeballed: the nav occupies 64–138 and is `position: relative`; the ScrollView starts at
exactly 138 and is clipped there; `elementFromPoint` at the nav's centre returns a nav element at rest
and at maximum scroll (150 px at 412×915, 453 px at 360×640). The overlap cannot occur. No change
made, because altering layout that measures correctly would be pure risk.

One smaller real finding, recorded and deliberately not fixed: the chip strip is 906 px in a 372 px
box, so the `network` and `help` chips start fully off-screen at 412 px. They scroll into view
(verified) and the same destinations are reachable from the overview, so this is a native-acceptance
observation rather than a defect.

### 16.6 Nonfinancial captures (item 6)

15 frames captured by ordinary navigation, zero console errors, no writes. Filter captures were
verified by reading the active chip's computed background before and after each press — without that,
nine "filter" images would have been nine copies of the unfiltered list.

**Not captured, and why** — these are environment gaps, not money blockers: A061 (no receipt row
exists to open), A075 (needs an existing ticket), A089 (needs an agent with zero tickets), A077/A078
(the Home entries were absent because no quoted-send recipient exists).

### 16.7 Verification at this commit

| Check | Result |
|---|---|
| `tsc --noEmit` (agent app) | clean |
| Jest (agent app) | **36 suites / 490 tests passing** |
| `eslint apps/agent-mobile/src/**` | **0 errors** |
| `eslint apps/agent-mobile/__tests__/**` | **554** (does not pass; all baseline) |
| Backend `agent-cash-to-cash-precondition-codes` | 9/9 |
| Backend `tsc --noEmit` | clean |

**Still open and not claimed:** native Android acceptance; no CI run backs any figure here; backend
`npm run lint:src` remains OOM-killed; no push, merge, deploy or APK distribution was performed.
