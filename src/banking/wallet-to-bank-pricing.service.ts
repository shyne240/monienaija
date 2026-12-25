import { ConflictException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { CommercialAccountingService } from '../commercial-accounting/commercial-accounting.service';
import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import { FeeRuleCalculatorService } from '../fee-rules/fee-rule-calculator.service';
import { FeeRuleResolverService } from '../fee-rules/fee-rule-resolver.service';
import type { FeeBand } from '../fee-rules/fee-bands';

export interface BankTransferPayer {
  readonly kind: 'CUSTOMER' | 'AGENT';
  readonly id: string;
}

export interface BankTransferPrice {
  readonly feeMinor: string;
  readonly vatMinor: string;
  /** Amount to the bank account plus fee plus VAT: exactly what leaves the wallet. */
  readonly totalDebitMinor: string;
  readonly ruleId: string;
  readonly ruleVersion: number;
  readonly snapshot: {
    flatFeeMinor: string;
    percentageBps: string;
    minimumFeeMinor: string;
    maximumFeeMinor: string | null;
    vatBps: string;
    amountBand?: FeeBand;
    productCode: string;
    currency: string;
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The one price of a transfer to another bank, used by the preview the customer confirms and by the
 * transfer itself. It uses the same rule resolver, calculator and VAT treatment as transfers inside
 * MonieNaija, so class fees and fees by amount range work here too.
 */
@Injectable()
export class WalletToBankPricingService {
  constructor(
    private readonly resolver: FeeRuleResolverService,
    private readonly calculator: FeeRuleCalculatorService,
    private readonly accounting: CommercialAccountingService,
    private readonly classes: CustomerClassResolverService,
  ) {}

  /** Null means no approved fee is in force: nothing is charged and nothing is recorded. */
  async price(
    manager: EntityManager,
    input: {
      amountMinor: string;
      currency: string;
      productCode: string;
      payer?: BankTransferPayer | null;
      institutionId?: string | null;
      at?: Date;
    },
  ): Promise<BankTransferPrice | null> {
    const at = input.at ?? new Date();
    const products = await manager.query<Array<{ enabled: boolean; status: string }>>(
      'SELECT enabled, status FROM products WHERE code=$1',
      [input.productCode],
    );
    if (products[0] && (!products[0].enabled || products[0].status !== 'ACTIVE'))
      throw new ConflictException(`Product ${input.productCode} is not active for pricing`);

    const payer = input.payer && UUID.test(input.payer.id) ? input.payer : null;
    const customerClassCode =
      payer?.kind === 'CUSTOMER'
        ? await this.classes.resolveClassCodeInManager(manager, payer.id, at)
        : null;
    const agentClassId =
      payer?.kind === 'AGENT'
        ? ((
            await manager.query<Array<{ id: string | null }>>(
              'SELECT agent_class_id::text AS id FROM agents WHERE id=$1',
              [payer.id],
            )
          )[0]?.id ?? null)
        : null;
    const resolution = await this.resolver.resolveWithManager(manager, {
      productCode: input.productCode,
      currency: input.currency,
      at,
      ...(customerClassCode ? { customerClassCode } : {}),
      ...(agentClassId ? { agentClassId } : {}),
      ...(input.institutionId ? { institutionId: input.institutionId } : {}),
    });
    if (resolution.status === 'NOT_CONFIGURED') return null;

    const decision = this.calculator.compute({
      resolution,
      principalAmountMinor: input.amountMinor,
      currency: input.currency,
    });
    const debit = this.accounting.quoteFeeDebit(decision);
    const rule = resolution.rule!;
    const used = (decision.ruleRefs as Array<Record<string, unknown>>)[0] as {
      flatFeeMinor: string | null;
      percentageBps: number | null;
      amountBand?: FeeBand;
    };
    return {
      feeMinor: debit.feeMinor,
      vatMinor: debit.vatMinor,
      totalDebitMinor: (BigInt(input.amountMinor) + BigInt(debit.debitMinor)).toString(),
      ruleId: rule.ruleId,
      ruleVersion: rule.ruleVersion,
      snapshot: {
        flatFeeMinor: used.flatFeeMinor ?? '0',
        percentageBps: String(used.percentageBps ?? 0),
        minimumFeeMinor: rule.minimumFeeMinor ?? '0',
        maximumFeeMinor: rule.maximumFeeMinor,
        vatBps: String(rule.vatBps ?? 0),
        ...(used.amountBand ? { amountBand: used.amountBand } : {}),
        productCode: input.productCode,
        currency: input.currency,
      },
    };
  }
}
