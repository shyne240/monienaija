import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { WALLET_TO_BANK } from '../product-catalog/banking-product-identities';
import {
  WalletToBankPricingService,
  type BankTransferPayer,
} from './wallet-to-bank-pricing.service';

export interface FeeBindingInput {
  readonly externalOperationId: string;
  /** Null for a wallet that belongs to no institution. */
  readonly institutionId: string | null;
  /** Whose class decides which fee applies. */
  readonly payer?: BankTransferPayer;
  readonly walletId: string;
  readonly currency: string;
  /** What the destination institution is to be credited. */
  readonly beneficiaryAmountMinor: string;
  /** The product whose approved rule prices this operation. */
  readonly productCode: string;
  /** Provider's own charge, if it is known at authorization time. Never added to the customer debit. */
  readonly providerFeeMinor?: string;
  /** Agent commission, if an agent is party to this operation. */
  readonly agentCommissionMinor?: string;
}

export interface FeeBindingView {
  readonly id: string;
  readonly customerDebitMinor: string;
  readonly beneficiaryAmountMinor: string;
  readonly serviceFeeMinor: string;
  readonly taxMinor: string;
  readonly settlementAmountMinor: string;
  readonly pricingSource: 'APPROVED_RULE' | 'TEST_POLICY';
  readonly feeRuleId: string | null;
  readonly feeRuleVersion: number | null;
}

/**
 * Prices an operation **once**, at authorization, and freezes the result.
 *
 * The central commitment here is that a customer is charged exactly what they authorized. Everything
 * in this class serves that: the rule is selected by effective date, its parameters are snapshotted,
 * the arithmetic is computed a single time, and the resulting row is immutable. Settlement later reads
 * the bound amounts; it never prices anything.
 *
 * The refusal that matters most: **there is no default fee.** If no approved, active, effective rule
 * exists for the product and currency, this throws. The alternative — falling back to zero, or to a
 * "reasonable" number — would either give the service away or invent a charge, and both are worse than
 * refusing to proceed. A missing fee rule is an operator problem, not something to paper over at the
 * moment a customer's money is in flight.
 *
 * `pricingSource` records whether the rule is an approved catalogue rule or a controlled test policy.
 * It is stored rather than inferred, because a test-priced operation must never be mistaken for a
 * production-priced one when someone later asks why a customer was charged what they were.
 */
@Injectable()
export class BankingFeeBindingService {
  private readonly logger = new Logger(BankingFeeBindingService.name);

  constructor(private readonly pricing: WalletToBankPricingService) {}

  /**
   * Fixes the fee of a transfer to another bank, inside the transaction that authorizes it.
   *
   * The amount is what the other bank receives; the fee and VAT come on top, exactly as the preview
   * showed them. Returns null when no approved rule exists: nothing is recorded and nothing charged.
   */
  async bindForCommittedOperationInTransaction(
    manager: EntityManager,
    input: {
      externalOperationId: string;
      institutionId: string | null;
      payer?: BankTransferPayer;
      walletId: string;
      currency: string;
      amountMinor: string;
    },
  ): Promise<FeeBindingView | null> {
    const price = await this.pricing.price(manager, {
      amountMinor: input.amountMinor,
      currency: input.currency,
      productCode: WALLET_TO_BANK.productCode,
      payer: input.payer,
      institutionId: input.institutionId,
    });
    if (!price) return null;
    return this.bindInTransaction(manager, {
      externalOperationId: input.externalOperationId,
      institutionId: input.institutionId,
      ...(input.payer ? { payer: input.payer } : {}),
      walletId: input.walletId,
      currency: input.currency,
      beneficiaryAmountMinor: input.amountMinor,
      productCode: WALLET_TO_BANK.productCode,
    });
  }

  /**
   * Binds pricing inside the caller's authorization transaction.
   *
   * Idempotent by operation: a replay returns the existing binding untouched rather than repricing.
   * Repricing on replay is precisely the failure this table prevents — the second call could compute a
   * different number if a rule changed in between.
   */
  async bindInTransaction(manager: EntityManager, input: FeeBindingInput): Promise<FeeBindingView> {
    const existing = await manager.query<Array<Record<string, unknown>>>(
      `SELECT id, customer_debit_minor::text AS customer_debit_minor,
              beneficiary_amount_minor::text AS beneficiary_amount_minor,
              service_fee_minor::text AS service_fee_minor, tax_minor::text AS tax_minor,
              settlement_amount_minor::text AS settlement_amount_minor, pricing_source,
              fee_rule_id, fee_rule_version
         FROM banking_operation_fee_bindings WHERE external_operation_id=$1`,
      [input.externalOperationId],
    );
    if (existing[0]) {
      const row = existing[0];
      // The beneficiary amount is part of the authorization. A replay that asks to price a different
      // amount for the same operation is not a replay, it is a changed transaction.
      if (row.beneficiary_amount_minor !== input.beneficiaryAmountMinor) {
        throw new ConflictException('Operation was already priced for a different amount');
      }
      return this.toView(row);
    }

    const price = await this.pricing.price(manager, {
      amountMinor: input.beneficiaryAmountMinor,
      currency: input.currency,
      productCode: input.productCode,
      payer: input.payer,
      institutionId: input.institutionId,
    });
    if (!price)
      // No approved pricing. Refuse: a default would be an invented charge.
      throw new ConflictException(
        `No approved fee rule is in force for product ${input.productCode} in ${input.currency}`,
      );
    const serviceFee = price.feeMinor;
    const tax = price.vatMinor;
    const expectedDebit = price.totalDebitMinor;

    const providerFee = input.providerFeeMinor ?? '0';
    const agentCommission = input.agentCommissionMinor ?? '0';
    // What we expect to actually settle: the beneficiary amount is what leaves for the destination;
    // our revenue is the service fee. Provider fee and commission are our costs, already priced into
    // the service fee by whoever approved it — adding them here would double-count.
    const settlement = input.beneficiaryAmountMinor;

    const rows = await manager.query<Array<{ id: string }>>(
      `INSERT INTO banking_operation_fee_bindings
         (external_operation_id, institution_id, wallet_id, currency,
          beneficiary_amount_minor, customer_debit_minor, service_fee_minor, tax_minor,
          provider_fee_minor, agent_commission_minor, settlement_amount_minor,
          fee_rule_id, fee_rule_version, rule_snapshot, pricing_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        input.externalOperationId,
        input.institutionId,
        input.walletId,
        input.currency,
        input.beneficiaryAmountMinor,
        expectedDebit,
        serviceFee,
        tax,
        providerFee,
        agentCommission,
        settlement,
        price.ruleId,
        price.ruleVersion,
        // The terms as applied, so the arithmetic can be repeated after the rule is replaced.
        JSON.stringify(price.snapshot),
        'APPROVED_RULE',
      ],
    );
    const id = rows[0]!.id;
    this.logger.log(
      `Priced operation ${input.externalOperationId}: debit ${expectedDebit} = ${input.beneficiaryAmountMinor} + ${serviceFee} fee + ${tax} tax (rule ${price.ruleId} v${price.ruleVersion})`,
    );
    return {
      id,
      customerDebitMinor: expectedDebit,
      beneficiaryAmountMinor: input.beneficiaryAmountMinor,
      serviceFeeMinor: serviceFee,
      taxMinor: tax,
      settlementAmountMinor: settlement,
      pricingSource: 'APPROVED_RULE',
      feeRuleId: price.ruleId,
      feeRuleVersion: price.ruleVersion,
    };
  }

  /** Reads the binding for an operation. Settlement uses this instead of repricing. */
  async forOperation(
    manager: EntityManager,
    externalOperationId: string,
  ): Promise<FeeBindingView | null> {
    const rows = await manager.query<Array<Record<string, unknown>>>(
      `SELECT id, customer_debit_minor::text AS customer_debit_minor,
              beneficiary_amount_minor::text AS beneficiary_amount_minor,
              service_fee_minor::text AS service_fee_minor, tax_minor::text AS tax_minor,
              settlement_amount_minor::text AS settlement_amount_minor, pricing_source,
              fee_rule_id, fee_rule_version
         FROM banking_operation_fee_bindings WHERE external_operation_id=$1`,
      [externalOperationId],
    );
    return rows[0] ? this.toView(rows[0]) : null;
  }

  private toView(row: Record<string, unknown>): FeeBindingView {
    return {
      id: String(row.id),
      customerDebitMinor: String(row.customer_debit_minor),
      beneficiaryAmountMinor: String(row.beneficiary_amount_minor),
      serviceFeeMinor: String(row.service_fee_minor),
      taxMinor: String(row.tax_minor),
      settlementAmountMinor: String(row.settlement_amount_minor),
      pricingSource: row.pricing_source === 'TEST_POLICY' ? 'TEST_POLICY' : 'APPROVED_RULE',
      // The driver returns a uuid as a string; the cast is explicit rather than a blind String() so a
      // non-string would surface as a type error instead of "[object Object]" in an audit record.
      feeRuleId: row.fee_rule_id === null ? null : (row.fee_rule_id as string),
      feeRuleVersion: row.fee_rule_version === null ? null : Number(row.fee_rule_version),
    };
  }
}
