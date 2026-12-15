import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { RoleFunctionAccessType } from '../authorization-catalogue/authorization-catalogue.enums';
import { AuditService } from '../operations/audit.service';
import { AuditEvent } from '../operations/audit-event.entity';
import type { AuthorizationPrincipal } from './authorization.types';
import type { ProtectedAuthorityService } from './protected-authority.service';
import { evaluateCustomerIdentityCapacityInternal } from './customer-identity-capacity.internal';

/**
 * Unregistered scaffold, NOT an authenticated endpoint. The caller must establish an
 * authenticated live workforce session and use a trusted sensitive-reason scope policy;
 * audit.view/search alone do not grant access to sensitive reasons. No reason is logged.
 * This function owns the transaction and does not return its result before commit succeeds.
 */
export async function reviewCustomerIdentityReasonsInternal(input: {
  authority?: Pick<ProtectedAuthorityService, 'requireVerifiedDataSource'>;
  principal: AuthorizationPrincipal;
  assignmentId: string;
  authorizeReasonScope?: (manager: EntityManager, principal: AuthorizationPrincipal, assignmentId: string) => Promise<boolean>;
}): Promise<{ grantReason: string; revocationReason: string | null }> {
  if (!input.authority) throw new ServiceUnavailableException('Protected authority unavailable');
  const p = input.principal;
  if (!['OPERATOR', 'PRIVILEGED'].includes(p.type) || !p.principalId || !p.sessionId || !p.audience ||
      typeof p.readOnlyPrincipal !== 'boolean' || !input.authorizeReasonScope) {
    throw new ForbiddenException('Eligible audit principal required');
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(p.sessionId) || !uuid.test(input.assignmentId)) {
    throw new ForbiddenException('Invalid assignment');
  }
  const source = await input.authority.requireVerifiedDataSource();
  return source.transaction('SERIALIZABLE', async (manager) => {
    if (manager.connection !== source || !manager.queryRunner?.isTransactionActive ||
        manager.queryRunner.connection !== source || manager.queryRunner.manager !== manager) {
      throw new ServiceUnavailableException('Protected transaction required');
    }
    // Re-read and lock the exact authenticated session before capacity.  This is not
    // bearer-token authentication: the trusted caller must authenticate the token and
    // bind this principal first. A concurrent revocation UPDATE conflicts with the lock.
    const sessions = await manager.query<Array<{ id: string }>>(
      `SELECT id FROM a2_workforce_sessions
        WHERE id=$1 AND principal_id=$2 AND audience=$3 AND status='ACTIVE'
          AND revoked_at IS NULL AND expires_at>clock_timestamp()
        FOR SHARE`,
      [p.sessionId, p.principalId, p.audience],
    );
    if (sessions.length !== 1) throw new ForbiddenException('Reason review unavailable');
    const result = await evaluateCustomerIdentityCapacityInternal(manager, p.principalId,
      ['audit.view', 'audit.search'], [RoleFunctionAccessType.VIEW], 'audit-read');
    if (!result.recognized || !result.allowed ||
        await input.authorizeReasonScope!(manager, p, input.assignmentId) !== true) {
      throw new ForbiddenException('Reason review unavailable');
    }
    // The share lock blocks revocation writes, but passage of time is not a write.
    // Recheck immediately before disclosing and auditing, after the scope callback.
    const live = await manager.query<Array<{ id: string }>>(
      `SELECT id FROM a2_workforce_sessions WHERE id=$1 AND principal_id=$2 AND audience=$3
         AND status='ACTIVE' AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
      [p.sessionId, p.principalId, p.audience],
    );
    if (live.length !== 1) throw new ForbiddenException('Reason review unavailable');
    const rows = await manager.query<Array<{ reason: string; revocation_reason: string | null }>>(
      'SELECT reason, revocation_reason FROM protected_authority.customer_identity_global_assignments WHERE id=$1',
      [input.assignmentId],
    );
    if (rows.length !== 1) throw new NotFoundException('Assignment not found');
    const audit = new AuditService(manager.getRepository(AuditEvent));
    await audit.record(manager, {
      entityType: 'CUSTOMER_IDENTITY_GLOBAL_ASSIGNMENT', entityId: input.assignmentId,
      action: 'CUSTOMER_IDENTITY_REASON_REVIEWED', actor: p.principalId,
    });
    return { grantReason: rows[0]!.reason, revocationReason: rows[0]!.revocation_reason };
  });
}
