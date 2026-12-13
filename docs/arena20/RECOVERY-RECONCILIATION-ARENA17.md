# ARENA 20 — Recovery reconciliation against `089f2af4` (corrected scope)

**Date:** 2026-12-12 · **Status: analysis only — no code from the referenced revision has been
integrated into this working tree.**

## 0. Correction of the previous round

The previous round reconciled against
`integration/mission-17-ordinary-agent-v1-acceptance` @ `bee4c00d`. **That was the wrong
reference.** The relevant recovery revision is:

- **Commit:** `089f2af4d4e98ca5879ebb7082d4ac75fc67f72d` — *test(transfer): verify confirmation
  status recovery outcomes* (2026-12-11)
- **Branch:** `arena/f69f7bf5-monienaija` (tip = `089f2af4`; this is also the head previously
  identified with PR #113's branch — insufficient-funds surfacing)

Supporting commits on the same branch (all on top of base `4e30e508`):

| Commit | Subject | Relevance |
| ------ | ------- | --------- |
| `132a7932` | fix(customer-mobile): surface insufficient funds for transfers | N22 surfacing (client copy + `ApiError.code` + filter test) |
| `287c0005` | fix(customer-mobile): block retries for rejected quotes | rejection marker write + both-fail handling |
| `b0242ef2` | fix(customer-mobile): gate recovery on confirmation outcome | keyed authoritative status (`getConfirmationOutcomeForQuote`) + restart gating |
| `b87eb0e8` | fix(customer-mobile): bind confirmation retry to session | session-bound retry authorization |
| `089f2af4` | test(transfer): verify confirmation status recovery outcomes | the four-behavior test commit |

Method: behavior and test extraction from that revision (`git show`), compared line-level
against this working tree's `QuotedSendMoneyScreen`, `self-transfer-quote.controller`,
`transfer.service`, and test suites. **No duplication or integration was performed**; the two
lineages evolved the same screens independently and a blind merge would collide with this
branch's Phase C auto-lookup work.

## 1. Behavior-by-behavior comparison

### 1.1 Rejection-marker writes and deletion failing

**Their revision** (`287c0005` + `b0242ef2`, screen `recordInsufficientFundsRejection`):
on a definitive `422 INSUFFICIENT_FUNDS` confirm, the screen (a) sets an in-memory terminal
block (`canRetry=false`), (b) writes a persisted marker
(`{ …pending, definitiveRejection: 'INSUFFICIENT_FUNDS' }`) via `setDurable`, then (c) prefers
a clean `removeDurable`. If deletion fails: retry the marker write once; final copy distinguishes
"marker saved — quote cannot be retried; check its status" vs **"both marker write and deletion
failed — blocked for this session; keep the app open and contact support before closing it."**
Their tests:
- `a rejected quote stays non-retryable after cleanup failure, ACTIVE status, and durable restoration`
- `server status blocks an unmarked rejection after both marker writes and deletion fail across restart`
  (asserts exactly 3 marker-write attempts, 1 delete attempt, no `definitiveRejection` persisted,
  no PIN/retry UI, exactly one confirm POST, then after restart the server's keyed
  `confirmationOutcome: FAILED / INSUFFICIENT_FUNDS` keeps it blocked even though
  `quote.status === 'ACTIVE'`).

**This tree:** on `422 INSUFFICIENT_FUNDS` the screen performs a single `removeDurable`
(clear-the-record model: "nothing was debited; start again with a fresh quote"); if that delete
throws it shows the honest "rejected… check transaction history" copy and returns. There is
**no persisted rejection marker**, and no test for the both-fail sequence.
**Verdict: GAP** (model difference, not a defect in what we ship — our server-side idempotency
makes a same-key retry re-play the same 422; but the persisted terminal marker across restart
does not exist here).

### 1.2 Restart with an unmarked record

**Their revision:** mount restores the durable pending record; a restored record "may belong to
a previous login — require a fresh status check before offering a PIN retry, even when this
owner is signed in again"; a recorded definitive rejection stays blocked regardless of a later
`ACTIVE` status; when the record is unmarked (marker write failed), the server's keyed outcome
(from §1.3) is what blocks the retry.
Their tests: the both-fail/restart test above, plus
`a rejected quote stays non-retryable after cleanup failure, ACTIVE status, and durable restoration`.

**This tree:** mount restores the durable record with **the same fresh-status-check gate**
(identical comment/contract: "A restored record may belong to a previous login. Require a fresh
status check before offering a PIN retry"), and tests
`restored confirmation requires status before any PIN retry`,
`ambiguous response persists quote and key but not PIN, then recovers after remount`.
However, after restart our status gate reads **quote status + `sessionMatches` only** — there is
no keyed outcome, so an unmarked record whose quote still reports `ACTIVE` would authorize a
retry (server idempotency would then re-play the same 422).
**Verdict: PARTIAL** (restore-gate equivalent exists and is tested; the unmarked-rejection
backstop does not).

### 1.3 Authoritative same-key status

**Their revision** (`b0242ef2`, backend): new `TransferService.getConfirmationOutcomeForQuote(quote, key)`:
- lookup by **owner-scoped key** `self-transfer:sha256(principalType:principalId:key)` — a
  different principal resolves to `NOT_FOUND`;
- `requestHash` mismatch on the same key → `KEY_CONFLICT`;
- row status → `COMPLETED` (with receipt) / `FAILED` (with `failureCode`, `failureStatusCode`) /
  `IN_PROGRESS`; no row → `NOT_FOUND`.
Exposed by `GET /customers/me/transfer-quotes/:quoteId` when an `Idempotency-Key` header is
present (`confirmationOutcome` in the body; header validated ≤255 chars).
Their tests: `transfer.service.spec.ts` (other-principal → `NOT_FOUND`, `COMPLETED` receipt,
`IN_PROGRESS`, `KEY_CONFLICT`), `a23-customer-app.integration.spec.ts`
("resolves the authoritative result for the owner-scoped original confirmation key"), client
`an unknown confirmation retries only after authoritative same-key NOT_FOUND status`,
`ACTIVE status without the original-key outcome does not authorize a restored retry`,
`IN_PROGRESS status does not authorize another confirmation submission`.

**This tree:** `getConfirmationOutcomeForQuote` does **not exist** (verified:0 hits in
`transfer.service.ts` / controller; not in base `4e30e508` either — it is their branch's
addition). Our status endpoint returns quote `status`, `sessionMatches`, and a receipt derived
from `quote.transferId` only; the client gates retry on `ACTIVE + sessionMatches`.
Equivalents we DO have: same-key retry discipline client-side
(`a pending confirmation retries only with its original quote and key`), and server-side
idempotency of `createConfirmedTransfer` (same scoped key replays the recorded outcome).
**Verdict: GAP** (no keyed authoritative outcome surface; no `KEY_CONFLICT` detection).

### 1.4 Session-bound NOT_FOUND retry authorization

**Their revision** (`b87eb0e8`): a `NOT_FOUND` keyed read authorizes a retry **only for the exact
session that performed the read** — `retryAuthorizedSessionId` is captured when the status check
authorizes and re-validated at confirm time (`session change after status was checked → locked`);
plus `status.sessionMatches` must hold, and a new session may read status but never retry.
Their tests: `session change after NOT_FOUND invalidates retry authorization before another
confirmation POST`, `new session can read status but cannot retry an active old-session quote`,
`same-session status permits retry after a restored confirmation`.

**This tree:** our confirm re-checks `canRetry`, which is set from `status.sessionMatches` at
check time, and we have tests `new session can read status but cannot retry an active old-session
quote`, `same-session status permits retry after a restored confirmation`,
`switching owners discards the previous owner's recovery display and PIN`,
`an unavailable or revoked session cannot clear or retry restored recovery`. What we do **not**
have is the confirm-time re-validation against the *current* session id (our check-time
`sessionMatches` can go stale between check and retry within one mounted screen).
**Verdict: PARTIAL** (session-bound read gating exists and is tested; confirm-time re-binding
does not).

## 2. Test matrix (their revision vs this tree)

| # | Behavior | Their test(s) @ `089f2af4` | This tree | Status |
| - | -------- | -------------------------- | --------- | ------ |
| 1 | Rejection marker + deletion failure (incl. both failing) | `a rejected quote stays non-retryable after cleanup failure, ACTIVE status, and durable restoration`; `server status blocks an unmarked rejection after both marker writes and deletion fail across restart` | none (clear-on-rejection only: `an unfunded confirm is a definitive rejection: nothing was debited, fresh quote next`) | **GAP** |
| 2 | Restart with an unmarked record | covered by the both-fail test above + restore tests | `restored confirmation requires status before any PIN retry` (fresh-status gate) but no keyed backstop | **PARTIAL** |
| 3 | Authoritative same-key status | `transfer.service.spec.ts` (NOT_FOUND/KEY_CONFLICT/COMPLETED/IN_PROGRESS + principal scoping), `a23` owner-scoped key test, client NOT_FOUND/ACTIVE-without-outcome/IN_PROGRESS tests | none (`getConfirmationOutcomeForQuote` absent) | **GAP** |
| 4 | Session-bound NOT_FOUND retry authorization | `session change after NOT_FOUND invalidates retry authorization…`, `new session can read status but cannot retry…`, `same-session status permits retry…` | same-session/new-session/owner-switch/revoked-session tests exist (check-time `sessionMatches`) | **PARTIAL** |
| — | Insufficient-funds surfacing (N22 input) | `an explicit insufficient-funds rejection clears recovery and requires a fresh quote…` + filter spec preserving `INSUFFICIENT_FUNDS` | equivalent client test + live-verified 422 `INSUFFICIENT_FUNDS` (Phase C probe); filter preserves `error` via `responseErrorField` but the dedicated filter spec case is absent here | equivalent behavior, test case missing |

Shared foundation confirmed equivalent in both lineages: durable pending record
(`SecureStorage.getDurable`), restore → fresh-status gate, unknown-outcome retention,
receipt-blocks-resend, owner-switch discard, definitive `422 INSUFFICIENT_FUNDS` semantics
("nothing was debited" → fresh quote allowed).

## 3. Decisions

1. **No code was integrated.** Their rejection-marker/keyed-outcome model and this branch's
   Phase C auto-lookup screen are independent evolutions of the same file; merging either way
   without a designed reconciliation would silently discard one side's tested behavior.
2. **N22 remains OPEN.** The client copy and live 422 behavior exist here, but N22 closure is
   conditioned on reconciling the marker/keyed-outcome model (rows 1–3 above) with tests in this
   tree — per the standing instruction.
3. The gaps are recorded as candidates for a future designed increment (not this round):
   persisted rejection marker with both-fail copy, keyed `confirmationOutcome` surface
   (including `KEY_CONFLICT` and principal scoping), confirm-time session re-binding, and the
   missing filter spec case.

## 4. Next action (reconciliation)

Owner decision: either (a) adopt their marker + keyed-outcome model in this tree with the four
behaviors re-tested against the Phase C screen, or (b) record the divergence as accepted with a
documented rationale — after which N22 can be re-evaluated with its own test. Until one of those
runs, N22 stays open and no claim of equivalence is made.
