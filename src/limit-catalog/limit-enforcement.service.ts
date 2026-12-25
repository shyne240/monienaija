import { readSecuritySettings } from '../security-settings/security-settings';
import { createHash } from 'node:crypto';

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';

import type { Environment } from '../config/environment';
import { CustomerClassResolverService } from '../customer-class/customer-class-resolver.service';
import { CustomerFinancialEligibilityService } from '../kyc-verification/customer-financial-eligibility.service';
import { InstitutionKycLimitPolicyService } from './institution-kyc-limit-policy.service';
import { LimitFailureCode, dimensionToFailureCode } from './limit-error.codes';
import { LimitProfileResolverService } from './limit-profile-resolver.service';
import {
  fetchApplicableLimitRuleCandidates,
  narrowApplicableLimitRules,
} from './limit-rule-applicability';
import { LimitUsageService } from './limit-usage.service';
import { getWindowForDimension } from './limit-window.util';
import {
  LIMIT_POLICY_CLOCK,
  systemLimitPolicyClock,
  type LimitPolicyClock,
} from './limit-policy-clock';

function toUpper(v?: string | null): string | null {
  return v ? v.trim().toUpperCase() : null;
}

export interface EnforceInput {
  principalType: string; // CUSTOMER | AGENT
  principalId: string;
  agentClassId?: string | null;
  segmentCodes?: string[];
  product: string;
  currency: string; // NGN
  direction: string; // INCOMING | OUTGOING | BOTH
  channel?: string | null;
  amountMinor: string; // bigint string
  idempotencyKey: string;
  requestHash: string;
  correlationId?: string | null;
  now?: Date;
  // wallet for WALLET_BALANCE_MAX: if provided, we can check balance; otherwise skip that dimension
  // If not provided but dimension requires, we fetch wallet inside manager
  walletLedgerAccountId?: string | null; // for WALLET_BALANCE_MAX check
  principalWalletCustomerId?: string; // customerId for wallet lookup if ledgerAccountId not provided
  /**
   * Pin the resolved limit profile and rules as immutable evidence of what governed this admission
   * (commercial-accounting snapshot). Evidence only: it does not change admission behaviour — a
   * missing assignment/profile/rule still follows the legacy advisory contract. Use
   * `requireApplicableLimit` (agent money movement) or `strictConfiguredRules` /
   * an enforced `requireKycTierPolicy` to fail closed.
   */
  requireConfiguration?: boolean;

  /**
   * Fail closed when no active limit profile resolves, or when the resolved profile has no rule
   * applicable to this product/direction/channel/currency.
   *
   * Set by the agent money-movement boundaries where an agent moves customer value (Cash→Wallet,
   * Wallet→Cash, Cash→Cash initiation, Cash→Cash claim, wallet transfer, external bank transfer).
   * Failure is `LIMIT_PROFILE_MISSING` (HTTP 503) raised before any journal, reservation or usage
   * row is written, so a blocked admission has no financial effect.
   *
   * Deliberately not implied by `principalType: 'AGENT'`: staff-governed float funding/defunding
   * must remain possible for an agent whose class is not configured yet, and customer admission
   * must not be tightened as a side effect.
   *
   * An explicitly unlimited configuration (a resolved rule that is deliberately unlimited, where
   * the rule model supports it) satisfies this flag: the check is "an applicable rule resolved",
   * not "a numeric threshold exists". Note that a *disabled* profile does not resolve, so it is
   * treated as missing configuration rather than as an approved unlimited grant.
   */
  requireApplicableLimit?: boolean;
  /** Explicitly require a resolved active profile and an applicable rule, independent of tier
   * rollout. For new admissions that cannot safely use the legacy advisory contract. */
  strictConfiguredRules?: boolean;
  /**
   * Institution-scoped tier-bound admission. Supplying it *selects* the authoritative tier path:
   * trusted financial eligibility, an approved institution tier mapping that binds this exact
   * product/currency/service-class key, and applicable rules for the direction.
   *
   * Behaviour is deliberately asymmetric so that a committed rollout preserves existing
   * obligations:
   *  - `KYC_TIER_LIMIT_ENFORCEMENT_ENABLED=true`  → fail closed on every missing prerequisite.
   *  - flag unset/false, non-production profile    → the tier path is inactive and the legacy
   *    assignment/permissive contract applies, so already-committed settlement, reversal,
   *    compensation, claim and recovery flows keep working.
   *  - flag unset/false, production profile        → fail closed. Production never downgrades to
   *    the legacy permissive contract (see `resolveTierEnforcement`).
   */
  requireKycTierPolicy?: boolean;
  institutionId?: string | null;
  /** Exact service-class key. Null means the explicitly configured unclassified-service key. */
  serviceClass?: string | null;
}

export const CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE = 'CUSTOMER_DAILY_OUTBOUND_V1';

export interface SharedCustomerDailyOutboundInput {
  principalId: string;
  product: 'WALLET_TRANSFER' | 'WALLET_TO_CASH';
  currency: string;
  /** Gross customer-wallet debit: principal plus any customer-borne fee and tax. */
  grossDebitMinor: string;
  idempotencyKey: string;
  requestHash: string;
  correlationId?: string | null;
}

export interface LimitRuleEvidence {
  ruleId: string;
  profileCode?: string;
  dimension: string;
  limitValueMinor: string | null;
  limitValueCount: number | null;
}

export interface EnforceResult {
  allowed: boolean;
  limitProfileCode: string | null;
  evaluatedDimensions: string[];
  reserved?: { kind: 'NEW' | 'REPLAY' };
  /**
   * V1-COMMERCIAL-DECISION-02 (additive): evidence of the rules THIS enforcement actually
   * evaluated — exposed so flows can record the authoritative limit decision in the Commercial
   * Decision Snapshot without re-evaluating limits. No behavior change.
   */
  assignmentId?: string | null;
  ruleRefs?: LimitRuleEvidence[];
  reservationIds?: string[];
  usageIds?: string[];
  tierPolicyVersion?: number;
  customerKycTier?: 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3';
}

const PRINCIPAL_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How a single admission treats missing limit/tier configuration. */
export type TierEnforcementMode = 'ENFORCED' | 'LEGACY_UNENFORCED';

@Injectable()
export class LimitEnforcementService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly profileResolver: LimitProfileResolverService,
    private readonly usageService: LimitUsageService,
    @Optional() private readonly tierLimitPolicies?: InstitutionKycLimitPolicyService,
    @Optional() private readonly customerEligibility?: CustomerFinancialEligibilityService,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService<Environment, true>,
    @Optional() private readonly customerClassResolver?: CustomerClassResolverService,
    @Optional() @Inject(LIMIT_POLICY_CLOCK) private readonly policyClock?: LimitPolicyClock,
  ) {
    this.profile = this.config?.get('NODE_ENV', { infer: true }) ?? process.env.NODE_ENV;
  }

  private readonly profile: string | undefined;

  /** Separate, off-by-default gate; it does not change existing product/tier limit requirements. */
  isSharedCustomerDailyOutboundRequired(): boolean {
    const configured = this.config?.get('CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED', { infer: true });
    return configured ?? process.env.CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED === 'true';
  }

  /** Read the separately configured shared cap for a read-only staff projection. */
  getSharedCustomerDailyOutboundLimitMinor(): string | null {
    const raw =
      this.config?.get('CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR', { infer: true }) ??
      process.env.CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR;
    if (!raw || !/^[1-9][0-9]{0,18}$/.test(raw)) return null;
    const value = BigInt(raw);
    return value <= 9_223_372_036_854_775_807n ? value.toString() : null;
  }

  /**
   * Reserve gross outbound debit under a stable customer/currency/policy/Lagos-day identity.
   * The caller commits or releases the returned reservation key through the ordinary limit
   * reservation lifecycle. `product` is written only to the reservation for route provenance.
   */
  async reserveCustomerDailyOutboundWithManager(
    manager: EntityManager,
    input: SharedCustomerDailyOutboundInput,
  ): Promise<{
    kind: 'NEW' | 'REPLAY';
    reservationKey: string;
    reservationId: string;
    usageId: string;
    windowKey: string;
    amountMinor: string;
  } | null> {
    if (!this.isSharedCustomerDailyOutboundRequired()) return null;
    const cap =
      this.config?.get('CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR', { infer: true }) ??
      process.env.CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR;
    if (!cap || !/^[1-9][0-9]{0,18}$/.test(cap) || BigInt(cap) > 9_223_372_036_854_775_807n) {
      throw this.configurationException(
        'CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR must be configured as a positive PostgreSQL BIGINT before enabling the shared daily allowance',
      );
    }
    const policyClock = this.policyClock ?? systemLimitPolicyClock;
    const reservationKey = `shared-daily-outbound:${createHash('sha256')
      .update(
        `${CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE}:${input.principalId}:${input.product}:${input.currency.trim().toUpperCase()}:${input.idempotencyKey}`,
      )
      .digest('hex')}`;
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          policyScope: CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE,
          requestHash: input.requestHash,
          principalId: input.principalId,
          product: input.product,
          currency: input.currency.trim().toUpperCase(),
          grossDebitMinor: input.grossDebitMinor,
        }),
      )
      .digest('hex');
    const result = await this.usageService.reservePolicyAmountWithManager(manager, {
      principalType: 'CUSTOMER',
      principalId: input.principalId,
      policyScope: CUSTOMER_DAILY_OUTBOUND_POLICY_SCOPE,
      product: input.product,
      currency: input.currency,
      amountMinor: input.grossDebitMinor,
      limitMinor: cap,
      idempotencyKey: reservationKey,
      requestHash,
      correlationId: input.correlationId ?? null,
      now: policyClock.now(),
    });
    return {
      kind: result.kind,
      reservationKey,
      reservationId: result.reservation.id,
      usageId: result.usage.id,
      windowKey: result.windowKey,
      amountMinor: input.grossDebitMinor,
    };
  }

  /**
   * Decide whether tier-bound admission is actually in force for this call.
   *
   * This is the single place that separates the three states, so no caller can accidentally
   * degrade production to the permissive legacy contract:
   *
   *  - `requireKycTierPolicy` not requested            → `LEGACY_UNENFORCED` (nothing to enforce).
   *  - activation flag on                              → `ENFORCED`.
   *  - activation flag off, non-production profile     → `LEGACY_UNENFORCED`, but *reported* so the
   *    caller and the commercial snapshot can see that no tier bound applied.
   *  - activation flag off, production profile         → throws. Production must never interpret a
   *    missing activation as "tier limits not applicable".
   *
   * A missing policy service is never silently downgraded: absent dependency + requested tier
   * enforcement is a configuration failure in every profile.
   */
  private resolveTierEnforcement(input: EnforceInput): TierEnforcementMode {
    if (!input.requireKycTierPolicy) return 'LEGACY_UNENFORCED';
    if (!this.customerEligibility || !this.tierLimitPolicies) {
      throw this.configurationException(
        'Trusted customer eligibility or tier policy is unavailable',
      );
    }
    if (this.tierLimitPolicies.enforcementEnabled) return 'ENFORCED';
    if (this.profile === 'production') {
      throw this.configurationException(
        'Institutional KYC tier-limit enforcement must be enabled in production',
      );
    }
    return 'LEGACY_UNENFORCED';
  }

  /**
   * CBN's rule for new accounts: a small total only, in the first 24 hours. Off until switched on in
   * Security settings. Money that came back (a failed transfer) does not count.
   */
  private async requireFirstDayCap(
    manager: EntityManager,
    customerId: string,
    walletLedgerAccountId: string | null | undefined,
    amount: bigint,
    now: Date,
  ): Promise<void> {
    const settings = await readSecuritySettings(this.dataSource);
    if (!settings.firstDayCapEnabled || !walletLedgerAccountId) return;
    const [row] = await manager.query<Array<{ sent: string }>>(
      `SELECT COALESCE((
          SELECT SUM(l.amount_minor) FROM ledger_lines l JOIN ledger_journals j ON j.id=l.journal_id
           WHERE l.ledger_account_id=$2::uuid AND l.direction='DEBIT'
             AND j.reversal_of_journal_id IS NULL
             AND j.metadata->>'accountingPurpose' IS NULL
             AND NOT EXISTS (SELECT 1 FROM ledger_journals r WHERE r.reversal_of_journal_id=j.id)
        ), 0)::text AS sent
         FROM customers c WHERE c.id=$1::uuid AND c.created_at > $3::timestamptz - interval '24 hours'`,
      [customerId, walletLedgerAccountId, now],
    );
    if (!row) return;
    if (BigInt(row.sent) + amount > BigInt(settings.firstDayCapMinor))
      throw this.limitException(
        LimitFailureCode.LIMIT_FIRST_DAY_EXCEEDED,
        `A new account can send up to ₦${(Number(settings.firstDayCapMinor) / 100).toLocaleString('en-NG')} in the first 24 hours`,
      );
  }

  /**
   * Enforce limits inside an existing SERIALIZABLE manager transaction.
   * Steps:
   * 1) Resolve profile (GLOBAL/SEGMENT/AGENT_CLASS/CUSTOMER/AGENT with precedence/effective)
   * 2) Fetch active rules for product/currency/direction/channel/effective
   * 3) Evaluate ALL dimensions:
   *    - MIN_AMOUNT_PER_TX / MAX_AMOUNT_PER_TX vs amountMinor (no DB)
   *    - WALLET_BALANCE_MAX vs ledger balance + amount (if credit) — authoritative, not window
   *    - DAILY/WEEKLY/MONTHLY/YEARLY amount+count via reserveBatchWithManager (checks used+reserved+delta > limit then increments reserved FOR UPDATE)
   * 4) Reserve windowed usages via LimitUsageService.reserveBatchWithManager inside same manager (atomic with ledger)
   * Admission strictness is explicit, never inferred: legacy/advisory callers retain their
   * historical permissive behavior; `requireApplicableLimit` (agent money movement),
   * `strictConfiguredRules` and an enforced `requireKycTierPolicy` reject missing assignments,
   * mappings, profiles and applicable rules. No thresholds are invented.
   */
  async enforceWithManager(manager: EntityManager, input: EnforceInput): Promise<EnforceResult> {
    const now = input.now ?? new Date();
    const amountMinor = input.amountMinor.trim();
    if (!/^\d+$/.test(amountMinor))
      throw new BadRequestException('amountMinor must be numeric string');
    const amount = BigInt(amountMinor);
    const currency = input.currency.trim().toUpperCase();
    const product = input.product.trim().toUpperCase();
    const direction = input.direction.trim().toUpperCase();
    const channel = toUpper(input.channel);
    const principalType = input.principalType.trim().toUpperCase();
    const principalId = input.principalId.trim();

    if (principalType === 'CUSTOMER' && direction === 'OUTGOING')
      await this.requireFirstDayCap(manager, principalId, input.walletLedgerAccountId, amount, now);

    // Tier-bound operations derive the level from the trusted financial-eligibility gate inside
    // this same transaction. A caller-supplied `customers.kyc_level` or a synthetic fixture is
    // never accepted as admission evidence. `tierEnforcement` decides whether the authoritative
    // tier path is actually in force for this admission (see `resolveTierEnforcement`).
    const tierEnforcement = this.resolveTierEnforcement(input);
    let tierPolicyVersion: number | undefined;
    let customerKycTier: 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3' | undefined;
    let tierProfileCode: string | null = null;
    let explicitTierNonApplicability = false;
    if (tierEnforcement === 'ENFORCED') {
      if (principalType !== 'CUSTOMER' || !input.institutionId) {
        throw this.configurationException(
          'Institution and customer are required for tier-bound admission',
        );
      }
      customerKycTier = await this.customerEligibility!.require(manager, principalId, {
        lockMode: 'SHARE',
      });
      const tierResolution = await this.tierLimitPolicies!.resolveWithManager(manager, {
        institutionId: input.institutionId,
        product,
        currency,
        serviceClass: input.serviceClass ?? null,
        tier: customerKycTier,
      });
      tierPolicyVersion = tierResolution.policyVersion;
      if (tierResolution.mapping.disposition === 'PROFILE') {
        tierProfileCode = tierResolution.mapping.profileCode;
      } else {
        explicitTierNonApplicability = true;
      }
    }

    // Preserve existing assignment-based product/agent profiles in addition to the approved
    // tier profile. All applicable rules are conjunctive; the policy profile never silently
    // replaces an existing product or agent control.
    const resolvedClassCode =
      principalType === 'CUSTOMER' &&
      this.customerClassResolver &&
      PRINCIPAL_UUID_PATTERN.test(principalId)
        ? await this.customerClassResolver.resolveClassCodeInManager(manager, principalId, now)
        : null;
    const segmentCodes = [
      ...new Set([
        ...(input.segmentCodes ?? []),
        ...(resolvedClassCode ? [resolvedClassCode] : []),
      ]),
    ];
    const resolved = await this.profileResolver.resolve(manager, {
      principalType,
      principalId,
      agentClassId: input.agentClassId ?? null,
      segmentCodes,
      now,
    });
    const profileCodes = [
      ...new Set([
        ...(resolved ? [resolved.limitProfileCode] : []),
        ...(tierProfileCode ? [tierProfileCode] : []),
      ]),
    ];
    // Existing customer flows retain the advisory behavior until the tier rollout is active. New
    // flows can explicitly require configured rules without changing that rollout or old
    // obligations.
    //
    // Existing money movements also record `requireConfiguration` as immutable evidence of the
    // configuration that governed them, and some of those admissions are agent money movements
    // where the agent moves customer value. `requireApplicableLimit` is the explicit,
    // lane-independent switch for those boundaries: without it the two "nothing resolved" paths
    // below returned `allowed: true`, so an Agent Class with no profile — or a profile with no rule
    // for this product/direction — silently moved without limit. It is opt-in per call site rather
    // than implied by the principal type so that staff-governed float funding/defunding keeps
    // working for agents whose class is not configured yet (an agent must be fundable before it can
    // transact), and so customer admission is never tightened as a side effect of an agent fix.
    const configurationRequired =
      tierEnforcement === 'ENFORCED' ||
      input.strictConfiguredRules === true ||
      input.requireApplicableLimit === true;
    if (profileCodes.length === 0 && configurationRequired) {
      throw this.configurationException(
        explicitTierNonApplicability
          ? 'Explicit tier non-applicability still requires the product limit profile'
          : input.requireApplicableLimit === true
            ? `No limit profile is assigned for ${product} (${direction}); an operator must configure a limit for this Agent's class before the transaction can proceed`
            : 'No active limit profile is assigned for this financial operation',
      );
    }
    if (profileCodes.length === 0) {
      return { allowed: true, limitProfileCode: null, evaluatedDimensions: [] };
    }
    const profileCode = tierProfileCode ?? resolved?.limitProfileCode ?? profileCodes[0]!;

    // Fetch all active rules for the configured assignment and the institution-approved tier
    // profile. Filtering direction/channel below is exact; an empty match is not treated as
    // unlimited when an authoritative financial path asked for strict configuration.
    // Selection lives in limit-rule-applicability.ts so the effective-configuration preview
    // selects exactly these rules. Selection only: no evaluation, reservation or balance read.
    const ruleRows = await fetchApplicableLimitRuleCandidates(manager, {
      profileCodes,
      product,
      currency,
      now,
    });

    // Direction/channel narrowing (null/BOTH direction and null channel mean "any").
    const applicable = narrowApplicableLimitRules(ruleRows, { direction, channel });

    if (
      tierProfileCode &&
      !applicable.some((rule) => rule.limit_profile_code === tierProfileCode)
    ) {
      throw this.configurationException(
        'The approved tier profile has no rule for this transaction direction or class of service',
      );
    }
    if (applicable.length === 0) {
      if (configurationRequired) {
        throw this.configurationException(
          input.requireApplicableLimit === true
            ? `No applicable limit rule is configured for ${product} (${direction}); an operator must configure a limit for this Agent's class before the transaction can proceed`
            : 'No applicable financial limit rules are configured for this operation',
        );
      }
      return {
        allowed: true,
        limitProfileCode: profileCode,
        evaluatedDimensions: [],
        assignmentId: resolved?.assignmentId ?? null,
        ruleRefs: [],
        ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
        ...(customerKycTier ? { customerKycTier } : {}),
      };
    }

    // V1-COMMERCIAL-DECISION-02: evidence of the rules this enforcement evaluates (additive).
    const ruleRefs: LimitRuleEvidence[] = applicable.map((r) => ({
      ruleId: r.id,
      profileCode: r.limit_profile_code,
      dimension: r.dimension.trim().toUpperCase(),
      limitValueMinor: r.limit_value_minor,
      limitValueCount: r.limit_value_count,
    }));

    const evaluatedDimensions: string[] = [];

    // 3a) Non-windowed immediate checks: MIN/MAX
    for (const rule of applicable) {
      const dim = rule.dimension.trim().toUpperCase();
      evaluatedDimensions.push(dim);
      if (dim === 'MIN_AMOUNT_PER_TX') {
        const limit = rule.limit_value_minor ? BigInt(rule.limit_value_minor) : null;
        if (limit !== null && amount < limit) {
          throw this.limitException(
            LimitFailureCode.LIMIT_MIN_AMOUNT_NOT_MET,
            `Amount ${amountMinor} below minimum ${limit.toString()} for ${product}`,
          );
        }
      } else if (dim === 'MAX_AMOUNT_PER_TX') {
        const limit = rule.limit_value_minor ? BigInt(rule.limit_value_minor) : null;
        if (limit !== null && amount > limit) {
          throw this.limitException(
            LimitFailureCode.LIMIT_MAX_AMOUNT_EXCEEDED,
            `Amount ${amountMinor} exceeds maximum ${limit.toString()} for ${product}`,
          );
        }
      }
    }

    // 3b) WALLET_BALANCE_MAX — authoritative wallet balance, not window — only for INCOMING (credit) flows; OUTGOING reduces balance so not enforced
    const walletMaxRules = applicable.filter(
      (r) => r.dimension.trim().toUpperCase() === 'WALLET_BALANCE_MAX',
    );
    for (const rule of walletMaxRules) {
      if (direction === 'OUTGOING') continue;
      const limitStr = rule.limit_value_minor;
      if (!limitStr) continue;
      const limit = BigInt(limitStr);
      // Only enforce if transaction will increase principal's wallet (INCOMING) or if current balance already over limit
      // Determine wallet balance
      let ledgerAccountId: string | null = input.walletLedgerAccountId ?? null;
      if (!ledgerAccountId) {
        // Try to find wallet by principal
        // principalWalletCustomerId may be same as principalId for customers/agents (WalletAccount.customerId = principalId)
        const walletCustomerId = input.principalWalletCustomerId ?? principalId;
        const walletRows: Array<{ ledger_account_id: string; status: string }> =
          await manager.query(
            `SELECT ledger_account_id, status FROM wallet_accounts WHERE customer_id = $1 AND currency = $2 LIMIT 1`,
            [walletCustomerId, currency],
          );
        if (walletRows[0]) ledgerAccountId = walletRows[0].ledger_account_id;
      }
      if (!ledgerAccountId) {
        // No wallet yet — projected balance is amount (new wallet will have amount)
        if (direction === 'INCOMING' && amount > limit) {
          throw this.limitException(
            LimitFailureCode.LIMIT_WALLET_BALANCE_EXCEEDED,
            `Projected wallet balance ${amountMinor} exceeds maximum ${limit.toString()}`,
          );
        }
        continue;
      }
      // Fetch ledger balance with manager (handles SERIALIZABLE)
      // Need LedgerAccount to know normalBalance; fetch it
      const ledgerAccRows: Array<{ id: string; normal_balance: string; currency: string }> =
        await manager.query(
          `SELECT id, normal_balance, currency FROM ledger_accounts WHERE id = $1 LIMIT 1`,
          [ledgerAccountId],
        );
      const ledgerAcc = ledgerAccRows[0];
      if (!ledgerAcc) continue;
      // Calculate balance: sum lines with direction vs normalBalance
      // Reuse ledger calculation logic via direct query
      const balanceRows: Array<{ direction: string; amount_minor: string }> = await manager.query(
        `SELECT direction, amount_minor::text AS amount_minor FROM ledger_lines WHERE ledger_account_id = $1`,
        [ledgerAccountId],
      );
      let balance = 0n;
      for (const row of balanceRows) {
        const amt = BigInt(row.amount_minor);
        // Simplify: if normal is CREDIT, CREDIT adds, DEBIT subtracts
        // Normal CREDIT means liability (wallet), so CREDIT increases balance
        const isCredit = row.direction === 'CREDIT';
        const normalIsCredit = ledgerAcc.normal_balance === 'CREDIT';
        const adds = isCredit === normalIsCredit;
        balance = balance + (adds ? amt : -amt);
      }
      // Projected balance after this transaction
      // For INCOMING to principal, balance increases by amount; for OUTGOING, decreases but we check current over limit
      let projected = balance;
      if (direction === 'INCOMING') projected = balance + amount;
      // For BOTH treat as increase (conservative)
      else if (direction === 'BOTH') projected = balance + amount;

      if (projected > limit) {
        throw this.limitException(
          LimitFailureCode.LIMIT_WALLET_BALANCE_EXCEEDED,
          `Wallet balance ${balance.toString()} + ${amountMinor} would exceed maximum ${limit.toString()}`,
        );
      }
      // Also if current already over limit, block even outgoing? For OUTGOING, projected = balance (or balance - amount which is lower), so not over.
      // But if balance already > limit and direction OUTGOING, we allow spending to reduce.
      // We already handled INCOMING projected; for OUTGOING we could check current > limit → allow? But spec says fail if wallet balance exceeded,
      // so if current already over max and outgoing will reduce, should we still block? We'll allow outgoing to reduce, only block incoming.
      // So no throw for outgoing current over.
    }

    // 3c) Windowed dimensions DAILY/WEEKLY/MONTHLY/YEARLY amount+count — must be evaluated simultaneously via reservation
    const windowed = applicable.filter((r) => {
      const d = r.dimension.trim().toUpperCase();
      return [
        'DAILY_AMOUNT',
        'WEEKLY_AMOUNT',
        'MONTHLY_AMOUNT',
        'YEARLY_AMOUNT',
        'DAILY_COUNT',
        'WEEKLY_COUNT',
        'MONTHLY_COUNT',
        'YEARLY_COUNT',
      ].includes(d);
    });

    if (windowed.length === 0) {
      return {
        allowed: true,
        limitProfileCode: profileCode,
        evaluatedDimensions,
        assignmentId: resolved?.assignmentId ?? null,
        ruleRefs,
        ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
        ...(customerKycTier ? { customerKycTier } : {}),
      };
    }

    // Prepare reservations with limit enforcement: we will check used+reserved+delta > limit before increment inside same manager loop
    // Instead of using usageService directly for increment without check, we implement check here with FOR UPDATE then reserve
    // But we can delegate to usageService.reserveBatchWithManager that now supports limit checks if we pass limit values?
    // Current usageService.reserveBatchWithManager does NOT enforce limit values — it just increments.
    // So we need to enforce here by querying usages FOR UPDATE and validating before increment.
    // We'll do explicit loop inside this manager, using the same pattern as usageService but with limit validation.
    // To keep idempotency, we still use usageService's idempotency reserve + reservation row creation, but we add validation.
    // Simplest: Query usages FOR UPDATE, validate, then call reserveBatchWithManager? That would double lock.
    // Better: Do validation and reservation in one pass here, creating reservations directly, without calling usageService.
    // However, we need idempotency handling: use IdempotencyService if available.
    // We'll instead implement reservation loop here including idempotency, but reuse logic from usageService for creation.
    // For maintainability, we will call usageService.reserveBatchWithManager after pre-validating via a separate query that locks? But that would be two locks.
    // Simpler to implement full reservation including validation inline, using manager, and avoid calling usageService.

    // Validate that we have idempotencyKey/requestHash
    if (!input.idempotencyKey || !input.requestHash) {
      throw new BadRequestException(
        'idempotencyKey and requestHash required for limit enforcement',
      );
    }

    // Try to implement windowed enforcement atomically with idempotency check + usage lock + limit check + increment
    // We will replicate idempotency guard inside same manager to avoid double transaction.
    // Use dataSource's IdempotencyService if available via usageService? But we don't have direct access to IdempotencyService here.
    // We can achieve idempotency via limit_reservations unique idempotencyKey+window, but better to use IdempotencyService if present.
    // We'll attempt to fetch IdempotencyService via usageService's private; instead we can query idempotency_records directly.

    // For now, handle replay by checking existing limit_reservations for this idempotencyKey
    const existingReservations: Array<{ id: string; request_hash: string }> = await manager.query(
      `SELECT id, request_hash FROM limit_reservations WHERE idempotency_key = $1 LIMIT 1`,
      [input.idempotencyKey],
    );
    if (existingReservations.length > 0) {
      if (existingReservations[0]!.request_hash !== input.requestHash) {
        throw new BadRequestException('Idempotency key already used for different request');
      }
      // Replay — treat as allowed without double increment; caller will handle idempotent replay via outer financial idempotency
      {
        const replayEvidence = await this.replayEvidence(manager, input.idempotencyKey);
        return {
          allowed: true,
          limitProfileCode: profileCode,
          evaluatedDimensions,
          reserved: { kind: 'REPLAY' },
          assignmentId: resolved?.assignmentId ?? null,
          ruleRefs,
          ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
          ...(customerKycTier ? { customerKycTier } : {}),
          ...replayEvidence,
        };
      }
    }

    // Also check idempotency_records for scope limit:usage:reserve if exists
    // To mimic usageService behavior, check that table
    const idemRows: Array<{ id: string; request_hash: string; status: string }> =
      await manager.query(
        `SELECT id, request_hash, status FROM idempotency_records WHERE scope = 'limit:usage:reserve' AND idempotency_key = $1 LIMIT 1`,
        [input.idempotencyKey],
      );
    let idemId: string | null = null;
    if (idemRows.length > 0) {
      const row = idemRows[0]!;
      if (row.request_hash !== input.requestHash) {
        throw new BadRequestException('Idempotency key already used for different request');
      }
      if (row.status === 'COMPLETED') {
        // Already completed — replay
        {
          const replayEvidence = await this.replayEvidence(manager, input.idempotencyKey);
          return {
            allowed: true,
            limitProfileCode: profileCode,
            evaluatedDimensions,
            reserved: { kind: 'REPLAY' },
            assignmentId: resolved?.assignmentId ?? null,
            ruleRefs,
            ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
            ...(customerKycTier ? { customerKycTier } : {}),
            ...replayEvidence,
          };
        }
      }
      if (row.status === 'IN_PROGRESS') {
        // Another financial transaction owns the matching idempotency reservation.
        {
          const replayEvidence = await this.replayEvidence(manager, input.idempotencyKey);
          return {
            allowed: true,
            limitProfileCode: profileCode,
            evaluatedDimensions,
            reserved: { kind: 'REPLAY' },
            assignmentId: resolved?.assignmentId ?? null,
            ruleRefs,
            ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
            ...(customerKycTier ? { customerKycTier } : {}),
            ...replayEvidence,
          };
        }
      }
      idemId = row.id;
    } else {
      // Insert IN_PROGRESS
      const inserted: Array<{ id: string }> = await manager.query(
        `INSERT INTO idempotency_records (id, scope, idempotency_key, request_hash, status, hit_count, last_seen_at, expires_at, created_at, updated_at)
         VALUES (gen_random_uuid(), 'limit:usage:reserve', $1, $2, 'IN_PROGRESS', 0, NOW(), NOW() + interval '86400 seconds', NOW(), NOW())
         ON CONFLICT (scope, idempotency_key) DO NOTHING
         RETURNING id`,
        [input.idempotencyKey, input.requestHash],
      );
      if (inserted[0]?.id) idemId = inserted[0].id;
      else {
        const fetched: Array<{ id: string }> = await manager.query(
          `SELECT id FROM idempotency_records WHERE scope='limit:usage:reserve' AND idempotency_key=$1 LIMIT 1`,
          [input.idempotencyKey],
        );
        idemId = fetched[0]?.id ?? null;
      }
    }

    // For each windowed rule, ensure usage row exists, lock, validate, then increment reserved
    const reservations: Array<{
      dimension: string;
      product: string;
      currency: string;
      windowKey: string;
      amountMinor: string | null;
      count: number | null;
      ruleId: string;
    }> = [];
    const usageIds: string[] = [];
    const newReservationIds: string[] = [];

    for (const rule of windowed) {
      if ((rule as unknown as { is_unlimited?: boolean }).is_unlimited) continue;
      const dim = rule.dimension.trim().toUpperCase();
      const productForRule = rule.product.trim().toUpperCase();
      const currencyForRule = rule.currency.trim().toUpperCase();
      const dirForUsage = rule.direction ? rule.direction.trim().toUpperCase() : null;
      const channelForUsage = rule.channel ? rule.channel.trim().toUpperCase() : null;
      const window = getWindowForDimension(now, dim);
      if (!window) throw new BadRequestException(`No window for dimension ${dim}`);

      const isAmt = dim.endsWith('_AMOUNT');
      const deltaAmt = isAmt ? amountMinor : null;
      const deltaCnt = !isAmt ? 1 : null;

      // Ensure usage row exists
      await manager.query(
        `INSERT INTO limit_usages (id, principal_type, principal_id, limit_profile_code, limit_rule_id, product, direction, channel, dimension, currency, window_type, window_key, window_start, window_end, used_amount_minor, used_count, reserved_amount_minor, reserved_count, created_at, updated_at)
         VALUES (gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,0,0,0,NOW(),NOW())
         ON CONFLICT (principal_type, principal_id, limit_profile_code, product, COALESCE(direction,''), COALESCE(channel,''), dimension, currency, window_key) WHERE policy_scope IS NULL DO NOTHING`,
        [
          principalType,
          principalId,
          rule.limit_profile_code,
          rule.id,
          productForRule,
          dirForUsage,
          channelForUsage,
          dim,
          currencyForRule,
          window.windowType,
          window.windowKey,
          window.windowStart,
          window.windowEnd,
        ],
      );

      // Lock row
      const usageRows: Array<{
        id: string;
        used_amount_minor: string;
        used_count: number;
        reserved_amount_minor: string;
        reserved_count: number;
      }> = await manager.query(
        `SELECT id, used_amount_minor::text AS used_amount_minor, used_count, reserved_amount_minor::text AS reserved_amount_minor, reserved_count
           FROM limit_usages
          WHERE principal_type = $1 AND principal_id = $2 AND limit_profile_code = $3 AND product = $4 AND COALESCE(direction,'') = COALESCE($5,'') AND COALESCE(channel,'') = COALESCE($6,'') AND dimension = $7 AND currency = $8 AND window_key = $9
          FOR UPDATE`,
        [
          principalType,
          principalId,
          rule.limit_profile_code,
          productForRule,
          dirForUsage,
          channelForUsage,
          dim,
          currencyForRule,
          window.windowKey,
        ],
      );
      const usage = usageRows[0];
      if (!usage) throw new BadRequestException(`Limit usage row not found for ${dim}`);

      // Validate limit
      if (isAmt) {
        const limit = rule.limit_value_minor ? BigInt(rule.limit_value_minor) : null;
        if (limit !== null) {
          const used = BigInt(usage.used_amount_minor);
          const reserved = BigInt(usage.reserved_amount_minor);
          const total = used + reserved + BigInt(deltaAmt!);
          if (total > limit) {
            throw this.limitException(
              dimensionToFailureCode(dim, true),
              `Limit ${dim} amount ${total.toString()} exceeds ${limit.toString()} for window ${window.windowKey}`,
            );
          }
        }
        // Increment reserved
        const newReserved = (BigInt(usage.reserved_amount_minor) + BigInt(deltaAmt!)).toString();
        await manager.query(
          `UPDATE limit_usages SET reserved_amount_minor = $1, updated_at = NOW() WHERE id = $2`,
          [newReserved, usage.id],
        );
      } else {
        const limit = rule.limit_value_count;
        if (limit !== null && limit !== undefined) {
          const used = usage.used_count;
          const reserved = usage.reserved_count;
          const total = used + reserved + (deltaCnt as number);
          if (total > limit) {
            throw this.limitException(
              dimensionToFailureCode(dim, true),
              `Limit ${dim} count ${total} exceeds ${limit} for window ${window.windowKey}`,
            );
          }
        }
        const newReserved = usage.reserved_count + (deltaCnt as number);
        await manager.query(
          `UPDATE limit_usages SET reserved_count = $1, updated_at = NOW() WHERE id = $2`,
          [newReserved, usage.id],
        );
      }

      // Insert reservation row.
      //
      // A unique violation here is an expected, handled race (a concurrent reserve for the same
      // window under this idempotency key; replayed as "already reserved"). It MUST be wrapped in a
      // savepoint: PostgreSQL aborts the entire transaction on any statement error, so catching a
      // 23505 in JavaScript and continuing is not sufficient — every later statement in this
      // transaction would fail with `25P02 current transaction is aborted`, masking the real
      // outcome and failing an otherwise-valid admission. Rolling back to the savepoint discards
      // only the duplicate insert and keeps the surrounding financial transaction usable.
      const windowType = window.windowType;
      await manager.query('SAVEPOINT limit_reservation_insert');
      try {
        const insertedReservation: Array<{ id: string }> = await manager.query(
          `INSERT INTO limit_reservations (id, idempotency_key, request_hash, correlation_id, principal_type, principal_id, limit_profile_code, limit_rule_id, product, direction, channel, dimension, currency, window_type, window_key, window_start, window_end, amount_minor, count, status, limit_usage_id, created_at, updated_at)
           VALUES (gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'RESERVED',$19,NOW(),NOW())
           RETURNING id`,
          [
            input.idempotencyKey,
            input.requestHash,
            input.correlationId ?? null,
            principalType,
            principalId,
            rule.limit_profile_code,
            rule.id,
            productForRule,
            dirForUsage,
            channelForUsage,
            dim,
            currencyForRule,
            windowType,
            window.windowKey,
            window.windowStart,
            window.windowEnd,
            deltaAmt,
            deltaCnt,
            usage.id,
          ],
        );
        if (insertedReservation[0]?.id) newReservationIds.push(insertedReservation[0].id);
        await manager.query('RELEASE SAVEPOINT limit_reservation_insert');
      } catch (e: unknown) {
        if ((e as { code?: string } | null | undefined)?.code === '23505') {
          // Unique violation — concurrent reserve for the same window/idempotencyKey, treated as an
          // already-reserved replay. Undo only the failed insert so the outer transaction survives.
          await manager.query('ROLLBACK TO SAVEPOINT limit_reservation_insert');
          await manager.query('RELEASE SAVEPOINT limit_reservation_insert');
        } else throw e;
      }

      reservations.push({
        dimension: dim,
        product: productForRule,
        currency: currencyForRule,
        windowKey: window.windowKey,
        amountMinor: deltaAmt,
        count: deltaCnt,
        ruleId: rule.id,
      });
      usageIds.push(usage.id);
    }

    // Mark idempotency completed
    if (idemId) {
      await manager.query(
        `UPDATE idempotency_records SET status='COMPLETED', response_status_code=200, response_body=$2::jsonb, resource_type='LIMIT_RESERVATION', resource_id=$3, last_seen_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [
          idemId,
          JSON.stringify({ reserved: reservations.length }),
          reservations[0] ? reservations[0].ruleId : null,
        ],
      );
    }

    // Note: caller must commit → move reserved→used after financial success, or let rollback on failure.
    // We do not auto-commit here; caller will call commit usage after ledger success within same outer transaction.
    // For atomic wiring where reservation+ledger are same transaction, we can immediately move reserved→used before commit.
    // Instead, we leave reserved and let outer transaction's commit step handle, or if outer transaction commits, reserved remains but should be committed.
    // To ensure RESERVED→COMMITTED in same transaction, we will immediately move to used here? No, we need to let outer know to commit.
    // For same-transaction atomic case, the outer transaction will commit reservations via commitWithManager or directly.
    // We will not auto-commit; outer service should call commit after ledger.
    // But for convenience, if outer already includes ledger success in same manager, we could move reserved→used now.
    // We'll let outer handle.

    return {
      allowed: true,
      limitProfileCode: profileCode,
      evaluatedDimensions,
      reserved: { kind: 'NEW' },
      assignmentId: resolved?.assignmentId ?? null,
      ruleRefs,
      reservationIds: newReservationIds,
      usageIds,
      ...(tierPolicyVersion ? { tierPolicyVersion } : {}),
      ...(customerKycTier ? { customerKycTier } : {}),
    };
  }

  /** V1-COMMERCIAL-DECISION-02 (additive): authoritative reservation evidence for replays. */
  private async replayEvidence(
    manager: EntityManager,
    idempotencyKey: string,
  ): Promise<{ reservationIds: string[]; usageIds: string[] }> {
    const rows: Array<{ id: string; limit_usage_id: string | null }> = await manager.query(
      `SELECT id, limit_usage_id FROM limit_reservations WHERE idempotency_key = $1 ORDER BY created_at ASC, id ASC`,
      [idempotencyKey],
    );
    return {
      reservationIds: rows.map((r) => r.id),
      usageIds: rows.map((r) => r.limit_usage_id).filter((v): v is string => v !== null),
    };
  }

  private configurationException(message: string): HttpException {
    const code = LimitFailureCode.LIMIT_PROFILE_MISSING;
    return new HttpException({ message, error: code, code }, HttpStatus.SERVICE_UNAVAILABLE);
  }

  private limitException(code: LimitFailureCode, message: string): HttpException {
    // Map to 422 for exceeded, 400 for minimums; missing configuration is a separate 503 path.
    const status =
      code === LimitFailureCode.LIMIT_MIN_AMOUNT_NOT_MET
        ? HttpStatus.BAD_REQUEST
        : HttpStatus.UNPROCESSABLE_ENTITY;
    const err = new HttpException({ message, error: code, code }, status) as HttpException & {
      code: LimitFailureCode;
    };
    err.code = code;
    return err;
  }

  async releaseReservationsWithManager(
    manager: EntityManager,
    idempotencyKey: string,
  ): Promise<void> {
    const reservations: Array<{
      id: string;
      limit_usage_id: string | null;
      amount_minor: string | null;
      count: number | null;
    }> = await manager.query(
      `SELECT id, limit_usage_id, amount_minor::text AS amount_minor, count FROM limit_reservations WHERE idempotency_key=$1 AND status='RESERVED'`,
      [idempotencyKey],
    );
    if (reservations.length === 0) return;
    for (const r of reservations) {
      if (!r.limit_usage_id) continue;
      const usageRows: Array<{
        id: string;
        reserved_amount_minor: string;
        reserved_count: number;
      }> = await manager.query(
        `SELECT id, reserved_amount_minor::text AS reserved_amount_minor, reserved_count FROM limit_usages WHERE id=$1 FOR UPDATE`,
        [r.limit_usage_id],
      );
      const u = usageRows[0];
      if (!u) continue;
      if (r.amount_minor !== null) {
        const amt = BigInt(r.amount_minor);
        const reserved = BigInt(u.reserved_amount_minor);
        const newReserved = (reserved - amt).toString();
        await manager.query(
          `UPDATE limit_usages SET reserved_amount_minor=$1, updated_at=NOW() WHERE id=$2`,
          [newReserved, u.id],
        );
      }
      if (r.count !== null) {
        const newReserved = u.reserved_count - r.count;
        await manager.query(
          `UPDATE limit_usages SET reserved_count=$1, updated_at=NOW() WHERE id=$2`,
          [newReserved, u.id],
        );
      }
      await manager.query(
        `UPDATE limit_reservations SET status='RELEASED', released_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [r.id],
      );
    }
    // also mark idempotency as completed with release? keep as is
  }

  // Helper to commit reservations after successful ledger within same manager
  async commitReservationsWithManager(
    manager: EntityManager,
    idempotencyKey: string,
  ): Promise<void> {
    const reservations: Array<{
      id: string;
      limit_usage_id: string | null;
      amount_minor: string | null;
      count: number | null;
    }> = await manager.query(
      `SELECT id, limit_usage_id, amount_minor::text AS amount_minor, count FROM limit_reservations WHERE idempotency_key=$1 AND status='RESERVED'`,
      [idempotencyKey],
    );
    if (reservations.length === 0) {
      const committed: Array<{ id: string }> = await manager.query(
        `SELECT id FROM limit_reservations WHERE idempotency_key=$1 AND status='COMMITTED' LIMIT 1`,
        [idempotencyKey],
      );
      if (committed.length > 0) return;
      // No reservations for this key — may be non-windowed only, nothing to commit
      return;
    }
    for (const r of reservations) {
      if (!r.limit_usage_id) continue;
      const usageRows: Array<{
        id: string;
        used_amount_minor: string;
        reserved_amount_minor: string;
        used_count: number;
        reserved_count: number;
      }> = await manager.query(
        `SELECT id, used_amount_minor::text AS used_amount_minor, reserved_amount_minor::text AS reserved_amount_minor, used_count, reserved_count FROM limit_usages WHERE id=$1 FOR UPDATE`,
        [r.limit_usage_id],
      );
      const u = usageRows[0];
      if (!u) continue;
      if (r.amount_minor !== null) {
        const amt = BigInt(r.amount_minor);
        const reserved = BigInt(u.reserved_amount_minor);
        const newReserved = (reserved - amt).toString();
        const newUsed = (BigInt(u.used_amount_minor) + amt).toString();
        await manager.query(
          `UPDATE limit_usages SET reserved_amount_minor=$1, used_amount_minor=$2, updated_at=NOW() WHERE id=$3`,
          [newReserved, newUsed, u.id],
        );
      }
      if (r.count !== null) {
        const newReserved = u.reserved_count - r.count;
        const newUsed = u.used_count + r.count;
        await manager.query(
          `UPDATE limit_usages SET reserved_count=$1, used_count=$2, updated_at=NOW() WHERE id=$3`,
          [newReserved, newUsed, u.id],
        );
      }
      await manager.query(
        `UPDATE limit_reservations SET status='COMMITTED', committed_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [r.id],
      );
    }
  }
}
