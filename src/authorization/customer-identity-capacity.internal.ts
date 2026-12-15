import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { RoleFunctionAccessType } from '../authorization-catalogue/authorization-catalogue.enums';

/**
 * Unregistered, action-specific catalogue reader, not an authorization decision by itself.
 * Caller must first verify the protected data source/manager, authenticate a named human and
 * bind a live session, action, payload, scope and mutation on this same transaction. There is
 * deliberately no default mapping and no role grant. Use SERIALIZABLE and retry the entire
 * authoritative transaction on serialization failures; row locks alone do not lock absence.
 * Concurrent writers must use a compatible serialization or common-lock protocol. This reader
 * does not establish that protocol or prove a check/use race is impossible.
 *
 * Reads the existing authoritative assignment/catalogue tables, not principal-provided roles
 * or the legacy allow-on-unknown approval helper. It does not turn the reserved action on.
 */
export async function evaluateCustomerIdentityCapacityInternal(
  manager: EntityManager,
  principalId: string,
  functionCodes: readonly string[],
  accessTypes: readonly RoleFunctionAccessType[],
  purpose: 'mutation' | 'audit-read' = 'mutation',
): Promise<{ recognized: boolean; allowed: boolean }> {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new ServiceUnavailableException('Protected transaction required');
  }
  const validTypes = new Set(Object.values(RoleFunctionAccessType));
  if (
    (purpose !== 'mutation' && purpose !== 'audit-read') ||
    (purpose === 'audit-read' &&
      (functionCodes.some((code) => !['audit.view', 'audit.search'].includes(code)) ||
        accessTypes.some((type) => type !== RoleFunctionAccessType.VIEW))) ||
    !principalId ||
    principalId.trim() !== principalId ||
    !functionCodes.length ||
    functionCodes.some((code) => !code || code.trim() !== code) ||
    !accessTypes.length ||
    accessTypes.some((type) => !validTypes.has(type))
  )
    throw new ForbiddenException('Action capacity unavailable');
  const [isolation] = await manager.query<Array<{ transaction_isolation: string }>>(
    'SHOW transaction_isolation',
  );
  if (isolation?.transaction_isolation !== 'serializable') {
    throw new ServiceUnavailableException('Serializable transaction required');
  }
  const codes = [...new Set(functionCodes)];
  const functions = await manager.query<Array<{ function_code: string }>>(
    `SELECT function_code FROM authorization_functions
      WHERE function_code = ANY($1::varchar[]) AND assignable
        AND v1_status IN ('IMPLEMENTED','PARTIALLY_IMPLEMENTED','BACKEND_ONLY')
      ORDER BY function_code FOR SHARE`,
    [codes],
  );
  if (functions.length !== codes.length) return { recognized: false, allowed: false };
  const roles = await manager.query<Array<{ id: string; read_only: boolean }>>(
    `SELECT r.id, r.read_only FROM a2_finance_role_assignments a
       JOIN authorization_roles r ON r.role_key=a.role_key
      WHERE a.principal_id=$1 AND a.status='ACTIVE' AND a.revoked_at IS NULL
        AND a.effective_from<=CURRENT_TIMESTAMP
        AND a.effective_to>CURRENT_TIMESTAMP AND r.is_active
      ORDER BY r.id, a.id FOR SHARE OF a, r`,
    [principalId],
  );
  if (!roles.length) return { recognized: false, allowed: false };
  const writableRoleIds = [...new Set(roles.filter((r) => purpose === 'audit-read' || !r.read_only).map((r) => r.id))];
  if (!writableRoleIds.length) return { recognized: true, allowed: false };
  const grants = await manager.query<Array<{ function_code: string; access_type: string }>>(
    `SELECT function_code, access_type FROM authorization_role_functions
      WHERE role_id=ANY($1::uuid[]) AND function_code=ANY($2::varchar[]) AND is_active
      ORDER BY role_id, function_code, access_type, id FOR SHARE`,
    [writableRoleIds, codes],
  );
  const accepted = new Set<string>(accessTypes);
  return {
    recognized: true,
    allowed: codes.every((code) =>
      grants.some((g) => g.function_code === code && accepted.has(g.access_type)),
    ),
  };
}
