import { StaffNamesController } from './staff-names.controller';

const KEY = 'http://local:local-admin-credential:abc';
const query = jest.fn(async (sql: string) =>
  sql.includes('local_admin_credentials')
    ? [{ email: 'ada@example.test', key: 'local-admin-credential:abc' }]
    : [],
);
const controller = new StaffNamesController({ query } as never);
const staff = { authorizationPrincipal: { type: 'OPERATOR' } } as never;

describe('staff names', () => {
  beforeEach(() => query.mockClear());
  it('names a staff key and leaves unknown ids out', async () => {
    await expect(controller.names(staff, { ids: [KEY, 'nobody'] })).resolves.toEqual({
      [KEY]: 'ada@example.test',
    });
  });
  it('never looks in the customer tables', async () => {
    await controller.names(staff, { ids: ['11111111-1111-4111-8111-111111111111'] });
    expect(query.mock.calls.every(([sql]) => !/customer/i.test(sql))).toBe(true);
  });
  it('refuses customers, agents and oversized lists', async () => {
    for (const type of ['CUSTOMER', 'AGENT', undefined])
      await expect(
        controller.names({ authorizationPrincipal: { type } } as never, { ids: [KEY] }),
      ).rejects.toThrow('Staff sign-in required');
    await expect(controller.names(staff, { ids: Array(101).fill(KEY) })).rejects.toThrow(
      '1 to 100',
    );
    await expect(controller.names(staff, {})).rejects.toThrow('1 to 100');
  });

  it('answers the same question as a read, for staff who may only read', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const controller = new StaffNamesController({ query } as never);
    await expect(
      controller.read({ authorizationPrincipal: { type: 'OPERATOR' } } as never, 'a,b'),
    ).resolves.toEqual({});
    await expect(
      controller.read({ authorizationPrincipal: { type: 'CUSTOMER' } } as never, 'a'),
    ).rejects.toThrow('Staff sign-in required');
    await expect(
      controller.read({ authorizationPrincipal: { type: 'OPERATOR' } } as never, ''),
    ).rejects.toThrow('ids must be a list');
  });
});
