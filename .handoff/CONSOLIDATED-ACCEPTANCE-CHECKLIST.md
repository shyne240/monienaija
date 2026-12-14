# MonieNaija Agent App — consolidated acceptance checklist

**This document supersedes** `NATIVE-ANDROID-ACCEPTANCE.md`, `push/NATIVE-PUSH-ACCEPTANCE.md`
(already marked superseded), `A088-CLOSEOUT.md` and `push/DEVICE-CHECKS-OPEN.md` as the single index
of what is outstanding. Those files are **kept, not deleted** — each still holds the reasoning and
the per-check detail. Where this file and an older one disagree, this file is correct and the older
one's staleness is noted in §7.

Published 2026-12-05. All work local: nothing pushed, merged, deployed, activated or distributed.

**Identifier scheme.** Every item has a stable prefix, and no prefix is reused across sections:
`DS-` durable storage · `PD-` push/device · `NM-` native motion · `GN-` general native ·
`A088-` end-to-end A088 device checks · `DEP-` dependencies · `DEF-` code defects.

---

## 0. Exact revisions

| Item | Value |
|---|---|
| **Client code HEAD** — last commit touching application code | `e31a32ba7f64219e24a57ba79f75c5b99e2790cd` |
| Preserved lineage commit | `a7fb62dc44e6c300a620195dd9207b65972c4128` — still an ancestor |
| Documentation commits | sit above the code HEAD; the exact full HEAD is reported in the covering message |
| A088 implementation commit | `df6e2a47` (client chain) |
| A088 server-contract evidence | `4238b311` |
| A088 chain + session semantics | `a7fb62dc` |
| Push token-rotation fix | `717dcc268f58559daa62a906425c83a778f0342a` |
| **Branch** | `arena/843c38d0-monienaija` |
| **Branch base** | `c1274bca7de93355e6bcf2a3be757e445d588607` (`arena/5-main-web-integration`) |
| **Server tested** | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (`refs/heads/arena/b27181af-monienaija`) |

Client and server revisions are recorded **once**, above, and every result in this document belongs
to them. No run here was performed against a different revision.

---

## How to read this

Two coverage axes that must never be collapsed into one number:

| Axis | Question it answers | What counts as evidence |
|---|---|---|
| **Implementation coverage** | Does the code exist and behave under test? | A committed test that asserts the behaviour, run green locally |
| **Acceptance coverage** | Has the behaviour been observed in the environment it ships in? | A device capture or device log from a real handset |

**A green test is not acceptance.** A mocked platform module is not a device. A fixture capture is
not a browser capture. §1 states implementation coverage; §3 lists **every** acceptance item as
OPEN. None of them is passed.

---

## 1. Implementation coverage — verified, local

Reused from existing runs. **No new test cycle was performed for this document.**

| Area | Result | Revision |
|---|---|---|
| Agent mobile suite | **44 suites / 591 tests PASS** (589 at `a7fb62dc`, +2 for `DEF-3`) | `e31a32ba` |
| `tsc --noEmit` | clean | `a7fb62dc` |
| `eslint` on changed files | clean | `a7fb62dc` |
| A088 server recovery contract (real HTTP + real PostgreSQL) | **7 / 7 PASS** | `4238b311` |
| A088 session semantics (expiry vs revocation) | **4 / 4 PASS** | `a7fb62dc` |
| A088 recovery screen + post-sign-in routing | 15 tests (previously **zero**) | `a7fb62dc` |
| Push bridge registration | 8 tests | `717dcc26` |
| Push token-refresh lifecycle | 12 tests | `717dcc26` |
| Handover concurrency 2×2 | 12/12, 12/12, 2/12, 1/12 | Arena 22 |
| Fixture capture re-verification, after harness cleanup | **9/9 held, 9/9 assertion-identical, 0 page errors** | `96b98f31` |
| A088 post-sign-in recovery defect fix (`DEF-3`) | **2 new tests, both fail pre-fix, 591/591 PASS** | `e31a32ba` |

Implementation coverage for A088 is **complete**: the approved chain (expiry → normal sign-in →
same-Agent ownership check → read-only reconciliation → existing result / honest pending / named
boundary) exists, is exercised at every link, and never submits money movement.

### 1.1 Harness cleanup, and what it did not change

The committed fixture harness still carried three capture-time debug globals (`__a088Durable`,
`__a088Nav`, `__a088Fixture`): a polling readiness log, a `navigate` monkey-patch, a claim probe and a
seed snapshot. They were confined to `fixture/AppFixture.tsx`, were never reachable from `App.tsx`,
and never shipped — but they were scaffolding, not harness function, so they were removed.

Removing them was verified **not** to weaken the evidence:

| Assertion | Result |
|---|---|
| Production web export contains no fixture code | **confirmed** — `expo export` of the production entry has zero matches for the harness or the globals |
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

---

## 2. A088 — implementation vs acceptance

Requirements and their implementation are settled. The right-hand column names the device check in
§3.5 that would close each one; **every one of those checks is NOT PERFORMED.**

| Requirement | Implementation | Closed by |
|---|---|---|
| Expiry blocks the money call, session purged, Agent returned to Sign In | **Verified** | `A088-1` |
| Sign-in required, reason stated on Login | **Verified** | `A088-1` |
| Pending operation and **original idempotency key** preserved | **Verified** | `A088-2` |
| Post-auth claim scoped to the **same Agent** only | **Verified** | `A088-3` |
| Different Agent sees / resumes / clears nothing | **Verified** | `A088-4` |
| Allowlisted recovery destination, never route params | **Verified** | `A088-3` |
| Read-only reconciliation, **no auto-submit or replay** | **Verified** | `A088-5` |
| Completed → the **existing** result shown | **Verified** | `A088-6` |
| Pending / unknown → status only, no second operation | **Verified** | `A088-7` |
| PIN / MFA / recipient resolution preserved | **Verified** | `A088-8` |
| Expired bearer credential **not** retained | **Verified** | `A088-9` |
| **In-place return** from Sign In to reconciliation | **Verified** | `A088-10` |
| Wrong transaction PIN must **not** be treated as expiry | **Verified** | `A088-11` |
| `CASH_IN` honest boundary, no invented endpoint | **Verified** (boundary only) | `DEP-1` — **blocked** |

The implementation is done; the device evidence is not.

---

## 3. Outstanding acceptance items

### 3.1 Native durable-storage recovery — `DS-1` … `DS-5`

**Why open in one line:** `SecureStorage.setDurable` throws `"Durable storage unavailable"` on web
**by design**, verified by executing the shipped modules under web resolution. So no recovery record
can exist in a web build, and the recovery screen is unreachable there by construction. Only a
device can show this working.

| # | Check | Pass criterion | Evidence required |
|---|---|---|---|
| `DS-1` | `getDurable` available on device | Claim/recovery form **mounts**; no "storage is unavailable" | Device screenshot |
| `DS-2` | Recovery record persists across restart | Kill the app mid-flow, relaunch → record still present with the **same** idempotency key | Two screenshots + restart |
| `DS-3` | Survives device reboot | Same record after a power cycle | Screenshot |
| `DS-4` | `removeDurable` clears it | After a completed operation, no stale record on next launch | Screenshot |
| `DS-5` | **No silent volatile fallback** | Force a keystore failure → the app **refuses**; it does not pretend it saved | Screenshot of the refusal |

**`DS-5` is the important one.** The whole reason `getDurable` throws instead of degrading is that a
silent fallback would make "recovery record saved" a lie. Verify the refusal, not just the happy
path. No storage safeguard may be weakened in order to obtain these captures.

### 3.2 Physical push / device checks — `PD-1` … `PD-7`

The seven checks from `push/DEVICE-CHECKS-OPEN.md`, unchanged and still **zero performed**. All are
blocked by the prerequisites in §4 (`DEP-2`, `DEP-3`, `DEP-4`).

| # | Check | Pass criterion |
|---|---|---|
| `PD-1` | Android 13+ runtime permission | `POST_NOTIFICATIONS` prompt appears **once**, after sign-in — never at cold start, never in a loop. Denial blocks nothing. |
| `PD-2` | Real FCM token acquisition | `getDevicePushTokenAsync` returns a token matching `^[A-Za-z0-9_:.-]{20,4096}$`; exactly **one** live `push_device_tokens` row with non-null `session_id` and `installation_binding_hash` |
| `PD-3` | Foreground delivery renders once | One banner, one tray entry, no duplicate handler. Suppressed entirely when signed in as a **different** Agent than the registered one. |
| `PD-4` | Backgrounded tap opens intended destination | Routes to the named destination; a money-movement destination opens **nothing**; no pre-populated recipient or amount |
| `PD-5` | Cold-start tap waits for session restore | Launches, restores, **then** routes — the tap is not dropped. No session → Sign In. After an account switch, the previous Agent's tap opens nothing. |
| `PD-6` | Token rotation updates the binding | The server's live row carries the rotated token; the old token is not addressable. **Code closed in `717dcc26`; device acceptance open** — a simulated FCM callback is not a native rotation. |
| `PD-7` | Restart and reinstall | Binding survives restart; reinstall retires the old row and produces exactly one new live row. Never two live rows for one installation. |

**Recording:** for each check record device model, Android version, app build, timestamp, expected vs
observed, and a screenshot of the tray **and** the resulting screen. A check without a device
screenshot is not device evidence.

### 3.3 Startup and motion — native-only — `NM-1` … `NM-3`

| # | Check | Pass criterion | Why a web build cannot show it |
|---|---|---|---|
| `NM-1` | Splash → sign-in transition (A001) | No white flash, no layout jump, brand mark holds position | Needs screen recording of the first 3 s |
| `NM-2` | Loading GIF animates (A080) | Asset animates through frames — not one static frame | Web target never renders the GIF; splash lasts ~26 ms |
| `NM-3` | Cold start with no stored session | Lands on sign-in with no authenticated flash | Needs a real restart |

A still screenshot cannot satisfy `NM-1` or `NM-2`. That is why the A001 transition and A080 are
native-only.

### 3.4 General native surface — `GN-1` … `GN-6`

| # | Check | Pass criterion |
|---|---|---|
| `GN-1` | Keyboard avoidance on claim and PIN forms | Focused field stays visible; submit is never covered |
| `GN-2` | Safe areas (notch, gesture bar) | No content under system bars; tab bar clears the gesture area |
| `GN-3` | Native share sheet (A061) | "Share receipt (text)" opens the OS sheet with the receipt text |
| `GN-4` | Six-digit passcode entry | Numeric keyboard; six digits accepted; the four-digit PIN stays separate |
| `GN-5` | Back button / gesture | Back never returns to an authenticated screen after logout |
| `GN-6` | **Wrong-PIN 401 ≠ expiry** | Two wrong transaction PINs → session **not** purged, Agent remains on screen |

### 3.5 A088 end-to-end on device — `A088-1` … `A088-11`

Each row's implementation is verified in §1; each row's **acceptance is OPEN**. These are the device
counterparts of the unit, integration and fixture evidence.

| # | Device check | Pass criterion |
|---|---|---|
| `A088-1` | Expiry → sign-in, with reason shown | Money call blocked; the Agent lands on Sign In and the notice names the expiry |
| `A088-2` | Recovery record survives the sign-in trip | After signing back in, the pending operation is still there with its **original** idempotency key |
| `A088-3` | Return targets the allowlisted destination | Landing screen is the reconciliation for that operation type, reached without any route parameter carrying an amount or recipient |
| `A088-4` | Different Agent | Sign in as a second Agent on the same device: nothing is shown, nothing is resumable, nothing is cleared |
| `A088-5` | **No auto-submit** | The reconciliation reads only. No money call is issued before the Agent explicitly acts |
| `A088-6` | Settled operation | Shows the **existing** result — not a new one, and not a retry |
| `A088-7` | Unknown outcome | Shows pending/unknown status only; no second operation is created |
| `A088-8` | PIN / MFA / recipient resolution | Still enforced on the recovering path; nothing is bypassed by having expired once |
| `A088-9` | Expired credential | The expired bearer token is not retained or replayed after reauthentication |
| `A088-10` | In-place return | From Sign In the Agent reaches reconciliation in the same session, with no dead end and no manual re-entry of the flow |
| `A088-11` | Wrong PIN ≠ expiry | A rejected transaction PIN does not purge the session and does not offer recovery |

`A088-11` and `GN-6` describe the same hazard from two directions: one asserts the client does not
mistake the rejection for expiry, the other asserts the session survives it. Both are open.

---

## 4. Dependencies

| # | Dependency | Blocks | Owner | Addressable now without a device? |
|---|---|---|---|---|
| `DEP-1` | **`CASH_IN` recovery contract does not exist.** Cash-In accepts an `Idempotency-Key` on `POST /agents/cash-in` but exposes no status endpoint (verified live: `POST /agents/cash-in/recover` → **404**). Both available workarounds — retrying the key, minting a new one — are the exact fork the mechanism exists to prevent. | `CASH_IN` recovery ahead of a completed state. The client shows the honest boundary and **does not infer failure**. | **Arena product + Arena 22 (server contract).** The client cannot close it: inventing the endpoint is out of scope and would be the invention this round was told not to make. | **NO** — it is a missing server contract, not an executable client change. A client change now would mean guessing the contract. |
| `DEP-2` | **Real Firebase project configuration** — a project bound to `ng.monienaija.agent` and a `google-services.json` in the build (verified: zero in the repository). | `PD-1` … `PD-7` | **Release/ops**, with Firebase project access. | **NO** — needs the real project and its credentials. |
| `DEP-3` | **A physical Android handset.** An emulator is **refused** by the client, deliberately — a delivery failure on an emulator would prove nothing either way. | `DS-1`…`DS-5`, `PD-1`…`PD-7`, `NM-1`…`NM-3`, `GN-1`…`GN-6`, `A088-1`…`A088-11` | **QA / device lab** | **NO** — this is the device dependency itself. |
| `DEP-4` | **Push provider activation** (APNs/FCM dispatch) and APK distribution | End-to-end delivery | **Release/ops.** Out of scope by instruction: this task performs no activation or distribution. | **NO** |
| `DEP-5` | **RESOLVED by the governed synthetic fixture.** A resolvable customer wallet (customer passing the KYC evidence gate) is supported by `test/support/governed-financial-fixture.ts` (`makeCustomerEligible`) + `test/support/kyc-test-fixtures.ts` (`makeCustomerFinanciallyEligible`), through the governed `CUSTOMER_INSTITUTION_ENROLMENT_CHANGE` workflow with `financialEligibility: 'ELIGIBLE'`. **Verified against a disposable PostgreSQL 18.4 cluster:** A16 #1 (customer-wallet claim, eligible) PASS, A16 #41 (Agent-cash claim, eligible) PASS, A16 #42 (refusal: no current approved assessment before OTP consumption) PASS, and the precondition-code contract 9/9 PASS. No KYC evidence was fabricated and no permission was broadened: the fixture composes accepted test seams (real consent/attempt/claim rows, governed tier policy, suite-installed evidence reader) and the gate itself still evaluates. | **No longer blocks — the acceptance case is met and evidenced** | **Arena 22 (fixtures)** — already supports it. | **YES — done.** Disposable cluster only; the shared `mn_cm_audit` database was not touched. |

**`DEP-5` was resolved this round** by the governed synthetic fixture, verified on a disposable cluster; see the row and §4.1.

**`DEP-1` is a contract gap, not a client defect.** It is recorded as a dependency because it cannot
be closed by any amount of client work or testing, and this round explicitly declined to invent the
endpoint.

### 4.1 `DEP-5` resolution — what was actually exercised

Disposable PostgreSQL 18.4 (embedded `@embedded-postgres/linux-x64`), loopback, port 55432, dropped
after. The shared `mn_cm_audit` database was not touched. Fixture: `GovernedFinancialFixture`
`makeCustomerEligible()` → `makeCustomerFinanciallyEligible()`, through the governed
`CUSTOMER_INSTITUTION_ENROLMENT_CHANGE` workflow.

| Case | Result |
|---|---|
| Customer-wallet claim, eligible customer (A16 #1) | **PASS** |
| Agent-cash claim, eligible customer (A16 #41) | **PASS** |
| Refusal — no current approved assessment, before OTP consumption (A16 #42) | **PASS** |
| Precondition machine-code contract (`agent-cash-to-cash-precondition-codes.spec.ts`) | **9/9 PASS** |

**No KYC evidence was fabricated and no permission was broadened.** The fixture composes accepted
test seams — real consent/attempt/claim rows, a governed tier policy seeded through maker/checker,
and a trusted-evidence reader the suite installs itself — and the eligibility gate still evaluates
and still refuses when it should. A16 #42 passing is what shows the gate was not bypassed: a
customer without a current approved assessment is refused before any OTP exists to consume.

**This resolves the dependency, not an A088 item.** `DEP-5` blocked success screens and receipts
(not A088); the 32 native checks are unaffected and remain NOT PERFORMED.


## 5. Defects — reported separately from acceptance

Each row carries an **owner** and whether it can be **addressed now without a physical device**.
"Addressable now" means only that the change is executable and verifiable by test in this
repository — it does **not** mean the fix is accepted on a device.

| # | Defect | Severity | Affected workflow | Owner | Addressable now without a device? | Status |
|---|---|---|---|---|---|---|
| `DEF-1` | Handover/claim comment claims the decision and the posting are "serialized against each other" under `FOR SHARE`. **What the test actually showed:** the tested schedules did not demonstrate that locking mechanism — the race still passed 12/12 with the lock removed, so on those schedules the lock was not what contained it. **What it does not show:** that the lock has no role in *other* schedules. Passing without a lock is not evidence the lock is unnecessary; it is evidence this test does not exercise it. | **Low** — behaviour correct, comment overstates what was tested | Agent cash-to-cash claim / handover (A15/A16). No money effect; it misleads the next reader about *why* the path is safe. | **Arena 22 (server)**. Not edited here: this task is scoped to the Agent client and was told not to touch that service. | **NO** — the file is outside this task's approved scope. The comment edit itself needs no device, but it is not this owner's file to change. | **Open, handed off** |
| `DEF-2` | **Unverified server concern, pending Arena 22 reproduction** — registered as `DEF-2` from the client side only. A push-registration request that loses the binding race twice is reported to surface `500` instead of `409`. **No reproduction in this workspace:** the server registration endpoint is not in this repository's tree, and the claim rests on reading the client contract, not on an observed server response. **Reachability is separate from provider activation:** the code path exists in the server regardless of whether a provider is activated — activation only removes the *observations* that would surface it to a user. "Not reachable in the shipped build" was therefore too strong: with no provider, no real registration is attempted, which is why it is unobserved, not why it cannot occur. | **Unverified** — severity cannot be set until reproduced | Android push registration (`PD-1`…`PD-7`) | **Arena 22 (server)** — owns both the endpoint and the reproduction. | **NO** — server-side; needs the endpoint and a real registration attempt. | **Open, handed off** |
| `DEF-3` | `usePostSignInRecovery` burned its one-shot offer **before** the claim settled, and the async IIFE had no `catch`. A claim that threw hid a pending operation for the rest of the app run even though the durable record still held it, and surfaced as an unhandled rejection. | **Medium** — fails *un*safe: the Agent silently loses an offer they were entitled to | A088 post-sign-in recovery (`A088-10`). Recovery is not *wrong*, it is **not offered**. | **This task (Agent client)** | **YES — and done.** Fixed in `e31a32ba`, with two tests that both fail against the pre-fix source. | **FIXED, local** |

**`DEF-3` is the only defect that was independently executable within this task's approved scope**,
and it has been fixed. The two that remain are both server-owner and both in Arena 22's service,
which this task must not edit. Of those two, **`DEF-1` is a confirmed comment defect** (only the
description is wrong) and **`DEF-2` is unverified pending reproduction** — it is not a confirmed
defect, and its severity is deliberately left unset.

**No open implementation defect now remains in the Agent client for A088.** The in-place return that
earlier rounds carried as a defect is implemented: the Agent returns from Sign In to reconciliation.
There is deliberately no "resume the editable form" affordance, because resuming an editable step
requires the server contract to establish that it is safe — and for these operations the contract
establishes the opposite.

## 6. Summary counts

| Bucket | Count |
|---|---|
| Implementation coverage, A088 | **complete** |
| Acceptance OPEN — durable storage (`DS-`) | 5 |
| Acceptance OPEN — push/device (`PD-`) | 7 |
| Acceptance OPEN — motion (`NM-`) | 3 |
| Acceptance OPEN — general native (`GN-`) | 6 |
| Acceptance OPEN — A088 end-to-end (`A088-`) | 11 |
| **Acceptance OPEN — total** | **32, all NOT PERFORMED** |
| **Acceptance PASSED** | **0** |
| Open dependencies (`DEP-`) | 4 — `DEP-1`…`DEP-4`; `DEP-5` **resolved** |
| Implementation defects open (`DEF-`) | 2 — `DEF-1` (comment), `DEF-2` (unverified server concern) |
| Implementation defects fixed this round (`DEF-`) | 1 — `DEF-3`, Agent client |

All 32 native checks are **NOT PERFORMED** — none has been exercised, and the `DEF-3` unit fix does not
change that: a test that a client *asks* to route is not a device that *did* route. That is the honest
number: this workspace has no physical device, no Firebase configuration, and no authorisation to
distribute an APK.

---

## 7. Corrections to earlier documents

Recorded so a reader who opens an older file is not misled:

| Older document | What is now stale |
|---|---|
| `NATIVE-ANDROID-ACCEPTANCE.md` | Built at `f62e0286` — stale revision. Its §6 states push is **not** in scope and "no `expo-notifications` dependency" — false since `717dcc26`; `expo-notifications@^0.29.14` is a dependency and push is implemented. Its **N21** says "expected to FAIL — no in-place reauthentication exists" — **now implemented**; that check is carried forward as `A088-10`. Bannered SUPERSEDED at the top. |
| `push/NATIVE-PUSH-ACCEPTANCE.md` | Already marked SUPERSEDED at the top. Its "no push code exists" is false. Superseded again by this file. |
| `push/DEVICE-CHECKS-OPEN.md` | Still accurate; its seven checks are carried forward as `PD-1` … `PD-7`. |
| `A088-CLOSEOUT.md` | Says A088 is `partial` with "no in-place return". **Both superseded**: A088 is complete for implementation, and the return exists. Bannered. |
| `push/ARENA4-CHECKLIST.md` | Its **A3** ("A088 partial, requires a product decision") is **closed** — no product decision is outstanding, the approved behaviour is implemented. Its B3 row "A088 in-place reauth" closes for the same reason. Buckets A/B/C are otherwise still accurate. Bannered. |

---

## 8. What this document does not claim

- It does **not** mark any acceptance item passed. Zero device checks have been performed.
- It does **not** count mocked platform-module tests as native token rotation.
- It does **not** count fixture captures as browser or device evidence.
- It does **not** claim `CASH_IN` recovery works; the contract does not exist.
- It does **not** claim the 12/12-without-lock run proves the lock is unnecessary; it shows the
  tested schedules did not exercise it. Nor does it claim the lock is what makes the path safe.
- It does **not** include a new test cycle — every result above is reused from an existing run.

---

## 9. Lineage note — `ed8c9d82` / `e78582ff`

The ancestor check that preserves `a7fb62dc44e6c300a620195dd9207b65972c4128` **does not reconcile**
the separate `ed8c9d82` / `e78582ff` report, and is not evidence about it.

**Those two commits are absent from this checkout.** Verified by object lookup:
`git cat-file -t ed8c9d82` and `git cat-file -t e78582ff` both fail with "malformed object name", and
no object beginning with either prefix exists in `git rev-list --all --objects`. They are not
ancestors, not descendants, and not present as loose or packed objects.

**Nothing from that lineage was merged, copied, cherry-picked or reconciled here.** Whether its
findings agree with this document is an open question for whoever holds that branch — it cannot be
answered from this workspace.
