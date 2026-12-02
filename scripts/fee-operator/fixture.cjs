// The actual journey uses only stock logins. This separate disposable control probes self-review
// and scope changes without adding any role/function to the stock maker.
const { Client } = require('pg');
const { randomUUID } = require('node:crypto');
const { emailFor, principalFor } = require('../local-dev-seed-11-roles.js');
const email = 'fee-control@monienaija.local';
const owner = 'synthetic-fee-walk';
const hiddenClass = 'FEE_DEMO_RETIRED';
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
    await c.query(
      `INSERT INTO customer_classes(reference,code,name,status,enabled,configuration_status,created_by) VALUES($1,$1,'Retired fixture class','DEPRECATED',TRUE,'CONFIGURED',$2)`,
      [hiddenClass, owner],
    );
    const cred = await c.query(
      'INSERT INTO local_admin_credentials(id,email,password_hash,hash_algorithm) SELECT $1,$2,password_hash,hash_algorithm FROM local_admin_credentials WHERE email=$3',
      [randomUUID(), email, emailFor('FINANCE_PREPARER')],
    );
    if (cred.rowCount !== 1) throw Error('Canonical test preparer seed required');
    await c.query(
      `INSERT INTO a2_finance_role_assignments(id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,interim,initiated_scope,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references,record_version) VALUES ($1,'SYNTHETIC-FEE-FINANCE_PREPARER',1,$2,'FINANCE_PREPARER','[]','ACTIVE',true,'SUPER_ADMIN_SCOPE',now(),now()+interval '1 day',$3,now(),'[]','[]',1)`,
      [randomUUID(), principal(), owner],
    );
    const scoped = await c.query(
      `INSERT INTO workforce_institution_assignments(principal_id,institution_id,granted_by) SELECT $1,id,$2 FROM financial_institutions WHERE reference='DEMO-MMO-001' AND deleted_at IS NULL`,
      [principal(), owner],
    );
    if (scoped.rowCount !== 1) throw Error('Missing institution scope fixture');
    await c.query('COMMIT');
    console.log('Seeded isolated self-review/scope controls. Stock maker and grants unchanged.');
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
// Negative control on this harness's disposable cluster only. A stock controller normally has
// platform reach, so revoking an assignment alone would not test the scoped-reader boundary.
async function withAssignedChecker(client, checker, institution, verify) {
  const grant = await client.query(
    `UPDATE authorization_role_functions f SET is_active=false FROM authorization_roles r
     WHERE r.id=f.role_id AND r.role_key='FINANCE_CONTROLLER' AND f.function_code='institution.attribution.view'
       AND f.is_active RETURNING f.id`,
  );
  if (grant.rowCount !== 1) throw Error('Expected the seeded controller platform function');
  try {
    const assignment = await client.query(
      `INSERT INTO workforce_institution_assignments(principal_id,institution_id,granted_by)
       VALUES ($1,$2,'synthetic-applied-card-check') RETURNING id`,
      [checker, institution],
    );
    await verify(async () => {
      const revoked = await client.query(
        `UPDATE workforce_institution_assignments SET status='REVOKED', revoked_at=now(),revoked_by='fixture'
         WHERE id=$1 AND granted_by='synthetic-applied-card-check' AND status='ACTIVE'`,
        [assignment.rows[0].id],
      );
      if (revoked.rowCount !== 1) throw Error('Expected to revoke exactly the fixture assignment');
    });
  } finally {
    await client.query('UPDATE authorization_role_functions SET is_active=true WHERE id=$1', [
      grant.rows[0].id,
    ]);
  }
}
module.exports = { email, connect, hiddenClass, negativeControlRole, withAssignedChecker };
if (require.main === module)
  seed().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
