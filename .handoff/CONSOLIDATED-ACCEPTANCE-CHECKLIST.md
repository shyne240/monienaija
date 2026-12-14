# MonieNaija Agent App — consolidated acceptance checklist

**This document supersedes** `NATIVE-ANDROID-ACCEPTANCE.md`, `push/NATIVE-PUSH-ACCEPTANCE.md`
(already marked superseded), `A088-CLOSEOUT.md` and `push/DEVICE-CHECKS-OPEN.md` as the single
index of what is outstanding. Those files are **kept, not deleted** — each still holds the reasoning
and the per-check detail. Where this file and an older one disagree, this file is correct and the
older one's staleness is noted in §7.

Published 2026-12-05. All work local: nothing pushed, merged, deployed, activated or distributed.

---

## 0. Exact revisions

| Item | Value |
|---|---|
| **Client HEAD** | `a7fb62dc44e6c300a620195dd9207b65972c4128` — **A088 closeout, preserved** |
| A088 implementation commit | `df6e2a47` (client chain) |
| A088 server-contract evidence | `4238b311` |
| A088 chain + session semantics | `a7fb62dc` |
| Push token-rotation fix | `717dcc268f58559daa62a906425c83a778f0342a` |
| **Branch** | `arena/843c38d0-monienaija` |
| **Branch base** | `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`) |
| **Server tested** | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (`refs/heads/arena/b27181af-monienaija`) |

Client and server revisions are recorded above **once**, and every result below belongs to them.
No run in this document was performed against a different revision.

---

## How to read this

Two coverage axes that must never be collapsed into one number:

| Axis | Question it answers | What counts as evidence |
|---|---|---|
| **Implementation coverage** | Does the code exist and behave under test? | A committed test that asserts the behaviour, run green locally |
| **Acceptance coverage** | Has the behaviour been observed in the environment it ships in? | A device capture or device log from a real handset |

**A green test is not acceptance.** A mocked platform module is not a device. A fixture capture is
not a browser capture. This document marks implementation and acceptance in **separate columns**,
and §3 lists every acceptance item as OPEN — none of them is passed.

---

## 1. Implementation coverage — verified, local

Reused from existing runs. **No new test cycle was performed for this document.**

| Area | Result | Revision |
|---|---|---|
| Agent mobile suite | **44 suites / 589 tests PASS** | `a7fb62dc` |
| `tsc --noEmit` | clean | `a7fb62dc` |
| `eslint` on changed files | clean | `a7fb62dc` |
| A088 server recovery contract (real HTTP + real PostgreSQL) | **7 / 7 PASS** | `4238b311` |
| A088 session semantics (expiry vs revocation) | **4 / 4 PASS** | `a7fb62dc` |
| A088 recovery screen + post-sign-in routing | 15 tests (previously **zero**) | `a7fb62dc` |
| Push bridge registration | 8 tests | `717dcc26` |
| Push token-refresh lifecycle | 12 tests | `717dcc26` |
| Handover concurrency 2×2 | 12/12, 12/12, 2/12, 1/12 | Arena 22 |
| Fixture capture re-verification (after harness cleanup) | **9/9 held, 9/9 assertion-identical, 0 page errors** | `a7fb62dc` + harness cleanup |

### 1.1 Harness cleanup, and what it did not change

The committed fixture harness still carried three capture-time debug globals (`__a088Durable`,
`__a088Nav`, `__a088Fixture`): a polling readiness log, a `navigate` monkey-patch, a claim probe and a
seed snapshot. They were confined to `fixture/AppFixture.tsx`, were never reachable from `App.tsx`,
and never shipped — but they were scaffolding, not harness function, so they were removed.

Removing them was verified not to weaken the evidence:

| Assertion | Result |
|---|---|
| Production web export contains no fixture code | **confirmed** — `expo export` of `App.tsx` has **zero** matches for the harness or the globals |
| Harness bundle still contains the harness | confirmed |
| Harness bundle contains **no** `__a088*` globals | confirmed |
| Full suite still green after removal | **44 suites / 589 tests PASS** |
| `tsc --noEmit` / `eslint` | clean |
| **Capture run re-executed from the cleaned harness** | **9/9 held — 9/9 assertion payloads identical to the committed manifest, 0 page errors** |

The last row is the point: the published captures are reproducible from the committed source. The
globals were diagnostic only.

**One correction to the earlier record.** An earlier round described the `navigate` monkey-patch as
*required* to prove the chain. Re-running without it produced identical assertion payloads, so that
description was an overstatement and is retracted: the screen's rendered testIDs and copy are what
hold the chain, and they hold on their own.

The remaining pre-mount `setSeeded(true)` gate and the durable-storage stub are **function**, not
debug: the first orders the seeding ahead of the navigator mount, the second substitutes the durable
layer that `SecureStorage.getDurable` refuses to provide on web. Both are documented in the file.

Implementation coverage for A088 is **complete**: the approved chain (expiry → normal sign-in →
same-Agent ownership check → read-only reconciliation → existing result / honest pending / named
boundary) exists, is exercised at every link, and never submits money movement.

---

## 2. A088 — implementation vs acceptance

| Requirement | Implementation | Acceptance |
|---|---|---|
| Expiry blocks the money call, session purged, Agent returned to Sign In | **Verified** | OPEN (P-15) |
| Sign-in required, reason stated on Login | **Verified** | OPEN (P-16) |
| Pending operation and **original idempotency key** preserved | **Verified** | OPEN (P-17) |
| Post-auth claim scoped to the **same Agent** only | **Verified** | OPEN (P-18) |
| Different Agent sees / resumes / clears nothing | **Verified** | OPEN (P-18) |
| Allowlisted recovery destination, never route params | **Verified** | OPEN (P-19) |
| Read-only reconciliation, **no auto-submit or replay** | **Verified** | OPEN (P-20) |
| Completed → the **existing** result shown | **Verified** | OPEN (P-21) |
| Pending / unknown → status only, no second operation | **Verified** | OPEN (P-21) |
| PIN / MFA / recipient resolution preserved | **Verified** | OPEN (P-22) |
| Expired bearer credential **not** retained | **Verified** | OPEN (D-2) |
| `CASH_IN` honest boundary, no invented endpoint | **Verified** (boundary only) | **BLOCKED — D-1** |

**Every acceptance row is OPEN.** The implementation is done; the device evidence is not.

---

## 3. Outstanding acceptance items

### 3.1 Native durable-storage recovery — A088 / A086

**Why open in one line:** `SecureStorage.setDurable` throws `"Durable storage unavailable"` on web
**by design**, verified by executing the shipped modules in web resolution. So no recovery record can
exist in a web build, and the recovery screen is unreachable there by construction. Only a device can
show this working.

| # | Check | Pass criterion | Evidence required |
|---|---|---|---|
| D-1 | `getDurable` available on device | Claim/recovery form **mounts**; no "storage is unavailable" | Device screenshot |
| D-2 | Recovery record persists across restart | Kill app mid-flow, relaunch → record still present, **same** idempotency key | Two screenshots + restart |
| D-3 | Survives device reboot | Same record after power cycle | Screenshot |
| D-4 | `removeDurable` clears it | After a completed operation, no stale record on next launch | Screenshot |
| D-5 | **No silent volatile fallback** | Force a keystore failure → app **refuses**, does not pretend it saved | Screenshot of the refusal |

**D-5 is the important one.** The whole reason `getDurable` throws instead of degrading is that a
silent fallback would make "recovery record saved" a lie. Verify the refusal, not just the happy path.
No storage safeguard may be weakened to obtain these.

### 3.2 Physical push / device checks

These are the seven checks from `push/DEVICE-CHECKS-OPEN.md`, unchanged and still **zero performed**.
All are blocked by the same prerequisites in §4 (C-3, C-4, C-5).

| # | Check | Pass criterion |
|---|---|---|
| P-1 | Android 13+ runtime permission | `POST_NOTIFICATIONS` prompt appears **once**, after sign-in — never at cold start, never in a loop. Denial blocks nothing. |
| P-2 | Real FCM token acquisition | `getDevicePushTokenAsync` returns a token matching `^[A-Za-z0-9_:.-]{20,4096}$`; exactly **one** live `push_device_tokens` row with non-null `session_id` and `installation_binding_hash` |
| P-3 | Foreground delivery renders once | One banner, one tray entry, no duplicate handler. Suppressed entirely when signed in as a **different** Agent than the registered one. |
| P-4 | Backgrounded tap opens intended destination | Routes to the named destination; a money-movement destination opens **nothing**; no pre-populated recipient/amount |
| P-5 | Cold-start tap waits for session restore | Launches, restores, **then** routes — tap not dropped. No session → Sign In. After account switch, previous Agent's tap opens nothing. |
| P-6 | Token rotation updates the binding | Server's live row carries the rotated token; old token not addressable. **Code closed in `717dcc26`; device acceptance open** — a simulated FCM callback is not a native rotation. |
| P-7 | Restart and reinstall | Binding survives restart; reinstall retires the old row and produces exactly one new live row. Never two live rows for one installation. |

**Recording:** for each check record device model, Android version, app build, timestamp, expected vs
observed, and a screenshot of the tray **and** the resulting screen. A check without a device
screenshot is not device evidence.

### 3.3 Startup and motion — native-only

| # | Check | Pass criterion | Why a web build cannot show it |
|---|---|---|---|
| M-1 | Splash → sign-in transition (A001) | No white flash, no layout jump, brand mark holds position | Needs screen recording, first 3 s |
| M-2 | Loading GIF animates (A080) | Asset animates through frames — not one static frame | Web target never renders the GIF; splash lasts ~26 ms |
| M-3 | Cold start with no stored session | Lands on sign-in, no authenticated flash | Needs a real restart |

A still screenshot cannot satisfy M-1 or M-2. That is why A001-transition and A080 are native-only.

### 3.4 General native surface

| # | Check | Pass criterion |
|---|---|---|
| G-1 | Keyboard avoidance on claim and PIN forms | Focused field stays visible; submit never covered |
| G-2 | Safe areas (notch, gesture bar) | No content under system bars; tab bar clears the gesture area |
| G-3 | Native share sheet (A061) | "Share receipt (text)" opens the OS sheet with receipt text |
| G-4 | Six-digit passcode entry | Numeric keyboard; six digits accepted; four-digit PIN stays separate |
| G-5 | Back button / gesture | Back never returns to an authenticated screen after logout |
| G-6 | **Wrong-PIN 401 ≠ expiry** | Two wrong transaction PINs → session **not** purged, remains on screen |

G-6 is listed separately because it is the failure mode A088 exists to prevent: mistaking a wrong PIN
for an expired session would purge a live session and offer recovery for an operation that never
happened.

---

## 4. Open dependencies

| # | Dependency | Blocks |
|---|---|---|
| D-1 | **`CASH_IN` recovery contract does not exist.** Cash-In accepts an `Idempotency-Key` on `POST /agents/cash-in` but exposes no status endpoint (verified live: `POST /agents/cash-in/recover` → **404**). Both available workarounds — retrying the key, minting a new one — are the exact fork the mechanism exists to prevent. | `CASH_IN` recovery ahead of a completed state. The client shows the honest boundary and **does not infer failure**. Exact contract named in `apps/agent-mobile/A088-RECOVERY.md` §3. |
| C-3 | **Real Firebase project configuration** — project bound to `ng.monienaija.agent`, `google-services.json` in the build (verified: zero in the repository) | P-1 … P-7 |
| C-4 | **A physical Android handset.** An emulator is **refused** by the client, deliberately — a delivery failure on an emulator would prove nothing either way. | D-1 … D-5, P-1 … P-7, M-1 … M-3, G-1 … G-6 |
| C-5 | **Push provider activation** (APNs/FCM dispatch) and APK distribution | End-to-end delivery. Out of scope by instruction. |
| C-6 | A resolvable customer wallet (customer passing the KYC evidence gate) and authorisation to execute financial writes on a scratch DB | Success screens / receipts (not A088) |

**D-1 is a contract gap, not a client defect.** It is recorded here as a dependency because it cannot
be closed by any amount of client work or testing.

---

## 5. Defects — reported separately from acceptance

| # | Defect | Severity | Status |
|---|---|---|---|
| X-1 | Handover comment overstates the concurrency mechanism ("serialised by `FOR UPDATE`"); removing the lock leaves the race passing 12/12 | Low — behaviour correct, comment wrong | **Open, assigned to Arena 22.** Source not edited: this task was told not to touch that service. |
| X-2 | Single-retry ceiling on registration conflicts — a request losing the race twice surfaces 500 instead of 409 | Low — **not reachable in the shipped build** | Open, acknowledged in the Arena 22 handoff |

**No open implementation defect exists for A088.** The in-place return that earlier rounds carried as
a defect is implemented: the Agent returns from Sign In to reconciliation. There is deliberately no
"resume the editable form" affordance, because resuming an editable step requires the server contract
to establish it is safe — and for these operations the contract establishes the opposite.

---

## 6. Summary counts

| Bucket | Count |
|---|---|
| Implementation coverage, A088 | **complete** |
| Acceptance items OPEN — durable storage | 5 (D-1 … D-5) |
| Acceptance items OPEN — push/device | 7 (P-1 … P-7) |
| Acceptance items OPEN — motion | 3 (M-1 … M-3) |
| Acceptance items OPEN — general native | 6 (G-1 … G-6) |
| **Acceptance items OPEN — total** | **21** |
| **Acceptance items PASSED** | **0** |
| Open contract dependencies | 1 (D-1 CASH_IN) |
| Open environment dependencies | 4 (C-3, C-4, C-5, C-6) |
| Open implementation defects | 2 (X-1, X-2 — neither in A088) |

Zero acceptance items are passed. That is the honest number: this workspace has no physical device,
no Firebase configuration, and no authorisation to distribute an APK.

---

## 7. Corrections to earlier documents

Recorded so a reader who opens an older file is not misled:

| Older document | What is now stale |
|---|---|
| `NATIVE-ANDROID-ACCEPTANCE.md` | Built at `f62e0286` — stale revision. Its §6 states push is **not** in scope and "no `expo-notifications` dependency" — false since `717dcc26`; `expo-notifications@^0.29.14` is a dependency and push is implemented. Its **N21** says "expected to FAIL — no in-place reauthentication exists" — **now implemented**; the correct check is whether a device returns to reconciliation (P-18). |
| `push/NATIVE-PUSH-ACCEPTANCE.md` | Already marked SUPERSEDED at the top. Its "no push code exists" is false. Superseded again by this file. |
| `push/DEVICE-CHECKS-OPEN.md` | Still accurate for P-1 … P-7; absorbed here verbatim in meaning. |
| `A088-CLOSEOUT.md` | Says A088 is `partial` with "no in-place return". **Both superseded**: A088 is complete for implementation, and the return exists. |
| `push/ARENA4-CHECKLIST.md` | Its **A3** ("A088 partial, requires a product decision") is **closed** — no product decision is outstanding; the approved behaviour is implemented. Its B3 row "A088 in-place reauth" is closed for the same reason. |

---

## 8. What this document does not claim

- It does **not** mark any acceptance item passed. Zero device checks have been performed.
- It does **not** count mocked platform-module tests as native token rotation.
- It does **not** count fixture captures as browser or device evidence.
- It does **not** claim `CASH_IN` recovery works; the contract does not exist.
- It does **not** claim `FOR UPDATE` makes handover safe; the opposite is documented.
- It does **not** include a new test cycle — every result above is reused from an existing run.
