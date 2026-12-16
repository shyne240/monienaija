# Arena 22 handoff — concurrency finding, corrected

**Subject:** `push_device_tokens` handover under concurrent reuse.
**Server:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`.
**Status of this document:** it **withdraws** a conclusion I published in
`.handoff/push/HANDOVER-CONCURRENCY.md` and `.handoff/push/ARENA4-CHECKLIST.md`. The withdrawn
claim is identified in §1. No production locking was removed by this task, and
`src/notification/push-device-token.service.ts` is **unmodified** on this branch.

---

## 1. The claim being withdrawn

I wrote, in the 2×2 matrix in `HANDOVER-CONCURRENCY.md` §4 and in defect A2 of
`ARENA4-CHECKLIST.md`:

> "So the lock's real job is keeping routine contention on the expected 409 path instead of the
> exception path. **Both the lock and the retry are needed for that; neither alone is sufficient.**"

**That is wrong.** The matrix I published directly contradicts it: the no-lock + retry cell
**passed 12/12**. A table whose own rows show `no-lock + retry → pass` cannot support "neither alone
is sufficient". I added the sentence; the data did not say it.

The correct reading is in §3.

## 2. What was actually run

Four cells, one variable each. All four used the **pre-correction harness** described in §4, so read
them as measurements of *first registration under conflict*, not of the signed-in handover branch.

| Cell | `FOR UPDATE` | retry | rounds passed | status distribution | verdict |
|---|---|---|---|---|---|
| 1 | yes | yes | 12/12 | `{"409,201,409":5,"201,409,409":4,"409,409,201":3}` | PASS |
| 2 | no | yes | **12/12** | `{"201,409,409":8,"409,201,409":4}` | **PASS** |
| 3 | yes | no | 2/12 | `{"201,500,409":3,"201,500,500":5,…}` | FAIL — 500s |
| 4 | no | no | 1/12 | `{"201,500,409":5,"409,201,500":2,…}` | FAIL — 500s |

Raw results, unedited, are preserved beside this file:

- `handover-concurrency.json` — cell 1
- `handover-noguard2.json` — cell 2 (lock removed, retry intact)
- `handover-lock-noretry.json` — cell 3
- `handover-nolock-noretry.json` — cell 4

Every invariant in every round was computed by the same harness code; the differences are only which
build was running. The 500s in cells 3 and 4 are the same error, captured from the server log:
`duplicate key value violates unique constraint "uq_push_device_tokens_installation_live"`.

## 3. Corrected conclusions — three separate questions

The original write-up conflated them. They have different answers.

### 3.1 Single-use binding-secret safety — **established, and independent of the lock**

Invariant: a binding secret can authorize at most one handover.

Mechanism: `installation_binding_hash` is set to `NULL` in the **same** `UPDATE` that sets
`revoked_at`. The decision is therefore made by the write itself, not by read serialisation. A second
concurrent reader may hold a stale snapshot, but its own `UPDATE` re-evaluates
`revoked_at IS NULL`, matches zero rows, and the ownership re-read then refuses.

Support: cell 2 — the lock removed and the secret still single-use, 12/12.

**The lock is not what makes the secret single-use.** The atomic revoke-and-null is.

### 3.2 Contention/error handling — **the retry alone is sufficient at this concurrency**

Invariant: a losing racer must get `409`, never `500`.

- With the retry present, the outcome is a clean `409` whether or not the lock is present
  (cells 1 and 2).
- With the retry absent, the outcome is a `500` whether or not the lock is present (cells 3 and 4).

So **the retry is doing the work.** `FOR UPDATE` is not required *for this property at this
concurrency level*.

What I cannot claim: that the lock is useless. These runs are 3 concurrent racers on one row, and
they do not measure higher concurrency, lock-wait latency, or deadlock behaviour. The honest
statement is narrower than either my original comment or my original correction:

> Under the schedules tested, the retry is sufficient and the lock is not necessary for correct
> status codes. Whether the lock earns its place at higher concurrency is **not established by
> these runs**.

### 3.3 What the tested schedules actually establish

This is the part the earlier documents over-read, so it is stated flatly:

- **Tested:** 3 concurrent requests, same installation, same token, same valid secret, distinct
  principals, 12 repetitions, on a local single-node Postgres. Plus one dead-secret race
  (`[409,409]`, destination unchanged) and one 4-racer probe.
- **Not tested:** more than 4 concurrent racers; multiple installations under load; sustained
  throughput; lock timeouts; deadlock retries; a second database node; the case where a transaction
  is *aborted* mid-handover rather than losing on a predicate.
- **Inference limit:** 12 rounds cannot distinguish "structurally impossible" from "did not occur
  in 12 attempts" for rare interleavings. The pass is strong evidence of containment, not proof
  against every schedule.

The one thing the runs *do* establish beyond doubt is directionally useful: **removing the retry
converts a race into a `500` on both lock configurations.** That is a real robustness fact about the
code, and it is the finding worth carrying forward.

## 4. The withdrawn test, and why it did not test what it claimed

This matters for anyone reusing these numbers.

The **original** harness — the one behind all four cells — had two defects:

1. **A fresh `installation_id` every round.** A fresh installation has no prior live row, so no
   cross-owner handover can occur. The rounds exercised *overlapping first registration*, not
   handover.
2. **The owner re-presented its own secret** as the third racer. Same-owner re-registration takes
   the idempotent path and reports `revokedPreviousOwner: false`.

Consequently the "handover concurrency" runs were **not testing the handover branch at all**. That
is exactly why removing `FOR UPDATE` changed nothing in cell 2 — the lock was never on the critical
path those rounds were exercising.

The **corrected** harness fixes both: the installation is established by one principal first, and
three *other* principals then race the same secret. It also adds
`winnerTookOverFromPreviousOwner`, which asserts the winning response reports
`revokedPreviousOwner: true`, so a round cannot pass through the idempotent path unnoticed.

Corrected-harness result (lock present, retry present): **12/12 pass, `handoverConfirmed: 1` in every
round**, i.e. the handover branch genuinely ran each round and exactly one winner took over.
Evidence: `.handoff/push/evidence/handover-concurrency-real-server.json`.

**The 2×2 matrix was never re-run on the corrected harness.** It is therefore a matrix about
registration contention, and it should not be cited as authority on the handover branch. The
corrected-harness runs that exist cover only cell 1.

## 5. What this means for the code

Nothing in the service needs to change as a result of this finding, and **nothing was changed**. Two
separate observations go to Arena 22 for its own decision:

1. **The source comment overstates the mechanism.** It says concurrent reuse "is serialised by the
   `FOR UPDATE` above". On the evidence in §3.1, single-use comes from the atomic
   revoke-and-null, not from serialisation. The comment should be corrected to describe what
   the code actually relies on. Not edited here: it is a comment-only change inside a service this
   task was told not to touch, and it is Arena 22's file.
2. **The retry is load-bearing and single-shot.** Because the retry does the work, the ceiling
   matters: exactly one retry on `23505`. A request that loses twice surfaces a 500. Cells 3 and 4
   show what that looks like. This is not a shipped-path defect I can demonstrate, but it is the
   component actually holding the invariant, so its single-shot limit deserves a review.

## 6. Reproduction

Harness: `apps/agent-mobile/scripts/handover-concurrency-live.js` (corrected). Server on `:8120`
from a clean `tsc` build against a scratch database. Cells 2–4 were produced by editing a **copy** of
the service in a throwaway worktree and rebuilding; the branch's own source was never modified.

```bash
# cell 1 (corrected harness, shipped build)
A22_EVIDENCE=/tmp/handover-strong.json node apps/agent-mobile/scripts/handover-concurrency-live.js
```

To reproduce cells 2–4, apply the corresponding edit to a worktree copy, rebuild, restart, re-run.
The edit for "lock removed" is deleting `FOR UPDATE` from the `SELECT … FOR UPDATE` on the live-row
lookup; the edit for "retry disabled" is making `registerWithConcurrentRetry` rethrow instead of
retrying.
