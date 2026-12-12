/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
/**
 * ARENA 4 workforce role governance remediation — assignment slot version contract.
 *
 * Real PostgreSQL, real HTTP, real services. Nothing authorization-relevant is mocked: the
 * maker/checker approvals, the assignment rows, the audit evidence and the directory projection
 * are all produced by the real code paths.
 *
 * The contract proved here:
 *
 *   1. Every governed grant presents the assignment slot's live version. The FIRST grant of a
 *      slot presents `0` and persists version `1`; a later grant presents the slot's live
 *      version and persists the next one. An omitted version is refused (409), never assumed.
 *   2. A stale version is refused (409) and writes nothing.
 *   3. The slot's history is append-only: a revoked slot can be granted again, and the new grant
 *      appends the next version instead of colliding with the slot's own first grant.
 *   4. Concurrent grants of one slot produce exactly ONE grant. The losers are conflicts, never
 *      unhandled server errors.
 *   5. The approval consumption, the assignment write and the audit evidence are ONE transaction:
 *      a grant that cannot be applied leaves its approval reusable, and the same approval can
 *      still be spent on the change that does apply.
 */
import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
// TypeScript's CommonJS target requires the export-assignment form to preserve Supertest's callable export.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import request = require('supertest');

import { AppModule } from '../src/app.module';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import type { A2WorkforceConfigurationV1 } from '../src/authorization/workforce-authentication.types';
import { AuditService } from '../src/operations/audit.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
} from './support/pg-harness';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const seed = require('../scripts/local-dev-seed-11-roles.js') as {
  ROLES: string[];
  emailFor: (role: string) => string;
  passwordFor: (role: string) => string;
  principalFor: (email: string, config: any) => string;
  seedLocalRoles: (ds: DataSource, config: any, audit: AuditService) => Promise<any[]>;
};

const API = '/api/v1';
const ROLES_PATH = `${API}/internal/a2/workforce/roles`;
const APPROVALS_PATH = `${API}/internal/a2/workforce/roles/approval-requests`;
const DIRECTORY_PATH = `${API}/internal/workforce/directory`;

interface SignIn {
  accessToken: string;
  sessionId: string;
  principal: { principalId: string; roles: string[]; scopes: string[]; assuranceLevel: string };
}

describe('ARENA 4 workforce role assignment slot version contract (real PostgreSQL + real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let config: A2WorkforceConfigurationV1;
  const sessions = new Map<string, SignIn>();

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const as = (role: string) => auth(sessions.get(role)!.accessToken);
  const target = (label: string) => `wfslotver:${label}:${randomUUID()}`.slice(0, 160);

  /**
   * The effective window is FIXED for the whole suite: the server's approval fingerprint binds
   * the exact window the approval was prepared against, so the prepare call and the grant that
   * spends it must present byte-identical timestamps.
   */
  const window = {
    effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
    effectiveTo: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
  };

  beforeAll(async () => {
    if (process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER === 'yes') {
      process.env.LOCAL_DEV_SEED_CONFIRM ??= 'disposable-local-database';
    }
    dataSource = await createIntegrationDataSource('wfslotver');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    config = app.get<A2WorkforceConfigurationV1>(A2_WORKFORCE_CONFIG);
    await seed.seedLocalRoles(dataSource, config, app.get(AuditService));

    for (const role of ['SUPER_ADMIN', 'FINANCE_CONTROLLER']) {
      const response = await request(app.getHttpServer())
        .post(`${API}/internal/a2/workforce/local-admin-sessions`)
        .send({ email: seed.emailFor(role), password: seed.passwordFor(role) });
      expect(response.status).toBe(201);
      sessions.set(role, response.body as SignIn);
    }
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource?.isInitialized)
      await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 60_000);

  async function grant(
    roleKey: string,
    targetPrincipalId: string,
    body: Record<string, unknown> = {},
  ): Promise<request.Response> {
    return request(app.getHttpServer())
      .post(ROLES_PATH)
      .set(as('SUPER_ADMIN'))
      .send({
        targetPrincipalId,
        roleKey,
        ...window,
        ...body,
      });
  }

  async function revoke(
    roleKey: string,
    targetPrincipalId: string,
    body: Record<string, unknown> = {},
  ): Promise<request.Response> {
    return request(app.getHttpServer())
      .delete(
        `${ROLES_PATH}/${encodeURIComponent(targetPrincipalId)}/${encodeURIComponent(roleKey)}`,
      )
      .set(as('SUPER_ADMIN'))
      .send({ ...window, approvalIds: [], ...body });
  }

  /** Prepares the maker-checker approval the server will fingerprint-verify, and has it approved. */
  async function approvedChange(
    operation: 'ASSIGN' | 'REVOKE',
    roleKey: string,
    targetPrincipalId: string,
    expectedVersion: number,
  ): Promise<string> {
    const prepared = await request(app.getHttpServer())
      .post(APPROVALS_PATH)
      .set(as('SUPER_ADMIN'))
      .send({
        operation,
        targetPrincipalId,
        roleKey,
        ...window,
        expectedVersion,
        reason: 'ARENA 4 slot version contract acceptance',
      });
    expect(prepared.status).toBe(201);
    const approvalId = prepared.body.approvalId as string;
    const approved = await request(app.getHttpServer())
      .post(`${API}/internal/a2/workforce/approvals/${approvalId}/approve`)
      .set(as('FINANCE_CONTROLLER'))
      .send({ comment: 'Independent checker decision.' });
    expect(approved.status).toBe(201);
    return approvalId;
  }

  async function approvalStatus(approvalId: string): Promise<string> {
    const rows = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM privileged_action_approvals WHERE id = $1`,
      [approvalId],
    );
    return rows[0]?.status ?? 'MISSING';
  }

  async function slotRows(roleKey: string, targetPrincipalId: string): Promise<
    Array<{ assignment_version: number; status: string }>
  > {
    return dataSource.query<Array<{ assignment_version: number; status: string }>>(
      `SELECT assignment_version, status
         FROM a2_finance_role_assignments
        WHERE principal_id = $1 AND role_key = $2
        ORDER BY assignment_version ASC`,
      [targetPrincipalId, roleKey],
    );
  }

  // ---------------------------------------------------------------------------------------
  // 1. The version precondition
  // ---------------------------------------------------------------------------------------

  describe('1. the version precondition', () => {
    it('1a. the first grant of a slot presents 0 and persists version 1', async () => {
      const principal = target('first');
      const response = await grant('OPERATIONS', principal, { expectedVersion: 0 });
      expect(response.status).toBe(201);
      expect(response.body.assignmentVersion).toBe(1);
      expect(response.body.status).toBe('ACTIVE');
      expect(await slotRows('OPERATIONS', principal)).toEqual([
        { assignment_version: 1, status: 'ACTIVE' },
      ]);
    });

    it('1b. a grant that omits the version is refused and writes nothing', async () => {
      const principal = target('missing');
      const response = await grant('OPERATIONS', principal);
      expect(response.status).toBe(409);
      expect(String(response.body.message)).toContain('Expected assignment version is required');
      expect(await slotRows('OPERATIONS', principal)).toEqual([]);
    });

    it('1c. a grant that presents a stale version is refused and writes nothing', async () => {
      const principal = target('stale');
      const response = await grant('OPERATIONS', principal, { expectedVersion: 99 });
      expect(response.status).toBe(409);
      expect(String(response.body.message)).toContain('stale');
      expect(await slotRows('OPERATIONS', principal)).toEqual([]);
    });

    it('1d. a grant that presents the version of a superseded slot is refused', async () => {
      const principal = target('superseded');
      expect((await grant('OPERATIONS', principal, { expectedVersion: 0 })).status).toBe(201);
      // The slot's live version is 1 now; version 0 is history, not the current state.
      const response = await grant('OPERATIONS', principal, { expectedVersion: 0 });
      expect(response.status).toBe(409);
      expect(await slotRows('OPERATIONS', principal)).toEqual([
        { assignment_version: 1, status: 'ACTIVE' },
      ]);
    });
  });

  // ---------------------------------------------------------------------------------------
  // 2. The append-only slot history
  // ---------------------------------------------------------------------------------------

  describe('2. the append-only slot history', () => {
    it('2a. a revoked slot can be granted again, and the new grant appends the next version', async () => {
      const principal = target('regrant');
      const first = await grant('OPERATIONS', principal, { expectedVersion: 0 });
      expect(first.status).toBe(201);
      expect(first.body.assignmentVersion).toBe(1);

      const revoked = await revoke('OPERATIONS', principal);
      expect(revoked.status).toBe(200);
      expect(revoked.body.status).toBe('REVOKED');

      // The live version of the slot is still 1: the revocation retires the row in place and
      // never renumbers it, so the next grant must present 1 and persist 2.
      const second = await grant('OPERATIONS', principal, { expectedVersion: 1 });
      expect(second.status).toBe(201);
      expect(second.body.assignmentVersion).toBe(2);

      expect(await slotRows('OPERATIONS', principal)).toEqual([
        { assignment_version: 1, status: 'REVOKED' },
        { assignment_version: 2, status: 'ACTIVE' },
      ]);
    });

    it('2b. a slot that was granted, revoked and granted again keeps every version', async () => {
      const principal = target('thrice');
      for (const expected of [0, 1, 2]) {
        const granted = await grant('OPERATIONS', principal, { expectedVersion: expected });
        expect(granted.status).toBe(201);
        expect(granted.body.assignmentVersion).toBe(expected + 1);
        const revoked = await revoke('OPERATIONS', principal);
        expect(revoked.status).toBe(200);
      }
      expect(await slotRows('OPERATIONS', principal)).toEqual([
        { assignment_version: 1, status: 'REVOKED' },
        { assignment_version: 2, status: 'REVOKED' },
        { assignment_version: 3, status: 'REVOKED' },
      ]);
    });
  });

  // ---------------------------------------------------------------------------------------
  // 3. Concurrency
  // ---------------------------------------------------------------------------------------

  describe('3. concurrency', () => {
    it('3a. eight concurrent grants of one slot produce exactly one grant', async () => {
      const principal = target('concurrent');
      const responses = await Promise.all(
        Array.from({ length: 8 }, () =>
          grant('OPERATIONS', principal, { expectedVersion: 0 }),
        ),
      );
      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(7);
      // The defect this contract removes: a losing racer surfaced as an unhandled 500.
      expect(statuses.filter((status) => status >= 500)).toHaveLength(0);
      expect(await slotRows('OPERATIONS', principal)).toEqual([
        { assignment_version: 1, status: 'ACTIVE' },
      ]);
    });

    it('3b. concurrent grants of DIFFERENT slots on one principal all succeed', async () => {
      const principal = target('distinct');
      const responses = await Promise.all(
        ['OPERATIONS', 'COMPLIANCE', 'TREASURY'].map((roleKey) =>
          grant(roleKey, principal, { expectedVersion: 0 }),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual([201, 201, 201]);
      const rows = await slotRows('OPERATIONS', principal);
      expect(rows).toEqual([{ assignment_version: 1, status: 'ACTIVE' }]);
    });
  });

  // ---------------------------------------------------------------------------------------
  // 4. The approval is consumed with the assignment, never before it
  // ---------------------------------------------------------------------------------------

  describe('4. the approval, the assignment and the audit evidence are one transaction', () => {
    it('4a. a successful governed grant consumes its approval', async () => {
      const principal = target('consumed');
      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 0);
      expect(await approvalStatus(approvalId)).toBe('APPROVED');

      const granted = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });
      expect(granted.status).toBe(201);
      expect(granted.body.assignmentVersion).toBe(1);
      expect(await approvalStatus(approvalId)).toBe('CONSUMED');
    });

    it('4b. a refused grant leaves its approval reusable, and the same approval still applies the change', async () => {
      const principal = target('rollback');

      // Take the slot live first, so the next grant of the same slot cannot be applied.
      const firstApprovalId = await approvedChange(
        'ASSIGN',
        'FINANCE_PREPARER',
        principal,
        0,
      );
      const first = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [firstApprovalId],
      });
      expect(first.status).toBe(201);
      expect(first.body.assignmentVersion).toBe(1);

      // A second, freshly approved grant of the same live slot cannot be applied.
      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 1);
      const blocked = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 1,
        approvalIds: [approvalId],
      });
      expect(blocked.status).toBe(409);
      expect(String(blocked.body.message)).toContain('Active assignment exists');
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([
        { assignment_version: 1, status: 'ACTIVE' },
      ]);

      // The approval was NOT burned by the refused grant.
      expect(await approvalStatus(approvalId)).toBe('APPROVED');

      // Free the slot and spend the very same approval on the change that does apply.
      const revokeApprovalId = await approvedChange(
        'REVOKE',
        'FINANCE_PREPARER',
        principal,
        1,
      );
      expect(await approvalStatus(revokeApprovalId)).toBe('APPROVED');
      const revoked = await revoke('FINANCE_PREPARER', principal, {
        approvalIds: [revokeApprovalId],
        expectedVersion: 1,
      });
      expect(revoked.status).toBe(200);

      const applied = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 1,
        approvalIds: [approvalId],
      });
      expect(applied.status).toBe(201);
      expect(applied.body.assignmentVersion).toBe(2);
      expect(await approvalStatus(approvalId)).toBe('CONSUMED');
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([
        { assignment_version: 1, status: 'REVOKED' },
        { assignment_version: 2, status: 'ACTIVE' },
      ]);
    });

    it('4c. a stale version refuses the grant before the approval is touched', async () => {
      const principal = target('stale-approval');
      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 0);
      const refused = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 7,
        approvalIds: [approvalId],
      });
      expect(refused.status).toBe(409);
      expect(await approvalStatus(approvalId)).toBe('APPROVED');
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([]);
    });

    it('4d. a spent approval cannot be spent again', async () => {
      const principal = target('replay');
      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 0);
      const granted = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });
      expect(granted.status).toBe(201);

      const replay = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 1,
        approvalIds: [approvalId],
      });
      expect(replay.status).toBe(403);
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([
        { assignment_version: 1, status: 'ACTIVE' },
      ]);
    });
  });

  // ---------------------------------------------------------------------------------------
  // 5. The directory publishes the live version the client must present
  // ---------------------------------------------------------------------------------------

  describe('5. the workforce directory publishes the slot version', () => {
    it('5a. the directory reports the slot version a new grant must present', async () => {
      const principal = target('directory');
      expect((await grant('OPERATIONS', principal, { expectedVersion: 0 })).status).toBe(201);

      const detail = await request(app.getHttpServer())
        .get(`${DIRECTORY_PATH}/${encodeURIComponent(principal)}`)
        .set(as('SUPER_ADMIN'));
      expect(detail.status).toBe(200);
      const role = (detail.body.roles as Array<Record<string, unknown>>).find(
        (entry) => entry.roleKey === 'OPERATIONS',
      );
      expect(role).toBeDefined();
      expect(role!.assignmentVersion).toBe(1);
      expect(role!.currentVersion).toBe(1);

      // After a re-grant the slot's live version has moved on, and the directory says so.
      expect((await revoke('OPERATIONS', principal)).status).toBe(200);
      expect((await grant('OPERATIONS', principal, { expectedVersion: 1 })).status).toBe(201);

      const after = await request(app.getHttpServer())
        .get(`${DIRECTORY_PATH}/${encodeURIComponent(principal)}`)
        .set(as('SUPER_ADMIN'));
      const afterRole = (after.body.roles as Array<Record<string, unknown>>).find(
        (entry) => entry.roleKey === 'OPERATIONS',
      );
      expect(afterRole!.currentVersion).toBe(2);
    });
  });

  // ---------------------------------------------------------------------------------------
  // 6. The conflict mapping is NARROW: only the intended slot uniqueness constraint is 409
  // ---------------------------------------------------------------------------------------

  describe('6. only the intended assignment-slot uniqueness constraint is a conflict', () => {
    /**
     * Installs a BEFORE INSERT trigger that raises exactly the error PostgreSQL raises for a
     * unique violation, so the failure reaches the service through the real driver error.
     */
    async function raiseOnInsert(
      table: string,
      trigger: string,
      sqlstate: string,
      message: string,
      constraint?: string,
    ): Promise<void> {
      await dataSource.query(`DROP TRIGGER IF EXISTS ${trigger} ON ${table}`);
      await dataSource.query(`
        CREATE OR REPLACE FUNCTION ${trigger}_fn() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION '${message}' USING ERRCODE = '${sqlstate}'${
            constraint ? `, CONSTRAINT = '${constraint}'` : ''
          };
        END;
        $$ LANGUAGE plpgsql;`);
      await dataSource.query(
        `CREATE TRIGGER ${trigger} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${trigger}_fn()`,
      );
    }

    async function dropTrigger(table: string, trigger: string): Promise<void> {
      await dataSource.query(`DROP TRIGGER IF EXISTS ${trigger} ON ${table}`);
      await dataSource.query(`DROP FUNCTION IF EXISTS ${trigger}_fn()`);
    }

    afterEach(async () => {
      await dropTrigger('a2_finance_role_assignments', 'wfslotver_fault').catch(() => undefined);
      await dropTrigger('audit_events', 'wfslotver_audit_fault').catch(() => undefined);
    });

    it('6a. the intended slot uniqueness constraint is reported as a conflict, not a server error', async () => {
      const principal = target('intended-unique');
      await raiseOnInsert(
        'a2_finance_role_assignments',
        'wfslotver_fault',
        '23505',
        'duplicate key value violates unique constraint "uq_a2_finance_assignment_active_slot"',
        'uq_a2_finance_assignment_active_slot',
      );

      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 0);
      const response = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });

      await dropTrigger('a2_finance_role_assignments', 'wfslotver_fault');

      expect(response.status).toBe(409);
      expect(String(response.body.message)).toContain('Active assignment exists');
      // The refused grant wrote nothing and did not burn the approval.
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([]);
      expect(await approvalStatus(approvalId)).toBe('APPROVED');

      // The same approval still applies the change once the constraint is satisfied.
      const applied = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });
      expect(applied.status).toBe(201);
      expect(await approvalStatus(approvalId)).toBe('CONSUMED');
    });

    it('6b. an unrelated unique violation is NOT a conflict and exposes no internal detail', async () => {
      const principal = target('unrelated-unique');
      await raiseOnInsert(
        'a2_finance_role_assignments',
        'wfslotver_fault',
        '23505',
        'duplicate key value violates unique constraint "uq_unrelated_other_table_pkey"',
        'uq_unrelated_other_table_pkey',
      );

      const response = await grant('OPERATIONS', principal, { expectedVersion: 0 });

      await dropTrigger('a2_finance_role_assignments', 'wfslotver_fault');

      expect(response.status).not.toBe(409);
      expect(response.status).toBeGreaterThanOrEqual(500);
      const body = JSON.stringify(response.body);
      expect(body).not.toContain('uq_unrelated_other_table_pkey');
      expect(body).not.toContain('23505');
      expect(body).not.toContain('a2_finance_role_assignments');
      expect(await slotRows('OPERATIONS', principal)).toEqual([]);
    });

    it('6c. an unrelated database failure is NOT a conflict and exposes no internal detail', async () => {
      const principal = target('unrelated-error');
      await raiseOnInsert(
        'a2_finance_role_assignments',
        'wfslotver_fault',
        '42501',
        'permission denied for relation a2_finance_role_assignments',
      );

      const response = await grant('OPERATIONS', principal, { expectedVersion: 0 });

      await dropTrigger('a2_finance_role_assignments', 'wfslotver_fault');

      expect(response.status).not.toBe(409);
      expect(response.status).toBeGreaterThanOrEqual(500);
      const body = JSON.stringify(response.body);
      expect(body).not.toContain('42501');
      expect(body).not.toContain('permission denied');
      expect(body).not.toContain('a2_finance_role_assignments');
      expect(await slotRows('OPERATIONS', principal)).toEqual([]);
    });

    it('6d. a failed audit write rolls the assignment back and leaves the approval reusable', async () => {
      const principal = target('audit-failure');
      // The approval is prepared and decided FIRST: the audit fault is installed afterwards so
      // it hits the GRANT's audit write, not the approval's own audit trail.
      const approvalId = await approvedChange('ASSIGN', 'FINANCE_PREPARER', principal, 0);
      await raiseOnInsert(
        'audit_events',
        'wfslotver_audit_fault',
        'P0001',
        'injected audit write failure',
      );

      const response = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });

      await dropTrigger('audit_events', 'wfslotver_audit_fault');

      expect(response.status).not.toBe(409);
      expect(response.status).toBeGreaterThanOrEqual(500);
      // The assignment insert and the audit insert are ONE transaction: neither survives.
      expect(await slotRows('FINANCE_PREPARER', principal)).toEqual([]);
      expect(await approvalStatus(approvalId)).toBe('APPROVED');

      // The very same approval still applies the change that does apply.
      const applied = await grant('FINANCE_PREPARER', principal, {
        expectedVersion: 0,
        approvalIds: [approvalId],
      });
      expect(applied.status).toBe(201);
      expect(await approvalStatus(approvalId)).toBe('CONSUMED');
    });
  });
});
