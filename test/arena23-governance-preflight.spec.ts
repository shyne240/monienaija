/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/unbound-method */
import type { EntityManager } from 'typeorm';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import {
  customerIdentityGovernancePreflight,
  requireMatchingCustomerIdentityPayload,
} from '../src/authorization/customer-identity-governance-preflight';
import { reviewCustomerIdentityReasonsInternal } from '../src/authorization/customer-identity-reason-review.internal';

describe('customer identity internal preflight (doubled connection; NOT governance acceptance)', () => {
  const source = {};
  const manager = {
    connection: source,
    queryRunner: { isTransactionActive: true },
    query: jest.fn(),
  } as unknown as EntityManager;
  const principal: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: 'synthetic-human',
    sessionId: 'synthetic-session',
    readOnlyPrincipal: false,
    roles: [],
    scopes: [],
    customerAccess: 'NONE',
  };
  const authority = { requireVerifiedDataSource: jest.fn(async () => source as never) };
  const evaluate = jest.fn(async () => ({ recognized: true, allowed: true }));
  const base = {
    authority,
    manager,
    principal,
    functionCodes: ['synthetic.function'],
    evaluateCapacity: evaluate,
  };
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires the configured verified authority, even for an empty function list', async () => {
    await expect(
      customerIdentityGovernancePreflight({ ...base, authority: undefined }),
    ).rejects.toThrow('Protected authority unavailable');
    await expect(
      customerIdentityGovernancePreflight({
        ...base,
        authority: {
          requireVerifiedDataSource: async () => {
            throw new Error('unverified');
          },
        },
      }),
    ).rejects.toThrow('unverified');
  });
  it('rejects a different source and an inactive transaction before evaluating capacity', async () => {
    const wrong = {
      ...manager,
      connection: {},
      queryRunner: { isTransactionActive: true },
    } as unknown as EntityManager;
    const inactive = {
      ...manager,
      queryRunner: { isTransactionActive: false },
    } as unknown as EntityManager;
    await expect(customerIdentityGovernancePreflight({ ...base, manager: wrong })).rejects.toThrow(
      'Protected transaction required',
    );
    await expect(
      customerIdentityGovernancePreflight({ ...base, manager: inactive }),
    ).rejects.toThrow('Protected transaction required');
    expect(evaluate).not.toHaveBeenCalled();
  });
  it.each([
    { type: 'SERVICE', readOnlyPrincipal: false },
    { type: 'OPERATOR', readOnlyPrincipal: true },
    { type: 'OPERATOR', readOnlyPrincipal: undefined },
  ] as const)('denies ineligible principal %o', async (p) => {
    await expect(
      customerIdentityGovernancePreflight({ ...base, principal: { ...principal, ...p } }),
    ).rejects.toThrow('Eligible workforce principal required');
  });
  it('denies missing and unrecognized capacity, never treating unknown as allowed', async () => {
    await expect(
      customerIdentityGovernancePreflight({ ...base, functionCodes: [] }),
    ).rejects.toThrow('Action capacity unavailable');
    await expect(
      customerIdentityGovernancePreflight({ ...base, evaluateCapacity: undefined }),
    ).rejects.toThrow('Action capacity unavailable');
    await expect(
      customerIdentityGovernancePreflight({
        ...base,
        evaluateCapacity: async () => ({ recognized: false, allowed: true }),
      }),
    ).rejects.toThrow('Action capacity unavailable');
    await expect(
      customerIdentityGovernancePreflight({
        ...base,
        evaluateCapacity: async () => ({ recognized: true, allowed: false }),
      }),
    ).rejects.toThrow('Action capacity unavailable');
  });
  it('passes the same transaction to a trusted evaluator; it does not grant authority', async () => {
    await customerIdentityGovernancePreflight(base);
    expect(evaluate).toHaveBeenCalledWith(manager, principal.principalId, ['synthetic.function']);
  });
  it('rejects mismatching or malformed payload digests', () => {
    expect(() => requireMatchingCustomerIdentityPayload('a'.repeat(64), 'b'.repeat(64))).toThrow(
      'Approved payload mismatch',
    );
    expect(() => requireMatchingCustomerIdentityPayload('x', 'x')).toThrow(
      'Approved payload mismatch',
    );
    expect(() =>
      requireMatchingCustomerIdentityPayload('a'.repeat(64), 'a'.repeat(64)),
    ).not.toThrow();
  });
  it('does not read reasons when audit capacity is missing or unrecognized', async () => {
    const recordAccess = jest.fn();
    await expect(
      reviewCustomerIdentityReasonsInternal({
        authority,
        manager,
        principal,
        assignmentId: '11111111-1111-4111-8111-111111111111',
        evaluateAuditCapacity: async () => ({ recognized: false, allowed: true }),
        recordAccess,
      }),
    ).rejects.toThrow();
    expect(manager.query).not.toHaveBeenCalled();
    expect(recordAccess).not.toHaveBeenCalled();
  });
  it('returns reasons only after authorized review and a reason-free access audit', async () => {
    (manager.query as jest.Mock).mockResolvedValueOnce([
      { reason: 'synthetic grant', revocation_reason: 'synthetic revoke' },
    ]);
    const recordAccess = jest.fn(async () => undefined);
    const result = await reviewCustomerIdentityReasonsInternal({
      authority,
      manager,
      principal,
      assignmentId: '11111111-1111-4111-8111-111111111111',
      evaluateAuditCapacity: evaluate,
      recordAccess,
    });
    expect(result).toEqual({
      grantReason: 'synthetic grant',
      revocationReason: 'synthetic revoke',
    });
    expect(recordAccess).toHaveBeenCalledWith(manager, {
      assignmentId: '11111111-1111-4111-8111-111111111111',
      actor: 'synthetic-human',
    });
  });
  it('does not return reasons if access audit fails', async () => {
    (manager.query as jest.Mock).mockResolvedValueOnce([
      { reason: 'synthetic grant', revocation_reason: null },
    ]);
    await expect(
      reviewCustomerIdentityReasonsInternal({
        authority,
        manager,
        principal,
        assignmentId: '11111111-1111-4111-8111-111111111111',
        evaluateAuditCapacity: evaluate,
        recordAccess: async () => {
          throw new Error('audit failed');
        },
      }),
    ).rejects.toThrow('audit failed');
  });
});
