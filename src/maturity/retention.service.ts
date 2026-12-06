import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';

import type { RetentionCount, RetentionPolicy, RetentionReport } from './maturity.types';

/**
 * ARENA 12 — regulatory floor for transaction evidence.
 *
 * `AUDIT_RETENTION_SECONDS` defaults to 365 days and `OUTBOX_RETENTION_SECONDS` to 30 days, and
 * `execute()` used to delete straight past both cutoffs. Two independent problems with that:
 *
 *   1. The CBN Framework and Guidelines on Mobile Money Services in Nigeria (July 2021) require
 *      transaction records to be kept for **seven years** (Guidelines §8.2(h) and §11(e)), and the
 *      §17(d) receipt/summary log to be kept online for three months and **archived for seven
 *      years**, and to remain available **until any complaint about the transaction is resolved**.
 *      A 365-day default deletes the evidence two thirds of the way inside a statutory minimum.
 *   2. Deleting `audit_events` also breaks the platform's own reconciliation: a completed transfer
 *      is expected to carry a `TRANSFER`/`LEDGER_POSTED` audit row, so pruning audit history turns
 *      every sufficiently old transfer into a `MISSING_AUDIT_EVENT` discrepancy — evidence loss
 *      manufactured by routine maintenance.
 *
 * The floor below is therefore a *minimum*, not a policy: configuration may retain longer (that is
 * what `max(...)` does) but can never retain less. It is expressed in seconds so it composes with
 * the existing retention configuration, and it is a hard-coded constant rather than an environment
 * variable on purpose — an operator should not be able to lower a statutory minimum from a
 * deployment manifest.
 */
export const EVIDENCE_RETENTION_FLOOR_SECONDS = 220_752_000; // 7 years (365.25 * 7 days)

/** Datasets the floor applies to. `metrics` and `idempotency` are operational, not evidence. */
const EVIDENCE_POLICIES: ReadonlySet<RetentionPolicy['name']> = new Set(['audit', 'outbox']);

/**
 * ARENA 12 — retention authority: what is withdrawn, what remains, and why.
 *
 * ## Execution authority is withdrawn
 *
 * An earlier revision of this work gated `POST /internal/maintenance/execute` on
 * `reconciliation.settlement_report.review`. That was a **borrowed** authority: the capability is
 * described in the catalogue as "independently approve or reject non-posting settlement-report
 * reconciliation proposals". Approving evidence about settlements is not authority to destroy
 * evidence, and no approved policy decision ever said it was. Borrowing it meant a reviewer
 * function silently carried deletion authority, which is exactly the kind of quiet widening least
 * privilege exists to prevent.
 *
 * The borrow is therefore withdrawn. `MaturityController.maintenanceExecute` now refuses every
 * caller with `503 Service Unavailable` — FINANCE_CONTROLLER, SUPER_ADMIN, anyone — and does not
 * call this service. Deletion is disabled through the application until two things exist:
 *
 *   1. a **designated** retention authority (a catalogue function written for retention
 *      disposition, with the maker/checker shape the disposition of regulated records deserves),
 *      and
 *   2. an **approved archive-and-retrieval process**, because disposing of the only copy of
 *      evidence before an approved archive exists would satisfy a retention window while breaking
 *      the availability the same regulation requires.
 *
 * `RetentionService.execute()` is retained below as the implementation those two approvals would
 * switch on. It is unreachable from HTTP and nothing in the application calls it. It is not dead
 * code by accident; it is the reviewed behaviour waiting on a decision.
 *
 * ## Preview authority is read-only and narrower
 *
 * Preview stays available, because an operator needs to see what a future approved deletion *would*
 * do. It is gated on `diagnostics.view` — a READ-sensitivity catalogue function — rather than on
 * the borrowed settlement-review function. That is a real reduction in authority for preview:
 * FINANCE_CONTROLLER does not hold `diagnostics.view` and can no longer preview, while
 * FINANCE_AUDITOR, OPERATIONS and SUPER_ADMIN can. Preview mutates nothing: it computes counts in
 * a read-only transaction and returns a report.
 */
export const RETENTION_PREVIEW_CAPABILITY = 'diagnostics.view';

/**
 * Rows tied to an unresolved complaint or dispute are never deleted, however old they are.
 *
 * A complaint/dispute store is deliberately *not* joined to financial records by foreign key
 * (`transaction_disputes.transaction_reference` is the free-text reference the customer quoted,
 * which may name a transaction this database does not own), so the match is made on all three
 * identifiers a transfer can be known by: its id, its `payment_reference` (`MN…`) and its legacy
 * `reference`. Anything that matches is held; a reference that matches nothing holds nothing.
 */
const HELD_TRANSFER_IDS = `
  SELECT t.id
    FROM transfers t
   WHERE EXISTS (
           SELECT 1 FROM support_tickets st
            WHERE st.related_transfer_id = t.id
              AND st.status IN ('OPEN', 'IN_PROGRESS'))
      OR EXISTS (
           SELECT 1 FROM transaction_disputes d
            WHERE d.status IN ('OPEN', 'INVESTIGATING')
              AND (d.transaction_reference = t.id::text
                   OR (t.payment_reference IS NOT NULL AND d.transaction_reference = t.payment_reference)
                   OR (t.reference IS NOT NULL AND d.transaction_reference = t.reference)))
`;

/**
 * Evidence keyed by a funding request id, for financing an open complaint names.
 *
 * `HELD_TRANSFER_IDS` holds audit rows whose `entity_id` *is* a held transfer id. That covers
 * `TRANSFER` rows and nothing else, so a complaint about a transfer released none of the evidence
 * explaining how that transfer was funded.
 *
 * `support_tickets.funding_request_id` is a real foreign key to `customer_funding_requests(id)`
 * (`fk_support_tickets_funding_request`), and `CUSTOMER_FUNDING_REQUEST` audit rows are written with
 * `entity_id` equal to that funding request id. So an open ticket naming a funding request holds that
 * request's evidence — a schema fact, not an inference.
 *
 * WHY THIS IS NARROW ON PURPOSE
 *   The other audited types a reader might expect here cannot be linked to a complaint at all, and
 *   holding them would be a guess:
 *   - Cash-to-cash (`AGENT_CASH_TO_CASH`, `AGENT_CASH_TO_CASH_CLAIM`) is keyed on its own ledger
 *     journal. `cash_to_cash_transfers` has no `transfer_id` and no path to `transfers`;
 *     `support_tickets.related_transfer_id` may only reference `transfers(id)`; and a cash-to-cash
 *     initiation does not write a `transfers` row. There is no foreign key from a complaint to that
 *     evidence, so none is invented here. Covered separately as a schema gap.
 *   - `AGENT_FUNDING_REQUEST` is keyed on `agent_funding_requests.id`, and no column on
 *     `support_tickets` references it.
 *
 * Deliberately not used, because none is an authority: timestamps, `new_values->>'transferId'`
 * (its writers are inconsistent about which id it names), and free-text reference text.
 */
const HELD_FUNDING_REQUEST_AUDIT_IDS = `
  SELECT st.funding_request_id
    FROM support_tickets st
   WHERE st.funding_request_id IS NOT NULL
     AND st.status IN ('OPEN', 'IN_PROGRESS')
`;

/**
 * Every audit `entity_id` that must not be deleted because of an open complaint.
 *
 * Written once and interpolated into preview and execute so the candidate count an operator is shown
 * and the rows actually deleted cannot drift apart.
 */
export const HELD_AUDIT_ENTITY_IDS = `
  SELECT id FROM (${HELD_TRANSFER_IDS}) AS held_transfer(id)
  UNION
  SELECT funding_request_id FROM (${HELD_FUNDING_REQUEST_AUDIT_IDS}) AS held_funding(funding_request_id)
`;

@Injectable()
export class RetentionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  async preview(now = new Date()): Promise<RetentionReport> {
    return this.collectReport(true, now);
  }

  async execute(now = new Date()): Promise<RetentionReport> {
    const [metricsPolicy, auditPolicy, idempotencyPolicy, outboxPolicy] = this.policies(now);
    const policies = [metricsPolicy, auditPolicy, idempotencyPolicy, outboxPolicy];
    const counts: RetentionCount[] = [];
    await this.dataSource.transaction(async (manager) => {
      await manager.query("SET LOCAL app.audit_retention_delete = 'on'");
      counts.push({
        name: 'metrics',
        candidates: await this.deleteMetrics(manager, metricsPolicy),
        held: 0,
      });
      counts.push({ name: 'audit', ...(await this.deleteAudit(manager, auditPolicy)) });
      counts.push({
        name: 'idempotency',
        candidates: await this.deleteIdempotency(manager, idempotencyPolicy),
        held: 0,
      });
      counts.push({ name: 'outbox', ...(await this.deleteOutbox(manager, outboxPolicy)) });
    });
    return {
      dryRun: false,
      policies,
      counts,
      floorSeconds: EVIDENCE_RETENTION_FLOOR_SECONDS,
      executedAt: new Date().toISOString(),
    };
  }

  private async collectReport(dryRun: boolean, now: Date): Promise<RetentionReport> {
    const [metricsPolicy, auditPolicy, idempotencyPolicy, outboxPolicy] = this.policies(now);
    const policies = [metricsPolicy, auditPolicy, idempotencyPolicy, outboxPolicy];
    // Preview must agree with execute, so the same hold predicate and the same eligibility rule
    // are used on both sides: a preview that says "3 candidates" while execute deletes 1 would be
    // worse than no preview at all.
    const counts = await Promise.all([
      this.countAndHeld('operational_metrics', 'updated_at', metricsPolicy.cutoff),
      this.countAndHeld(
        'audit_events',
        'created_at',
        auditPolicy.cutoff,
        `entity_id NOT IN (${HELD_AUDIT_ENTITY_IDS})`,
        `entity_id IN (${HELD_AUDIT_ENTITY_IDS})`,
      ),
      this.countAndHeld('idempotency_records', 'expires_at', idempotencyPolicy.cutoff),
      this.countAndHeld(
        'outbox_events',
        'created_at',
        outboxPolicy.cutoff,
        `status IN ('PUBLISHED', 'FAILED')
           AND (aggregate_type <> 'TRANSFER' OR aggregate_id NOT IN (${HELD_TRANSFER_IDS}))`,
        `status IN ('PUBLISHED', 'FAILED') AND aggregate_type = 'TRANSFER'
           AND aggregate_id IN (${HELD_TRANSFER_IDS})`,
      ),
    ]);
    return {
      dryRun,
      policies,
      counts: policies.map((policy, index) => ({ name: policy.name, ...counts[index]! })),
      floorSeconds: EVIDENCE_RETENTION_FLOOR_SECONDS,
      executedAt: new Date().toISOString(),
    };
  }

  private policies(
    now: Date,
  ): [RetentionPolicy, RetentionPolicy, RetentionPolicy, RetentionPolicy] {
    return [
      this.policy('metrics', 'METRICS_RETENTION_SECONDS', 2_592_000, now),
      this.policy('audit', 'AUDIT_RETENTION_SECONDS', 31_536_000, now),
      this.policy('idempotency', 'IDEMPOTENCY_RETENTION_SECONDS', 86_400, now),
      this.policy('outbox', 'OUTBOX_RETENTION_SECONDS', 2_592_000, now),
    ];
  }

  private policy(
    name: RetentionPolicy['name'],
    configKey: string,
    fallback: number,
    now: Date,
  ): RetentionPolicy {
    const configured = this.configService.get<number>(configKey) ?? fallback;
    if (!EVIDENCE_POLICIES.has(name)) {
      return {
        name,
        retentionSeconds: configured,
        cutoff: new Date(now.getTime() - configured * 1000).toISOString(),
        floorSeconds: null,
        floorApplied: false,
      };
    }
    // The floor wins unless configuration already asks for longer.
    const floorApplied = configured < EVIDENCE_RETENTION_FLOOR_SECONDS;
    const retentionSeconds = Math.max(configured, EVIDENCE_RETENTION_FLOOR_SECONDS);
    return {
      name,
      retentionSeconds,
      cutoff: new Date(now.getTime() - retentionSeconds * 1000).toISOString(),
      floorSeconds: EVIDENCE_RETENTION_FLOOR_SECONDS,
      floorApplied,
    };
  }

  private async count(
    table: string,
    column: string,
    cutoff: string,
    condition = 'TRUE',
  ): Promise<number> {
    const result: unknown = await this.dataSource.query(
      `SELECT COUNT(*)::text AS count FROM ${table} WHERE ${column} < $1 AND ${condition}`,
      [cutoff],
    );
    return this.firstCount(result);
  }

  private async countAndHeld(
    table: string,
    column: string,
    cutoff: string,
    eligible = 'TRUE',
    held = 'FALSE',
  ): Promise<{ candidates: number; held: number }> {
    const result: unknown = await this.dataSource.query(
      `SELECT COUNT(*) FILTER (WHERE ${eligible})::text AS candidates,
              COUNT(*) FILTER (WHERE ${held})::text AS held
         FROM ${table}
        WHERE ${column} < $1`,
      [cutoff],
    );
    const rows = isUnknownArray(result) ? result : [];
    const first = rows[0];
    const record = first && typeof first === 'object' ? (first as Record<string, unknown>) : {};
    return {
      candidates: Number(record.candidates ?? 0),
      held: Number(record.held ?? 0),
    };
  }

  private firstCount(result: unknown): number {
    const rows = isUnknownArray(result) ? result : [];
    const first = rows[0];
    const record = first && typeof first === 'object' ? (first as Record<string, unknown>) : {};
    return Number(record.count ?? 0);
  }

  private async deleteMetrics(manager: EntityManager, policy: RetentionPolicy): Promise<number> {
    const result: unknown = await manager.query(
      `DELETE FROM operational_metrics WHERE updated_at < $1`,
      [policy.cutoff],
    );
    return this.deletedRows(result);
  }

  private async deleteAudit(
    manager: EntityManager,
    policy: RetentionPolicy,
  ): Promise<{ candidates: number; held: number }> {
    const held = await this.heldCount(
      manager,
      `FROM audit_events WHERE created_at < $1 AND entity_id IN (${HELD_AUDIT_ENTITY_IDS})`,
      [policy.cutoff],
    );
    const result: unknown = await manager.query(
      `DELETE FROM audit_events
        WHERE created_at < $1
          AND entity_id NOT IN (${HELD_AUDIT_ENTITY_IDS})
        RETURNING id`,
      [policy.cutoff],
    );
    return { candidates: this.deletedRows(result), held };
  }

  private async deleteIdempotency(
    manager: EntityManager,
    policy: RetentionPolicy,
  ): Promise<number> {
    const result: unknown = await manager.query(
      `DELETE FROM idempotency_records WHERE expires_at < $1`,
      [policy.cutoff],
    );
    return this.deletedRows(result);
  }

  private async deleteOutbox(
    manager: EntityManager,
    policy: RetentionPolicy,
  ): Promise<{ candidates: number; held: number }> {
    const held = await this.heldCount(
      manager,
      `FROM outbox_events
        WHERE created_at < $1 AND status IN ('PUBLISHED', 'FAILED')
          AND aggregate_type = 'TRANSFER' AND aggregate_id IN (${HELD_TRANSFER_IDS})`,
      [policy.cutoff],
    );
    const result: unknown = await manager.query(
      `DELETE FROM outbox_events
        WHERE created_at < $1
          AND status IN ('PUBLISHED', 'FAILED')
          AND (aggregate_type <> 'TRANSFER' OR aggregate_id NOT IN (${HELD_TRANSFER_IDS}))
        RETURNING id`,
      [policy.cutoff],
    );
    return { candidates: this.deletedRows(result), held };
  }

  private async heldCount(
    manager: EntityManager,
    fromAndWhere: string,
    params: unknown[],
  ): Promise<number> {
    const result: unknown = await manager.query(
      `SELECT COUNT(*)::text AS count ${fromAndWhere}`,
      params,
    );
    return this.firstCount(result);
  }

  /**
   * Count deleted rows from `DELETE … RETURNING id`.
   *
   * The previous implementation read `rowCount` off the driver's return value, which TypeORM's
   * PostgreSQL driver does not expose for a plain `query()` call, so `execute()` reported `0`
   * candidates for every dataset it had in fact deleted. Returning the ids makes the report
   * truthful and gives the caller a verifiable statement of what was removed.
   */
  private deletedRows(result: unknown): number {
    return isUnknownArray(result) ? result.length : 0;
  }
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}
