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
 * ARENA 12 — the capability that authorizes retention maintenance, in one place.
 *
 * ## There is no designated maintenance function
 *
 * The authorization catalogue (`src/authorization-catalogue/authorization-catalogue.seed.ts`,
 * sourced from `docs/V1/V1-ADMIN-ROLE-AND-PERMISSION-SPEC-01.md` §7) has no function covering
 * retention, deletion, disposal or data lifecycle. The closest identifiers are:
 *
 *   - `reconciliation.settlement_report.review` — "Independently approve or reject non-posting
 *     settlement-report reconciliation proposals". Its documented scope is approving *evidence
 *     about settlements*, not authorizing the destruction of evidence.
 *   - `treasury.manage_settlement` — OUT_OF_V1_SCOPE, not assignable.
 *   - `audit.search` / `audit.export` — read/export of audit records; export is FUTURE.
 *   - `diagnostics.view` — read-only operational diagnostics.
 *
 * ## The decision this constant records — NOT YET APPROVED
 *
 * Because the alternative is an unauthenticated destructive route (the pre-fix behaviour: any
 * workforce session could delete audit evidence), maintenance is gated on
 * `reconciliation.settlement_report.review` as the nearest held-by-finance checker capability,
 * pending an explicit policy decision. **This is an interim assignment, not an approved one.**
 *
 * Assigning it is defensible only in the narrow sense that both the role and the object are the
 * same (a finance checker acting on settlement evidence). It is *not*
 * approved because:
 *
 *   1. The function's catalogue description does not mention deletion, so a reviewer reading the
 *      catalogue would not learn that holding it also permits destroying audit history.
 *   2. It grants a capability of strictly wider blast radius than the function describes, which
 *      violates least privilege as written.
 *
 * The consequence is worth stating plainly, because it inverts the intuition: today **exactly one
 * seeded role — FINANCE_CONTROLLER — can run retention maintenance.** SUPER_ADMIN cannot, because
 * SUPER_ADMIN is not a wildcard over catalogue functions. So automated retention is currently
 * unschedulable by a machine identity, and a deployment that holds no FINANCE_CONTROLLER cannot
 * delete expired operational rows at all. That is a safe failure (retention backs up, evidence is
 * kept) but it is an operational gap the policy decision must resolve, not just an authorization
 * nitpick.
 *
 * The open decision, recorded for the reviewer rather than resolved by code: either (a) add a
 * designated `maintenance.retention.execute` function to the catalogue with FINANCE_CONTROLLER
 * as checker with a separate breaker role under dual control, or (b) formally ratify that settlement
 * review subsumes retention disposition. Until one is chosen, this constant is the single point
 * that changes, and `docs/RETENTION-POLICY.md` records the same open decision.
 */
export const RETENTION_MAINTENANCE_CAPABILITY = 'reconciliation.settlement_report.review';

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
        `entity_id NOT IN (${HELD_TRANSFER_IDS})`,
        `entity_id IN (${HELD_TRANSFER_IDS})`,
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
      `FROM audit_events WHERE created_at < $1 AND entity_id IN (${HELD_TRANSFER_IDS})`,
      [policy.cutoff],
    );
    const result: unknown = await manager.query(
      `DELETE FROM audit_events
        WHERE created_at < $1
          AND entity_id NOT IN (${HELD_TRANSFER_IDS})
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
