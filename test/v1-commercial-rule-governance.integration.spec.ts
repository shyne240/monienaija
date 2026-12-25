/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
/**
 * P0-A — dedicated real-PostgreSQL, real-HTTP proof suite for commercial-rule maker-checker
 * governance (Decision 2): FINANCE_PREPARER initiates a governed commercial change (fee /
 * commission / reward / product rule) but cannot approve it; FINANCE_CONTROLLER can approve a
 * permitted pending change but cannot approve their own request; live commercial rules cannot
 * be changed via an ungoverned direct-write path; unauthorized requests are rejected by the
 * backend regardless of frontend visibility; rejected/pending/approved changes preserve the
 * intended audit trail.
 *
 * Nothing authorization-relevant is mocked: real bearer-token sessions (SUPER_ADMIN via the real
 * local-admin login endpoint, other roles via a real, unmocked `A2WorkforceSessionService.establish()`
 * call after persisting a real `a2_finance_role_assignments` row — identical pattern to
 * test/v1-admin-role-definition-governance-implementation-01.integration.spec.ts), the real
 * `PrivilegedActionApprovalService`, the real commercial registry services.
 *
 * Uses synthetic test data only (generated product codes / rule payloads; no seed assumptions).
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';

import { AuthorizationCatalogueSeedService } from '../src/authorization-catalogue/authorization-catalogue-seed.service';
import { AppModule } from '../src/app.module';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { PrivilegedActionApprovalService } from '../src/authorization/privileged-action-approval.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { PrivilegedActionApproval } from '../src/authorization/privileged-action-approval.entity';
import { PrivilegedActionApprovalStatus } from '../src/authorization/privileged-action-approval.enums';
import { ProductCatalogSeedService } from '../src/product-catalog/product-catalog-seed.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

const FEE_PATH = '/api/v1/internal/fee-rules';
const COMMISSION_PATH = '/api/v1/internal/commission-rules';
const REWARD_PATH = '/api/v1/internal/reward-rules';
const PRODUCT_PATH = '/api/v1/internal/products';
const PRODUCT_GOV_PATH = '/api/v1/internal/product-governance/records';
const APPROVE_PATH = '/api/v1/internal/a2/workforce/approvals';

describe('P0-A commercial rule maker-checker governance — real PostgreSQL + real HTTP', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let sessionService: A2WorkforceSessionService;
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    dataSource = await createIntegrationDataSource('p0acomgov01');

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

    sessionService = moduleRef.get(A2WorkforceSessionService);
  }, 180_000);

  afterAll(async () => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        try {
          if (dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
        } catch {
          /* best-effort cleanup */
        }
      }
    }
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    // fee_rules → products FK: the catalogue truncate leaves products empty, so restore the
    // canonical product seed exactly like v1-commercial-03 does (seedIfEmpty, not reseed).
    await app.get(ProductCatalogSeedService).seedIfEmpty();
  });

  it('counts and pages only the checker-visible approvals for the requested institution in PostgreSQL', async () => {
    const service = app.get(PrivilegedActionApprovalService);
    const repo = dataSource.getRepository(PrivilegedActionApproval);
    const institutionId = randomUUID();
    const scope = 'privileged:approve';
    const principal: AuthorizationPrincipal = {
      type: 'OPERATOR',
      principalId: 'reviewer',
      sessionId: randomUUID(),
      assuranceLevel: 'MFA',
      customerAccess: 'NONE',
      roles: ['RISK_REVIEWER'],
      scopes: [scope],
    };
    async function seed(
      actionType: string,
      policy: Record<string, unknown>,
      resourceId: string | null = null,
      approvalScope = scope,
    ) {
      return repo.save(
        repo.create({
          actionType,
          resourceType: 'RULE',
          resourceId,
          policy,
          approvalScope,
          reason: 'inbox integration fixture',
          actionFingerprint: 'a'.repeat(64),
          requesterPrincipalId: 'maker',
          requestedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        }),
      );
    }
    const first = await seed('CUSTOM_A', {
      approvingRoles: { malformed: true },
      requiredRoles: ['RISK_REVIEWER'],
      institutionId,
    });
    const second = await seed('CUSTOM_B', {
      approvingRoles: ['RISK_REVIEWER'],
      requestDetails: { institutionId },
    });
    const registered = await seed('FEE_RULE_CREATE', {}, institutionId);
    await seed(
      'CUSTOM_DENIED',
      { approvingRoles: 'invalid', requiredRoles: ['OTHER'] },
      institutionId,
    );
    await seed('CUSTOM_DENIED_SCOPE', {}, institutionId, 'different-scope');
    await seed('CUSTOM_OTHER_INSTITUTION', { institutionId: randomUUID() });
    const query = { principal, institutionId, limit: 1 };
    const pages = await Promise.all(
      [0, 1, 2].map((offset) => service.listApprovals({ ...query, offset })),
    );
    expect(pages.map((p) => p.total)).toEqual([2, 2, 2]);
    expect(pages.flatMap((p) => p.items.map((item) => item.id)).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    const controller = await service.listApprovals({
      ...query,
      limit: 100,
      principal: { ...principal, roles: ['FINANCE_CONTROLLER'] },
    });
    expect(controller.items.map((row) => row.id)).toContain(registered.id);
    expect(controller.total).toBe(4);
    expect(
      await service.listApprovals({
        ...query,
        principal: { ...principal, assuranceLevel: 'PASSWORD' },
      }),
    ).toEqual({ items: [], total: 0 });
  });

  // ---------------------------------------------------------------- session helpers

  async function provisionRole(
    roleKey: string,
    extraRoles: string[] = [],
  ): Promise<{ principalId: string; token: string }> {
    const principalId = `p0acomgov01:${roleKey}:${randomUUID()}`.slice(0, 160);
    const now = new Date();
    for (const key of [roleKey, ...extraRoles]) {
      await dataSource.getRepository(A2FinanceRoleAssignment).save({
        id: randomUUID(),
        assignmentReference: `p0-a-com-gov-01:${principalId}:${key}`,
        assignmentVersion: 1,
        principalId,
        roleKey: key,
        scopes: [],
        status: 'ACTIVE',
        initiatedScope: 'SUPER_ADMIN_SCOPE',
        interim: true,
        effectiveFrom: new Date(now.getTime() - 60_000),
        effectiveTo: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
        assignedBy: 'test-harness',
        assignedAt: now,
        revokedBy: null,
        revokedAt: null,
        bootstrapReference: null,
        approvalIds: [],
        auditReferences: [],
      } as any);
    }
    const result = await sessionService.establish({
      issuer: 'https://local-dev-identity.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'test-harness-key',
    });
    return { principalId, token: result.accessToken };
  }

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  const feeCreateBody = (reason: string) => ({
    reason,
    // Canonical seeded product (fee_rules has a FK to products.code — synthetic codes 404 at
    // execution). Identity uniqueness per test is guaranteed by the per-test truncate.
    productCode: 'WALLET_TRANSFER',
    currency: 'NGN',
    percentageBps: 42,
    priority: 1,
    isActive: true,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
  });

  describe('fee proposal class choices', () => {
    const path = `${FEE_PATH}/target-options/customer-classes`;
    const target = { name: 'Example class', reference: 'FEE-CHOICE-1', code: 'FEE_CHOICE' };
    beforeEach(async () => {
      await dataSource.query(`INSERT INTO customer_classes(name,reference,code,enabled,status,configuration_status,deleted_at,created_by) VALUES
        ('Example class','FEE-CHOICE-1','FEE_CHOICE',TRUE,'ACTIVE','CONFIGURED',NULL,'test'),
        ('Disabled','FEE-CHOICE-2','FEE_DISABLED',FALSE,'ACTIVE','CONFIGURED',NULL,'test'),
        ('Unconfigured','FEE-CHOICE-3','FEE_UNCONFIGURED',TRUE,'ACTIVE','NOT_CONFIGURED',NULL,'test'),
        ('Deleted','FEE-CHOICE-4','FEE_DELETED',TRUE,'ACTIVE','CONFIGURED',now(),'test'),
        ('Deprecated','FEE-CHOICE-5','FEE_DEPRECATED',TRUE,'DEPRECATED','CONFIGURED',NULL,'test')`);
    });

    it('exposes only usable references to an actual fee maker, never a full class directory', async () => {
      const maker = await provisionRole('FINANCE_PREPARER');
      const api = request(app.getHttpServer());
      const get = (q: string) => api.get(path).query({ q }).set(auth(maker.token));
      await api.get('/api/v1/internal/customer-classes').set(auth(maker.token)).expect(403);
      await api.get(path).expect(401);
      for (const role of ['FINANCE_CONTROLLER', 'FINANCE_AUDITOR']) {
        const other = await provisionRole(role);
        await api.get(path).set(auth(other.token)).expect(403);
      }
      const r = await get('fee-choice');
      expect(r.status).toBe(200);
      expect(r.headers['cache-control']).toBe('private, no-store');
      expect(r.body).toEqual({ items: [target], hasMore: false });
      await get('%').expect(200, { items: [], hasMore: false });
      await get('x'.repeat(161)).expect(400);
      for (const code of [
        'FEE_DISABLED',
        'FEE_UNCONFIGURED',
        'FEE_DELETED',
        'FEE_DEPRECATED',
        'NO_SUCH_CLASS',
      ]) {
        await get(code).expect(200, { items: [], hasMore: false });
        const denied = await api
          .post(FEE_PATH)
          .set(auth(maker.token))
          .send({ ...feeCreateBody('unavailable target'), customerClassCode: code });
        expect(denied.status).toBe(404);
        expect(denied.body.message).toBe('Fee class target not available');
      }
      expect(
        await dataSource
          .getRepository(PrivilegedActionApproval)
          .countBy({ actionType: 'FEE_RULE_CREATE' }),
      ).toBe(0);
      // Searches are bounded even if the global catalogue grows. Exact code remains searchable.
      await dataSource.query(
        `INSERT INTO customer_classes(name,reference,code,enabled,status,configuration_status,created_by) SELECT 'Many '||n,'MANY-REF-'||n,'MANY_'||n,true,'ACTIVE','CONFIGURED','test' FROM generate_series(1,31) n`,
      );
      const page = await get('Many');
      expect(page.body.items).toHaveLength(30);
      expect(page.body.hasMore).toBe(true);
      expect((await get('MANY_31')).body).toEqual({
        items: [{ name: 'Many 31', reference: 'MANY-REF-31', code: 'MANY_31' }],
        hasMore: false,
      });
    });

    it('pages authorized applied-card labels, not result IDs, and reads default starts only from an exact application', async () => {
      const maker = await provisionRole('FINANCE_PREPARER'),
        checker = await provisionRole('FINANCE_CONTROLLER');
      const api = request(app.getHttpServer());
      const inst = randomUUID();
      await dataSource.query(
        `INSERT INTO financial_institutions(id,reference,code,legal_name,display_name,institution_type,created_by) VALUES ($1,'CARD-REF','CARD_CODE','Card Legal','Card Institution','PSP','test')`,
        [inst],
      );
      await dataSource.query(
        `INSERT INTO workforce_institution_assignments(principal_id,institution_id,granted_by) VALUES ($1,$2,'test')`,
        [maker.principalId, inst],
      );
      const create = async (body: Record<string, unknown>) => {
        const proposed = await api.post(FEE_PATH).set(auth(maker.token)).send(body).expect(201);
        const id = String(proposed.body.approvalId);
        await api
          .post(`${APPROVE_PATH}/${id}/approve`)
          .set(auth(checker.token))
          .send({ expectedVersion: 1 })
          .expect(201);
        const rule = await api
          .post(`${FEE_PATH}/changes/${id}/execute-create`)
          .set(auth(checker.token))
          .send(body)
          .expect(201);
        return { id, rule: rule.body as { id: string; effectiveFrom: string } };
      };
      const { effectiveFrom, ...defaultStart } = feeCreateBody('Same reason');
      const global = await create(defaultStart);
      const scoped = await create({
        ...defaultStart,
        effectiveFrom,
        customerClassCode: target.code,
        institutionId: inst,
      });
      const path = `${FEE_PATH}/changes/applied`;
      const page = () => api.get(path).set(auth(checker.token));
      await api.get(path).expect(401);
      await api.get(path).set(auth(maker.token)).expect(200, { total: 0, items: [] });
      await page().query({ limit: 0 }).expect(400);
      const result = await page().expect(200).expect('Cache-Control', 'private, no-store');
      expect(result.body).toMatchObject({
        total: 2,
        items: [
          {
            id: scoped.id,
            terms: {
              product: 'Wallet Transfer',
              customerClass: target.name,
              allCustomerClasses: false,
              institution: 'Card Institution',
              allInstitutions: false,
              effectiveFrom,
            },
          },
          {
            id: global.id,
            terms: {
              product: 'Wallet Transfer',
              customerClass: null,
              allCustomerClasses: true,
              institution: null,
              allInstitutions: true,
              effectiveFrom: global.rule.effectiveFrom,
            },
          },
        ],
      });
      for (const hidden of [
        scoped.rule.id,
        global.rule.id,
        inst,
        'WALLET_TRANSFER',
        target.code,
        'requestDetails',
        'actionFingerprint',
      ])
        expect(JSON.stringify(result.body)).not.toContain(hidden);
      const store = dataSource.getRepository(PrivilegedActionApproval);
      const legacy = await store.save({
        ...(await store.findOneByOrFail({ id: global.id })),
        id: randomUUID(),
      });
      const legacyPage = await page().expect(200);
      expect(
        (legacyPage.body.items as { id: string; terms: { effectiveFrom: string | null } }[]).find(
          (r) => r.id === legacy.id,
        )?.terms.effectiveFrom,
      ).toBeNull();

      // A reader with checker authority but without the platform override must not learn the
      // scoped fee from totals, technical filters, or the previously visible approval bookmark.
      await dataSource.query(
        `UPDATE authorization_role_functions f SET is_active=false FROM authorization_roles r WHERE f.role_id=r.id AND r.role_key='FINANCE_CONTROLLER' AND f.function_code='institution.attribution.view'`,
      );
      try {
        const first = await page().query({ limit: 1, offset: 0 }).expect(200);
        expect(first.body.total).toBe(2);
        expect(first.body.items).toHaveLength(1);
        expect(first.body.items[0].id).not.toBe(scoped.id);
        await page().query({ institutionId: inst }).expect(200, { total: 0, items: [] });
        await api.get(`${APPROVE_PATH}/${scoped.id}`).set(auth(checker.token)).expect(404);
        await api
          .get(`${FEE_PATH}/changes/${scoped.id}/presentation`)
          .set(auth(checker.token))
          .expect(404);
        await api.get(`${FEE_PATH}/${scoped.rule.id}`).set(auth(checker.token)).expect(404);
      } finally {
        await dataSource.query(
          `UPDATE authorization_role_functions f SET is_active=true FROM authorization_roles r WHERE f.role_id=r.id AND r.role_key='FINANCE_CONTROLLER' AND f.function_code='institution.attribution.view'`,
        );
      }
    });

    it('rechecks institution reach on lookup and submission and applies only a scope-checked proposal', async () => {
      const maker = await provisionRole('FINANCE_PREPARER'),
        checker = await provisionRole('FINANCE_CONTROLLER');
      const api = request(app.getHttpServer());
      const a = randomUUID(),
        b = randomUUID();
      await dataSource.query(
        `INSERT INTO financial_institutions(id,reference,code,legal_name,institution_type,created_by) VALUES ($1,'REF-A','TEST_A','A','PSP','test'),($2,'REF-B','TEST_B','B','PSP','test')`,
        [a, b],
      );
      await dataSource.query(
        `INSERT INTO workforce_institution_assignments(principal_id,institution_id,granted_by) VALUES ($1,$2,'test')`,
        [maker.principalId, a],
      );
      const options = (institutionId: string) =>
        api.get(path).query({ institutionId, q: target.code }).set(auth(maker.token));
      const body = {
        ...feeCreateBody('Scoped choice'),
        customerClassCode: target.code,
        institutionId: a,
      };
      const propose = (institutionId: string) =>
        api
          .post(FEE_PATH)
          .set(auth(maker.token))
          .send({ ...body, institutionId });
      await options(a).expect(200, { items: [target], hasMore: false });
      const denied = await options(b),
        missing = await options(randomUUID());
      expect(denied.status).toBe(404);
      expect(denied.body).toEqual(missing.body);
      await propose(b).expect(404);
      expect(
        await dataSource
          .getRepository(PrivilegedActionApproval)
          .countBy({ actionType: 'FEE_RULE_CREATE' }),
      ).toBe(0);
      const created = await propose(a).expect(201);
      const id = String(created.body.approvalId);
      await api
        .post(`${APPROVE_PATH}/${id}/approve`)
        .set(auth(checker.token))
        .send({ expectedVersion: 1 })
        .expect(201);
      const applied = await api
        .post(`${FEE_PATH}/changes/${id}/execute-create`)
        .set(auth(checker.token))
        .send(body)
        .expect(201);
      expect(applied.body).toMatchObject({
        institutionId: a,
        customerClassCode: target.code,
        version: 1,
      });
      // The application, not the client, linked this exact returned rule to the consumed proposal.
      const ruleId = String(applied.body.id);
      const rulePath = `${FEE_PATH}/${ruleId}`;
      const presentation = `${FEE_PATH}/changes/${id}/presentation`;
      expect((await api.get(presentation).set(auth(checker.token)).expect(200)).body).toMatchObject(
        {
          approvalId: id,
          result: 'AVAILABLE',
          ruleId,
          names: { product: 'Wallet Transfer', customerClass: 'Example class', institution: 'A' },
        },
      );
      await api.get(presentation).set(auth(maker.token)).expect(404);
      const linked: unknown = (await api.get(rulePath).set(auth(maker.token)).expect(200)).body;
      expect(linked).toMatchObject({
        names: { institution: 'A' },
        createdByProposal: true,
        creationProposalId: null,
      });
      expect(
        (await api.get(rulePath).set(auth(checker.token)).expect(200)).body.creationProposalId,
      ).toBe(id);
      // Opaque approval requests remain a generic governance contract, not reviewed fee targets.
      const opaque = await api
        .post(`${APPROVE_PATH}/request`)
        .set(auth(maker.token))
        .send({
          action: 'FEE_RULE_CREATE',
          resource: { type: 'FEE_RULE' },
          actionFingerprint: String(created.body.actionFingerprint),
          reason: body.reason,
        })
        .expect(201);
      const opaqueId = String(opaque.body.approval.id);
      const approve = (id: string) =>
        api
          .post(`${APPROVE_PATH}/${id}/approve`)
          .set(auth(checker.token))
          .send({ expectedVersion: 1 })
          .expect(201);
      const apply = (id: string) =>
        api.post(`${FEE_PATH}/changes/${id}/execute-create`).set(auth(checker.token)).send(body);
      await approve(opaqueId);
      await apply(opaqueId).expect(403);
      const scoped = await propose(a).expect(201);
      const scopedId = String(scoped.body.approvalId);
      await approve(scopedId);
      await dataSource.query(
        `UPDATE workforce_institution_assignments SET status='REVOKED',revoked_at=now() WHERE principal_id=$1 AND institution_id=$2`,
        [maker.principalId, a],
      );
      // The checker STILL has platform reach, but cannot spend a now out-of-scope maker's proposal.
      await api
        .patch(rulePath)
        .set(auth(maker.token))
        .send({ reason: 'Now out of scope', version: 1, isActive: false })
        .expect(404);
      await api.get(rulePath).set(auth(maker.token)).expect(404);
      expect(
        (await api.get(FEE_PATH).set(auth(maker.token)).expect(200)).body.data,
      ).not.toContainEqual(expect.objectContaining({ id: ruleId }));
      await api
        .get(`${FEE_PATH}/resolve`)
        .query({ productCode: body.productCode, institutionId: a })
        .set(auth(maker.token))
        .expect(404);
      await apply(scopedId).expect(404);
      for (const approvalId of [opaqueId, scopedId])
        expect(
          (
            await dataSource
              .getRepository(PrivilegedActionApproval)
              .findOneByOrFail({ id: approvalId })
          ).status,
        ).toBe('APPROVED');
      expect(
        await dataSource.query(`SELECT count(*)::int AS n FROM fee_rules WHERE institution_id=$1`, [
          a,
        ]),
      ).toEqual([{ n: 1 }]);
      await options(a).expect(404);
      await propose(a).expect(404);
    });
  });

  it('atomically records the returned fee ID; no receipt on rollback and no guessed link for legacy approvals', async () => {
    const maker = await provisionRole('FINANCE_PREPARER'),
      checker = await provisionRole('FINANCE_CONTROLLER');
    const api = request(app.getHttpServer());
    const body = feeCreateBody('Mandatory exact application result');
    const proposal = await api.post(FEE_PATH).set(auth(maker.token)).send(body).expect(201);
    const id = String(proposal.body.approvalId);
    await api
      .post(`${APPROVE_PATH}/${id}/approve`)
      .set(auth(checker.token))
      .send({ expectedVersion: 1 })
      .expect(201);
    const execute = () =>
      api.post(`${FEE_PATH}/changes/${id}/execute-create`).set(auth(checker.token)).send(body);
    const result = () => api.get(`${FEE_PATH}/changes/${id}/presentation`).set(auth(checker.token));
    expect((await result()).body.result).toBe('NOT_APPLIED');
    // Simulate a storage failure of this specific result record in our disposable database only.
    await dataSource.query(
      `ALTER TABLE audit_events ADD CONSTRAINT test_fee_result_failure CHECK (action <> 'CREATE_PROPOSAL_APPLIED') NOT VALID`,
    );
    try {
      await execute().expect(500);
      expect((await result()).body.result).toBe('NOT_APPLIED');
      expect(
        await dataSource.query('SELECT status FROM privileged_action_approvals WHERE id=$1', [id]),
      ).toEqual([{ status: 'APPROVED' }]);
      expect(await dataSource.query('SELECT id FROM fee_rules')).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE audit_events DROP CONSTRAINT test_fee_result_failure');
    }
    const saved = await execute().expect(201);
    expect((await result()).body.ruleId).toBe(saved.body.id);
    await execute().expect(409);
    // Historical CONSUMED approval with identical terms but no explicit application event.
    const store = dataSource.getRepository(PrivilegedActionApproval);
    const source = await store.findOneByOrFail({ id });
    const legacy = await store.save({ ...source, id: randomUUID() });
    const older = await api
      .get(`${FEE_PATH}/changes/${legacy.id}/presentation`)
      .set(auth(checker.token))
      .expect(200);
    expect(older.body.result).toBe('NOT_RECORDED');
    expect(older.body.ruleId).toBeUndefined();
  });

  // ---------------------------------------------------------------- P0-A core lifecycle

  it('lets a FINANCE_PREPARER initiate a fee_rule.create request but never write the rule directly', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const body = feeCreateBody('P0-A governed create');

    const res = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'REQUESTED',
      actionType: 'FEE_RULE_CREATE',
      resourceType: 'FEE_RULE',
      resourceId: null,
    });
    expect(res.body.approvalId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(res.body.actionFingerprint).toMatch(/^[0-9a-f]{64}$/);

    // The ungoverned direct-write path is closed: no live rule exists yet.
    const list = await request(app.getHttpServer())
      .get(`${FEE_PATH}?productCode=${body.productCode}`)
      .set(auth(preparer.token));
    expect(list.status).toBe(200);
    expect(list.body.items ?? list.body).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ productCode: body.productCode })]),
    );
  });

  it('enforces maker≠checker: the maker cannot approve their own request; the FINANCE_CONTROLLER can approve a permitted pending change', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A self-approval prohibition');

    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    expect(created.status).toBe(201);
    const approvalId = created.body.approvalId as string;

    // Maker lacks the checker role entirely.
    const makerAttempt = await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/approve`)
      .set(auth(preparer.token))
      .send({ comment: 'self-approve attempt' });
    expect(makerAttempt.status).toBe(403);

    // A principal holding BOTH roles still cannot approve their OWN request
    // (established decide() self-approval prohibition).
    const both = await provisionRole('FINANCE_PREPARER', ['FINANCE_CONTROLLER']);
    const own = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(both.token))
      .send(feeCreateBody('P0-A dual-role self-approval'));
    expect(own.status).toBe(201);
    const selfDecision = await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${own.body.approvalId}/approve`)
      .set(auth(both.token))
      .send({ comment: 'no' });
    expect(selfDecision.status).toBe(201);
    expect(selfDecision.body).toMatchObject({
      approved: false,
      reason: 'SELF_APPROVAL_FORBIDDEN',
    });

    // The independent FINANCE_CONTROLLER approves the pending change.
    const decision = await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'verified pricing' });
    expect(decision.status).toBe(201);
    expect(decision.body).toMatchObject({ approved: true, reason: 'APPROVED' });
  });

  it('applies an approved fee_rule.create only through the execution endpoint — and only once', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A execute lifecycle');

    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    const approvalId = created.body.approvalId as string;
    await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'ok' });

    // The maker cannot execute the approved change.
    const makerExecute = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(preparer.token))
      .send(body);
    expect(makerExecute.status).toBe(403);

    // The approving FINANCE_CONTROLLER executes the exact approved payload.
    const executed = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(controller.token))
      .send(body);
    expect(executed.status).toBe(201);
    expect(executed.body).toMatchObject({ productCode: body.productCode, percentageBps: 42 });

    // Replay is rejected.
    const replay = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(controller.token))
      .send(body);
    expect(replay.status).toBe(409);
  });

  it('rejects tampered payloads at execution (fingerprint binding) and preserves the audit trail', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A tamper rejection');

    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    const approvalId = created.body.approvalId as string;
    await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'ok' });

    const tampered = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(controller.token))
      .send({ ...body, percentageBps: 99 });
    expect(tampered.status).toBe(403);

    // The approval row still shows the intended trail (approved, not consumed).
    const stored = await dataSource.getRepository(PrivilegedActionApproval).findOne({
      where: { id: approvalId },
    });
    expect(stored).not.toBeNull();
    expect(stored!.status).toBe(PrivilegedActionApprovalStatus.APPROVED);
    expect(stored!.actionType).toBe('FEE_RULE_CREATE');
    expect(stored!.resourceType).toBe('FEE_RULE');
  });

  it('rejects unauthorized initiation and unauthorized approval regardless of frontend visibility', async () => {
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const auditor = await provisionRole('FINANCE_AUDITOR');

    // The checker role cannot initiate (Decision 2: PREPARER maker).
    const checkerInitiate = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(controller.token))
      .send(feeCreateBody('P0-A checker cannot make'));
    expect(checkerInitiate.status).toBe(403);

    // An auditor can neither initiate nor approve.
    const auditorInitiate = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(auditor.token))
      .send(feeCreateBody('P0-A auditor cannot make'));
    expect(auditorInitiate.status).toBe(403);

    const preparer = await provisionRole('FINANCE_PREPARER');
    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(feeCreateBody('P0-A auditor cannot check'));
    const auditorApprove = await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${created.body.approvalId}/approve`)
      .set(auth(auditor.token))
      .send({});
    expect(auditorApprove.status).toBe(403);
  });

  it('lets any role start a change only while its box is ticked, and never approve one', async () => {
    await app.get(AuthorizationCatalogueSeedService).reseed();
    const makeRole = async (roleKey: string, codes: string[], accessType = 'EXECUTE') => {
      const [role] = await dataSource.query(
        `INSERT INTO authorization_roles(role_key,display_name,description,created_by)
         VALUES ($1,$1,'made by the owner','test') RETURNING id`,
        [roleKey],
      );
      for (const code of codes)
        await dataSource.query(
          `INSERT INTO authorization_role_functions(role_id,function_code,access_type) VALUES ($1,$2,$3)`,
          [role.id, code, accessType],
        );
    };
    await makeRole('PRICING_OFFICER', [
      'fee_rule.create',
      'fee_rule.view',
      'commission_rule.create',
      'limit.modify',
    ]);
    await makeRole('PRICING_READER', ['fee_rule.view'], 'VIEW');
    const officer = await provisionRole('PRICING_OFFICER');
    const reader = await provisionRole('PRICING_READER');
    const api = request(app.getHttpServer());

    const sent = await api
      .post(FEE_PATH)
      .set(auth(officer.token))
      .send(feeCreateBody('Own role sets a fee'));
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe('REQUESTED');
    await api
      .get(`${FEE_PATH}/target-options/customer-classes`)
      .query({ q: 'any' })
      .set(auth(officer.token))
      .expect(200);

    // Holding the maker box gives no say over approval, their own or anyone else's.
    const approve = (token: string) =>
      api.post(`${APPROVE_PATH}/${sent.body.approvalId}/approve`).set(auth(token)).send({});
    expect((await approve(officer.token)).body.approved ?? false).toBe(false);
    const controller = await provisionRole('FINANCE_CONTROLLER');
    expect((await approve(controller.token)).body).toMatchObject({ approved: true });

    // The ticked box decides for every such change, and only for the boxes that are ticked.
    const makers = app.get(PrivilegedActionApprovalService);
    const own = ['PRICING_OFFICER'];
    for (const action of ['LIMIT_RULE_CREATE', 'LIMIT_RULE_UPDATE', 'COMMISSION_RULE_CREATE'])
      expect(await makers.tickedMakerRoles(action, own)).toEqual(own);
    for (const action of ['REWARD_RULE_CREATE', 'AGENT_FUND', 'PRODUCT_MODIFY'])
      expect(await makers.tickedMakerRoles(action, own)).toEqual([]);
    expect(await makers.tickedMakerRoles('LIMIT_RULE_CREATE', ['PRICING_READER'])).toEqual([]);
    // Holding a function to approve it is not a licence to start it.
    expect(await makers.tickedMakerRoles('FEE_RULE_CREATE', ['FINANCE_CONTROLLER'])).toEqual([]);

    // A built-in role works the same way: nothing before the tick, everything after it.
    const owner = await provisionRole('SUPER_ADMIN');
    const before = await api
      .post(FEE_PATH)
      .set(auth(owner.token))
      .send(feeCreateBody('Owner before the tick'));
    expect(before.status).toBe(403);
    await dataSource.query(
      `INSERT INTO authorization_role_functions(role_id,function_code,access_type)
       SELECT id,'fee_rule.create','EXECUTE' FROM authorization_roles WHERE role_key='SUPER_ADMIN'`,
    );
    const ticked = await api
      .post(FEE_PATH)
      .set(auth(owner.token))
      .send({ ...feeCreateBody('Owner after the tick'), productCode: 'CASH_OUT' });
    expect(ticked.status).toBe(201);
    const ownApproval = await api
      .post(`${APPROVE_PATH}/${ticked.body.approvalId}/approve`)
      .set(auth(owner.token))
      .send({});
    expect(ownApproval.body.approved ?? false).toBe(false);

    // No box, no change.
    const refused = await api
      .post(FEE_PATH)
      .set(auth(reader.token))
      .send(feeCreateBody('Reader tries'));
    expect(refused.status).toBe(403);
    // Untick it and the same person is stopped at once.
    await dataSource.query(
      `UPDATE authorization_role_functions SET is_active=false WHERE function_code='fee_rule.create'
         AND role_id=(SELECT id FROM authorization_roles WHERE role_key='PRICING_OFFICER')`,
    );
    const later = await provisionRole('PRICING_OFFICER');
    const stopped = await api
      .post(FEE_PATH)
      .set(auth(later.token))
      .send(feeCreateBody('After untick'));
    expect(stopped.status).toBe(403);
  });

  it('supports checker rejection: a rejected change can never be executed', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A rejection trail');

    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    const approvalId = created.body.approvalId as string;

    const rejected = await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/reject`)
      .set(auth(controller.token))
      .send({ comment: 'pricing out of policy' });
    expect(rejected.status).toBe(201);
    expect(rejected.body).toMatchObject({ approved: false, reason: 'REJECTED' });

    const execute = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(controller.token))
      .send(body);
    expect(execute.status).toBe(409);

    const stored = await dataSource.getRepository(PrivilegedActionApproval).findOne({
      where: { id: approvalId },
    });
    expect(stored!.status).toBe(PrivilegedActionApprovalStatus.REJECTED);
  });

  it('governs fee_rule.modify with resource binding and optimistic-concurrency version in the fingerprint', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A modify lifecycle');

    // Create through the governed flow.
    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${created.body.approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'ok' });
    const rule = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${created.body.approvalId}/execute-create`)
      .set(auth(controller.token))
      .send(body);
    expect(rule.status).toBe(201);
    const ruleId = rule.body.id as string;

    // Modify request binds the existing rule id.
    const modifyBody = { reason: 'P0-A disable mispriced rule', isActive: false, version: 1 };
    const modifyReq = await request(app.getHttpServer())
      .patch(`${FEE_PATH}/${ruleId}`)
      .set(auth(preparer.token))
      .send(modifyBody);
    expect(modifyReq.status).toBe(200);
    expect(modifyReq.body).toMatchObject({
      actionType: 'FEE_RULE_MODIFY',
      resourceType: 'FEE_RULE',
      resourceId: ruleId,
    });

    await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${modifyReq.body.approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'ok' });
    const modified = await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${modifyReq.body.approvalId}/execute-modify`)
      .set(auth(controller.token))
      .send(modifyBody);
    expect(modified.status).toBe(200);
    expect(modified.body).toMatchObject({ id: ruleId, isActive: false });
  });

  it.each(
    [
      {
        name: 'commission_rule.create',
        path: COMMISSION_PATH,
        body: () => ({
          reason: 'P0-A commission governed create',
          productCode: `P0A_${randomUUID().slice(0, 8).toUpperCase()}`,
          currency: 'NGN',
          percentageBps: 25,
        }),
        actionType: 'COMMISSION_RULE_CREATE',
        resourceType: 'COMMISSION_RULE',
      },
      {
        name: 'reward_rule.create',
        path: REWARD_PATH,
        body: () => ({
          reason: 'P0-A reward governed create',
          // A reward rule's product must be in the catalogue and selectable (enabled, ACTIVE), so
          // the maker request cannot carry a synthetic code. The catalogue seed restores
          // WALLET_TRANSFER in beforeEach.
          productCode: 'WALLET_TRANSFER',
          currency: 'NGN',
          flatRewardMinor: '1000',
        }),
        actionType: 'REWARD_RULE_CREATE',
        resourceType: 'REWARD_RULE',
      },
      {
        name: 'product.modify',
        path: PRODUCT_PATH,
        // Complete CreateProductDto, mirroring VALID_CREATE in
        // product-catalog-validation.integration.spec.ts: every required catalogue field
        // must be supplied explicitly, and 'PAYMENTS' is not a ProductDomain.
        body: () => ({
          reason: 'P0-A product governed registration',
          code: `P0A_${randomUUID().slice(0, 8).toUpperCase()}`,
          name: 'P0-A synthetic product',
          description: 'isolated regression fixture',
          domain: 'CUSTOMER',
          currency: 'NGN',
          productScope: 'V1',
          status: 'DISABLED',
          configurationStatus: 'NOT_CONFIGURED',
        }),
        actionType: 'PRODUCT_MODIFY',
        resourceType: 'PRODUCT',
      },
      {
        name: 'product.governance',
        path: PRODUCT_GOV_PATH,
        body: () => ({
          reason: 'P0-A product governance record',
          kind: 'PRODUCT_CONFIGURATION',
          recordKey: `P0A_${randomUUID().slice(0, 8).toUpperCase()}`,
          name: 'P0-A governance record',
          status: 'DRAFT',
          version: 1,
          payload: {},
          actor: 'p0a-harness',
        }),
        actionType: 'PRODUCT_GOVERNANCE',
        resourceType: 'PRODUCT',
      },
    ].map((entry) => [entry.name, entry] as const),
  )('governs %s identically: request only — never a direct write', async (_name, entry) => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const body = entry.body();

    const res = await request(app.getHttpServer())
      .post(entry.path)
      .set(auth(preparer.token))
      .send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'REQUESTED',
      actionType: entry.actionType,
      resourceType: entry.resourceType,
    });
    expect(res.body.actionFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps the maker-checker audit trail for pending → approved → consumed', async () => {
    const preparer = await provisionRole('FINANCE_PREPARER');
    const controller = await provisionRole('FINANCE_CONTROLLER');
    const body = feeCreateBody('P0-A audit trail');

    const created = await request(app.getHttpServer())
      .post(FEE_PATH)
      .set(auth(preparer.token))
      .send(body);
    const approvalId = created.body.approvalId as string;

    const pending = await dataSource.getRepository(PrivilegedActionApproval).findOne({
      where: { id: approvalId },
    });
    expect(pending!.status).toBe(PrivilegedActionApprovalStatus.REQUESTED);
    expect(pending!.requesterPrincipalId).toBe(preparer.principalId);

    await request(app.getHttpServer())
      .post(`${APPROVE_PATH}/${approvalId}/approve`)
      .set(auth(controller.token))
      .send({ comment: 'trail' });
    await request(app.getHttpServer())
      .post(`${FEE_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(controller.token))
      .send(body);

    const final = await dataSource.getRepository(PrivilegedActionApproval).findOne({
      where: { id: approvalId },
    });
    expect(final!.status).toBe(PrivilegedActionApprovalStatus.CONSUMED);
    expect(final!.approvedBy).toBe(controller.principalId);
  });
});
