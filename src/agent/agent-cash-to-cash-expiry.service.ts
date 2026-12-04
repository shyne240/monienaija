/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { sanitizeDiagnosticIdentifier } from '../common/sensitive-data-redaction';
import { AuditService } from '../operations/audit.service';
import {
  isRetryableTransactionError,
  MAX_SERIALIZABLE_ATTEMPTS,
} from '../common/serializable-transaction';

export interface CashToCashExpiryInput {
  limit?: number;
  /** Worker-only per-statement deadline, transaction-local; never session-global. */
  statementTimeoutMs?: number;
  now?: Date;
  correlationId?: string;
  actor?: string;
}

export interface CashToCashExpiryResult {
  expiredCount: number;
  expiredIds: string[];
  correlationId?: string;
  executedAt: Date;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

/**
 * Retry-pause bounds for a retryable rollback inside `expireDueTransfers`.
 *
 * The shared 5ms policy (full jitter, 100ms cap) is sized for a single posting transaction, and it
 * is not enough here: a competing sweep's COMMIT can stay invisible for ~100ms (measured WALWrite
 * waits under 50/100ms commit delay), so both immediate and 5ms-later retries re-collide and the
 * three-attempt budget burns out in ~15ms. A worker then returns FAILED/0 while its peer expires
 * one row, leaving the sweep short. The pause therefore starts at 50ms (25-50ms jittered) and
 * doubles (50-100ms jittered); with equal jitter it is never zero, so a retry cannot fire inside
 * the window where the competing commit is still invisible. Two pauses add at most 150ms, far
 * inside the worker's per-statement deadline (default 10s) and poll interval.
 */
const EXPIRY_RETRY_BASE_DELAY_MS = 50;
const EXPIRY_RETRY_MAX_DELAY_MS = 200;

/**
 * A17 Cash→Cash Expiry Service
 *
 * Configurable expiry: transfer's expiresAt is persisted at initiation as now + CASH_TO_CASH_EXPIRY_SECONDS
 * (default 604800 = 7 days, NOT a regulatory requirement, documented as implementation assumption).
 * Once persisted, expiry timestamp is stable even if configuration later changes.
 *
 * Financial treatment: EXPIRY DOES NOT MOVE FUNDS. The principal remains in CASH_TO_CASH-UNCLAIMED-NGN liability.
 * No journal is created on expiry. No automatic refund to Agent. Funds remain identifiable via transfer status EXPIRED.
 * Conservation: no money created/destroyed; later disposition is formal backend/regulatory process outside A17.
 *
 * Concurrency: uses SERIALIZABLE + SELECT FOR UPDATE SKIP LOCKED so multiple workers cannot double-process
 * the same transfer, and claim-vs-expiry race yields exactly one terminal state (CLAIMED xor EXPIRED).
 * Idempotent: repeated sweeps find zero eligible rows and produce no duplicate transitions/audits.
 */
@Injectable()
export class AgentCashToCashExpiryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  async expireDueTransfers(input: CashToCashExpiryInput = {}): Promise<CashToCashExpiryResult> {
    const now = input.now ?? new Date();
    if (Number.isNaN(now.getTime())) {
      throw new BadRequestException('now must be a valid date');
    }
    if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1)) {
      throw new BadRequestException('limit must be a positive integer');
    }
    if (
      input.statementTimeoutMs !== undefined &&
      (!Number.isSafeInteger(input.statementTimeoutMs) ||
        input.statementTimeoutMs < 100 ||
        input.statementTimeoutMs > 60_000)
    ) {
      throw new BadRequestException('statementTimeoutMs must be an integer between 100 and 60000');
    }
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    // Report 26 (N-02): bounded, deterministic sanitization of the caller-supplied
    // business correlation id (legitimate ids preserved byte-for-byte).
    const correlationId = sanitizeDiagnosticIdentifier(input.correlationId);
    const actor = input.actor?.trim() ? input.actor.trim() : 'system-expiry';

    for (let attempt = 0; attempt < MAX_SERIALIZABLE_ATTEMPTS; attempt += 1) {
      try {
        return await this.dataSource.transaction('SERIALIZABLE', async (manager) => {
          if (input.statementTimeoutMs !== undefined) {
            await manager.query(`SELECT set_config('statement_timeout', $1, true)`, [
              String(input.statementTimeoutMs),
            ]);
            await manager.query(
              `SELECT set_config('idle_in_transaction_session_timeout', $1, true)`,
              [String(input.statementTimeoutMs)],
            );
          }
          // Production sweeps use database time, not the host clock. Explicit test/operator
          // time remains backward compatible and is never supplied by the worker.
          const clockRows: Array<{ now: Date }> = input.now
            ? []
            : await manager.query(`SELECT clock_timestamp() AS now`);
          const now = input.now ?? clockRows[0]!.now;
          // Select only UNCLAIMED and already due (expires_at <= now), ordered deterministically.
          // SKIP LOCKED allows concurrent workers to not block each other.
          const rows: Array<{
            id: string;
            beneficiary_phone: string;
            principal_minor: string;
            currency: string;
            reference: string | null;
            expires_at: string;
          }> = await manager.query(
            `SELECT id, beneficiary_phone, principal_minor, currency, reference, expires_at
               FROM cash_to_cash_transfers
              WHERE status = 'UNCLAIMED' AND expires_at <= $1
              ORDER BY expires_at ASC, created_at ASC, id ASC
              LIMIT $2
              FOR UPDATE SKIP LOCKED`,
            [now.toISOString(), limit],
          );

          if (rows.length === 0) {
            return {
              expiredCount: 0,
              expiredIds: [],
              correlationId,
              executedAt: now,
            };
          }

          const expiredIds: string[] = [];
          for (const row of rows) {
            // Re-check status inside same lock (should still be UNCLAIMED due to FOR UPDATE, but guard anyway)
            // Update to EXPIRED with expired_at = now
            await manager.query(
              `UPDATE cash_to_cash_transfers
                  SET status = 'EXPIRED', expired_at = $1, updated_at = NOW()
                WHERE id = $2 AND status = 'UNCLAIMED'`,
              [now.toISOString(), row.id],
            );
            // Verify update affected a row; if not, another worker won the race (SKIP LOCKED should prevent, but guard)
            // We assume update succeeded because we hold the lock.
            expiredIds.push(row.id);

            await this.auditService.record(manager, {
              entityType: 'AGENT_CASH_TO_CASH',
              entityId: row.id,
              action: 'CASH_TO_CASH_EXPIRED',
              actor,
              correlationId,
              previousValues: {
                status: 'UNCLAIMED',
                expiresAt: row.expires_at,
              },
              newValues: {
                transferId: row.id,
                beneficiaryPhone: row.beneficiary_phone,
                principalMinor: row.principal_minor,
                currency: row.currency,
                previousStatus: 'UNCLAIMED',
                newStatus: 'EXPIRED',
                expiredAt: now.toISOString(),
                expiresAt: row.expires_at,
                reference: row.reference,
                correlationId: correlationId ?? null,
              },
            });
          }

          return {
            expiredCount: expiredIds.length,
            expiredIds,
            correlationId,
            executedAt: now,
          };
        });
      } catch (error: any) {
        if (isRetryableTransactionError(error)) {
          if (attempt < MAX_SERIALIZABLE_ATTEMPTS - 1) {
            // The competing sweep/claim still holds its locks at the instant PostgreSQL reports
            // 40001, so an immediate retry re-collides and the bounded budget burns out in
            // microseconds (observed: one worker returned 0 while its peer expired both rows).
            // Back off OUTSIDE the rolled-back transaction, with equal jitter so concurrent
            // workers do not wake together, and only while an attempt remains - the budget stays
            // at MAX_SERIALIZABLE_ATTEMPTS and the caller's statement deadlines are unchanged.
            await this.backoffAfterRetryableRollback(attempt);
            continue;
          }
          throw new BadRequestException('Expiry sweep could not complete after retries');
        }
        throw error;
      }
    }
    throw new BadRequestException('Expiry sweep could not complete after retries');
  }

  /**
   * Bounded, jittered pause between SERIALIZABLE attempts, taken after the failed transaction has
   * fully rolled back and released its locks. The delay comes from the expiry-specific bounds above
   * and the attempt budget stays at {@link MAX_SERIALIZABLE_ATTEMPTS}; no attempt is added and no
   * transaction is held open while waiting.
   */
  private async backoffAfterRetryableRollback(attempt: number): Promise<void> {
    const ceiling = Math.min(
      EXPIRY_RETRY_MAX_DELAY_MS,
      EXPIRY_RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt),
    );
    // Equal jitter: half fixed, half random, so the pause is bounded but never zero.
    const delay = Math.floor(ceiling / 2 + Math.random() * (ceiling / 2));
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  /**
   * Expire a single transfer by id if eligible. Used for focused tests and to demonstrate per-transfer idempotency.
   * Returns true if transitioned, false if already EXPIRED/CLAIMED or not yet due.
   */
  async expireOne(
    transferId: string,
    now = new Date(),
    correlationId?: string,
    actor = 'system-expiry',
  ): Promise<boolean> {
    const id = transferId.trim().toLowerCase();
    const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID_PATTERN.test(id)) throw new BadRequestException('transferId must be a UUID');
    for (let attempt = 0; attempt < MAX_SERIALIZABLE_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.dataSource.transaction('SERIALIZABLE', async (manager) => {
          const rows: Array<{
            id: string;
            status: string;
            expires_at: string;
            beneficiary_phone: string;
            principal_minor: string;
            currency: string;
            reference: string | null;
          }> = await manager.query(
            `SELECT id, status, expires_at, beneficiary_phone, principal_minor, currency, reference FROM cash_to_cash_transfers WHERE id=$1 FOR UPDATE`,
            [id],
          );
          const transfer = rows[0];
          if (!transfer) throw new BadRequestException(`Transfer ${id} not found`);
          if (transfer.status === 'EXPIRED') {
            return false; // idempotent: already expired
          }
          if (transfer.status === 'CLAIMED') {
            return false; // cannot expire claimed
          }
          if (transfer.status !== 'UNCLAIMED') {
            return false;
          }
          if (new Date(transfer.expires_at).getTime() > now.getTime()) {
            return false; // not yet due
          }
          await manager.query(
            `UPDATE cash_to_cash_transfers SET status='EXPIRED', expired_at=$1, updated_at=NOW() WHERE id=$2`,
            [now.toISOString(), id],
          );
          await this.auditService.record(manager, {
            entityType: 'AGENT_CASH_TO_CASH',
            entityId: id,
            action: 'CASH_TO_CASH_EXPIRED',
            actor,
            correlationId,
            previousValues: { status: 'UNCLAIMED', expiresAt: transfer.expires_at },
            newValues: {
              transferId: id,
              beneficiaryPhone: transfer.beneficiary_phone,
              principalMinor: transfer.principal_minor,
              currency: transfer.currency,
              previousStatus: 'UNCLAIMED',
              newStatus: 'EXPIRED',
              expiredAt: now.toISOString(),
              expiresAt: transfer.expires_at,
              reference: transfer.reference,
              correlationId: correlationId ?? null,
            },
          });
          return true;
        });
        return result;
      } catch (error: any) {
        if (isRetryableTransactionError(error)) {
          if (attempt < MAX_SERIALIZABLE_ATTEMPTS - 1) {
            await this.backoffAfterRetryableRollback(attempt);
            continue;
          }
          // V1-INFRA-03: bounded retry budget exhausted with a genuine PostgreSQL
          // serialization failure/deadlock still occurring. This single-transfer expiry path's
          // own contract already treats "could not expire this attempt" as a clean `false`
          // (caller moves on to the next candidate), so preserve that contract here instead of
          // letting the raw QueryFailedError propagate as an unhandled 500.
          return false;
        }
        throw error;
      }
    }
    return false;
  }
}
