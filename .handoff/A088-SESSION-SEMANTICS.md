# A088 — session semantics: expiry vs explicit revocation

**Date:** 2026-12-05 · **Server:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` · Local only.
Supersedes the contradictory statement in the previous round's report.

---

## 1. The contradiction, stated precisely

The previous report said both of these:

> "The auth path's eligibility predicate requires **BOTH** `status='ACTIVE'` **and**
> `revoked_at IS NULL`"
>
> "Setting only one of them leaves the session usable."

The second sentence is an accurate observation. The first was **wrong as written** — it described a
predicate that the bearer path does not evaluate. The error was to conflate two different predicates
on two different code paths into one sentence.

**The observation was pushed rather than explained away, and it was right.**

## 2. What is actually true

There are **two** session predicates, and `revoked_at` appears in only one of them.

### 2.1 The bearer path — `GET /api/v1/agents/me` (anything authenticated)

```
RuntimeAccessGuard
  └─ AgentAuthenticationSessionService.validate({ token })
       SELECT ... FROM agent_authentication_sessions WHERE token_hash = $1
       reads: audience, status, expires_at, agent lifecycle, credential lifecycle
       NEVER reads revoked_at
```

`reason` values it can return: `NOT_FOUND`, `MALFORMED_TOKEN`, `WRONG_AUDIENCE`, `REVOKED`
(from `status`), `EXPIRED`.

### 2.2 The money path — `POST /api/v1/agents/cash-out/recover` and siblings

`requireCashOutAgentSession()` (`src/agent/cash-out-intent.ts:184`) runs raw SQL inside the caller's
transaction:

```sql
SELECT (s.status='ACTIVE' AND s.revoked_at IS NULL AND s.audience='agent-api'
        AND s.expires_at > clock_timestamp()
        AND c.status='ACTIVE' AND c.deleted_at IS NULL AND c.rotation_required=FALSE
        AND c.account_locked=FALSE
        AND (c.password_expires_at IS NULL OR c.password_expires_at > clock_timestamp())
        AND s.issued_at >= c.password_changed_at) AS eligible
  FROM agent_authentication_sessions s
  JOIN agent_authentication_credentials c ON c.id = s.credential_id AND c.agent_id = s.agent_id
 WHERE s.id = $1 AND s.agent_id = $2
   FOR SHARE OF c, s
```

**This one reads both columns.** So `revoked_at` *is* enforced — on money movement, not on reads.

### 2.3 Why this has never caused a defect

Every production revoker writes both columns in the same `UPDATE`:

```sql
SET status = 'REVOKED', revoked_at = clock_timestamp(), revoke_reason = $2, ...
WHERE agent_id = $1 AND status = 'ACTIVE'
```

(`agent-authentication-session.service.ts:376`.) There is no shipped path that sets one without the
other, so the two predicates never disagree in production. `revoked_at` is bookkeeping written
alongside the enforcement column and read by the money path.

## 3. Reproduced, not reasoned

`test/a088-session-semantics.integration.spec.ts` — real PostgreSQL, real HTTP.

| Test | Result |
|---|---|
| `revoked_at` **alone** → token still valid | **PASS** — `GET /agents/me` → 200, `validate()` → `valid: true` |
| `status='REVOKED'` → token dead | **PASS** — 401, `validate()` → `reason: 'REVOKED'` |
| Past `expires_at` → token dead | **PASS** — 401, `validate()` → `reason: 'EXPIRED'` |
| Both states distinguishable in the row | **PASS** — `EXPIRED` vs `REVOKED` persisted |

The first test deliberately writes an *inconsistent* row — exactly what no production path produces
— so the enforced column is identifiable by elimination. It passing is the point.

## 4. Expiry vs explicit revocation

They are **not** distinguished by the transport. `status='REVOKED'` and an elapsed `expires_at` both
answer:

```
HTTP 401
{"message":"Authentication required"}
```

There is no machine-readable reason code on the wire, so a client cannot read the reason — and the
app does not try to. What distinguishes them is **consequence**:

| | Expiry | Explicit revocation (sign-out) |
|---|---|---|
| Wire response | `401 Authentication required` | `401 Authentication required` |
| Row afterwards | `status='EXPIRED'` | `status='REVOKED'`, `revoked_at` set |
| Client action | Records an expiry-recovery hint, preserves the pending key, returns to Sign In | Purges the session; **no** recovery hint; no pending operation is preserved |

The distinction is carried by the client's `isSessionExpiryError()` classifier, which fires only on a
401 whose message matches the bearer-expiry set — and, critically, the app **only records a recovery
hint from a money-operation failure**. A deliberate sign-out never reaches that path, so signing out
cannot manufacture a recovery offer.

One consequence worth stating: because the wire carries no reason, a *server-side* administrative
revocation would also look like an expiry to the client. The client would then offer reconciliation
for an operation that may not exist — which resolves harmlessly, because reconciliation is read-only
and an unknown key is refused (`404`). No money moves either way.

## 5. Correction made

The previous report's sentence is withdrawn. The accurate statement is:

> The bearer path enforces `status` and `expires_at` and does **not** read `revoked_at`. The money
> path additionally requires `revoked_at IS NULL`. Production revokers set both together, so the two
> agree in practice, and neither state is distinguished from the other on the wire.

The A088 evidence document is corrected accordingly.
