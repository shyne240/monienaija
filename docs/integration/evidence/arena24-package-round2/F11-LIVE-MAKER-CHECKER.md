# F11 — live maker/checker reversal drive (disposable stack, 2026-12-14)

Stack: API via Vite proxy `http://127.0.0.1:5185/api/v1` (dispatches to the disposable API on 3100, DB 5433). Persistent 5432/3000/5184 untouched.
Sessions: two separate real workforce sessions from `POST /internal/a2/workforce/local-admin-sessions` (FINANCE_PREPARER and FINANCE_CONTROLLER, distinct principals, bearer tokens not recorded here).

## Steps and observed results

| # | Actor | Call | Result |
|---|---|---|---|
| 1 | FINANCE_PREPARER (maker) | `POST /ledger/journals/a31e536e-…/reversal-request` `{reason}` | 201 `status: REQUESTED`, `actionType: LEDGER_JOURNAL_REVERSAL`, `approvalId 9c686f42-0166-4e20-933b-56892872cdf9`, fingerprint `9057cf57…b6c07`, expires in 15 min |
| 2 | FINANCE_PREPARER (maker) | `POST /internal/a2/workforce/approvals/9c686f42-…/approve` | **403 `ROLE_MISSING` — "Approval authorization denied: ROLE_MISSING"**. Refused. Note: this refusal is by missing approver role, not by the maker≠checker rule, so it does NOT yet prove the separation-of-duties check. |
| 3 | FINANCE_CONTROLLER (checker) | same approve endpoint | 201, `reason: APPROVED`, approval `status: APPROVED`, `version 2`, `approvedAt` set |
| 4 | FINANCE_CONTROLLER | `POST /ledger/journals/a31e536e-…/reversal` `{reason, approvalId}` | **404 `Ledger account 231b6a9f-… was not found`** — execution NOT completed |

## Why execution is blocked (fixture, not product behaviour)
- Generic journal posting (`POST /ledger/journals`) is disabled by design, so posted journals exist only where governed flows posted them.
- The disposable DB holds journals copied from the persistent DB. Their ledger lines reference account ids that the disposable bootstrap did not recreate; the same-code account exists under a new id for some lines.
- For journal `a31e536e`, one account was repointable by code (`AGENT_FUNDING_POOL-NGN`), but the other line references `WALLET-b0c26f1a-…`, a per-wallet account that does not exist in the disposable copy. Substituting another wallet would fabricate ledger history, so it was NOT done.
- A temporary repoint was committed and then reverted in the same session; the journal's lines are back to their original account ids (verified).
- No other POSTED journal in 5433 has all of its accounts present.

## Not proven here
- Self-approval refusal by the separation-of-duties rule (needs a maker who holds the approver role, or a check specific to the maker).
- Execution result, linked compensating journal, and reopened journal state.

## Next step to close F11 live
Create a fresh POSTED journal through a governed flow (for example agent float funding execution, which posts `FUND … via platform`) in the disposable stack, then repeat steps 1–4 on that journal and reopen it. Approval `9c686f42-…` is bound to `a31e536e` and will expire; it is not reused.
