/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */
/**
 * Real-PostgreSQL, real-HTTP authorization proof for the customer risk-profile read boundary.
 * The fixture and workforce sessions are synthetic and live only in this suite's disposable DB.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { CustomerRiskLevel } from '../src/customer-risk-profile/customer-risk-profile.enums';
import { CustomerRiskProfileService } from '../src/customer-risk-profile/customer-risk-profile.service';
import { LocalAdminAuthenticationService } from '../src/local-admin-authentication/local-admin-authentication.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

const LOGIN_PATH = '/api/v1/internal/a2/workforce/local-admin-sessions';
const PROFILE_NOTE = 'SYNTHETIC_RISK_PROFILE_NOTE_7F4A';
const FACTOR_CATEGORY = 'SYNTHETIC_TEST_FACTOR';
const FACTOR_REMARK = 'SYNTHETIC_RISK_FACTOR_REMARK_28C1';
const PROFILE_ACTOR = 'SYNTHETIC_RISK_PROFILE_ACTOR';
const PROFILE_PATHS = ['/risk-profile', '/risk-profile/history'] as const;

describe('customer risk-profile GET authorization (real PostgreSQL + real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let localAdminService: LocalAdminAuthenticationService;
  let sessionService: A2WorkforceSessionService;
  let riskProfileService: CustomerRiskProfileService;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    dataSource = await createIntegrationDataSource('riskprofileauth');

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

    localAdminService = moduleRef.get(LocalAdminAuthenticationService);
    sessionService = moduleRef.get(A2WorkforceSessionService);
    riskProfileService = moduleRef.get(CustomerRiskProfileService);
  }, 180_000);

  afterAll(async () => {
    process.env.NODE_ENV = originalNodeEnv;
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        try {
          if (dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
        } catch {
          // Best-effort cleanup if application shutdown already destroyed the source.
        }
      }
    }
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
  });

  async function tokenForRole(roleKey: string): Promise<string> {
    const suffix = randomUUID();
    const principalId = `risk-profile-auth:${roleKey}:${suffix}`;
    const now = new Date();
    await dataSource.getRepository(A2FinanceRoleAssignment).save({
      id: randomUUID(),
      assignmentReference: `risk-profile-auth:${suffix}:${roleKey}`,
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60_000),
      effectiveTo: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
      assignedBy: 'risk-profile-test-harness',
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    } as any);

    const result = await sessionService.establish({
      issuer: 'https://risk-profile-test.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'risk-profile-test-harness',
    });
    return result.accessToken;
  }

  async function superAdminToken(): Promise<string> {
    await localAdminService.seedDefaultAdmin({
      email: 'admin@monienaija.local',
      password: 'MonieNaijaAdmin123!',
    });
    const login = await request(app.getHttpServer())
      .post(LOGIN_PATH)
      .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
    if (login.status !== 201) {
      throw new Error(`Synthetic SUPER_ADMIN login failed: ${login.status}`);
    }
    return login.body.accessToken as string;
  }

  async function syntheticProfile(): Promise<{ customerId: string; profileId: string }> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1, 'INDIVIDUAL', 'ACTIVE', 'LEVEL_1', 'APPROVED') RETURNING id`,
      [`risk-profile-auth-${randomUUID()}`],
    );
    const customerId = rows[0]!.id;
    const profile = await riskProfileService.createProfile(customerId, {
      assessmentDate: '2026-12-15T12:00:00.000Z',
      assessedBy: PROFILE_ACTOR,
      assessmentMethod: 'SYNTHETIC_TEST',
      overallRiskLevel: CustomerRiskLevel.HIGH,
      reviewDueDate: '2027-03-15T12:00:00.000Z',
      notes: PROFILE_NOTE,
      factors: [{ category: FACTOR_CATEGORY, score: 72, weight: 1, remarks: FACTOR_REMARK }],
      actor: PROFILE_ACTOR,
    });
    return { customerId, profileId: profile.id };
  }

  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  function expectNoProfileData(body: unknown, profileId: string): void {
    const serialized = JSON.stringify(body);
    for (const marker of [profileId, PROFILE_NOTE, FACTOR_CATEGORY, FACTOR_REMARK, PROFILE_ACTOR]) {
      expect(serialized).not.toContain(marker);
    }
    for (const field of [
      'profile',
      'overallRiskLevel',
      'assessmentDate',
      'factors',
      'assessments',
    ]) {
      expect(body).not.toHaveProperty(field);
    }
  }

  it.each(['SUPER_ADMIN', 'COMPLIANCE'])(
    '%s retains access to profile and history reads',
    async (roleKey) => {
      const fixture = await syntheticProfile();
      const token =
        roleKey === 'SUPER_ADMIN' ? await superAdminToken() : await tokenForRole(roleKey);

      for (const suffix of PROFILE_PATHS) {
        const response = await request(app.getHttpServer())
          .get(`/api/v1/customers/${fixture.customerId}${suffix}`)
          .set(bearer(token));
        expect(response.status).toBe(200);
        const body = JSON.stringify(response.body);
        expect(body).toContain(PROFILE_NOTE);
        expect(body).toContain(FACTOR_CATEGORY);
        expect(body).toContain(FACTOR_REMARK);
      }
    },
  );

  it.each(['RISK_FRAUD', 'TREASURY'])(
    '%s receives 403 on both GET routes without any profile or history data',
    async (roleKey) => {
      const fixture = await syntheticProfile();
      const token = await tokenForRole(roleKey);

      for (const suffix of PROFILE_PATHS) {
        const response = await request(app.getHttpServer())
          .get(`/api/v1/customers/${fixture.customerId}${suffix}`)
          .set(bearer(token));
        expect(response.status).toBe(403);
        expectNoProfileData(response.body, fixture.profileId);
      }
    },
  );

  it('returns 401 for unauthenticated reads and does not expose synthetic profile data', async () => {
    const fixture = await syntheticProfile();

    for (const suffix of PROFILE_PATHS) {
      const response = await request(app.getHttpServer()).get(
        `/api/v1/customers/${fixture.customerId}${suffix}`,
      );
      expect(response.status).toBe(401);
      expectNoProfileData(response.body, fixture.profileId);
    }
  });
});
