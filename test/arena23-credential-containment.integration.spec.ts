/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { TestNotificationProvider } from '../src/notification/notification-provider.interface';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

describe('Arena 23 credential containment: real AppModule, sessions and PostgreSQL', () => {
  let ds: DataSource;
  let app: NestFastifyApplication;
  let customerId: string;
  let credentialId: string;
  let resetId: string;
  let sessions: A2WorkforceSessionService;
  const fakeNotifications = new TestNotificationProvider();

  beforeAll(async () => {
    ds = await createIntegrationDataSource('a23contain');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(ds)
      .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
      .useValue(fakeNotifications)
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    sessions = module.get(A2WorkforceSessionService);
    const [customer] = await ds.query(
      `INSERT INTO customers(reference,customer_type,status,kyc_level,kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`a23-${randomUUID()}`],
    );
    customerId = customer.id as string;
    const [credential] = await ds.query(
      `INSERT INTO customer_authentication_credentials(customer_id,password_hash,hash_algorithm,password_version,password_changed_at,status,account_locked,failed_authentication_count) VALUES ($1,'synthetic-hash','PBKDF2',1,now(),'ACTIVE',true,5) RETURNING id`,
      [customerId],
    );
    credentialId = credential.id as string;
    const [reset] = await ds.query(
      `INSERT INTO password_reset_requests(customer_id,credential_id,status,requested_by,requested_at,expires_at,version) VALUES ($1,$2,'REQUESTED','fixture',now(),now()+interval '30 minutes',1) RETURNING id`,
      [customerId, credentialId],
    );
    resetId = reset.id as string;
  }, 180000);
  afterAll(async () => {
    if (app) await app.close();
    if (ds) await destroyIntegrationDataSource(ds);
  }, 60000);

  async function workforce(roleKey: string, revokedAt: Date | null = null) {
    const now = new Date();
    const principalId = `arena23-${roleKey}-${randomUUID()}`;
    await ds.getRepository(A2FinanceRoleAssignment).save({
      id: randomUUID(),
      assignmentReference: principalId,
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      initiatedScope: 'SUPER_ADMIN_SCOPE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60000),
      effectiveTo: new Date(now.getTime() + 3600000),
      assignedBy: 'test-fixture',
      assignedAt: now,
      revokedBy: null,
      revokedAt,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    } as unknown as A2FinanceRoleAssignment);
    return sessions.establish({
      issuer: 'https://local-dev-identity.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3600000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'synthetic',
    });
  }

  it('rejects a revoked assignment even if its status remains ACTIVE', async () => {
    await expect(workforce('SUPER_ADMIN', new Date())).rejects.toThrow();
  });

  it('denies a previously valid bearer after its assignment acquires a revocation timestamp', async () => {
    const session = await workforce('SUPER_ADMIN');
    await ds.getRepository(A2FinanceRoleAssignment).update(
      { principalId: session.principal.principalId, status: 'ACTIVE' },
      { revokedAt: new Date() },
    );
    await request(app.getHttpServer())
      .post(`/api/v1/internal/admin/customers/${customerId}/credentials`)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({})
      .expect(401);
  });

  it('keeps global-scope storage empty and inaccessible to the runtime role', async () => {
    const [state] = await ds.query(`SELECT
      (SELECT count(*)::int FROM protected_authority.customer_identity_global_assignments) AS assignments,
      has_table_privilege('monienaija_runtime','protected_authority.customer_identity_global_assignments','INSERT') AS runtime_insert,
      has_table_privilege('monienaija_runtime','protected_authority.customer_identity_global_assignments','UPDATE') AS runtime_update`);
    expect(state).toMatchObject({ assignments: 0, runtime_insert: false, runtime_update: false });
  });

  it.each(['TREASURY', 'RISK_FRAUD', 'FINANCE_AUDITOR', 'SUPER_ADMIN'])(
    'denies %s before mutation, with no forged actor',
    async (role) => {
      const token = (await workforce(role)).accessToken;
      const routes = [
        [
          `/api/v1/customers/${customerId}/authentication-credentials/${credentialId}/password-rotate`,
          {
            passwordHash: 'forged-hash',
            hashAlgorithm: 'PBKDF2',
            passwordVersion: 2,
            actor: 'arena23-forged-actor',
          },
        ],
        [
          `/api/v1/customers/${customerId}/authentication-credentials/${credentialId}/unlock`,
          { actor: 'arena23-forged-actor' },
        ],
        [
          `/api/v1/customers/${customerId}/password-reset-requests`,
          { credentialId, actor: 'arena23-forged-actor' },
        ],
        [
          `/api/v1/customers/${customerId}/password-reset-requests/${resetId}/token`,
          {
            tokenHash: 'fake-token-hash',
            tokenVersion: 1,
            expiresAt: new Date(Date.now() + 300000).toISOString(),
            actor: 'arena23-forged-actor',
          },
        ],
      ] as const;
      for (const [url, body] of routes) {
        await request(app.getHttpServer())
          .post(url)
          .set('Authorization', `Bearer ${token}`)
          .send(body)
          .expect(403);
      }
      const [credential] = await ds.query(
        'SELECT password_hash,password_version,account_locked,failed_authentication_count FROM customer_authentication_credentials WHERE id=$1',
        [credentialId],
      );
      expect(credential).toMatchObject({
        password_hash: 'synthetic-hash',
        password_version: 1,
        account_locked: true,
        failed_authentication_count: 5,
      });
      const [{ count: tokenCount }] = await ds.query(
        'SELECT count(*)::int AS count FROM password_reset_tokens WHERE request_id=$1',
        [resetId],
      );
      expect(tokenCount).toBe(0);
      const [{ count: requestCount }] = await ds.query(
        'SELECT count(*)::int AS count FROM password_reset_requests WHERE customer_id=$1',
        [customerId],
      );
      expect(requestCount).toBe(1);
      const [{ count: forged }] = await ds.query(
        "SELECT count(*)::int AS count FROM audit_events WHERE actor='arena23-forged-actor'",
      );
      expect(forged).toBe(0);
      const notificationCount = fakeNotifications.sent.length;
      for (const suffix of ['', '/reissue']) {
        const response = await request(app.getHttpServer())
          .post(`/api/v1/internal/admin/customers/${customerId}/credentials${suffix}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ actor: 'arena23-forged-actor' })
          .expect(role === 'SUPER_ADMIN' ? 503 : 403);
        expect(JSON.stringify(response.body)).not.toContain('arena23-forged-actor');
      }
      expect(fakeNotifications.sent).toHaveLength(notificationCount);
      const [afterIssuance] = await ds.query(
        'SELECT password_hash,password_version,account_locked,failed_authentication_count FROM customer_authentication_credentials WHERE id=$1',
        [credentialId],
      );
      expect(afterIssuance).toEqual(credential);
      const [{ count: credentialCount }] = await ds.query(
        'SELECT count(*)::int AS count FROM customer_authentication_credentials WHERE customer_id=$1',
        [customerId],
      );
      expect(credentialCount).toBe(1);
    },
    30000,
  );
});
