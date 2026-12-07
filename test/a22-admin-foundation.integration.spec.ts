/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
import { UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import type { A2WorkforceConfigurationV1 } from '../src/authorization/workforce-authentication.types';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AggregatorService } from '../src/aggregator/aggregator.service';

import { AUTHORIZATION_ROLE_FUNCTION_SEED } from '../src/authorization-catalogue/authorization-catalogue.seed';

describe('A22 Admin Backend Foundation (real PostgreSQL + real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let classService: AgentClassService;
  let appService: AgentApplicationService;
  let lifecycleService: AgentLifecycleService;
  let aggregatorService: AggregatorService;

  const workforceConfig: A2WorkforceConfigurationV1 = {
    enabled: true,
    oidcIssuer: 'https://workforce.test',
    oidcJwksUri: 'https://workforce.test/jwks',
    oidcAudience: 'workforce',
    oidcClientId: 'test-client',
    internalAudience: 'workforce-admin',
    sessionTtlSeconds: 900,
    jwksJson: [],
    adminScopes: ['privileged:execute'],
    financeRoles: [],
    makerCheckerRules: [],
    rateLimits: [],
    trustedProxies: ['127.0.0.1'],
  } as unknown as A2WorkforceConfigurationV1;

  // Most A22 scenarios use legacy synthetic workforce identities for general foundation
  // behavior. Governance-specific cases use the `workforce-TYPE|ROLE_KEY` format and derive
  // scopes directly from the approved role catalogue rather than granting a blanket scope set.
  const PRIVILEGED_WORKFORCE_FUNCTION_SCOPES = [
    'agent.suspend',
    'agent.terminate',
    'agent.reactivate',
    'agent.activate',
    'agent.review_application',
    'agent.manage_credentials',
    'agent.manage_outlets_terminals',
    'aggregator.manage',
    'workforce.user.create',
    'workforce.user.suspend',
    'customer.suspend',
    'customer.activate',
    'customer.close',
    'agent.view',
    'customer.view',
    'reconciliation.view',
    'transaction.view',
  ];
  const mockWorkforceSessions = {
    validate: (token: string, audience: string) =>
      Promise.resolve().then(() => {
        if (!token || !token.startsWith('workforce-'))
          throw new UnauthorizedException('invalid workforce token');
        const [identity, roleRaw] = token.replace('workforce-', '').split('|');
        const type = identity!.toUpperCase();
        const roleKey = roleRaw?.toUpperCase();
        const allowed = [
          'SUPPORT',
          'OPERATOR',
          'SERVICE',
          'PRIVILEGED',
          'AGENT',
          'CUSTOMER',
          'AGGREGATOR',
        ];
        if (!allowed.includes(type)) throw new UnauthorizedException('invalid type');
        const catalogueScopes = roleKey
          ? AUTHORIZATION_ROLE_FUNCTION_SEED.filter(
              (assignment) => assignment.roleKey === roleKey,
            ).map((assignment) => assignment.functionCode)
          : [];
        return {
          type,
          principalId: `workforce-${type.toLowerCase()}-${roleKey?.toLowerCase() ?? 'legacy'}`,
          audience,
          roles: roleKey ? [roleKey] : [],
          scopes: roleKey
            ? catalogueScopes
            : ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(type)
              ? PRIVILEGED_WORKFORCE_FUNCTION_SCOPES
              : [],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
          // Governance flows (Decision 7 agent funding, maker-checker) require an MFA-assured
          // workforce session. Role-scoped tokens model a real MFA-established session; the
          // legacy role-less token keeps its prior PASSWORD assurance so non-governance
          // assertions are unchanged. The application control itself is not relaxed.
          assuranceLevel: roleKey ? 'MFA' : 'PASSWORD',
        } as Awaited<ReturnType<A2WorkforceSessionService['validate']>>;
      }),
  };

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a22admin');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(A2WorkforceSessionService)
      .useValue(mockWorkforceSessions)
      .overrideProvider(A2_WORKFORCE_CONFIG)
      .useValue(workforceConfig)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    classService = moduleRef.get(AgentClassService);
    appService = moduleRef.get(AgentApplicationService);
    lifecycleService = moduleRef.get(AgentLifecycleService);
    aggregatorService = moduleRef.get(AggregatorService);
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

  async function createActiveAgent(): Promise<string> {
    const cls = await classService.create({
      reference: `cls-a22-${randomUUID().slice(0, 8)}`,
      code: `A22-${randomUUID().slice(0, 6)}`,
      name: 'A22 Class',
      isActive: true,
      applicableServices: [
        'CASH_IN',
        'CASH_OUT',
        'CASH_TO_CASH',
        'AGENT_FUNDING',
        'AGENT_DEFUNDING',
      ] as any,
      applicableLimits: {} as any,
      actor: 'test-actor',
    });
    const appEntity = await appService.create({
      agentClassId: cls.id,
      applicantReference: `h-a22-${randomUUID()}`,
      businessName: `Biz A22 ${randomUUID().slice(0, 4)}`,
      contactEmail: `a22-${randomUUID().slice(0, 6)}@test.com`,
      actor: 'applicant-a22',
    });
    await appService.submit(appEntity.id, 'applicant-a22');
    await dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [appEntity.id],
    );
    const agent = await lifecycleService.activateFromApplication(appEntity.id, 'test-actor');
    return agent.id;
  }

  async function createCustomer(): Promise<string> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`cust-a22-${randomUUID()}`],
    );
    return rows[0]!.id;
  }

  function workforceToken(type: string, roleKey?: string): string {
    return `workforce-${type}${roleKey ? `|${roleKey}` : ''}`;
  }

  // Helper to get agent/customer bearer via real login (for negative tests)

  it('1. Unauthenticated reject (no token) for admin reads', async () => {
    await request(app.getHttpServer()).get('/api/v1/internal/agents').expect(401);
    await request(app.getHttpServer()).get('/api/v1/internal/customers').expect(401);
    await request(app.getHttpServer()).get('/api/v1/internal/aggregators').expect(401);
    await request(app.getHttpServer()).get('/api/v1/internal/audit').expect(401);
    await request(app.getHttpServer()).get('/api/v1/internal/reconciliation/report').expect(401);
  });

  it('2. Customer cannot access admin (mock customer workforce token)', async () => {
    const token = workforceToken('CUSTOMER');
    await request(app.getHttpServer())
      .get('/api/v1/internal/agents')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/internal/customers')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/internal/aggregators')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('3. Agent cannot access admin', async () => {
    const token = workforceToken('AGENT');
    await request(app.getHttpServer())
      .get('/api/v1/internal/agents')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/internal/customers')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/internal/aggregators')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    // Also test via real agent session if available - should be 401 (workforce route, not agent)
    const agentId = await createActiveAgent();
    const { pbkdf2Sync } = await import('node:crypto');
    const salt = Buffer.from('a22-test-salt');
    const digest = pbkdf2Sync('pw-a22', salt, 10_000, 32, 'sha256');
    const hash2 = `PBKDF2$sha256$10000$${salt.toString('base64url')}$${digest.toString('base64url')}`;
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status) VALUES ($1,$2,'PBKDF2',1,now(),'ACTIVE')`,
      [agentId, hash2],
    );
    const login = await request(app.getHttpServer())
      .post('/api/v1/agents/sessions')
      .send({ agentId, password: 'pw-a22' })
      .expect(200);
    const agentToken = login.body.accessToken as string;
    const res = await request(app.getHttpServer())
      .get('/api/v1/internal/agents')
      .set('Authorization', `Bearer ${agentToken}`);
    expect([401, 403, 500].includes(res.status)).toBe(true);
    expect(res.status).not.toBe(200);
  });

  it('4. Workforce SUPPORT/OPERATOR/SERVICE/PRIVILEGED can access admin list', async () => {
    // Ensure at least one agent and customer and aggregator exist
    await createActiveAgent();
    await createCustomer();
    await aggregatorService.create({
      reference: `agg-a22-${randomUUID().slice(0, 8)}`,
      code: `AGG-${randomUUID().slice(0, 6)}`,
      corporateName: 'Agg A22',
      actor: 'test-actor',
    });

    for (const type of ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']) {
      const token = workforceToken(type);
      const resAgents = await request(app.getHttpServer())
        .get('/api/v1/internal/agents')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(resAgents.body.data).toBeDefined();
      expect(Array.isArray(resAgents.body.data)).toBe(true);
      const resCustomers = await request(app.getHttpServer())
        .get('/api/v1/internal/customers')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(resCustomers.body.data).toBeDefined();
      const resAggregators = await request(app.getHttpServer())
        .get('/api/v1/internal/aggregators')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(resAggregators.body.data).toBeDefined();
    }
  });

  it('5. Workforce can get single agent/customer', async () => {
    const agentId = await createActiveAgent();
    const customerId = await createCustomer();
    const token = workforceToken('SUPPORT');
    const resAgent = await request(app.getHttpServer())
      .get(`/api/v1/internal/agents/${agentId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(resAgent.body.id).toBe(agentId);
    expect(resAgent.body.reference).toBeDefined();
    // Ensure no sensitive fields
    const agentStr = JSON.stringify(resAgent.body).toLowerCase();
    expect(agentStr).not.toContain('password');
    expect(agentStr).not.toContain('pin');
    expect(agentStr).not.toContain('secret');
    expect(agentStr).not.toContain('token');

    const resCustomer = await request(app.getHttpServer())
      .get(`/api/v1/internal/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(resCustomer.body.id).toBe(customerId);
    const custStr = JSON.stringify(resCustomer.body).toLowerCase();
    expect(custStr).not.toContain('password');
    expect(custStr).not.toContain('pin');
    expect(custStr).not.toContain('secret');
  });

  it('6. Pagination works for admin lists', async () => {
    const token = workforceToken('PRIVILEGED');
    // Create 3 agents
    await createActiveAgent();
    await createActiveAgent();
    await createActiveAgent();
    const res = await request(app.getHttpServer())
      .get('/api/v1/internal/agents?page=1&limit=2')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(2);
    expect(res.body.total).toBeGreaterThanOrEqual(3);
    expect(res.body.data.length).toBe(2);
    const res2 = await request(app.getHttpServer())
      .get('/api/v1/internal/agents?page=2&limit=2')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(res2.body.page).toBe(2);
    expect(res2.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it('filters the full directory before paging, scopes active assignments, and preserves stable ties', async () => {
    const token = workforceToken('PRIVILEGED');
    const ids = [
      await createActiveAgent(),
      await createActiveAgent(),
      await createActiveAgent(),
    ].sort();
    const [first, second, suspended] = ids;
    const unique = `Directory%_${randomUUID()}`;
    const classes: Array<{ agent_class_id: string }> = await dataSource.query(
      'SELECT agent_class_id FROM agents WHERE id = $1',
      [first],
    );
    const classId = classes[0]!.agent_class_id;
    for (const [index, id] of ids.entries()) {
      await dataSource.query(
        `UPDATE agents SET reference = $2, agent_class_id = $3, created_at = '2026-01-01' WHERE id = $1`,
        [id, `${unique}-${index}`, classId],
      );
    }
    const wildcardDecoy = await createActiveAgent();
    await dataSource.query('UPDATE agents SET reference = $2 WHERE id = $1', [
      wildcardDecoy,
      unique.replace('%_', 'AB'),
    ]);
    const aggregator = await aggregatorService.create({
      reference: `agg-filter-${randomUUID()}`,
      code: `DIR-${randomUUID().slice(0, 8)}`,
      corporateName: 'Directory fixture aggregator',
      actor: 'fixture',
    });
    await aggregatorService.activate(aggregator.id, 'fixture');
    const base = '/api/v1/internal/agents';
    const auth = `Bearer ${token}`;
    for (const agentId of ids) {
      await request(app.getHttpServer())
        .post(`/api/v1/internal/aggregators/${aggregator.id}/agents`)
        .set('Authorization', auth)
        .send({ agentId })
        .expect(201);
    }
    await request(app.getHttpServer())
      .post(`/api/v1/internal/aggregators/${aggregator.id}/agents/${suspended}/suspend`)
      .set('Authorization', auth)
      .expect(200);

    const filter = {
      search: unique.toLowerCase(),
      agentClassId: classId,
      aggregatorId: aggregator.id,
      status: 'ACTIVE',
      sort: 'oldest',
      limit: 1,
    };
    for (const [i, id] of [first, second].entries()) {
      const res = await request(app.getHttpServer())
        .get(base)
        .query({ ...filter, page: i + 1 })
        .set('Authorization', auth)
        .expect(200);
      expect(res.body).toMatchObject({ data: [{ id }], page: i + 1, limit: 1, total: 2 });
    }
    const literal = await request(app.getHttpServer())
      .get(base)
      .query({ search: unique })
      .set('Authorization', auth)
      .expect(200);
    expect(literal.body.total).toBe(3);
    const byId = await request(app.getHttpServer())
      .get(base)
      .query({ search: second })
      .set('Authorization', auth)
      .expect(200);
    expect(byId.body).toMatchObject({ data: [{ id: second }], total: 1 });
    const mismatched = await request(app.getHttpServer())
      .get(base)
      .query({ ...filter, status: 'PENDING' })
      .set('Authorization', auth)
      .expect(200);
    expect(mismatched.body).toMatchObject({ data: [], total: 0 });
    for (const query of [
      { page: '2x' },
      { agentClassId: 'invalid' },
      { aggregatorId: 'invalid' },
      { sort: 'random' },
      { status: 'UNKNOWN' },
    ]) {
      await request(app.getHttpServer())
        .get(base)
        .query(query)
        .set('Authorization', auth)
        .expect(400);
    }
    await request(app.getHttpServer()).get(base).query(filter).expect(401);
    const denied = `Bearer ${workforceToken('SUPPORT', 'SUPPORT')}`;
    for (const path of [base, `${base}/${second}`]) {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', denied)
        .expect(403);
      expect(JSON.stringify(response.body)).not.toContain(unique);
    }
    const reader = `Bearer ${workforceToken('OPERATOR', 'FINANCE_AUDITOR')}`;
    const detail = await request(app.getHttpServer())
      .get(`${base}/${second}`)
      .set('Authorization', reader)
      .expect(200);
    expect(detail.body).toEqual(byId.body.data[0]);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/admin/agents/${second}/suspend`)
      .set('Authorization', reader)
      .send({ reason: 'view permission must not allow lifecycle writes' })
      .expect(403);
    const unchanged = await request(app.getHttpServer())
      .get(`${base}/${second}`)
      .set('Authorization', reader)
      .expect(200);
    expect(unchanged.body).toEqual(detail.body);
  });

  it('shows the recorded business name and finds Agents by a partial name, keeping reference and exact-ID search', async () => {
    const token = workforceToken('PRIVILEGED');
    const auth = `Bearer ${token}`;
    const base = '/api/v1/internal/agents';
    // Two Agents really named "Zuru Kaduna Feeds" — the duplication is the point: staff must be
    // able to tell them apart, so neither may be hidden and neither may lose its reference.
    const first = await createActiveAgent();
    const second = await createActiveAgent();
    await dataSource.query(
      `UPDATE agent_applications SET business_name = 'Zuru Kaduna Feeds'
        WHERE id = (SELECT origin_application_id FROM agents WHERE id = $1)`,
      [first],
    );
    await dataSource.query(
      `UPDATE agent_applications SET business_name = 'Zuru Kaduna Feeds'
        WHERE id = (SELECT origin_application_id FROM agents WHERE id = $1)`,
      [second],
    );
    // An Agent that never recorded a name must stay in the directory with a null name.
    const unnamed = await createActiveAgent();
    await dataSource.query(
      `UPDATE agent_applications SET business_name = NULL
        WHERE id = (SELECT origin_application_id FROM agents WHERE id = $1)`,
      [unnamed],
    );
    // A decoy whose name only matches the LIKE wildcards, never the business name itself.
    const decoy = await createActiveAgent();
    await dataSource.query(
      `UPDATE agent_applications SET business_name = 'Zurb Kxduna Feeds'
        WHERE id = (SELECT origin_application_id FROM agents WHERE id = $1)`,
      [decoy],
    );

    interface DirectoryRow {
      id: string;
      reference: string;
      businessName: string | null;
    }
    interface DirectoryPage {
      data: DirectoryRow[];
      total: number;
    }
    const byPartialName: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ search: 'zuru kad' })
      .set('Authorization', auth)
      .expect(200);
    expect(new Set(byPartialName.body.data.map((row) => row.id))).toEqual(new Set([first, second]));
    expect(byPartialName.body.total).toBe(2);
    for (const row of byPartialName.body.data) {
      expect(row.businessName).toBe('Zuru Kaduna Feeds');
      expect(row.reference).toBeTruthy();
    }
    // The two same-named rows are distinguishable: distinct ids and distinct references.
    expect(new Set(byPartialName.body.data.map((row) => row.reference)).size).toBe(2);

    // Reference search is unchanged (case-insensitive substring, as the pre-existing filter).
    const secondReferenceRows: Array<{ reference: string }> = await dataSource.query(
      'SELECT reference FROM agents WHERE id = $1',
      [second],
    );
    const secondReference = secondReferenceRows[0]!.reference;
    const byReference: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ search: secondReference.slice(0, 6).toLowerCase() })
      .set('Authorization', auth)
      .expect(200);
    expect(byReference.body.data.map((row) => row.id)).toContain(second);
    expect(byReference.body.total).toBe(byReference.body.data.length);

    // Exact-ID search is unchanged.
    const byId: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ search: unnamed })
      .set('Authorization', auth)
      .expect(200);
    expect(byId.body).toMatchObject({ data: [{ id: unnamed, businessName: null }], total: 1 });

    // A name that was never recorded is reported as null, not borrowed from another row.
    expect(byId.body.data[0]!.businessName).toBeNull();
    // Single-Agent read projects the same recorded name.
    const detail = await request(app.getHttpServer())
      .get(`${base}/${first}`)
      .set('Authorization', auth)
      .expect(200);
    expect(detail.body).toMatchObject({ id: first, businessName: 'Zuru Kaduna Feeds' });
    expect(detail.body).toEqual(byPartialName.body.data.find((row) => row.id === first));

    // Wildcards typed by staff stay literal. `%` must never behave as "match everything": the
    // two Zuru rows contain no literal `%`, so they cannot come back for it, and the wildcard
    // total stays below the unfiltered directory total.
    const unfiltered: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ limit: 100 })
      .set('Authorization', auth)
      .expect(200);
    expect(unfiltered.body.total).toBeGreaterThan(2);
    const wildcard: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ search: '%' })
      .set('Authorization', auth)
      .expect(200);
    expect(wildcard.body.total).toBeLessThan(unfiltered.body.total);
    expect(wildcard.body.data.map((row) => row.id)).not.toContain(first);
    expect(wildcard.body.data.map((row) => row.id)).not.toContain(second);
    // `_` and `%` inside a typed business name are escaped, not treated as single/many wildcards.
    const underscore: { body: DirectoryPage } = await request(app.getHttpServer())
      .get(base)
      .query({ search: 'Zuru_Kaduna%' })
      .set('Authorization', auth)
      .expect(200);
    expect(underscore.body.total).toBe(0);

    // The name is only visible to a principal that may already read the directory: the name
    // column adds no new authority, so a role without `agent.view` is still denied.
    await request(app.getHttpServer())
      .get(base)
      .query({ search: 'zuru kad' })
      .set('Authorization', `Bearer ${workforceToken('OPERATOR', 'CUSTOMER_SERVICE')}`)
      .expect(403);
  });

  it('projects the linked Agent status independently of the application approval status', async () => {
    const agentId = await createActiveAgent();
    const auth = `Bearer ${workforceToken('PRIVILEGED')}`;
    const applications = '/api/v1/internal/agents/applications';
    const active = await request(app.getHttpServer())
      .get(applications)
      .set('Authorization', auth)
      .expect(200);
    expect(active.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ agentId, status: 'APPROVED', linkedAgentStatus: 'ACTIVE' }),
      ]),
    );
    await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/suspend`)
      .set('Authorization', auth)
      .send({ reason: 'fixture' })
      .expect(200);
    const suspended = await request(app.getHttpServer())
      .get(applications)
      .set('Authorization', auth)
      .expect(200);
    expect(suspended.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ agentId, status: 'APPROVED', linkedAgentStatus: 'SUSPENDED' }),
      ]),
    );
  });

  it('7. Agent lifecycle via admin (workforce) still respects rules', async () => {
    const agentId = await createActiveAgent();
    const token = workforceToken('PRIVILEGED');
    // Suspend via workforce (existing endpoint)
    const suspendRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/suspend`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'test' })
      .expect(200);
    expect(suspendRes.body.status).toBe('SUSPENDED');
    // Reactivate
    const reactRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/reactivate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(reactRes.body.status).toBe('ACTIVE');
    // Terminate
    const termRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/terminate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'close' })
      .expect(200);
    expect(termRes.body.status).toBe('TERMINATED');
    // Cannot reactivate terminated - expect 400 or 409
    const fail = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/reactivate`)
      .set('Authorization', `Bearer ${token}`);
    expect([400, 409].includes(fail.status)).toBe(true);
  });

  it('8. Aggregator lifecycle via catalogue-authorized OPERATIONS workforce', async () => {
    const token = workforceToken('OPERATOR', 'OPERATIONS');
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/internal/aggregators')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reference: `agg-a22-lc-${randomUUID().slice(0, 8)}`,
        code: `AGGC-${randomUUID().slice(0, 4).toUpperCase()}`,
        corporateName: 'Agg LC',
      })
      .expect(201);
    const aggId = createRes.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/internal/aggregators/${aggId}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/aggregators/${aggId}/suspend`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'risk' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/aggregators/${aggId}/reactivate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/aggregators/${aggId}/terminate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'end' })
      .expect(200);
  });

  it('9. Outlet/Terminal via workforce (existing)', async () => {
    const agentId = await createActiveAgent();
    const token = workforceToken('PRIVILEGED');
    const outletRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/outlets`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reference: `out-a22-${randomUUID().slice(0, 6)}`,
        name: 'Outlet A22',
        displayName: 'A22',
        addressLine: '1 Test',
        city: 'Lagos',
        state: 'Lagos',
      })
      .expect(201);
    const outletId = outletRes.body.id as string;
    const termRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/outlets/${outletId}/terminals`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        outletId,
        reference: `term-a22-${randomUUID().slice(0, 6)}`,
        label: 'POS',
        serialNumber: 'SN-A22',
      })
      .expect(201);
    const terminalId = termRes.body.id as string;
    expect(terminalId).toBeDefined();
    const secondAgent = await createActiveAgent();
    const otherOutlet = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${secondAgent}/outlets`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        reference: `other-${randomUUID()}`,
        name: 'Other outlet',
        displayName: 'Other',
        addressLine: '2 Test',
        city: 'Lagos',
        state: 'Lagos',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/outlets/${outletId}/terminals`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        outletId: otherOutlet.body.id as string,
        reference: `mismatch-${randomUUID()}`,
        label: 'Wrong parent',
      })
      .expect(401);
    const assigned = await request(app.getHttpServer())
      .get(`/api/v1/internal/outlets/${outletId}/terminals`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(assigned.body).toEqual([expect.objectContaining({ id: terminalId, outletId, agentId })]);
    const foreign = await request(app.getHttpServer())
      .get(`/api/v1/internal/agents/${secondAgent}/terminals`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(foreign.body).toEqual([]);
  });

  it('10. Agent Network Manager funding remains pending until independent approval', async () => {
    const agentId = await createActiveAgent();
    const token = workforceToken('OPERATOR', 'AGENT_NETWORK_MANAGER');
    const journalsBefore: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM ledger_journals`,
    );
    // ARENA 3 fixture fix: maker initiation is the /fund-request endpoint. The legacy
    // "two safe modes" behaviour of POST /fund (create a maker request when no approvalId
    // is supplied) was hardened away: /fund without an independently approved, fingerprint-
    // bound approvalId is now correctly rejected 403. The governance invariant this test
    // proves — PENDING until independent approval, zero journals at initiation — is asserted
    // against the real maker endpoint.
    const fundRes = await request(app.getHttpServer())
      .post(`/api/v1/internal/agents/${agentId}/fund-request`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        amountMinor: '100000',
        currency: 'NGN',
        reference: `fund-a22-${randomUUID().slice(0, 8)}`,
        idempotencyKey: `idem-a22-${randomUUID()}`,
        reason: 'A22 maker initiation must remain pending until independent approval',
      })
      .expect(201);
    expect(fundRes.body.status).toBe('PENDING');
    expect(fundRes.body.journalId).toBeNull();
    const requestRows: Array<{ status: string; journal_id: string | null }> =
      await dataSource.query(`SELECT status, journal_id FROM agent_funding_requests WHERE id=$1`, [
        fundRes.body.id,
      ]);
    expect(requestRows).toEqual([{ status: 'PENDING', journal_id: null }]);
    const journalsAfter: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM ledger_journals`,
    );
    expect(journalsAfter[0]!.count).toBe(journalsBefore[0]!.count);
    // Financial reads should not mutate.
    // ARENA 3 fixture fix: the reconciliation read is performed with a TREASURY token —
    // per Decision 6 the TREASURY role holds exactly `reconciliation.view`. Reusing the
    // AGENT_NETWORK_MANAGER funding-maker token for this read is correctly denied 403 by
    // the catalogue-backed route policy; the denial is the control working as designed.
    const reconBefore = Number(journalsAfter[0]!.count);
    await request(app.getHttpServer())
      .get('/api/v1/internal/reconciliation/report')
      .set('Authorization', `Bearer ${workforceToken('OPERATOR', 'TREASURY')}`)
      .expect(200);
    const journalsAfterRecon: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM ledger_journals`,
    );
    expect(Number(journalsAfterRecon[0]!.count)).toBe(reconBefore);
  });

  it('11. Audit reads via workforce and no sensitive fields', async () => {
    const token = workforceToken('SUPPORT');
    const res = await request(app.getHttpServer())
      .get('/api/v1/internal/audit?limit=5')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const bodyStr = JSON.stringify(res.body).toLowerCase();
    expect(bodyStr).not.toContain('password');
    expect(bodyStr).not.toContain('pin');
    expect(bodyStr).not.toContain('secret');
    expect(bodyStr).not.toContain('token');
    expect(bodyStr).not.toContain('otp');
  });

  it('12. Production/readiness reads require explicit operational catalogue functions', async () => {
    // REPORT-32 M-01: internal version metadata is no longer publicly readable.
    await request(app.getHttpServer()).get('/api/v1/internal/version').expect(401);

    // REPORT-32 H-01: a genuine SUPPORT-shaped session (CUSTOMER_SERVICE catalogue role, whose
    // approved scope is support-queue work) holds none of the operational catalogue functions and
    // is denied every operational read it previously reached on authentication alone.
    const supportToken = workforceToken('SUPPORT', 'CUSTOMER_SERVICE');
    for (const path of [
      '/api/v1/internal/version',
      '/api/v1/internal/readiness',
      '/api/v1/internal/deployment',
      '/api/v1/internal/configuration',
      '/api/v1/internal/diagnostics',
      '/api/v1/internal/metrics',
      '/api/v1/internal/outbox',
    ]) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(403);
    }

    // A principal holding the declared catalogue functions (diagnostics.view, reconciliation.view,
    // metrics.view, outbox.view) is authorised on exactly the same set.
    const auditorToken = workforceToken('OPERATOR', 'FINANCE_AUDITOR');
    for (const path of [
      '/api/v1/internal/version',
      '/api/v1/internal/readiness',
      '/api/v1/internal/deployment',
      '/api/v1/internal/configuration',
      '/api/v1/internal/diagnostics',
      '/api/v1/internal/metrics',
      '/api/v1/internal/outbox',
    ]) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${auditorToken}`)
        .expect(200);
    }
  });

  it('13. No arbitrary customer mutation via admin (should be 404)', async () => {
    const token = workforceToken('PRIVILEGED');
    const customerId = await createCustomer();
    await request(app.getHttpServer())
      .patch(`/api/v1/internal/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'ACTIVE' })
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/v1/internal/customers/${customerId}/balance`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 100 })
      .expect(404);
  });

  it('14. No generic ledger journal posting via the real ledger route', async () => {
    const token = workforceToken('OPERATOR', 'FINANCE_PREPARER');
    await request(app.getHttpServer())
      .post('/api/v1/ledger/journals')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currency: 'NGN',
        accountingUnit: 'CUSTOMER_FUNDS',
        lines: [
          { accountId: randomUUID(), direction: 'DEBIT', amountMinor: '100' },
          { accountId: randomUUID(), direction: 'CREDIT', amountMinor: '100' },
        ],
      })
      .expect(403);
  });

  it('15. Migration chain and audit for admin', async () => {
    const rows: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM typeorm_migrations`,
    );
    expect(Number(rows[0]!.count)).toBeGreaterThanOrEqual(64);
    // Check audit was created for agent lifecycle
    const audits: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM audit_events WHERE entity_type='AGENT'`,
    );
    expect(Number(audits[0]!.count)).toBeGreaterThan(0);
  });
});
