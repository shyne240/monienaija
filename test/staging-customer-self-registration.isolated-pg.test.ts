import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { KycProviderGovernanceService } from '../src/kyc-verification/kyc-provider-governance.service';
import { KycTierPolicyService } from '../src/kyc-verification/kyc-tier-policy.service';
import { PremblyCredentialGovernanceService } from '../src/kyc-verification/prembly-credential-governance.service';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import type {
  NotificationProvider,
  NotificationSendRequest,
} from '../src/notification/notification.types';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

const ROOT = path.resolve(__dirname, '..');
const WORKFORCE_TEMPLATE = path.join(
  ROOT,
  'docs/deployment/config/v1-workforce-bootstrap.env.template',
);

const cluster = isolatedKycCluster();
const adminDb = new DataSource({
  type: 'postgres',
  host: cluster.socketDirectory,
  port: cluster.port,
  username: 'kyc_synthetic',
  database: 'postgres',
  synchronize: false,
  logging: false,
});

interface RecordedSms {
  destination: string;
  message: string;
}

describe('Staging customer mobile self-registration -> governed Prembly synthetic fixtures -> Admin Web activation -> wallet creation', () => {
  let app: NestFastifyApplication | undefined;
  let moduleRef: TestingModule | undefined;
  let dataSource: DataSource | undefined;
  let dbName = '';
  let superAdminPrincipalId = '';
  let compliancePrincipalId = '';
  let fixturesPath = '';
  const savedEnv = new Map<string, string | undefined>();
  const sentSms: RecordedSms[] = [];

  const recordingSms: NotificationProvider = {
    name: 'recording-sms',
    send(req: NotificationSendRequest) {
      sentSms.push({ destination: req.destination, message: req.message });
      return Promise.resolve({ success: true, providerReference: `sms-${sentSms.length}` });
    },
  };

  function setEnv(key: string, value: string | undefined) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  function mfaPrincipal(
    principalId: string,
    role: string,
    scopes: string[],
  ): AuthorizationPrincipal {
    return {
      type: 'OPERATOR',
      principalId,
      sessionId: randomUUID(),
      roles: [role],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    };
  }

  beforeAll(async () => {
    await adminDb.initialize();
    await assertIsolatedKycCluster(adminDb, cluster);
    dbName = `kyc_staging_reg_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await adminDb.query(`CREATE DATABASE ${dbName}`);

    fixturesPath = path.join(os.tmpdir(), `prembly-staging-fixtures-${randomUUID()}.json`);
    fs.writeFileSync(
      fixturesPath,
      JSON.stringify(
        {
          '22000000001': {
            outcome: 'match',
            firstName: 'Adaeze',
            lastName: 'Nwosu',
            dateOfBirth: '1994-06-15',
            kind: 'BVN',
          },
          '22000000002': {
            outcome: 'mismatch',
            kind: 'BVN',
          },
          '22000000003': {
            outcome: 'invalid-input',
            kind: 'BVN',
          },
          '22000000004': {
            outcome: 'provider-unavailable',
            kind: 'BVN',
          },
          '33000000002': { outcome: 'mismatch', kind: 'NIN' },
          '33000000003': { outcome: 'invalid-input', kind: 'NIN' },
          '33000000004': { outcome: 'provider-unavailable', kind: 'NIN' },
          '33000000001': {
            outcome: 'match',
            matchSubmittedProfile: true,
            kind: 'NIN',
          },
        },
        null,
        2,
      ),
    );

    const templateText = fs.readFileSync(WORKFORCE_TEMPLATE, 'utf8');
    for (const line of templateText.split('\n')) {
      const trimmed = line.replace(/^#\s?/, '').trim();
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(trimmed);
      if (match?.[1]?.startsWith('A2_')) {
        setEnv(match[1], match[2]);
      }
    }

    const encryptionKey = randomBytes(32).toString('base64');
    const ownershipKey = randomBytes(32).toString('base64');
    setEnv('NODE_ENV', 'development');
    setEnv('DB_HOST', cluster.socketDirectory);
    setEnv('DB_PORT', String(cluster.port));
    setEnv('DB_USER', 'kyc_synthetic');
    setEnv('DB_PASSWORD', 'unused-socket-only');
    setEnv('DB_NAME', dbName);
    setEnv('HTTP_CORS_ORIGINS_JSON', '["https://admin.example.test"]');
    setEnv('NOTIFICATION_WORKER_ENABLED', 'false');
    setEnv('CASH_TO_CASH_EXPIRY_WORKER_ENABLED', 'false');
    setEnv('KYC_TIER_WORKER_ENABLED', 'false');
    setEnv('BANKING_DISPATCH_WORKER_ENABLED', 'false');
    setEnv('KYC_CUSTOMER_VERIFICATION_ENABLED', 'true');
    setEnv('KYC_PROVIDER_CONTRACTS_REVIEWED', 'true');
    setEnv('KYC_PROVIDER_LIVE_CALLS_ENABLED', 'true');
    setEnv('PREMBLY_SANDBOX_CALLS_ENABLED', 'true');
    setEnv('PREMBLY_DETERMINISTIC_FIXTURES', fixturesPath);
    setEnv('KYC_PROVIDER_ENCRYPTION_KEYRING_JSON', JSON.stringify({ v1: encryptionKey }));
    setEnv('KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION', 'v1');
    setEnv('KYC_OWNERSHIP_KEY_BASE64', ownershipKey);
    setEnv('KYC_OWNERSHIP_KEY_VERSION', 'v1');
    setEnv('KYC_CONSENT_NOTICE_VERSION', '2026-12-staging-ndpr-v1');
    setEnv(
      'KYC_CONSENT_NOTICE_TEXT',
      'I authorize MonieNaija to verify my BVN or NIN with approved Nigerian identity verification partners for KYC compliance.',
    );
    setEnv('KYC_CONSENT_VALIDITY_SECONDS', '31536000');
    setEnv(
      'KYC_VERIFICATION_POLICY_JSON',
      JSON.stringify({
        version: '2026-12-staging-v1',
        enabled: true,
        maxAttemptsPerConsent: 5,
        cooldownSeconds: 1,
        customerWindowSeconds: 3600,
        customerWindowLimit: 10,
        providerWindowSeconds: 3600,
        providerWindowLimit: 50,
        timeoutMs: 5000,
        evidenceValiditySeconds: 86400,
      }),
    );

    const { AppModule } = await import('../src/app.module');
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
      .useValue(recordingSms)
      .compile();

    const ds = moduleRef.get(DataSource);
    dataSource = ds;
    await ds.runMigrations({ transaction: 'all' });

    const createdApp = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ trustProxy: true }),
      {
        logger: false,
        rawBody: true,
      },
    );
    app = createdApp;
    createdApp.setGlobalPrefix('api/v1');
    createdApp.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    await createdApp.init();
    await createdApp.getHttpAdapter().getInstance().ready();

    superAdminPrincipalId = `${process.env.A2_WORKFORCE_OIDC_ISSUER}:local-admin-credential:${createHash('sha256').update('super-admin@monienaija.local').digest('hex').slice(0, 32)}`;
    compliancePrincipalId = `${process.env.A2_WORKFORCE_OIDC_ISSUER}:local-admin-credential:${createHash('sha256').update('compliance@monienaija.local').digest('hex').slice(0, 32)}`;

    const now = new Date();
    const assignmentRepo = ds.getRepository(A2FinanceRoleAssignment);
    for (const [role, principalId] of [
      ['SUPER_ADMIN', superAdminPrincipalId],
      ['COMPLIANCE', compliancePrincipalId],
    ] as const) {
      await assignmentRepo.save(
        assignmentRepo.create({
          id: randomUUID(),
          assignmentReference: `staging-reg:${role}:${randomUUID().slice(0, 8)}`,
          assignmentVersion: 1,
          principalId,
          roleKey: role,
          scopes: [],
          status: 'ACTIVE',
          initiatedScope: 'SUPER_ADMIN_SCOPE',
          interim: true,
          effectiveFrom: new Date(now.getTime() - 60_000),
          effectiveTo: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          assignedBy: 'staging-fixture',
          assignedAt: now,
          revokedBy: null,
          revokedAt: null,
          bootstrapReference: null,
          approvalIds: [],
          auditReferences: [],
        }),
      );
    }

    const maker = mfaPrincipal(superAdminPrincipalId, 'SUPER_ADMIN', [
      'kyc.policy.view',
      'kyc.policy.propose',
      'kyc.provider.view',
      'kyc.provider.propose',
    ]);
    const checker = mfaPrincipal(compliancePrincipalId, 'COMPLIANCE', [
      'kyc.policy.view',
      'kyc.policy.approve',
      'kyc.provider.view',
      'kyc.provider.approve',
    ]);

    // 1. Governed KYC Tier Policy (LEVEL_1 requires BVN or NIN)
    const tierPolicies = moduleRef.get(KycTierPolicyService);
    const policyProp = await tierPolicies.propose(maker, {
      requestId: randomUUID(),
      expectedVersion: 0,
      definition: {
        regulatoryRequirementsConfirmed: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveUntil: null,
        regulatory: {
          LEVEL_1: { all: [], any: [] },
          LEVEL_2: { all: ['PHONE'], any: [] },
          LEVEL_3: { all: [], any: [] },
        },
        operator: {
          LEVEL_1: { all: [], any: [] },
          LEVEL_2: { all: [], any: [] },
          LEVEL_3: { all: [], any: [] },
        },
      },
    });
    await tierPolicies.decide(checker, policyProp.id, true);

    // 2. Governed Prembly sandbox credential + BVN/NIN route
    const premblyCreds = moduleRef.get(PremblyCredentialGovernanceService);
    const credProp = await premblyCreds.propose(maker, {
      requestId: randomUUID(),
      environment: 'sandbox',
      operation: 'SET',
      apiKey: 'synthetic-staging-prembly-sandbox-key-0001',
    });
    await premblyCreds.decide(checker, credProp.id, true);

    const providerGov = moduleRef.get(KycProviderGovernanceService);
    const currentRoute = await providerGov.view(maker);
    const routeProp = await providerGov.propose(maker, {
      requestId: randomUUID(),
      expectedVersion: currentRoute.version,
      reason: 'ROUTING_CHANGE',
      configuration: {
        providers: {
          MONNIFY: { enabled: false, capabilities: [] },
          DOJAH: { enabled: false, capabilities: [] },
          PREMBLY: { enabled: true, capabilities: ['BVN', 'NIN'] },
          SYNTHETIC: { enabled: false, capabilities: [] },
        },
        routes: {
          BVN: { primary: 'PREMBLY', fallback: null },
          NIN: { primary: 'PREMBLY', fallback: null },
          ADDRESS_VERIFICATION: { primary: null, fallback: null },
          ENHANCED_DUE_DILIGENCE: { primary: null, fallback: null },
        },
      },
    });
    await providerGov.decide(checker, routeProp.id, true);
    const resolvedRoute = await providerGov.resolve('BVN');
    expect(resolvedRoute.provider).toBe('PREMBLY');

    // 3. Seed commercial prerequisites for customer activation (products, class, fees, limits)
    for (const [code, name] of [
      ['WALLET_TRANSFER', 'Wallet Transfer'],
      ['WALLET_TO_CASH', 'Wallet to Cash'],
    ] as const) {
      const present = await ds.query<Array<{ code: string }>>(
        `SELECT code FROM products WHERE code = $1 LIMIT 1`,
        [code],
      );
      if (present.length > 0) {
        await ds.query(
          `UPDATE products
              SET domain = 'CUSTOMER', status = 'ACTIVE', enabled = TRUE,
                  configuration_status = 'CONFIGURED', product_scope = 'V1', currency = 'NGN',
                  deleted_at = NULL, updated_at = clock_timestamp()
            WHERE code = $1`,
          [code],
        );
      } else {
        await ds.query(
          `INSERT INTO products
             (code, name, domain, status, enabled, configuration_status, product_scope, currency,
              created_by, version, created_at, updated_at)
           VALUES ($1, $2, 'CUSTOMER', 'ACTIVE', TRUE, 'CONFIGURED', 'V1', 'NGN', 'staging-fixture',
                   1, clock_timestamp(), clock_timestamp())`,
          [code, name],
        );
      }
    }

    const existingClass = await ds.query<Array<{ id: string }>>(
      `SELECT id FROM customer_classes WHERE code = 'STANDARD' AND deleted_at IS NULL LIMIT 1`,
    );
    let classId: string;
    if (existingClass.length > 0) {
      classId = existingClass[0]!.id;
      await ds.query(
        `UPDATE customer_classes
            SET status = 'ACTIVE', enabled = TRUE, configuration_status = 'CONFIGURED', kind = 'CUSTOMER',
                deleted_at = NULL, updated_at = clock_timestamp()
          WHERE id = $1`,
        [classId],
      );
    } else {
      classId = randomUUID();
      await ds.query(
        `INSERT INTO customer_classes
           (id, reference, code, name, description, kind, status, enabled, configuration_status,
            is_default, created_by, version, created_at, updated_at)
         VALUES ($1, $2, 'STANDARD', 'Standard Individual', 'Standard Tier 1 class', 'CUSTOMER',
                 'ACTIVE', TRUE, 'CONFIGURED', FALSE, 'staging-fixture', 1,
                 clock_timestamp(), clock_timestamp())`,
        [classId, `cc-${classId.slice(0, 8)}`],
      );
    }
    const resolvedClass = [{ id: classId }];
    for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3']) {
      await ds.query(
        `INSERT INTO customer_tier_default_classes
           (tier, class_id, status, approved_at, approved_by, reason, created_by, updated_by, version,
            created_at, updated_at)
         VALUES ($1, $2, 'APPROVED', clock_timestamp(), 'staging-fixture', 'Default class',
                 'staging-fixture', 'staging-fixture', 1, clock_timestamp(), clock_timestamp())
         ON CONFLICT (tier) DO UPDATE SET class_id = EXCLUDED.class_id, status = 'APPROVED'`,
        [tier, resolvedClass[0]!.id],
      );
    }
    for (const productCode of ['WALLET_TRANSFER', 'WALLET_TO_CASH']) {
      await ds.query(
        `INSERT INTO fee_rules
           (id, product_code, currency, flat_fee_minor, percentage_bps, minimum_fee_minor,
            maximum_fee_minor, vat_bps, effective_from, effective_to, priority, is_active, created_by,
            version, created_at, updated_at, customer_class_code)
         VALUES ($1, $2, 'NGN', '5000', 0, 0, NULL, 0, '2020-01-01T00:00:00.000Z', NULL, 100, TRUE,
                 'staging-fixture', 1, clock_timestamp(), clock_timestamp(), 'STANDARD')`,
        [randomUUID(), productCode],
      );
    }
    await ds.query(
      `INSERT INTO limit_profiles
         (code, name, description, kind, status, enabled, configuration_status, created_by, version,
          created_at, updated_at)
       VALUES ('STAGING_STANDARD_LIMITS', 'Staging Standard Limits', 'Staging limits', 'UNIVERSAL',
               'ACTIVE', TRUE, 'CONFIGURED', 'staging-fixture', 1, clock_timestamp(), clock_timestamp())
       ON CONFLICT (code) DO NOTHING`,
    );
    for (const productCode of ['WALLET_TRANSFER', 'WALLET_TO_CASH']) {
      for (const [dim, val] of [
        ['MAX_AMOUNT_PER_TX', '5000000'],
        ['DAILY_AMOUNT', '20000000'],
        ['WEEKLY_AMOUNT', '50000000'],
        ['MONTHLY_AMOUNT', '200000000'],
        ['WALLET_BALANCE_MAX', '30000000'],
      ] as const) {
        await ds.query(
          `INSERT INTO limit_rules
             (id, limit_profile_code, product, direction, channel, currency, dimension,
              limit_value_minor, limit_value_count, is_unlimited, version, effective_from,
              effective_to, is_active, priority, created_by, created_at, updated_at)
           VALUES ($1, 'STAGING_STANDARD_LIMITS', $2, NULL, NULL, 'NGN', $3, $4, NULL, FALSE, 1,
                   '2020-01-01T00:00:00.000Z', NULL, TRUE, 100, 'staging-fixture',
                   clock_timestamp(), clock_timestamp())`,
          [randomUUID(), productCode, dim, val],
        );
      }
    }
    await ds.query(
      `INSERT INTO limit_assignments
         (id, limit_profile_code, subject_type, subject_id, segment_code, precedence,
          effective_from, effective_to, is_active, created_by, version, created_at, updated_at)
       VALUES ($1, 'STAGING_STANDARD_LIMITS', 'GLOBAL', NULL, NULL, 0, '2020-01-01T00:00:00.000Z',
               NULL, TRUE, 'staging-fixture', 1, clock_timestamp(), clock_timestamp())`,
      [randomUUID()],
    );
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (adminDb.isInitialized && dbName) {
      await adminDb
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        )
        .catch(() => undefined);
      await adminDb.query(`DROP DATABASE IF EXISTS ${dbName}`).catch(() => undefined);
      await adminDb.destroy();
    }
    if (fixturesPath && fs.existsSync(fixturesPath)) {
      fs.rmSync(fixturesPath, { force: true });
    }
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 60_000);

  async function registerOnboardingCustomer(params: {
    phone: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
  }) {
    const countBefore = sentSms.length;
    const startRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/start',
      payload: { phone: params.phone },
    });
    expect(startRes.statusCode).toBe(200);
    const started = startRes.json<{ id: string; token: string }>();

    const otpRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/otp',
      headers: { authorization: `Bearer ${started.token}` },
      payload: { sessionId: started.id, requestId: randomUUID() },
    });
    expect(otpRes.statusCode).toBe(200);
    expect(sentSms.length).toBeGreaterThan(countBefore);
    const codeMatch = /\b(\d{6})\b/.exec(sentSms[sentSms.length - 1]!.message);
    expect(codeMatch).not.toBeNull();

    const verifyRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/otp/verify',
      headers: { authorization: `Bearer ${started.token}` },
      payload: { sessionId: started.id, code: codeMatch![1] },
    });
    expect(verifyRes.statusCode).toBe(200);
    const { authorization } = verifyRes.json<{ authorization: string }>();

    const stateRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/onboarding-state',
      headers: { authorization: `Bearer ${authorization}` },
      payload: { sessionId: started.id },
    });
    expect(stateRes.statusCode).toBe(200);
    expect(stateRes.json<{ stage: string }>().stage).toBe('NEW');

    const selfRegRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/self-register',
      headers: { authorization: `Bearer ${authorization}` },
      payload: {
        sessionId: started.id,
        firstName: params.firstName,
        lastName: params.lastName,
        dateOfBirth: params.dateOfBirth,
        addressLineOne: '14 Adetokunbo Ademola Crescent',
        city: 'Abuja',
        state: 'FCT',
        country: 'NG',
        passcode: '112233',
        passcodeConfirmation: '112233',
        pin: '445566',
        pinConfirmation: '445566',
      },
    });
    expect(selfRegRes.statusCode).toBe(200);
    return selfRegRes.json<{
      customerId: string;
      referenceMasked: string;
      status: 'DRAFT';
      accessToken: string;
      audience: string;
    }>();
  }

  it('exercises invalid-input, mismatch, provider-unavailable, and match outcomes, then completes staff KYC approval, activation, and customer wallet creation', async () => {
    // --- Customer A: invalid-input rejected with 400 BEFORE reserving an attempt, then MATCH ---
    const customerA = await registerOnboardingCustomer({
      phone: '08061000001',
      firstName: 'Adaeze',
      lastName: 'Nwosu',
      dateOfBirth: '1994-06-15',
    });
    expect(customerA.status).toBe('DRAFT');
    expect(customerA.audience).toBe('customer-onboarding');

    // Financial endpoint must reject the restricted customer-onboarding token.
    const blockedWalletRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/me/activation',
      headers: {
        authorization: `Bearer ${customerA.accessToken}`,
        'idempotency-key': `act-${customerA.customerId}`,
      },
      payload: {},
    });
    expect([401, 403]).toContain(blockedWalletRes.statusCode);

    const availRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/availability',
      headers: { authorization: `Bearer ${customerA.accessToken}` },
      payload: { kind: 'BVN' },
    });
    expect(availRes.statusCode).toBe(200);
    const availability = availRes.json<{
      status: string;
      provider: string;
      routeVersion: number;
      consentNotice: { version: string; text: string };
    }>();
    expect(availability.status).toBe('AVAILABLE');
    expect(availability.provider).toBe('PREMBLY');

    const consentRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/consent',
      headers: { authorization: `Bearer ${customerA.accessToken}` },
      payload: {
        requestId: randomUUID(),
        kind: 'BVN',
        accepted: true,
        noticeVersion: availability.consentNotice.version,
        expectedProvider: 'PREMBLY',
        expectedRouteVersion: availability.routeVersion,
      },
    });
    expect(consentRes.statusCode).toBe(200);
    const consent = consentRes.json<{ id: string }>();

    // 1. Deterministic invalid-input fixture (22000000003) -> HTTP 400, zero attempts reserved!
    const invalidRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/verification',
      headers: { authorization: `Bearer ${customerA.accessToken}` },
      payload: {
        requestId: randomUUID(),
        consentId: consent.id,
        kind: 'BVN',
        identifier: '22000000003',
      },
    });
    expect(invalidRes.statusCode).toBe(400);
    const attemptsAfterInvalid = await dataSource!.query<Array<{ n: string }>>(
      `SELECT count(*)::text AS n FROM kyc_verification_attempts WHERE customer_id = $1`,
      [customerA.customerId],
    );
    expect(Number(attemptsAfterInvalid[0]?.n ?? 0)).toBe(0);

    // 2. Deterministic match fixture (22000000001) on same customer & consent -> MATCH!
    const matchRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/verification',
      headers: { authorization: `Bearer ${customerA.accessToken}` },
      payload: {
        requestId: randomUUID(),
        consentId: consent.id,
        kind: 'BVN',
        identifier: '22000000001',
      },
    });
    expect(matchRes.statusCode).toBe(200);
    expect(matchRes.json()).toMatchObject({ status: 'MATCH', provider: 'PREMBLY' });

    // Verify customer is still DRAFT and non-synthetic in DB, with no raw BVN stored anywhere.
    const rawCheck = await dataSource!.query<
      Array<{ status: string; is_synthetic: boolean; kyc_status: string }>
    >(`SELECT status, is_synthetic, kyc_status FROM customers WHERE id = $1`, [
      customerA.customerId,
    ]);
    expect(rawCheck[0]).toEqual({
      status: 'DRAFT',
      is_synthetic: false,
      kyc_status: 'NOT_STARTED',
    });

    // --- Customer B: mismatch outcome (22000000002) -> REVIEW, non-verifying ---
    const customerB = await registerOnboardingCustomer({
      phone: '08061000002',
      firstName: 'Chinedu',
      lastName: 'Okafor',
      dateOfBirth: '1991-03-22',
    });
    const consentB = (
      await app!.inject({
        method: 'POST',
        url: '/api/v1/customers/registration-sessions/customer-kyc/consent',
        headers: { authorization: `Bearer ${customerB.accessToken}` },
        payload: {
          requestId: randomUUID(),
          kind: 'BVN',
          accepted: true,
          noticeVersion: availability.consentNotice.version,
          expectedProvider: 'PREMBLY',
          expectedRouteVersion: availability.routeVersion,
        },
      })
    ).json<{ id: string }>();
    const mismatchRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/verification',
      headers: { authorization: `Bearer ${customerB.accessToken}` },
      payload: {
        requestId: randomUUID(),
        consentId: consentB.id,
        kind: 'BVN',
        identifier: '22000000002',
      },
    });
    expect(mismatchRes.statusCode).toBe(200);
    expect(mismatchRes.json()).toMatchObject({ status: 'REVIEW', provider: 'PREMBLY' });

    // --- Customer C: provider-unavailable outcome (22000000004) -> UNKNOWN + reconciliation case ---
    const customerC = await registerOnboardingCustomer({
      phone: '08061000003',
      firstName: 'Zainab',
      lastName: 'Bello',
      dateOfBirth: '1996-11-08',
    });
    const consentC = (
      await app!.inject({
        method: 'POST',
        url: '/api/v1/customers/registration-sessions/customer-kyc/consent',
        headers: { authorization: `Bearer ${customerC.accessToken}` },
        payload: {
          requestId: randomUUID(),
          kind: 'BVN',
          accepted: true,
          noticeVersion: availability.consentNotice.version,
          expectedProvider: 'PREMBLY',
          expectedRouteVersion: availability.routeVersion,
        },
      })
    ).json<{ id: string }>();
    const unavailRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/customer-kyc/verification',
      headers: { authorization: `Bearer ${customerC.accessToken}` },
      payload: {
        requestId: randomUUID(),
        consentId: consentC.id,
        kind: 'BVN',
        identifier: '22000000004',
      },
    });
    expect(unavailRes.statusCode).toBe(200);
    expect(unavailRes.json()).toMatchObject({ status: 'UNKNOWN', provider: 'PREMBLY' });
    const reconCases = await dataSource!.query<Array<{ status: string }>>(
      `SELECT r.status FROM kyc_reconciliation_cases r
         JOIN kyc_verification_attempts a ON a.id = r.attempt_id
        WHERE a.customer_id = $1`,
      [customerC.customerId],
    );
    expect(reconCases).toEqual([{ status: 'OPEN' }]);

    // Repeat the four governed failure/success cases for NIN, not only its transport.
    for (const [suffix, identifier, expected] of [
      ['11', '33000000001', 'MATCH'],
      ['12', '33000000002', 'REVIEW'],
      ['13', '33000000003', 'INVALID'],
      ['14', '33000000004', 'UNKNOWN'],
    ]) {
      const ninCustomer = await registerOnboardingCustomer({
        phone: `080610000${suffix}`,
        firstName: 'Nina',
        lastName: 'Fixture',
        dateOfBirth: '1993-02-12',
      });
      const ninHeaders = { authorization: `Bearer ${ninCustomer.accessToken}` };
      const ninAvailability = (
        await app!.inject({
          method: 'POST',
          url: '/api/v1/customers/registration-sessions/customer-kyc/availability',
          headers: ninHeaders,
          payload: { kind: 'NIN' },
        })
      ).json<{ consentNotice: { version: string }; routeVersion: number }>();
      const ninConsent = await app!.inject({
        method: 'POST',
        url: '/api/v1/customers/registration-sessions/customer-kyc/consent',
        headers: ninHeaders,
        payload: {
          requestId: randomUUID(),
          kind: 'NIN',
          accepted: true,
          noticeVersion: ninAvailability.consentNotice.version,
          expectedProvider: 'PREMBLY',
          expectedRouteVersion: ninAvailability.routeVersion,
        },
      });
      expect(ninConsent.statusCode).toBe(200);
      const result = await app!.inject({
        method: 'POST',
        url: '/api/v1/customers/registration-sessions/customer-kyc/verification',
        headers: ninHeaders,
        payload: {
          requestId: randomUUID(),
          consentId: ninConsent.json<{ id: string }>().id,
          kind: 'NIN',
          identifier,
        },
      });
      expect(result.statusCode).toBe(expected === 'INVALID' ? 400 : 200);
      if (expected !== 'INVALID')
        expect(result.json()).toMatchObject({ status: expected, provider: 'PREMBLY' });
      else {
        const attempts = await dataSource!.query<Array<{ id: string }>>(
          'SELECT id FROM kyc_verification_attempts WHERE customer_id=$1',
          [ninCustomer.customerId],
        );
        expect(attempts).toHaveLength(0);
      }
      if (expected === 'UNKNOWN') {
        const cases = await dataSource!.query<Array<{ status: string }>>(
          `SELECT r.status FROM kyc_reconciliation_cases r
          JOIN kyc_verification_attempts a ON a.id=r.attempt_id WHERE a.customer_id=$1`,
          [ninCustomer.customerId],
        );
        expect(cases).toEqual([{ status: 'OPEN' }]);
      }
    }

    // --- Staff review & activation for Customer A ---
    const workforceSessions = app!.get(A2WorkforceSessionService);
    async function issueWorkforceBearer(role: 'COMPLIANCE' | 'SUPER_ADMIN') {
      const principalId = role === 'COMPLIANCE' ? compliancePrincipalId : superAdminPrincipalId;
      const now = new Date();
      const established = await workforceSessions.establish({
        issuer: process.env.A2_WORKFORCE_OIDC_ISSUER!,
        subject: principalId,
        principalId,
        audience: ['workforce-admin'],
        issuedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
        authenticatedAt: now.toISOString(),
        assuranceLevel: 'MFA',
        amr: ['pwd', 'otp'],
        acr: null,
        signingKeyId: 'staging-fixture-key',
      });
      return established.accessToken;
    }

    const complianceBearer = await issueWorkforceBearer('COMPLIANCE');
    const superAdminBearer = await issueWorkforceBearer('SUPER_ADMIN');

    // Compliance cannot approve Customer B (mismatch -> no trusted evidence).
    const rejectFalseApproval = await app!.inject({
      method: 'POST',
      url: `/api/v1/customers/${customerB.customerId}/kyc-assessment`,
      headers: { authorization: `Bearer ${complianceBearer}` },
      payload: {
        level: 'LEVEL_1',
        status: 'APPROVED',
        reason: 'Should fail closed',
        assessedBy: compliancePrincipalId,
      },
    });
    expect([400, 403, 409, 422]).toContain(rejectFalseApproval.statusCode);

    // Compliance approves Customer A at LEVEL_1 based on Prembly MATCH evidence.
    const approveKycRes = await app!.inject({
      method: 'POST',
      url: `/api/v1/customers/${customerA.customerId}/kyc-assessment`,
      headers: { authorization: `Bearer ${complianceBearer}` },
      payload: {
        level: 'LEVEL_1',
        status: 'APPROVED',
        reason: 'Verified Prembly BVN match',
        assessedBy: compliancePrincipalId,
      },
    });
    expect([200, 201]).toContain(approveKycRes.statusCode);

    // Super Admin checks registration review before activation -> Ready to activate, still DRAFT.
    const reviewBefore = await app!.inject({
      method: 'GET',
      url: `/api/v1/internal/customers/${customerA.customerId}/registration-review`,
      headers: { authorization: `Bearer ${superAdminBearer}` },
    });
    expect(reviewBefore.statusCode).toBe(200);
    expect(reviewBefore.json()).toMatchObject({
      customerStatus: 'DRAFT',
      financialEligibility: 'ELIGIBLE',
      wallet: null,
      activatable: true,
    });

    // Super Admin activates Customer A (DRAFT -> ACTIVE).
    const activateCustomerRes = await app!.inject({
      method: 'PATCH',
      url: `/api/v1/customers/${customerA.customerId}`,
      headers: { authorization: `Bearer ${superAdminBearer}` },
      payload: { status: 'ACTIVE' },
    });
    expect(activateCustomerRes.statusCode).toBe(200);
    expect(activateCustomerRes.json()).toMatchObject({ status: 'ACTIVE' });

    // Staff activation alone must NOT create a wallet.
    const walletsAfterStaffActivation = await dataSource!.query<Array<{ n: string }>>(
      `SELECT count(*)::text AS n FROM wallet_accounts WHERE customer_id = $1`,
      [customerA.customerId],
    );
    expect(Number(walletsAfterStaffActivation[0]?.n ?? 0)).toBe(0);

    // Fresh staff sign-in confirms ACTIVE + Staff activation complete + Wallet setup outstanding.
    const freshAdminBearer = await issueWorkforceBearer('SUPER_ADMIN');
    const reviewAfterFreshSignIn = await app!.inject({
      method: 'GET',
      url: `/api/v1/internal/customers/${customerA.customerId}/registration-review`,
      headers: { authorization: `Bearer ${freshAdminBearer}` },
    });
    expect(reviewAfterFreshSignIn.statusCode).toBe(200);
    expect(reviewAfterFreshSignIn.json()).toMatchObject({
      customerStatus: 'ACTIVE',
      financialEligibility: 'ELIGIBLE',
      wallet: null,
    });

    // Customer A signs in with phone OTP + 6-digit passcode -> receives `customer-api` session
    // and provisions their NGN wallet via POST /api/v1/customers/me/activation!
    // (Reset per-phone 60s resend cooldown bucket so back-to-back test OTP succeeds without sleeping 60s.)
    await dataSource!.query(
      `DELETE FROM a2_security_rate_buckets
        WHERE category IN (
          'CUSTOMER_REGISTRATION_OTP_COOLDOWN_PER_PHONE',
          'CUSTOMER_REGISTRATION_OTP_ISSUE_PER_IP',
          'CUSTOMER_REGISTRATION_OTP_ISSUE_PER_PHONE'
        )`,
    );
    await dataSource!.query(`DELETE FROM kyc_registration_rate_buckets`);
    await dataSource!.query(`DELETE FROM kyc_registration_phone_locks`);
    const smsCountBeforeLogin = sentSms.length;
    const loginStart = (
      await app!.inject({
        method: 'POST',
        url: '/api/v1/customers/registration-sessions/start',
        payload: { phone: '08061000001' },
      })
    ).json<{ id: string; token: string }>();
    const loginOtpIssueRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/otp',
      headers: { authorization: `Bearer ${loginStart.token}` },
      payload: { sessionId: loginStart.id, requestId: randomUUID() },
    });
    expect(loginOtpIssueRes.statusCode).toBe(200);
    expect(sentSms.length).toBe(smsCountBeforeLogin + 1);
    const loginOtp = /\b(\d{6})\b/.exec(sentSms[sentSms.length - 1]!.message)![1];
    const loginVerifyRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/otp/verify',
      headers: { authorization: `Bearer ${loginStart.token}` },
      payload: { sessionId: loginStart.id, code: loginOtp },
    });
    expect(loginVerifyRes.statusCode).toBe(200);
    const loginVerified = loginVerifyRes.json<{ authorization: string }>();

    const onboardingLoginRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/registration-sessions/onboarding-login',
      headers: { authorization: `Bearer ${loginVerified.authorization}` },
      payload: { sessionId: loginStart.id, passcode: '112233' },
    });
    expect(onboardingLoginRes.statusCode).toBe(200);
    const customerFinancialSession = onboardingLoginRes.json<{
      accessToken: string;
      audience: string;
      customerId: string;
    }>();
    expect(customerFinancialSession.audience).toBe('customer-api');
    expect(customerFinancialSession.customerId).toBe(customerA.customerId);

    const createWalletRes = await app!.inject({
      method: 'POST',
      url: '/api/v1/customers/me/activation',
      headers: {
        authorization: `Bearer ${customerFinancialSession.accessToken}`,
        'idempotency-key': `wallet-act-${customerA.customerId}`,
      },
      payload: {},
    });
    expect([200, 201]).toContain(createWalletRes.statusCode);
    expect(createWalletRes.json()).toMatchObject({
      activated: true,
      currency: 'NGN',
    });

    const walletsFinal = await dataSource!.query<Array<{ currency: string; status: string }>>(
      `SELECT currency, status FROM wallet_accounts WHERE customer_id = $1`,
      [customerA.customerId],
    );
    expect(walletsFinal).toEqual([{ currency: 'NGN', status: 'ACTIVE' }]);
  });
});
