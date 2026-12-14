# Handoff to Arena 22 — two server-owned defects, and one contract gap

- **From:** Agent-client closeout, branch `arena/843c38d0-monienaija`
- **Client HEAD at handoff:** `e31a32ba7f64219e24a57ba79f75c5b99e2790cd`
- **Server revision this handoff was assessed against:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
  (`refs/heads/arena/b27181af-monienaija`)
- **Nothing was edited on the server.** No push, merge, activation, deployment or distribution.

Three items are handed over. **Two are defects in Arena 22's service; one is a product/server
contract that does not exist.** None of the three is addressable from the Agent client alone, and
none is marked closed here.

---

## 1. `DEF-1` — a comment that misdescribes why the handover path is safe

**Severity: Low.** Behaviour is correct; the documentation of it is not. No money effect.

**Where:** `src/agent/agent-cash-to-cash-claim.service.ts`, the "AUTHORITATIVE EXECUTION BOUNDARY"
comment above `assertExecutionAuthority` (~line 713–722).

**What it says:** that re-reading mutable authority "under `FOR SHARE` locks" means "the decision and
the posting are serialized against each other".

**Why that is wrong:** the measured result is that the race still passes **12/12 with the lock
removed**. A comment that names the wrong mechanism is worse than no comment, because the next person
who needs to reason about this path will rely on it — and the actual containment is elsewhere.

**What actually contains it:** the unique-constraint violation (`23505`) is converted to a `409`
conflict rather than surfacing as a driver error. That is the mechanism the double-claim is defeated
by; the lock is not.

**Suggested action (Arena 22's call):** correct the comment to name the retry/`409` conversion as the
containment, and say plainly that the lock is not what makes this safe. **Do not remove the lock** —
this handoff is not proposing a behaviour change, only an accurate description. The original
concurrency run results must be preserved verbatim, and the withdrawn 12/12-without-lock run
explained rather than deleted.

**Why the Agent-client task did not fix it:** it is Arena 22's file, and this task was explicitly
scoped to the client and told not to edit that service.

---

## 2. `DEF-2` — a single-retry ceiling turns a lost race into a `500`

**Severity: Low**, and **not reachable in the shipped build** — no push provider is activated, so no
real registration can reach it today.

**Where:** the server push-registration endpoint. **It is not in this repository's tree** — only the
client half of the contract is. That is stated as a limitation of this handoff, not as a claim that
the endpoint is missing.

**What happens:** the client retries a binding conflict. If a request loses the binding race *twice*,
the second loss surfaces as `500` instead of `409`.

**Why it matters:** the client's contract distinguishes these. `409` with a
`PUSH_INSTALLATION_BINDING*` code is **terminal and correct** — "this installation belongs to another
Agent; that Agent must sign out, or sign in here to complete handover" — and the client deliberately
never retries it and never regenerates the installation id to escape it
(`apps/agent-mobile/src/services/push-binding.ts:351-357`). A `500` lands in the generic
`BACKEND_REJECTED` branch instead, which tells the Agent nothing actionable and invites a retry loop
the contract was designed to prevent.

**Suggested action:** map the second conflict to the same `409` + stable code rather than letting it
fall through to `500`. The client needs no change for this; it already handles `409` correctly.

**Verification note:** this cannot be confirmed from the client side, and it should not be closed on
the strength of the client's tests. It needs a real registration attempt against the endpoint.

---

## 3. `DEP-1` — the `CASH_IN` recovery contract does not exist

**Severity: not a defect.** It is a **missing contract**. Recorded as a dependency, not a bug.

**What exists:** `POST /agents/cash-in` accepts an `Idempotency-Key`.

**What does not:** any status or recovery endpoint. Verified live — `POST /agents/cash-in/recover`
returns **`404`**.

**Why the client does not work around it:** the two available workarounds are precisely the fork this
whole mechanism exists to prevent —

- **retry the same key** assumes the write is safe to repeat, which is exactly what is unproven; and
- **mint a new key** silently risks a second cash-in.

So the client shows an honest boundary and **does not infer that the outcome failed**. An unknown
outcome is reported as unknown. The exact contract the client would need is named in
`apps/agent-mobile/A088-RECOVERY.md` §3.

**Suggested action:** Arena product decides whether Cash-In gets a recoverable status endpoint like
its siblings. Until then `CASH_IN` recovery stays open and the client stays at the boundary. **This
handoff does not propose inventing the endpoint**, and the Agent-client task did not invent one.

---

## What this handoff does not claim

- It does **not** mark any of the three closed.
- It does **not** claim the server was tested beyond revision `1d8669d7`.
- It does **not** claim `DEF-1`'s comment is the only misdescription in that service — only that this
  one was measured.
- It does **not** infer device behaviour from any unit test. All 32 native checks in
  `CONSOLIDATED-ACCEPTANCE-CHECKLIST.md` remain **NOT PERFORMED**.
