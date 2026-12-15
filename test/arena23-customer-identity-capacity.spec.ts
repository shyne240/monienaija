import type { EntityManager } from 'typeorm';
import { RoleFunctionAccessType as Access } from '../src/authorization-catalogue/authorization-catalogue.enums';
import { evaluateCustomerIdentityCapacityInternal as evaluate } from '../src/authorization/customer-identity-capacity.internal';

/** Doubled transaction tests: not a human/session or governance acceptance test. */
describe('closed customer identity catalogue capacity reader', () => {
  const query = jest.fn();
  const manager = { query, queryRunner: { isTransactionActive: true } } as unknown as EntityManager;
  beforeEach(() => {
    query.mockReset();
  });
  function response(
    functions: string[],
    roles: Array<{ id: string; read_only: boolean }>,
    grants: Array<{ function_code: string; access_type: string }>,
  ) {
    query.mockResolvedValueOnce([{ transaction_isolation: 'serializable' }]);
    query.mockResolvedValueOnce(functions.map((function_code) => ({ function_code })));
    if (functions.length === 2) query.mockResolvedValueOnce(roles);
    if (roles.some((r) => !r.read_only) && functions.length === 2)
      query.mockResolvedValueOnce(grants);
  }
  const codes = ['synthetic.one', 'synthetic.two'];
  it('rejects inactive transactions and invalid or missing action configuration before querying', async () => {
    await expect(
      evaluate({ queryRunner: { isTransactionActive: false } } as EntityManager, 'human', codes, [
        Access.INITIATE,
      ]),
    ).rejects.toThrow('Protected transaction required');
    await expect(evaluate(manager, 'human', [], [Access.INITIATE])).rejects.toThrow(
      'Action capacity unavailable',
    );
    await expect(evaluate(manager, 'human', codes, [])).rejects.toThrow(
      'Action capacity unavailable',
    );
    await expect(evaluate(manager, ' human ', codes, [Access.INITIATE])).rejects.toThrow(
      'Action capacity unavailable',
    );
    await expect(evaluate(manager, 'human', codes, ['BOGUS' as Access])).rejects.toThrow(
      'Action capacity unavailable',
    );
    expect(query).not.toHaveBeenCalled();
  });
  it('requires serializable isolation before reading capacity', async () => {
    query.mockResolvedValueOnce([{ transaction_isolation: 'read committed' }]);
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).rejects.toThrow(
      'Serializable transaction required',
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('fails unknown functions and unrecognized roles closed', async () => {
    response(['synthetic.one'], [], []);
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).resolves.toEqual({
      recognized: false,
      allowed: false,
    });
    response(codes, [], []);
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).resolves.toEqual({
      recognized: false,
      allowed: false,
    });
  });
  it('never treats read-only roles or the wrong access type as mutation authority', async () => {
    response(codes, [{ id: 'read-only', read_only: true }], []);
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).resolves.toEqual({
      recognized: true,
      allowed: false,
    });
    response(
      codes,
      [{ id: 'writable', read_only: false }],
      [
        { function_code: codes[0]!, access_type: Access.APPROVE },
        { function_code: codes[1]!, access_type: Access.INITIATE },
      ],
    );
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).resolves.toEqual({
      recognized: true,
      allowed: false,
    });
  });
  it('requires every configured function and permits only explicitly allowed access types', async () => {
    response(
      codes,
      [{ id: 'writable', read_only: false }],
      [
        { function_code: codes[0]!, access_type: Access.INITIATE },
        { function_code: codes[1]!, access_type: Access.EXECUTE },
      ],
    );
    await expect(
      evaluate(manager, 'human', codes, [Access.INITIATE, Access.EXECUTE]),
    ).resolves.toEqual({ recognized: true, allowed: true });
    expect(query).toHaveBeenCalledTimes(4);
    for (const [sql] of query.mock.calls.slice(1)) expect(sql).toContain('FOR SHARE');
  });
  it('propagates database errors and never turns them into permission', async () => {
    query
      .mockResolvedValueOnce([{ transaction_isolation: 'serializable' }])
      .mockRejectedValueOnce(new Error('synthetic database failure'));
    await expect(evaluate(manager, 'human', codes, [Access.INITIATE])).rejects.toThrow(
      'synthetic database failure',
    );
  });
});
