/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { SupportService } from '../src/support/support.service';
import { SupportAssigneeDirectoryService } from '../src/support/support-assignees.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

/**
 * A15 — server-side support assignment.
 *
 * Proves the rule that replaced free-text assignee entry: only an active
 * `customer.manage_support_case` principal inside the actor's institution scope can be assigned,
 * and a refused assignment leaves the ticket (status, assignee, version) and the audit trail
 * untouched. Also proves older tickets whose assignee principal no longer resolves are surfaced as
 * UNRESOLVED and can be reassigned.
 */

const ISSUER = 'https://idp.example.com';
const subjectKey = (email: string) =>
  `local-admin-credential:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
const principalFor = (email: string) => `${ISSUER}:${subjectKey(email)}`;

const EMAILS = {
  actor: 'a15.support.actor@monienaija.local',
  peer: 'a15.support.peer@monienaija.local',
  outsider: 'a15.support.outsider@monienaija.local',
  inactive: 'a15.support.inactive@monienaija.local',
  noskill: 'a15.support.noskill@monienaija.local',
};

const PRINCIPALS = {
  actor: principalFor(EMAILS.actor),
  peer: principalFor(EMAILS.peer),
  outsider: principalFor(EMAILS.outsider),
  inactive: principalFor(EMAILS.inactive),
  noskill: principalFor(EMAILS.noskill),
};

const workforcePrincipal = (principalId: string): AuthorizationPrincipal =>
  ({
    type: 'OPERATOR' as const,
    principalId,
    sessionId: `session-${principalId.slice(-8)}`,
    audience: 'workforce-admin',
    roles: ['OPERATIONS'],
    scopes: [],
    customerAccess: 'NONE',
    agentAccess: 'NONE',
    aggregatorAccess: 'NONE',
    assuranceLevel: 'MFA',
  }) as AuthorizationPrincipal;

describe('A15 support assignment (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let supportService: SupportService;
  let assignees: SupportAssigneeDirectoryService;
  let institutionA: string;
  let institutionB: string;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a15-support-assign');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    supportService = moduleRef.get(SupportService);
    assignees = moduleRef.get(SupportAssigneeDirectoryService);
  }, 180000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        try {
          if (dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
        } catch {
          void 0;
        }
      }
    }
  }, 60000);

  beforeEach(async () => {
    // Truncates business tables and re-seeds the bootstrap reference catalogues
    // (authorization functions/roles/role-functions) that OPERATIONS depends on.
    await truncateAllTables(dataSource);

    const institution = async (code: string, name: string): Promise<string> => {
      const id = randomUUID();
      await dataSource.query(
        `INSERT INTO financial_institutions (id, reference, code, legal_name, institution_type, created_by)
         VALUES ($1, $2, $3, $4, 'PSP', 'a15-support-assign')`,
        [id, `A15-${code}-${id.slice(0, 8)}`, code, name],
      );
      return id;
    };
    institutionA = await institution('A15A', 'A15 Institution A');
    institutionB = await institution('A15B', 'A15 Institution B');

    for (const email of Object.values(EMAILS)) {
      await dataSource.query(
        `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
         VALUES ($1, $2, 'PBKDF2$sha256$10000$unused$unused', 'PBKDF2')`,
        [randomUUID(), email],
      );
    }

    const grant = async (
      principalId: string,
      roleKey: string,
      options: { status?: 'ACTIVE' | 'REVOKED'; effectiveTo?: string } = {},
    ) => {
      const status = options.status ?? 'ACTIVE';
      await dataSource.query(
        `INSERT INTO a2_finance_role_assignments
           (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
            interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids, audit_references)
         VALUES ($1,$2,1,$3,$4,'[]',$5,true, now() - interval '1 day', $6, 'a15-support-assign', now(), '[]','[]')`,
        [
          randomUUID(),
          `a15-${roleKey}-${randomUUID().slice(0, 8)}`,
          principalId,
          roleKey,
          status,
          options.effectiveTo ?? new Date(Date.now() + 86_400_000).toISOString(),
        ],
      );
    };
    const scope = async (principalId: string, institutionId: string) => {
      await dataSource.query(
        `INSERT INTO workforce_institution_assignments
           (id, principal_id, institution_id, status, granted_by)
         VALUES ($1,$2,$3,'ACTIVE','a15-support-assign')`,
        [randomUUID(), principalId, institutionId],
      );
    };

    // OPERATIONS carries customer.manage_support_case in the authorization catalogue.
    await grant(PRINCIPALS.actor, 'OPERATIONS');
    await grant(PRINCIPALS.peer, 'OPERATIONS');
    await grant(PRINCIPALS.outsider, 'OPERATIONS');
    await grant(PRINCIPALS.inactive, 'OPERATIONS', { status: 'REVOKED' });
    await grant(PRINCIPALS.noskill, 'FINANCE_PREPARER');
    await scope(PRINCIPALS.actor, institutionA);
    await scope(PRINCIPALS.peer, institutionA);
    await scope(PRINCIPALS.outsider, institutionB);
    await scope(PRINCIPALS.inactive, institutionA);
    await scope(PRINCIPALS.noskill, institutionA);
  }, 120000);

  const createTicket = () =>
    supportService.createTicket({
      subject: 'A15 duplicate debit complaint',
      category: 'TRANSFER' as any,
      description: 'Synthetic complaint used to exercise assignment rules.',
      priority: 'HIGH' as any,
      fundingRequestId: null,
      relatedTransferId: null,
      targetCustomerId: null,
      targetAgentId: null,
      idempotencyKey: null,
      principal: workforcePrincipal(PRINCIPALS.actor),
    });

  const ticketRow = async (ticketId: string) => {
    const rows = await dataSource.query(
      `SELECT assigned_to, status, version FROM support_tickets WHERE id=$1`,
      [ticketId],
    );
    return rows[0] as { assigned_to: string | null; status: string; version: number };
  };

  it('offers only active, in-scope support principals in the picker', async () => {
    const page = await assignees.list(workforcePrincipal(PRINCIPALS.actor));
    const ids = page.data.map((member) => member.principalId);
    expect(ids).toContain(PRINCIPALS.actor);
    expect(ids).toContain(PRINCIPALS.peer);
    expect(ids).not.toContain(PRINCIPALS.outsider);
    expect(ids).not.toContain(PRINCIPALS.inactive);
    expect(ids).not.toContain(PRINCIPALS.noskill);
    expect(page.data.find((member) => member.principalId === PRINCIPALS.peer)?.displayName).toBe(
      EMAILS.peer,
    );
    expect(page.accessMode).toBe('READ_ONLY');
  });

  it('self-assignment succeeds and reports the workflow status move', async () => {
    const ticket = await createTicket();
    const assigned = await supportService.assignTicket({
      ticketId: ticket.id,
      assignedTo: PRINCIPALS.actor,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: ticket.version,
    });
    expect(assigned.assignedTo).toBe(PRINCIPALS.actor);
    expect(assigned.assignedToName).toBe(EMAILS.actor);
    expect(assigned.assigneeState).toBe('KNOWN');
    expect(assigned.status).toBe('IN_PROGRESS');
    const row = await ticketRow(ticket.id);
    expect(row.assigned_to).toBe(PRINCIPALS.actor);
  });

  it('permits reassignment to an in-scope peer and keeps the ownership name', async () => {
    const ticket = await createTicket();
    const first = await supportService.assignTicket({
      ticketId: ticket.id,
      assignedTo: PRINCIPALS.actor,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: ticket.version,
    });
    const second = await supportService.assignTicket({
      ticketId: first.id,
      assignedTo: PRINCIPALS.peer,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: first.version,
    });
    expect(second.assignedTo).toBe(PRINCIPALS.peer);
    expect(second.assignedToName).toBe(EMAILS.peer);
    const reloaded = await supportService.getForInternal(second.id);
    expect(reloaded.assignedTo).toBe(PRINCIPALS.peer);
    expect(reloaded.assignedToName).toBe(EMAILS.peer);
  });

  it.each([
    {
      label: 'fabricated principal',
      target: `${ISSUER}:local-admin-credential:${'f'.repeat(32)}`,
      code: 404,
    },
    { label: 'out-of-scope principal', target: PRINCIPALS.outsider, code: 403 },
    { label: 'inactive principal', target: PRINCIPALS.inactive, code: 400 },
    { label: 'principal without the support permission', target: PRINCIPALS.noskill, code: 403 },
  ])('refuses $label without changing the ticket', async ({ target, code }) => {
    const ticket = await createTicket();
    const before = await ticketRow(ticket.id);
    const auditBefore = await dataSource.query(
      `SELECT count(*)::int AS count FROM audit_events WHERE entity_id=$1`,
      [ticket.id],
    );

    await expect(
      supportService.assignTicket({
        ticketId: ticket.id,
        assignedTo: target,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: ticket.version,
      }),
    ).rejects.toMatchObject({ status: code });

    const after = await ticketRow(ticket.id);
    expect(after.assigned_to).toBe(before.assigned_to);
    expect(after.version).toBe(before.version);
    expect(after.status).toBe(before.status);
    const auditAfter = await dataSource.query(
      `SELECT count(*)::int AS count FROM audit_events WHERE entity_id=$1`,
      [ticket.id],
    );
    expect(auditAfter[0].count).toBe(auditBefore[0].count);
  });

  it('surfaces older tickets with unresolved assignees and lets staff reassign them', async () => {
    const ticket = await createTicket();
    const ghost = 'legacy-support-agent-removed';
    await dataSource.query(
      `UPDATE support_tickets SET assigned_to=$1, updated_at=now(), version=version+1 WHERE id=$2`,
      [ghost, ticket.id],
    );

    const listed = await supportService.listForInternal(1, 20, {
      assignedTo: '__UNRESOLVED__',
    });
    const found = listed.items.find((item) => item.id === ticket.id);
    expect(found).toBeDefined();
    expect(found!.assigneeState).toBe('UNRESOLVED');
    expect(found!.assignedToName).toBeNull();

    const detail = await supportService.getForInternal(ticket.id);
    expect(detail.assigneeState).toBe('UNRESOLVED');

    const repaired = await supportService.assignTicket({
      ticketId: ticket.id,
      assignedTo: PRINCIPALS.peer,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: detail.version,
    });
    expect(repaired.assigneeState).toBe('KNOWN');
    expect(repaired.assignedToName).toBe(EMAILS.peer);
    const afterFilter = await supportService.listForInternal(1, 20, {
      assignedTo: '__UNRESOLVED__',
    });
    expect(afterFilter.items.some((item) => item.id === ticket.id)).toBe(false);
  });
});
