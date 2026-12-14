# A088 — Recovery after session expiry

What the agent app does when a money movement is interrupted by an expired session, what the server
guarantees, and the one contract that is missing.

This document is referenced by `src/services/recovery-destination.ts` and
`src/screens/authenticated/SessionExpiredRecoveryScreen.tsx`.

---

## 1. The problem being solved

An Agent taps **Confirm** on a money movement. The request reaches the server. The response comes
back `401` because the session expired. Three things are now true at once:

1. The operation **may or may not have committed**. The client cannot tell from a `401`.
2. The Agent has an idempotency key for the operation, and reusing it is the only safe way to ask.
3. Anything the client does next runs the risk of **creating a second money movement**.

The naive fixes are all unsafe:

| Naive fix | Why it is refused |
|---|---|
| Silently retry the request | Re-submits money movement without the Agent present. |
| Mint a new idempotency key and submit again | Creates a *second* operation — the exact double-spend this exists to prevent. |
| Show "something went wrong, try again" | Invites the Agent to re-enter the flow and submit again manually. |
| Keep the old token and retry with it | Retains an expired bearer credential, and it will not work anyway. |
| Navigate to a success screen | Claims an outcome that was never established. |

## 2. What the client does instead

### 2.1 Preserve the pending operation, then drop everything else

On a session-expiry `401` — and **only** that, never a wrong-PIN `401` — the client records:

```
agentId, operationType, expiredAt, v
```

stored under `agent_expiry_recovery.<agentId>` in the platform secure store. **Four fields. That is
the entire allowlist** (`ALLOWED_FIELDS` in `src/services/expiry-recovery.ts`); a record carrying any
other field — `accessToken`, a PIN, a customer name — is rejected as forged and treated as absent.

The expired bearer credential is **not** stored, not cached, and not reused. The record holds no
credential of any kind.

Crucially, **the idempotency key is not in this record either.** It is already held by the operation
that owns it; duplicating it into a second store would create a second place for it to go stale or
be read by the wrong principal. Reconciliation re-derives it from the live operation.

### 2.2 Require sign-in, and say so

The Agent is sent to the normal login flow with a notice that is explicit about *why*:

> Sign in to check your last operation. We will not send it again.

Sign-in is not a formality here — it is the only way to establish **who** is asking. Nothing about the
interrupted operation can be read or resolved without a live, authenticated session.

### 2.3 After authentication, verify the same Agent owns the pending operation

The recovery record is keyed by `agentId`. On sign-in the app claims the record **for the live
`agentId` only** (`claimExpiryRecoveryFor`). If the record belongs to a different Agent:

- the operation is **not** shown,
- **not** resumed,
- **not** cleared.

A different Agent on the same device gets a clean recovery screen and no information about the
previous Agent's activity. There is no code path by which one Agent's pending operation becomes
another Agent's.

### 2.4 Reconcile with the server before enabling anything

The screen performs **one read-only reconciliation call** and reports what it establishes. There is
**no submit control and no replay control on this screen** — the component imports
`recoverAgentCashOut` and `recoverCashToCashFunding` and nothing that can move money.

The recovery destination is chosen from a **fixed allowlist** keyed by operation type
(`resolveRecoveryDestination`), never from navigation parameters. Arbitrary route params would let
`Home`, `../../evil`, `__proto__` or `toString` be smuggled in as a destination; all of those are
covered by tests and resolve to no target.

| Server outcome | What the Agent sees |
|---|---|
| `REPLAYED` (receipt found) | The **existing** result — journal reference and amount. Not a new one. |
| `404` / pending | Status only: the operation is outstanding; no new operation was created. |
| `UNSUPPORTED` | The honest boundary (see §3). |
| error | The check failed; the operation is still outstanding; nothing was resubmitted. |

In all four cases the amount of money moved by this screen is **zero**.

### 2.5 Resume only when the contract says it is safe

An editable/review step is reached only for operation types where the server establishes that a
resume cannot re-post. `CASH_OUT` and `CASH_TO_CASH_SEND` reconcile against a real receipt endpoint, so
their outcome can be established before anything else happens. `CASH_IN` cannot, and does not resume.

## 3. The missing contract: `CASH_IN`

**Cash→Wallet (Cash-In) has no way to ask whether an interrupted operation committed.** Cash-Out has
`POST /agents/cash-out/recover`; Cash-to-Cash has `POST /agents/cash-to-cash/recover-funding`. Cash-In
has neither a `recover` nor a `replacement-status` endpoint.

`POST /api/v1/agents/cash-in` accepts an `Idempotency-Key`, so the server *does* know the answer. It
just does not expose it. Until it does, the client cannot honestly answer "did my cash-in go
through?", and both available workarounds are the fork this mechanism exists to prevent:

- retrying with the same key **re-submits a money movement**;
- minting a new key **creates a second operation**.

So the client shows the honest status boundary and names the gap. This was verified against the
running server, not assumed: `POST /api/v1/agents/cash-in/recover` returns **404** — the route does
not exist.

### The contract that would close it

An endpoint matching the shape the other two already use:

```
POST /api/v1/agents/cash-in/recover
Body: { "idempotencyKey": "<the ORIGINAL key>" }
Auth: the same Agent bearer session
```

Required behaviour, for consistency with `cash-out/recover`:

| Property | Requirement |
|---|---|
| Scope | **Agent-scoped.** A key belonging to another Agent resolves to nothing — not to their receipt. |
| Effect | **Read-only.** It reports; it never posts, and never re-drives the operation. |
| Completed | Returns the existing receipt (`status: 'REPLAYED'`, `replayed: true`, the original journal reference and amount). |
| Unknown key | `404`, distinguishable from "not yours" only by both being a refusal. |
| Not completed | A typed status that says the operation is outstanding — not an error the client must guess at. |
| Key | The **original** idempotency key. The endpoint must not accept a replacement key as a way to look up the old operation. |

Given that endpoint, `CASH_IN` would move from `recoverable: false` to a real reconciliation target by
changing one entry in `DESTS` in `src/services/recovery-destination.ts`. No other client code changes,
because the rest of the mechanism — preservation, sign-in gate, same-Agent check, allowlisted
destination, no auto-submit — is already operation-agnostic.

## 4. What is verified, and how

Two layers, deliberately kept separate.

**Client behaviour — 20 tests** in `__tests__/session-expiry-recovery.test.ts`, using the shipped
predicates: record/read-back, cross-Agent isolation (read, claim, and clear all refused), forged
records rejected, an extra `accessToken` field rejected, unknown operation types rejected, malformed
JSON treated as absent, the full destination allowlist including `__proto__` and `toString`, expiry
`401` records but wrong-PIN `401` does not, the original key preserved, and expiry never clearing the
pending operation.

**Server contract — 7 tests over real HTTP** in `test/a088-session-expiry-recovery.integration.spec.ts`
(real PostgreSQL, real sessions, governed fixture — no fabricated ledger rows, approvals or triggers):

1. the original key returns the **existing** result after re-authentication (`REPLAYED`, same
   `journalId`);
2. a **different Agent** cannot recover, see or clear the first Agent's operation (`404`, and the
   owner's recovery still works afterwards);
3. the expired bearer token **stays dead** and is not resurrected by recovery;
4. an unknown key is refused rather than invented;
5. recovery requires a live session — no unauthenticated path to a receipt;
6. no `CASH_IN` recovery endpoint exists (the documented gap above);
7. a **new** operation after recovery still requires a fresh PIN and OTP.

Run with:

```
NODE_ENV=test DB_PORT=55441 PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes PG_TEST_RUN_ID=a088run \
  npx jest --config jest.integration.config.js \
  test/a088-session-expiry-recovery.integration.spec.ts --runInBand
```

### What these tests do not establish

- **Native durable storage on a physical device.** The secure-store safeguards are exercised through
  mocked platform modules. Native-only durable-storage acceptance remains **open** and is not claimed
  here; no storage safeguard was weakened to obtain any capture.
- **A settled cash-out on a device.** The server-contract tests prove the reconciliation path returns
  the existing receipt; they are not a device-level session-expiry capture.
- **Cash-in recovery**, because the contract does not exist (§3).
