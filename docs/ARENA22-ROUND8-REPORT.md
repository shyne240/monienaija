# ARENA 22 — Round 8 report: the STAFF_WEB fail-closed guard

**Browser registration is now refused by the server, not merely unshipped. Customer and Agent native
registration are unchanged. WebAuthn requirements are recorded as binding conditions for ever lifting
the guard.**

**Commits:** see §7 for exact SHAs. Nothing pushed, merged, deployed or distributed. **Capabilities
ungranted, groups/bulk disabled, PUSH inactive.**

---

## 1. What was wrong

Round 7 recorded an honest gap: the staff push route **was reachable over HTTP** and spoke the
**native bearer DTO** — the same `bindingSecret` / `resetBinding` contract the Android clients use.
Nothing in production called it, because no browser client exists. But "no caller exists yet" is not
a control. A future endpoint, a background helper, a forgotten script, or a third-party integration
would have received a working **bearer-bound `STAFF_WEB` destination** — precisely the weaker
mechanism the WebAuthn decision rejects.

The instruction was explicit: refuse `STAFF_WEB` registration through the native bearer DTO until
WebAuthn is implemented and verified. That is now enforced in the server.

---

## 2. The guard

```
503  STAFF_WEB_BINDING_NOT_AVAILABLE
```

`PushDeviceTokenService.registerForOwner` refuses any `STAFF_WEB` scope before doing anything else.

### Why the service and not the controller

`registerForOwner` is the **single funnel** every registration path reaches — the customer
`register()`, the agent controller, the staff controller, and any caller that does not exist yet. A
controller-only guard looks correct in review and leaves the service callable by anything else, which
is how guards quietly stop guarding. There is a test that calls the service directly specifically to
prove this.

### Why it fires first

The check runs **before** input validation, session checks, the `FOR UPDATE` lock, and any write. A
closed surface must not depend on whether the payload happened to parse, and it must not take a lock
to say no.

### What it does not do

It refuses **creation only**. It does not touch:

| Behaviour                | State                                               |
| ------------------------ | --------------------------------------------------- |
| Staff browser REGISTER   | **Refused, 503**, nothing written                   |
| Staff browser LIST       | Allowed — returns its own (empty) destinations      |
| Staff browser REVOKE     | **Allowed** — a closed surface must remain exitable |
| Customer native register | Unchanged, 201                                      |
| Agent native register    | Unchanged, 201                                      |

Closing a door must not trap someone inside: a browser with a row created before the guard (or by an
operator) can still log out and clear it. Both directions are tested.

---

## 3. Coverage — every reachable registration path, over real HTTP

`test/arena22-staff-web-guard.integration.spec.ts` — **11 / 11**.

| #   | Path covered                                          | Assertion                                     |
| --- | ----------------------------------------------------- | --------------------------------------------- |
| 1   | Staff POST, valid session, well-formed native body    | 503 `STAFF_WEB_BINDING_NOT_AVAILABLE`, 0 rows |
| 2   | Staff POST **carrying a `bindingSecret`**             | refused — a bearer proof is not a substitute  |
| 3   | Staff POST **carrying `resetBinding`**                | refused — the recovery flag is not a bypass   |
| 4   | Staff POST with a **malformed** body                  | refused (400 or 503), **no write**            |
| 5   | Staff POST by a **read-only** principal               | refused (403 or 503), no write                |
| 6   | **Service layer directly** (bypassing the controller) | rejects 503 — guard is not controller-only    |
| 7   | Service layer with **every other input valid**        | rejects 503 — guard is not input-dependent    |
| 8   | **CUSTOMER** native registration                      | **201**, `bindingSecretIssued` returned       |
| 9   | **AGENT** native registration                         | **201**, `AGENT_ANDROID` scope                |
| 10  | Staff **REVOKE** on a pre-seeded row                  | **200**, row retired                          |
| 11  | Staff **LIST**                                        | **200** — surface not over-closed             |

Rows 2 and 3 are the ones that matter most: they are the two ways the native bearer mechanism could
have leaked back in through the same route.

**Negative control:** removing the guard fails **5 of the 11**. The suite is not decorative.

Test 8 uses a **real customer login** (`POST /customers/sessions`), not a hand-inserted session row —
a forged row 401s and would make the test prove the wrong thing.

---

## 4. Behaviour-preserving changes to existing suites

Three suites asserted the old _permissive_ staff behaviour. Two of them were pinning properties that
are still worth having, so the coverage was **preserved rather than deleted**:

| Suite                            | Change                                                                                                                                                                                                                                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arena22-push-registration-http` | The staff 201 test now asserts the **503 refusal** and zero writes. This is the test the guard exists to invert.                                                                                                                                                                                                                  |
| `arena22-push-audiences`         | Staff rows are **seeded directly** instead of registered. Those tests assert _resolution_ and _session lifecycle_ — a live session resolves a destination; logout/expiry end eligibility without browser cooperation. All still true, and all still tested.                                                                       |
| `arena22-push-self-registration` | Staff rows seeded for scope-attribution, revocation-scoping and expired-session tests. One test that previously expected `PUSH_INSTALLATION_BINDING_UNPROVEN` now expects `STAFF_WEB_BINDING_NOT_AVAILABLE` — the property (cannot evict another principal) is unchanged and now holds _more_ strongly, since creation is closed. |

**No coverage was dropped.** Each converted fixture carries a comment stating what the test now
proves and why the row is seeded.

---

## 5. WebAuthn requirements — binding conditions for lifting the guard

Recorded in `docs/ARENA22-STAFF-BROWSER-PROTOCOL-DECISION.md` §6. The guard is **removed in the same
commit that proves the replacement, never before it.**

### 5.1 User verification is mandatory

- `userVerification: 'required'` on **both** `create()` and `get()`.
- The server **refuses** any assertion whose authenticator data reports `uv = false`. The client flag
  is a request; the signed flag is the control.
- Applies equally to **binding and handover**. A possession-only assertion can do neither.
- Consequence, stated plainly: a roaming key without a PIN cannot bind a staff browser destination.
  That is the intended trade. An earlier `'preferred'` draft is withdrawn.

### 5.2 Challenges: server-validated, single-use, expiring, bound

Every challenge is server-issued and persisted with **four** bindings before it can be redeemed:

| Binding         | Failure mode it prevents                                                            |
| --------------- | ----------------------------------------------------------------------------------- |
| **Principal**   | A challenge issued to A redeemed by B                                               |
| **Operation**   | A `create` challenge reused for a handover `get`                                    |
| **Destination** | A challenge bound to one `installationId` used for another                          |
| **Expiry**      | Replay after a stale challenge; TTL ≤ 120 s, checked server-side, `409` not refresh |

Plus: CSPRNG ≥ 128 bits; consumed **inside the write transaction** so a replay finds it redeemed; and
a failed verification must not grief a legitimate holder out of registering.

### 5.3 Origin and RP ID

- `clientDataJSON.origin` matched against an **exact** allowlist entry — no wildcard, no suffix match.
- `authenticatorData.rpIdHash === SHA-256(configured RP ID)`.
- A mismatch is a refusal, never a warning.

### 5.4 No WebCrypto, no bearer fallback

- No WebCrypto key is ever created for this purpose.
- No `bindingSecret` is accepted from a browser; no browser row may carry
  `installation_binding_hash`.
- WebAuthn unavailable → `WEBAUTHN_UNAVAILABLE`, browser stays **unregistered**. No degradation.

### 5.5 Tests required before the guard lifts

First bind; replayed challenge; expired challenge; wrong principal; wrong operation; wrong
installation; wrong origin; wrong RP ID; `uv = false`; handover by a non-bound credential (victim
untouched); concurrent handover (exactly one winner); logout unbinding; `WEBAUTHN_UNAVAILABLE`
leaving the browser unregistered. **All green, in one commit with the guard's removal.**

---

## 6. Per-client implementation and acceptance table

The distinction that matters: _implemented in this repository_ is not the same as _accepted against
the real server_, and neither is the same as _runnable on a device_.

| Client                          | Binding implemented?                                                                                                                                     | Contract tests                                                                        | End-to-end against real server                                                           | Acceptance status                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Arena 20 — Customer Android** | **Yes** — `push-notifications.ts` reads `bindingSecretIssued`, persists via `setDurable`, resets only on lost verifier, presents the secret for handover | **13/13** `push-binding-contract.test.ts` (negative control: 10 fail without the fix) | **8/8** `arena22-customer-client-e2e.integration.spec.ts` with a **real customer login** | **ACCEPTED at the contract level.** Not device-verified (see §8).         |
| **Arena 3 — Agent Android**     | **No** — no `expo-notifications`, no token acquisition, no `services/push-*`                                                                             | none                                                                                  | none                                                                                     | **NOT STARTED.** Reference: the Customer implementation and its 13 tests. |
| **Arena 22 — Staff browser**    | **No** — WebAuthn only, not implemented, and now **refused by the server**                                                                               | guard **11/11**; WebAuthn tests do not exist yet                                      | guard suite is real HTTP + real PostgreSQL                                               | **CLOSED by design.** Registration cannot succeed.                        |

Customer push is **not** described as implemented in general — only as _passing the server contract in
this repository_. It has never run on a handset, and `expo-secure-store`'s real-device behaviour is
unproven here.

---

## 7. Exact commit SHAs

| Commit     | Purpose                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `5fbb3e7e` | Restore rounds 6–7 surface after the branch reverted to `aa6e706`                                    |
| `55d2c8f0` | **The STAFF_WEB fail-closed guard**, its 11-test suite, and the behaviour-preserving fixture changes |
| `aa6e706`  | Branch base (unchanged upstream merge)                                                               |

Git history was **unshallowed** to 1,640 commits so `test/consolidated-matrix.spec.ts` can verify real
ancestry of `dd1b631`. The assertion was not weakened.

---

## 8. Test totals — unit and integration separated

### Integration

| Scope                                                         | Suites | Tests   | Result                            |
| ------------------------------------------------------------- | ------ | ------- | --------------------------------- |
| ARENA 22, batch A (`push`, `customer`, `staff`)               | 8      | 147     | **147 / 147**, exit 0             |
| ARENA 22, batch B (`workforce`, audiences, self-registration) | 9      | 153     | **153 / 153**, exit 0             |
| **ARENA 22 total**                                            | **17** | **300** | **300 / 300, zero failures**      |
| Guard suite, isolated                                         | 1      | 11      | **11 / 11** (also inside batch A) |

### Unit

Not re-run this round — the guard changes only the integration-visible service path, and the round-7
figures (335 suites, **3,919 / 3,919**) remain the last full measurement. **Recorded as not
re-executed this round**, not as re-confirmed.

### Memory discipline

A single `arena22` pass (12 suites) previously passed 6 suites and died with exit 134 (`heap out of
memory`) — **zero assertion failures**. Split into two smaller batches, each ran to completion. The
~3.9 GB sandbox cannot hold the whole battery in one process; that is a resource limit, not a result.

---

## 9. Remaining unexecuted checks — explicit

1. **Round-8 unit suite not re-run** (§8).
2. **WebAuthn browser implementation** — none. Only the decision, the requirements, and the guard.
3. **No real-device run** for Customer Android. The end-to-end suite proves client logic against the
   real server; it cannot prove keystore behaviour or FCM delivery.
4. **Agent Android** — no code, no tests, untouched.
5. **No capability granted, no push sent.** Every send path refuses all callers by design.

---

## 10. Next action

**Implement WebAuthn against §5, in one commit with the guard's removal** — the guard must never be
lifted ahead of the proof. The concrete first step is the challenge-issue endpoint and its persistence
`(principal, operation, installationId, expiresAt)`, because every one of the required tests depends
on challenge state existing before assertions can be written.

For Agent Android, the next step is unchanged: build the push substrate, using
`apps/customer-mobile/src/services/push-notifications.ts` and its 13 tests as the reference.

---

## 11. Copyable URLs

Round 8 report (this document):

```
https://docs.google.com/document/d/1tpLFdD858XePvHWsKhT-sugwZu2Pw0hdTN6keHIqcdI/edit?usp=drivesdk
```

Staff-browser protocol decision (amended: user verification REQUIRED, guard enforced):

```
https://docs.google.com/document/d/1mMdxjdP-KVTuxhnJpbXgtlhwHYS17Ib3rzxOUIwMfrQ/edit?usp=drivesdk
```

Native installation-binding contract (relay to Arena 20 and Arena 3):

```
https://docs.google.com/document/d/1yrCN730Rkv1N8PBX7KFsND7Qvk6EuAUsShc7wStQRgs/edit?usp=drivesdk
```

Handoff report (corrected, round 6):

```
https://docs.google.com/document/d/15PrGBulz9UNFTUKn8Oskv_lMCoVRn83OrZ6XxfOkKUE/edit?usp=drivesdk
```

Repository (this branch):

```
https://github.com/shyne240/monienaija/tree/arena/b27181af-monienaija
```
