import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { CustomerEffectiveConfigurationService } from '../customer-onboarding/customer-effective-configuration.service';
import { AuditService } from '../operations/audit.service';
import { CustomerEligibilityService } from './customer-eligibility.service';
import { CustomerRestrictionType } from './customer-eligibility.enums';
import { CustomerRestriction } from './customer-restriction.entity';

/**
 * Re-checking a customer whose `CONFIGURATION_REVIEW` restriction is still in force.
 *
 * ## Why this exists
 *
 * That restriction is written by `KycTierTransitionService.applyTierConfigurationReviewRestriction`
 * when the customer's approved class has no effective fee or limit rule. It is cleared only by
 * re-running that same evaluation against a complete configuration — and the only routed entry to
 * it is the background tier-reassessment worker, which reacts to `kyc_evaluation_refresh` rows and
 * only re-evaluates customers whose tier is actually changing. A customer already sitting at the
 * right tier never gets that row, so an operator who fixed the commercial configuration had no way
 * to release the block. Customer 360 said so plainly rather than inventing a handoff.
 *
 * This service closes exactly that gap and nothing more. It reuses:
 *
 *  - `CustomerEffectiveConfigurationService.evaluateInManager` — the same projection the activation
 *    readiness and KYC tier transition already read, so "complete" here cannot mean something
 *    different from complete there.
 *  - `CustomerEligibilityService.clearConfigurationReviewInManager` — the audited write, which
 *    reuses the eligibility service's existing audit helper and customer lock.
 *
 * ## What it deliberately does not do
 *
 * - It never clears another restriction. `FROZEN`, `BLACKLISTED`, `LIMITED` and `MANUAL_REVIEW` are
 *   risk decisions owned by another team, and they keep blocking.
 * - It never touches admission or the transaction gate. That gate re-evaluates on every attempt and
 *   does not read anything this service writes, so a cleared restriction lifts the block through the
 *   gate's own logic rather than through a bypass here.
 * - It never clears while the configuration is still incomplete. A partial fix changes nothing.
 */
export interface CustomerConfigurationRecoveryIssue {
  /** `class` for a missing assignment, otherwise `<PRODUCT>:fee` or `<PRODUCT>:<DIMENSION>`. */
  code: string;
  detail: string;
}

export interface CustomerConfigurationRecoveryStatus {
  customerId: string;
  /** True only when every enabled product has a resolved fee and all five limits. */
  configurationComplete: boolean;
  issues: CustomerConfigurationRecoveryIssue[];
  /** The `CONFIGURATION_REVIEW` row still blocking the customer, or null when there is none. */
  restrictionActive: boolean;
  /** Other restriction types in force, which this action cannot and does not touch. */
  otherActiveRestrictions: string[];
  evaluatedAt: string;
}

export interface CustomerConfigurationRecoveryResult extends CustomerConfigurationRecoveryStatus {
  /** False when the configuration was complete but no restriction was left to clear. */
  cleared: boolean;
  outcome: 'CLEARED' | 'NOTHING_TO_CLEAR';
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CustomerConfigurationRecoveryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly effectiveConfiguration: CustomerEffectiveConfigurationService,
    private readonly eligibility: CustomerEligibilityService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * A read-only answer to "would a recheck release this customer, and if not, what is missing?".
   *
   * Read-only on purpose: the operator should be able to look before acting, and Customer 360 can
   * show the next step without performing a write.
   */
  async status(customerId: string): Promise<CustomerConfigurationRecoveryStatus> {
    this.assertUuid(customerId);
    return this.dataSource.transaction(async (manager) => {
      await this.requireCustomer(manager, customerId);
      return this.evaluate(manager, customerId);
    });
  }

  /**
   * Re-runs the effective-configuration evaluation and, only if it now passes, clears the
   * `CONFIGURATION_REVIEW` restriction with an audit row naming the operator and the reason.
   *
   * `ConflictException` when the configuration is still incomplete — the caller gets the same
   * issue list the status read would have produced, so the screen can say what is missing.
   */
  async recheck(
    customerId: string,
    command: { actor: string; reason: string },
  ): Promise<CustomerConfigurationRecoveryResult> {
    this.assertUuid(customerId);
    const actor = this.normalizeActor(command.actor);
    const reason = this.normalizeText(command.reason, 'reason', 500);

    // The refusal is returned from inside the transaction rather than thrown in it, so the
    // evaluation audit row COMMITS. Throwing here would roll the audit back and leave an operator's
    // refused recheck completely unrecorded — the opposite of what an auditable recovery path is for.
    const outcome = await this.dataSource.transaction(async (manager) => {
      await this.requireCustomer(manager, customerId);
      // The same lock the restriction write takes, so a concurrent restriction change cannot
      // interleave with this clear.
      await manager.query('UPDATE customers SET updated_at = NOW() WHERE id=$1', [customerId]);
      const status = await this.evaluate(manager, customerId);

      const refused = !status.configurationComplete;
      await this.audit(manager, customerId, 'RECHECK_EVALUATED', actor, reason, {
        configurationComplete: status.configurationComplete,
        issues: status.issues.map((issue) => issue.code),
        restrictionActive: status.restrictionActive,
        otherActiveRestrictions: status.otherActiveRestrictions,
        outcome: refused
          ? 'REFUSED_INCOMPLETE'
          : status.restrictionActive
            ? 'CLEARED'
            : 'NOTHING_TO_CLEAR',
      });

      if (refused) return { refused: true as const, status };
      if (!status.restrictionActive) {
        return {
          refused: false as const,
          result: { ...status, cleared: false, outcome: 'NOTHING_TO_CLEAR' as const },
        };
      }

      await this.eligibility.clearConfigurationReviewInManager(manager, customerId, {
        actor,
        reason,
        configurationIssues: [],
      });

      return {
        refused: false as const,
        result: { ...status, restrictionActive: false, cleared: true, outcome: 'CLEARED' as const },
      };
    });

    if (outcome.refused) {
      // Nothing else was written: an incomplete configuration leaves the block exactly where it was.
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'CONFIGURATION_STILL_INCOMPLETE',
        message:
          'The customer’s commercial configuration is still incomplete, so the CONFIGURATION_REVIEW restriction stays in force.',
        issues: outcome.status.issues,
      });
    }
    return outcome.result;
  }

  /** The shared projection, read once and reported in the caller's own words. */
  private async evaluate(
    manager: EntityManager,
    customerId: string,
  ): Promise<CustomerConfigurationRecoveryStatus> {
    const configuration = await this.effectiveConfiguration.evaluateInManager(manager, customerId);
    const issues: CustomerConfigurationRecoveryIssue[] = [];
    if (!configuration.assignedClass) {
      issues.push({
        code: 'class',
        detail: 'No effective customer class is assigned for this customer’s verified tier',
      });
    }
    for (const product of configuration.products) {
      if (product.fee.status === 'NOT_CONFIGURED' || product.fee.status === 'AMBIGUOUS') {
        issues.push({
          code: `${product.productCode}:fee`,
          detail:
            product.fee.status === 'AMBIGUOUS'
              ? `${product.productName}: more than one fee rule applies, so the fee is ambiguous`
              : `${product.productName}: no effective fee rule is configured`,
        });
      }
      for (const limit of product.limits) {
        if (limit.status === 'MISSING') {
          issues.push({
            code: `${product.productCode}:${limit.dimension}`,
            detail: `${product.productName}: the ${limit.dimension.replace(/_/g, ' ').toLowerCase()} limit is not configured`,
          });
        }
      }
    }

    const restrictions = await manager.query<Array<{ type: string; is_active: boolean }>>(
      `SELECT type, is_active FROM customer_restrictions
        WHERE customer_id = $1 AND deleted_at IS NULL AND is_active = TRUE`,
      [customerId],
    );
    const activeTypes: string[] = restrictions
      .map((row) => String(row.type).toUpperCase())
      .filter((type) => type !== (CustomerRestrictionType.NONE as string));

    return {
      customerId,
      configurationComplete: issues.length === 0,
      issues,
      restrictionActive: activeTypes.includes(
        CustomerRestrictionType.CONFIGURATION_REVIEW as string,
      ),
      otherActiveRestrictions: activeTypes.filter(
        (type) => type !== (CustomerRestrictionType.CONFIGURATION_REVIEW as string),
      ),
      evaluatedAt: configuration.evaluatedAt,
    };
  }

  private async requireCustomer(manager: EntityManager, customerId: string): Promise<void> {
    const rows = await manager.query<Array<{ id: string }>>(
      'SELECT id FROM customers WHERE id = $1 AND deleted_at IS NULL',
      [customerId],
    );
    if (!rows[0]) throw new NotFoundException('Customer not found');
  }

  private async audit(
    manager: EntityManager,
    customerId: string,
    action: string,
    actor: string,
    reason: string,
    newValues: Record<string, unknown>,
  ): Promise<void> {
    await this.auditService.record(manager, {
      entityType: 'CUSTOMER_CONFIGURATION_RECOVERY',
      entityId: customerId,
      action,
      actor,
      newValues: { ...newValues, reason },
    });
  }

  private assertUuid(value: string): void {
    if (!UUID_PATTERN.test(value)) throw new BadRequestException('customerId must be a UUID');
  }

  private normalizeActor(value: string): string {
    return this.normalizeText(value, 'actor', 160);
  }

  private normalizeText(value: string, field: string, max: number): string {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized) throw new BadRequestException(`${field} is required`);
    if (normalized.length > max) {
      throw new BadRequestException(`${field} must be shorter than or equal to ${max} characters`);
    }
    return normalized;
  }
}

/** Re-exported so callers reading the restriction row use one type. */
export type { CustomerRestriction };
