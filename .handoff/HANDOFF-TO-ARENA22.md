# Handoff to Arena 22 — one server-owned comment defect, one unverified concern, one contract gap

- **From:** Agent-client closeout, branch `arena/843c38d0-monienaija`
- **Client HEAD at handoff:** `e31a32ba7f64219e24a57ba79f75c5b99e2790cd`
- **Server revision this handoff was assessed against:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
  (`refs/heads/arena/b27181af-monienaija`)
- **Nothing was edited on the server.** No push, merge, activation, deployment or distribution.

Three items are handed over, and they are **not the same kind of thing**:

- **`DEF-1`** is a **confirmed comment defect** — the comment overstates what the concurrency test
  demonstrated. The code behaves correctly; only the description is wrong.
- **`DEF-2`** is an **unverified server concern pending Arena 22 reproduction**. It is not a confirmed
  defect, and severity cannot be set until it is reproduced.
- **`DEP-1`** is a **missing product/server contract**, not a defect at all.

None of the three is addressable from the Agent client alone, and none is marked closed here.
`DEP-5` was resolved on the client side this round and needs nothing from Arena 22 (see §4).

---

## 1. `DEF-1` — a comment that overstates what the concurrency test demonstrated

**Severity: Low.** Behaviour is correct; the documentation of it is not. No money effect.

**Where:** `src/agent/agent-cash-to-cash-claim.service.ts`, the "AUTHORITATIVE EXECUTION BOUNDARY"
comment above `assertExecutionAuthority` (~line 713–722).

**What it says:** that re-reading mutable authority "under `FOR SHARE` locks" means "the decision and
the posting are serialized against each other".

**Why that overstates it:** the **tested schedules** did not demonstrate that locking mechanism —
the race still passed **12/12 with the lock removed**. On those schedules the lock was not what
contained the race.

**What that does not show:** that the lock has no role in *other* schedules. Passing without a lock
is evidence that this test does not exercise it, not evidence the lock is unnecessary. The comment
should therefore be narrowed to what was tested, not reversed — and the lock should **not** be
removed on the strength of a 12/12-without-lock run.

**What the tested schedules suggest contains it:** the unique-constraint violation (`23505`) is
converted to a `409` conflict rather than surfacing as a driver error. That is what the run
demonstrated on those schedules.

**Suggested action (Arena 22's call):** narrow the comment to what was measured — that on the tested
schedules the retry/`409` conversion is what contained the race, and that the lock was not what
contained it there. Do not state the lock has no role in other schedules. **Do not remove the lock** —
this handoff proposes no behaviour change, only an accurate description. The original concurrency run
results must be preserved verbatim, and the withdrawn 12/12-without-lock run explained rather than
deleted.

**Why the Agent-client task did not fix it:** it is Arena 22's file, and this task was explicitly
scoped to the client and told not to edit that service.

---

## 2. `DEF-2` — unverified server concern, pending Arena 22 reproduction

**Severity: unverified.** Severity cannot be set until Arena 22 reproduces it. This is **not a
confirmed defect**; it is a concern registered from the client side only.

**Reachability is separate from provider activation.** The code path exists on the server whether or
not a provider is active. Provider activation removes the *observations* that would surface it to a
user — with no provider, no real registration is attempted, which is why it is unobserved, not why it
cannot occur. Saying "not reachable in the shipped build" conflated the two.

**Where:** the server push-registration endpoint. **It is not in this repository's tree** — only the
client half of the contract is. That is stated as a limitation of this handoff, not as a claim that
the endpoint is missing.

**What is reported (unreproduced):** the client retries a binding conflict. If a request loses the
binding race *twice*, the second loss is said to surface as `500` instead of `409`. This rests on
reading the client contract, not on an observed server response.

**Why it would matter if reproduced:** the client's contract distinguishes these. `409` with a
`PUSH_INSTALLATION_BINDING*` code is **terminal and correct** — "this installation belongs to another
Agent; that Agent must sign out, or sign in here to complete handover" — and the client deliberately
never retries it and never regenerates the installation id to escape it
(`apps/agent-mobile/src/services/push-binding.ts:351-357`). A `500` lands in the generic
`BACKEND_REJECTED` branch instead, which tells the Agent nothing actionable and invites a retry loop
the contract was designed to prevent.

**Suggested action — reproduction first.** Arena 22 owns the endpoint. Reproduce the double loss
before changing anything: if a `500` is observed, map the second conflict to the same `409` + stable
code rather than letting it fall through. The client needs no change either way; it already handles
`409` correctly.

**Verification note:** this cannot be confirmed or refuted from the client side, and it should not be
closed on the strength of the client's tests. **Reproduction by Arena 22 is the next step** — a real
registration attempt against the endpoint, ideally with provider activation so the path is observed.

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

## 4. `DEP-5` — resolved, no action needed

`DEP-5` (a resolvable customer wallet and authority to execute financial writes on a scratch DB) is
**no longer a blocker**. The governed synthetic fixture supports it:
`GovernedFinancialFixture.makeCustomerEligible()` → `makeCustomerFinanciallyEligible()` through
`CUSTOMER_INSTITUTION_ENROLMENT_CHANGE` with `financialEligibility: 'ELIGIBLE'`.

Verified on a disposable PostgreSQL 18.4 cluster: A16 #1 (customer-wallet claim) PASS, A16 #41
(Agent-cash claim) PASS, A16 #42 (refusal — no current approved assessment, before OTP consumption)
PASS, precondition codes 9/9 PASS. No KYC evidence fabricated, no permission broadened.

This is recorded here for completeness: **Arena 22 needs to do nothing for it.** It does not resolve
any A088 item.

---

## What this handoff does not claim

- It does **not** mark any of the three closed.
- It does **not** claim the server was tested beyond revision `1d8669d7`.
- It does **not** claim `DEF-1`'s comment is the only misdescription in that service — only that this
  one was measured.
- It does **not** claim `DEF-2` is a real defect. It is unverified until Arena 22 reproduces it.
- It does **not** claim the 12/12-without-lock run proves the lock is unnecessary. It shows the tested
  schedules did not exercise it.
- It does **not** infer device behaviour from any unit test. All 32 native checks in
  `CONSOLIDATED-ACCEPTANCE-CHECKLIST.md` remain **NOT PERFORMED**.
