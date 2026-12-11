/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { SupportService } from '../src/support/support.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

/**
 * A15 — staff-controlled reopen of a resolved complaint.
 *
 * A resolved complaint had no way back: the status map is one-way and resolved tickets refuse
 * customer/agent messages, so a repeat complaint became an unlinked duplicate. These tests pin
 * the replacement contract:
 *   - only a RESOLVED ticket reopens, only to OPEN, only with a reason;
 *   - the owner (assignee) and the message history survive;
 *   - CLOSED stays terminal;
 *   - the transition is recorded on the existing audit/outbox path with the actor and the reason;
 *   - once reopened, the original customer or agent can append a message again, with the existing
 *     ownership rules still enforced;
 *   - refused attempts (short reason, stale version, wrong state, wrong principal) leave the
 *     ticket and the audit trail untouched.
 */

const ISSUER = 'https://idp.example.com';
const subjectKey = (email: string) =>
  `local-admin-credential:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
const principalFor = (email: string) => `${ISSUER}:${subjectKey(email)}`;

const EMAILS = {
  actor: 'a15.reopen.actor@monienaija.local',
  peer: 'a15.reopen.peer@monienaija.local',
  outsider: 'a15.reopen.outsider@monienaija.local',
  noskill: 'a15.reopen.noskill@monienaija.local',
};

const PRINCIPALS = {
  actor: principalFor(EMAILS.actor),
  peer: principalFor(EMAILS.peer),
  outsider: principalFor(EMAILS.outsider),
  noskill: principalFor(EMAILS.noskill),
};

const REASON = 'Customer says the same debit reappeared after the earlier fix.';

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

const customerPrincipal = (customerId: string): AuthorizationPrincipal =>
  ({
    type: 'CUSTOMER' as const,
    principalId: `customer:${customerId}`,
    customerId,
    sessionId: `session-${customerId.slice(-8)}`,
    audience: 'customer-app',
    roles: [],
    scopes: [],
    customerAccess: 'FULL',
    agentAccess: 'NONE',
    aggregatorAccess: 'NONE',
    assuranceLevel: 'MFA',
  }) as unknown as AuthorizationPrincipal;

const agentPrincipal = (agentId: string): AuthorizationPrincipal =>
  ({
    type: 'AGENT' as const,
    principalId: `agent:${agentId}`,
    agentId,
    sessionId: `session-${agentId.slice(-8)}`,
    audience: 'agent-app',
    roles: [],
    scopes: [],
    customerAccess: 'NONE',
    agentAccess: 'FULL',
    aggregatorAccess: 'NONE',
    assuranceLevel: 'MFA',
  }) as unknown as AuthorizationPrincipal;

describe('A15 support ticket reopen (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let supportService: SupportService;
  let institutionA: string;
  let institutionB: string;
  let customerA: string;
  let customerB: string;
  let agentA: string;
  let agentB: string;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a15-support-reopen');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    supportService = moduleRef.get(SupportService);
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
    await truncateAllTables(dataSource);

    const institution = async (code: string, name: string): Promise<string> => {
      const id = randomUUID();
      await dataSource.query(
        `INSERT INTO financial_institutions (id, reference, code, legal_name, institution_type, created_by)
         VALUES ($1, $2, $3, $4, 'PSP', 'a15-support-reopen')`,
        [id, `A15R-${code}-${id.slice(0, 8)}`, code, name],
      );
      return id;
    };
    institutionA = await institution('A15RA', 'A15 Reopen Institution A');
    institutionB = await institution('A15RB', 'A15 Reopen Institution B');

    for (const email of Object.values(EMAILS)) {
      await dataSource.query(
        `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
         VALUES ($1, $2, 'PBKDF2$sha256$10000$unused$unused', 'PBKDF2')`,
        [randomUUID(), email],
      );
    }

    const grant = async (principalId: string, roleKey: string) => {
      await dataSource.query(
        `INSERT INTO a2_finance_role_assignments
           (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
            interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids, audit_references)
         VALUES ($1,$2,1,$3,$4,'[]','ACTIVE',true, now() - interval '1 day', $5, 'a15-support-reopen', now(), '[]','[]')`,
        [
          randomUUID(),
          `a15r-${roleKey}-${randomUUID().slice(0, 8)}`,
          principalId,
          roleKey,
          new Date(Date.now() + 86_400_000).toISOString(),
        ],
      );
    };
    const scope = async (principalId: string, institutionId: string) => {
      await dataSource.query(
        `INSERT INTO workforce_institution_assignments
           (id, principal_id, institution_id, status, granted_by)
         VALUES ($1,$2,$3,'ACTIVE','a15-support-reopen')`,
        [randomUUID(), principalId, institutionId],
      );
    };

    await grant(PRINCIPALS.actor, 'OPERATIONS');
    await grant(PRINCIPALS.peer, 'OPERATIONS');
    await grant(PRINCIPALS.outsider, 'OPERATIONS');
    await grant(PRINCIPALS.noskill, 'FINANCE_PREPARER');
    await scope(PRINCIPALS.actor, institutionA);
    await scope(PRINCIPALS.peer, institutionA);
    await scope(PRINCIPALS.outsider, institutionB);
    await scope(PRINCIPALS.noskill, institutionA);

    const customer = async (reference: string): Promise<string> => {
      const id = randomUUID();
      await dataSource.query(
        `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
         VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED')`,
        [id, reference],
      );
      return id;
    };
    customerA = await customer(`a15r-customer-${randomUUID().slice(0, 8)}`);
    customerB = await customer(`a15r-customer-${randomUUID().slice(0, 8)}`);

    const agent = async (reference: string): Promise<string> => {
      const id = randomUUID();
      await dataSource.query(
        `INSERT INTO agents (id, reference, status, agent_class_id, version)
         VALUES ($1,$2,'ACTIVE',NULL,1)`,
        [id, reference],
      );
      return id;
    };
    agentA = await agent(`A15R-AGENT-${randomUUID().slice(0, 8)}`);
    agentB = await agent(`A15R-AGENT-${randomUUID().slice(0, 8)}`);
  }, 120000);

  const createTicket = (target: { customerId?: string; agentId?: string } = {}) =>
    supportService.createTicket({
      subject: 'A15 reopen complaint',
      category: 'TRANSFER' as any,
      description: 'Synthetic complaint used to exercise the reopen command.',
      priority: 'HIGH' as any,
      fundingRequestId: null,
      relatedTransferId: null,
      targetCustomerId: target.customerId ?? null,
      targetAgentId: target.agentId ?? null,
      idempotencyKey: null,
      principal: workforcePrincipal(PRINCIPALS.actor),
    });

  const ticketRow = async (ticketId: string) => {
    const rows = await dataSource.query(
      `SELECT assigned_to, status, version, resolved_at, closed_at FROM support_tickets WHERE id=$1`,
      [ticketId],
    );
    return rows[0] as {
      assigned_to: string | null;
      status: string;
      version: number;
      resolved_at: string | null;
      closed_at: string | null;
    };
  };

  const resolveTicket = async (ticket: { id: string; version: number }) => {
    const assigned = await supportService.assignTicket({
      ticketId: ticket.id,
      assignedTo: PRINCIPALS.actor,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: ticket.version,
    });
    return supportService.updateStatus({
      ticketId: ticket.id,
      status: 'RESOLVED' as any,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: assigned.version,
    });
  };

  const auditEvents = async (ticketId: string) => {
    const rows = await dataSource.query(
      `SELECT action, actor, previous_values, new_values FROM audit_events
        WHERE entity_id=$1 ORDER BY occurred_at ASC`,
      [ticketId],
    );
    return rows as Array<{
      action: string;
      actor: string;
      previous_values: any;
      new_values: any;
    }>;
  };

  it('reopens a resolved ticket to OPEN with the actor, reason and history intact', async () => {
    const ticket = await createTicket();
    const resolved = await resolveTicket(ticket);
    expect(resolved.status).toBe('RESOLVED');

    const reopened = await supportService.reopenTicket({
      ticketId: ticket.id,
      reason: REASON,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: resolved.version,
    });

    expect(reopened.status).toBe('OPEN');
    expect(reopened.id).toBe(ticket.id);
    expect(reopened.version).toBe(resolved.version + 1);
    expect(reopened.assignedTo).toBe(PRINCIPALS.actor);
    expect(reopened.resolvedAt).toBeNull();

    const row = await ticketRow(ticket.id);
    expect(row.status).toBe('OPEN');
    expect(row.assigned_to).toBe(PRINCIPALS.actor);
    expect(row.resolved_at).toBeNull();
    expect(row.closed_at).toBeNull();

    const events = await auditEvents(ticket.id);
    const reopenEvent = events.filter((e) => e.action === 'SUPPORT_TICKET_REOPENED');
    expect(reopenEvent).toHaveLength(1);
    expect(reopenEvent[0]!.actor).toBe(PRINCIPALS.actor);
    expect(reopenEvent[0]!.previous_values.status).toBe('RESOLVED');
    expect(reopenEvent[0]!.new_values.status).toBe('OPEN');
    expect(reopenEvent[0]!.new_values.reason).toBe(REASON);

    const outbox = await dataSource.query(
      `SELECT event_type, payload FROM outbox_events
        WHERE aggregate_id=$1 AND event_type='support.ticket.reopened'`,
      [ticket.id],
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0].payload.reason).toBe(REASON);
    expect(outbox[0].payload.actor).toBe(PRINCIPALS.actor);

    // The reopened ticket is back in the open queue and still lists under its owner.
    const queue = await supportService.listForInternal(1, 50, { status: 'OPEN' as any });
    expect(queue.items.some((item) => item.id === ticket.id)).toBe(true);
    const owned = await supportService.listForInternal(1, 50, {
      assignedTo: PRINCIPALS.actor,
    });
    expect(owned.items.find((item) => item.id === ticket.id)?.status).toBe('OPEN');
  });

  it('keeps CLOSED terminal and leaves the ticket and audit trail unchanged', async () => {
    const ticket = await createTicket();
    const resolved = await resolveTicket(ticket);
    const closed = await supportService.updateStatus({
      ticketId: ticket.id,
      status: 'CLOSED' as any,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: resolved.version,
    });
    const before = await ticketRow(ticket.id);
    const auditBefore = await auditEvents(ticket.id);

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason: REASON,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: closed.version,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const after = await ticketRow(ticket.id);
    expect(after.status).toBe('CLOSED');
    expect(after.version).toBe(before.version);
    expect(new Date(after.closed_at!).getTime()).toBe(new Date(before.closed_at!).getTime());
    expect(await auditEvents(ticket.id)).toHaveLength(auditBefore.length);
  });

  it('refuses to reopen a ticket that was never resolved', async () => {
    const ticket = await createTicket();
    const before = await ticketRow(ticket.id);

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason: REASON,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: ticket.version,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const after = await ticketRow(ticket.id);
    expect(after.status).toBe('OPEN');
    expect(after.version).toBe(before.version);
  });

  it.each([
    { label: 'missing reason', reason: '' },
    { label: 'too-short reason', reason: 'fix it' },
  ])('refuses $label without changing the ticket', async ({ reason }) => {
    const ticket = await createTicket();
    const resolved = await resolveTicket(ticket);
    const before = await ticketRow(ticket.id);
    const auditBefore = await auditEvents(ticket.id);

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: resolved.version,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const after = await ticketRow(ticket.id);
    expect(after.status).toBe('RESOLVED');
    expect(after.version).toBe(before.version);
    expect(await auditEvents(ticket.id)).toHaveLength(auditBefore.length);
  });

  it('refuses a stale version and a non-workforce principal without side effects', async () => {
    const ticket = await createTicket();
    const resolved = await resolveTicket(ticket);
    const before = await ticketRow(ticket.id);

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason: REASON,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: resolved.version - 1,
      }),
    ).rejects.toMatchObject({ status: 409 });

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason: REASON,
        principal: customerPrincipal(customerA),
      }),
    ).rejects.toMatchObject({ status: 403 });

    const after = await ticketRow(ticket.id);
    expect(after.status).toBe('RESOLVED');
    expect(after.version).toBe(before.version);
  });

  it('lets the original customer append a follow-up only after the ticket is reopened', async () => {
    const ticket = await createTicket({ customerId: customerA });
    const resolved = await resolveTicket(ticket);

    await expect(
      supportService.addMessage({
        ticketId: ticket.id,
        body: 'It is happening again.',
        isInternal: false,
        idempotencyKey: null,
        principal: customerPrincipal(customerA),
      }),
    ).rejects.toMatchObject({ status: 409 });

    await supportService.reopenTicket({
      ticketId: ticket.id,
      reason: REASON,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: resolved.version,
    });

    const message = await supportService.addMessage({
      ticketId: ticket.id,
      body: 'It is happening again on the same transfer.',
      isInternal: false,
      idempotencyKey: null,
      principal: customerPrincipal(customerA),
    });
    expect(message.authorType).toBe('CUSTOMER');
    expect(message.body).toBe('It is happening again on the same transfer.');

    const history = await supportService.listMessages(
      ticket.id,
      workforcePrincipal(PRINCIPALS.actor),
    );
    expect(
      history.some((entry) => entry.body === 'It is happening again on the same transfer.'),
    ).toBe(true);

    // Ownership is still enforced: another customer cannot append to this ticket.
    await expect(
      supportService.addMessage({
        ticketId: ticket.id,
        body: 'Wrong customer trying to append.',
        isInternal: false,
        idempotencyKey: null,
        principal: customerPrincipal(customerB),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('lets only the bound agent append a follow-up after the reopen', async () => {
    const ticket = await createTicket({ agentId: agentA });
    const resolved = await resolveTicket(ticket);

    await expect(
      supportService.addMessage({
        ticketId: ticket.id,
        body: 'Still failing at the terminal.',
        isInternal: false,
        idempotencyKey: null,
        principal: agentPrincipal(agentA),
      }),
    ).rejects.toMatchObject({ status: 409 });

    await supportService.reopenTicket({
      ticketId: ticket.id,
      reason: REASON,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: resolved.version,
    });

    const message = await supportService.addMessage({
      ticketId: ticket.id,
      body: 'Still failing at the terminal after the fix.',
      isInternal: false,
      idempotencyKey: null,
      principal: agentPrincipal(agentA),
    });
    expect(message.authorType).toBe('AGENT');

    await expect(
      supportService.addMessage({
        ticketId: ticket.id,
        body: 'Unrelated agent trying to append.',
        isInternal: false,
        idempotencyKey: null,
        principal: agentPrincipal(agentB),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a second reopen and leaves the reopened ticket untouched', async () => {
    const ticket = await createTicket();
    const resolved = await resolveTicket(ticket);
    const first = await supportService.reopenTicket({
      ticketId: ticket.id,
      reason: REASON,
      principal: workforcePrincipal(PRINCIPALS.actor),
      version: resolved.version,
    });
    const auditBefore = await auditEvents(ticket.id);

    await expect(
      supportService.reopenTicket({
        ticketId: ticket.id,
        reason: REASON,
        principal: workforcePrincipal(PRINCIPALS.actor),
        version: first.version,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const row = await ticketRow(ticket.id);
    expect(row.status).toBe('OPEN');
    expect(row.version).toBe(first.version);
    expect(await auditEvents(ticket.id)).toHaveLength(auditBefore.length);
  });
});
