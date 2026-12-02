import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';
import { TIER3_ADDRESS_UPGRADE_ACTION } from '../authorization/governed-action.registry';
import { KycTierTransitionService } from './kyc-tier-transition.service';
import { KycTierEvidenceReader } from './kyc-tier-evidence.reader';
import { CustomerKycLevel, CustomerKycStatus } from '../customer/customer.enums';
import type { CreateKycAssessmentCommand } from '../customer/customer.types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Tier 3 upgrade request → independent approval → governed tier transition.
 *
 * Three properties this deliberately enforces, all of them observable:
 *
 *  1. **The evidence submitter cannot approve the same upgrade.** The request records the
 *     submitting principal; `PrivilegedActionApprovalService.decide()` already refuses
 *     `SELF_APPROVAL_FORBIDDEN` for a different principal and PostgreSQL stores only a principal id,
 *     so a second session of the same person is the same principal and is refused the same way.
 *  2. **Approval is a real governed action.** The request is a `kyc_tier3_address_upgrade_requests`
 *     row plus a `PrivilegedActionApproval` created through the registered
 *     `KYC_TIER3_ADDRESS_UPGRADE` definition, so the configurable role/function catalogue decides
 *     who may submit and who may check — nothing is hard-coded to a named person.
 *  3. **Approval still cannot conjure a tier.** Executing re-runs the real tier transition, which
 *     re-reads trusted evidence and the effective policy in its own transaction. If the address
 *     evidence expired, was withdrawn, or the policy stopped requiring it, the transition refuses
 *     even though a human approved the request.
 */
@Injectable()
export class KycTier3UpgradeService {
  constructor(
    private readonly db: DataSource,
    private readonly approvals: PrivilegedActionApprovalService,
    private readonly transitions: KycTierTransitionService,
    private readonly reader: KycTierEvidenceReader,
  ) {}

  /** What the requesting principal may do here, reported to Admin Web. */
  capabilities(principal: AuthorizationPrincipal | undefined) {
    const authorized = Boolean(principal?.scopes?.includes('kyc.approve'));
    return {
      canRequestUpgrade: authorized && principal?.readOnlyPrincipal !== true,
      canApproveUpgrade: authorized && principal?.readOnlyPrincipal !== true,
      governedAction: TIER3_ADDRESS_UPGRADE_ACTION.action,
      minimumApprovals: TIER3_ADDRESS_UPGRADE_ACTION.minimumApprovals,
      selfApprovalProhibited: TIER3_ADDRESS_UPGRADE_ACTION.selfApprovalProhibited,
    };
  }

  /**
   * Submits a Tier 3 upgrade request. Refuses unless the customer's currently readable trusted
   * evidence would actually support Level 3, so an unsatisfactory request never reaches a checker.
   */
  async request(
    principal: AuthorizationPrincipal | undefined,
    customerId: string,
    note: string,
  ): Promise<{ requestId: string; approvalId: string; eligibleLevel: string }> {
    const actor = this.require(principal, 'kyc.approve');
    if (!UUID.test(customerId)) throw new BadRequestException('customerId must be a valid UUID');
    const reason = (note ?? '').trim();
    if (reason.length < 10 || reason.length > 500)
      throw new BadRequestException('A justification of 10–500 characters is required');

    const eligibility = await this.db.transaction(async (manager) => {
      const snapshot = await this.reader.read(manager, customerId);
      if (!snapshot) return null;
      return snapshot;
    });
    if (!eligibility) throw new ConflictException('Trusted evidence is unavailable');

    const current = await this.db.query<Array<{ kyc_level: string; kyc_status: string }>>(
      `SELECT kyc_level, kyc_status FROM customers WHERE id = $1 AND deleted_at IS NULL`,
      [customerId],
    );
    const customer = current[0];
    if (!customer) throw new NotFoundException('Customer not found');
    if (customer.kyc_status !== 'APPROVED' || customer.kyc_level !== 'LEVEL_2')
      throw new ConflictException('Only an approved Level 2 customer can request a Tier 3 upgrade');

    // Refuse early if the readable evidence does not include current, verified address evidence.
    const address = eligibility.evidence.filter((item) => item.type === 'ADDRESS_VERIFICATION');
    const usableAddress = address.find(
      (item) =>
        item.status === 'VERIFIED' &&
        item.expiresAt !== null &&
        item.expiresAt.getTime() > Date.now(),
    );
    if (!usableAddress)
      throw new ConflictException(
        'No current verified address evidence supports a Tier 3 upgrade for this customer',
      );

    const requestId = randomUUID();
    return this.db.transaction(async (manager) => {
      const decision = await this.approvals.requestInTransaction(manager, {
        principal: actor,
        policy: {
          action: TIER3_ADDRESS_UPGRADE_ACTION.action,
          resourceType: TIER3_ADDRESS_UPGRADE_ACTION.resourceType,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: [...TIER3_ADDRESS_UPGRADE_ACTION.initiatingFunctionCodes],
          minimumAssurance: 'MFA',
        },
        approvalScope: TIER3_ADDRESS_UPGRADE_ACTION.approvalScope,
        resource: { type: TIER3_ADDRESS_UPGRADE_ACTION.resourceType, id: customerId },
        // A canonical digest of the request, not free text: the approval binds to exactly this
        // customer, this target tier and this evidence row.
        actionFingerprint: createHash('sha256')
          .update(
            JSON.stringify({ customerId, targetLevel: 'LEVEL_3', evidenceId: usableAddress.id }),
          )
          .digest('hex'),
        reason,
        requestDetails: { customerId, targetLevel: 'LEVEL_3', evidenceId: usableAddress.id },
        requestDetailsIdentityKeys: ['customerId', 'evidenceId'],
      });
      if (!decision.approval)
        throw new ConflictException(`Upgrade approval could not be recorded: ${decision.reason}`);
      await manager.query(
        `INSERT INTO kyc_tier3_address_upgrade_requests
           (id, customer_id, approval_id, target_level, evidence_attempt_id, submitted_by,
            submitted_session_id, note, status)
         VALUES ($1,$2,$3,'LEVEL_3',$4,$5,$6,$7,'REQUESTED')`,
        [
          requestId,
          customerId,
          decision.approval.id,
          usableAddress.id,
          actor.principalId,
          actor.sessionId,
          reason,
        ],
      );
      return {
        requestId,
        approvalId: decision.approval.id,
        eligibleLevel: 'LEVEL_3',
      };
    });
  }

  /**
   * A different principal approves the request, then the tier transition runs. The transition
   * re-checks evidence, so approval alone can never promote a customer whose address evidence has
   * lapsed in the meantime.
   */
  async approve(
    principal: AuthorizationPrincipal | undefined,
    requestId: string,
    comment?: string,
  ): Promise<{
    approved: boolean;
    reason: string;
    tier: string | null;
    assessmentId: string | null;
  }> {
    const checker = this.require(principal, 'kyc.approve');
    if (!UUID.test(requestId)) throw new BadRequestException('requestId must be a valid UUID');

    const rows = await this.db.query<
      Array<{
        id: string;
        customer_id: string;
        approval_id: string;
        submitted_by: string;
        status: string;
      }>
    >(
      `SELECT id, customer_id, approval_id, submitted_by, status
         FROM kyc_tier3_address_upgrade_requests WHERE id = $1`,
      [requestId],
    );
    const request = rows[0];
    if (!request) throw new NotFoundException('Upgrade request not found');
    if (request.status !== 'REQUESTED')
      throw new ConflictException('This upgrade request is no longer open');
    // Explicit, defensively duplicated check: the same person, in any session, is the same principal.
    if (request.submitted_by === checker.principalId)
      return { approved: false, reason: 'SELF_APPROVAL_FORBIDDEN', tier: null, assessmentId: null };

    const decision = await this.approvals.approve({
      principal: checker,
      approvalId: request.approval_id,
      comment: comment ?? 'Tier 3 address upgrade independently approved',
    });
    if (!decision.approved) {
      await this.db.query(
        `UPDATE kyc_tier3_address_upgrade_requests
            SET status = 'REFUSED', decided_by = $2, decided_at = clock_timestamp(),
                decision_reason = $3
          WHERE id = $1 AND status = 'REQUESTED'`,
        [requestId, checker.principalId, decision.reason ?? 'REFUSED'],
      );
      return {
        approved: false,
        reason: decision.reason ?? 'REFUSED',
        tier: null,
        assessmentId: null,
      };
    }

    // Approval is recorded; the promotion still has to survive the real evidence check.
    try {
      // The real assessment command, not a cast: the checker approves a Level 3 promotion against
      // locked authoritative evidence, and `administrativeAssessment` re-runs the tier decision.
      const command: CreateKycAssessmentCommand = {
        status: CustomerKycStatus.APPROVED,
        level: CustomerKycLevel.LEVEL_3,
        assessedBy: checker.principalId,
        reason: 'TIER3_ADDRESS_UPGRADE_APPROVED',
      };
      const assessment = await this.transitions.administrativeAssessment(
        request.customer_id,
        command,
        checker,
      );
      await this.db.query(
        `UPDATE kyc_tier3_address_upgrade_requests
            SET status = 'APPROVED', decided_by = $2, decided_at = clock_timestamp(),
                assessment_id = $3, decision_reason = 'APPROVED'
          WHERE id = $1 AND status = 'REQUESTED'`,
        [requestId, checker.principalId, assessment.id],
      );
      return {
        approved: true,
        reason: 'APPROVED',
        tier: assessment.level,
        assessmentId: assessment.id,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Evidence requirements are not satisfied';
      await this.db.query(
        `UPDATE kyc_tier3_address_upgrade_requests
            SET status = 'REFUSED', decided_by = $2, decided_at = clock_timestamp(),
                decision_reason = $3
          WHERE id = $1 AND status = 'REQUESTED'`,
        [requestId, checker.principalId, message],
      );
      throw new ConflictException(message);
    }
  }

  /** Read model for the Admin Web panel and for audit purposes. */
  async list(customerId: string): Promise<Array<Record<string, unknown>>> {
    if (!UUID.test(customerId)) throw new BadRequestException('customerId must be a valid UUID');
    return this.db.query<Array<Record<string, unknown>>>(
      `SELECT r.id, r.status, r.target_level, r.note, r.submitted_by, r.decided_by,
              r.decision_reason, r.created_at, r.decided_at, r.approval_id, r.assessment_id,
              a.status AS approval_status, a.approved_by AS approval_approved_by
         FROM kyc_tier3_address_upgrade_requests r
         JOIN privileged_action_approvals a ON a.id = r.approval_id
        WHERE r.customer_id = $1
        ORDER BY r.created_at DESC
        LIMIT 20`,
      [customerId],
    );
  }

  private require(principal: AuthorizationPrincipal | undefined, fn: string) {
    if (!principal) throw new UnauthorizedException('Authentication required');
    if (!principal.sessionId || !UUID.test(principal.sessionId))
      throw new ForbiddenException('Workforce session required');
    if (principal.readOnlyPrincipal) throw new ForbiddenException('Read-only principal');
    if (!principal.scopes.includes(fn)) throw new ForbiddenException(`Requires ${fn}`);
    return principal;
  }
}
