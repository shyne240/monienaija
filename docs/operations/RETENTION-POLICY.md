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

## Access

Both maintenance routes are catalogue-gated in `RoutePolicyRegistry` and re-checked in
`MaturityController` with `AuthorizationService.requireFunction()`, against
`reconciliation.settlement_report.review` (held by FINANCE_CONTROLLER and SUPER_ADMIN). SUPPORT,
AGENT, CUSTOMER and AGGREGATOR principals are refused. Every call records an
`AUTHORIZATION_DECISION` audit row, including denials.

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
