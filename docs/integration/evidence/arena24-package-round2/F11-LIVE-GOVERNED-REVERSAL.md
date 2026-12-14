# F11 — governed live reversal on a governed-posted journal (disposable stack, 2026-12-14)

Stack: API via Vite proxy `http://127.0.0.1:5185/api/v1` → disposable API (3100) → DB 5433. Persistent 5432/3000/5184 untouched. No ledger lines were edited; no records were fabricated.

## Fixture chain (supported governed paths only)
1. **Synthetic Agent** — `node scripts/local-dev-create-agent.js "Arena24 Synthetic Agent A"` (documented DEVELOPMENT-ONLY helper; runs the real class → application → review → approve → activate → credential services in-process). Agent `4461abe3-ae8c-401d-a70f-549e91a4fa5c`, status `ACTIVE`. The one-time temporary password was returned to the operator and is NOT recorded here.
2. **Governed Agent funding (Decision 7)** — maker AGENT_NETWORK_MANAGER (`agent.fund` INITIATE) → `POST /internal/agents/{id}/fund-request` 201, request `3b2336b3-…` `PENDING`, `actionType AGENT_FUND`, `approvalStatus REQUESTED`. Independent FINANCE_CONTROLLER (MFA, not SUPER_ADMIN) → `POST /internal/a2/workforce/approvals/3b2336b3-…/approve` 201 `APPROVED`. Checker → `POST /internal/agents/funding-requests/3b2336b3-…/execute` 201 `COMPLETED`, journal `33dd5690-5695-44a7-a3dc-d5e895dcdb4b`.
3. Verified in DB: journal `POSTED`, NGN / CUSTOMER_FUNDS, DEBIT `AGENT_FUNDING_POOL-NGN` 500000 / CREDIT `WALLET-2a7954ee-…` 500000, both accounts exist.

## Reversal (F11)
| # | Actor | Call | Result |
|---|---|---|---|
| 1 | FINANCE_PREPARER (maker, `ledger.reverse`) | `POST /ledger/journals/33dd5690-…/reversal-request` | 201 `REQUESTED`, approval `9c66022a-ee20-4f30-9bac-1f28aba4a8c2`, fingerprint `596ca105…81ac`, 15-minute expiry |
| 2 | FINANCE_PREPARER (self) | `POST …/approvals/9c66022a-…/approve` | **403 `ROLE_MISSING`** |
| 3 | FINANCE_CONTROLLER (checker) | same approve | 201 `APPROVED` |
| 4 | FINANCE_CONTROLLER | `POST /ledger/journals/33dd5690-…/reversal` `{reason, approvalId}` + `Idempotency-Key: f11b-exec-1` | 201, compensating journal `7ffcfb6d-ee72-448d-81e9-c154e115b2a4`, `reversalOfJournalId 33dd5690-…`, `governedReversalApprovalId 9c66022a-…`, lines CREDIT/DEBIT 500000 |
| 5 | FINANCE_CONTROLLER | reopen `GET /ledger/journals/33dd5690-…` and `…/7ffcfb6d-…` | original `POSTED` (DEBIT 500000 / CREDIT 500000); compensating `POSTED` with reversal link (CREDIT 500000 / DEBIT 500000) |
| 6 | FINANCE_CONTROLLER | replay of step 4 with same idempotency key | 201, same compensating journal and original `createdAt` — idempotent, no second reversal |

## What this does and does not prove
- **Proven live:** governed request, approval gate (approval required before execution), independent checker approval, idempotent execution with a linked compensating journal, reopened state.
- **Refusal evidence:** the maker's self-approval is refused, **but by role** (`ROLE_MISSING`: FINANCE_PREPARER does not hold the approver role). That is not the maker≠checker identity rule.
- **Not proven:** the identity-level maker≠checker rule. With the seeded role catalogue no principal legitimately holds both the `ledger.reverse` maker function and the approver role, so the identity rule cannot be exercised without an unauthorised configuration. It is not faked here; it remains open as a test-design dependency.
- **Browser:** this is an API drive. The UI path (Finance → Ledger & reversals) was not driven for this journal.
