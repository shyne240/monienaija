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
