# Stale Approvals inbox counts when another checker acts

Chat 1 — an open Approvals inbox must pick up a decision made in a **separate checker session**
without anyone pressing *Refresh from server*, while keeping the immediate refresh after the
current checker's own actions.

Worked locally. Nothing pushed, no hosted CI started.

## Exact tested base

| | |
|---|---|
| Integration tip (start of work) | `0f99d3b09db082b0e3ab672d88245da7a1cf20d9` |
| Base tree at tip | `c78f24ddb24c09ccc3402e2a7b0466465d908173` |
| Working tree | tip + this fix, uncommitted (`git diff` blob `f9943e36591bf209c38f22fc13a2da961908501e`) |
| Database | fresh disposable, **185 migrations** by the normal chain |
| Admin Web build | `index-BPMdBAiA.js`, `ADMIN_WEB_API_BASE_URL=/api/v1` |
| Browser | real headless Chromium (Playwright), **two concurrent sessions** |

The working branch fast-forwarded onto the tip (`ea73edde` was an ancestor), so no merge was needed
and no product code outside this fix was disturbed.

## What was wrong

`ApprovalEvaluationInbox` loaded the list in an effect keyed on `[load, refreshToken]`. The
`refreshToken` prop is bumped only by the **current** session's own actions — approve, re-check,
execute — so a decision recorded by a *different* checker produced no event the open page was
listening for. There was no timer anywhere: `setInterval` appeared **0 times** in
`apps/admin-web/src` and **0 times** in the shipped bundle.

The result on a shared queue: one checker saw `Awaiting decision (1)` indefinitely for a proposal a
peer had already decided, with nothing but the "read at" stamp hinting the number was old.

## The fix

One file: `apps/admin-web/src/components/ApprovalEvaluationInbox.tsx` (+69 / −12).

- **A background re-read.** `setInterval` at `APPROVAL_INBOX_POLL_INTERVAL_MS = 15_000`, calling
  the existing `load()` with `{ silent: true }`.
- **The poll never competes with a foreground read.** Ticks are skipped while a previous poll is in
  flight, so reads cannot pile up. Every load bumps the same `generation` ref, so whichever request
  is issued **last** wins — and a `refreshToken` load is always issued after any in-flight poll.
  That is what preserves the immediate refresh after the checker's own actions.
- **Hidden tabs are skipped** (`document.visibilityState === 'hidden'`), so a backgrounded console
  does not poll.
- **A failed poll does not blank the screen.** It keeps the last good records and count, and marks
  the caption *"latest automatic re-check failed, counts may be stale"* rather than presenting a
  stale number as current. A failed **foreground** load keeps its original loud behaviour.
- **`pollIntervalMs={0}` disables the poll** entirely, leaving manual refresh only — the escape
  hatch if a deployment wants the old posture.
- **Caption.** The footer now says `· re-checked automatically` when the poll is live, so the
  screen tells the operator how its numbers stay current.

### What was deliberately preserved

- **Immediate refresh after the current checker's actions** — untouched; `refreshToken` still forces
  a foreground load, and it still wins the generation race.
- **All permission checks** — untouched. Visibility is still server-scoped by approval scope, role
  and assurance; the poll is the same `Arena4OperationsApi.approvals` call the screen already made,
  with the same session. No filtering moved into the client.
- **Approved vs applied** — untouched. `groupOf()` still buckets `REQUESTED` → *Awaiting decision*
  and `APPROVED` → *Approved — not applied*, so a peer's **approval** lands in the second bucket and
  is not counted as applied. The verification below asserts exactly that.

## Ordering: a background read cannot overwrite a newer result

The first cut of this fix had a real defect, found while answering exactly this question. Every
read — background or foreground — claimed a new generation at issue time, and a poll tick was not
blocked while a foreground read was in flight. So a tick landing while the operator's own decision
was loading claimed the **higher** generation, applied its result, and the decision-aware foreground
response was then discarded because its generation was stale.

The corrected rule is that **only a foreground read claims a generation**:

```ts
const request = silent ? generation.current : ++generation.current;
```

A background read is the least authoritative read on screen, so it holds the generation it was
issued under and may be invalidated by any newer foreground load — it can never invalidate one.
Ticks are additionally skipped while *any* read is in flight (`loadingRef`), which is a distinct
guard: it is what stops a background read being stacked on top of a foreground one at all.

The regression test is `a background read is not issued while a foreground read is in flight`. It
was **verified to fail on the defective version** (`Expected: 9, Received: 10` — the extra
background read) and pass on the fix, so it is a real discriminator rather than a test that happens
to be green. Note that the *harmful* "older data overwrites newer" shape was never reachable,
because generations are claimed at issue time; the defect was the redundant, generation-stealing
read issued on top of an in-flight foreground load.

## Verification — two real Chromium sessions, disposable PostgreSQL

`scripts/approval-inbox-peer-refresh-verify.cjs` opens **two live browsers** with two distinct
checker sign-ins and holds both open. Counts are read from the rendered tallies, never from
internals.

| # | Scenario | Result |
|---|---|---|
| A | Checker B approves in its own session; A's open inbox is untouched | counts moved **on their own in 6.0 s** (poll 15 s) · `pending 1→0`, `approved 0→1` |
| B | Checker B's authoring attempt is **refused** (403) | counters **unchanged** `{pending 1, approved 1, decided 0, all 2}` — and the re-read **did** run (`readAt` advanced 30 s while the counts held) |
| C | Checker A approves with its own click | counts moved in **0.5 s** — far below the 15 s poll, so the move is the operator's action, not a timer |

Scenario B is deliberately run for two poll cycles, and its pass condition requires **both** that
the counters are unchanged **and** that `readAt` advanced. Without the second condition the test
would pass vacuously on a screen whose poll had silently stopped.

**VERDICT: PASS**, reproduced across three consecutive runs.

### Screenshots

- `shots/01-peer-approval-arrives.png` — A's inbox after B's approval, nothing pressed:
  *Awaiting decision (0) · Approved — not applied (1)*, caption *re-checked automatically*.
- `shots/02-refused-action-counts-hold.png` — after B's **refused** attempt, two poll cycles later:
  the counts are exactly as before, and the stamp has advanced.
- `shots/03-own-action-immediate.png` — A's own approval reflected immediately.

### Unit tests

`apps/admin-web/__tests__/approval-inbox-peer-refresh.test.tsx` — **5 tests**, fake timers:

1. a peer's decision reaches an open inbox without a manual refresh, and lands in
   *Approved — not applied*, not *Awaiting decision*;
2. a refused peer action leaves the counts unchanged across three cycles;
3. `pollIntervalMs={0}` disables the poll entirely;
4. a failed re-check keeps the last good counts and flags them as possibly stale;
5. a background read is never issued while a foreground read is in flight (the ordering guard).

Full Admin Web suite after the change: **138 suites / 1436 tests passed, 0 failed**.
`tsc --noEmit`: clean.

## Overlap with draft PR #99

PR #99 (*"Open the executed Agent-funding journal from its receipt"*, head `dd53117b`) also touches
`apps/admin-web/src/screens/authenticated/ApprovalsScreen.tsx`, but only to thread an
`onOpenJournal` callback down to the funding-receipt component. It does not touch
`ApprovalEvaluationInbox.tsx` and does not alter the refresh wiring
(`refreshToken` / `onCheckerOutcome`). **There is no overlap with this change** — the two can land in
either order. Kept in `ApprovalEvaluationInbox.tsx` precisely so it stays out of #99's path.

## Honest limitations

- **Crossing sub-pages still refetches.** If a poll lands while the operator is mid-decision, the
  list underneath them re-renders. The decision form's own state is keyed on the selected approval
  id and is not reset by a list refresh, but a row's position can shift. Not remedied here; it is
  inherent to polling without server push/websockets.
- **Up to one interval of lag** by design (≤15 s). If near-real-time is required, the correct next
  step is a server-pushed change feed, not a shorter interval.
- **The poll costs one list read per open inbox per 15 s.** Acceptable at this scale; worth
  revisiting if many checkers sit on the inbox for long periods.
