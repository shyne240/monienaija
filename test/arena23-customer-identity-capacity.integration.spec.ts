import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { RoleFunctionAccessType as Access } from '../src/authorization-catalogue/authorization-catalogue.enums';
import { evaluateCustomerIdentityCapacityInternal as evaluate } from '../src/authorization/customer-identity-capacity.internal';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

/** Owner-level synthetic fixtures test SQL/locks only, NOT protected-source governance acceptance. */
describe('closed customer identity capacity SQL (disposable PostgreSQL)', () => {
  let ds: DataSource;
  let principal: string;
  let assignment: string;
  beforeAll(async () => {
    ds = await createIntegrationDataSource('a23capacity');
    await truncateAllTables(ds);
    principal = `synthetic-${randomUUID()}`;
    assignment = randomUUID();
    await ds.query(
      `INSERT INTO a2_finance_role_assignments
      (id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,initiated_scope,interim,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references)
      VALUES ($1,$2,1,$2,'SUPER_ADMIN','[]','ACTIVE','SUPER_ADMIN_SCOPE',true,now()-interval '1 minute',now()+interval '1 hour','synthetic',now(),'[]','[]')`,
      [assignment, principal],
    );
  }, 180000);
  afterAll(async () => {
    if (ds) await destroyIntegrationDataSource(ds);
  }, 60000);
  it('recognizes only real active functions and access types on the same serializable manager', async () => {
    await ds.transaction('SERIALIZABLE', async (m) => {
      await expect(
        evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE]),
      ).resolves.toEqual({ recognized: true, allowed: true });
      await expect(
        evaluate(m, principal, ['customer.credentials.issue'], [Access.APPROVE]),
      ).resolves.toEqual({ recognized: true, allowed: false });
      await expect(
        evaluate(m, principal, ['synthetic.unknown'], [Access.EXECUTE]),
      ).resolves.toEqual({ recognized: false, allowed: false });
      await expect(
        evaluate(m, 'synthetic-no-roles', ['customer.credentials.issue'], [Access.EXECUTE]),
      ).resolves.toEqual({ recognized: false, allowed: false });
    });
  });
  it('honors catalogue function and assignment lifecycle even with stale grants', async () => {
    const runner = ds.createQueryRunner();
    await runner.connect(); await runner.startTransaction('SERIALIZABLE');
    try {
      const m = runner.manager;
      const codes: Array<{function_code: string; assignable: boolean; v1_status: string}> = await m.query(
        "SELECT function_code,assignable,v1_status FROM authorization_functions WHERE function_code=ANY($1::text[]) ORDER BY function_code",
        [['audit.export', 'customer.credentials.issue']],
      );
      expect(codes).toEqual([
        { function_code: 'audit.export', assignable: false, v1_status: 'FUTURE' },
        { function_code: 'customer.credentials.issue', assignable: true, v1_status: 'PARTIALLY_IMPLEMENTED' },
      ]);
      await m.query(`INSERT INTO authorization_role_functions (role_id,function_code,access_type,is_active,assigned_at)
        SELECT id,'audit.export','VIEW',true,now() FROM authorization_roles WHERE role_key='SUPER_ADMIN'`);
      await expect(evaluate(m, principal, ['audit.export'], [Access.VIEW])).resolves.toEqual({ recognized: false, allowed: false });
      await m.query("UPDATE authorization_functions SET assignable=true WHERE function_code='audit.export'");
      await expect(evaluate(m, principal, ['audit.export'], [Access.VIEW])).resolves.toEqual({ recognized: false, allowed: false });
      await m.query("UPDATE authorization_functions SET v1_status='OUT_OF_V1_SCOPE' WHERE function_code='audit.export'");
      await expect(evaluate(m, principal, ['audit.export'], [Access.VIEW])).resolves.toEqual({ recognized: false, allowed: false });
      await m.query("UPDATE authorization_functions SET assignable=false WHERE function_code='customer.credentials.issue'");
      await expect(evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE])).resolves.toEqual({ recognized: false, allowed: false });
      await m.query("UPDATE authorization_functions SET assignable=true, v1_status='BACKEND_ONLY' WHERE function_code='customer.credentials.issue'");
      await expect(evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE])).resolves.toEqual({ recognized: true, allowed: true });
      await m.query("UPDATE authorization_role_functions SET is_active=false WHERE function_code='customer.credentials.issue' AND role_id=(SELECT id FROM authorization_roles WHERE role_key='SUPER_ADMIN')");
      await expect(evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE])).resolves.toEqual({ recognized: true, allowed: false });
      await m.query("UPDATE authorization_role_functions SET is_active=true WHERE function_code='customer.credentials.issue' AND role_id=(SELECT id FROM authorization_roles WHERE role_key='SUPER_ADMIN')");
      await m.query("UPDATE authorization_roles SET is_active=false WHERE role_key='SUPER_ADMIN'");
      await expect(evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE])).resolves.toEqual({ recognized: false, allowed: false });
      await m.query("UPDATE authorization_roles SET is_active=true WHERE role_key='SUPER_ADMIN'");
      await m.query('UPDATE a2_finance_role_assignments SET revoked_at=now() WHERE id=$1', [assignment]);
      await expect(evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE])).resolves.toEqual({ recognized: false, allowed: false });
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });
  it('holds a share lock against concurrent role revocation until the decision transaction ends', async () => {
    const first = ds.createQueryRunner(),
      second = ds.createQueryRunner();
    await first.connect();
    await second.connect();
    try {
      await first.startTransaction('SERIALIZABLE');
      expect(
        await evaluate(first.manager, principal, ['customer.credentials.issue'], [Access.EXECUTE]),
      ).toEqual({ recognized: true, allowed: true });
      await second.startTransaction();
      await second.query("SET LOCAL lock_timeout = '200ms'");
      await expect(
        second.query("UPDATE a2_finance_role_assignments SET status='REVOKED' WHERE id=$1", [
          assignment,
        ]),
      ).rejects.toThrow(/lock timeout/i);
      await second.rollbackTransaction();
      await first.commitTransaction();
      await second.startTransaction();
      await second.query("UPDATE a2_finance_role_assignments SET status='REVOKED' WHERE id=$1", [
        assignment,
      ]);
      await second.commitTransaction();
      await ds.transaction('SERIALIZABLE', async (m) => {
        await expect(
          evaluate(m, principal, ['customer.credentials.issue'], [Access.EXECUTE]),
        ).resolves.toEqual({ recognized: false, allowed: false });
      });
    } finally {
      if (second.isTransactionActive) await second.rollbackTransaction();
      if (first.isTransactionActive) await first.rollbackTransaction();
      await second.release();
      await first.release();
    }
  }, 30000);
});
