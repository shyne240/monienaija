// Synthetic identity ONLY in the opt-in disposable database. No seeded credential, grant or
// assignment is updated. The stock preparer does not hold customer.view for class name lookup.
const { Client } = require('pg');
const { randomUUID } = require('node:crypto');
const { emailFor, principalFor } = require('../local-dev-seed-11-roles.js');
const email = 'fee-maker@monienaija.local';
const owner = 'synthetic-fee-walk';
const role = 'FEE_DEMO_CLASS_READER';
const principal = () => principalFor(email, { oidcIssuer: process.env.A2_WORKFORCE_OIDC_ISSUER });
async function connect() {
  const e = process.env;
  if (
    e.NODE_ENV !== 'test' ||
    e.LOCAL_DEV_SEED_CONFIRM !== 'disposable-local-database' ||
    e.DB_HOST !== '127.0.0.1' ||
    e.DB_NAME !== 'disposable_a11_fee' ||
    !e.A2_WORKFORCE_OIDC_ISSUER
  )
    throw Error('Refusing: dedicated loopback disposable fee fixture required.');
  const client = new Client({
    host: e.DB_HOST,
    port: Number(e.DB_PORT),
    database: e.DB_NAME,
    user: e.DB_USER,
    password: e.DB_PASSWORD,
  });
  await client.connect();
  return client;
}
async function seed() {
  const c = await connect();
  try {
    await c.query('BEGIN');
    const {
      rows: [r],
    } = await c.query(
      'INSERT INTO authorization_roles(role_key,display_name,description,read_only,created_by) VALUES ($1,$2,$3,true,$4) RETURNING id',
      [role, 'Fee fixture class catalogue reader', 'Synthetic: read customer class choices', owner],
    );
    await c.query(
      "INSERT INTO authorization_role_functions(role_id,function_code,access_type,assigned_by) VALUES ($1,'customer.view','VIEW',$2)",
      [r.id, owner],
    );
    const cred = await c.query(
      'INSERT INTO local_admin_credentials(id,email,password_hash,hash_algorithm) SELECT $1,$2,password_hash,hash_algorithm FROM local_admin_credentials WHERE email=$3',
      [randomUUID(), email, emailFor('FINANCE_PREPARER')],
    );
    if (cred.rowCount !== 1) throw Error('Canonical test preparer seed required');
    for (const key of ['FINANCE_PREPARER', role])
      await c.query(
        `INSERT INTO a2_finance_role_assignments(id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,interim,initiated_scope,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references,record_version) VALUES ($1,$2,1,$3,$4,'[]','ACTIVE',true,'SUPER_ADMIN_SCOPE',now(),now()+interval '1 day',$5,now(),'[]','[]',1)`,
        [randomUUID(), `SYNTHETIC-FEE-${key}`, principal(), key, owner],
      );
    await c.query('COMMIT');
    console.log('Synthetic fee maker seeded (preparer + class catalogue read).');
  } catch (err) {
    await c.query('ROLLBACK');
    throw err;
  } finally {
    await c.end();
  }
}
// Negative control only: same synthetic person, fresh authorized checker session after a role
// handoff. Never holds both finance roles simultaneously. Restore in finally; no other rows.
async function negativeControlRole(client, from, to) {
  if (
    !['FINANCE_PREPARER', 'FINANCE_CONTROLLER'].includes(from) ||
    !['FINANCE_PREPARER', 'FINANCE_CONTROLLER'].includes(to)
  )
    throw Error('Unexpected fixture role');
  const q = await client.query(
    "UPDATE a2_finance_role_assignments SET role_key=$1 WHERE assignment_reference='SYNTHETIC-FEE-FINANCE_PREPARER' AND assigned_by=$2 AND principal_id=$3 AND role_key=$4",
    [to, owner, principal(), from],
  );
  if (q.rowCount !== 1) throw Error('Refused fixture role handoff');
}
module.exports = { email, connect, negativeControlRole };
if (require.main === module)
  seed().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
