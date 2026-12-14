import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/** These direct owner-level inserts are test fixtures, NOT a working approval or grant path. */
describe('Arena 23 global identity scope storage constraints', () => {
  let ds: DataSource;
  beforeAll(async () => {
    ds = await createIntegrationDataSource('a23scopestore');
  }, 180_000);
  afterAll(async () => {
    if (ds) await destroyIntegrationDataSource(ds);
  }, 60_000);

  // Synthetic owner-inserted decisions test database constraints only. They are not a
  // governance acceptance fixture and deliberately do not prove operator authorization.
  async function fixtureApproval(duration = '1 hour'): Promise<string> {
    const id = randomUUID();
    const checkerSession = randomUUID();
    await ds.query(
      `INSERT INTO privileged_action_approvals
      (id, action_type, resource_type, resource_id, action_fingerprint, policy, approval_scope,
       requester_principal_id, requester_session_id, reason, status, requested_at, expires_at)
      VALUES ($1,'CUSTOMER_IDENTITY_GLOBAL_GRANT','WORKFORCE_PRINCIPAL','subject',repeat('a',64),
              jsonb_build_object('requestDetails',jsonb_build_object(
                'validFrom','2026-01-01T00:00:00Z',
                'expiresAt', ('2026-01-01T00:00:00Z'::timestamptz+$2::interval))),
              'fixture','maker',gen_random_uuid(),'synthetic reason','REQUESTED',clock_timestamp(),clock_timestamp()+interval '1 hour')`,
      [id, duration],
    );
    await ds.query(
      `INSERT INTO protected_authority.checker_decisions
      (approval_id, action_type, action_fingerprint, payload_digest, decision, checker_principal_id,
       checker_session_id, assurance_level, decided_at, expires_at)
      SELECT id, action_type, action_fingerprint, protected_authority.approval_payload_digest(id),
       'APPROVED','checker',$2,'MFA',clock_timestamp(),expires_at FROM privileged_action_approvals WHERE id=$1`,
      [id, checkerSession],
    );
    await ds.query(
      `UPDATE privileged_action_approvals SET status='APPROVED', approved_by='checker', approver_session_id=$2, approved_at=clock_timestamp() WHERE id=$1`,
      [id, checkerSession],
    );
    await ds.query(
      `INSERT INTO protected_authority.approval_consumptions
      (approval_id,payload_digest,executor_principal_id,executor_session_id,consumed_at)
      SELECT id,protected_authority.approval_payload_digest(id),'checker',$2,clock_timestamp() FROM privileged_action_approvals WHERE id=$1`,
      [id, checkerSession],
    );
    await ds.query(
      `UPDATE privileged_action_approvals SET status='CONSUMED', consumed_at=clock_timestamp() WHERE id=$1`,
      [id],
    );
    return id;
  }

  async function insertScope(approvalId: string, maker: string, checker: string, duration: string) {
    return ds.query<unknown>(
      `INSERT INTO protected_authority.customer_identity_global_assignments
       (principal_id, reason, maker_principal_id, checker_principal_id, approval_id, valid_from, expires_at)
       VALUES ('subject','synthetic reason',$1,$2,$3, '2026-01-01T00:00:00Z',
               '2026-01-01T00:00:00Z'::timestamptz + $4::interval)`,
      [maker, checker, approvalId, duration],
    );
  }

  it('refuses a grant backed only by an approval ID and caller-supplied names', async () => {
    const id = randomUUID();
    await ds.query(
      `INSERT INTO privileged_action_approvals
      (id, action_type, resource_type, resource_id, action_fingerprint, policy, approval_scope,
       requester_principal_id, requester_session_id, reason, status, requested_at, expires_at)
      VALUES ($1,'CUSTOMER_IDENTITY_GLOBAL_GRANT','WORKFORCE_PRINCIPAL','subject',repeat('a',64),
        jsonb_build_object('requestDetails',jsonb_build_object('validFrom','2026-01-01T00:00:00Z','expiresAt','2026-01-01T01:00:00Z')),
        'fixture','maker',gen_random_uuid(),'synthetic reason','REQUESTED',clock_timestamp(),clock_timestamp()+interval '1 hour')`,
      [id],
    );
    await expect(
      ds.query(
        `UPDATE privileged_action_approvals SET status='APPROVED', approved_by='checker', approver_session_id=$2 WHERE id=$1`,
        [id, randomUUID()],
      ),
    ).rejects.toThrow('Protected approval lacks independent decision');
    await expect(insertScope(id, 'maker', 'checker', '1 hour')).rejects.toThrow(
      'Global identity grant lacks matching protected approval',
    );
    const selfSession = randomUUID();
    await ds.query(
      `INSERT INTO protected_authority.checker_decisions
      (approval_id, action_type, action_fingerprint, payload_digest, decision, checker_principal_id,
       checker_session_id, assurance_level, decided_at, expires_at)
      SELECT id, action_type, action_fingerprint, protected_authority.approval_payload_digest(id),
       'APPROVED','maker',$2,'MFA',clock_timestamp(),expires_at FROM privileged_action_approvals WHERE id=$1`,
      [id, selfSession],
    );
    await expect(
      ds.query(
        `UPDATE privileged_action_approvals SET status='APPROVED', approved_by='maker', approver_session_id=$2 WHERE id=$1`,
        [id, selfSession],
      ),
    ).rejects.toThrow('Protected approval lacks independent decision');
  });

  it('enforces explicit positive expiry of at most 24 hours and distinct canonical maker/checker', async () => {
    const overlong = await fixtureApproval('24 hours 1 second');
    const zero = await fixtureApproval('0 seconds');
    const id = await fixtureApproval('24 hours');
    await expect(insertScope(overlong, 'maker', 'checker', '24 hours 1 second')).rejects.toThrow();
    await expect(insertScope(zero, 'maker', 'checker', '0 seconds')).rejects.toThrow();
    await expect(insertScope(id, 'maker', 'maker', '24 hours')).rejects.toThrow();
    await expect(insertScope(id, 'maker', ' maker ', '24 hours')).rejects.toThrow();
    // Valid independent evidence with a different window is not transferable to this grant.
    await expect(insertScope(id, 'maker', 'checker', '23 hours')).rejects.toThrow(
      'Global identity grant lacks matching protected approval',
    );
    await expect(insertScope(id, 'maker', 'checker', '24 hours')).resolves.toBeDefined();
    const assignments = 'protected_authority.customer_identity_global_assignments';
    await expect(
      ds.query(
        `UPDATE ${assignments} SET expires_at=expires_at + interval '1 second' WHERE approval_id=$1`,
        [id],
      ),
    ).rejects.toThrow();
    await expect(
      ds.query(`DELETE FROM ${assignments} WHERE approval_id=$1`, [id]),
    ).rejects.toThrow();
    await ds.query(
      `UPDATE ${assignments} SET revoked_at=clock_timestamp(), revoked_by='operator', revocation_reason='synthetic revocation' WHERE approval_id=$1`,
      [id],
    );
    await expect(
      ds.query(
        `UPDATE ${assignments} SET revoked_at=NULL, revoked_by=NULL, revocation_reason=NULL WHERE approval_id=$1`,
        [id],
      ),
    ).rejects.toThrow();
    await expect(
      ds.query(`UPDATE ${assignments} SET revocation_reason='changed' WHERE approval_id=$1`, [id]),
    ).rejects.toThrow();
  });

  it('serializes conditional revocation and rolls back a revoked row when its transaction fails', async () => {
    const id = await fixtureApproval();
    await insertScope(id, 'maker', 'checker', '1 hour');
    await expect(
      ds.transaction(async (manager) => {
        await manager.query(
          `UPDATE protected_authority.customer_identity_global_assignments
        SET revoked_at=clock_timestamp(), revoked_by='operator', revocation_reason='synthetic rollback'
        WHERE approval_id=$1 AND revoked_at IS NULL`,
          [id],
        );
        throw new Error('synthetic persistence failure');
      }),
    ).rejects.toThrow('synthetic persistence failure');
    const [unchanged] = await ds.query<Array<{ revoked_at: Date | null }>>(
      `SELECT revoked_at FROM protected_authority.customer_identity_global_assignments WHERE approval_id=$1`,
      [id],
    );
    expect(unchanged!.revoked_at).toBeNull();
    const results = await Promise.all(
      ['one', 'two'].map((actor) =>
        ds.query(
          `WITH updated AS (UPDATE protected_authority.customer_identity_global_assignments
       SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='synthetic revocation'
       WHERE approval_id=$1 AND revoked_at IS NULL RETURNING id) SELECT id FROM updated`,
          [id, actor],
        ),
      ),
    );
    expect(results.map((rows: unknown[]) => rows.length).sort()).toEqual([0, 1]);
    const history = await ds.query<Array<{ action: string; reason_digest: string }>>(
      `SELECT action, reason_digest FROM protected_authority.customer_identity_global_history WHERE approval_id=$1 ORDER BY recorded_at`,
      [id],
    );
    expect(history.map((row: { action: string }) => row.action)).toEqual(['GRANTED', 'REVOKED']);
    expect(JSON.stringify(history)).not.toContain('synthetic');
    await expect(
      ds.query(
        `DELETE FROM protected_authority.customer_identity_global_history WHERE approval_id=$1`,
        [id],
      ),
    ).rejects.toThrow();
  });

  it('rolls back the assignment when the required storage-history insert fails', async () => {
    const id = await fixtureApproval();
    await ds.query(
      `CREATE FUNCTION protected_authority.a23_test_reject_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic history failure'; END $$`,
    );
    await ds.query(
      `CREATE TRIGGER a23_test_reject_history BEFORE INSERT ON protected_authority.customer_identity_global_history FOR EACH ROW EXECUTE FUNCTION protected_authority.a23_test_reject_history()`,
    );
    try {
      await expect(insertScope(id, 'maker', 'checker', '1 hour')).rejects.toThrow(
        'synthetic history failure',
      );
      const [row] = await ds.query<Array<{ count: number }>>(
        `SELECT count(*)::int AS count FROM protected_authority.customer_identity_global_assignments WHERE approval_id=$1`,
        [id],
      );
      expect(row!.count).toBe(0);
    } finally {
      await ds.query(
        `DROP TRIGGER a23_test_reject_history ON protected_authority.customer_identity_global_history`,
      );
      await ds.query(`DROP FUNCTION protected_authority.a23_test_reject_history()`);
    }
  });
});
