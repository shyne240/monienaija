# A088 — what actually keeps it partial

> **⚠ SUPERSEDED 2026-12-05 — see `.handoff/CONSOLIDATED-ACCEPTANCE-CHECKLIST.md`.**
> This file is kept for its reasoning and per-check detail, not as the current index.
> Superseded because: it describes A088 as `partial` with no in-place return. The approved chain is now implemented and exercised (`a7fb62dc`), so this framing is historical.
> Do not cite its revision or its open/closed markers without checking the consolidated file.

A088 is the one remaining `partial` frame. This note separates two things the single word
"partial" conflates: **code that does not exist** versus **behaviour that no available environment
can demonstrate**. Only the first is a defect.

---

## 1. What A088 requires

The frame's requirement, read literally: an expired session must block further authorization, the
in-flight money operation must not be lost, and the Agent must be able to get back to it.

---

## 2. What is implemented and verified (not a gap)

| Requirement | Implementation | Evidence |
|---|---|---|
| Expiry blocks authorization | `ApiClient` purges the session on a bearer-expiry 401 before any screen `onError` runs | A088 chain test, step 2 |
| The original idempotency key survives | `isSessionExpiryError` classifies expiry as its own third state, so the pending record is **not** retired | `src/utils/session-expiry.ts`; chain test step 3 |
| The Agent is told what happened | `LoginScreen` renders `login-expiry-recovery` when the store message matches `/session has expired\|log in again/i` | `onSessionPurged` sets the message; screen renders it |
| No automatic resubmission | Recovery is explicit; nothing submits on arrival | Chain test asserts call counts |
| Wrong-PIN 401 is not mistaken for expiry | `isBearerSessionExpired401Message` is the single classifier | Unit tests |

The recovery chain suite (`__tests__/a088-expiry-recovery-chain.test.tsx`) is **4/4 green** and walks
the whole chain in one place. That is executed code, not copy.

---

## 3. The one genuine implementation gap

**There is no in-place reauthentication that returns the Agent to the pending claim.**

Today: expiry → purge → Sign In → sign in again → the preserved record makes a *retry* reconcile
instead of forking a new key. The Agent lands on the claim entry point, not on the interrupted claim.

Closing it would mean holding a financial screen across a session purge and rehydrating it after
re-authentication. That is a larger change than any round has been authorised to make, and the
approved design does not specify it. It is recorded as a **proposed deviation**, not as done.

So: **implementation gap = 1, and it is a design decision the brief has not made.**

---

## 4. The evidence gap (separate, and larger)

There is **no live capture of the expiry state at all**.

| What exists | Status |
|---|---|
| `claim-session-expired-outcome.png` | **Canned fixture** — `fetch` replaced, committed nowhere. Proves the UI renders correct copy for a response I invented. |
| Real-stack expiry capture | **None.** A088 is ticked `Browser = no` and that is correct. |

This is the part that must not be dressed up. A fixture proves the screen handles a given response.
It does **not** prove that the server returns that response, nor that the client purges on it.

### Why the real capture has not been taken

Reproducing it needs a bearer token to expire mid-flow against a live API. The harness holds a
token that is fresh on purpose; forcing expiry means either waiting out the TTL or revoking the
session server-side mid-script. Neither is impossible — it is a capture-engineering task — but it
has not been done, and until it is, A088's visual evidence is fixture-only.

**The honest summary:** A088's *code* is largely done and unit-proven; its *live visual evidence* is
absent; and one requirement (in-place return) is unimplemented by design decision. Those are three
different facts, and the earlier single tick hid all three.
