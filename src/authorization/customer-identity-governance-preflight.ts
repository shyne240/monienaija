import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthorizationPrincipal } from './authorization.types';
import type { ProtectedAuthorityService } from './protected-authority.service';

/**
 * Internal preflight seam only. It is intentionally not registered with Nest or any route and
 * cannot authorize a grant, issuance or revocation. The reserved action's unconditional denial
 * remains in place. A future adapter must independently bind an authenticated named human,
 * locked live session, current role assignment, MFA, payload and mutation in one transaction.
 * The evaluator is a trusted future transaction-bound repository, NOT a client callback.
 */
export async function customerIdentityGovernancePreflight(input: {
  authority?: Pick<ProtectedAuthorityService, 'requireVerifiedDataSource'>;
  manager: EntityManager;
  principal: AuthorizationPrincipal;
  functionCodes: readonly string[];
  evaluateCapacity?: (
    manager: EntityManager,
    principalId: string,
    functions: readonly string[],
  ) => Promise<{
    recognized: boolean;
    allowed: boolean;
  }>;
}): Promise<void> {
  if (!input.authority) throw new ServiceUnavailableException('Protected authority unavailable');
  const source = await input.authority.requireVerifiedDataSource();
  if (input.manager.connection !== source ||
    !input.manager.queryRunner?.isTransactionActive ||
    input.manager.queryRunner.manager !== input.manager ||
    input.manager.queryRunner.connection !== source) {
    throw new ServiceUnavailableException('Protected transaction required');
  }
  const p = input.principal;
  if (
    !['OPERATOR', 'PRIVILEGED'].includes(p.type) ||
    p.readOnlyPrincipal !== false ||
    !p.principalId ||
    !p.sessionId
  ) {
    throw new ForbiddenException('Eligible workforce principal required');
  }
  const codes = input.functionCodes;
  if (
    !input.evaluateCapacity ||
    !codes.length ||
    codes.some((code) => !code || code.trim() !== code)
  ) {
    throw new ForbiddenException('Action capacity unavailable');
  }
  const result = await input.evaluateCapacity(input.manager, p.principalId, codes);
  if (result.recognized !== true || result.allowed !== true) {
    throw new ForbiddenException('Action capacity unavailable');
  }
}

/** Comparison only; a stored digest is not evidence of independently verified approval. */
export function requireMatchingCustomerIdentityPayload(expected: string, actual: string): void {
  if (!/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(actual) || expected !== actual) {
    throw new ForbiddenException('Approved payload mismatch');
  }
}
