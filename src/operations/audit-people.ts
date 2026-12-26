import { completePhone, ownsPhoneSql } from '../customer-registration/phone-search';

type Query = <T>(sql: string, parameters?: unknown[]) => Promise<T>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_ADMIN = ':local-admin-credential:';
const LOCAL_ADMIN_KEY = `'local-admin-credential:' || substr(encode(sha256(convert_to(identity_email, 'UTF8')), 'hex'), 1, 32)`;

/** Names for the customers and staff behind a page of activity. Unknown ids are left out. */
export async function namePeople(query: Query, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const uuids = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (uuids.length > 0) {
    const rows = await query<Array<{ id: string; name: string | null }>>(
      `SELECT c.id::text AS id, COALESCE(p.display_name, p.legal_name) AS name
         FROM customers c
         LEFT JOIN customer_profiles p ON p.customer_id = c.id AND p.deleted_at IS NULL
        WHERE c.id = ANY($1::uuid[])
        UNION ALL
       SELECT id::text, username FROM support_workforce_users WHERE id = ANY($1::uuid[])`,
      [uuids],
    );
    for (const row of rows) if (row.name) names.set(row.id, row.name);
  }
  const admins = [...new Set(ids.filter((id) => id.includes(LOCAL_ADMIN)))];
  if (admins.length > 0) {
    const rows = await query<Array<{ email: string; key: string }>>(
      `SELECT email, ${LOCAL_ADMIN_KEY} AS key FROM local_admin_credentials`,
    );
    for (const id of admins) {
      const key = id.slice(id.indexOf(LOCAL_ADMIN) + 1);
      const match = rows.find((row) => row.key === key);
      if (match) names.set(id, match.email);
    }
  }
  return names;
}

/** Names of staff only. Customer ids are never looked up here, so the caller learns nothing about them. */
export async function nameStaff(query: Query, ids: string[]): Promise<Map<string, string>> {
  const names = await namePeople(
    query,
    ids.filter((id) => id.includes(LOCAL_ADMIN)),
  );
  const uuids = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (uuids.length > 0)
    for (const row of await query<Array<{ id: string; name: string | null }>>(
      `SELECT id::text, username AS name FROM support_workforce_users WHERE id = ANY($1::uuid[])`,
      [uuids],
    ))
      if (row.name) names.set(row.id, row.name);
  return names;
}

/** Turns a phone number, customer name or staff name into the ids activity is recorded under. */
export async function findPeople(query: Query, term: string): Promise<string[]> {
  const phone = completePhone(term);
  const like = `%${term.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
  const customers = await query<Array<{ id: string }>>(
    phone
      ? `SELECT c.id::text AS id FROM customers c WHERE ${ownsPhoneSql('c.id', '$1')} LIMIT 50`
      : `SELECT p.customer_id::text AS id FROM customer_profiles p
          WHERE p.deleted_at IS NULL
            AND (p.display_name ILIKE $1 ESCAPE '\\' OR p.legal_name ILIKE $1 ESCAPE '\\')
          LIMIT 50`,
    [phone ?? like],
  );
  if (phone) return customers.map((row) => row.id);
  const staff = await query<Array<{ id: string }>>(
    `SELECT id::text AS id FROM support_workforce_users WHERE username ILIKE $1 ESCAPE '\\'
      UNION ALL
     SELECT DISTINCT a.principal_id FROM a2_finance_role_assignments a
       JOIN local_admin_credentials l
         ON a.principal_id LIKE '%:' || ${LOCAL_ADMIN_KEY.replace('identity_email', 'l.identity_email')}
      WHERE l.email ILIKE $1 ESCAPE '\\'
      LIMIT 50`,
    [like],
  );
  return [...customers, ...staff].map((row) => row.id);
}
