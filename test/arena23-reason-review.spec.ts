/* eslint-disable @typescript-eslint/require-await */
import type { EntityManager } from 'typeorm';
import type { AuditEventCommand } from '../src/operations/operations.types';
import { AuditService } from '../src/operations/audit.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { reviewCustomerIdentityReasonsInternal as review } from '../src/authorization/customer-identity-reason-review.internal';

describe('unregistered reason review: required audit and transaction boundary', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const principal: AuthorizationPrincipal = { type: 'OPERATOR', principalId: 'auditor', sessionId: '22222222-2222-4222-8222-222222222222', audience: 'internal', readOnlyPrincipal: true, roles: [], scopes: [], customerAccess: 'NONE' };
  const query = jest.fn();
  const manager = { query, getRepository: jest.fn() } as unknown as EntityManager;
  const source = { transaction: jest.fn() };
  Object.assign(manager, { connection: source, queryRunner: { isTransactionActive: true, manager, connection: source } });
  const authority = { requireVerifiedDataSource: async () => source as never };
  const record = jest.spyOn(AuditService.prototype, 'record').mockImplementation(async (managerArg: EntityManager, command: AuditEventCommand) => { void managerArg; void command; return {} as never; });
  const authorizeReasonScope = jest.fn(async () => true);
  const base = { authority, principal, assignmentId: id, authorizeReasonScope };
  beforeEach(() => {
    jest.resetAllMocks();
    source.transaction.mockImplementation(async (_level, fn: (m: EntityManager) => Promise<unknown>) => fn(manager));
    authorizeReasonScope.mockResolvedValue(true);
    record.mockResolvedValue({} as never);
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM a2_workforce_sessions')) return [{ id: principal.sessionId }];
      if (sql === 'SHOW transaction_isolation') return [{ transaction_isolation: 'serializable' }];
      if (sql.includes('FROM authorization_functions')) return [{ function_code: 'audit.search' }, { function_code: 'audit.view' }];
      if (sql.includes('FROM a2_finance_role_assignments')) return [{ id: 'role', read_only: true }];
      if (sql.includes('FROM authorization_role_functions')) return [{ function_code: 'audit.view', access_type: 'VIEW' }, { function_code: 'audit.search', access_type: 'VIEW' }];
      if (sql.includes('customer_identity_global_assignments')) return [{ reason: 'synthetic grant reason', revocation_reason: 'synthetic revoke reason' }];
      throw new Error('Unexpected query');
    });
  });
  it('allows a read-only auditor with both view grants and explicit reason scope, recording reason-free audit', async () => {
    await expect(review(base)).resolves.toEqual({ grantReason: 'synthetic grant reason', revocationReason: 'synthetic revoke reason' });
    expect(record).toHaveBeenCalledWith(manager, { entityType: 'CUSTOMER_IDENTITY_GLOBAL_ASSIGNMENT', entityId: id, action: 'CUSTOMER_IDENTITY_REASON_REVIEWED', actor: 'auditor' });
    expect(JSON.stringify(record.mock.calls[0]![1])).not.toContain('synthetic grant reason');
    expect(JSON.stringify(record.mock.calls[0]![1])).not.toContain('synthetic revoke reason');
  });
  it('denies absent scope, absent permission and unsupported principal before reading reasons', async () => {
    authorizeReasonScope.mockResolvedValue(false);
    await expect(review(base)).rejects.toThrow('Reason review unavailable');
    expect(query.mock.calls.some(([sql]) => String(sql).includes('customer_identity_global_assignments'))).toBe(false);
    expect(record).not.toHaveBeenCalled();
    await expect(review({ ...base, principal: { ...principal, type: 'SERVICE' } })).rejects.toThrow();
    query.mockImplementation(async (sql: string) => sql.includes('a2_workforce_sessions') ? [{ id: principal.sessionId }] : sql.includes('transaction_isolation') ? [{ transaction_isolation: 'serializable' }] : []);
    await expect(review(base)).rejects.toThrow('Reason review unavailable');
  });
  it('rejects absent, revoked, expired, wrong-principal or wrong-audience sessions before capacity or reason reads', async () => {
    query.mockResolvedValueOnce([]);
    await expect(review(base)).rejects.toThrow('Reason review unavailable');
    expect(query).toHaveBeenCalledTimes(1);
    expect(String((query.mock.calls as unknown[][])[0]![0])).toContain('revoked_at IS NULL');
    expect(String((query.mock.calls as unknown[][])[0]![0])).toContain('expires_at>clock_timestamp()');
    expect((query.mock.calls as unknown[][])[0]![1]).toEqual([principal.sessionId, principal.principalId, principal.audience]);
    expect(record).not.toHaveBeenCalled();
  });
  it('does not return on audit failure or a failed transaction commit', async () => {
    record.mockRejectedValueOnce(new Error('audit failed'));
    await expect(review(base)).rejects.toThrow('audit failed');
    source.transaction.mockImplementationOnce(async (_level, fn: (m: EntityManager) => Promise<unknown>) => { await fn(manager); throw new Error('commit failed'); });
    await expect(review(base)).rejects.toThrow('commit failed');
  });
  it('rejects an unrelated manager before any queries', async () => {
    const unrelated = { ...manager, queryRunner: { ...manager.queryRunner, manager: {} } } as unknown as EntityManager;
    source.transaction.mockImplementationOnce(async (_level, fn: (m: EntityManager) => Promise<unknown>) => fn(unrelated));
    await expect(review(base)).rejects.toThrow('Protected transaction required');
    expect(query).not.toHaveBeenCalled();
  });
});
