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
