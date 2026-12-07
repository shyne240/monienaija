import { Injectable, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import { LimitProfileResolverService } from './limit-profile-resolver.service';
import { BANK_TO_WALLET, WALLET_TO_BANK } from '../product-catalog/banking-product-identities';
import {
  fetchApplicableLimitRuleCandidates,
  limitProductKeysFor,
  narrowApplicableLimitRules,
  type ApplicableLimitRuleCandidateRow,
} from './limit-rule-applicability';
import { getWindowForDimension } from './limit-window.util';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * V1-CUSTOMER-08 — read-only projection of the authoritative limit-catalog architecture.
 *
 * Enforcement remains exclusively in LimitEnforcementService.enforceWithManager(). This service
 * only projects the active rules, their current usage/reservations and Lagos reset windows. Rule
 * candidate selection and direction/channel narrowing use the same shared applicability functions
 * as enforcement; this is not a parallel limit engine.
 *
 * Deliberately narrow: only the customer product/direction pairs wired to financial admission are
 * reported. No profile, assignment, rule, priority, channel, audit or ledger identifiers are
 * returned.
 */

export interface CustomerLimitWindowView {
  dimension:
    | 'DAILY_AMOUNT'
    | 'WEEKLY_AMOUNT'
    | 'MONTHLY_AMOUNT'
    | 'YEARLY_AMOUNT'
    | 'DAILY_COUNT'
    | 'WEEKLY_COUNT'
    | 'MONTHLY_COUNT'
    | 'YEARLY_COUNT';
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  kind: 'AMOUNT' | 'COUNT';
  limitMinor: string | null;
  limitCount: number | null;
  usedMinor: string | null;
  usedCount: number | null;
  reservedMinor: string | null;
  reservedCount: number | null;
  remainingMinor: string | null;
  remainingCount: number | null;
  windowResetsAt: string;
}

export interface CustomerLimitProductView {
  product: string;
  direction: 'INCOMING' | 'OUTGOING';
  currency: string;
  configured: boolean;
  perTransactionMinMinor: string | null;
  perTransactionMaxMinor: string | null;
  walletBalanceMaxMinor: string | null;
  /** Active rule dimensions explicitly configured as unlimited (not an absent rule). */
  unlimitedDimensions: string[];
  windows: CustomerLimitWindowView[];
}

export interface CustomerLimitsView {
  customerId: string;
  currency: string;
  asOf: string;
  products: CustomerLimitProductView[];
}

type RuleRow = ApplicableLimitRuleCandidateRow;

/** The only customer product/direction pairs wired to customer-principal financial admission. */
export const CUSTOMER_LIMIT_PRODUCTS: ReadonlyArray<{
  product: string;
  direction: 'INCOMING' | 'OUTGOING';
}> = [
  { product: 'WALLET_TRANSFER', direction: 'OUTGOING' },
  { product: 'CASH_TO_WALLET', direction: 'INCOMING' },
  { product: 'WALLET_TO_CASH', direction: 'OUTGOING' },
  { product: 'CASH_TO_CASH', direction: 'INCOMING' },
  { product: 'CUSTOMER_FUNDING', direction: 'INCOMING' },
  { product: WALLET_TO_BANK.productCode, direction: 'OUTGOING' },
  { product: BANK_TO_WALLET.productCode, direction: 'INCOMING' },
];

@Injectable()
export class CustomerLimitViewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly profileResolver: LimitProfileResolverService,
    @Optional() private readonly customerClassResolver?: CustomerClassResolverService,
  ) {}

  async getMyLimits(
    customerId: string,
    currency = 'NGN',
    now: Date = new Date(),
  ): Promise<CustomerLimitsView> {
    const normalizedCustomerId = customerId.trim();
    const upperCurrency = currency.trim().toUpperCase();
    return this.dataSource.transaction(async (manager) => {
      const resolvedClassCode =
        this.customerClassResolver && UUID_PATTERN.test(normalizedCustomerId)
          ? await this.customerClassResolver.resolveClassCodeInManager(
              manager,
              normalizedCustomerId,
              now,
            )
          : null;
      const resolved = await this.profileResolver.resolve(manager, {
        principalType: 'CUSTOMER',
        principalId: normalizedCustomerId,
        segmentCodes: resolvedClassCode ? [resolvedClassCode] : [],
        now,
      });
      return this.getLimitsForProfileCodesWithManager(
        manager,
        normalizedCustomerId,
        upperCurrency,
        resolved ? [resolved.limitProfileCode] : [],
        now,
      );
    });
  }

  /**
   * Build the customer-safe projection for profiles already resolved by a trusted server caller.
   * Staff reads use this after resolving both the ordinary customer assignment and, when active,
   * the institution-approved KYC-tier profile. No caller-supplied profile code reaches this API.
   */
  async getLimitsForProfileCodesWithManager(
    manager: EntityManager,
    customerId: string,
    currency: string,
    resolvedProfileCodes: readonly string[],
    now: Date,
    additionalProfileCodesByProduct: ReadonlyMap<string, readonly string[]> = new Map(),
  ): Promise<CustomerLimitsView> {
    const upperCurrency = currency.trim().toUpperCase();
    const baseProfileCodes = [
      ...new Set(resolvedProfileCodes.map((code) => code.trim()).filter(Boolean)),
    ];
    const hasAnyProfile =
      baseProfileCodes.length > 0 ||
      [...additionalProfileCodesByProduct.values()].some((codes) =>
        codes.some((code) => code.trim().length > 0),
      );
    if (!hasAnyProfile) {
      return {
        customerId,
        currency: upperCurrency,
        asOf: now.toISOString(),
        products: CUSTOMER_LIMIT_PRODUCTS.map((product) =>
          this.unconfigured(product.product, product.direction, upperCurrency),
        ),
      };
    }

    const candidatesByProduct = new Map<string, RuleRow[]>();
    for (const product of [...new Set(CUSTOMER_LIMIT_PRODUCTS.map((entry) => entry.product))]) {
      const profileCodes = [
        ...new Set([
          ...baseProfileCodes,
          ...(additionalProfileCodesByProduct.get(product) ?? [])
            .map((code) => code.trim())
            .filter(Boolean),
        ]),
      ];
      candidatesByProduct.set(
        product,
        await fetchApplicableLimitRuleCandidates(manager, {
          profileCodes,
          product,
          currency: upperCurrency,
          now,
        }),
      );
    }

    const products: CustomerLimitProductView[] = [];
    for (const entry of CUSTOMER_LIMIT_PRODUCTS) {
      // Customer financial operations have no channel. A channel-bound rule is therefore not
      // applicable, just as it is not applicable in LimitEnforcementService.
      const matching = narrowApplicableLimitRules(candidatesByProduct.get(entry.product) ?? [], {
        direction: entry.direction,
        channel: null,
      });
      if (matching.length === 0) {
        products.push(this.unconfigured(entry.product, entry.direction, upperCurrency));
        continue;
      }
      products.push(
        await this.buildProductView(
          manager,
          entry.product,
          entry.direction,
          upperCurrency,
          matching,
          customerId,
          now,
        ),
      );
    }

    return { customerId, currency: upperCurrency, asOf: now.toISOString(), products };
  }

  private unconfigured(
    product: string,
    direction: 'INCOMING' | 'OUTGOING',
    currency: string,
  ): CustomerLimitProductView {
    return {
      product,
      direction,
      currency,
      configured: false,
      perTransactionMinMinor: null,
      perTransactionMaxMinor: null,
      walletBalanceMaxMinor: null,
      unlimitedDimensions: [],
      windows: [],
    };
  }

  private async buildProductView(
    manager: EntityManager,
    product: string,
    direction: 'INCOMING' | 'OUTGOING',
    currency: string,
    rules: RuleRow[],
    customerId: string,
    now: Date,
  ): Promise<CustomerLimitProductView> {
    let perTransactionMinMinor: bigint | null = null;
    let perTransactionMaxMinor: bigint | null = null;
    let walletBalanceMaxMinor: bigint | null = null;
    const windows: CustomerLimitWindowView[] = [];
    const unlimitedDimensions = new Set<string>();
    const finiteDimensions = new Set<string>();

    for (const rule of rules) {
      const dim = rule.dimension.trim().toUpperCase();
      if (rule.is_unlimited) {
        // WALLET_BALANCE_MAX is not enforced for outbound debits. Do not present it as an active
        // outbound allowance dimension, even if an old/universal rule row exists.
        if (dim !== 'WALLET_BALANCE_MAX' || direction === 'INCOMING') {
          unlimitedDimensions.add(dim);
        }
        continue;
      }

      if (dim === 'MIN_AMOUNT_PER_TX') {
        if (rule.limit_value_minor !== null) {
          finiteDimensions.add(dim);
          const value = BigInt(rule.limit_value_minor);
          perTransactionMinMinor =
            perTransactionMinMinor === null || value > perTransactionMinMinor
              ? value
              : perTransactionMinMinor;
        }
      } else if (dim === 'MAX_AMOUNT_PER_TX') {
        if (rule.limit_value_minor !== null) {
          finiteDimensions.add(dim);
          const value = BigInt(rule.limit_value_minor);
          perTransactionMaxMinor =
            perTransactionMaxMinor === null || value < perTransactionMaxMinor
              ? value
              : perTransactionMaxMinor;
        }
      } else if (dim === 'WALLET_BALANCE_MAX') {
        if (direction === 'INCOMING' && rule.limit_value_minor !== null) {
          finiteDimensions.add(dim);
          const value = BigInt(rule.limit_value_minor);
          walletBalanceMaxMinor =
            walletBalanceMaxMinor === null || value < walletBalanceMaxMinor
              ? value
              : walletBalanceMaxMinor;
        }
      } else {
        const window = getWindowForDimension(now, dim);
        if (!window) continue;
        finiteDimensions.add(dim);
        const isCount = dim.endsWith('_COUNT');
        const usage = await this.lookupUsage(
          manager,
          customerId,
          rule.limit_profile_code,
          product,
          rule.product,
          rule.direction,
          rule.channel,
          dim,
          currency,
          window.windowKey,
        );
        const limitMinor =
          !isCount && rule.limit_value_minor !== null ? BigInt(rule.limit_value_minor) : null;
        const limitCount =
          isCount && rule.limit_value_count !== null ? rule.limit_value_count : null;
        const usedMinor = usage ? BigInt(usage.used_amount_minor) : 0n;
        const reservedMinor = usage ? BigInt(usage.reserved_amount_minor) : 0n;
        const usedCount = usage ? usage.used_count : 0;
        const reservedCount = usage ? usage.reserved_count : 0;
        const remainingMinor =
          limitMinor !== null
            ? this.clampNonNegative(limitMinor - usedMinor - reservedMinor)
            : null;
        const remainingCount =
          limitCount !== null ? Math.max(0, limitCount - usedCount - reservedCount) : null;

        // A product can be constrained by more than one resolved profile. Every profile records
        // its own usage; show the binding rule (lowest remaining capacity) rather than summing
        // duplicate consumption or overstating what is available.
        const existingIndex = windows.findIndex((item) => item.dimension === dim);
        const candidate: CustomerLimitWindowView = {
          dimension: dim as CustomerLimitWindowView['dimension'],
          period: window.windowType,
          kind: isCount ? 'COUNT' : 'AMOUNT',
          limitMinor: limitMinor !== null ? limitMinor.toString() : null,
          limitCount,
          usedMinor: !isCount ? usedMinor.toString() : null,
          usedCount: isCount ? usedCount : null,
          reservedMinor: !isCount ? reservedMinor.toString() : null,
          reservedCount: isCount ? reservedCount : null,
          remainingMinor: remainingMinor !== null ? remainingMinor.toString() : null,
          remainingCount,
          windowResetsAt: window.windowEnd.toISOString(),
        };
        if (existingIndex === -1) {
          windows.push(candidate);
        } else {
          const current = windows[existingIndex]!;
          const currentRemaining = isCount
            ? current.remainingCount
            : current.remainingMinor !== null
              ? BigInt(current.remainingMinor)
              : null;
          const candidateRemaining = isCount
            ? candidate.remainingCount
            : candidate.remainingMinor !== null
              ? BigInt(candidate.remainingMinor)
              : null;
          const candidateIsMoreRestrictive =
            currentRemaining === null ||
            (candidateRemaining !== null && candidateRemaining < currentRemaining);
          if (candidateIsMoreRestrictive) windows[existingIndex] = candidate;
        }
      }
    }

    return {
      product,
      direction,
      currency,
      configured: true,
      perTransactionMinMinor:
        perTransactionMinMinor !== null ? perTransactionMinMinor.toString() : null,
      perTransactionMaxMinor:
        perTransactionMaxMinor !== null ? perTransactionMaxMinor.toString() : null,
      walletBalanceMaxMinor:
        walletBalanceMaxMinor !== null ? walletBalanceMaxMinor.toString() : null,
      unlimitedDimensions: [...unlimitedDimensions].filter(
        (dimension) => !finiteDimensions.has(dimension),
      ),
      windows,
    };
  }

  private clampNonNegative(value: bigint): bigint {
    return value < 0n ? 0n : value;
  }

  private async lookupUsage(
    manager: EntityManager,
    customerId: string,
    profileCode: string,
    routeProduct: string,
    ruleProduct: string,
    ruleDirection: string | null,
    ruleChannel: string | null,
    dimension: string,
    currency: string,
    windowKey: string,
  ): Promise<{
    used_amount_minor: string;
    used_count: number;
    reserved_amount_minor: string;
    reserved_count: number;
  } | null> {
    const rows: Array<{
      used_amount_minor: string;
      used_count: number;
      reserved_amount_minor: string;
      reserved_count: number;
    }> = await manager.query(
      `SELECT COALESCE(SUM(used_amount_minor),0)::text AS used_amount_minor,
                COALESCE(SUM(used_count),0)::int AS used_count,
                COALESCE(SUM(reserved_amount_minor),0)::text AS reserved_amount_minor,
                COALESCE(SUM(reserved_count),0)::int AS reserved_count
           FROM limit_usages
          WHERE principal_type = 'CUSTOMER'
            AND principal_id = $1
            AND limit_profile_code = $2
            AND policy_scope IS NULL
            AND upper(product) = ANY($3::varchar[])
            AND COALESCE(direction, '') = COALESCE($4, '')
            AND COALESCE(channel, '') = COALESCE($5, '')
            AND dimension = $6
            AND currency = $7
            AND window_key = $8`,
      [
        customerId,
        profileCode,
        limitProductKeysFor(routeProduct).filter((key) =>
          limitProductKeysFor(ruleProduct).includes(key),
        ),
        ruleDirection,
        ruleChannel,
        dimension,
        currency,
        windowKey,
      ],
    );
    return rows[0] ?? null;
  }
}
