/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any */

import * as fs from 'node:fs';
import { join } from 'node:path';
import { ValidationPipe, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, QueryFailedError } from 'typeorm';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { LimitAssignmentService } from '../src/limit-catalog/limit-assignment.service';
import type { AuditService } from '../src/operations/audit.service';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import type { A2WorkforceConfigurationV1 } from '../src/authorization/workforce-authentication.types';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';
import { randomUUID } from 'node:crypto';

describe('V1-LIMIT-02 Generic Limit Profile Assignment (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;

  const workforceConfig: A2WorkforceConfigurationV1 = {
    enabled: true,
    oidcIssuer: 'https://workforce.test',
    oidcJwksUri: 'https://workforce.test/jwks',
    oidcAudience: 'workforce',
    oidcClientId: 'test-client',
    internalAudience: 'workforce-admin',
    sessionTtlSeconds: 900,
    jwksJson: [],
    financeRoles: [],
    makerCheckerRules: [],
    rateLimits: [],
    trustedProxies: ['127.0.0.1'],
  } as unknown as A2WorkforceConfigurationV1;

  const mockWorkforceSessions = {
    validate: (token: string, audience: string) =>
      Promise.resolve().then(() => {
        if (!token || !token.startsWith('workforce-'))
          throw new UnauthorizedException('invalid workforce token');
        const requestedRole = token.replace('workforce-', '').toUpperCase();
        const isAgentOnly = requestedRole === 'AGENT_ONLY';
        const isAgentNetworkManager = requestedRole === 'AGENT_NETWORK_MANAGER' || isAgentOnly;
        const type = isAgentNetworkManager ? 'OPERATOR' : requestedRole;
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
        return {
          type,
          principalId: `workforce-${requestedRole.toLowerCase()}-1`,
          audience,
          roles: isAgentNetworkManager ? ['AGENT_NETWORK_MANAGER'] : [],
          // V1-ADMIN-AUTHORIZATION-HARDENING-01: the profile/rule helpers this suite creates
          // assignments against require the catalogue functions `limit.view` / `limit.modify`
          // (LimitCatalogController.requireFunction). Test 07 asserts SUPPORT/AGENT/CUSTOMER/
          // AGGREGATOR stay blocked (requireWorkforce type allow-list), so the codes go to
          // OPERATOR/SERVICE/PRIVILEGED only.
          scopes: [
            ...(['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(type)
              ? ['limit.view', ...(isAgentOnly ? [] : ['limit.modify'])]
              : []),
            ...(isAgentNetworkManager ? ['agent.assign_limit'] : []),
          ],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        } as Awaited<ReturnType<A2WorkforceSessionService['validate']>>;
      }),
  };

  const auth = (type: string) => `Bearer workforce-${type.toLowerCase()}`;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('v1-limit-02');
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
    await (app.getHttpAdapter().getInstance() as any).ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  });

  beforeEach(async () => {
    await truncateAllTables(dataSource);
  });

  async function createProfile(code: string, overrides: any = {}) {
    return request(app.getHttpServer())
      .post('/api/v1/internal/limit-profiles')
      .set('Authorization', auth('OPERATOR'))
      .send({ code, name: `Profile ${code}`, kind: 'CUSTOMER', ...overrides });
  }

  async function seedCustomer(): Promise<string> {
    const ref = `cust-${randomUUID()}`;
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1, 'INDIVIDUAL', 'ACTIVE', 'LEVEL_1', 'APPROVED') RETURNING id`,
      [ref],
    );
    return rows[0]!.id;
  }

  async function seedAgentClass(): Promise<string> {
    const ref = `ac-ref-${randomUUID().slice(0, 8)}`;
    const code = `AC_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, 'X')}`;
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO agent_classes (reference, code, name) VALUES ($1, $2, $3) RETURNING id`,
      [ref, code, `Class ${code}`],
    );
    return rows[0]!.id;
  }

  async function seedAgent(agentClassId?: string): Promise<string> {
    const ref = `ag-${randomUUID()}`;
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO agents (reference, status, agent_class_id) VALUES ($1, 'ACTIVE', $2) RETURNING id`,
      [ref, agentClassId ?? null],
    );
    return rows[0]!.id;
  }

  async function createAssignment(body: any, as: string = 'OPERATOR') {
    return request(app.getHttpServer())
      .post('/api/v1/internal/limit-assignments')
      .set('Authorization', auth(as))
      .send(body);
  }

  // ── 1. migration & schema ──
  it('01. migration chain exposes limit_assignments (0068) and recognizes current heads', async () => {
    const migs: Array<{ timestamp: string; name: string }> = await dataSource.query(
      `SELECT timestamp::text as timestamp, name FROM typeorm_migrations ORDER BY timestamp ASC`,
    );
    expect(migs.length).toBeGreaterThanOrEqual(69);
    expect(migs.some((m) => m.timestamp === '1785753600067')).toBe(true);
    expect(migs.some((m) => m.timestamp === '1785753600068')).toBe(true);
    const last = migs[migs.length - 1];
    // The applied chain must reach the newest migration in the repository. This used to be a
    // hand-maintained list of acceptable "latest" timestamps and had gone stale, so it failed on a
    // correct chain; deriving the expectation keeps the property and never needs updating.
    const repositoryHeads = fs
      .readdirSync(join(__dirname, '..', 'src', 'migrations'))
      .filter((file) => /^\d+-.*\.ts$/.test(file))
      .sort();
    const newestHead = /^(\d+)-/.exec(repositoryHeads[repositoryHeads.length - 1]!)![1]!;
    expect(last!.timestamp).toBe(newestHead);
    expect(last!.name).toBe(
      /^\d+-(.*)\.ts$/.exec(repositoryHeads[repositoryHeads.length - 1]!)![1] + newestHead,
    );
    // The assignment write validates that the referenced limit profile exists, so create it first.
    // (This test is about the migration chain and the assignment contract, not about profiles.)
    expect((await createProfile('ASSIGN_A')).status).toBe(201);
    expect((await createProfile('ASSIGN_B')).status).toBe(201);
    await createProfile('ASSIGN_C');
    await createProfile('ASSIGN_D');

    const custId = await seedCustomer();
    const agentClassId = await seedAgentClass();
    const agentId = await seedAgent(agentClassId);

    // CUSTOMER
    let res = await createAssignment({
      limitProfileCode: 'ASSIGN_A',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 10,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      limitProfileCode: 'ASSIGN_A',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 10,
      version: 1,
      isActive: true,
    });
    expect(res.body.segmentCode).toBeNull();
    expect(res.body.effectiveFrom).toBeDefined();
    expect(res.body.createdBy).toBeDefined();
    const custAssignId = res.body.id;

    // AGENT
    res = await createAssignment(
      { limitProfileCode: 'ASSIGN_B', subjectType: 'AGENT', subjectId: agentId, precedence: 20 },
      'AGENT_NETWORK_MANAGER',
    );
    expect(res.status).toBe(201);
    expect(res.body.subjectType).toBe('AGENT');
    expect(res.body.subjectId).toBe(agentId);
    const agentAssignId = res.body.id;

    // AGENT_CLASS
    res = await createAssignment({
      limitProfileCode: 'ASSIGN_C',
      subjectType: 'AGENT_CLASS',
      subjectId: agentClassId,
      precedence: 5,
      isActive: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.subjectType).toBe('AGENT_CLASS');
    expect(res.body.subjectId).toBe(agentClassId);
    const classAssignId = res.body.id;

    // SEGMENT
    res = await createAssignment({
      limitProfileCode: 'ASSIGN_A',
      subjectType: 'SEGMENT',
      segmentCode: 'SEG_NORTH',
      precedence: 1,
    });
    expect(res.status).toBe(201);
    expect(res.body.subjectType).toBe('SEGMENT');
    expect(res.body.segmentCode).toBe('SEG_NORTH');
    expect(res.body.subjectId).toBeNull();
    const segmentAssignId = res.body.id;

    // GLOBAL
    res = await createAssignment({
      limitProfileCode: 'ASSIGN_B',
      subjectType: 'GLOBAL',
      precedence: 0,
    });
    expect(res.status).toBe(201);
    expect(res.body.subjectType).toBe('GLOBAL');
    expect(res.body.subjectId).toBeNull();
    expect(res.body.segmentCode).toBeNull();
    const globalAssignId = res.body.id;

    // safe projection: no deletedAt
    for (const id of [
      custAssignId,
      agentAssignId,
      classAssignId,
      segmentAssignId,
      globalAssignId,
    ]) {
      const get = await request(app.getHttpServer())
        .get(`/api/v1/internal/limit-assignments/${id}`)
        .set('Authorization', auth('OPERATOR'));
      expect(get.status).toBe(200);
      expect(JSON.stringify(get.body)).not.toContain('deletedAt');
      expect(JSON.stringify(get.body)).not.toContain('deleted_at');
      expect(get.body.createdAt).toBeDefined();
      expect(get.body.updatedAt).toBeDefined();
      expect(get.body.version).toBe(1);
    }
  });

  it('03. unlimited arbitrary assignments — not fixed at 3, not Tier-bound', async () => {
    // create 6 distinct arbitrary profiles beyond Tier 1/2/3
    const codes = ['ARB_1', 'ARB_2', 'ARB_3', 'ARB_4', 'ARB_5', 'ARB_6'];
    for (const c of codes) {
      const r = await createProfile(c);
      expect(r.status).toBe(201);
    }
    const custId = await seedCustomer();
    // assign all 6 to same customer with different precedence / effective dates
    for (let i = 0; i < codes.length; i++) {
      const r = await createAssignment({
        limitProfileCode: codes[i],
        subjectType: 'CUSTOMER',
        subjectId: custId,
        precedence: i,
        effectiveFrom: `2026-01-0${i + 1}T00:00:00.000Z`,
      });
      expect(r.status).toBe(201);
    }
    const list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/customer/${custId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(6);
    // disproof: we have 6 assignments for one customer — not capped at 3
  });

  it('04. effective dating & precedence stored — overlapping allowed via different effectiveFrom/priority', async () => {
    await createProfile('EFF_PROFILE');
    const custId = await seedCustomer();
    // first assignment global default precedence 0 from Jan 1
    let r = await createAssignment({
      limitProfileCode: 'EFF_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 0,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(r.status).toBe(201);
    // second assignment same subject/profile but different effectiveFrom — legitimate multi-scope via dates, should succeed
    r = await createAssignment({
      limitProfileCode: 'EFF_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 10,
      effectiveFrom: '2026-02-01T00:00:00.000Z',
      effectiveTo: '2026-03-01T00:00:00.000Z',
    });
    expect(r.status).toBe(201);
    expect(r.body.precedence).toBe(10);
    expect(new Date(r.body.effectiveTo as string).toISOString()).toBe('2026-03-01T00:00:00.000Z');
    // different profile same subject/effective same date — allowed (unique includes profile code)
    await createProfile('EFF_PROFILE_2');
    r = await createAssignment({
      limitProfileCode: 'EFF_PROFILE_2',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 5,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(r.status).toBe(201);
    // conflicting duplicate — same subject/profile/effectiveFrom should 409
    const dup = await createAssignment({
      limitProfileCode: 'EFF_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 0,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(dup.status).toBe(409);
    // verify precedence dimension is honored — list ordered by createdAt, but precedence field preserved
    const list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/customer/${custId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    const precedences = list.body.data
      .map((a: any) => a.precedence)
      .sort((a: number, b: number) => a - b);
    expect(precedences).toEqual([0, 5, 10]);
    // invalid effectiveTo before effectiveFrom → 400
    const bad = await createAssignment({
      limitProfileCode: 'EFF_PROFILE',
      subjectType: 'SEGMENT',
      segmentCode: 'EFF_SEG',
      effectiveFrom: '2026-02-01T00:00:00.000Z',
      effectiveTo: '2026-01-01T00:00:00.000Z',
    });
    expect(bad.status).toBe(400);
  });

  it('05. version/concurrency — PATCH requires version, stale 409, correct increments', async () => {
    await createProfile('CONC_ASSIGN');
    const custId = await seedCustomer();
    const r = await createAssignment({
      limitProfileCode: 'CONC_ASSIGN',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 1,
    });
    expect(r.status).toBe(201);
    const id = r.body.id;
    expect(r.body.version).toBe(1);
    // missing version → 400
    let upd = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ isActive: false });
    expect(upd.status).toBe(400);
    // correct update
    upd = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, isActive: false, precedence: 99 });
    expect(upd.status).toBe(200);
    expect(upd.body.version).toBe(2);
    expect(upd.body.isActive).toBe(false);
    expect(upd.body.precedence).toBe(99);
    // stale version 409
    const stale = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, precedence: 5 });
    expect(stale.status).toBe(409);
    // second correct update
    const upd2 = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 2, isActive: true });
    expect(upd2.status).toBe(200);
    expect(upd2.body.version).toBe(3);
    expect(upd2.body.isActive).toBe(true);
  });

  it('05 concurrent updates with one version serialize, including a no-op update', async () => {
    await createProfile('RACE_ASSIGN');
    const customerId = await seedCustomer();
    const created = await createAssignment({
      limitProfileCode: 'RACE_ASSIGN',
      subjectType: 'CUSTOMER',
      subjectId: customerId,
      precedence: 1,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query('SELECT id FROM limit_assignments WHERE id=$1 FOR UPDATE', [id]);
    const first = request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, precedence: 1 })
      .then((res) => res);
    const second = request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, precedence: 9 })
      .then((res) => res);
    let blocked = false;
    try {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const rows: Array<{ count: string }> = await dataSource.query(
          `SELECT count(*)::text AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%limit_assignments%'`,
        );
        if (Number(rows[0]!.count) >= 2) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    } finally {
      await runner.commitTransaction();
      await runner.release();
    }
    const results = await Promise.all([first, second]);
    expect(blocked).toBe(true);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(results.find((res) => res.status === 200)!.body.version).toBe(2);
    const after = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'));
    expect(after.status).toBe(200);
    expect(after.body.version).toBe(2);
    const noop = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 2, precedence: after.body.precedence });
    expect(noop.status).toBe(200);
    expect(noop.body.version).toBe(3);
    const staleNoop = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 2, precedence: after.body.precedence });
    expect(staleNoop.status).toBe(409);
  });

  it('05a. Agent assignment PATCH authorizes before lookup and preserves non-Agent access', async () => {
    const profileCode = 'PATCH_AGENT_AUTH';
    await createProfile(profileCode, { kind: 'UNIVERSAL' });
    const agentId = await seedAgent();
    const created = await createAssignment(
      { limitProfileCode: profileCode, subjectType: 'AGENT', subjectId: agentId },
      'AGENT_NETWORK_MANAGER',
    );
    expect(created.status).toBe(201);
    const existingId = created.body.id as string;
    const missingId = randomUUID();

    // Explicit Agent-target updates require agent.assign_limit before a database lookup.
    const deniedExisting = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${existingId}`)
      .set('Authorization', auth('SERVICE'))
      .send({ subjectType: 'AGENT', version: 1, isActive: false });
    const deniedMissing = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${missingId}`)
      .set('Authorization', auth('SERVICE'))
      .send({ subjectType: 'AGENT', version: 1, isActive: false });
    expect(deniedExisting.status).toBe(403);
    expect(deniedMissing.status).toBe(403);
    expect(deniedExisting.body).toEqual(deniedMissing.body);

    // An unscoped workforce operator keeps partial updates for non-Agent assignments, but
    // the update lookup excludes Agent rows so an Agent ID and an absent ID are both 404.
    const filteredExisting = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${existingId}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, isActive: false });
    const filteredMissing = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${missingId}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, isActive: false });
    expect(filteredExisting.status).toBe(404);
    expect(filteredMissing.status).toBe(404);
    expect(filteredExisting.body).toEqual(filteredMissing.body);

    // The function holder remains able to update an Agent assignment without changing the
    // existing partial-PATCH contract or supplying subjectType in every request.
    const allowed = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${existingId}`)
      .set('Authorization', auth('AGENT_NETWORK_MANAGER'))
      .send({ version: 1, isActive: false });
    expect(allowed.status).toBe(200);
    expect(allowed.body.isActive).toBe(false);
  });

  it('05b. Agent-only and non-Agent grants cannot mutate or retarget each other’s assignments', async () => {
    const profileCode = 'PATCH_BOUNDARIES';
    await createProfile(profileCode, { kind: 'UNIVERSAL' });
    const agentId = await seedAgent();
    const agent = await createAssignment(
      { limitProfileCode: profileCode, subjectType: 'AGENT', subjectId: agentId },
      'AGENT_NETWORK_MANAGER',
    );
    const global = await createAssignment({ limitProfileCode: profileCode, subjectType: 'GLOBAL' });
    expect(agent.status).toBe(201);
    expect(global.status).toBe(201);
    const agentAssignmentId = agent.body.id as string;
    const globalAssignmentId = global.body.id as string;
    const patch = (id: string, role: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/api/v1/internal/limit-assignments/${id}`)
        .set('Authorization', auth(role))
        .send(body);
    const agentOnlyDenied = await patch(globalAssignmentId, 'AGENT_ONLY', {
      version: 1,
      isActive: false,
    });
    const missing = await patch(randomUUID(), 'AGENT_ONLY', { version: 1, isActive: false });
    expect(agentOnlyDenied.status).toBe(404);
    expect(agentOnlyDenied.body).toEqual(missing.body);
    expect(
      (await patch(agentAssignmentId, 'AGENT_ONLY', { version: 1, subjectType: 'GLOBAL' })).status,
    ).toBe(403);
    expect(
      (
        await patch(globalAssignmentId, 'OPERATOR', {
          version: 1,
          subjectType: 'AGENT',
          subjectId: agentId,
        })
      ).status,
    ).toBe(403);
    expect(
      (await patch(agentAssignmentId, 'OPERATOR', { version: 1, subjectType: 'GLOBAL' })).status,
    ).toBe(404);
    expect(
      (await patch(agentAssignmentId, 'AGENT_ONLY', { version: 1, isActive: false })).status,
    ).toBe(200);
    expect(
      (await patch(globalAssignmentId, 'OPERATOR', { version: 1, isActive: false })).status,
    ).toBe(200);
    const rows: Array<{ entity_id: string }> = await dataSource.query(
      `SELECT entity_id FROM audit_events WHERE entity_type='LIMIT_ASSIGNMENT' AND action='UPDATED'`,
    );
    expect(rows).toHaveLength(2);
    expect(
      (
        await patch(agentAssignmentId, 'AGENT_NETWORK_MANAGER', {
          version: 2,
          subjectType: 'GLOBAL',
          subjectId: null,
        })
      ).status,
    ).toBe(200);
    const retargeted = await patch(globalAssignmentId, 'AGENT_NETWORK_MANAGER', {
      version: 2,
      subjectType: 'AGENT',
      subjectId: agentId,
      effectiveTo: '2099-01-01T00:00:00Z',
    });
    expect(retargeted.status).toBe(200);
    expect(retargeted.body).toMatchObject({ subjectType: 'AGENT', subjectId: agentId, version: 3 });
    const cleared = await patch(globalAssignmentId, 'AGENT_ONLY', {
      version: 3,
      effectiveTo: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.effectiveTo).toBeNull();
  });

  it('06. duplicate/conflict validation — 400/404 cases', async () => {
    await createProfile('VALID_PROFILE');
    const custId = await seedCustomer();
    // missing profile → 404
    let bad = await createAssignment({
      limitProfileCode: 'NOT_EXIST',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    expect(bad.status).toBe(404);
    // invalid code pattern → 400
    bad = await createAssignment({
      limitProfileCode: 'bad-lower',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    expect(bad.status).toBe(400);
    // CUSTOMER without subjectId → 400
    bad = await createAssignment({ limitProfileCode: 'VALID_PROFILE', subjectType: 'CUSTOMER' });
    expect(bad.status).toBe(400);
    // SEGMENT without segmentCode → 400
    bad = await createAssignment({ limitProfileCode: 'VALID_PROFILE', subjectType: 'SEGMENT' });
    expect(bad.status).toBe(400);
    // SEGMENT with subjectId → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'SEGMENT',
      segmentCode: 'SEG_A',
      subjectId: custId,
    });
    expect(bad.status).toBe(400);
    // GLOBAL with subjectId → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'GLOBAL',
      subjectId: custId,
    });
    expect(bad.status).toBe(400);
    // GLOBAL with segmentCode → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'GLOBAL',
      segmentCode: 'SEG_X',
    });
    expect(bad.status).toBe(400);
    // CUSTOMER with segmentCode → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      segmentCode: 'SEG_Y',
    });
    expect(bad.status).toBe(400);
    // non-existent customer → 404
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: randomUUID(),
    });
    expect(bad.status).toBe(404);
    // non-existent agent → 404
    bad = await createAssignment(
      { limitProfileCode: 'VALID_PROFILE', subjectType: 'AGENT', subjectId: randomUUID() },
      'AGENT_NETWORK_MANAGER',
    );
    expect(bad.status).toBe(404);
    // non-existent agent class → 404
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'AGENT_CLASS',
      subjectId: randomUUID(),
    });
    expect(bad.status).toBe(404);
    // invalid UUID → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'CUSTOMER',
      subjectId: 'not-a-uuid',
    });
    expect(bad.status).toBe(400);
    // invalid segment pattern → 400
    bad = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'SEGMENT',
      segmentCode: 'bad-lower',
    });
    expect(bad.status).toBe(400);
    // duplicate same data → 409 after first success
    const first = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'SEGMENT',
      segmentCode: 'SEG_DUP',
      precedence: 0,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(first.status).toBe(201);
    const dup = await createAssignment({
      limitProfileCode: 'VALID_PROFILE',
      subjectType: 'SEGMENT',
      segmentCode: 'SEG_DUP',
      precedence: 0,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    expect(dup.status).toBe(409);
  });

  it('07. authorization — workforce-only OPERATOR/SERVICE/PRIVILEGED', async () => {
    await createProfile('AUTH_ASSIGN');
    const custId = await seedCustomer();
    // no auth 401
    let res = await request(app.getHttpServer())
      .post('/api/v1/internal/limit-assignments')
      .send({ limitProfileCode: 'AUTH_ASSIGN', subjectType: 'CUSTOMER', subjectId: custId });
    expect(res.status).toBe(401);
    res = await request(app.getHttpServer()).get('/api/v1/internal/limit-assignments').expect(401);
    expect(res.status).toBe(401);
    // SUPPORT blocked 403
    res = await createAssignment(
      { limitProfileCode: 'AUTH_ASSIGN', subjectType: 'CUSTOMER', subjectId: custId },
      'SUPPORT',
    );
    expect(res.status).toBe(403);
    // AGENT blocked 403
    res = await createAssignment(
      { limitProfileCode: 'AUTH_ASSIGN', subjectType: 'CUSTOMER', subjectId: custId },
      'AGENT',
    );
    expect(res.status).toBe(403);
    // CUSTOMER blocked 403
    res = await createAssignment(
      { limitProfileCode: 'AUTH_ASSIGN', subjectType: 'CUSTOMER', subjectId: custId },
      'CUSTOMER',
    );
    expect(res.status).toBe(403);
    // AGGREGATOR blocked 403
    res = await createAssignment(
      { limitProfileCode: 'AUTH_ASSIGN', subjectType: 'CUSTOMER', subjectId: custId },
      'AGGREGATOR',
    );
    expect(res.status).toBe(403);
    // OPERATOR allowed
    res = await createAssignment(
      {
        limitProfileCode: 'AUTH_ASSIGN',
        subjectType: 'CUSTOMER',
        subjectId: custId,
        precedence: 1,
        effectiveFrom: '2026-09-01T00:00:00.000Z',
      },
      'OPERATOR',
    );
    expect(res.status).toBe(201);
    const id = res.body.id;
    // SERVICE allowed for GET & PATCH
    const getSvc = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('SERVICE'));
    expect(getSvc.status).toBe(200);
    const updSvc = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('SERVICE'))
      .send({ version: 1, precedence: 2 });
    expect(updSvc.status).toBe(200);
    // PRIVILEGED allowed
    const priv = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments')
      .set('Authorization', auth('PRIVILEGED'));
    expect(priv.status).toBe(200);
    // GET /profile/:code also guarded
    const unauthProfile = await request(app.getHttpServer()).get(
      '/api/v1/internal/limit-assignments/profile/AUTH_ASSIGN',
    );
    expect(unauthProfile.status).toBe(401);
    const supportProfile = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments/profile/AUTH_ASSIGN')
      .set('Authorization', auth('SUPPORT'));
    expect(supportProfile.status).toBe(403);
  });

  it('08. GET assignments — for profile/customer/agent/agentClass/segment/by ID, pagination deterministic', async () => {
    await createProfile('LIST_PROF_1');
    await createProfile('LIST_PROF_2');
    const custId = await seedCustomer();
    const custId2 = await seedCustomer();
    const acId = await seedAgentClass();
    const agentId = await seedAgent(acId);

    // seed 5 assignments
    await createAssignment({
      limitProfileCode: 'LIST_PROF_1',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 1,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    await createAssignment({
      limitProfileCode: 'LIST_PROF_1',
      subjectType: 'CUSTOMER',
      subjectId: custId2,
      precedence: 2,
      effectiveFrom: '2026-01-02T00:00:00.000Z',
    });
    await createAssignment(
      { limitProfileCode: 'LIST_PROF_2', subjectType: 'AGENT', subjectId: agentId },
      'AGENT_NETWORK_MANAGER',
    );
    await createAssignment({
      limitProfileCode: 'LIST_PROF_1',
      subjectType: 'AGENT_CLASS',
      subjectId: acId,
    });
    await createAssignment({
      limitProfileCode: 'LIST_PROF_2',
      subjectType: 'SEGMENT',
      segmentCode: 'LIST_SEG',
    });
    await createAssignment({ limitProfileCode: 'LIST_PROF_1', subjectType: 'GLOBAL' });

    // list by profile
    let list = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments/profile/LIST_PROF_1?limit=100')
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(4);
    for (const a of list.body.data) expect(a.limitProfileCode).toBe('LIST_PROF_1');

    // list by customer
    list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/customer/${custId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.data[0].subjectId).toBe(custId);

    // list by agent
    list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/agent/${agentId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.data[0].subjectType).toBe('AGENT');

    // list by agent-class
    list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/agent-class/${acId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);

    // list by segment
    list = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments/segment/LIST_SEG?limit=100')
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.data[0].segmentCode).toBe('LIST_SEG');

    // generic filter: subjectType=GLOBAL
    list = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments?subjectType=GLOBAL&limit=100')
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.data[0].subjectType).toBe('GLOBAL');

    // filter by isActive + pagination deterministic
    const p1 = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments?limit=2&page=1')
      .set('Authorization', auth('OPERATOR'));
    const p2 = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments?limit=2&page=2')
      .set('Authorization', auth('OPERATOR'));
    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
    expect(p1.body.data.length).toBe(2);
    expect(p1.body.hasNextPage).toBe(true);
    expect(p1.body.page).toBe(1);
    expect(p2.body.page).toBe(2);
    const ids1 = p1.body.data.map((a: any) => a.id);
    const ids2 = p2.body.data.map((a: any) => a.id);
    // deterministic: no overlap
    for (const id of ids1) expect(ids2).not.toContain(id);
    // limit validation
    const badLimit = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments?limit=200')
      .set('Authorization', auth('OPERATOR'));
    expect(badLimit.status).toBe(400);
    const badPage = await request(app.getHttpServer())
      .get('/api/v1/internal/limit-assignments?page=0')
      .set('Authorization', auth('OPERATOR'));
    expect(badPage.status).toBe(400);
  });

  it('09. safe projection & pagination/filtering invariants', async () => {
    await createProfile('SAFE_PROJ');
    const custId = await seedCustomer();
    const r = await createAssignment({
      limitProfileCode: 'SAFE_PROJ',
      subjectType: 'CUSTOMER',
      subjectId: custId,
      precedence: 42,
      effectiveFrom: '2026-06-01T00:00:00.000Z',
      isActive: true,
    });
    expect(r.status).toBe(201);
    const bodyStr = JSON.stringify(r.body);
    expect(bodyStr).not.toContain('deletedAt');
    expect(bodyStr).not.toContain('deleted_at');
    expect(bodyStr).not.toContain('ledger');
    expect(r.body.precedence).toBe(42);
    // query filter returns safe projection too
    const list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments?limitProfileCode=SAFE_PROJ&limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(JSON.stringify(list.body)).not.toContain('deletedAt');
    // PATCH safe
    const patch = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${r.body.id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, precedence: 100 });
    expect(patch.status).toBe(200);
    expect(JSON.stringify(patch.body)).not.toContain('deleted_at');
    expect(patch.body.precedence).toBe(100);
  });

  it('10. profile deletion/disable interaction — assignments preserve history, FK RESTRICT', async () => {
    await createProfile('PROF_RETAIN');
    const custId = await seedCustomer();
    const assign = await createAssignment({
      limitProfileCode: 'PROF_RETAIN',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    expect(assign.status).toBe(201);
    const id = assign.body.id;
    // disable profile via PATCH status
    const disable = await request(app.getHttpServer())
      .patch('/api/v1/internal/limit-profiles/PROF_RETAIN')
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, status: 'DISABLED', enabled: false, configurationStatus: 'DISABLED' });
    expect(disable.status).toBe(200);
    expect(disable.body.status).toBe('DISABLED');
    // assignment still readable after profile disabled (historical auditable)
    const still = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'));
    expect(still.status).toBe(200);
    expect(still.body.limitProfileCode).toBe('PROF_RETAIN');
    // attempt to hard delete profile via SQL should fail due to FK RESTRICT (limit_assignments references limit_profile_code)
    await expect(
      dataSource.query(`DELETE FROM limit_profiles WHERE code = $1`, ['PROF_RETAIN']),
    ).rejects.toThrow();
    // soft delete assignment via deleted_at → then list should exclude it
    await dataSource.query(`UPDATE limit_assignments SET deleted_at = NOW() WHERE id = $1`, [id]);
    const afterDelete = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'));
    expect(afterDelete.status).toBe(404);
    const list = await request(app.getHttpServer())
      .get(`/api/v1/internal/limit-assignments/customer/${custId}?limit=100`)
      .set('Authorization', auth('OPERATOR'));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(0);
    // history still exists in DB with deleted_at
    const hist: Array<{ deleted_at: string }> = await dataSource.query(
      `SELECT deleted_at FROM limit_assignments WHERE id = $1`,
      [id],
    );
    expect(hist[0]!.deleted_at).not.toBeNull();
  });

  it('11. no ledger mutation — assignment does not touch wallets/ledger, no limit_usages', async () => {
    const beforeWallets: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM wallet_accounts`,
    );
    const beforeLines: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM ledger_lines`,
    );
    const beforeJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM ledger_journals`,
    );
    await createProfile('LEDGER_ASSIGN');
    const custId = await seedCustomer();
    await createAssignment({
      limitProfileCode: 'LEDGER_ASSIGN',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    await createAssignment({
      limitProfileCode: 'LEDGER_ASSIGN',
      subjectType: 'SEGMENT',
      segmentCode: 'LEDGER_SEG',
    });
    await createAssignment({ limitProfileCode: 'LEDGER_ASSIGN', subjectType: 'GLOBAL' });
    const afterWallets: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM wallet_accounts`,
    );
    const afterLines: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM ledger_lines`,
    );
    const afterJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM ledger_journals`,
    );
    expect(afterWallets[0]!.count).toBe(beforeWallets[0]!.count);
    expect(afterLines[0]!.count).toBe(beforeLines[0]!.count);
    expect(afterJournals[0]!.count).toBe(beforeJournals[0]!.count);
    // V1-LIMIT-03 additive: limit_usages + limit_reservations now exist but assignment must not auto-create them
    const hasUsages = await dataSource.query(`SELECT to_regclass('public.limit_usages') as reg`);
    expect(hasUsages[0].reg).toBe('limit_usages');
    const hasReservations = await dataSource.query(
      `SELECT to_regclass('public.limit_reservations') as reg`,
    );
    expect(hasReservations[0].reg).toBe('limit_reservations');
    const usagesCnt: Array<{ cnt: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as cnt FROM limit_usages`,
    );
    expect(usagesCnt[0]!.cnt).toBe('0');
    const resCnt: Array<{ cnt: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as cnt FROM limit_reservations`,
    );
    expect(resCnt[0]!.cnt).toBe('0');
    // also no commercial decision tables mutated via assignment — the limit-related migration
    // inventory is exactly: profile catalogue + assignments + usages (V1-LIMIT-03), the desk MFA
    // attempt limit introduced with the governed OTP surface, and the institution KYC tier->limit
    // governance (1785753600504). The assertion is deliberately an explicit list rather than a
    // bare count, so an unrecognised migration named `%Limit%` fails here instead of silently
    // sliding past a number comparison.
    const limitMigrations: Array<{ name: string }> = await dataSource.query(
      `SELECT name FROM typeorm_migrations WHERE name LIKE '%Limit%' ORDER BY name`,
    );
    expect(limitMigrations.map((row) => row.name)).toEqual([
      'CreateLimitAssignments1785753600068',
      'CreateLimitProfileCatalogue1785753600067',
      'CreateLimitUsages1785753600069',
      'DeskMfaAttemptLimit1785753600120',
      'InstitutionKycTierLimitGovernance1785753600504',
      'LimitRuleUnlimited1785753600811',
      'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814',
    ]);
  });

  it('12. legacy preservation — customer_limit_profiles & AgentClass.applicableLimits untouched', async () => {
    await createProfile('LEGACY_ASSIGN');
    const custId = await seedCustomer();
    const acId = await seedAgentClass();
    // legacy tables still exist
    const tables: Array<{ tablename: string }> = await dataSource.query(
      `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN ('customer_limit_profiles','agent_classes')`,
    );
    expect(tables.map((t) => t.tablename)).toEqual(
      expect.arrayContaining(['customer_limit_profiles', 'agent_classes']),
    );
    const col: Array<{ column_name: string }> = await dataSource.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name='agent_classes' AND column_name='applicable_limits'`,
    );
    expect(col.length).toBe(1);
    // creating assignment does not auto-create customer_limit_profiles row nor mutate applicable_limits
    const beforeClp: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM customer_limit_profiles`,
    );
    const beforeLimits: Array<{ applicable_limits: any }> = await dataSource.query(
      `SELECT applicable_limits FROM agent_classes WHERE id = $1`,
      [acId],
    );
    await createAssignment({
      limitProfileCode: 'LEGACY_ASSIGN',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    await createAssignment({
      limitProfileCode: 'LEGACY_ASSIGN',
      subjectType: 'AGENT_CLASS',
      subjectId: acId,
    });
    const afterClp: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM customer_limit_profiles`,
    );
    const afterLimits: Array<{ applicable_limits: any }> = await dataSource.query(
      `SELECT applicable_limits FROM agent_classes WHERE id = $1`,
      [acId],
    );
    expect(afterClp[0]!.cnt).toBe(beforeClp[0]!.cnt);
    expect(JSON.stringify(afterLimits[0]!.applicable_limits)).toBe(
      JSON.stringify(beforeLimits[0]!.applicable_limits),
    );
  });

  it('13. no flow change — LimitEngine & TransferService not invoked, no reservation', async () => {
    // verify assignment endpoint does not create ledger or usages side effects and no TransferService code path
    await createProfile('NO_FLOW');
    const custId = await seedCustomer();
    await createAssignment({
      limitProfileCode: 'NO_FLOW',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    // check that no transfer, wallet mutation present
    const transfers: Array<{ count: string }> = await dataSource.query(
      `SELECT COUNT(*)::text as count FROM transfers`,
    );
    expect(transfers[0]!.count).toBe('0');
    // assignment service does not depend on TransferService — inspect file
    const svc = fs.readFileSync('src/limit-catalog/limit-assignment.service.ts', 'utf8');
    expect(svc).not.toContain('TransferService');
    expect(svc).not.toContain('AgentCash');
    expect(svc).not.toContain('limit_usages');
    expect(svc).not.toContain('LimitEngine');
  });

  it('14. fixed Tier 1/2/3 disproof — no hardcoded KYC tiers in assignment', async () => {
    const service = fs.readFileSync('src/limit-catalog/limit-assignment.service.ts', 'utf8');
    const controller = fs.readFileSync('src/limit-catalog/limit-assignment.controller.ts', 'utf8');
    const entity = fs.readFileSync('src/limit-catalog/limit-assignment.entity.ts', 'utf8');
    const dto = fs.readFileSync('src/limit-catalog/dto/create-limit-assignment.dto.ts', 'utf8');
    const banned = [
      'TIER_1',
      'TIER_2',
      'TIER_3',
      'KYC_LEVEL_1',
      'KYC_LEVEL_2',
      'Basic',
      'Premium',
      'fixedTier',
      'if (tier',
      'if(kyc',
      'if (kyc',
      'KYC→',
      'TIER1',
    ];
    for (const p of banned) {
      expect(service).not.toContain(p);
      expect(controller).not.toContain(p);
      expect(entity).not.toContain(p);
      expect(dto).not.toContain(p);
    }
    // also ensure no switch on KYC then assignment mapping
    expect(service.toLowerCase()).not.toContain('if kyc_level_1 then');
    // prove arbitrary assignment: we can assign profile code TIER_100 to SEGMENT without any KYC check
    await createProfile('TIER_100');
    const r = await createAssignment({
      limitProfileCode: 'TIER_100',
      subjectType: 'SEGMENT',
      segmentCode: 'RANDOM_SEG_999',
    });
    expect(r.status).toBe(201);
    expect(r.body.limitProfileCode).toBe('TIER_100');
    // migration does not insert tier seeds
    const mig = fs.readFileSync('src/migrations/1785753600068-CreateLimitAssignments.ts', 'utf8');
    expect(mig).not.toContain('TIER_1');
    expect(mig).not.toContain('INSERT INTO limit_assignments');
  });

  it('15. audit & version fields — createdBy/updatedBy tracked, historical auditable', async () => {
    await createProfile('AUDIT_PROF');
    const custId = await seedCustomer();
    const r = await createAssignment({
      limitProfileCode: 'AUDIT_PROF',
      subjectType: 'CUSTOMER',
      subjectId: custId,
    });
    expect(r.status).toBe(201);
    expect(r.body.createdBy).toBeDefined();
    expect(r.body.version).toBe(1);
    const id = r.body.id;
    const patch = await request(app.getHttpServer())
      .patch(`/api/v1/internal/limit-assignments/${id}`)
      .set('Authorization', auth('OPERATOR'))
      .send({ version: 1, precedence: 7 });
    expect(patch.status).toBe(200);
    expect(patch.body.updatedBy).toBeDefined();
    expect(patch.body.version).toBe(2);
    // direct DB check: updated_at changed
    const row: Array<{ created_by: string; updated_by: string; version: number }> =
      await dataSource.query(
        `SELECT created_by, updated_by, version FROM limit_assignments WHERE id = $1`,
        [id],
      );
    expect(row[0]!.created_by).toBeDefined();
    expect(row[0]!.updated_by).toBeDefined();
    expect(row[0]!.version).toBe(2);
    const events: Array<{
      action: string;
      new_values: { version: number };
      previous_values: { version: number } | null;
    }> = await dataSource.query(
      `SELECT action, new_values, previous_values FROM audit_events WHERE entity_type='LIMIT_ASSIGNMENT' AND entity_id=$1 ORDER BY created_at`,
      [id],
    );
    expect(events.map((event) => event.action)).toEqual(['CREATED', 'UPDATED']);
    expect(events[0]!.new_values.version).toBe(1);
    expect(events[1]!.previous_values?.version).toBe(1);
    expect(events[1]!.new_values.version).toBe(2);
  });
  it('rolls back assignment creation and updates if the audit write fails', async () => {
    await createProfile('AUDIT_ATOMIC');
    const service = app.get(LimitAssignmentService);
    const audit = (service as unknown as { auditService: AuditService }).auditService;
    const input = {
      limitProfileCode: 'AUDIT_ATOMIC',
      subjectType: 'GLOBAL',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      createdBy: 'test-actor',
    };
    const original = audit.record.bind(audit);
    const spy = jest
      .spyOn(audit, 'record')
      .mockImplementation((manager, command) =>
        command.entityType === 'LIMIT_ASSIGNMENT'
          ? Promise.reject(new Error('Synthetic audit unavailable'))
          : original(manager, command),
      );
    try {
      await expect(service.createAssignment(input, 'test-actor')).rejects.toThrow(
        'Synthetic audit unavailable',
      );
      const missing: Array<{ count: string }> = await dataSource.query(
        `SELECT count(*)::text AS count FROM limit_assignments WHERE limit_profile_code='AUDIT_ATOMIC'`,
      );
      expect(missing[0]!.count).toBe('0');
    } finally {
      spy.mockRestore();
    }

    // An audit-table uniqueness failure is not an assignment duplicate.
    const auditError = new QueryFailedError(
      'synthetic audit',
      [],
      Object.assign(new Error('Audit collision'), {
        code: '23505',
        constraint: 'audit_events_pkey',
      }),
    );
    const uniqueSpy = jest.spyOn(audit, 'record').mockRejectedValue(auditError);
    try {
      await expect(service.createAssignment(input, 'test-actor')).rejects.toBe(auditError);
    } finally {
      uniqueSpy.mockRestore();
    }

    const created = await service.createAssignment(input, 'test-actor');
    const updateSpy = jest
      .spyOn(audit, 'record')
      .mockImplementation((manager, command) =>
        command.entityType === 'LIMIT_ASSIGNMENT'
          ? Promise.reject(new Error('Synthetic audit unavailable'))
          : original(manager, command),
      );
    try {
      await expect(
        service.updateAssignment(
          created.id,
          { version: created.version, isActive: false, updatedBy: 'test-actor' },
          'test-actor',
        ),
      ).rejects.toThrow('Synthetic audit unavailable');
    } finally {
      updateSpy.mockRestore();
    }
    const unchanged = await service.getAssignment(created.id);
    expect(unchanged.version).toBe(created.version);
    expect(unchanged.isActive).toBe(true);
    const events: Array<{ action: string }> = await dataSource.query(
      `SELECT action FROM audit_events WHERE entity_type='LIMIT_ASSIGNMENT' AND entity_id=$1`,
      [created.id],
    );
    expect(events.map((event) => event.action)).toEqual(['CREATED']);
  });
});
