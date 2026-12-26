import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { AuditService } from '../operations/audit.service';
import { redactRecord } from '../common/sensitive-data-redaction';
import type { AuthorizationPrincipal } from './authorization.types';
import { governedAction, governedChangeFingerprint } from './governed-action.registry';
import { PrivilegedActionApprovalService } from './privileged-action-approval.service';
import { PrivilegedActionApprovalStatus } from './privileged-action-approval.enums';
import type { PrivilegedActionApprovalView } from './privileged-action-approval.types';

/**
 * Commercial-rule change governance (P0-A).
 *
 * Enforces the maker/checker separation that `V1-ADMIN-ROLE-AND-PERMISSION-DECISIONS-01`
 * Decision 2 requires for fee, commission, reward and product rule changes: a FINANCE_PREPARER
 * initiates a governed change, a FINANCE_CONTROLLER independently approves it, and the live rule
 * is written only when a matching approved approval is consumed by the execution call. There is
 * deliberately no direct-write path: registry controllers route every create/modify through
 * {@link requestChange} (no approvalId) or {@link executeChange} (with approvalId).
 *
 * Mechanics follow the two established maker-checker implementations in this codebase exactly:
 * the server computes the deterministic action fingerprint with the shared
 * `workforce-crypto` canonicalization (`sha256(canonical(...))`, the same rule
 * `RoleDefinitionGovernanceService` and `A2FinanceRoleAdministrationService.fingerprint` use),
 * `PrivilegedActionApprovalService` owns the approval lifecycle (REQUESTED / APPROVED /
 * REJECTED / CONSUMED — each transition already audited there), and execution binds to the
 * approved request via `consume()`, which rejects replays (CONSUMED), tampering
 * (FINGERPRINT_MISMATCH / RESOURCE_MISMATCH) and unentitled executors
 * (APPROVAL_SCOPE_MISSING) under the established separation-of-duties controls.
 *
 * No approval policy is invented here: maker / checker roles, self-approval prohibition,
 * minimum-approval count and MFA come from the governed-action registry (copied verbatim from
 * the approved decisions).
 */
export interface CommercialChangeRequestCommand {
  /** Optional domain admission check, after maker authorization and before the approval INSERT. */
  validateTargets?: (manager: EntityManager) => Promise<void>;
  principal: AuthorizationPrincipal;
  /** Governed action key from the registry, e.g. `FEE_RULE_CREATE`. */
  action: string;
  /** Resource id for MODIFY calls (existing rule id); omitted for CREATE calls. */
  resourceId?: string | null;
  /** Normalized change payload — the exact fields the write would persist. */
  payload: Readonly<Record<string, unknown>>;
  reason: string;
  expiresInSeconds?: number;
  correlationId?: string;
  now?: Date;
}

export interface CommercialChangeExecuteCommand<T> {
  principal: AuthorizationPrincipal;
  approvalId: string;
  action: string;
  payload: Readonly<Record<string, unknown>>;
  /**
   * Performs the registry write inside the same database transaction as approval consumption.
   * Receives the fingerprint-bound resourceId taken from the approved request (null for
   * creates) and the transactional EntityManager. If the write throws, the transaction
   * (including approval consumption) rolls back so the approval remains usable for the
   * approved payload.
   */
  write: (resourceId: string | null, manager: EntityManager) => Promise<T>;
  /** Domain-only recheck of a target using the authenticated *requester*, not the executor. */
  recheckTargets?: (
    approval: PrivilegedActionApprovalView,
    manager: EntityManager,
  ) => Promise<void>;
  correlationId?: string;
  now?: Date;
}

export interface GovernedChangeRequestView {
  approvalId: string;
  status: PrivilegedActionApprovalStatus;
  actionType: string;
  resourceType: string;
  resourceId: string | null;
  actionFingerprint: string;
  requestedAt: Date;
  expiresAt: Date;
}

/**
 * Maps a `PrivilegedActionApprovalService.consume()` refusal onto the HTTP error semantics the
 * governed-change execution endpoints use. Shared by the commercial-rule and ledger-reversal
 * governance services so both surfaces reject identical situations identically.
 */
export function governedChangeConsumptionError(
  reason: string | undefined,
  status?: PrivilegedActionApprovalStatus | string,
): Error {
  switch (reason) {
    case 'NOT_FOUND':
      return new NotFoundException('Approval not found');
    case 'FINGERPRINT_MISMATCH':
    case 'RESOURCE_MISMATCH':
    case 'ACTION_MISMATCH':
      return new ForbiddenException(
        `Governed change rejected: executed payload does not match the approved request (${reason})`,
      );
    case 'APPROVAL_SCOPE_MISSING':
      return new ForbiddenException(
        'Governed change rejected: only the approving FINANCE_CONTROLLER or a privileged:execute principal may execute an approved change',
      );
    case 'CONSUMED':
      return new ConflictException('Approval has already been consumed');
    case 'EXPIRED':
      return new ConflictException('Approval has expired');
    default:
      return new ConflictException(`Approval is not consumable: ${reason ?? status ?? 'UNKNOWN'}`);
  }
}

/**
 * Field names a governed commercial change may keep in `policy.requestDetails`.
 *
 * The checker-execution endpoints replay these stored details as the change body and recompute the
 * governed-change fingerprint from it (`governedChangeFingerprint`), then compare against the
 * fingerprint recorded at approval time. That comparison is only sound if this list covers *every*
 * field the create/update payload builders emit: a dropped key makes an untouched approval fail with
 * `FINGERPRINT_MISMATCH`, and — worse — leaves a field the executor writes that the approver never
 * saw the value of. The names below therefore mirror, field for field:
 *
 *   - `FeeRuleRegistryController.buildCreateCommand/buildUpdateCommand`                 (fees)
 *   - `CommissionRuleRegistryController.buildCreateCommand/buildUpdateCommand`          (commissions)
 *   - `RewardRuleRegistryController.buildCreateCommand/buildUpdateCommand`              (rewards)
 *   - `ProductCatalogController.buildCreateCommand/buildUpdateCommand`                  (products)
 *   - `LimitRuleGovernanceService.createPayload/updatePayload`                          (limits)
 *
 * `test/commercial-stored-request-details-execution.integration.spec.ts` fails if this list drifts
 * from those builders again: for fees, commissions and rewards it authors a change, replays the
 * stored details and requires the execution to succeed, then tampers with a stored field and requires
 * the refusal. Product registration is covered the same way but is currently refused for an unrelated
 * reason (see the note on `sanitizeCommercialRequestDetails`); limits are covered by
 * `v1-commercial-configuration-authoring` and the browser walkthrough.
 */
const ALLOWED_COMMERCIAL_REQUEST_DETAIL_KEYS = new Set([
  // Shared identity / lifecycle
  'productCode',
  'product',
  'code',
  'name',
  'description',
  'domain',
  'currency',
  'productScope',
  'status',
  'enabled',
  'configurationStatus',
  'priority',
  'effectiveFrom',
  'effectiveTo',
  'isActive',
  'version',
  'expectedVersion',
  'reason',
  'institutionId',
  'customerClassCode',
  'customerClassId',
  'agentClassId',
  // Fees (fee_rules: flat / rate / minimum / maximum / VAT band)
  'flatFeeMinor',
  'percentageBps',
  'minimumFeeMinor',
  'maximumFeeMinor',
  'amountBands',
  'vatBps',
  // Commissions
  'recipientType',
  'calculationModel',
  'calculationBasis',
  'flatCommissionMinor',
  'minimumCommissionMinor',
  'maximumCommissionMinor',
  'agentShareBps',
  'aggregatorShareBps',
  'platformShareBps',
  'agentId',
  'aggregatorId',
  'tiers',
  // Rewards
  'beneficiaryType',
  'rewardType',
  'flatRewardMinor',
  'minimumRewardMinor',
  'maximumRewardMinor',
  'rewardBps',
  'campaignCode',
  'customerId',
  'customerKycLevel',
  // Limits
  'limitProfileCode',
  'ruleId',
  'direction',
  'channel',
  'dimension',
  'limitValueMinor',
  'limitValueCount',
  'tierDefaults',
  'mappings',
  'tier',
  'classCode',
  'classId',
  'globalDefaultClassCode',
  // Security settings
  'appIdleMinutes',
  'appSessionHours',
  'staffIdleMinutes',
  'firstDayCapEnabled',
  'firstDayCapMinor',
  'staffCodeBy',
]);

/**
 * Per-action identifier keys that must survive redaction verbatim.
 *
 * A product registration's `code` is the identity being created, not a credential; the log redactor
 * classifies a bare `code` key as credential-shaped by name alone, so without this the stored record
 * would read `code: '[REDACTED]'` and the executor's replay could never reproduce the approved
 * fingerprint (finding PR27-BROWSER-02). Only the actions listed here opt in, only for the keys below,
 * and only for primitive values — every other field is still redacted, and every other action keeps
 * the default behaviour.
 */
const COMMERCIAL_REQUEST_DETAIL_IDENTITY_KEYS: Readonly<Record<string, readonly string[]>> = {
  PRODUCT_MODIFY: ['code'],
};

/**
 * Stored shape of an approved commercial change.
 *
 * The checker-execution endpoints replay this record as the change body and recompute the governed
 * fingerprint from it, so the stored keys must be exactly the keys the action's payload builder emits
 * — no aliases, no omissions (see `ALLOWED_COMMERCIAL_REQUEST_DETAIL_KEYS`).
 */
export function sanitizeCommercialRequestDetails(
  action: string,
  payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (ALLOWED_COMMERCIAL_REQUEST_DETAIL_KEYS.has(key)) {
      filtered[key] = value;
    }
  }
  // No aliasing: a `productCode` key synthesised from `code` is a key the approved payload never had,
  // so it would break the fingerprint comparison it was meant to help.
  return redactRecord(filtered, {
    preserveKeys: COMMERCIAL_REQUEST_DETAIL_IDENTITY_KEYS[action],
  });
}

@Injectable()
export class CommercialRuleGovernanceService {
  constructor(
    private readonly approvals: PrivilegedActionApprovalService,
    private readonly audit: AuditService,
    private readonly dataSource: DataSource,
  ) {}

  async requestChange(command: CommercialChangeRequestCommand): Promise<GovernedChangeRequestView> {
    const definition = this.definition(command.action);
    const resourceId = command.resourceId ?? null;
    const actionFingerprint = governedChangeFingerprint(
      definition.action,
      definition.resourceType,
      resourceId,
      command.payload,
    );
    const decision = await this.approvals.request({
      principal: command.principal,
      policy: {
        resourceType: definition.resourceType,
        action: definition.action,
        allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
        requiredRoles: definition.initiatingRoles,
        requiredFunctions: definition.initiatingFunctionCodes,
        minimumAssurance: definition.minimumAssurance,
        customerAccess: 'NONE',
      },
      resource: { type: definition.resourceType, ...(resourceId ? { id: resourceId } : {}) },
      actionFingerprint,
      reason: command.reason,
      validateTargets: command.validateTargets,
      requestDetails: sanitizeCommercialRequestDetails(definition.action, command.payload),
      requestDetailsIdentityKeys: COMMERCIAL_REQUEST_DETAIL_IDENTITY_KEYS[definition.action],
      approvalScope: definition.approvalScope,
      expiresInSeconds: command.expiresInSeconds,
      now: command.now,
    });
    if (!decision.approval) {
      // AuthorizationService.authorize() denied before any approval row was created — nothing to
      // roll back; PrivilegedActionApprovalService never persists anything in this case.
      throw new ForbiddenException(
        `Governed change request denied: ${decision.reason ?? 'UNAUTHORIZED'}`,
      );
    }
    return this.toRequestView(decision.approval);
  }

  async executeChange<T>(command: CommercialChangeExecuteCommand<T>): Promise<T> {
    const definition = this.definition(command.action);
    // Shape checks that cannot depend on the write happen before the transaction opens: a request
    // that does not even describe this governed action must not be audited as a failed execution.
    const approval = await this.approvals.getApproval(command.approvalId);
    if (!approval) {
      throw new NotFoundException('Approval not found');
    }
    if (
      approval.actionType !== definition.action ||
      approval.resourceType !== definition.resourceType
    ) {
      throw new ForbiddenException('Approval does not govern this change');
    }
    const resourceId = approval.resourceId;
    // Recompute the fingerprint from the ACTUAL payload being executed (never from client input):
    // an approved request is only consumable for the exact change that was fingerprinted at
    // request time. Tampering surfaces as FINGERPRINT_MISMATCH below.
    const actionFingerprint = governedChangeFingerprint(
      definition.action,
      definition.resourceType,
      resourceId,
      command.payload,
    );

    // Tracks whether this attempt got as far as consuming the approval. It decides what the
    // failure audit below may honestly claim: a write failure means the approval was rolled back
    // to APPROVED and is still usable; a consumption refusal (replay, expiry, wrong executor)
    // means the approval was never this attempt's to use.
    let consumptionRefused = false;
    try {
      return await this.dataSource.transaction(async (manager) => {
        const consumed = await this.approvals.consumeInTransaction(manager, {
          principal: command.principal,
          approvalId: command.approvalId,
          actionType: definition.action,
          resource: { type: definition.resourceType, ...(resourceId ? { id: resourceId } : {}) },
          actionFingerprint,
          now: command.now,
        });
        if (!consumed.approved) {
          consumptionRefused = true;
          throw this.consumptionException(consumed.reason, consumed.approval);
        }
        // Execute the write in the same transaction. If it throws (invalid input, conflict,
        // persistence failure), the transaction rolls back — including the CONSUMED transition —
        // so the still-APPROVED approval stays usable for the identical approved payload.
        await command.recheckTargets?.(consumed.approval ?? approval, manager);
        return await command.write(resourceId, manager);
      });
    } catch (error) {
      // Tampering and entitlement refusals are not "execution failures" and are already audited by
      // the authorization surface; do not manufacture a second, misleading record.
      if (error instanceof ForbiddenException) throw error;
      // Recorded OUTSIDE the rolled-back transaction, so the refusal survives while the approval
      // does too (or, for a replay, so the duplicate attempt is visible without touching state).
      await this.audit
        .record(this.dataSource.manager, {
          entityType: 'COMMERCIAL_RULE_CHANGE',
          entityId: command.approvalId,
          action: 'GOVERNED_CHANGE_EXECUTION_FAILED',
          actor: command.principal.principalId,
          correlationId: command.correlationId,
          newValues: {
            actionType: definition.action,
            resourceId,
            approvalRefusedNotConsumed: consumptionRefused,
            approvalConsumed: false,
            approvalUsable: consumptionRefused ? false : true,
            error: error instanceof Error ? error.message.slice(0, 500) : 'unknown',
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  private definition(action: string) {
    const definition = governedAction(action);
    if (!definition) {
      throw new BadRequestException(`Unknown governed action: ${action}`);
    }
    return definition;
  }

  private consumptionException(
    reason: string | undefined,
    approval: PrivilegedActionApprovalView | undefined,
  ) {
    return governedChangeConsumptionError(reason, approval?.status);
  }

  private toRequestView(approval: PrivilegedActionApprovalView): GovernedChangeRequestView {
    return {
      approvalId: approval.id,
      status: approval.status,
      actionType: approval.actionType,
      resourceType: approval.resourceType,
      resourceId: approval.resourceId,
      actionFingerprint: approval.actionFingerprint,
      requestedAt: approval.requestedAt,
      expiresAt: approval.expiresAt,
    };
  }
}
