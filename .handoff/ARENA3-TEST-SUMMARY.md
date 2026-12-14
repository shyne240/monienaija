# Arena 3 — test summary

**Date:** 2026-12-05 · **Client:** `4238b311`, `df6e2a47` · **Server:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
Local only. Nothing pushed, merged, deployed, activated or distributed.

Every number below is a run that happened this round or is explicitly reused from one that did.
Nothing is projected.

---

## 1. Concurrency — corrected (Arena 22 handoff)

**Withdrawn claim:** "both the row lock and the retry are necessary." It contradicted its own table,
so it is retracted rather than softened. The original run results are preserved unchanged in
`handover-concurrency.json`, `handover-lock-noretry.json`, `handover-noguard2.json` and
`handover-nolock-noretry.json`; the withdrawn test is explained in `CONCURRENCY-FINDING.md`, not
deleted.

| Cell | `FOR UPDATE` | retry | rounds | verdict |
|---|---|---|---|---|
| 1 | yes | yes | 12/12 | PASS |
| 2 | **no** | yes | **12/12** | **PASS** |
| 3 | yes | no | 2/12 | FAIL — `23505` 500s |
| 4 | no | no | 1/12 | FAIL — `23505` 500s |

**What the matrix actually establishes, in three separate claims:**

- **(a) Single-use binding-secret safety** — established, and **independent of the lock**. Containment
  comes from `installation_binding_hash` being NULL-ed in the same `UPDATE` that sets `revoked_at`,
  not from `FOR UPDATE`.
- **(b) Contention / error handling** — the retry alone suffices at this level of concurrency; it
  converts `23505` into a single `409`. Without it, losers surface as 500s.
- **(c) Scope of the evidence** — 3–4 racers, one row, single node, 12 rounds. **No statement about
  lock value at higher concurrency is made**, because it was not tested.

**Harness caveat, disclosed rather than buried:** the four 2×2 cells ran on a harness that generated a
fresh `installation_id` per round, so they exercised *registration* contention, not the *handover*
branch. Cell 2 was then re-run 12/12 against the corrected harness. Production locking was **not**
removed and Arena 22's service was **not** edited — this is a handoff, not a code change.

## 2. A088 — client behaviour

| Run | Result |
|---|---|
| `npx jest` in `apps/agent-mobile` (full) | **42 / 42 suites · 574 / 574 tests PASS**, 37.5 s |
| `tsc --noEmit -p tsconfig.json` | clean |
| `eslint` on touched source files | clean |
| `__tests__/session-expiry-recovery.test.ts` | 20 tests |
| `__tests__/startup.test.tsx` (with recovery mock) | 5 tests |

The 20 recovery tests assert the shipped predicates, not a re-implementation: record/read-back;
cross-Agent isolation on read, claim *and* clear; forged records rejected; an extra `accessToken`
field rejected; unknown operation types rejected; malformed JSON treated as absent; the full
destination allowlist including `Home`, `WalletToCashSuccess`, `../../evil`, `__proto__` and
`toString`; expiry 401 records but **wrong-PIN 401 does not**; the original key preserved; expiry
never clearing the pending operation.

## 3. A088 — server contract (new this round)

`test/a088-session-expiry-recovery.integration.spec.ts` — real PostgreSQL, real HTTP, governed
fixture. **7 / 7 PASS**, twice (before and after a typing refactor).

| # | Assertion | Result |
|---|---|---|
| 1 | Original key returns the **existing** result after re-authentication | ✓ `REPLAYED`, same `journalId` |
| 2 | **Different Agent** cannot recover, see or clear the operation | ✓ `404`, no leak; owner still recovers |
| 3 | Expired bearer token **stays dead** | ✓ `401` before and after |
| 4 | Unknown key refused, not invented | ✓ `404` |
| 5 | Recovery requires a live session | ✓ anonymous `401` |
| 6 | No `CASH_IN` recovery endpoint exists | ✓ `404` |
| 7 | New operation after recovery still needs PIN + OTP | ✓ rejected |

### Separation of evidence types — deliberately kept apart

| Layer | Status |
|---|---|
| Client logic, mocked platform modules | **Verified** (20 tests) |
| Server contract, real HTTP + real PostgreSQL | **Verified** (7 tests) |
| Browser / web rendering capture of this state | **Not obtained** |
| Native durable storage on a physical device | **Open** — mocked platform modules only |

No storage safeguard was weakened to obtain any capture. Physical-device acceptance remains open and
is not claimed.

## 4. What this summary does not claim

- Not CI. All local Jest runs.
- Not wider verification than executed: 3–4 racers is not high concurrency; one suite is not a
  device.
- A088's frame stays **partial** — the in-place return to the interrupted screen is still
  unimplemented by design decision, and that was not changed this round.
- `CASH_IN` recovery is **not** implemented, because the server contract does not exist. The exact
  missing contract is named in `apps/agent-mobile/A088-RECOVERY.md` §3.
