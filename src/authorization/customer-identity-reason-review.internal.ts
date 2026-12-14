import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthorizationPrincipal } from './authorization.types';
import type { ProtectedAuthorityService } from './protected-authority.service';
import { customerIdentityGovernancePreflight } from './customer-identity-governance-preflight';

/**
 * Unregistered internal seam: no controller, provider or production endpoint exposes it.
 * The capacity evaluator and audit recorder must be trusted, transaction-bound services; this
 * is not yet a complete verified-human/session authorization path. No reason is sent to audit.
 */
export async function reviewCustomerIdentityReasonsInternal(input: {
  authority?: Pick<ProtectedAuthorityService, 'requireVerifiedDataSource'>;
  manager: EntityManager;
  principal: AuthorizationPrincipal;
  assignmentId: string;
  evaluateAuditCapacity?: (
    manager: EntityManager,
    principalId: string,
    functions: readonly string[],
  ) => Promise<{ recognized: boolean; allowed: boolean }>;
  recordAccess: (
    manager: EntityManager,
    event: { assignmentId: string; actor: string },
  ) => Promise<void>;
}): Promise<{ grantReason: string; revocationReason: string | null }> {
  await customerIdentityGovernancePreflight({
    authority: input.authority,
    manager: input.manager,
    principal: input.principal,
    functionCodes: ['audit.view'],
    evaluateCapacity: input.evaluateAuditCapacity,
  });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.assignmentId)) {
    throw new ForbiddenException('Invalid assignment');
  }
  const rows = await input.manager.query<
    Array<{ reason: string; revocation_reason: string | null }>
  >(
    'SELECT reason, revocation_reason FROM protected_authority.customer_identity_global_assignments WHERE id=$1',
    [input.assignmentId],
  );
  if (rows.length !== 1) throw new NotFoundException('Assignment not found');
  await input.recordAccess(input.manager, {
    assignmentId: input.assignmentId,
    actor: input.principal.principalId,
  });
  return { grantReason: rows[0]!.reason, revocationReason: rows[0]!.revocation_reason };
}
