# Retention Policy

Retention is manually executed. M9 does not add a scheduler or background worker.

| Dataset                        | Configuration                   | Default |   Floor |
| ------------------------------ | ------------------------------- | ------: | ------: |
| Operational metrics            | `METRICS_RETENTION_SECONDS`     | 30 days |    none |
| Audit events                   | `AUDIT_RETENTION_SECONDS`       | 7 years | 7 years |
| Idempotency records            | `IDEMPOTENCY_RETENTION_SECONDS` |   1 day |    none |
| Published/failed outbox events | `OUTBOX_RETENTION_SECONDS`      | 7 years | 7 years |

## Evidence floor (7 years)

`audit_events` and outbox events are transaction evidence, not operational telemetry. The CBN
Framework and Guidelines on Mobile Money Services in Nigeria (July 2021) require transaction records
to be kept for seven years (Guidelines §8.2(h), §11(e)) and the §17(d) receipt/summary log to be
kept online for three months, archived for seven years, and retained until any complaint about the
transaction is resolved.

Two mechanisms enforce that:

1. `AUDIT_RETENTION_SECONDS` and `OUTBOX_RETENTION_SECONDS` refuse any value under
   `220752000` (seven years) at startup — `src/config/environment.ts`. The old defaults of 365 days
   and 30 days are gone; a deployment that still sets them is refused rather than silently
   corrected.
2. `RetentionService` re-applies the same floor (`EVIDENCE_RETENTION_FLOOR_SECONDS`) to whatever
   value it is handed, so a shorter window cannot be introduced by bypassing the schema. A
   configured value **longer** than seven years is honoured. The report states both the applied
   retention and whether the floor overrode configuration (`floorSeconds`, `floorApplied`).

## Complaint holds

Rows still needed to answer an open complaint are never deleted, however far past the cutoff they
are. A transfer is held while either of these is true:

- an `OPEN` or `IN_PROGRESS` `support_tickets` row names it in `related_transfer_id`; or
- an `OPEN` or `INVESTIGATING` `transaction_disputes` row quotes it — matched against the transfer
  id, its `payment_reference` (`MN…`) or its legacy `reference`, because a dispute records the
  reference the customer quoted and is deliberately not joined to transfers by foreign key.

A hold covers that transfer's `audit_events` (any event whose `entity_id` is the transfer) and its
outbox events (aggregate type `TRANSFER`). Preview and execution use the same predicate, so a
preview never promises a deletion the run will refuse. Both report held rows separately from
candidates: `held > 0` with `candidates = 0` means the backlog is held, not empty. Releasing the
hold is release of the complaint (ticket `RESOLVED`/`CLOSED`, dispute `DECIDED`/`CLOSED`/
`WITHDRAWN`); the ordinary cutoff is then re-evaluated on the next run, never at the moment of
release.

## What the safeguard protects, and what it does not

Retention maintenance can only ever delete from four tables: `audit_events`, `outbox_events`,
`idempotency_records`, `operational_metrics`. Every other evidence class is outside its reach because
it has its own table and its own append-only trigger. The distinction matters: the safeguard is about
one of those four tables (`audit_events`), not about the whole evidence estate.

### Regulated evidence classes

| Evidence class                                               | Where it lives                                                                                  | Protected by                                                                                                                           | In retention's reach?                                                      |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Ledger postings (the authoritative record of money movement) | `ledger_journals`, `ledger_lines`                                                               | `ledger_journals_are_immutable`, `ledger_lines_are_immutable` — UPDATE and DELETE both raise                                           | **No** — never deleted by any code path; correction is by reversal journal |
| Inbound funding receipts                                     | `inbound_funding_receipts`                                                                      | `inbound_funding_receipt_immutable` (`reject_ledger_mutation`)                                                                         | **No**                                                                     |
| External provider callback receipts                          | `external_callback_receipts`                                                                    | `external_callback_receipts_reject_mutation`                                                                                           | **No**                                                                     |
| Settlement report imports                                    | `settlement_report_imports`                                                                     | `trg_settlement_report_imports_guard` — DELETE raises "never deleted"                                                                  | **No**                                                                     |
| Settlement report rows / rejected rows / dispute events      | `settlement_report_rows`, `settlement_report_rejected_rows`, `settlement_return_dispute_events` | `trg_*_append_only` — UPDATE and DELETE both raise                                                                                     | **No**                                                                     |
| Cash-to-cash funding evidence                                | `cash_to_cash_funding_evidence`                                                                 | `c2c_funding_evidence_immutable`                                                                                                       | **No**                                                                     |
| Immutable evidence snapshots                                 | `immutable_evidence_snapshot_attachments`                                                       | `..._are_immutable`                                                                                                                    | **No**                                                                     |
| Transfer lifecycle audit trail                               | `audit_events`                                                                                  | `audit_events_are_immutable`; DELETE permitted **only** inside the retention transaction that sets `app.audit_retention_delete = 'on'` | **Yes** — the one class this change governs                                |
| Transfer completion event                                    | `outbox_events`                                                                                 | `reject_outbox_payload_mutation` blocks payload rewrite; rows are deletable                                                            | **Yes** — floored at 7 years                                               |

### The single point of premature deletion

`src/maturity/retention.service.ts` contains the **only** `DELETE FROM audit_events` in the codebase
(verified by search: one occurrence, plus the GUC that authorizes it). Before this change that
statement ran with no capability check and a 365-day default. The trigger's escape hatch is a session
GUC, `app.audit_retention_delete`, which any code holding a database connection could set itself — so
the immutability trigger protects against accident and against ordinary application deletes, not
against a determined caller with a connection.

The safeguard therefore closes the reachable path (the HTTP route) and raises the retention window to
the statutory floor. It does **not** make the GUC unreachable to arbitrary SQL, and it does not
replace a database-level grant restriction.

### Known residual gap: reconciliation reads all audit history

`TransferReconciliationService` loads every `audit_events` row for a transfer with no age window and
raises `MISSING_AUDIT_EVENT` when a completed transfer has no `LEDGER_POSTED` row. The 7-year floor
therefore _defers_ this failure rather than eliminating it: in year eight, pruning audit history makes
an old transfer report as an evidence discrepancy it did not have before. The clean fix is one of:

- teach reconciliation that a transfer older than the evidence floor has a _lawful_ absence of audit
  rows (an acknowledged pruning, not a discrepancy), or
- keep a per-transfer audit digest (hash + count + covered range) in a table the retention job cannot
  reach, so the digest survives the rows.

Neither is in this change. It is recorded here so the floor is not mistaken for a complete answer.

### What archive storage and retrieval still need

The floor keeps rows in the primary database for seven years. It is **not** an archive. Still absent:

1. **Archive tier.** Nothing moves aged evidence out of the hot tables. Seven years of audit and
   outbox rows stay in the operational database and its indexes, so the floor converts a
   data-destruction risk into an unbounded growth and backup-size risk. Required: an export to
   object storage with integrity verification (SHA-256 manifest), a documented retention in that
   tier, and a deletion step that only runs after the archive write is verified.
2. **Retrieval path.** There is no read API for archived evidence. CBN §17(d) expects the record to
   be _available_ for seven years, which an offline export in an unindexed bucket does not satisfy.
   Required: a documented retrieval procedure with a stated response time, and an access-controlled
   endpoint or runbook that can produce a specific transaction's evidence on request.
3. **Complaint-hold release audit.** Holds are re-evaluated per run from live complaint status; there
   is no ledger of "this hold was lifted on this date by this reason". Required: an append-only hold
   history so a regulator can see that evidence was retained while a complaint was open.
4. **Legal hold distinct from complaint hold.** The current predicate covers open support tickets and
   disputes. It does not cover a litigation or regulatory preservation order, which has no
   representation in the schema at all.

## Access

### Destructive maintenance is DISABLED

`POST /api/v1/internal/maintenance/execute` refuses **every** caller and returns
`503 Service Unavailable`:

> Retention maintenance execution is disabled: no approved retention authority and no approved
> archive-and-retrieval process. Preview remains available.

Two independent barriers enforce this. The route policy in `RoutePolicyRegistry` declares an empty
`allowedPrincipalTypes`, so `evaluate()` denies every principal with `PRINCIPAL_TYPE_DENIED`; and
`MaturityController.maintenanceExecute` throws before touching the service. Removing either barrier
alone still blocks execution — verified by test.

**Why the authority was withdrawn.** An earlier revision gated execution on
`reconciliation.settlement_report.review`. That was a borrowed authority: the catalogue describes the
function as _"independently approve or reject non-posting settlement-report reconciliation proposals"_
— approving evidence about settlements, **not** authority to destroy it. No approved decision ever
said otherwise. Borrowing it meant a reviewer function silently carried deletion power, which is the
quiet widening least privilege exists to prevent.

The authorization catalogue (`V1-ADMIN-ROLE-AND-PERMISSION-SPEC-01.md` §7) has **no function covering
retention, deletion, purge or disposal**. Execution stays disabled until two things exist:

1. a **designated** retention authority — a catalogue function written for retention disposition,
   with a maker/checker shape appropriate to disposing of regulated records; and
2. an **approved archive-and-retrieval process** — because destroying the only copy before an
   approved archive exists would satisfy a retention window while breaking the availability the same
   regulation requires.

### Preview is available, read-only, and narrower

`GET /api/v1/internal/maintenance/preview` remains available, gated on `diagnostics.view` — a
READ-sensitivity catalogue function. Preview computes counts in a read-only transaction and mutates
nothing. It admits SUPER_ADMIN, FINANCE_AUDITOR and OPERATIONS; it refuses SUPPORT, AGENT, CUSTOMER,
AGGREGATOR and unauthenticated callers. Every call records an `AUTHORIZATION_DECISION` audit row,
including denials.

Note the deliberate consequence: **FINANCE_CONTROLLER can no longer preview**, because it does not
hold `diagnostics.view`. That is a real reduction in authority for preview, and it follows from no
longer borrowing the settlement-reviewer function.

The report exposes only the four retention datasets (`audit`, `outbox`, `idempotency`, `metrics`) and
only counts — no regulated table name and no row content. Asserted in the A17 integration suite.

### OPEN POLICY DECISION — which retention authority to build

| Option                           | Shape                                                                                                                           | Consequence                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A. Designated low-level function | Add `maintenance.retention.execute` to the catalogue: an operator initiates, an independent checker approves under dual control | Correct least-privilege shape; adds a governed-action approval flow and a catalogue migration |
| B. Ratify settlement review      | Formally record that settlement-report review subsumes retention disposition                                                    | Must be accepted in writing by Finance and Security/Privacy; reopens the borrowed authority   |
| C. Break-glass only              | Require a capability holder plus a recorded incident reference per run                                                          | Narrowest; leaves routine retention unschedulable and evidence accumulating                   |

Until one is chosen, retention does not run. Expired operational rows and aged evidence accumulate;
that is a safe failure (nothing is lost) but it grows the database and its backups.

## Database privilege gap (OPEN — not closable from the application)

The HTTP guard is **not** the last line of defence, and this change does not close the gap below.

What is verified on disposable PostgreSQL against a **non-superuser** role holding exactly the
privileges `infra/postgres/init/01-runtime-privileges.sh` grants:

| Attempt                                                                 | Result                                  |
| ----------------------------------------------------------------------- | --------------------------------------- |
| `UPDATE audit_events`                                                   | **blocked** by the immutability trigger |
| plain `DELETE FROM audit_events`                                        | **blocked** by the immutability trigger |
| `TRUNCATE audit_events`                                                 | **blocked** (privilege not granted)     |
| `ALTER TABLE … DISABLE TRIGGER`                                         | **blocked** (must be table owner)       |
| `SET LOCAL app.audit_retention_delete='on'; DELETE FROM audit_events …` | **ALLOWED**                             |

The trigger's only exemption is that session GUC, and nothing restricts who may set it. Any
connection that can run SQL — the runtime role included — can authorize its own delete and remove
audit evidence without passing through the application at all. The same is true a fortiori for a
superuser, which can additionally disable the trigger outright.

This is a **database-privilege** problem, not an application-authorization problem, and fixing it
needs one of:

1. **Revoke `DELETE` on `audit_events` from the runtime role** and delete only from a dedicated
   maintenance role used solely by the (currently nonexistent) approved maintenance path.
2. **Replace the GUC with a granting mechanism the runtime role cannot self-issue** — for example a
   `SECURITY DEFINER` function owned by an authority role that performs the delete and checks its
   own precondition, with `EXECUTE` granted to nobody by default.
3. **Row-level or event-trigger attestation** that records each retention delete in a table the
   runtime role cannot write.

Until one exists, the honest statement is: _the application cannot delete audit evidence; the
database role it connects as still can._

Preview is available (a workforce bearer token holding `diagnostics.view` is required).
Execution is **not** available — it returns 503 for every caller:

```bash
curl --fail-with-body -sS \
  -H "Authorization: Bearer $WORKFORCE_TOKEN" \
  http://localhost:3000/api/v1/internal/maintenance/preview | jq .
```

Execute only after review:

```bash
curl --fail-with-body -sS \
  -H "Authorization: Bearer $WORKFORCE_TOKEN" \
  -X POST http://localhost:3000/api/v1/internal/maintenance/execute | jq .
```

Every cleanup response reports policy cutoffs, the applied retention and whether the floor overrode configuration, candidate counts, held counts, execution mode, and timestamp.
