# Arena 22 handoff — corrected concurrency finding (lock × retry, binding-secret registration)

- **Written by** Arena 3 (branch `arena/3be49e6b-monienaija`)
- **For** Arena 22
- **Date** 2026-12-13
- **Server under test** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (`docs(arena22): make handoff identity non-circular`)
- **Scope rule (binding):** this task corrects a *conclusion*. It does **not** remove production
  locking, does **not** edit `src/notification/push-device-token.service.ts` or any Arena 22 test,
  and does **not** re-run the matrix. `git diff` over the service and both Arena 22 concurrency
  specs is empty in this change set.

---

## 1. What was originally concluded, and why it is being corrected

The original Arena 4 evidence round (Drive: *Arena 4 — Evidence (checklist, handover, captures)*,
§4) recorded the 2×2 matrix below and concluded:

> "So the lock's real job is keeping routine contention on the expected 409 path instead of the
> exception path. **Both the lock and the retry are needed for that; neither alone is sufficient.**"

That sentence overreaches the data. The same document's own §3 states that winner-uniqueness is
produced by **data construction** — `installation_binding_hash` is NULL-ed in the same UPDATE that
sets `revoked_at`, plus the partial unique indexes — and §4's matrix shows **no-lock + retry
passing 12/12**. A cell that passes without the lock cannot support "both are necessary". The
corrected reading is below; nothing in production changes.

## 2. Original run results — preserved verbatim

### 2.1 The 2×2 matrix (original; not re-run, not edited)

Harness: `apps/agent-mobile/scripts/handover-concurrency-live.js` against server `1d8669d7`,
scratch DB. Scenario per round: Agent A registers a fresh installation, receives a binding
secret; **three different principals** present that same secret at the same instant.

| FOR UPDATE | retry enabled | result (original) |
|---|---|---|
| yes | yes | **12/12 clean** — 201 + 409s |
| yes | no | **FAIL** — 500 on 23505 (`uq_push_device_tokens_installation_live`) |
| no | yes | **12/12 pass** (retry absorbs it) |
| no | no | **FAIL** — 500 on 23505 |

### 2.2 The handover-concurrency run (lock present, original harness configuration)

Evidence: `arena4-handover-concurrency.json` (published on Drive), executed
`2026-12-13T22:43:05.930Z` against `1d8669d7` ("shipped build, source verified clean against
checkout").

- rounds **12 / 12 passed**, invariantFailures **0**
- status distribution: `201,409,409` × 7, `409,201,409` × 3, `409,409,201` × 2
- `handoverConfirmed` (winner reports `revokedPreviousOwner: true`) = **1 in every round**
- dead-secret race: statuses `[409, 409]`, `allRefused: true`, `destinationUnchanged: true`
- per-round checks all true: exactly one winner, rest 409, exactly one live row, loser left no
  live row, winner owns the live row, live row has single verifier, winner took over from the
  previous owner
- verdict recorded: "PASS — exactly one winner in every round, never two live rows"

These numbers stand exactly as recorded. This round reinterprets them; it does not replace them.

## 3. The withdrawn test — what it was and why it was withdrawn

The original round's §5 recorded a **methodological correction that invalidated earlier
evidence**:

- An earlier version of the harness **minted a fresh `installation_id` every round** (so no prior
  owner existed and the handover branch could never run — the rounds were exercising *first
  registration*, not handover), and had **the owner re-present its own secret as the third racer**
  (same-owner re-presentation takes the idempotent path, `revokedPreviousOwner: false`).
- Because of those two flaws the earlier harness "passed identically with and without the lock"
  — it could not distinguish anything.
- The original record's instruction stands: **treat any earlier "12/12 green" from the
  pre-correction harness as void.** Those runs are the *withdrawn test*: they are preserved in the
  record as withdrawn (not deleted, not re-labelled as passing evidence), superseded by the
  corrected harness, which adds `winnerTookOverFromPreviousOwner` and would now fail if the
  handover branch stopped running.

Nothing in this correction changes the withdrawn-test treatment: the void runs remain void, the
current 12/12 results remain the evidence of record.

## 4. Corrected conclusion — three distinct properties, separated

### 4.1 Single-use binding-secret safety (what the runs establish for *correctness*)

The secret is single-use **by data construction**, not by row locking:

- `installation_binding_hash` is NULL-ed in the **same UPDATE** that sets `revoked_at`
  (`push-device-token.service.ts`, handover branch), and
- partial unique indexes (`uq_push_device_tokens_installation_live`,
  `uq_push_device_tokens_token_live`) make two live rows impossible regardless of commit order.

A second concurrent presenter re-evaluates its own UPDATE against the pre-commit snapshot, matches
zero rows after the winner commits, fails the ownership re-read, and is refused. **This held in
all four matrix cells**: the two FAIL cells fail *closed* — a 23505 escaping as a 500 is an
error-path defect, never a second winner, never two live rows. Winner-uniqueness on the tested
schedule therefore does **not** depend on FOR UPDATE: the no-lock + retry cell passed 12/12 with
`handoverConfirmed` intact.

### 4.2 Contention/error handling (what the lock and the retry actually buy)

This is the property the original conclusion compressed into "both are needed". The matrix says
otherwise:

| Configuration | Outcome on the tested schedule | Reading |
|---|---|---|
| lock + retry | clean 201/409s, 12/12 | both mechanisms present |
| lock, no retry | FAIL — 500 on 23505 | **lock alone is insufficient** |
| no lock + retry | clean, 12/12 | **retry alone was sufficient on these schedules** |
| neither | FAIL — 500 on 23505 | nothing absorbs the lost race |

Corrected statements:

1. **"Both lock and retry are necessary" is not supported.** No-lock + retry passed every round.
   On the schedules actually exercised, the retry classifier (`isRetryableRegistrationConflict`
   over `RETRYABLE_REGISTRATION_CONSTRAINTS`) is what converts a lost race into the expected
   409/`registerWithConcurrentRetry` outcome; the lock was not required for that outcome.
2. **The lock is an error-path shaper, not a safety mechanism.** FOR UPDATE serialises the
   read-then-write so a blocked racer *re-reads the post-commit world* and returns a clean 409
   without touching the unique index. Its measurable contribution appears only where retry is
   absent or exhausted: it keeps routine contention off the 23505-exception path. That is a
   robustness/latency property — valuable, but a different property from safety.
3. **The retry has a documented ceiling** (defect A2, unchanged): it retries exactly once, so a
   workload producing two consecutive 23505 on one request escalates to a 500. That cell (and the
   lock-present/no-retry cell) is why the matrix must not be read as "the lock does nothing" —
   the lock is one of two independent absorbers, and neither covers every schedule.

### 4.3 What the tested schedules actually establish — and what they do not

**Established** (server `1d8669d7`, corrected harness, per-cell rounds as in §2):

- exactly-one-winner and exactly-one-live-row for a **three-way same-instant presentation of one
  valid secret**, 12 rounds per cell, with `handoverConfirmed` proving the handover branch ran;
- dead-secret replay refusal with the destination unchanged;
- clean 409 outcomes with no-lock **when retry is enabled**;
- fail-closed behaviour (no second winner) in the two 500 cells.

**Not established** (do not extrapolate):

- schedules producing **two consecutive 23505** on a single request (the single-retry ceiling —
  no shipped path is known to produce one; recorded as robustness, defect A2);
- interleavings beyond the three-way same-instant race (longer queues, lock-wait timeouts,
  isolation-level edge cases);
- the **dispatch** surface — provider I/O runs with no DB lock held across it (Arena 22 handoff
  §5, residual dispatch race); that narrative is untouched by this correction and is a different
  property from registration/handover contention;
- any claim that FOR UPDATE is *unnecessary in general* — it is unnecessary **for
  winner-uniqueness** and for the **tested** contention schedules; its remaining value is §4.2(2).

## 5. Disposition

| Item | Disposition |
|---|---|
| Production locking (`FOR UPDATE`) | **Unchanged — not removed** (explicit task rule) |
| `registerWithConcurrentRetry` / retry classifier | **Unchanged** |
| Arena 22 service + concurrency/retry specs | **Untouched** (`git diff` empty) |
| Original 2×2 results (§2.1) | **Preserved verbatim** |
| Original handover run (§2.2) | **Preserved verbatim** |
| Withdrawn pre-correction harness runs | **Remain withdrawn/void** (§3) |
| "Both lock and retry are necessary" sentence | **Superseded** by §4 — recorded, not deleted |
| Defect A1 (comment overstates the mechanism) | Still open, still Arena 22's to fix — comment-only edit, not made here |
| Defect A2 (single-retry ceiling) | Still open, unchanged |

## 6. Source anchors (read-only for this task)

- `src/notification/push-device-token.service.ts` — `registerForOwner` (`FOR UPDATE` on
  installation/token live rows) and `registerWithConcurrentRetry` (one bounded retry on the
  classifier's constraints)
- `src/notification/push-device-token.service.ts` classifier exports —
  `RETRYABLE_REGISTRATION_CONSTRAINTS` / `isRetryableRegistrationConflict`
- `test/arena22-workforce-push-concurrency.integration.spec.ts` — controlled T1/T2 dispatch
  interleaving (different surface: SKIP LOCKED leases; no production flag)
- `test/arena22-push-registration-retry-scope.integration.spec.ts` — narrow retry proofs
- `docs/ARENA22-HANDOFF-REPORT.md` §5 — residual dispatch race; no DB lock across provider I/O
- Original 2×2 + withdrawn-test record: Drive doc *Arena 4 — Evidence (checklist, handover,
  captures)* §3–§5; raw handover rounds: Drive `arena4-handover-concurrency.json`
