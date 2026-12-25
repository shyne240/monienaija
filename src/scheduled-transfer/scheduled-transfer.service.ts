import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

import { RecipientResolutionService } from '../agent/recipient-resolution.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { PasswordHashAlgorithm } from '../customer-authentication/customer-authentication.enums';
import { CustomerTransactionPinService } from '../customer/customer-transaction-pin.service';
import { PasswordHashVerificationService } from '../customer-authentication/password-hash-verification.service';
import { AuditService } from '../operations/audit.service';
import { TransferPricingService } from '../transfer/transfer-pricing.service';
import { TransferService } from '../transfer/transfer.service';
import { normalizeTransferNote } from '../transfer/transfer-note';
import { isCalendarDate, lagosToday, nextPaymentDay, ScheduleFrequency } from './schedule-dates';

const FREQUENCIES: readonly ScheduleFrequency[] = ['ONCE', 'WEEKLY', 'MONTHLY'];
const MAX_ACTIVE = 20;
/** After this many payment days in a row that could not be paid, the schedule stops itself. */
const MAX_MISSES = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CreateScheduledTransfer {
  recipientNumber: unknown;
  amountMinor: unknown;
  note?: unknown;
  frequency: unknown;
  startsOn: unknown;
  pin: unknown;
  requestKey: string;
}

export interface ScheduledTransferView {
  id: string;
  recipientName: string;
  recipientNumber: string;
  amountMinor: string;
  currency: string;
  note: string | null;
  frequency: ScheduleFrequency;
  startsOn: string;
  nextRunOn: string | null;
  status: 'ACTIVE' | 'CANCELLED' | 'FINISHED' | 'STOPPED';
  lastRun: { on: string; outcome: 'SENT' | 'FAILED'; reason: string | null } | null;
}

interface DueRow {
  id: string;
  customer_id: string;
  source_wallet_id: string;
  destination_wallet_id: string;
  amount_minor: string;
  currency: string;
  note: string | null;
  frequency: ScheduleFrequency;
  starts_on: string;
  due_on: string;
  misses: number;
}

const VIEW = `SELECT s.id, s.recipient_name AS "recipientName", s.recipient_number AS "recipientNumber",
  s.amount_minor::text AS "amountMinor", s.currency, s.note, s.frequency,
  s.starts_on::text AS "startsOn", s.next_run_on::text AS "nextRunOn", s.status,
  (SELECT jsonb_build_object('on',r.due_on,'outcome',r.outcome,'reason',r.reason)
     FROM scheduled_transfer_runs r WHERE r.schedule_id=s.id ORDER BY r.due_on DESC LIMIT 1) AS "lastRun"
  FROM scheduled_transfers s`;

/**
 * Scheduled MonieNaija-to-MonieNaija transfers.
 *
 * The customer agrees to the payee, amount and days once, with their PIN. On each day the ordinary
 * transfer engine makes the payment, so limits, account blocks, balances and wallet checks apply
 * exactly as they do to a transfer made by hand. The engine's idempotency key is the schedule and the
 * day, so a restart or a second worker can never pay the same day twice.
 */
@Injectable()
export class ScheduledTransferService {
  private readonly logger = new Logger(ScheduledTransferService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly recipients: RecipientResolutionService,
    private readonly pins: CustomerTransactionPinService,
    private readonly hashes: PasswordHashVerificationService,
    private readonly transfers: TransferService,
    private readonly pricing: TransferPricingService,
    private readonly audit: AuditService,
  ) {}

  list(customerId: string): Promise<ScheduledTransferView[]> {
    return this.dataSource.query(
      `${VIEW} WHERE s.customer_id=$1 ORDER BY (s.status='ACTIVE') DESC, s.next_run_on, s.created_at DESC LIMIT 100`,
      [customerId],
    );
  }

  async create(
    principal: AuthorizationPrincipal,
    input: CreateScheduledTransfer,
  ): Promise<ScheduledTransferView> {
    const customerId = principal.customerId!;
    const note = normalizeTransferNote(input.note) ?? null;
    if (typeof input.recipientNumber !== 'string' || !/^\d{10}$/.test(input.recipientNumber))
      throw new BadRequestException('Enter a 10-digit MonieNaija account number.');
    if (typeof input.amountMinor !== 'string' || !/^[1-9]\d{0,14}$/.test(input.amountMinor))
      throw new BadRequestException('Enter an amount greater than zero.');
    const frequency = input.frequency as ScheduleFrequency;
    if (!FREQUENCIES.includes(frequency))
      throw new BadRequestException('Choose how often to send.');
    const today = lagosToday(new Date());
    if (!isCalendarDate(input.startsOn) || input.startsOn < today)
      throw new BadRequestException('Choose today or a later date.');
    if (input.startsOn > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`)
      throw new BadRequestException('Choose a date within two years.');

    const [replayed] = await this.dataSource.query<ScheduledTransferView[]>(
      `${VIEW} WHERE s.customer_id=$1 AND s.request_key=$2`,
      [customerId, input.requestKey],
    );
    if (replayed) return replayed;

    const recipient = await this.recipients.resolveForWalletTransfer(input.recipientNumber, 'NGN');
    const [wallet] = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM wallet_accounts
        WHERE customer_id=$1::text AND owner_class='CUSTOMER' AND currency='NGN' AND status='ACTIVE'`,
      [customerId],
    );
    if (!wallet) throw new ConflictException('No active NGN wallet is available.');
    if (wallet.id === recipient.walletId)
      throw new BadRequestException('You cannot schedule a transfer to yourself.');
    await this.verifyPin(customerId, input.pin);

    const id = randomUUID();
    await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `scheduled-transfer:${customerId}`,
      ]);
      const [active] = await manager.query<Array<{ count: string }>>(
        `SELECT count(*) FROM scheduled_transfers WHERE customer_id=$1 AND status='ACTIVE'`,
        [customerId],
      );
      if (Number(active!.count) >= MAX_ACTIVE)
        throw new ConflictException(`You can have at most ${MAX_ACTIVE} scheduled transfers.`);
      await manager.query(
        `INSERT INTO scheduled_transfers(id,customer_id,request_key,source_wallet_id,destination_wallet_id,
           recipient_name,recipient_number,amount_minor,note,frequency,starts_on,next_run_on)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
        [
          id,
          customerId,
          input.requestKey,
          wallet.id,
          recipient.walletId,
          recipient.display.slice(0, 200),
          input.recipientNumber,
          input.amountMinor,
          note,
          frequency,
          input.startsOn,
        ],
      );
      await this.audit.record(manager, {
        entityType: 'SCHEDULED_TRANSFER',
        entityId: id,
        action: 'SCHEDULED_TRANSFER_CREATED',
        actor: customerId,
        correlationId: `scheduled-transfer:${id}`,
        newValues: { amountMinor: input.amountMinor, frequency, startsOn: input.startsOn },
      });
    });
    return this.one(customerId, id);
  }

  async cancel(customerId: string, id: string): Promise<ScheduledTransferView> {
    if (!UUID.test(id)) throw new NotFoundException('Scheduled transfer not found');
    await this.dataSource.transaction(async (manager) => {
      const updated = await manager.query<[unknown[], number]>(
        `UPDATE scheduled_transfers SET status='CANCELLED',next_run_on=NULL,updated_at=now()
          WHERE id=$1 AND customer_id=$2 AND status='ACTIVE'`,
        [id, customerId],
      );
      if (updated[1] > 0)
        await this.audit.record(manager, {
          entityType: 'SCHEDULED_TRANSFER',
          entityId: id,
          action: 'SCHEDULED_TRANSFER_CANCELLED',
          actor: customerId,
          correlationId: `scheduled-transfer:${id}`,
          newValues: { status: 'CANCELLED' },
        });
    });
    return this.one(customerId, id);
  }

  /** Pays everything due today. Called by the worker; safe to call at any time, any number of times. */
  async payDue(now = new Date(), limit = 50): Promise<{ sent: number; failed: number }> {
    const today = lagosToday(now);
    const due = await this.dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM scheduled_transfers WHERE status='ACTIVE' AND next_run_on<=$1
        ORDER BY next_run_on, created_at LIMIT $2`,
      [today, limit],
    );
    const total = { sent: 0, failed: 0 };
    for (const { id } of due) {
      try {
        const outcome = await this.payOne(id, today);
        if (outcome) total[outcome === 'SENT' ? 'sent' : 'failed'] += 1;
      } catch (error) {
        // Outcome not known: leave the day due. The same key is tried again on the next check.
        this.logger.warn({
          event: 'scheduled_transfer_retry',
          scheduleId: id,
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    return total;
  }

  private async payOne(id: string, today: string): Promise<'SENT' | 'FAILED' | null> {
    const [row] = await this.dataSource.query<DueRow[]>(
      `SELECT id,customer_id,source_wallet_id,destination_wallet_id,amount_minor::text,currency,note,
              frequency,starts_on::text,next_run_on::text AS due_on,misses
         FROM scheduled_transfers WHERE id=$1 AND status='ACTIVE' AND next_run_on<=$2`,
      [id, today],
    );
    if (!row) return null;
    let transferId: string | null = null;
    let reason: string | null = null;
    try {
      await this.requireNoCharge(row);
      const transfer = await this.transfers.createTransfer({
        sourceWalletId: row.source_wallet_id,
        destinationWalletId: row.destination_wallet_id,
        amountMinor: row.amount_minor,
        currency: row.currency,
        ownership: { kind: 'CUSTOMER_SELF', customerId: row.customer_id },
        idempotencyKey: `scheduled-transfer:${row.id}:${row.due_on}`,
        ...(row.note ? { narration: row.note } : {}),
      });
      transferId = transfer.id;
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) throw error;
      reason = plainReason(error);
    }
    const outcome = transferId ? 'SENT' : 'FAILED';
    const misses = transferId ? 0 : row.misses + 1;
    const next = nextPaymentDay(row.frequency, row.starts_on, today);
    const status = !next ? 'FINISHED' : misses >= MAX_MISSES ? 'STOPPED' : 'ACTIVE';
    return this.dataSource.transaction(async (manager) => {
      const inserted = await manager.query<unknown[]>(
        `INSERT INTO scheduled_transfer_runs(id,schedule_id,due_on,outcome,transfer_id,reason)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (schedule_id,due_on) DO NOTHING RETURNING id`,
        [randomUUID(), row.id, row.due_on, outcome, transferId, reason],
      );
      // Cancelled while it was being paid: the payment stands, the schedule stays cancelled.
      await manager.query(
        `UPDATE scheduled_transfers SET status=$3,next_run_on=$4,misses=$5,updated_at=now()
          WHERE id=$1 AND status='ACTIVE' AND next_run_on=$2`,
        [row.id, row.due_on, status, status === 'ACTIVE' ? next : null, misses],
      );
      return inserted.length ? outcome : null;
    });
  }

  /**
   * The customer agreed to an amount, not to a fee. If MonieNaija later charges for transfers, a
   * schedule made before that is not charged silently; it is reported and the customer decides.
   */
  private async requireNoCharge(row: DueRow): Promise<void> {
    const [wallet] = await this.dataSource.query<Array<{ institution_id: string | null }>>(
      'SELECT institution_id FROM wallet_accounts WHERE id=$1',
      [row.source_wallet_id],
    );
    const price = await this.dataSource.transaction((manager) =>
      this.pricing.priceWithManager(manager, {
        amountMinor: row.amount_minor,
        currency: row.currency,
        customerId: row.customer_id,
        institutionId: wallet?.institution_id ?? null,
      }),
    );
    if (BigInt(price.totalDebitMinor) !== BigInt(row.amount_minor))
      throw new ConflictException('SCHEDULE_NOW_HAS_A_FEE');
  }

  private async verifyPin(customerId: string, pin: unknown): Promise<void> {
    if (typeof pin !== 'string' || !/^\d{4,12}$/.test(pin))
      throw new UnauthorizedException('Invalid transaction PIN');
    const result = await this.pins.verifyTransactionPin(
      customerId,
      { pin, actor: customerId },
      {
        verify: (candidate, algorithm, hash) =>
          this.hashes.verify(candidate, algorithm as PasswordHashAlgorithm, hash),
      },
    );
    if (!result.verified)
      throw new UnauthorizedException(
        result.locked ? 'Customer PIN is locked' : 'Invalid transaction PIN',
      );
  }

  private async one(customerId: string, id: string): Promise<ScheduledTransferView> {
    const [row] = await this.dataSource.query<ScheduledTransferView[]>(
      `${VIEW} WHERE s.customer_id=$1 AND s.id=$2`,
      [customerId, id],
    );
    if (!row) throw new NotFoundException('Scheduled transfer not found');
    return row;
  }
}

/** Why a payment did not go, in words a customer understands. Internal text is never shown. */
function plainReason(error: HttpException): string {
  const body = error.getResponse();
  const code = `${typeof body === 'string' ? body : JSON.stringify(body)} ${error.message}`;
  if (/INSUFFICIENT_FUNDS/i.test(code)) return 'there was not enough money in your wallet';
  if (/LIMIT/i.test(code)) return 'it is above your transfer limit';
  if (/NOT_ACTIVE|must be active/i.test(code)) return 'one of the accounts is not active';
  if (/NOW_HAS_A_FEE/.test(code)) return 'this transfer now has a fee, so please send it yourself';
  return 'it could not be completed';
}
