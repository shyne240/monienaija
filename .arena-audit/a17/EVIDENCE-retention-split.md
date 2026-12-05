# Arena 12 — retention maintenance safeguards: verification evidence

Focused draft: PR #76
Head under test: `a48139f137980d2ab824636209e5916e84722639`
Base: `arena/5-main-web-integration` @ `765f2a4ac3194d3e37b9d811cf96e8a533bf210a`

This is the sanitized bundle for the split. The previous bundle covered the combined
branch and is superseded by this one for the retention work.

## 1. Who is authorized to preview and execute maintenance

Verified by running real sessions against disposable PostgreSQL 18.4.

| Principal | preview | execute | Basis |
| --- | --- | --- | --- |
| FINANCE_CONTROLLER | 200 | 201 | holds `reconciliation.settlement_report.review` |
| SUPER_ADMIN | 403 `FUNCTION_MISSING` | 403 `FUNCTION_MISSING` | does not hold that function |
| OPERATIONS | 403 | 403 | no evidence-governance capability |
| SUPPORT | 403 | 403 | principal-type gate |
| FINANCE_AUDITOR | — | 403 | read-only boundary |
| no token | 401 | 401 | unauthenticated |

**Correction to the earlier combined-branch claim.** The combined evidence bundle stated the
capability was "held by FINANCE_CONTROLLER and SUPER_ADMIN". That was wrong. Only
FINANCE_CONTROLLER holds it in `AUTHORIZATION_ROLE_FUNCTION_SEED` (line 1675 of
`authorization-catalogue.seed.ts`); SUPER_ADMIN is not a wildcard over catalogue functions. The
first version of this suite asserted SUPER_ADMIN was admitted, the test failed with
`FUNCTION_MISSING`, and the assertion was corrected to record the refusal.

Consequence: exactly one seeded role can run retention maintenance. Automated retention is
currently unschedulable by a machine identity, and a deployment holding no FINANCE_CONTROLLER
cannot delete expired operational rows at all. This is a safe failure (retention backs up,
evidence is kept) but it is an operational gap, not a cosmetic detail.

## 2. Is there a designated maintenance function?

No. Searched the catalogue seed for maintenance / retention / purge / prune / archive / disposal /
lifecycle identifiers. The only matches are `customer.archive_proof_of_address`,
`institution.lifecycle.prepare` and `institution.lifecycle.approve` — none of which concern
retention or deletion of audit evidence.

Candidates considered and rejected:

| Function | Why not |
| --- | --- |
| `reconciliation.settlement_report.review` | Description is "independently approve or reject non-posting settlement-report reconciliation proposals" — approves evidence, does not authorize its destruction. **Currently assigned as an interim measure.** |
| `treasury.manage_settlement` | `OUT_OF_V1_SCOPE`, `assignable: false` |
| `audit.search` | READ; search only |
| `audit.export` | FUTURE, `assignable: false` |
| `diagnostics.view` | READ; operational diagnostics |
| `reconciliation.investigate` | FUTURE, `assignable: false` |

The assignment is therefore an **interim policy decision, not an approved one**, declared once in
`RETENTION_MAINTENANCE_CAPABILITY` (`src/maturity/retention.service.ts`) and recorded with three
options in `docs/RETENTION-POLICY.md` §"OPEN POLICY DECISION".

## 3. Evidence-class mapping

Retention can only delete from four tables: `audit_events`, `outbox_events`,
`idempotency_records`, `operational_metrics`.

Out of reach, each protected by its own table plus an append-only or immutability trigger:
`ledger_journals` / `ledger_lines` (both raise on UPDATE and DELETE), `inbound_funding_receipts`,
`external_callback_receipts`, `settlement_report_imports`, `settlement_report_rows`,
`settlement_report_rejected_rows`, `settlement_return_dispute_events`,
`cash_to_cash_funding_evidence`, `immutable_evidence_snapshot_attachments`.

**`audit_events` is the one regulated class this change governs.** `src/maturity/retention.service.ts`
holds the only `DELETE FROM audit_events` in the codebase — one occurrence, verified by search.

The immutability trigger's escape hatch is the session GUC `app.audit_retention_delete`. Any code
holding a database connection could set it. The trigger defends against accident and ordinary
application deletes, not a determined caller. This change closes the reachable HTTP path; it does
not restrict database grants.

## 4. Residual gap the floor defers rather than fixes

`TransferReconciliationService` (line ~164) loads every `audit_events` row for a transfer with no
age window, and raises `MISSING_AUDIT_EVENT` when a completed transfer has no `LEDGER_POSTED` row
(line ~687). The 7-year floor therefore defers this failure to year eight instead of removing it.
Two fix options are recorded in the policy doc.

## 5. What archive storage and retrieval still need

Not in this change:

1. Archive tier — nothing moves aged evidence out of hot tables; the floor converts a destruction
   risk into an unbounded growth and backup-size risk.
2. Retrieval path — no read API for archived evidence; CBN §17(d) expects availability, not merely
   storage.
3. Complaint-hold release history — holds are re-evaluated from live status each run; no
   append-only record of when a hold was lifted and why.
4. Legal hold — no schema representation for a litigation or regulatory preservation order;
   the current predicate covers only open tickets and disputes.

## 6. Test results (local, exact head)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npm run lint` | 0 errors (1 pre-existing warning in `test/b9-custom-role.integration.spec.ts`) |
| `npm run format:check` | clean |
| `npm run build` | ok |
| `test/a17-retention-evidence-safeguard.integration.spec.ts` | **8/8** on disposable PostgreSQL |
| `test/retention-maintenance.route-policy.spec.ts` | 6/6 |
| `test/m9.production-maturity.spec.ts` | 5/5 |
| `test/environment.spec.ts`, `test/authorization-http-matrix.spec.ts` | 184 tests passed |

Local full-suite runs hit jest worker SIGKILLs from sandbox memory pressure (not assertion
failures); every affected suite passes when run directly, except `consolidated-matrix.spec.ts`,
which fails because it cites commit `dd1b631` as an ancestor and that object is absent from this
shallow checkout. CI runs the same suites on a clean runner and reports success.

## 7. Negative control

With `maturity.controller.ts`, `maturity.module.ts` and `route-policy-registry.ts` reverted to the
base commit and the new specs kept:

```
✕ refuses the destructive route to SUPPORT, to a read-only auditor, and to no caller at all
  Expected: 403
  Received: 201
✕ refuses the destructive route to an authenticated workforce principal without the capability
  Expected: 403
  Received: 201
```

A SUPPORT session drove the destructive route successfully on the pre-fix code.
