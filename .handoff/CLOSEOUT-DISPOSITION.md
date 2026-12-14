# Agent client — closeout disposition

**Sanitized.** No credentials, tokens, connection strings, customer data or Agent identifiers appear
in this document or in the checklist it summarises.

| | |
|---|---|
| **Client code HEAD** — last commit touching application code | `e31a32ba7f64219e24a57ba79f75c5b99e2790cd` |
| Documentation commits | sit on top of the code HEAD; the exact full HEAD is reported in the covering message rather than baked in here, because writing it here would move it again |
| Preserved lineage commit | `a7fb62dc44e6c300a620195dd9207b65972c4128` — still an ancestor of HEAD |
| Not modified | `c1274bca7de93355e6bcf2a3be757e445d588607` (branch base), `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (server) |
| **Branch** | `arena/843c38d0-monienaija`, **local only** — nothing pushed |
| Server revision assessed | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` |
| Date | 2026-12-05 |

No push, merge, activation, deployment, distribution, real message or APK. One server-owner service
was **not** edited.

---

## 1. What changed this round

One independently executable Agent-client defect was found and fixed.

### `DEF-3` — a failed recovery claim silently consumed the Agent's one offer — **FIXED**

**Severity: Medium. The failure direction was unsafe**, which is why it was fixed rather than logged.

`usePostSignInRecovery` recorded `offeredFor.current = agentId` **before** awaiting
`claimExpiryRecoveryFor(agentId)`. The async IIFE had no `catch`. So a claim that **threw** — a
transient keystore or durable-storage failure — burned the one offer for that Agent even though the
claim had decided nothing, and escaped as an unhandled rejection.

The consequence is the wrong way round from failing safe: **the durable record still held the pending
operation, and the client stopped offering it** for the rest of the app run. Recovery would have
worked; the Agent was never taken to it.

**Fix** (`e31a32ba`): the offer is consumed only after the claim settles, and a throw is caught and
treated as *"established nothing"* — the record is not destroyed, so the next successful claim still
finds it. A `null` claim still consumes the offer, so the different-Agent path and the no-redirect-loop
guarantee are unchanged.

**Nothing at the boundary moved.** The hook still navigates only to `SessionExpiredRecovery`, never
directly to a confirm screen; the destination still comes from `resolveRecoveryDestination` over a
closed set; nothing submits money movement.

**The tests are pinned to the defect.** Two were added, and **both fail against the pre-fix source**
and pass after it:

- does *not* consume the offer when the claim throws, and reports no unhandled rejection
- still offers recovery after a failed claim once the Agent changes and returns

Suite: **44/44 suites, 591/591 tests** (was 589). `tsc --noEmit` and `eslint` clean.

---

## 2. The two open defects

| # | Defect | Severity | Affected workflow | Owner | Fixable now without a device? |
|---|---|---|---|---|---|
| `DEF-1` | A claim-path comment says the decision and the posting are "serialized against each other" under `FOR SHARE`. **What the test showed:** the tested schedules did not demonstrate that locking mechanism — the race still passed 12/12 with the lock removed, so on those schedules the lock was not what contained it. **What it does not show:** that the lock has no role in *other* schedules. Passing without a lock is not evidence the lock is unnecessary. | **Low** — behaviour correct, comment overstates what was tested | Agent cash-to-cash claim / handover (A15/A16) | **Arena 22 (server)** | **No.** Outside this task's approved scope. |
| `DEF-2` | **Unverified server concern, pending Arena 22 reproduction.** From the client side only: a registration request losing the binding race twice is reported to surface `500` instead of `409`. **Not reproduced here** — the endpoint is not in this tree, and the claim rests on the client contract, not an observed response. **Reachability is separate from provider activation:** the code path exists whether or not a provider is active; activation only removes the observations that would surface it. "Not reachable in the shipped build" was too strong — with no provider, no real registration is attempted, which is why it is unobserved, not why it cannot occur. | **Unverified** — severity cannot be set until reproduced | Android push registration (`PD-1`…`PD-7`) | **Arena 22 (server)** — owns the endpoint and the reproduction | **No.** Server-side; needs the endpoint. |

### Why `DEF-2` would matter if reproduced

If reproduced, the client distinguishes these statuses deliberately. A `409` carrying a `PUSH_INSTALLATION_BINDING*`
code is **terminal and correct** — "this device is registered to another Agent; that Agent must sign
out, or sign in here to complete handover" — and the client never retries it and never regenerates the
installation id to escape it. A `500` falls into the generic rejection branch instead, which tells the
Agent nothing actionable and invites exactly the retry loop the contract was built to prevent.

`DEF-3` was the only defect that was independently executable inside this task's approved scope, and
it is fixed. **No open implementation defect remains in the Agent client for A088.**

---

## 3. The five dependencies — one resolved this round

`DEP-5` is **resolved**; the other four are not closeable by client work and remain open. None of the
four is marked closed.

| # | Dependency | Blocks | Owner | Addressable now without a device? |
|---|---|---|---|---|
| `DEP-1` | **The `CASH_IN` recovery contract does not exist.** Cash-In accepts an `Idempotency-Key` but exposes no status endpoint — verified live, `POST /agents/cash-in/recover` → **`404`** | `CASH_IN` recovery ahead of a completed state. The client shows an honest boundary and **does not infer failure** | **Arena product + Arena 22** | **No.** A missing server contract. The two workarounds — retry the key, or mint a new one — are the exact fork the mechanism exists to prevent. The client deliberately does neither, and this round did not invent the endpoint. |
| `DEP-2` | A real Firebase project bound to `ng.monienaija.agent`, with `google-services.json` in the build (verified: **zero** in the repository) | `PD-1` … `PD-7` | **Release / ops** | **No** |
| `DEP-3` | A **physical Android handset**. An emulator is refused by the client, deliberately — a delivery failure on an emulator would prove nothing either way | `DS-`, `PD-`, `NM-`, `GN-`, `A088-` — all 32 | **QA / device lab** | **No.** This is the device dependency itself |
| `DEP-4` | Push provider activation (APNs/FCM dispatch) and APK distribution | End-to-end delivery | **Release / ops** — out of scope by instruction | **No** |
| `DEP-5` | **RESOLVED** — the governed synthetic fixture supports this case. `GovernedFinancialFixture.makeCustomerEligible()` → `makeCustomerFinanciallyEligible()`, through the governed `CUSTOMER_INSTITUTION_ENROLMENT_CHANGE` workflow with `financialEligibility: 'ELIGIBLE'`. Verified on a disposable PostgreSQL 18.4 cluster: A16 #1 (customer-wallet claim) PASS, A16 #41 (Agent-cash claim) PASS, A16 #42 (refusal: no current approved assessment, before OTP consumption) PASS, precondition codes 9/9 PASS. No KYC evidence fabricated, no permission broadened — the suite installs its own trusted-evidence reader and the gate still evaluates. | **No longer blocks** — success screens and receipts are reachable in a disposable environment | **Arena 22 (fixtures)** — already supports it | **Yes — done.** Disposable cluster only; shared `mn_cm_audit` untouched. |

`DEP-1` is a **contract gap, not a client defect**.


### 3.1 What resolved `DEP-5`

The blocked case was: a resolvable customer wallet (a customer passing the KYC evidence gate) and
authorisation to execute financial writes on a scratch DB.

**The exact refusal it depended on** was `CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT` (Agent-cash) and
`CUSTOMER_KYC_ASSESSMENT_NOT_VALID` (customer-wallet), raised from
`IdentityEligibilityService.evaluate` when the verdict is not `ELIGIBLE` — including the
`UNABLE_TO_DETERMINE` fail-closed path.

**The required authority** was the governed enrolment workflow
(`CUSTOMER_INSTITUTION_ENROLMENT_CHANGE`) plus a current approved KYC assessment carrying a recorded
assessor. The fixture supplies exactly that through `makeCustomerEligible()` →
`makeCustomerFinanciallyEligible()`, composing accepted test seams rather than writing an approval
row directly.

**Verified on a disposable PostgreSQL 18.4 cluster** (embedded, loopback, dropped after — the shared
`mn_cm_audit` database was not touched):

| Case | Result |
|---|---|
| Customer-wallet claim, eligible customer (A16 #1) | **PASS** |
| Agent-cash claim, eligible customer (A16 #41) | **PASS** |
| Refusal — no current approved assessment before OTP consumption (A16 #42) | **PASS** |
| Precondition machine-code contract | **9/9 PASS** |

**No KYC evidence was fabricated and no permission was broadened.** A16 #42 is the evidence: a
customer without a current approved assessment is still refused before any OTP exists to consume, so
the gate is being evaluated, not bypassed.

**This resolves a dependency, not an A088 item.** `DEP-5` blocked success screens and receipts, not
A088. All 32 native checks are unaffected.

---

## 4. All 32 native checks remain NOT PERFORMED

| Bucket | Open | Performed |
|---|---|---|
| Durable storage (`DS-1`…`DS-5`) | 5 | **0** |
| Push / device (`PD-1`…`PD-7`) | 7 | **0** |
| Motion (`NM-1`…`NM-3`) | 3 | **0** |
| General native (`GN-1`…`GN-6`) | 6 | **0** |
| A088 end-to-end (`A088-1`…`A088-11`) | 11 | **0** |
| **Total** | **32** | **0** |

The `DEF-3` fix does not move any of these. **A test that a client asks to route is not a device that
did route.** No acceptance item is passed, and none will be until a handset exercises it.

---

## 5. Lineage — `ed8c9d82` / `e78582ff`

The ancestor check that preserves `a7fb62dc44e6c300a620195dd9207b65972c4128` **does not reconcile**
the separate `ed8c9d82` / `e78582ff` report, and is not evidence about it.

**Both commits are absent from this checkout.** `git cat-file -t` fails for each with "malformed
object name", and no object with either prefix exists anywhere in `git rev-list --all --objects`.
They are not ancestors, not descendants, and not present as loose or packed objects.

**Nothing from that lineage was merged, copied, cherry-picked or reconciled.** Whether its findings
agree with this document is open to whoever holds that branch; it cannot be answered from this
workspace.

---

## 6. What this document does not claim

- It does **not** claim any of the 32 native checks passed.
- It does **not** treat the unit fix as device evidence.
- It does **not** claim the server was tested beyond `1d8669d7`.
- It does **not** close `DEF-1`, `DEF-2` or any dependency.
- It does **not** reconcile `ed8c9d82` / `e78582ff`.
- It does **not** claim anonymous access to the Drive folder was verified — permission objects were
  checked, which is a different thing.
