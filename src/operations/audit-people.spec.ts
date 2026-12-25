import { findPeople, namePeople } from './audit-people';

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const ADMIN = 'http://127.0.0.1:9/local:local-admin-credential:abc';

describe('activity log people', () => {
  test('names customers and staff, and leaves unknown ids out', async () => {
    const query = jest.fn(async (sql: string) =>
      sql.includes('local_admin_credentials')
        ? [{ email: 'setup@monienaija.local', key: 'local-admin-credential:abc' }]
        : [{ id: CUSTOMER, name: 'Ada Tester' }],
    );
    const names = await namePeople(query as never, [CUSTOMER, ADMIN, 'internal']);
    expect([...names]).toEqual([
      [CUSTOMER, 'Ada Tester'],
      [ADMIN, 'setup@monienaija.local'],
    ]);
  });

  test('does not touch the database when nothing can be named', async () => {
    const query = jest.fn();
    expect((await namePeople(query as never, ['internal', ''])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  test('a whole phone number is matched as a phone, never as a name', async () => {
    const query = jest.fn(async () => [{ id: CUSTOMER }]);
    expect(await findPeople(query as never, '0803 123 4567')).toEqual([CUSTOMER]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('customer_contact_methods'), [
      '8031234567',
    ]);
  });

  test('wildcards typed by staff are searched literally', async () => {
    const query = jest.fn(async () => []);
    await findPeople(query as never, 'A%_');
    expect(query).toHaveBeenCalledWith(expect.any(String), ['%A\\%\\_%']);
  });
});
