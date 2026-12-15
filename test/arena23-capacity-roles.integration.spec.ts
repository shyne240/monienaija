/* eslint-disable @typescript-eslint/require-await */
import { AuditEvent } from '../src/operations/audit-event.entity';
import { A2FinanceRoleAssignment, A2WorkforceSession } from '../src/authorization/workforce-authentication.entity';
import { AuthorizationRole } from '../src/authorization-catalogue/authorization-role.entity';
import { AuthorizationFunction } from '../src/authorization-catalogue/authorization-function.entity';
import { AuthorizationRoleFunction } from '../src/authorization-catalogue/authorization-role-function.entity';
import { AuthorizationCatalogueRuntimeService } from '../src/authorization-catalogue/authorization-catalogue-runtime.service';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { reviewCustomerIdentityReasonsInternal } from '../src/authorization/customer-identity-reason-review.internal';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/operations/audit.service';
import type { DataSource } from 'typeorm';
import { RoleFunctionAccessType } from '../src/authorization-catalogue/authorization-catalogue.enums';
import { evaluateCustomerIdentityCapacityInternal as evaluate } from '../src/authorization/customer-identity-capacity.internal';
import { createIntegrationDataSource, destroyIntegrationDataSource, truncateAllTables } from './support/pg-harness';
import { provisionMigratedDatabase, provisionedRoleSet, roleConnection } from './support/protected-authority-provisioning';

describe('unregistered capacity reader on provisioned separate roles', () => {
  let owner: DataSource, runtime: DataSource, authority: DataSource;
  let subject: string;
  let sessionId: string;
  beforeAll(async () => {
    owner = await createIntegrationDataSource('a23caproles');
    await truncateAllTables(owner);
    const roles = provisionedRoleSet('a23caproles');
    await provisionMigratedDatabase(owner, roles);
    runtime = roleConnection(owner, { user: roles.runtimeRole, password: roles.runtimePassword });
    authority = roleConnection(owner, { user: roles.authorityRole, password: roles.authorityPassword });
    authority.setOptions({ entities: [AuditEvent, A2WorkforceSession, A2FinanceRoleAssignment, AuthorizationRole, AuthorizationRoleFunction, AuthorizationFunction] });
    await runtime.initialize(); await authority.initialize();
    subject = `test-${randomUUID()}`;
    sessionId = randomUUID();
    await owner.query(`INSERT INTO a2_workforce_sessions
      (id,principal_id,issuer,subject,token_hash,audience,status,assurance_level,roles,scopes,assertion_evidence,authenticated_at,issued_at,expires_at,last_seen_at)
      VALUES ($1,$2,'synthetic-issuer','synthetic-subject',repeat('a',64),'internal','ACTIVE','MFA','[]','[]','{}',now(),now(),now()+interval '1 hour',now())`, [sessionId, subject]);
    await owner.query(`INSERT INTO a2_finance_role_assignments
      (id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,initiated_scope,interim,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references)
      VALUES ($1,$2,1,$2,'FINANCE_AUDITOR','[]','ACTIVE','SUPER_ADMIN_SCOPE',true,now()-interval '1 minute',now()+interval '1 hour','synthetic',now(),'[]','[]')`, [randomUUID(), subject]);
  }, 180000);
  afterAll(async () => {
    if (runtime?.isInitialized) await runtime.destroy();
    if (authority?.isInitialized) await authority.destroy();
    if (owner?.isInitialized) await destroyIntegrationDataSource(owner);
  }, 60000);
  it('binds a real query runner to its own manager and rejects spoofed cross-connection manager', async () => {
    await authority.transaction('SERIALIZABLE', (manager) => {
      return Promise.resolve().then(() => {
      expect(manager.queryRunner?.manager).toBe(manager);
      expect(manager.connection).toBe(authority);
      expect(manager.queryRunner?.connection).toBe(authority);
      expect(manager.connection).not.toBe(runtime);
      });
    });
  });
  it('reads real auditor capacity with the shipped separated logins', async () => {
    await expect(runtime.transaction('SERIALIZABLE', (manager) =>
      evaluate(manager, subject, ['audit.view', 'audit.search'], [RoleFunctionAccessType.VIEW], 'audit-read'),
    )).rejects.toThrow(/permission denied/i);
    await expect(authority.transaction('SERIALIZABLE', (manager) =>
      evaluate(manager, subject, ['audit.view', 'audit.search'], [RoleFunctionAccessType.VIEW], 'audit-read'),
    )).resolves.toEqual({ recognized: true, allowed: true });
  });
  it('holds assignment share lock against a distinct protected-role writer', async () => {
    const reader = authority.createQueryRunner(), writer = authority.createQueryRunner();
    await reader.connect(); await writer.connect();
    try {
      await reader.startTransaction('SERIALIZABLE');
      await expect(evaluate(reader.manager, subject, ['audit.view'], [RoleFunctionAccessType.VIEW], 'audit-read')).resolves.toEqual({ recognized: true, allowed: true });
      await writer.startTransaction();
      await writer.query("SET LOCAL lock_timeout = '200ms'");
      await expect(writer.query("UPDATE a2_finance_role_assignments SET status='REVOKED' WHERE principal_id=$1", [subject])).rejects.toThrow(/lock timeout/i);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      if (reader.isTransactionActive) await reader.rollbackTransaction();
      await writer.release(); await reader.release();
    }
  });
  it('commits a reason-free required audit before returning a synthetic reason', async () => {
    const approval = randomUUID(), checkerSession = randomUUID();
    await owner.query(`INSERT INTO privileged_action_approvals
      (id,action_type,resource_type,resource_id,action_fingerprint,policy,approval_scope,requester_principal_id,requester_session_id,reason,status,requested_at,expires_at)
      VALUES ($1,'CUSTOMER_IDENTITY_GLOBAL_GRANT','WORKFORCE_PRINCIPAL','subject',repeat('a',64),jsonb_build_object('requestDetails',jsonb_build_object('validFrom','2026-01-01T00:00:00Z','expiresAt','2026-01-01T01:00:00Z')),'fixture','maker',gen_random_uuid(),'synthetic private reason','REQUESTED',clock_timestamp(),clock_timestamp()+interval '1 hour')`, [approval]);
    await owner.query(`INSERT INTO protected_authority.checker_decisions (approval_id,action_type,action_fingerprint,payload_digest,decision,checker_principal_id,checker_session_id,assurance_level,decided_at,expires_at)
      SELECT id,action_type,action_fingerprint,protected_authority.approval_payload_digest(id),'APPROVED','checker',$2,'MFA',clock_timestamp(),expires_at FROM privileged_action_approvals WHERE id=$1`, [approval, checkerSession]);
    await owner.query(`UPDATE privileged_action_approvals SET status='APPROVED',approved_by='checker',approver_session_id=$2,approved_at=clock_timestamp() WHERE id=$1`, [approval, checkerSession]);
    await owner.query(`INSERT INTO protected_authority.approval_consumptions (approval_id,payload_digest,executor_principal_id,executor_session_id,consumed_at)
      SELECT id,protected_authority.approval_payload_digest(id),'checker',$2,clock_timestamp() FROM privileged_action_approvals WHERE id=$1`, [approval, checkerSession]);
    await owner.query(`UPDATE privileged_action_approvals SET status='CONSUMED',consumed_at=clock_timestamp() WHERE id=$1`, [approval]);
    const rows: Array<{id: string}> = await owner.query(`INSERT INTO protected_authority.customer_identity_global_assignments
      (principal_id,reason,maker_principal_id,checker_principal_id,approval_id,valid_from,expires_at)
      VALUES ('subject','synthetic private reason','maker','checker',$1,'2026-01-01T00:00:00Z','2026-01-01T01:00:00Z') RETURNING id`, [approval]);
    const id = rows[0]!.id;
    const principal = { type: 'OPERATOR' as const, principalId: subject, sessionId, audience: 'internal', readOnlyPrincipal: true, roles: [], scopes: [], customerAccess: 'NONE' as const };
    const input = { authority: { requireVerifiedDataSource: async () => authority }, principal, assignmentId: id, authorizeReasonScope: async () => true };
    await expect(reviewCustomerIdentityReasonsInternal(input)).resolves.toEqual({ grantReason: 'synthetic private reason', revocationReason: null });
    const events: Array<{actor: string; new_values: unknown; previous_values: unknown}> = await owner.query(`SELECT actor,new_values,previous_values FROM audit_events WHERE entity_id=$1 AND action='CUSTOMER_IDENTITY_REASON_REVIEWED'`, [id]);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ actor: subject, new_values: null, previous_values: null });
    // This test-only HTTP bridge is not registered with the application. It uses
    // the real token validator and real catalogue, and a synthetic scope rule.
    const token = `synthetic-${randomUUID()}-${randomUUID()}`;
    await owner.query('UPDATE a2_workforce_sessions SET token_hash=$2 WHERE id=$1', [sessionId, createHash('sha256').update(token).digest('hex')]);
    const catalogue = new AuthorizationCatalogueRuntimeService(authority.getRepository(AuthorizationRole), authority.getRepository(AuthorizationRoleFunction));
    const realSessions = new A2WorkforceSessionService(authority, undefined as never, catalogue, { roles: [] } as never);
    const server = createServer((req, res) => {
      void (async () => {
        try {
          const header = req.headers.authorization;
          if (!header?.startsWith('Bearer ')) throw new Error('unauthenticated');
          const authenticated = await realSessions.validate(header.slice(7), 'internal');
          const result = await reviewCustomerIdentityReasonsInternal({ ...input, principal: authenticated });
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(result));
        } catch {
          res.writeHead(403, { 'cache-control': 'no-store' }); res.end('denied');
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${address.port}/test-only/reason-review`;
    try {
      const good = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      expect(good.status).toBe(200);
      expect(await good.json()).toEqual({ grantReason: 'synthetic private reason', revocationReason: null });
      expect((await fetch(url)).status).toBe(403);
      expect((await fetch(url, { headers: { authorization: 'Bearer synthetic-invalid' } })).status).toBe(403);
      await owner.query("UPDATE a2_workforce_sessions SET status='REVOKED', revoked_at=now() WHERE id=$1", [sessionId]);
      const replay = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      expect(replay.status).toBe(403);
      expect(await replay.text()).not.toContain('synthetic private reason');
      await owner.query("UPDATE a2_workforce_sessions SET status='ACTIVE', revoked_at=NULL WHERE id=$1", [sessionId]);
    } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
    // Pause the real reader after its session and capacity locks, and attempt a
    // revocation from a different connection using the shipped authority role.
    let entered!: () => void, release!: () => void;
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const pending = reviewCustomerIdentityReasonsInternal({ ...input, authorizeReasonScope: async () => { entered(); await gate; return false; } });
    const sessions = new A2WorkforceSessionService(authority, new AuditService(authority.getRepository(AuditEvent)), undefined as never, undefined as never);
    let revokePromise: Promise<void> | undefined;
    try {
      await inside;
      revokePromise = sessions.revoke(sessionId, principal, 'synthetic revocation');
      // Observe the real writer's backend waiting on the reader, rather than
      // assuming a timer or replacing the service with direct SQL.
      let waiting = false;
      for (let i = 0; i < 40 && !waiting; i += 1) {
        const rows: Array<{ waiting: boolean }> = await owner.query(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND query ILIKE '%UPDATE%a2_workforce_sessions%'
        ) AS waiting`);
        waiting = rows[0]?.waiting === true;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBe(true);
    } finally {
      release();
      await expect(pending).rejects.toThrow('Reason review unavailable');
      if (revokePromise) await revokePromise;
    }
    await expect(reviewCustomerIdentityReasonsInternal(input)).rejects.toThrow('Reason review unavailable');
    await owner.query("UPDATE a2_workforce_sessions SET status='ACTIVE', revoked_at=NULL, revoke_reason=NULL WHERE id=$1", [sessionId]);
    await expect(reviewCustomerIdentityReasonsInternal({ ...input, authorizeReasonScope: async () => false })).rejects.toThrow('Reason review unavailable');
    await owner.query(`CREATE FUNCTION public.arena23_reject_reason_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CUSTOMER_IDENTITY_REASON_REVIEWED' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`);
    await owner.query(`CREATE TRIGGER arena23_reject_reason_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION public.arena23_reject_reason_audit()`);
    try {
      await expect(reviewCustomerIdentityReasonsInternal(input)).rejects.toThrow('synthetic audit failure');
    } finally {
      await owner.query('DROP TRIGGER arena23_reject_reason_audit ON audit_events');
      await owner.query('DROP FUNCTION public.arena23_reject_reason_audit()');
    }
    // Deferred constraint failure happens at COMMIT, after the audit INSERT succeeds.
    await owner.query(`CREATE FUNCTION public.arena23_reject_audit_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CUSTOMER_IDENTITY_REASON_REVIEWED' THEN RAISE EXCEPTION 'synthetic commit failure'; END IF; RETURN NEW; END $$`);
    await owner.query(`CREATE CONSTRAINT TRIGGER arena23_reject_audit_commit AFTER INSERT ON audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.arena23_reject_audit_commit()`);
    try {
      await expect(reviewCustomerIdentityReasonsInternal(input)).rejects.toThrow('synthetic commit failure');
    } finally {
      await owner.query('DROP TRIGGER arena23_reject_audit_commit ON audit_events');
      await owner.query('DROP FUNCTION public.arena23_reject_audit_commit()');
    }
    await expect(reviewCustomerIdentityReasonsInternal({ ...input, principal: { ...principal, sessionId: randomUUID() } })).rejects.toThrow('Reason review unavailable');
    await expect(reviewCustomerIdentityReasonsInternal({ ...input, principal: { ...principal, audience: 'wrong' } })).rejects.toThrow('Reason review unavailable');
    await expect(reviewCustomerIdentityReasonsInternal({ ...input, principal: { ...principal, principalId: 'wrong-principal' } })).rejects.toThrow('Reason review unavailable');
    await owner.query("UPDATE a2_workforce_sessions SET expires_at=clock_timestamp()+interval '300 milliseconds' WHERE id=$1", [sessionId]);
    await expect(reviewCustomerIdentityReasonsInternal({ ...input, authorizeReasonScope: async (manager) => {
      await manager.query('SELECT pg_sleep(0.4)'); return true;
    } })).rejects.toThrow('Reason review unavailable');
    await owner.query("UPDATE a2_workforce_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1", [sessionId]);
    await owner.query("UPDATE a2_workforce_sessions SET status='REVOKED', revoked_at=now() WHERE id=$1", [sessionId]);
    await expect(reviewCustomerIdentityReasonsInternal(input)).rejects.toThrow('Reason review unavailable');
    await owner.query("UPDATE a2_workforce_sessions SET status='ACTIVE', revoked_at=NULL, expires_at=now()-interval '1 second' WHERE id=$1", [sessionId]);
    await expect(reviewCustomerIdentityReasonsInternal(input)).rejects.toThrow('Reason review unavailable');
    const count: Array<{count: string}> = await owner.query(`SELECT count(*)::text AS count FROM audit_events WHERE entity_id=$1 AND action='CUSTOMER_IDENTITY_REASON_REVIEWED'`, [id]);
    expect(count[0]?.count).toBe('2');
  }, 30000);

});
