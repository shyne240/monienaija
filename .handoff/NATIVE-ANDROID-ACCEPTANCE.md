# Native Android acceptance checklist

> **⚠ SUPERSEDED 2026-12-05 — see `.handoff/CONSOLIDATED-ACCEPTANCE-CHECKLIST.md`.**
> This file is kept for its reasoning and per-check detail, not as the current index.
> Superseded because: it was written at `f62e0286`; it states push is out of scope with no `expo-notifications` dependency (push is now implemented at `717dcc26`), and its **N21** says the in-place return is *expected to FAIL* when it is now implemented. The device checks themselves remain valid and are carried forward as D-1…D-5, P-1…P-7, M-1…M-3 and G-1…G-6.
> Do not cite its revision or its open/closed markers without checking the consolidated file.

**Purpose:** the checks a web build cannot perform. Everything here is *open* — none of it has been
executed on a device in this workspace.

**Build under test:** `f62e0286` (branch `arena/843c38d0-monienaija`, base `c1274bca`).
**Prerequisite:** a native dev or release build. The web harness is not evidence for any item below.

> **Why this list exists.** Seven frames are marked `Browser = yes` on web evidence that does not
> actually exist (see the reconciliation §3). The same discipline applies here: an item is only
> `PASS` with a device capture or a device log, and each line says which.

---

## 1. Startup and motion

| # | Check | Pass criterion | Evidence to capture |
|---|---|---|---|
| N1 | Splash → sign-in transition (**A001**) | No white flash, no layout jump, brand mark holds position | Screen recording, first 3 s from cold start |
| N2 | Loading GIF animates (**A080**) | The asset animates through its frames — not a single static frame | Video, ≥5 s, visibly different frames |
| N3 | Cold start with no stored session | Lands on sign-in, no brief authenticated flash | Recording |

A still screenshot cannot satisfy N1–N3. That is the entire reason A001 and A080 are `native-only`.

---

## 2. Durable recovery storage — the A086/A088 blocker on web

`SecureStorage.getDurable` **throws on web by design** (expo-secure-store is native-only), and it
deliberately does not fall back to volatile memory. On device it must work, persist, and survive a
restart.

| # | Check | Pass criterion | Evidence |
|---|---|---|---|
| N4 | `getDurable` available | Claim form **mounts**; no "Claim recovery storage is unavailable" | Screenshot |
| N5 | Pending record persists across app restart | Kill the app mid-claim, relaunch → recoverable record still there | Two screenshots + restart |
| N6 | Record survives a device reboot | Same record after power cycle | Screenshot |
| N7 | `removeDurable` clears it | After a completed claim, no stale record on next launch | Screenshot |
| N8 | No silent volatile fallback | Force a keystore failure → the app refuses, does **not** pretend it saved | Screenshot of the refusal |

**N8 is the important one.** The whole reason `getDurable` throws instead of degrading is that
silently falling back would make "recovery record saved" a lie. Verify the refusal, not just the
happy path.

---

## 3. A086 — identity-eligibility verdicts on device

Server-side behaviour is already verified against the real API and real rows
(`settle-gate-output.txt`, published). What is unverified is **the Agent seeing it**.

| # | Check | Setup | Pass criterion |
|---|---|---|---|
| N9 | `ELIGIBLE` renders | Beneficiary with a current approved assessment | Advisory line appears; explicitly says it is **not** permission to hand over cash |
| N10 | `INELIGIBLE` renders | Beneficiary whose current assessment has expired | States not currently eligible; does **not** claim approval |
| N11 | `UNABLE_TO_DETERMINE` renders | Stop the API, or block the network mid-flow | Reads "could not be confirmed" — **neither** approved **nor** refused |
| N12 | Advisory never blocks | With N11 active, tap Continue | The flow proceeds; settlement revalidates |
| N13 | Stale verdict cannot authorize | Get `ELIGIBLE`, then expire the assessment server-side, then authorize | Settlement refuses; no cash handover |
| N14 | No sensitive disclosure on device | Inspect the rendered screen | No assessment id, assessor, BVN, NIN or document |

---

## 4. A088 — session expiry and recovery

| # | Check | Setup | Pass criterion |
|---|---|---|---|
| N15 | Expiry blocks authorization | Revoke the session server-side mid-claim | No money operation completes |
| N16 | Lands on sign-in with explanation | As N15 | `login-expiry-recovery` copy is visible |
| N17 | Original key survives | As N15, then inspect durable storage | The **same** idempotency key is still present |
| N18 | No automatic resubmission | As N15, sign in again, arrive at claim entry | Nothing submits without an explicit tap |
| N19 | Retry reconciles, does not fork | Retry the claim | Reconciles against the original key; no duplicate claim |
| N20 | Wrong-PIN 401 ≠ expiry | Wrong transaction PIN twice | Session is **not** purged; remains on screen |
| **N21** | **In-place return to the pending claim** | As N15 | **Expected to FAIL.** No in-place reauthentication exists — recorded as a proposed deviation, not a defect to fix here. |

---

## 5. General native surface

| # | Check | Pass criterion |
|---|---|---|
| N22 | Keyboard avoidance on claim and PIN forms | Focused field stays visible; no covered submit button |
| N23 | Safe areas (notch, gesture bar) | No content under the system bars; tab bar clears the gesture area |
| N24 | Native share (**A061**) | "Share receipt (text)" opens the OS share sheet with the receipt text |
| N25 | Six-digit passcode entry | Numeric keyboard; six digits accepted; four-digit PIN stays separate |
| N26 | Back button / gesture | Back never returns to an authenticated screen after logout |

---

## 6. Push — coordination boundary (do not implement here)

Push is **not** in scope for this branch and no contract for it exists in this repository:

- no `expo-notifications` dependency;
- no `*push*` or `*notification*` source in `src/` or `apps/agent-mobile/src/`;
- no Agent-push branch, PR or document on `origin/main` or any remote branch (checked this round);
- the only notification contract on `origin/main` is `docs/A7-NOTIFICATION-DELIVERY-CONTRACT.md`,
  which is **customer/virtual-account scoped** and explicitly wires **no push provider**.

**Therefore this checklist does not define a push protocol.** Inventing one would create a contract
Arena 22 has not agreed to and that this branch must not own.

### Files Arena 22 will most likely need to touch

Committed cleanly and documented, nothing reserved:

| File | Relevance |
|---|---|
| `apps/agent-mobile/app.json` | Expo config: permissions, notification plugin entry |
| `apps/agent-mobile/src/navigation/AppNavigator.tsx` | `RootStackParamList`; deep-link target for a notification tap |
| `apps/agent-mobile/src/components/AgentTabBar.tsx` | Badge surface |

### The one integration question worth settling first

A notification tap must land somewhere. A088 already establishes that a pending claim has a
durable, recoverable record keyed by the Agent's idempotency key. **If** Arena 22 wants a
notification to reopen a pending claim, that is the mechanism it must address — not a new one. Until
their contract exists, this branch implements nothing.

### Checks that belong to Arena 22, listed here so they are not lost

| # | Check |
|---|---|
| P1 | Token registration and refresh survives app restart |
| P2 | Permission denied → app remains fully usable, no nag loop |
| P3 | Notification tap deep-links to the correct screen for a **signed-in** Agent |
| P4 | Notification tap while **signed out** does not leak the notification's contents on the lock screen or after |
| P5 | Notification never carries a BVN, NIN, full account number or assessment detail |
| P6 | Badge count clears on open |
