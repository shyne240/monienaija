/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any */

/**
 * Arena33 — F1 backend product-validation regression (real HTTP + real PostgreSQL).
 *
 * Uses the production `ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })`
 * and `GlobalExceptionFilter`, real `A2WorkforceSessionService` sessions, real
 * `A2FinanceRoleAssignment` rows, and real `CommercialRuleGovernanceService` /
 * `PrivilegedActionApprovalService` persistence — zero mocked authorization, governance, or DB.
 *
 * Proves:
 *  1. Reason-only and incomplete create requests return 400 before persisting any approval/product.
 *  2. Invalid supplied modify fields (and disallowed immutable fields / bad :code) return 400
 *     before persisting any approval and leave existing products unchanged.
 *  3. Complete synthetic maker create requests (including lowercase normalization) and valid
 *     partial modifies still succeed through independent maker/checker approval & execution,
 *     with fail-closed `enabled: false` when omitted, preserved version checks, and permissions.
 *  4. Malformed legacy APPROVED payloads cannot execute through defaults — rejected at HTTP DTO
 *     validation (400), rejected if caller supplies defaults (403 FINGERPRINT_MISMATCH), and
 *     rejected directly at `ProductCatalogService.createProduct` inside `executeChange` (400,
 *     transaction rolled back so approval stays unconsumed and no product is persisted).
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import {
  CommercialRuleGovernanceService,
  sanitizeCommercialRequestDetails,
} from '../src/authorization/commercial-rule-governance.service';
import {
  governedAction,
  governedChangeFingerprint,
} from '../src/authorization/governed-action.registry';
import { PrivilegedActionApproval } from '../src/authorization/privileged-action-approval.entity';
import { PrivilegedActionApprovalStatus } from '../src/authorization/privileged-action-approval.enums';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { workforceConfiguration } from '../src/authorization/workforce-configuration';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { GlobalExceptionFilter } from '../src/http-exception.filter';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { ProductCatalogSeedService } from '../src/product-catalog/product-catalog-seed.service';
import { ProductCatalogService } from '../src/product-catalog/product-catalog.service';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

const PRODUCTS_PATH = '/api/v1/internal/products';
const APPROVALS_PATH = '/api/v1/internal/a2/workforce/approvals';
const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

const VALID_CREATE = {
  reason: 'SYN product validation regression create',
  code: 'SYN_VAL_COMPLETE_TEST',
  name: 'Synthetic Complete Product',
  description: 'isolated regression fixture',
  domain: 'CUSTOMER',
  currency: 'NGN',
  productScope: 'V1',
  status: 'DISABLED',
  configurationStatus: 'NOT_CONFIGURED',
};

describe('product catalogue request-time & execute-time validation (real HTTP + PG)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let sessions: A2WorkforceSessionService;
  let governance: CommercialRuleGovernanceService;
  let productService: ProductCatalogService;
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const workforceConfig = workforceConfiguration({
      NODE_ENV: 'development',
      A2_WORKFORCE_ENABLED: 'true',
      A2_WORKFORCE_OIDC_ISSUER: 'https://oidc.product-validation.test',
      A2_WORKFORCE_OIDC_JWKS_URI: 'https://oidc.product-validation.test/jwks',
      A2_WORKFORCE_OIDC_AUDIENCE: 'monienaija-workforce',
      A2_WORKFORCE_OIDC_CLIENT_ID: 'monienaija-admin-console',
      A2_WORKFORCE_INTERNAL_AUDIENCE: 'workforce-admin',
      A2_WORKFORCE_SESSION_TTL_SECONDS: '900',
      A2_BOOTSTRAP_ENABLED: 'false',
      A2_BOOTSTRAP_ADMIN_SCOPES_JSON: JSON.stringify(['privileged:execute']),
      A2_BOOTSTRAP_JWKS_JSON: '[]',
      A2_FINANCE_ROLES_JSON: JSON.stringify([
        {
          roleKey: 'SUPER_ADMIN',
          displayName: 'Super Administrator',
          description: 'Privileged administration.',
          enabled: true,
          scopes: ['privileged:execute'],
          applicableActions: ['FINANCE_ROLE_ASSIGN', 'FINANCE_ROLE_REVOKE'],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: true,
          checkerEligible: false,
          administrativeCapability: true,
        },
        {
          roleKey: 'FINANCE_PREPARER',
          displayName: 'Finance Preparer',
          description: 'Initiates finance control changes.',
          enabled: true,
          scopes: ['finance:prepare', 'product.view', 'product.modify'],
          applicableActions: ['FINANCE_CONTROL_POLICY_ACTIVATE'],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: true,
          checkerEligible: false,
          administrativeCapability: false,
        },
        {
          roleKey: 'FINANCE_CONTROLLER',
          displayName: 'Finance Controller',
          description: 'Approves finance control changes.',
          enabled: true,
          scopes: ['privileged:approve', 'privileged:execute', 'product.view', 'product.modify'],
          applicableActions: [
            'FINANCE_ROLE_ASSIGN',
            'FINANCE_ROLE_REVOKE',
            'FINANCE_CONTROL_POLICY_ACTIVATE',
          ],
          mfaRequired: true,
          approvalCapability: true,
          makerEligible: false,
          checkerEligible: true,
          administrativeCapability: false,
        },
        {
          roleKey: 'FINANCE_AUDITOR',
          displayName: 'Finance Auditor',
          description: 'Read-only assurance role.',
          enabled: true,
          scopes: ['finance:audit', 'product.view'],
          applicableActions: [],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: false,
          checkerEligible: false,
          administrativeCapability: false,
        },
        {
          roleKey: 'ADMINISTRATOR',
          displayName: 'Administrator',
          description: 'Administrative role.',
          enabled: true,
          scopes: [],
          applicableActions: [],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: false,
          checkerEligible: false,
          administrativeCapability: false,
        },
      ]),
      A2_MAKER_CHECKER_RULES_JSON: JSON.stringify([
        {
          action: 'FINANCE_ROLE_ASSIGN',
          initiatingRoles: ['SUPER_ADMIN'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
        {
          action: 'FINANCE_ROLE_REVOKE',
          initiatingRoles: ['SUPER_ADMIN'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
        {
          action: 'FINANCE_CONTROL_POLICY_ACTIVATE',
          initiatingRoles: ['FINANCE_PREPARER'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
      ]),
      A2_WORKFORCE_RATE_LIMITS_JSON: JSON.stringify([
        {
          category: 'workforce-authentication',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'workforce-bootstrap',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'finance-role-administration',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'privileged-approval',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
      ]),
      A2_TRUSTED_PROXY_ADDRESSES_JSON: JSON.stringify(['127.0.0.1', '::1/128']),
    });
    dataSource = await createIntegrationDataSource('prod-val-r9');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(A2_WORKFORCE_CONFIG)
      .useValue(workforceConfig)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(kycEvidence.reader)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    const logger = app.get(Logger);
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter(logger));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    sessions = moduleRef.get(A2WorkforceSessionService);
    governance = moduleRef.get(CommercialRuleGovernanceService);
    productService = moduleRef.get(ProductCatalogService);
  }, 180_000);

  afterAll(async () => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    if (app) await app.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    await app.get(ProductCatalogSeedService).seedIfEmpty();
  });

  async function provisionRole(roleKey: string): Promise<{ principalId: string; token: string }> {
    const principalId = `prodval:${roleKey}:${randomUUID()}`.slice(0, 160);
    const now = new Date();
    await dataSource.getRepository(A2FinanceRoleAssignment).save({
      id: randomUUID(),
      assignmentReference: `prodval:${principalId}`,
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      initiatedScope: 'SUPER_ADMIN_SCOPE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60_000),
      effectiveTo: new Date(now.getTime() + 3_600_000),
      assignedBy: 'test-harness',
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    } as any);
    const session = await sessions.establish({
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
    return { principalId, token: session.accessToken };
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function counts(): Promise<{ approvals: number; products: number }> {
    const [a] = await dataSource.query<Array<{ cnt: string }>>(
      'SELECT count(*)::text AS cnt FROM privileged_action_approvals',
    );
    const [p] = await dataSource.query<Array<{ cnt: string }>>(
      'SELECT count(*)::text AS cnt FROM products',
    );
    return { approvals: Number(a!.cnt), products: Number(p!.cnt) };
  }

  async function storedApproval(id: string) {
    const rows = await dataSource.query<
      Array<{ status: string; action_type: string; policy: Record<string, any> }>
    >('SELECT status, action_type, policy FROM privileged_action_approvals WHERE id = $1', [id]);
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  async function seedLegacyApprovedProposal(params: {
    makerId: string;
    checkerId: string;
    payload: Record<string, unknown>;
    reason: string;
  }): Promise<string> {
    const def = governedAction('PRODUCT_MODIFY')!;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 3_600_000);
    const fingerprint = governedChangeFingerprint(
      def.action,
      def.resourceType,
      null,
      params.payload,
    );
    const saved = await dataSource.getRepository(PrivilegedActionApproval).save({
      actionType: def.action,
      resourceType: def.resourceType,
      resourceId: null,
      customerId: null,
      actionFingerprint: fingerprint,
      policy: {
        resourceType: def.resourceType,
        action: def.action,
        allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
        requiredRoles: def.initiatingRoles,
        requiredFunctions: def.initiatingFunctionCodes,
        minimumAssurance: def.minimumAssurance,
        customerAccess: 'NONE',
        requestDetails: sanitizeCommercialRequestDetails(def.action, params.payload),
        requestDetailsIdentityKeys: ['code'],
      },
      approvalScope: def.approvalScope,
      requiredAssurance: def.minimumAssurance,
      requesterPrincipalId: params.makerId,
      requesterSessionId: null,
      approvedBy: params.checkerId,
      approverSessionId: null,
      reason: params.reason,
      status: PrivilegedActionApprovalStatus.APPROVED,
      isEmergency: false,
      requestedAt: now,
      expiresAt,
      approvedAt: now,
      rejectedAt: null,
      cancelledAt: null,
      consumedAt: null,
    });
    return saved.id;
  }

  it('rejects reason-only and incomplete create requests with 400 and persists zero approvals or products', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const before = await counts();

    const reasonOnly = await request(app.getHttpServer())
      .post(PRODUCTS_PATH)
      .set(auth(maker.token))
      .send({ reason: 'SYN reason-only create must fail' })
      .expect(400);
    expect(reasonOnly.body.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(reasonOnly.body.message)).toBe(true);
    const joined = reasonOnly.body.message.join(' ');
    for (const field of [
      'code',
      'name',
      'domain',
      'currency',
      'productScope',
      'status',
      'configurationStatus',
    ]) {
      expect(joined).toContain(field);
    }

    const omittingEachRequired = [
      'code',
      'name',
      'domain',
      'currency',
      'productScope',
      'status',
      'configurationStatus',
      'reason',
    ].map((key) => {
      const copy: Record<string, unknown> = { ...VALID_CREATE };
      delete copy[key];
      return { case: `missing ${key}`, body: copy };
    });

    const invalidCases: Array<{ case: string; body: Record<string, unknown> }> = [
      ...omittingEachRequired,
      { case: 'blank code', body: { ...VALID_CREATE, code: '   ' } },
      { case: 'short code', body: { ...VALID_CREATE, code: 'AB' } },
      { case: 'bad code chars', body: { ...VALID_CREATE, code: 'BAD CODE!' } },
      { case: 'blank name', body: { ...VALID_CREATE, name: '   ' } },
      { case: 'oversized name', body: { ...VALID_CREATE, name: 'N'.repeat(161) } },
      { case: 'null domain', body: { ...VALID_CREATE, domain: null } },
      { case: 'invalid domain', body: { ...VALID_CREATE, domain: 'INVENTED' } },
      { case: 'short currency', body: { ...VALID_CREATE, currency: 'NG' } },
      { case: 'numeric currency', body: { ...VALID_CREATE, currency: 840 } },
      { case: 'invalid scope', body: { ...VALID_CREATE, productScope: 'V3' } },
      { case: 'invalid status', body: { ...VALID_CREATE, status: 'PENDING' } },
      { case: 'invalid configurationStatus', body: { ...VALID_CREATE, configurationStatus: 'X' } },
      { case: 'blank reason', body: { ...VALID_CREATE, reason: '   ' } },
      { case: 'oversized reason', body: { ...VALID_CREATE, reason: 'R'.repeat(501) } },
      { case: 'null enabled', body: { ...VALID_CREATE, enabled: null } },
      { case: 'string enabled', body: { ...VALID_CREATE, enabled: 'true' } },
      { case: 'oversized description', body: { ...VALID_CREATE, description: 'D'.repeat(501) } },
      { case: 'non-whitelisted field', body: { ...VALID_CREATE, feeBps: 50 } },
    ];

    for (const entry of invalidCases) {
      const res = await request(app.getHttpServer())
        .post(PRODUCTS_PATH)
        .set(auth(maker.token))
        .send(entry.body);
      expect({ case: entry.case, status: res.status }).toEqual({ case: entry.case, status: 400 });
    }

    expect(await counts()).toEqual(before);
  });

  it('rejects invalid supplied modify fields, immutable fields, and bad :code with 400 and persists zero approvals', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const before = await counts();
    const base = { reason: 'SYN modify validation check', version: 1 };

    const invalidUpdates: Array<{ case: string; code?: string; body: Record<string, unknown> }> = [
      { case: 'blank name', body: { ...base, name: '   ' } },
      { case: 'null name', body: { ...base, name: null } },
      { case: 'oversized name', body: { ...base, name: 'X'.repeat(161) } },
      { case: 'oversized description', body: { ...base, description: 'D'.repeat(501) } },
      { case: 'invalid domain', body: { ...base, domain: 'BOGUS' } },
      { case: 'null domain', body: { ...base, domain: null } },
      { case: 'invalid status', body: { ...base, status: 'ARCHIVED' } },
      { case: 'null status', body: { ...base, status: null } },
      { case: 'invalid configurationStatus', body: { ...base, configurationStatus: 'READY' } },
      { case: 'null configurationStatus', body: { ...base, configurationStatus: null } },
      { case: 'null enabled', body: { ...base, enabled: null } },
      { case: 'string enabled', body: { ...base, enabled: 'false' } },
      { case: 'missing version', body: { reason: base.reason, name: 'Renamed' } },
      { case: 'zero version', body: { ...base, version: 0, name: 'Renamed' } },
      { case: 'string version', body: { ...base, version: '1', name: 'Renamed' } },
      { case: 'float version', body: { ...base, version: 1.5, name: 'Renamed' } },
      { case: 'blank reason', body: { reason: '  ', version: 1, name: 'Renamed' } },
      { case: 'immutable code in body', body: { ...base, code: 'OTHER_CODE' } },
      { case: 'immutable currency in body', body: { ...base, currency: 'USD' } },
      { case: 'immutable productScope in body', body: { ...base, productScope: 'V2' } },
      { case: 'non-whitelisted field', body: { ...base, flatFeeMinor: '100' } },
      { case: 'invalid path code', code: 'BAD!', body: { ...base, name: 'Renamed' } },
    ];

    for (const entry of invalidUpdates) {
      const res = await request(app.getHttpServer())
        .patch(`${PRODUCTS_PATH}/${entry.code ?? 'WALLET_TRANSFER'}`)
        .set(auth(maker.token))
        .send(entry.body);
      expect({ case: entry.case, status: res.status }).toEqual({ case: entry.case, status: 400 });
    }

    expect(await counts()).toEqual(before);
    const unchanged = await productService.getProduct('WALLET_TRANSFER');
    expect(unchanged.version).toBe(1);
    expect(unchanged.name).toBe('Wallet Transfer');
  });

  it('preserves complete synthetic create, lowercase normalization, partial modify, version checks, and permissions', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const checker = await provisionRole('FINANCE_CONTROLLER');
    const auditor = await provisionRole('FINANCE_AUDITOR');
    const before = await counts();

    // Permissions remain enforced before any approval creation.
    await request(app.getHttpServer()).post(PRODUCTS_PATH).send(VALID_CREATE).expect(401);
    await request(app.getHttpServer())
      .post(PRODUCTS_PATH)
      .set(auth(auditor.token))
      .send(VALID_CREATE)
      .expect(403);
    expect(await counts()).toEqual(before);

    // Complete synthetic create with lowercase code/currency and omitted enabled (fail-closed false).
    const createBody = {
      ...VALID_CREATE,
      code: '  syn_val_complete_test  ',
      currency: 'ngn',
      description: undefined,
    };
    delete createBody.description;
    const createReq = await request(app.getHttpServer())
      .post(PRODUCTS_PATH)
      .set(auth(maker.token))
      .send(createBody)
      .expect(201);
    expect(createReq.body.status).toBe('REQUESTED');

    const storedCreate = await storedApproval(createReq.body.approvalId);
    expect(storedCreate.policy.requestDetails).toMatchObject({
      code: 'SYN_VAL_COMPLETE_TEST',
      name: 'Synthetic Complete Product',
      domain: 'CUSTOMER',
      currency: 'NGN',
      productScope: 'V1',
      status: 'DISABLED',
      configurationStatus: 'NOT_CONFIGURED',
      description: null,
    });
    expect(storedCreate.policy.requestDetails.enabled).toBeUndefined();
    expect((await counts()).products).toBe(before.products);

    // Self-approval remains blocked.
    await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${createReq.body.approvalId}/approve`)
      .set(auth(maker.token))
      .send({ comment: 'self-approve attempt' })
      .expect(403);

    // Independent approval and replay execute cleanly with fail-closed enabled: false.
    await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${createReq.body.approvalId}/approve`)
      .set(auth(checker.token))
      .send({ comment: 'independent approval for synthetic validation test' })
      .expect(201);
    const created = await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${createReq.body.approvalId}/execute-create`)
      .set(auth(checker.token))
      .send(storedCreate.policy.requestDetails)
      .expect(201);
    expect(created.body).toMatchObject({
      code: 'SYN_VAL_COMPLETE_TEST',
      currency: 'NGN',
      productScope: 'V1',
      status: 'DISABLED',
      enabled: false,
      configurationStatus: 'NOT_CONFIGURED',
      description: null,
      version: 1,
    });
    expect((await storedApproval(createReq.body.approvalId)).status).toBe('CONSUMED');

    // Valid partial modify updates only supplied fields and keeps untouched values.
    const modifyReq = await request(app.getHttpServer())
      .patch(`${PRODUCTS_PATH}/WALLET_TRANSFER`)
      .set(auth(maker.token))
      .send({
        reason: 'SYN valid partial modify check',
        name: 'Wallet Transfer Updated',
        description: null,
        version: 1,
      })
      .expect(200);
    const storedModify = await storedApproval(modifyReq.body.approvalId);
    await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${modifyReq.body.approvalId}/approve`)
      .set(auth(checker.token))
      .send({ comment: 'approve partial modify' })
      .expect(201);
    const modified = await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${modifyReq.body.approvalId}/execute-modify`)
      .set(auth(checker.token))
      .send(storedModify.policy.requestDetails)
      .expect(200);
    expect(modified.body).toMatchObject({
      code: 'WALLET_TRANSFER',
      name: 'Wallet Transfer Updated',
      description: null,
      domain: 'CUSTOMER',
      currency: 'NGN',
      productScope: 'V1',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'NOT_CONFIGURED',
      version: 2,
    });

    // Version check remains enforced (stale version 1 -> 409, approval remains APPROVED).
    const staleReq = await request(app.getHttpServer())
      .patch(`${PRODUCTS_PATH}/WALLET_TRANSFER`)
      .set(auth(maker.token))
      .send({
        reason: 'SYN stale version check',
        name: 'Should Not Apply',
        version: 1,
      })
      .expect(200);
    const storedStale = await storedApproval(staleReq.body.approvalId);
    await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${staleReq.body.approvalId}/approve`)
      .set(auth(checker.token))
      .send({ comment: 'approve stale version test' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${staleReq.body.approvalId}/execute-modify`)
      .set(auth(checker.token))
      .send(storedStale.policy.requestDetails)
      .expect(409);
    expect((await storedApproval(staleReq.body.approvalId)).status).toBe('APPROVED');
    expect((await productService.getProduct('WALLET_TRANSFER')).version).toBe(2);
  });

  it('refuses malformed legacy APPROVED payloads at both HTTP and service execution without applying defaults', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const checker = await provisionRole('FINANCE_CONTROLLER');
    const productsBefore = (await counts()).products;

    // Legacy 1: reason-only blank payload mirroring R8 baseline defect e41b9f74.
    const blankPayload = {
      code: '',
      name: '',
      description: null,
      domain: '',
      reason: 'SYN legacy blank payload (must not execute)',
    };
    const blankId = await seedLegacyApprovedProposal({
      makerId: maker.principalId,
      checkerId: checker.principalId,
      payload: blankPayload,
      reason: blankPayload.reason,
    });
    const blankReplay = await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${blankId}/execute-create`)
      .set(auth(checker.token))
      .send(blankPayload)
      .expect(400);
    expect(blankReplay.body.code).toBe('VALIDATION_ERROR');
    expect((await storedApproval(blankId)).status).toBe('APPROVED');

    // Legacy 2: payload missing currency/productScope/status/configurationStatus (previously defaulted).
    const legacyPayload = {
      code: 'LEGACY_NO_DEFAULTS',
      name: 'Legacy Incomplete Product',
      description: null,
      domain: 'CUSTOMER',
      reason: 'SYN legacy incomplete payload missing defaulted fields (must not execute)',
    };
    const legacyId = await seedLegacyApprovedProposal({
      makerId: maker.principalId,
      checkerId: checker.principalId,
      payload: legacyPayload,
      reason: legacyPayload.reason,
    });

    // 2a. Replaying the stored legacy payload directly fails HTTP DTO validation with 400.
    const replayIncomplete = await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${legacyId}/execute-create`)
      .set(auth(checker.token))
      .send(legacyPayload)
      .expect(400);
    expect(replayIncomplete.body.code).toBe('VALIDATION_ERROR');
    expect((await storedApproval(legacyId)).status).toBe('APPROVED');

    // 2b. Caller attempting to supply the old defaults fails fingerprint binding with 403.
    const replayWithDefaults = await request(app.getHttpServer())
      .post(`${PRODUCTS_PATH}/changes/${legacyId}/execute-create`)
      .set(auth(checker.token))
      .send({
        ...legacyPayload,
        currency: 'NGN',
        productScope: 'V1',
        status: 'ACTIVE',
        configurationStatus: 'NOT_CONFIGURED',
      })
      .expect(403);
    expect(replayWithDefaults.body.message).toMatch(/FINGERPRINT_MISMATCH/);
    expect((await storedApproval(legacyId)).status).toBe('APPROVED');

    // 2c. Direct governance/service execution bypassing HTTP DTOs also rejects with 400 and rolls
    // back approval consumption so neither defaults nor partial state are committed.
    const checkerPrincipal = {
      type: 'PRIVILEGED' as const,
      principalId: checker.principalId,
      audience: 'workforce-admin',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['privileged:approve', 'privileged:execute', 'product.view', 'product.modify'],
      assuranceLevel: 'MFA' as const,
      customerAccess: 'NONE' as const,
      agentAccess: 'NONE' as const,
      aggregatorAccess: 'NONE' as const,
    };
    await expect(
      governance.executeChange({
        principal: checkerPrincipal as any,
        action: 'PRODUCT_MODIFY',
        approvalId: legacyId,
        payload: legacyPayload,
        write: (_resourceId, manager) =>
          productService.createProduct(legacyPayload as any, checker.principalId, manager),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await storedApproval(legacyId)).status).toBe('APPROVED');

    // Confirm zero products were created by any legacy replay path.
    const [legacyRows] = await dataSource.query<Array<{ cnt: string }>>(
      "SELECT count(*)::text AS cnt FROM products WHERE code = 'LEGACY_NO_DEFAULTS'",
    );
    expect(Number(legacyRows!.cnt)).toBe(0);
    expect((await counts()).products).toBe(productsBefore);
  });
});
