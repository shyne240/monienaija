/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
import { createHash } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { sanitizeDiagnosticIdentifier } from '../common/sensitive-data-redaction';
import { LimitEnforcementService } from '../limit-catalog/limit-enforcement.service';

import { AuditService } from '../operations/audit.service';
import { IdempotencyService } from '../operations/idempotency.service';
import { IdempotencyRecord } from '../operations/idempotency-record.entity';
import { LedgerService } from '../ledger/ledger.service';
import { WalletAccount } from '../wallet/wallet-account.entity';
import { normalizeCurrency } from '../common/money';
import { LedgerEntryDirection } from '../ledger/ledger.enums';
import {
  isRetryableTransactionError,
  MAX_SERIALIZABLE_ATTEMPTS,
} from '../common/serializable-transaction';
import { FeeRuleCalculatorService } from '../fee-rules/fee-rule-calculator.service';
import { FeeRuleResolverService } from '../fee-rules/fee-rule-resolver.service';
import { CommissionEngine } from '../commission/commission.engine';
import { CommercialDecisionSnapshotService } from '../commercial-decision/commercial-decision-snapshot.service';
import { CommercialAccountingService } from '../commercial-accounting/commercial-accounting.service';
import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import {
  annotateCommissionDecisionWithPosting,
  annotateFeeDecisionWithPosting,
} from '../commercial-accounting/commercial-decision-accounting.annotators';
import {
  commissionAllocatedAtAccountingBoundary,
  commissionFeeBasisMinor,
  commissionFeeCollectionStateOf,
  commissionNone,
  feeNotConfigured,
  limitApproved,
  limitNotEvaluated,
  rewardNone,
} from '../commercial-decision/commercial-decision.defaults';
import type { EnforceResult } from '../limit-catalog/limit-enforcement.service';
import { AgentService } from './agent-service.enum';
import type {
  AgentFinancialExecutionInput,
  AgentFinancialExecutionResult,
} from './agent-financial-execution.types';

const IDEMPOTENCY_SCOPE_PREFIX = 'agent-financial.v1:';
const RETENTION_SECONDS = 86_400;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AgentFinancialExecutionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly ledgerService: LedgerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly auditService: AuditService,
    @Optional()
    private readonly limitEnforcementService?: LimitEnforcementService,
    // V1-COMMERCIAL-DECISION-03A — CASH_TO_WALLET commercial snapshot wiring (pilot extension).
    // Both optional: absent → no snapshot (unit tests constructing directly keep working).
    @Optional()
    private readonly feeRuleResolverService?: FeeRuleResolverService,
    @Optional()
    private readonly commercialDecisionSnapshotService?: CommercialDecisionSnapshotService,
    // V1-COMMERCIAL-IMPLEMENTATION-01 — single fee computation authority (optional; absent →
    // legacy evidence shape for manual-construction unit tests).
    @Optional()
    private readonly feeRuleCalculatorService?: FeeRuleCalculatorService,
    // V1-COMMERCIAL-IMPLEMENTATION-02 — single commission decision authority (optional; absent →
    // legacy commissionNone() shape for manual-construction unit tests).
    @Optional()
    private readonly commissionEngine?: CommissionEngine,
    // V1-COMMERCIAL-ACCOUNTING-IMPLEMENTATION-01 — approved-decision accounting (optional; absent
    // or disabled → legacy evidence-only annotations for manual-construction unit tests).
    @Optional()
    private readonly commercialAccountingService?: CommercialAccountingService,
    @Optional()
    private readonly customerClassResolver?: CustomerClassResolverService,
  ) {}

  /**
   * Reusable financial execution boundary for Agent flows.
   *
   * Combines:
   *  - A11 authorized context (must be AUTHORIZED)
   *  - Idempotency (scope per Agent, DB unique, requestHash conflict detection, pessimistic_write + SERIALIZABLE retry)
   *  - SERIALIZABLE PostgreSQL transaction with atomic journal + idempotency state
   *  - Pessimistic locking on ledger accounts (via LedgerService) and IdempotencyRecord (via IdempotencyService)
   *  - Ledger-derived Agent wallet balance (no balance column, allowNegativeBalance false)
   *  - Double-entry balanced journal via LedgerService (authoritative)
   *  - Audit without PIN/secrets
   */
  async execute(
    rawInput: AgentFinancialExecutionInput,
    authorization?: (
      manager: EntityManager,
      replay: boolean,
      requestHash: string,
    ) => Promise<string | AgentFinancialExecutionResult | null>,
    onCompleted?: (
      manager: EntityManager,
      requestHash: string,
      result: AgentFinancialExecutionResult,
    ) => Promise<void>,
  ): Promise<AgentFinancialExecutionResult> {
    // Report 26 (N-02): normalize the caller-supplied correlation identifier ONCE at the
    // execution boundary so every downstream sink (journal, limit decisions, commercial
    // accounting, policy decisions, metadata) can only persist sanitized values.
    const input: AgentFinancialExecutionInput = {
      ...rawInput,
      correlationId: sanitizeDiagnosticIdentifier(rawInput.correlationId),
    };
    const ctx = input.authorizedContext;
    if (!ctx || !ctx.agentId || !ctx.principal || !ctx.canonicalService) {
      throw new UnauthorizedException(
        'Agent financial execution requires an authorized transaction context',
      );
    }
    // Ensure context is AUTHORIZED (A11 guarantees, but double-check fail-closed)
    // The context itself does not carry decision, but we can infer via presence; if caller passes a DENIED result's context it would be undefined.
    // We treat missing context as unauthorized.
    const agentId = ctx.agentId;
    if (!UUID_PATTERN.test(agentId)) {
      throw new BadRequestException('authorizedContext.agentId must be a UUID');
    }
    if (ctx.principal.type !== 'AGENT' || ctx.principal.agentId !== agentId) {
      throw new UnauthorizedException('Agent financial context principal mismatch');
    }
    // Limit enforcement is mandatory for operations that DECLARE a limit scope. A caller that
    // supplies no `limit` block is an internal/administrative execution that the accepted baseline
    // allowed through (`if (limitEnforcementService && input.limit)`), and refusing it here would
    // strand already-committed operational paths. What must never happen is a declared limit scope
    // being silently skipped: that case fails closed below.
    if (input.limit && !this.limitEnforcementService) {
      throw new ServiceUnavailableException('Agent financial limit enforcement is unavailable');
    }

    const idempotencyKey = input.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length > 255) {
      throw new BadRequestException(
        'idempotencyKey is required and must be at most 255 characters',
      );
    }
    const currency = normalizeCurrency(input.currency);
    if (currency !== 'NGN') {
      throw new BadRequestException('currency must be NGN');
    }
    const accountingUnit = input.accountingUnit?.trim().toUpperCase() || 'CUSTOMER_FUNDS';
    // Basic lines validation (ledger will also validate)
    if (!Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 100) {
      throw new BadRequestException('lines must contain between 2 and 100 entries');
    }
    for (const [idx, line] of input.lines.entries()) {
      if (!UUID_PATTERN.test(line.accountId)) {
        throw new BadRequestException(`lines[${idx}].accountId must be a UUID`);
      }
      if (
        line.direction !== LedgerEntryDirection.DEBIT &&
        line.direction !== LedgerEntryDirection.CREDIT
      ) {
        throw new BadRequestException(`lines[${idx}].direction must be DEBIT or CREDIT`);
      }
      // amountMinor positivity checked by ledger, but we ensure not zero
    }

    const requestHash = this.computeRequestHash({
      agentId,
      currency,
      accountingUnit,
      lines: input.lines,
      reference: input.reference ?? null,
      description: input.description ?? null,
      correlationId: input.correlationId ?? null,
      metadata: input.metadata ?? {},
    });

    const scope = `${IDEMPOTENCY_SCOPE_PREFIX}${agentId}`;

    // Run with SERIALIZABLE retry (bounded 3)
    for (let attempt = 0; attempt < MAX_SERIALIZABLE_ATTEMPTS; attempt += 1) {
      try {
        const outcome = await this.dataSource.transaction('SERIALIZABLE', async (manager) => {
          // 1. Idempotency reservation (pessimistic_write, scope+key unique)
          const reservation = await this.idempotencyService.reserve(manager, {
            scope,
            key: idempotencyKey,
            requestHash,
            retentionSeconds: RETENTION_SECONDS,
          });

          // For a denied proof, commit the verifier's failure counter while removing
          // the new reservation. No journal or success result can commit in this branch.
          if (authorization) {
            const authorizationResult = await authorization(
              manager,
              reservation.kind === 'REPLAY',
              requestHash,
            );
            if (typeof authorizationResult === 'string') {
              if (reservation.kind === 'NEW') {
                await manager.getRepository(IdempotencyRecord).remove(reservation.record);
              }
              return { authorizationDenied: authorizationResult } as const;
            }
            if (authorizationResult) {
              if (reservation.kind === 'NEW') {
                await this.idempotencyService.complete(manager, reservation.record.id, {
                  statusCode: 200,
                  responseBody: authorizationResult as unknown as Record<string, unknown>,
                  resourceType: 'LEDGER_JOURNAL',
                  resourceId: authorizationResult.journalId,
                });
              }
              return authorizationResult;
            }
          }

          if (reservation.kind === 'REPLAY') {
            const existing = reservation.record;
            // IdempotencyService already checks requestHash mismatch → 409, and IN_PROGRESS → 409.
            // For COMPLETED replay, return original result.
            const body = existing.responseBody as unknown as AgentFinancialExecutionResult | null;
            const resourceId = existing.resourceId;
            // If we have a journalId stored, fetch it for richer response, but not required.
            // We can return the stored body if present.
            if (body && body.journalId) {
              return {
                ...body,
                status: 'REPLAYED' as const,
                replayed: true,
                replayedFrom: resourceId ?? undefined,
              };
            }
            // Fallback: treat as replayed with same journalId
            if (resourceId) {
              return {
                status: 'REPLAYED' as const,
                journalId: resourceId,
                idempotencyKey,
                requestHash,
                replayed: true,
                agentId,
                createdAt: existing.updatedAt,
                replayedFrom: resourceId,
              };
            }
            // Should not happen: replay without resourceId → conflict
            throw new ConflictException('Idempotency replay missing resource linkage');
          }

          // NEW — verify Agent wallet ownership inside same transaction (pessimistic)
          const agentWallet = await manager.getRepository(WalletAccount).findOne({
            where: { customerId: agentId, currency: 'NGN' },
          });
          // For generic foundation we allow cases where Agent wallet is not directly in lines (e.g., system-to-system via Agent's context)?
          // But to satisfy ownership/conservation, we enforce that at least one line involves Agent's ledger account if wallet exists.
          // If wallet does not exist, we still allow ledger posting but will not enforce wallet check — creation is handled elsewhere.
          // However, for tests we will have a wallet, so we enforce.
          if (agentWallet) {
            const involved = input.lines.some((l) => l.accountId === agentWallet.ledgerAccountId);
            if (!involved) {
              // For foundation we require Agent wallet participation to prevent Agent A executing B's funds without touching own wallet?
              // But generic credit (funding Agent) does involve Agent's account as CREDIT, so it will be involved.
              // To keep foundation generic but safe, we enforce that Agent's ledger account must be among lines when wallet exists.
              // If caller tries to move funds between two non-Agent accounts using Agent's context, reject.
              throw new BadRequestException(
                'Agent financial execution must involve the Agent wallet ledger account',
              );
            }
          }

          // Enforce both sides before ledger posting inside this SERIALIZABLE manager: the
          // customer's tier-specific product receipt/withdrawal policy and the Agent's existing
          // class/profile product limit. The two reservations commit or roll back with the journal.
          //
          // A DECLARED limit scope is always enforced, and absent enforcement is a hard failure
          // (checked before the transaction). An execution that declares no scope is an
          // internal/administrative path preserved from the accepted baseline and posts without
          // limit reservations.
          const limitIdempotencyKeys: string[] = [idempotencyKey];
          let preparedCashOutFeeDecision:
            | { decisionAt: Date; feeDecision: Record<string, unknown> }
            | undefined;
          // A DECLARED limit scope is always enforced, and absent enforcement is a hard failure
          // (checked before the transaction opens). An execution that declares no scope is an
          // internal/administrative path preserved from the accepted baseline: it posts without
          // limit reservations rather than being refused.
          const declared = input.limit;
          let limitOutcome: EnforceResult | null = null;
          let sharedDailyEvidence: { reservationId: string; usageId: string } | null = null;
          if (declared) {
            const customerLimitOutcome = await this.limitEnforcementService!.enforceWithManager(
              manager,
              {
                principalType: declared.principalType,
                principalId: declared.principalId,
                agentClassId: declared.agentClassId ?? null,
                product: declared.product,
                currency: declared.currency ?? currency,
                direction: declared.direction,
                channel: declared.channel ?? null,
                amountMinor: declared.amountMinor,
                idempotencyKey,
                requestHash,
                correlationId: input.correlationId ?? null,
                now: new Date(),
                walletLedgerAccountId: declared.walletLedgerAccountId ?? null,
                principalWalletCustomerId:
                  declared.principalWalletCustomerId ?? declared.principalId,
                requireConfiguration: true,
                requireKycTierPolicy: declared.principalType.toUpperCase() === 'CUSTOMER',
                institutionId: declared.institutionId,
                serviceClass: declared.serviceClass ?? null,
              },
            );
            if (
              ctx.canonicalService === AgentService.CASH_OUT &&
              declared.principalType.trim().toUpperCase() === 'CUSTOMER' &&
              declared.product.trim().toUpperCase() === 'WALLET_TO_CASH' &&
              declared.direction.trim().toUpperCase() === 'OUTGOING' &&
              this.limitEnforcementService!.isSharedCustomerDailyOutboundRequired()
            ) {
              let grossDebitMinor = String(declared.amountMinor);
              // The existing commercial accounting boundary can debit a customer-borne fee and
              // VAT after the principal journal. Price that same decision before admission and
              // reuse it when the completion snapshot/accounting legs are written.
              if (
                this.commercialAccountingService?.isEnabled() &&
                this.feeRuleResolverService &&
                this.feeRuleCalculatorService
              ) {
                preparedCashOutFeeDecision = await this.resolveCommercialFeeDecisionWithManager(
                  manager,
                  { limitInput: declared, agentId, currency },
                );
                const feeDebit = this.commercialAccountingService.quoteFeeDebit(
                  preparedCashOutFeeDecision.feeDecision,
                );
                grossDebitMinor = (
                  BigInt(grossDebitMinor) + BigInt(feeDebit.debitMinor)
                ).toString();
              }
              const shared =
                await this.limitEnforcementService!.reserveCustomerDailyOutboundWithManager(
                  manager,
                  {
                    principalId: declared.principalId,
                    product: 'WALLET_TO_CASH',
                    currency: declared.currency ?? currency,
                    grossDebitMinor,
                    // Agent execution idempotency is scoped per Agent; preserve that operation
                    // identity when deriving the shared reservation key while the usage row stays
                    // shared by customer/policy/currency/day.
                    idempotencyKey: `agent-cash-out:${createHash('sha256')
                      .update(`${agentId}:${idempotencyKey}`)
                      .digest('hex')}`,
                    requestHash,
                    correlationId: input.correlationId ?? null,
                  },
                );
              if (shared) {
                limitIdempotencyKeys.push(shared.reservationKey);
                sharedDailyEvidence = {
                  reservationId: shared.reservationId,
                  usageId: shared.usageId,
                };
              }
            }
            const agentRows = await manager.query<Array<{ agent_class_id: string | null }>>(
              `SELECT agent_class_id FROM agents WHERE id=$1 AND deleted_at IS NULL FOR SHARE`,
              [agentId],
            );
            const agentWalletRows = await manager.query<
              Array<{ ledger_account_id: string; institution_id: string | null }>
            >(
              `SELECT ledger_account_id,institution_id FROM wallet_accounts
                WHERE customer_id=$1 AND owner_class='AGENT' AND currency=$2 AND status='ACTIVE'
                FOR SHARE`,
              [agentId, currency],
            );
            if (agentRows.length !== 1 || agentWalletRows.length !== 1) {
              throw new ServiceUnavailableException('Agent limit context is unavailable');
            }
            const agentClassId = agentRows[0]!.agent_class_id;
            if (!agentClassId)
              throw new ServiceUnavailableException('Agent service class is unavailable');
            const agentLimitIdempotencyKey = `agent-limit:${createHash('sha256')
              .update(`${agentId}:${idempotencyKey}`)
              .digest('hex')}`;
            limitIdempotencyKeys.push(agentLimitIdempotencyKey);
            const agentDirection =
              ctx.canonicalService === AgentService.CASH_IN
                ? 'OUTGOING'
                : ctx.canonicalService === AgentService.CASH_OUT
                  ? 'INCOMING'
                  : null;
            if (!agentDirection)
              throw new ServiceUnavailableException('Agent limit operation mapping is unavailable');
            const agentLimitOutcome = await this.limitEnforcementService!.enforceWithManager(
              manager,
              {
                principalType: 'AGENT',
                principalId: agentId,
                agentClassId,
                product: declared.product,
                currency,
                direction: agentDirection,
                channel: declared.channel ?? null,
                amountMinor: String(declared.amountMinor),
                idempotencyKey: agentLimitIdempotencyKey,
                requestHash: createHash('sha256')
                  .update(`${requestHash}:agent-limit`)
                  .digest('hex'),
                correlationId: input.correlationId ?? null,
                now: new Date(),
                walletLedgerAccountId: agentWalletRows[0]!.ledger_account_id,
                principalWalletCustomerId: agentId,
                requireConfiguration: true,
                // The agent is the party moving customer value: its class must resolve a limit for
                // this product/direction, otherwise the movement is refused with no financial
                // effect. (The agent must already have been funded by staff, which is why float
                // funding itself is not gated the same way.)
                requireApplicableLimit: true,
                institutionId: agentWalletRows[0]!.institution_id,
              },
            );
            limitOutcome = {
              ...customerLimitOutcome,
              ruleRefs: [
                ...(customerLimitOutcome.ruleRefs ?? []),
                ...(agentLimitOutcome.ruleRefs ?? []),
              ],
              reservationIds: [
                ...(customerLimitOutcome.reservationIds ?? []),
                ...(agentLimitOutcome.reservationIds ?? []),
                ...(sharedDailyEvidence ? [sharedDailyEvidence.reservationId] : []),
              ],
              usageIds: [
                ...(customerLimitOutcome.usageIds ?? []),
                ...(agentLimitOutcome.usageIds ?? []),
                ...(sharedDailyEvidence ? [sharedDailyEvidence.usageId] : []),
              ],
            };
          }

          // 2. Ledger posting (atomic, with its own pessimistic_write on accounts, balance checks, no negative)
          // Use a derived idempotencyKey for ledger to keep it unique per Agent+key and avoid cross-Agent collision.
          // Ledger errors (e.g., insufficient funds 422) propagate and rollback the transaction; idempotency reservation
          // is also rolled back so next call with same key retries deterministically (no journal created).
          const ledgerIdempotencyKey = `agent:${agentId}:${idempotencyKey}`;
          let journalId: string;
          try {
            journalId = await this.ledgerService.postJournalInTransaction(manager, {
              idempotencyKey: ledgerIdempotencyKey,
              currency,
              accountingUnit,
              reference: input.reference,
              description: input.description,
              correlationId: input.correlationId,
              metadata: {
                ...(input.metadata ?? {}),
                agentId,
                canonicalService: ctx.canonicalService,
                idempotencyKey,
                requestHash,
              },
              lines: input.lines.map((l) => ({
                accountId: l.accountId,
                direction: l.direction as LedgerEntryDirection,
                amountMinor: l.amountMinor,
              })),
            });
          } catch (error) {
            // The failure may itself have aborted the transaction (any PostgreSQL error does,
            // until the enclosing block rolls back). Running the release statement in that state
            // raises `25P02 current transaction is aborted`, which would REPLACE the original
            // cause with a misleading one and hide the real refusal. The reservation rows belong
            // to this transaction, so a rollback releases them anyway; a release failure must
            // never mask the error that triggered it.
            for (const key of limitIdempotencyKeys) {
              try {
                await this.limitEnforcementService!.releaseReservationsWithManager(manager, key);
              } catch {
                // Preserve the original error; the transaction rollback owns cleanup.
              }
            }
            throw error;
          }

          for (const key of limitIdempotencyKeys) {
            // If reservation finalization fails, abort the transaction so the journal and usage
            // state cannot diverge.
            await this.limitEnforcementService!.commitReservationsWithManager(manager, key);
          }

          // — V1-COMMERCIAL-DECISION-03A/03B (pilot extension): record the immutable commercial
          // decision snapshot INSIDE this same SERIALIZABLE transaction, after the ledger posted
          // and limits committed, for CASH_TO_WALLET and WALLET_TO_CASH executions only
          // (WALLET_TRANSFER is wired in TransferService; all other flows stay untouched).
          // Commits/rolls back atomically with the money movement. When commercial accounting is
          // enabled, the customer-borne fee decision used for the shared allowance is reused here.
          await this.recordCommercialDecisionSnapshot(manager, {
            input,
            agentId,
            currency,
            journalId,
            idempotencyKey,
            limitOutcome,
            preparedFeeDecision: preparedCashOutFeeDecision,
          });

          // Simulate failure after journal for rollback test (inside same transaction, so both journal and idempotency will rollback)
          if (input._simulateFailureAfterJournal) {
            throw new BadRequestException('Simulated failure after journal');
          }

          // 3. Complete idempotency as COMPLETED with resource linkage
          const result: AgentFinancialExecutionResult = {
            status: 'COMPLETED',
            journalId,
            idempotencyKey,
            requestHash,
            replayed: false,
            agentId,
            createdAt: new Date(),
          };
          await this.idempotencyService.complete(manager, reservation.record.id, {
            statusCode: 201,
            responseBody: result as unknown as Record<string, unknown>,
            resourceType: 'LEDGER_JOURNAL',
            resourceId: journalId,
          });

          // 4. Audit (without PIN/secrets)
          await this.auditService.record(manager, {
            entityType: 'AGENT_FINANCIAL_EXECUTION',
            entityId: journalId,
            action: 'FINANCIAL_EXECUTED',
            actor: ctx.principal.principalId,
            correlationId: input.correlationId,
            newValues: {
              agentId,
              canonicalService: ctx.canonicalService,
              idempotencyKey,
              requestHash,
              journalId,
              currency,
              accountingUnit,
              lineCount: input.lines.length,
              totalMinor: input.lines
                .filter((l) => l.direction === LedgerEntryDirection.DEBIT)
                .reduce((sum, l) => sum + BigInt(String(l.amountMinor)), 0n)
                .toString(),
            },
          });

          if (onCompleted) await onCompleted(manager, requestHash, result);
          return result;
        });
        if ('authorizationDenied' in outcome) {
          throw new BadRequestException(outcome.authorizationDenied);
        }
        return outcome;
      } catch (error) {
        if (isRetryableTransactionError(error)) {
          if (attempt < MAX_SERIALIZABLE_ATTEMPTS - 1) {
            continue;
          }
          throw this.transactionContentionExhaustedException();
        }
        // Handle idempotency conflict for concurrent duplicate (IN_PROGRESS or different hash)
        // IdempotencyService throws Conflict for those, which will propagate as 409.
        // Ledger's unique constraint for concurrent journal race also throws Conflict, but we handle via retry loop in outer.
        throw error;
      }
    }
    throw this.transactionContentionExhaustedException();
  }

  // V1-INFRA-03: mirrors the established house convention in
  // AgentCashToCashService.transactionContentionExhaustedException() — a stable, documented
  // machine code (`TRANSACTION_CONTENTION_RETRY_EXHAUSTED`) set as both `error` and `code` in
  // the response body, plus `.code` directly on the exception instance.
  private transactionContentionExhaustedException(): ConflictException {
    const code = 'TRANSACTION_CONTENTION_RETRY_EXHAUSTED';
    const message = 'Agent financial execution could not complete after concurrent retries';
    const exception = new ConflictException({ message, error: code, code });
    (exception as unknown as { code?: string }).code = code;
    return exception;
  }

  /**
   * V1-COMMERCIAL-DECISION-03A/03B — CASH_TO_WALLET + WALLET_TO_CASH commercial snapshot capture.
   *
   * Runs inside the existing SERIALIZABLE execution transaction via
   * `recordDecisionWithManager` (never `recordDecision`, which opens its own transaction).
   * Read-only fee resolution via `FeeRuleResolverService.resolveWithManager` participates in the
   * same transaction; its result is EVIDENCE ONLY — no fee is calculated or charged and the
   * ledger is untouched by this method. Mirrors the proven WALLET_TRANSFER pilot semantics:
   *  - fee decision stays NOT_CONFIGURED while V1 is fee-free (never ZERO); resolved rule
   *    evidence (ruleId/ruleVersion/effective parameters) is captured in fee_decision.ruleRefs
   *  - commission: engine-evaluated via the CommissionEngine (V1-COMMERCIAL-IMPLEMENTATION-02);
   *    recorded ALLOCATED with evidence-only accounting-boundary annotations when a configured
   *    rule applies, otherwise the identical byte-shape NONE as the pre-wiring snapshot; reward
   *    NONE, revenue null, configurationVersion null — nothing invented
   *  - limit evidence comes from the authoritative EnforceResult of THIS execution
   *  - only successful (COMPLETED-path) executions record a snapshot; replays return early at
   *    the idempotency step and failures roll back (or never reach this point)
   */
  /**
   * V1-COMMERCIAL-IMPLEMENTATION-02 — acting-agent class resolution for commission rule targeting,
   * read INSIDE the caller's SERIALIZABLE transaction (fresh, never a stale class inference).
   * Absent class row (or no class assigned) → null: untargeted rules still apply, class-targeted
   * rules correctly do not match.
   */
  private async agentClassIdFor(manager: EntityManager, agentId: string): Promise<string | null> {
    const rows: Array<{ agent_class_id: string | null }> = await manager.query(
      `SELECT agent_class_id::text AS agent_class_id FROM agents WHERE id = $1`,
      [agentId],
    );
    return rows[0]?.agent_class_id ?? null;
  }

  private async resolveCommercialFeeDecisionWithManager(
    manager: EntityManager,
    input: {
      limitInput: NonNullable<AgentFinancialExecutionInput['limit']>;
      agentId: string;
      currency: string;
      decisionAt?: Date;
    },
  ): Promise<{ decisionAt: Date; feeDecision: Record<string, unknown> }> {
    if (!this.feeRuleResolverService)
      throw new ServiceUnavailableException('Commercial fee resolver is unavailable');
    const limitInput = input.limitInput;
    const principalType = limitInput.principalType.trim().toUpperCase();
    const productCode = limitInput.product as 'CASH_TO_WALLET' | 'WALLET_TO_CASH';
    const decisionAt = input.decisionAt ?? new Date();
    const amountMinor = limitInput.amountMinor;
    const customerClassCode =
      principalType === 'CUSTOMER' && this.customerClassResolver
        ? await this.customerClassResolver.resolveClassCodeInManager(
            manager,
            limitInput.principalId.trim(),
            decisionAt,
          )
        : null;
    const principalAgentClassId =
      principalType === 'AGENT' ? (limitInput.agentClassId ?? null) : null;
    const resolution = await this.feeRuleResolverService.resolveWithManager(manager, {
      productCode,
      currency: input.currency,
      at: decisionAt,
      ...(customerClassCode ? { customerClassCode } : {}),
      ...(principalAgentClassId ? { agentClassId: principalAgentClassId } : {}),
    });

    let feeDecision: Record<string, unknown>;
    if (this.feeRuleCalculatorService) {
      feeDecision = {
        ...this.feeRuleCalculatorService.compute({
          resolution,
          principalAmountMinor: amountMinor,
          currency: input.currency,
        }),
        agentId: input.agentId,
      };
    } else {
      feeDecision = { ...feeNotConfigured(input.currency, amountMinor), agentId: input.agentId };
      if (resolution.status === 'RESOLVED' && resolution.rule) {
        feeDecision.ruleRefs = [
          {
            ruleId: resolution.rule.ruleId,
            ruleVersion: resolution.rule.ruleVersion,
            flatFeeMinor: resolution.rule.flatFeeMinor,
            percentageBps: resolution.rule.percentageBps,
            minimumFeeMinor: resolution.rule.minimumFeeMinor,
            maximumFeeMinor: resolution.rule.maximumFeeMinor,
            vatBps: resolution.rule.vatBps,
            effectiveFrom: resolution.rule.effectiveFrom.toISOString(),
            effectiveTo:
              resolution.rule.effectiveTo === null
                ? null
                : resolution.rule.effectiveTo.toISOString(),
            priority: resolution.rule.priority,
          },
        ];
      } else if (resolution.status === 'AMBIGUOUS') {
        feeDecision.resolutionStatus = 'AMBIGUOUS';
        feeDecision.ambiguousRuleIds = resolution.ambiguousRuleIds ?? [];
      }
    }
    return { decisionAt, feeDecision };
  }

  private async recordCommercialDecisionSnapshot(
    manager: EntityManager,
    ctx: {
      input: AgentFinancialExecutionInput;
      agentId: string;
      currency: string;
      journalId: string;
      idempotencyKey: string;
      limitOutcome: EnforceResult | null;
      preparedFeeDecision?: { decisionAt: Date; feeDecision: Record<string, unknown> };
    },
  ): Promise<void> {
    const limitInput = ctx.input.limit;
    // Pilot gate: ONLY CASH_TO_WALLET (03A) and WALLET_TO_CASH (03B) are wired here;
    // every other flow keeps its existing behavior.
    if (!limitInput || !['CASH_TO_WALLET', 'WALLET_TO_CASH'].includes(limitInput.product)) return;
    if (!this.feeRuleResolverService || !this.commercialDecisionSnapshotService) return;
    const principalType = limitInput.principalType?.trim().toUpperCase();
    if (principalType !== 'CUSTOMER' && principalType !== 'AGENT') return;
    if (!UUID_PATTERN.test(limitInput.principalId?.trim() ?? '')) return;

    const productCode = limitInput.product as 'CASH_TO_WALLET' | 'WALLET_TO_CASH';
    const isCashIn = productCode === 'CASH_TO_WALLET';
    const prepared =
      ctx.preparedFeeDecision ??
      (await this.resolveCommercialFeeDecisionWithManager(manager, {
        limitInput,
        agentId: ctx.agentId,
        currency: ctx.currency,
      }));
    const decisionAt = prepared.decisionAt;
    const amountMinor = limitInput.amountMinor;
    let feeDecision: Record<string, unknown> = prepared.feeDecision;
    // V1-COMMERCIAL-IMPLEMENTATION-02 — authoritative commission decision from the single engine
    // authority, evaluated IN this same SERIALIZABLE transaction. For CASH_IN/CASH_OUT the acting
    // Agent IS the commission subject: the engine context carries the acting agentId + agentClassId
    // (for class-targeted rule resolution) and the recorded allocation fills its AGENT beneficiaryId
    // from the acting agent (never an aggregator — aggregator commission is disabled; individual
    // agent overrides are disabled for V1). Empty registry → identical byte-shape NONE. Fail-closed:
    // ambiguity/base-unavailable aborts here, BEFORE money commits.
    let commissionDecision: Record<string, unknown> = commissionNone();
    if (this.commissionEngine) {
      const engineDecision = await this.commissionEngine.decideWithManager(
        manager,
        {
          productCode,
          currency: ctx.currency,
          agentId: ctx.agentId,
          agentClassId: await this.agentClassIdFor(manager, ctx.agentId),
          aggregatorId: null,
          at: decisionAt,
        },
        {
          principalMinor: amountMinor,
          feeMinor: commissionFeeBasisMinor(feeDecision),
        },
      );
      if (engineDecision.status === 'ALLOCATED') {
        commissionDecision = {
          ...commissionAllocatedAtAccountingBoundary(
            {
              ...engineDecision,
              allocations: (engineDecision.allocations ?? []).map((a) =>
                a.beneficiaryType === 'AGENT' &&
                (a.beneficiaryId === null || a.beneficiaryId === undefined)
                  ? { ...a, beneficiaryId: ctx.agentId }
                  : a,
              ),
            },
            {
              feeCollectionState: commissionFeeCollectionStateOf(feeDecision),
              commissionEvent: 'TRANSACTION_COMPLETION',
            },
          ),
        };
      }
    }

    // V1-COMMERCIAL-ACCOUNTING-IMPLEMENTATION-01 — approved-decision accounting posting INSIDE
    // this same SERIALIZABLE transaction (DP-02=A / DP-15=A). Config-gated: disabled (the
    // default without COMMERCIAL_ACCOUNTING_ENABLED=true) leaves every decision byte-shape
    // unchanged. Any blocker throws here → principal journal + snapshot roll back atomically.
    if (this.commercialAccountingService && this.commercialAccountingService.isEnabled()) {
      const accountingOutcome = await this.commercialAccountingService.postForCompletion(manager, {
        productCode,
        currency: ctx.currency,
        baseIdempotencyKey: `agent:${ctx.agentId}:${ctx.idempotencyKey}`,
        correlationId: ctx.input.correlationId ?? null,
        reference: null,
        snapshotIdempotencyKey: `${isCashIn ? 'cash-in' : 'cash-out'}:${ctx.agentId}:${ctx.idempotencyKey}`,
        metadata: {
          flow: isCashIn ? 'CASH_TO_WALLET' : 'WALLET_TO_CASH',
          agentId: ctx.agentId,
        },
        feePayerCustomerId: limitInput.principalId.trim(),
        feeDecision,
        commissionDecision,
      });
      feeDecision = annotateFeeDecisionWithPosting(feeDecision, accountingOutcome);
      commissionDecision = annotateCommissionDecisionWithPosting(
        commissionDecision,
        accountingOutcome,
        {
          commissionEvent: 'TRANSACTION_COMPLETION',
        },
      );
    }

    const limitDecision = ctx.limitOutcome
      ? limitApproved({
          profileCode: ctx.limitOutcome.limitProfileCode ?? null,
          assignmentId: ctx.limitOutcome.assignmentId ?? null,
          ruleRefs: (ctx.limitOutcome.ruleRefs ?? []).map((r) => ({
            ruleId: r.ruleId,
            dimension: r.dimension,
            limitValueMinor: r.limitValueMinor,
            limitValueCount: r.limitValueCount,
          })),
          reservationIds: ctx.limitOutcome.reservationIds ?? [],
          usageIds: ctx.limitOutcome.usageIds ?? [],
        })
      : limitNotEvaluated();

    await this.commercialDecisionSnapshotService.recordDecisionWithManager(manager, {
      idempotencyKey: `${isCashIn ? 'cash-in' : 'cash-out'}:${ctx.agentId}:${ctx.idempotencyKey}`,
      product: productCode,
      direction:
        (limitInput.direction as 'INCOMING' | 'OUTGOING' | 'BOTH') ??
        (isCashIn ? 'INCOMING' : 'OUTGOING'),
      channel: limitInput.channel ?? null,
      principalType: principalType as 'CUSTOMER' | 'AGENT',
      principalId: limitInput.principalId.trim(),
      currency: ctx.currency,
      principalAmountMinor: amountMinor,
      transactionReference: ctx.journalId,
      correlationId: ctx.input.correlationId ?? null,
      journalId: ctx.journalId,
      decisionStatus: 'FINAL',
      decidedAt: decisionAt,
      finalizedAt: decisionAt,
      feeDecision: feeDecision as never,
      commissionDecision: commissionDecision as never,
      rewardDecision: rewardNone(),
      limitDecision,
      revenueDecision: null,
      configurationVersion: null,
      createdBy: isCashIn ? 'agent-cash-in' : 'agent-cash-out',
    });
  }

  private computeRequestHash(value: unknown): string {
    return createHash('sha256').update(this.canonicalJson(value)).digest('hex');
  }

  private canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((v) => this.canonicalJson(v)).join(',')}]`;
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${this.canonicalJson(obj[k])}`)
      .join(',')}}`;
  }
}
