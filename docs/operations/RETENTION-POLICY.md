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

Both maintenance routes are catalogue-gated in `RoutePolicyRegistry` and re-checked in
`MaturityController` with `AuthorizationService.requireFunction()`. SUPPORT, AGENT, CUSTOMER and
AGGREGATOR principals are refused, and a read-only auditor is refused by the guard's read-only
boundary. Every call records an `AUTHORIZATION_DECISION` audit row, including denials.

### OPEN POLICY DECISION — no designated maintenance function exists

The authorization catalogue (`V1-ADMIN-ROLE-AND-PERMISSION-SPEC-01.md` §7) has **no function that
covers retention, deletion, purge or disposal**. Nothing in the catalogue was written to authorize
destroying audit evidence.

As an interim measure the routes require `reconciliation.settlement_report.review`. **Only
FINANCE_CONTROLLER holds it.** SUPER*ADMIN does not, because SUPER_ADMIN is not a wildcard over
catalogue functions — verified against the seed and asserted in
`test/retention-maintenance.route-policy.spec.ts` and the A17 integration suite. That function is
described in the catalogue as *"independently approve or reject non-posting settlement-report
reconciliation proposals"\_ — approving evidence about settlements, **not** authorizing the
destruction of evidence. Assigning it is defensible only in the narrow sense that the role and the
object coincide (a finance checker acting on settlement
evidence). It is **not an approved assignment**, and it is recorded here as an open decision because:

1. A reviewer reading the catalogue would not learn that holding this function also permits
   deleting audit history.
2. It grants a blast radius strictly wider than the function describes, contravening least
   privilege as written.

The operational consequence is easy to miss: because only FINANCE_CONTROLLER holds the function,
**automated retention is currently unschedulable by a machine identity**, and a deployment with no
FINANCE_CONTROLLER cannot delete expired operational rows at all. That is a safe failure — retention
backs up and evidence is kept — but it is a real gap, not a cosmetic authorization detail, and it is
one reason this is an open decision rather than a settled one.

**This needs a named decision before production activation.** The options:

| Option                           | Shape                                                                                                                                  | Consequence                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A. Designated low-level function | Add `maintenance.retention.execute` to the catalogue: FINANCE_CONTROLLER initiates, an independent checker approves under dual control | Correct least-privilege shape; adds a governed-action approval flow and a catalogue migration |
| B. Ratify settlement review      | Formally record that settlement-report review subsumes retention disposition                                                           | No code change; must be accepted in writing by Finance and Security/Privacy                   |
| C. Restrict to break-glass       | Require SUPER_ADMIN plus a recorded incident reference per run                                                                         | Narrowest, highest friction; leaves routine retention unschedulable                           |

The implementation isolates the choice: `RETENTION_MAINTENANCE_CAPABILITY` in
`src/maturity/retention.service.ts` is the single constant the controller gate reads, and
`test/retention-maintenance.route-policy.spec.ts` asserts the registry policy declares the same
value. Option A changes that constant plus adds the governed action; options B and C change it alone.

Pending outbox events are never removed by retention cleanup. Audit deletion is allowed only through the controlled maintenance transaction and remains blocked for ordinary updates/deletes.

Use preview first (a workforce bearer token holding
`reconciliation.settlement_report.review` is required):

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
