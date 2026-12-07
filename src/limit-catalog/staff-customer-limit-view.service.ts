import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import { CustomerFinancialEligibilityService } from '../kyc-verification/customer-financial-eligibility.service';
import { InstitutionKycLimitPolicyService } from './institution-kyc-limit-policy.service';
import {
  LimitEnforcementService,
  CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE,
} from './limit-enforcement.service';
import { LimitProfileResolverService } from './limit-profile-resolver.service';
import {
  LIMIT_POLICY_CLOCK,
  systemLimitPolicyClock,
  type LimitPolicyClock,
} from './limit-policy-clock';
import {
  fetchApplicableLimitRuleCandidates,
  narrowApplicableLimitRules,
} from './limit-rule-applicability';
import { CUSTOMER_LIMIT_PRODUCTS, CustomerLimitViewService } from './customer-limit-view.service';
import { getWindowForDimension } from './limit-window.util';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StaffCustomerTierPolicyStatus =
  | 'TIER_POLICY_DISABLED'
  | 'TIER_POLICY_ENFORCED'
  | 'TIER_POLICY_UNRESOLVED'
  | 'CUSTOMER_NOT_ELIGIBLE'
  | 'NO_INSTITUTIONAL_WALLET'
  | 'TIER_POLICY_UNAVAILABLE';

export interface StaffSharedDailyOutboundView {
  status: 'NOT_ENFORCED' | 'ENFORCED' | 'CONFIGURATION_REQUIRED';
  currency: string;
  limitMinor: string | null;
  usedMinor: string | null;
  reservedMinor: string | null;
  remainingMinor: string | null;
  windowResetsAt: string | null;
}

/** Customer limit projection plus staff-only resolution state and the separate shared policy. */
export interface StaffCustomerAllowanceView {
  customerId: string;
  currency: string;
  asOf: string;
  products: Awaited<ReturnType<CustomerLimitViewService['getMyLimits']>>['products'];
  profileResolution: {
    assignmentProfileResolved: boolean;
    tierPolicyStatus: StaffCustomerTierPolicyStatus;
  };
  sharedDailyOutbound: StaffSharedDailyOutboundView;
}

@Injectable()
export class StaffCustomerLimitViewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly profileResolver: LimitProfileResolverService,
    private readonly customerLimitView: CustomerLimitViewService,
    private readonly limitEnforcement: LimitEnforcementService,
    @Optional() private readonly customerClassResolver?: CustomerClassResolverService,
    @Optional() private readonly tierLimitPolicies?: InstitutionKycLimitPolicyService,
    @Optional() private readonly customerEligibility?: CustomerFinancialEligibilityService,
    @Optional() @Inject(LIMIT_POLICY_CLOCK) private readonly policyClock?: LimitPolicyClock,
  ) {}

  async getCustomerAllowance(
    customerId: string,
    currency = 'NGN',
    now?: Date,
  ): Promise<StaffCustomerAllowanceView> {
    const asOf = now ?? (this.policyClock ?? systemLimitPolicyClock).now();
    const normalizedCustomerId = customerId.trim().toLowerCase();
    if (!UUID_PATTERN.test(normalizedCustomerId)) {
      throw new BadRequestException('customerId must be a valid UUID');
    }
    const normalizedCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
      throw new BadRequestException('currency must be a 3-letter code');
    }

    return this.dataSource.transaction(async (manager) => {
      const customerRows = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM customers WHERE id=$1 AND deleted_at IS NULL LIMIT 1`,
        [normalizedCustomerId],
      );
      if (!customerRows[0]) throw new NotFoundException('Customer not found');

      const resolvedClassCode = this.customerClassResolver
        ? await this.customerClassResolver.resolveClassCodeInManager(
            manager,
            normalizedCustomerId,
            asOf,
          )
        : null;
      const assignment = await this.profileResolver.resolve(manager, {
        principalType: 'CUSTOMER',
        principalId: normalizedCustomerId,
        segmentCodes: resolvedClassCode ? [resolvedClassCode] : [],
        now: asOf,
      });
      const assignmentProfileCodes = assignment ? [assignment.limitProfileCode] : [];
      const tierProfileCodesByProduct = new Map<string, string[]>();

      let tierPolicyStatus: StaffCustomerTierPolicyStatus = 'TIER_POLICY_DISABLED';
      if (this.tierLimitPolicies?.enforcementEnabled) {
        if (!this.customerEligibility || !this.tierLimitPolicies) {
          tierPolicyStatus = 'TIER_POLICY_UNAVAILABLE';
        } else {
          const walletRows = await manager.query<Array<{ institution_id: string | null }>>(
            `SELECT institution_id
               FROM wallet_accounts
              WHERE lower(customer_id)=lower($1)
                AND owner_class='CUSTOMER'
                AND currency=$2
                AND status='ACTIVE'
              ORDER BY id
              LIMIT 1`,
            [normalizedCustomerId, normalizedCurrency],
          );
          const institutionId = walletRows[0]?.institution_id;
          if (!institutionId) {
            tierPolicyStatus = 'NO_INSTITUTIONAL_WALLET';
          } else {
            let tier: 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3' | null = null;
            try {
              tier = await this.customerEligibility.require(manager, normalizedCustomerId, {
                lockMode: 'NONE',
              });
            } catch (error) {
              // These are status projections only. Never disclose the underlying KYC evidence,
              // restriction, or provider details through a limit-view response.
              tierPolicyStatus =
                error instanceof ConflictException
                  ? 'CUSTOMER_NOT_ELIGIBLE'
                  : error instanceof HttpException
                    ? 'TIER_POLICY_UNAVAILABLE'
                    : (() => {
                        throw error;
                      })();
            }

            if (tier) {
              let complete = true;
              for (const entry of CUSTOMER_LIMIT_PRODUCTS) {
                try {
                  const effective = await this.tierLimitPolicies.resolveWithManager(manager, {
                    institutionId,
                    product: entry.product,
                    currency: normalizedCurrency,
                    serviceClass: null,
                    tier,
                  });
                  if (effective.mapping.disposition === 'PROFILE') {
                    const profileCode = effective.mapping.profileCode;
                    if (!profileCode) {
                      complete = false;
                      continue;
                    }
                    const candidates = await fetchApplicableLimitRuleCandidates(manager, {
                      profileCodes: [profileCode],
                      product: entry.product,
                      currency: normalizedCurrency,
                      now: asOf,
                    });
                    const applicable = narrowApplicableLimitRules(candidates, {
                      direction: entry.direction,
                      channel: null,
                    });
                    // The admission path requires the tier profile to contribute at least one
                    // rule for each requested operation. Keep the display marked incomplete if
                    // the approved mapping no longer has an applicable row.
                    if (applicable.length === 0) {
                      complete = false;
                    } else {
                      const profiles = tierProfileCodesByProduct.get(entry.product) ?? [];
                      if (!profiles.includes(profileCode)) profiles.push(profileCode);
                      tierProfileCodesByProduct.set(entry.product, profiles);
                    }
                  } else if (!assignment) {
                    // Explicit tier non-applicability still relies on the ordinary assignment
                    // profile in LimitEnforcementService.
                    complete = false;
                  }
                } catch (error) {
                  if (!(error instanceof HttpException)) throw error;
                  complete = false;
                }
              }
              tierPolicyStatus = complete ? 'TIER_POLICY_ENFORCED' : 'TIER_POLICY_UNRESOLVED';
            }
          }
        }
      }

      const limits = await this.customerLimitView.getLimitsForProfileCodesWithManager(
        manager,
        normalizedCustomerId,
        normalizedCurrency,
        assignmentProfileCodes,
        asOf,
        tierProfileCodesByProduct,
      );
      return {
        ...limits,
        profileResolution: {
          assignmentProfileResolved: Boolean(assignment),
          tierPolicyStatus,
        },
        sharedDailyOutbound: await this.sharedDailyOutbound(
          manager,
          normalizedCustomerId,
          normalizedCurrency,
          asOf,
        ),
      };
    });
  }

  private async sharedDailyOutbound(
    manager: EntityManager,
    customerId: string,
    currency: string,
    now: Date,
  ): Promise<StaffSharedDailyOutboundView> {
    const base: StaffSharedDailyOutboundView = {
      status: 'NOT_ENFORCED',
      currency,
      limitMinor: null,
      usedMinor: null,
      reservedMinor: null,
      remainingMinor: null,
      windowResetsAt: null,
    };
    if (!this.limitEnforcement.isSharedCustomerDailyOutboundRequired()) return base;

    const limitMinor = this.limitEnforcement.getSharedCustomerDailyOutboundLimitMinor();
    if (!limitMinor) return { ...base, status: 'CONFIGURATION_REQUIRED' };

    const window = getWindowForDimension(now, 'DAILY_AMOUNT');
    if (!window) return { ...base, status: 'CONFIGURATION_REQUIRED' };
    const rows = await manager.query<
      Array<{
        used_amount_minor: string;
        reserved_amount_minor: string;
      }>
    >(
      `SELECT COALESCE(SUM(used_amount_minor),0)::text AS used_amount_minor,
              COALESCE(SUM(reserved_amount_minor),0)::text AS reserved_amount_minor
         FROM limit_usages
        WHERE principal_type='CUSTOMER'
          AND principal_id=$1
          AND policy_scope=$2
          AND limit_profile_code='CUSTOMER_SHARED_OUTBOUND'
          AND product='CUSTOMER_SHARED_OUTBOUND'
          AND direction='OUTGOING'
          AND channel IS NULL
          AND dimension='DAILY_AMOUNT'
          AND currency=$3
          AND window_key=$4`,
      [customerId, CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE, currency, window.windowKey],
    );
    const usedMinor = BigInt(rows[0]?.used_amount_minor ?? '0');
    const reservedMinor = BigInt(rows[0]?.reserved_amount_minor ?? '0');
    const limit = BigInt(limitMinor);
    const remaining = limit - usedMinor - reservedMinor;
    return {
      status: 'ENFORCED',
      currency,
      limitMinor,
      usedMinor: usedMinor.toString(),
      reservedMinor: reservedMinor.toString(),
      remainingMinor: (remaining < 0n ? 0n : remaining).toString(),
      windowResetsAt: window.windowEnd.toISOString(),
    };
  }
}
