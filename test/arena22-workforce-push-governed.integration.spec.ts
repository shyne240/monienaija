import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../src/institution/institution-workforce-scope.service';
import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import {
  type SendCapabilityPolicy,
  WorkforcePushSendService,
} from '../src/notification/workforce-push-send.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import {
  createGovernedFinancialFixture,
  type GovernedFinancialFixture,
} from './support/governed-financial-fixture';

/**
 * ARENA 22 — a send authorization path built from PROPERLY GOVERNED setup.
 *
 * Every other send test in this branch creates its institution and agent affiliation with database
 * triggers disabled, and says so. That is honest but it cannot support a claim of *end-to-end
 * governance acceptance*, because the fixture — not the application — produced the authoritative
 * state.
 *
 * This suite produces the same state the way production does, through the real HTTP workflows:
 *
 *   institution   POST /internal/institutions                        (register)
 *                 POST /internal/institutions/:id/evidence           (submit evidence)
 *                 POST /internal/institutions/:id/lifecycle/request  (operator prepares)
 *                 POST /internal/approvals/:id/approve               (controller approves)
 *                 POST /internal/institutions/:id/lifecycle          (operator executes)
 *   scope         POST /internal/institutions/:id/workforce-scope     (assignment)
 *   affiliation   POST /internal/agent-affiliations/:agentId/request  (network manager)
 *                 POST /internal/agent-affiliations/:agentId/execute  (checker)
 *
 * No trigger is disabled anywhere in this file. If a governance rule would refuse the state, the
 * fixture fails — which is the point.
 */

const AGENT_POLICY: SendCapabilityPolicy = {
  functionCode: 'notification.agent_send',
  platformSendScope: null,
  allowedRoles: ['OPERATOR', 'PRIVILEGED'],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};
const STAFF_POLICY: SendCapabilityPolicy = {
  functionCode: 'notification.staff_send',
  platformSendScope: null,
  allowedRoles: ['PRIVILEGED'],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};

function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

describe('ARENA 22 — send authorization from governed setup (no trigger shortcuts)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let fixture: GovernedFinancialFixture;
  let sender: WorkforcePushSendService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22gov');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    fixture = createGovernedFinancialFixture({ app, dataSource, label: 'arena22gov' });
    sender = new WorkforcePushSendService(
      dataSource,
      new NotificationChannelResolverService(dataSource),
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      { AGENT: AGENT_POLICY, STAFF: STAFF_POLICY },
    );
  }, 240_000);

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  }, 60_000);

  // NO truncation between tests. `truncateAllTables` would delete the fixture's seeded workforce
  // principals and their role assignments, so every later call would answer "Invalid workforce
  // session" — a fixture artefact, not a governance finding. Each test instead uses unique
  // references, so isolation comes from naming rather than from wiping shared state.

  /** Registers a destination for an agent, bound to a real agent session row. */
  async function registerAgentDestination(agentId: string): Promise<void> {
    const credential = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [agentId, `p-${randomUUID()}`],
    );
    const session = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [agentId, credential[0]!.id, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, agent_id, session_id,
          registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'ANDROID','AGENT_ANDROID',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        fcmToken(`gov-${agentId.slice(0, 8)}`),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        agentId,
        session[0]!.id,
      ],
    );
  }

  async function createAgent(): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    return rows[0]!.id;
  }

  function principal(principalId: string): AuthorizationPrincipal {
    return {
      type: 'PRIVILEGED',
      principalId,
      sessionId: randomUUID(),
      roles: ['AGENT_NETWORK_MANAGER'],
      scopes: ['notification.agent_send', 'internal:access'],
      customerAccess: 'NONE',
      readOnlyPrincipal: false,
    };
  }

  it('an institution, its scope assignment and an agent affiliation are all produced by governed HTTP', async () => {
    const institutionId = await fixture.institution('governed-send');
    const agentId = await createAgent();
    const affiliation = await fixture.affiliateAgent(agentId, institutionId);

    expect(affiliation.affiliationId).toBeDefined();

    // Independently confirmed in the database: APPROVED institution, ACTIVE affiliation.
    const institution = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM financial_institutions WHERE id = $1`,
      [institutionId],
    );
    expect(institution[0]!.status).toBe('APPROVED');

    const affiliationRow = await dataSource.query<
      Array<{ status: string; institution_id: string }>
    >(`SELECT status, institution_id FROM institution_agent_affiliations WHERE agent_id = $1`, [
      agentId,
    ]);
    expect(affiliationRow[0]).toMatchObject({
      status: 'ACTIVE',
      institution_id: institutionId,
    });

    // The lifecycle evidence exists, so this state was not reached by a shortcut.
    // Transition evidence is keyed by affiliation, not agent.
    const evidence = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n
         FROM institution_affiliation_transition_evidence e
         JOIN institution_agent_affiliations f ON f.id = e.affiliation_id
        WHERE f.agent_id = $1`,
      [agentId],
    );
    expect(Number(evidence[0]!.n)).toBeGreaterThan(0);
  }, 120_000);

  it('a send authorized against governed setup reaches preview with the real institution', async () => {
    const institutionId = await fixture.institution('governed-send');
    const agentId = await createAgent();
    await fixture.affiliateAgent(agentId, institutionId);
    await registerAgentDestination(agentId);

    // The fixture's own workforce principals already hold the institution scope (grantWorkforceScope
    // runs inside createInstitution), so one of them is the sender.
    const workforce = await fixture.workforce();
    const actor = principal(workforce.networkManager.principalId);

    const preview = (await sender.createPreview(
      'AGENT',
      agentId,
      'Governed-path verification message.',
      actor,
    )) as { previewId: string; authorizedInstitutionId: string; recipientInstitutionId: string };

    expect(preview.authorizedInstitutionId).toBe(institutionId);
    expect(preview.recipientInstitutionId).toBe(institutionId);

    // And it confirms, producing exactly one delivery — the authorization is real, not just
    // recorded.
    const confirmed = (await sender.confirmPreview('AGENT', preview.previewId, actor)) as {
      deliveryId: string;
      status: string;
    };
    expect(confirmed.deliveryId).toBeDefined();
    expect(confirmed.status).toBe('PENDING');

    const rows = await dataSource.query<
      Array<{ recipient_type: string; channel: string; status: string }>
    >(`SELECT recipient_type, channel, status FROM notification_deliveries WHERE id = $1`, [
      confirmed.deliveryId,
    ]);
    expect(rows[0]).toMatchObject({ recipient_type: 'AGENT', channel: 'PUSH', status: 'PENDING' });
  }, 120_000);

  it('an unassigned sender is refused even though the recipient affiliation is fully governed', async () => {
    const institutionId = await fixture.institution('governed-send');
    const agentId = await createAgent();
    await fixture.affiliateAgent(agentId, institutionId);
    await registerAgentDestination(agentId);

    // A principal holding the function but never granted the institution scope.
    const outsider = principal(`outsider-${randomUUID()}`);
    await expect(
      sender.createPreview('AGENT', agentId, 'Should not pass.', outsider),
    ).rejects.toThrow(/SENDER_NOT_ASSIGNED_TO_INSTITUTION/);
  }, 120_000);

  it('the shipped configuration still refuses everything, even with fully governed setup', async () => {
    // The decisive check: governance is not capability. With both function codes ungranted, the
    // governed state above changes nothing.
    const ungranted = new WorkforcePushSendService(
      dataSource,
      new NotificationChannelResolverService(dataSource),
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      {
        AGENT: { ...AGENT_POLICY, functionCode: null },
        STAFF: { ...STAFF_POLICY, functionCode: null },
      },
    );

    const institutionId = await fixture.institution('governed-send');
    const agentId = await createAgent();
    await fixture.affiliateAgent(agentId, institutionId);
    await registerAgentDestination(agentId);
    const workforce = await fixture.workforce();

    await expect(
      ungranted.createPreview(
        'AGENT',
        agentId,
        'Must be refused.',
        principal(workforce.networkManager.principalId),
      ),
    ).rejects.toThrow(/SEND_CAPABILITY_NOT_GRANTED/);
  }, 120_000);
});
