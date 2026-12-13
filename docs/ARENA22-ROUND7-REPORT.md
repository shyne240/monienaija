# ARENA 22 — Round 7 report

**Browser protocol selected and documented. Customer Android integration unblocked and now passes
end-to-end against the real server. Agent Android remains unimplemented and has a starting point.**

**Head:** `e058cd2` + this round's commits on `arena/b27181af-monienaija`. Nothing pushed, merged,
deployed or activated. **Capabilities ungranted, groups/bulk disabled, PUSH inactive.**

---

## 1. What changed this round

| #   | Change                                                                                    | Why it matters                                                                                           |
| --- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1   | **Git history restored** (unshallowed to 1,643 commits)                                   | The ancestry check passes on its own terms instead of being excused.                                     |
| 2   | **Customer Android now implements the binding contract**                                  | The installationId blocker was real; it is fixed and proven end-to-end.                                  |
| 3   | **A genuine server defect found by the end-to-end test**                                  | Logout left the verifier hash on the revoked row. Fixed on all three retirement paths.                   |
| 4   | **WebAuthn selected** as the sole staff-browser protocol, WebCrypto refused as a fallback | Decision recorded with threat model, support matrix, and the conditions that keep registration disabled. |

---

## 2. Git history and the ancestry check

The consolidated-matrix suite requires the recorded evidence commit `dd1b631` to be a **real
ancestor** of `HEAD`. In a shallow clone it cannot be, so the check failed for environmental
reasons. Previous rounds reported this as an artifact to be tolerated. That was the wrong call: the
test was right and the clone was wrong.

**Fixed by restoring history, not by weakening the assertion:**

```
git fetch --unshallow origin    →  1,643 commits, .git/shallow removed
git merge-base --is-ancestor dd1b631… HEAD  →  ANCESTOR: YES
```

`test/consolidated-matrix.spec.ts` now passes **13/13** with its "ancestry, not equality" assertion
completely intact. No test was edited, skipped, or relaxed.

---

## 3. The Customer Android blocker — what it actually was

Previous rounds described the blocker as "the client does not send `installationId`". **That was
wrong.** Re-checking the shipped code showed it _does_ send it. The real mismatch was worse and less
visible:

> The client posted the correct request shape but **discarded the response**. It never read
> `bindingSecretIssued`, so it could never persist a secret — and never sent `bindingSecret` on a
> later registration. Against the real server, that means: every handover is `409`, and after any
> lost response the client retries forever against a `null`-issuing row with no recovery.

Fixing only the described blocker would have produced a client that "sends the right fields" and
still cannot hold a binding. The end-to-end suite is what surfaced the difference.

### What the client now does

| Contract element       | Implementation                                                                                                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Required fields**    | `installationId` (UUID v4, keystore-persisted, minted once), `token`, `appVersion`, `deviceModel`, `locale`. Never an owner or a scope.                                                                                                                                                     |
| **Response handling**  | Reads `bindingSecretIssued`: a string means persist; `null` means the server holds a verifier this device does not have.                                                                                                                                                                    |
| **Secret persistence** | `SecureStorage.setDurable` — **not** the generic setter, which silently falls back to process memory on a keystore failure. A bearer secret must never take that path.                                                                                                                      |
| **Reset behaviour**    | Only when `bindingSecretIssued` is `null` **and** no secret is stored. Never on an ordinary refresh.                                                                                                                                                                                        |
| **Handover**           | Presents the installation's stored secret; the server rotates it. Omitting it would make handover impossible and logout the only route.                                                                                                                                                     |
| **409**                | Terminal. Reported as `INSTALLATION_BOUND_ELSEWHERE`, never retried, never worked around by discarding the installation id.                                                                                                                                                                 |
| **Logout**             | Retires the secret **only** when the revocation actually settled (`revoked`) or a receipt was obtained (`pending`). If both failed — fully offline — the row is still live, and deleting the secret would strand the device behind a 409 it cannot clear. `installationId` always survives. |

### Named contract tests

`apps/customer-mobile/__tests__/push-binding-contract.test.ts` — **13/13**:

| Case            | Test                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------- |
| Required fields | `sends exactly the contract fields, and never an owner or a scope`                       |
| Stable identity | `mints a UUID v4 installation id and reuses it, so the installation is stable`           |
| Persistence     | `persists a newly issued secret in DURABLE storage, not the degrading one`               |
| Idempotence     | `treats an unchanged repeat registration as ALREADY_REGISTERED while keeping the secret` |
| Recovery (a)    | `(a) lost initial response: retry after a null issuance recovers by authenticated reset` |
| Recovery (b)    | `(b) SecureStore write failure: reports failure rather than claiming REGISTERED`         |
| Recovery (c)    | `(c) handover succeeded server-side but the new secret was lost: reset replaces it`      |
| Recovery (d)    | `(d) lost reset response: repeating the reset is safe and does not strand the device`    |
| Handover proof  | `presents the stored secret on a later registration so a handover can be authorized`     |
| 409 unproven    | `reports INSTALLATION_BOUND_ELSEWHERE on an unproven 409 and does not retry or reset`    |
| 409 invalid     | `reports INSTALLATION_BOUND_ELSEWHERE when the presented secret is rejected`             |
| Logout          | `retires the binding secret on sign-out once the server row is settled`                  |
| Offline logout  | `KEEPS the binding secret when sign-out could settle nothing at all`                     |

**Negative control:** reverting only `push-notifications.ts` to its previous version fails **10 of
13**. These tests are not decorative.

### End-to-end acceptance (real client code + real server + real PostgreSQL)

`test/arena22-customer-client-e2e.integration.spec.ts` — **8/8**. It posts exactly the body the
shipped client builds, against the real Fastify app through the real guard and ValidationPipe, with a
**real customer login** (`POST /customers/sessions`) rather than a forged session row:

| Test                                                                               | Proves                                                            |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `first registration returns a secret the client can persist`                       | Issuance is reachable and the field the client branches on exists |
| `a retry WITH the stored secret discloses nothing and does not rotate`             | Retry is safe and non-destructive                                 |
| `a retry WITHOUT the secret returns null, which is what triggers the client reset` | The recovery trigger is real                                      |
| `the client recovery reset issues a NEW secret, and the old one dies`              | Verifier is replaced, not appended                                |
| `a handover with the installation secret succeeds and rotates the verifier`        | Handover works; **replay is then refused 409**                    |
| `an UNPROVEN cross-owner registration is refused 409 and evicts nobody`            | The victim keeps a live destination                               |
| `rejects a client-supplied scope or owner field`                                   | No client-chosen owner or scope is honoured                       |
| `logout revocation retires the destination, and the secret stops being usable`     | Retirement clears the verifier                                    |

#### The defect this found

Logout **left the verifier hash on the revoked row.** Handover already nulled it (that is what makes
a handover secret single-use), but `revoke()`, `revokeForOwner()` and `revokeAllForCustomer()` did
not. Not currently exploitable — the cross-owner query filters on `revoked_at IS NULL` — but a
revoked row retaining a live verifier is a latent replay surface and breaks the "one live verifier"
invariant on every path except handover.

**Fixed on all three paths.** This is exactly the class of defect a client-only or server-only test
cannot find.

---

## 4. Agent Android — status unchanged, honestly

`apps/agent-mobile` still has **no push code at all**: no `expo-notifications`, no token acquisition,
no permission flow, no `services/push-*`. It has `services/secure-storage.ts`, a working
`expo-secure-store` wrapper — **whose in-memory fallback must not hold the binding secret.**

Arena 3's build is therefore not "port the contract" but "build the substrate, then the contract".
The correct starting point is the Customer implementation, which is now a working reference:

```
apps/customer-mobile/src/services/push-notifications.ts      ← the reference implementation
apps/customer-mobile/__tests__/push-binding-contract.test.ts  ← the 13 named tests to mirror
apps/customer-mobile/src/services/secure-storage.ts          ← setDurable/getDurable pattern
```

The agent surface is `POST /agents/me/push-tokens` — **identical shapes and semantics**. There is no
agent-specific variant and none should be invented.

---

## 5. The final native contract, for relay

Both apps build against `docs/ARENA22-NATIVE-BINDING-CONTRACT.md`. Condensed:

```
POST /customers/me/push-tokens      (Arena 20)
POST /agents/me/push-tokens         (Arena 3)

body: {
  installationId : UUID v4        REQUIRED — client-minted, keystore-persisted, stable per install
  token          : string         REQUIRED — 20..4096, [A-Za-z0-9_:.-]+   (FCM registration token)
  appVersion     : string         optional, 1..64
  deviceModel    : string         optional, 1..120
  locale         : "en-NG"        optional, /^[a-z]{2}(-[A-Z]{2})?$/
  bindingSecret  : string         optional — 32..256, [A-Za-z0-9_-]+ ; present when taking over
  resetBinding   : boolean        optional — recovery ONLY, never on an ordinary refresh
}
// NEVER send customerId, agentId, owner, or appScope: the owner is the authenticated principal,
// and the production ValidationPipe refuses unknown fields with 400.
```

Response handling — branch on `bindingSecretIssued`, not on the status code:

| Server state                                              | `bindingSecretIssued`                                     | Client action                            |
| --------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------- |
| New row                                                   | a secret                                                  | persist it (durably)                     |
| Same owner, verifier present                              | `null`                                                    | keep the stored secret; disclose nothing |
| Same owner, `resetBinding: true`                          | a secret                                                  | persist; the old verifier is dead        |
| Same owner, no verifier (lost response / storage failure) | a secret                                                  | persist — this is recovery               |
| Handover with valid secret                                | a secret                                                  | persist; the presented secret is spent   |
| Cross-owner, no/wrong secret                              | `409` + `PUSH_INSTALLATION_BINDING_UNPROVEN` / `_INVALID` | terminal, report as support case         |

The four required failure flows (and the tests that pin each) are in
`docs/ARENA22-NATIVE-BINDING-CONTRACT.md` §4 and §6.

**Integration status must be reported per app.** Customer Android now passes the contract end-to-end
in this repository; Agent Android has not started. Any combined report that says "native push is
implemented" without that split is wrong.

---

## 6. Staff browser — the decision

**Selected: WebAuthn, as the sole mechanism. WebCrypto refused as a fallback and will not be
implemented as one.**

Full record: `docs/ARENA22-STAFF-BROWSER-PROTOCOL-DECISION.md`.

- **Threat model** — seven named threats (XSS exfiltration, replay, handover takeover, origin
  confusion, stolen endpoint token, unrevoked staff, shared browser) with the defence for each. Out
  of scope: an attacker who controls the browser interactively as the user.
- **Browser support** — Chrome/Edge/Firefox desktop, Safari macOS 13+, Chrome Android, Safari iOS
  16+ all supported; anything without WebAuthn is **refused, not degraded**.
- **Binding ≠ authentication** — separate mechanisms, separate lifetimes, separate failure codes. A
  valid workforce session **plus** a destination bound to another principal is still a `409`;
  authentication is never authorization to seize a destination.
- **No silent fallback is a runtime property**: feature-detect, report `WEBAUTHN_UNAVAILABLE`, leave
  the browser unregistered. Never construct a WebCrypto key, never send `bindingSecret` from the
  browser.
- **WebCrypto signing is not user verification**, and no document of mine will describe it as such.
  A non-extractable key is a capability the page holds; a WebAuthn assertion is produced by an
  authenticator bound to an origin and RP ID.

### An honest gap I am not papering over

The staff push route **is reachable over HTTP today** and speaks the native bearer DTO. No browser
client exists and no UI affordance is shipped — but "no caller exists yet" is not the same as
"disabled", and the instruction was the latter. The stricter fix is a server guard refusing any
`STAFF_WEB` registration without a WebAuthn assertion. **It is not in this round**, because it
changes a contract the staff tests pin and I want that change deliberate, with its tests, in one
commit. It is listed as **unexecuted**, not done.

### Coordination

No screen is redesigned. The redesign work is untouched. The binding lifecycle belongs in
`store/auth-store.ts` — `logout()` is already the single place that retires session state — so
`Layout.tsx` (1,444 lines) should need **no structural edit**: at most one import and one call site.

---

## 7. Test reporting — unit and integration separated

### Unit

| Scope              | Suites  | Tests     | Result                            |
| ------------------ | ------- | --------- | --------------------------------- |
| Server — shard 1/3 | 112     | 1,179     | **pass**, exit 0                  |
| Server — shard 2/3 | 112     | 1,362     | **pass**, exit 0                  |
| Server — shard 3/3 | 111     | 1,378     | **pass**, exit 0                  |
| **Server total**   | **335** | **3,919** | **3,919 / 3,919 — zero failures** |
| Customer Android   | 33      | 322       | **322 / 322**                     |

The server unit suite ran as three shards at `--maxWorkers=1`, each its own process, because a single
pass exhausts the sandbox heap. Every shard exited 0 with no `FAIL` line.

**`test/consolidated-matrix.spec.ts` passes legitimately — 13/13** — because history was restored, not
because the assertion was touched. Previous rounds called it a "lone shallow-clone failure"; that
framing was wrong and this round removed the cause instead of the symptom.

### Integration

| Scope                                     | Suites | Tests | Result                                      |
| ----------------------------------------- | ------ | ----- | ------------------------------------------- |
| ARENA 22 (`arena22*`)                     | 12     | 191   | 190 pass + 1 hook timeout → **23/23 alone** |
| Notifications (`notification`, `h04-h06`) | 15     | 240   | **240 / 240**, exit 0                       |
| Migration and adjacent                    | 15     | 168   | **168 / 168**, exit 0                       |

The single ARENA 22 "failure" was `Exceeded timeout of 120000 ms for a hook` in
`arena22-push-registration-http` when it ran after eleven other suites in one process (346 s). Run
alone: **60 s, 23/23 pass**. Memory pressure, not a regression — and precisely why batching is
mandatory rather than a convenience.

### Static and ancestry

| Check                                               | Result      |
| --------------------------------------------------- | ----------- |
| `tsc --noEmit` (server + customer-mobile)           | **clean**   |
| `eslint` on touched files                           | **clean**   |
| `prettier --check` on ARENA 22 docs + touched files | **clean**   |
| `consolidated-matrix` (ancestry)                    | **13 / 13** |

These are **not** combinable into one number. The unit suite and the integration suites run against
different stacks and prove different things; adding them would produce a figure describing neither.

**Memory-affected suites run in bounded batches.** A 26-suite notification batch passed 25 suites and
then died with `Reached heap limit` / `heap out of memory` (exit 134) — **zero assertion failures**.
The same suites split into two 15-suite batches both exited 0. That is the honest shape of the limit.

---

## 8. Remaining unexecuted checks — explicit

Stated plainly rather than implied by omission:

1. **The full 249-suite integration battery has not been run in one pass** (memory, not failures).
   Batched coverage of the touched area is in §7; the untouched remainder is unverified this round.
2. **The `STAFF_WEB` server guard** (§6) — designed, **not implemented**.
3. **WebAuthn browser implementation** — none, by instruction. Only the decision and plan exist.
4. **No real device run.** The end-to-end suite proves client logic against the real server; it
   cannot prove `expo-secure-store` behaves on a handset, and it does not prove FCM delivery.
5. **Agent Android** — no code, no tests. Nothing was touched in `apps/agent-mobile`.
6. **No capability granted, no push sent.** Every send path refuses all callers by design.

---

## 9. Next action

**One concrete step, on the client, not the backend:**

Arena 3 (Agent Android) should take `apps/customer-mobile/src/services/push-notifications.ts` and
`__tests__/push-binding-contract.test.ts` as the reference and build the push substrate — dependency,
permission flow, token acquisition, `setDurable` storage — before porting the contract to
`agents/me/push-tokens`. The contract is identical; only the substrate is missing.

For this branch, the next step is the **`STAFF_WEB` registration guard** (§6), implemented with its
tests in one commit, since it is the only remaining gap between "browser registration is disabled"
and the instruction that it must be.

---

## 10. Labeled URLs

Repository (this branch):

```
https://github.com/shyne240/monienaija/tree/arena/b27181af-monienaija
```

Round 7 report (this document, published):

```
https://docs.google.com/document/d/13L4YVyyfnpeT4O-17nE5P-6n8xW45EaDgvq_O6pqDPg/edit?usp=drivesdk
```

Staff-browser protocol decision (WebAuthn, threat model, support matrix):

```
https://docs.google.com/document/d/1AEriwEVig_QIzfApXOjZFkk0rgqRw5_t4kLROcxF4dE/edit?usp=drivesdk
```

Staff-browser binding proposal (endpoints, replay table):

```
https://docs.google.com/document/d/1DHfvNRRF9MXQqJaSbr8CZVJVCZ_MNYH9T4T3D_x2kpM/edit?usp=drivesdk
```

Native installation-binding contract (relay to Arena 20 and Arena 3):

```
https://docs.google.com/document/d/1yrCN730Rkv1N8PBX7KFsND7Qvk6EuAUsShc7wStQRgs/edit?usp=drivesdk
```

Handoff report, corrected last round:

```
https://docs.google.com/document/d/15PrGBulz9UNFTUKn8Oskv_lMCoVRn83OrZ6XxfOkKUE/edit?usp=drivesdk
```
