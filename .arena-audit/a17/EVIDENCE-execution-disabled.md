# Arena 12 — retention maintenance: execution disabled, safeguard preserved

Draft PR #76 · tested head `75bd149f069ac03b0466c74c1c8ec39d70777235`
Base: `arena/5-main-web-integration` @ `765f2a4ac3194d3e37b9d811cf96e8a533bf210a`

Sanitized. No credentials, no hostnames beyond `127.0.0.1`, no customer data.

## 1. The core change

`POST /api/v1/internal/maintenance/execute` previously ran `DELETE FROM audit_events` behind
`reconciliation.settlement_report.review`. That capability was borrowed: the catalogue describes it
as approving settlement-report reconciliation proposals, not destroying evidence. It is withdrawn.
Execution is disabled. Preview remains, read-only, on a narrower capability.

## 2. Who can trigger deletion

| Principal | `POST …/execute` | `GET …/preview` |
| --- | --- | --- |
| FINANCE_CONTROLLER | 403 — never 201 | 403 (does not hold `diagnostics.view`) |
| SUPER_ADMIN | 403 — never 201 | 200 |
| OPERATIONS | 403 — never 201 | 200 |
| FINANCE_AUDITOR | 403 — never 201 | 200 |
| SUPPORT | 403/503 — never 201 | 403 |
| AGENT / CUSTOMER / AGGREGATOR | 403 | 403 |
| unauthenticated | 401 | 401 |

No principal receives 201. Two barriers: the route policy declares `allowedPrincipalTypes: []`
(guard denies everyone), and the controller throws 503 before touching the service.

### Negative controls

| Reverted | Outcome |
| --- | --- |
| Registry policy → borrowed capability + `diagnostics.view` | 4 route-policy assertions fail |
| Controller refusal removed, policy intact | **no principal gets 201** — policy alone blocks |
| Both barriers removed | a principal gets **201** and row counts change |

Both barriers are load-bearing; either alone suffices.

## 3. Blocked requests leave records unchanged

Row counts across `audit_events`, `outbox_events`, `idempotency_records`, `operational_metrics` are
compared before and after firing execute as FINANCE_CONTROLLER, SUPER_ADMIN, OPERATIONS, SUPPORT and
unauthenticated. They are **identical** — a refused request is not a partial run.

## 4. Preview: read-only and in-scope only

- `dryRun: true`; policies name exactly `audit`, `idempotency`, `metrics`, `outbox`.
- Deletes nothing: outbox/metrics/idempotency counts unchanged; audits never shrink.
- Exposes no out-of-scope evidence: the serialized report contains none of `ledger_journals`,
  `ledger_lines`, `inbound_funding_receipts`, `external_callback_receipts`,
  `settlement_report_imports`, `settlement_report_rows`, `cash_to_cash_funding_evidence`,
  `immutable_evidence_snapshot_attachments`; no `LEDGER_POSTED` marker; no transfer identifier.
- Counts only — never row content.

## 5. Preserved safeguards (driven through the service directly)

Execution is unreachable from HTTP, so the floor and holds are exercised where an approval would
switch them on:

- Seven-year floor (`220,752,000 s`) applied to audit and outbox; two-hour-old evidence survives.
- Two ancient transfers named by an OPEN ticket and an open dispute are held (`held: 2`), not
  candidates.
- The ancient **unencumbered** transfer is genuinely pruned — so "held" cannot mean "nothing is
  eligible".
- Held evidence persists while the complaint is open; after the ticket resolves and the dispute is
  withdrawn, release happens on the **next** run, not immediately.
- Aged `operational_metrics` and `idempotency_records` are cleaned (not evidence).

## 6. Database privilege gap — REMAINING

Probed against a **non-superuser** role granted exactly what
`infra/postgres/init/01-runtime-privileges.sh` grants (`SELECT, INSERT, UPDATE, DELETE ON ALL TABLES`,
`TRUNCATE` revoked). Each statement ran in a fresh session to avoid GUC contamination.

| Attempt | Result |
| --- | --- |
| seed a row | ALLOWED |
| `UPDATE audit_events` | BLOCKED — "Audit events are immutable outside retention maintenance" |
| plain `DELETE FROM audit_events` | BLOCKED — same trigger |
| `TRUNCATE audit_events` | BLOCKED — permission denied |
| `ALTER TABLE … DISABLE TRIGGER` | BLOCKED — must be owner of table |
| `SET LOCAL app.audit_retention_delete='on'; DELETE FROM audit_events …` | **ALLOWED**, row removed |

The trigger's only exemption is a session GUC that any SQL-capable connection can set for itself. So:

> The application cannot delete audit evidence. The database role it connects as still can.

A superuser is strictly worse: `ALTER TABLE … DISABLE TRIGGER` succeeded and toggled `tgenabled`
to `D`. Production compose separates `monienaija_admin` (migrations/backup only) from
`monienaija_runtime` (backend), but the local/disposable harness connects as a superuser, so this
document separates the two facts rather than implying the app user is safe because compose says so.

Fix options (in `docs/RETENTION-POLICY.md`): revoke `DELETE` on `audit_events` from the runtime role;
replace the GUC with a `SECURITY DEFINER` function the runtime role cannot self-issue; or
event-trigger attestation into a table the runtime role cannot write.

## 7. Tracked separately

Archive storage tier + integrity manifest · retrieval path for archived evidence (§17(d)
availability) · append-only complaint-hold release history · legal hold distinct from complaint hold ·
reconciliation of archived evidence (the floor defers `MISSING_AUDIT_EVENT` to year eight; it does
not fix it).

## 8. Checks

`npx tsc --noEmit` clean · `npm run lint` 0 errors (1 pre-existing warning in
`test/b9-custom-role.integration.spec.ts`) · `npm run format:check` clean · `npm run build` ok ·
A17 integration **17/17** · retention route-policy **8/8** · m9 + environment **18/18**.

Full CI result: recorded in the PR checks on this SHA (see section below / PR page).

Local note: whole-suite jest runs in this sandbox hit worker SIGKILLs from memory pressure, not
assertion failures; each affected suite passes when run directly.
