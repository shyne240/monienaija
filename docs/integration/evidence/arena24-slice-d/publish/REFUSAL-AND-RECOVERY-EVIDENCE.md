# Refusal and recovery evidence — real API, real database

All calls below ran against the local API (`:3000`) on the seeded disposable PostgreSQL database,
with real signed sessions obtained from the workforce session endpoint. Nothing here is mocked.
Sanitized: tokens, correlation ids and request ids are omitted; no credentials appear.

Session used for the refusal checks: `finance-preparer@monienaija.local`
(roles `['FINANCE_PREPARER']`, 24 scopes, with `agent.view`, `agent.fund`, `agent.defund` and
`privileged:approve` all absent).

---

## 1. A Preparer cannot read the funding inbox

```text
GET /api/v1/internal/agents/funding-requests?status=PENDING
HTTP 403
{"statusCode":403,"code":"REQUEST_ERROR","message":"Authorization denied: ROLE_MISSING","error":"Forbidden"}
```

## 2. A Preparer cannot approve

```text
POST /api/v1/internal/a2/workforce/approvals/ce4ab1ee-3889-4d99-88d7-ce9bd2c98419/approve
HTTP 403
{"statusCode":403,"code":"REQUEST_ERROR","message":"Approval authorization denied: ROLE_MISSING","error":"Forbidden"}
```

## 3. A Preparer cannot execute

```text
POST /api/v1/internal/agents/funding-requests/ce4ab1ee-3889-4d99-88d7-ce9bd2c98419/execute
HTTP 403
{"statusCode":403,"code":"REQUEST_ERROR","message":"Authorization denied: ROLE_MISSING","error":"Forbidden"}
```

All three fail at the server, not in the UI. The B5 screen exists because a role can still reach the
view by shared link; the refusal it describes is real.

---

## 4. Re-execution is idempotent, not a second posting

```text
POST /api/v1/internal/agents/funding-requests/ce4ab1ee-3889-4d99-88d7-ce9bd2c98419/execute
HTTP 201
{"status":"REPLAYED","journalId":"e2054959-38ba-4b98-bf32-252a18383fe5", ...}
```

The response returns `REPLAYED` with the **same** journal id as the original execution, and the
executed total remained 3. A double submit cannot post twice.

---

## 5. Approval is distinct from execution

Read back immediately after the approve call returned `201`:

```text
request        ce4ab1ee-3889-4d99-88d7-ce9bd2c98419
approvalStatus APPROVED
journalId      null        <-- no posting existed yet
approvedAt     null
approvalApprovedBy  …99ad8e7ffd04
```

Only after the separate execute call did the request become `EXECUTED` / `CONSUMED` with journal
`e2054959-38ba-4b98-bf32-252a18383fe5` and `executedAt 2026-12-13T22:52:19.061Z`.

The journal, read from the ledger endpoint:

```text
journal e2054959-38ba-4b98-bf32-252a18383fe5   status POSTED
  DEBIT  200000 NGN
  CREDIT 200000 NGN
```

Balanced double entry — the write reached the ledger, not only the request row.

---

## 6. An approved request cannot be executed after its approval window lapses

A fresh request (`70000` NGN) was submitted and approved, then deliberately left unexecuted until
its window closed. That is the recovery path a checker actually hits in practice.

Request `3c8762a9-6924-47cb-9072-391e81992d61` was approved with `approvalExpiresAt`
`2026-12-13T23:08:02.887Z`. After the window passed, the server had transitioned it by itself:

```text
GET /api/v1/internal/agents/funding-requests?status=PENDING
  3c8762a9  70000  approvalStatus EXPIRED  expires 2026-12-13T23:08:02.887Z
```

Executing it:

```text
POST /api/v1/internal/agents/funding-requests/3c8762a9-6924-47cb-9072-391e81992d61/execute
HTTP 403
{"statusCode":403,"code":"REQUEST_ERROR","message":"Agent funding approval cannot be consumed: EXPIRED","error":"Forbidden"}
```

No journal was posted. The C2 detail view states the same thing to the operator without needing to
attempt the write: the status pill reads `EXPIRED`, the step panel says "window closed", and the
posting line reads "Not posted". A checker is told the request needs replacing rather than being
left to discover it by failing.

---

## 7. What these checks do and do not establish

**Established:** authorization is enforced server-side for the funding domain; approval is a
distinct step from execution and posts nothing on its own; re-execution replays rather than
double-posting; an expired approval fails closed; and the UI states each of those outcomes honestly.

**Not established here:** production readiness, provider connectivity (Monnify or any other),
real notification delivery, or behaviour under concurrent checkers on separate hosts. Those are
outside the disposable local environment used for these checks.
