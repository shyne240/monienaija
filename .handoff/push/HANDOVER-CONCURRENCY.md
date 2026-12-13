# Handover concurrency — real server, and what the lock actually buys

**Status: containment verified against the real server. `FOR UPDATE` shown NOT load-bearing for
winner-uniqueness; it is load-bearing for a different property (see §4).**

Server: `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`, booted from a clean `tsc` build, scratch DB
`mn_push_verify`. Harness: `apps/agent-mobile/scripts/handover-concurrency-live.js`.
Evidence: `.handoff/push/evidence/handover-concurrency-real-server.json`.

## 1. The claim under test

> "Concurrent reuse is serialised by the `FOR UPDATE` above, so exactly one of two racing handovers
> can win."
> — comment on the handover branch, `push-device-token.service.ts`

## 2. What was executed

Each round: Agent A registers a fresh installation and receives a `bindingSecret`. Three
**different** principals then present that same secret at the same instant.

12 rounds. Every round: exactly one `201`, the other two `409 CONFLICT`, exactly one live row,
the winner owns it, and the row carries a verifier.

```
status distribution: {"201,409,409":7, "409,201,409":3, "409,409,201":2}
handoverConfirmed per round: 1,1,1,1,1,1,1,1,1,1,1,1
```

`handoverConfirmed` is the load-bearing assertion. Every winning response reports
`revokedPreviousOwner: true`, which is only set on the takeover branch. Without it a round could
pass via the idempotent same-owner path while never exercising handover at all. The dead-secret
race (`[409,409]`, destination unchanged) also passes.

## 3. Negative result — the lock is not what produces that outcome

I removed `FOR UPDATE` from the SQL and re-ran. **The race still passed, 12/12.**

Cause: `installation_binding_hash` is `NULL`-ed in the *same* `UPDATE` that sets `revoked_at`.
So the secret is **single-use by data construction**: a second concurrent reader still sees the
pre-commit snapshot, but its own `UPDATE` re-evaluates the predicate and finds
`revoked_at IS NOT NULL`, so it matches zero rows, fails the ownership re-read, and returns 409.
Row locking never had to arbitrate anything.

**Therefore the code comment overstates its own mechanism.** The containment is real and is
enforced by the atomic revoke-and-null-update plus the partial unique indexes — not by
`FOR UPDATE`. Worth correcting in the source comment; the *behaviour* is correct either way.

## 4. What the lock IS load-bearing for — and a latent defect it hides

`registerWithConcurrentRetry` retries **exactly once**, and only on `23505` against
`uq_push_device_tokens_installation_live` / `uq_push_device_tokens_token_live`.

Because `FOR UPDATE` serialises the read-then-write, a blocked racer re-reads the post-commit
world and returns a clean 409. Remove the lock and racers instead collide on the unique index,
burn the single retry, and **surface a 500**:

| `FOR UPDATE` | retry enabled | result |
|---|---|---|
| yes | yes | 12/12 clean — `201` + `409`s |
| yes | **no** | **FAIL** — `500` on `23505` |
| **no** | yes | 12/12 pass (retry absorbs it) |
| **no** | **no** | **FAIL** — `500` on `23505` |

So the lock's real job is keeping routine contention on the *expected 409* path instead of the
exception path. Both the lock and the retry are needed for that; neither alone is sufficient.

**Latent defect (low severity, not currently reachable in the shipped build):** the single retry
is a hard ceiling. Any workload producing two consecutive `23505` on the same request escalates a
benign race to a `500`. No shipped path is known to do that, and I did not construct one — this is
a robustness observation, not a reproduced failure. Recorded in the defect bucket, not the
acceptance bucket.

## 5. Methodological correction (recorded because it invalidated earlier evidence)

An earlier version of this harness minted a **fresh `installation_id` every round** and had the
*owner* re-present its own secret as the third racer. Both choices were wrong:

- A fresh installation never has a prior owner, so the handover branch could not run — the rounds
  were exercising *first registration*, not handover.
- A same-owner re-presentation takes the idempotent path (`revokedPreviousOwner: false`).

That is why the harness passed identically with and without the lock. The current version fixes
both and adds `winnerTookOverFromPreviousOwner`, which would now fail if handover stopped running.
Treat any earlier "12/12 green" from the pre-correction harness as **void**.
