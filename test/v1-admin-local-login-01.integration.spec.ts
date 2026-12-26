/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
/**
 * V1-ADMIN-LOCAL-LOGIN-01 / V1-ADMIN-UAT-IDENTITY-01 — real PostgreSQL + real HTTP coverage for
 * the local administrator login path used by Admin Web.
 *
 * Boots the entire real AppModule (same module graph the running backend uses) against a
 * genuine, freshly migrated PostgreSQL database and drives the HTTP surface exactly the way
 * Admin Web's ApiClient does — no mocked repository, no mocked HTTP layer.
 *
 * Covers deliverable items:
 *   A. seeding creates exactly one administrator row
 *   B. repeated seeding is idempotent
 *   C. correct credentials authenticate over real HTTP
 *   D. wrong password is rejected (401) over real HTTP
 *   E. the resulting token is a genuine, valid A2 workforce session — it authorizes a real
 *      protected admin endpoint and is rejected once expired/absent
 *   F. production mode refuses both seeding and the login route entirely
 *
 * V1-ADMIN-UAT-IDENTITY-01 additions (real PostgreSQL):
 *   I1. the local administrator's authorization resolves through a REAL, persisted
 *       `a2_finance_role_assignments` row keyed to its own deterministic principalId — not the
 *       shared, config-driven `mock-sandbox-subject` blanket grant.
 *   I2. exactly one ACTIVE SUPER_ADMIN role-assignment row exists after seeding, and it stays
 *       exactly one after seeding again (idempotent) and after logging in more than once.
 *   I3. the local administrator's session is never, at any point, resolvable to the literal
 *       'mock-sandbox-subject' principal — proven directly against the database rows this
 *       produces, not just the HTTP response shape.
 *   I4. `A2WorkforceOidcService.validate()` is never invoked by the local-admin login path —
 *       proving its authorization does not depend on that service or its sandbox bypass at all.
 *   I5. logout/revocation and re-login both continue to work against the new, identity-tied
 *       evidence path.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { StaffSignInCodeService } from '../src/local-admin-authentication/staff-sign-in-code.service';
import { CustomerWelcomeService } from '../src/notification/customer-welcome.service';
import { seedNotificationDefaultsV4 } from '../src/notification/notification-defaults-v4';
import { NotificationInboxService } from '../src/notification/notification-inbox.service';
import { NotificationProviderConfigService } from '../src/notification/notification-provider-config.service';
import { LocalAdminAuthenticationService } from '../src/local-admin-authentication/local-admin-authentication.service';
import { A2WorkforceOidcService } from '../src/authorization/workforce-oidc.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

const LOGIN_PATH = '/api/v1/internal/a2/workforce/local-admin-sessions';

// Deliberately does NOT override A2_WORKFORCE_CONFIG: this suite boots the real AppModule,
// which reads the real A2_WORKFORCE_*/.env configuration (the same configuration the actual
// running backend uses) via ConfigModule.forRoot()'s default dotenv loading. This exercises
// the real role resolution, rate-limit rules, and sandbox-bypass gate exactly as configured
// for local development — not a hand-built stand-in config.

describe('V1-ADMIN-LOCAL-LOGIN-01 (real PostgreSQL + real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let localAdminService: LocalAdminAuthenticationService;
  let oidcService: A2WorkforceOidcService;
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    dataSource = await createIntegrationDataSource('v1adminlocallogin');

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
    oidcService = moduleRef.get(A2WorkforceOidcService);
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
          void 0;
        }
      }
    }
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
  });

  async function seed(email = 'admin@monienaija.local', password = 'MonieNaijaAdmin123!') {
    return localAdminService.seedDefaultAdmin({ email, password });
  }

  it('A. seeding creates exactly one row in local_admin_credentials', async () => {
    const result = await seed();
    expect(result.created).toBe(true);
    expect(result.email).toBe('admin@monienaija.local');
    expect(result.role).toMatchObject({ roleKey: 'SUPER_ADMIN', status: 'ACTIVE' });

    const rows: Array<{ email: string; hash_algorithm: string }> = await dataSource.query(
      `SELECT email, hash_algorithm FROM local_admin_credentials`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.email).toBe('admin@monienaija.local');
    expect(rows[0]!.hash_algorithm).toBe('PBKDF2');
  });

  it('B. seeding twice is idempotent — still exactly one row', async () => {
    const first = await seed();
    const second = await seed();
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);

    const rows: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM local_admin_credentials`,
    );
    expect(rows[0]!.count).toBe('1');
  });

  it('C. correct credentials authenticate over real HTTP and return a genuine workforce session', async () => {
    await seed();

    const res = await request(app.getHttpServer())
      .post(LOGIN_PATH)
      .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      principal: expect.objectContaining({
        type: 'PRIVILEGED',
        roles: expect.arrayContaining(['SUPER_ADMIN']),
      }),
    });
    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.accessToken.length).toBeGreaterThan(10);

    const auditRows: Array<{ action: string }> = await dataSource.query(
      `SELECT action FROM audit_events WHERE entity_type = 'A2_WORKFORCE_SESSION' ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(auditRows[0]!.action).toBe('WORKFORCE_SESSION_ESTABLISHED');
  });

  it('D. wrong password is rejected with 401 and no session is issued', async () => {
    await seed();

    const res = await request(app.getHttpServer())
      .post(LOGIN_PATH)
      .send({ email: 'admin@monienaija.local', password: 'definitely-wrong' });

    expect(res.status).toBe(401);
    expect(res.body.accessToken).toBeUndefined();

    const auditRows: Array<{ action: string }> = await dataSource.query(
      `SELECT action FROM audit_events WHERE entity_type = 'LOCAL_ADMIN_CREDENTIAL' AND action = 'LOCAL_ADMIN_LOGIN_FAILED'`,
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
  });

  it('D2. unknown email is rejected with 401', async () => {
    const res = await request(app.getHttpServer())
      .post(LOGIN_PATH)
      .send({ email: 'nobody@monienaija.local', password: 'whatever-12345' });
    expect(res.status).toBe(401);
  });

  it('E. the issued session token authorizes a real protected admin endpoint, and is rejected without a token', async () => {
    await seed();
    const login = await request(app.getHttpServer())
      .post(LOGIN_PATH)
      .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
    const token = login.body.accessToken as string;

    const authorized = await request(app.getHttpServer())
      .get('/api/v1/internal/customers')
      .set('Authorization', `Bearer ${token}`);
    expect(authorized.status).toBe(200);

    const unauthorized = await request(app.getHttpServer()).get('/api/v1/internal/customers');
    expect(unauthorized.status).toBe(401);
  });

  it('F. seeding refuses outside NODE_ENV=development/test', async () => {
    process.env.NODE_ENV = 'production';
    try {
      await expect(seed()).rejects.toThrow(/refuses to run outside/i);
    } finally {
      process.env.NODE_ENV = 'test';
    }

    const rows: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text as count FROM local_admin_credentials`,
    );
    expect(rows[0]!.count).toBe('0');
  });

  it('F2. the login route itself is unreachable (404) when NODE_ENV=production, even with a seeded row', async () => {
    await seed();

    process.env.NODE_ENV = 'production';
    try {
      const res = await request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
      expect(res.status).toBe(404);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  describe('V1-ADMIN-UAT-IDENTITY-01 — real persisted per-identity authorization', () => {
    it('I1. seeding creates exactly one REAL, persisted ACTIVE SUPER_ADMIN row in a2_finance_role_assignments, keyed to a principalId that is NOT mock-sandbox-subject', async () => {
      const result = await seed();

      const rows: Array<{
        principal_id: string;
        role_key: string;
        status: string;
        scopes: string[];
      }> = await dataSource.query(
        `SELECT principal_id, role_key, status, scopes FROM a2_finance_role_assignments`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.role_key).toBe('SUPER_ADMIN');
      expect(rows[0]!.status).toBe('ACTIVE');
      expect(rows[0]!.principal_id).not.toContain('mock-sandbox-subject');
      expect(rows[0]!.principal_id).toBe(result.role.principalId);
    });

    it('I2. seeding twice is idempotent for the role assignment too — still exactly one ACTIVE SUPER_ADMIN row', async () => {
      const first = await seed();
      const second = await seed();
      expect(first.role.assignmentReference).toBe(second.role.assignmentReference);

      const rows: Array<{ count: string }> = await dataSource.query(
        `SELECT count(*)::text as count FROM a2_finance_role_assignments WHERE status = 'ACTIVE'`,
      );
      expect(rows[0]!.count).toBe('1');
    });

    it('I3. the authenticated session principal is the REAL local-admin identity, not mock-sandbox-subject, and resolves through the normal per-principal role-assignment lookup', async () => {
      await seed();

      const res = await request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
      expect(res.status).toBe(201);
      expect(res.body.principal.principalId).not.toContain('mock-sandbox-subject');
      // Exactly SUPER_ADMIN — NOT the old blanket grant of every enabled role.
      expect(res.body.principal.roles).toEqual(['SUPER_ADMIN']);
      expect(res.body.principal.type).toBe('PRIVILEGED');

      const sessionRows: Array<{ principal_id: string; subject: string; roles: string[] }> =
        await dataSource.query(
          `SELECT principal_id, subject, roles FROM a2_workforce_sessions ORDER BY created_at DESC LIMIT 1`,
        );
      expect(sessionRows[0]!.principal_id).toBe(res.body.principal.principalId);
      expect(sessionRows[0]!.subject).not.toBe('mock-sandbox-subject');
      expect(sessionRows[0]!.roles).toEqual(['SUPER_ADMIN']);

      const assignmentRows: Array<{ count: string }> = await dataSource.query(
        `SELECT count(*)::text as count FROM a2_finance_role_assignments
         WHERE principal_id = $1 AND role_key = 'SUPER_ADMIN' AND status = 'ACTIVE'`,
        [res.body.principal.principalId],
      );
      expect(assignmentRows[0]!.count).toBe('1');
    });

    it('I4. A2WorkforceOidcService.validate() is never invoked by the local-admin login path (authorization does not depend on the sandbox bypass)', async () => {
      await seed();
      const validateSpy = jest.spyOn(oidcService, 'validate');

      const res = await request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });

      expect(res.status).toBe(201);
      expect(validateSpy).not.toHaveBeenCalled();
      validateSpy.mockRestore();
    });

    it('I5. logout revokes the session and the revoked token can no longer reach a privileged endpoint; re-login works', async () => {
      await seed();
      const login = await request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
      const token = login.body.accessToken as string;
      const sessionId = login.body.sessionId as string;

      const authorizedBeforeLogout = await request(app.getHttpServer())
        .get('/api/v1/internal/customers')
        .set('Authorization', `Bearer ${token}`);
      expect(authorizedBeforeLogout.status).toBe(200);

      const revoke = await request(app.getHttpServer())
        .delete(`/api/v1/internal/a2/workforce/sessions/${sessionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'V1-ADMIN-UAT-IDENTITY-01 integration test logout' });
      expect(revoke.status).toBe(200);

      const afterLogout = await request(app.getHttpServer())
        .get('/api/v1/internal/customers')
        .set('Authorization', `Bearer ${token}`);
      expect(afterLogout.status).toBe(401);

      const sessionRows: Array<{ status: string }> = await dataSource.query(
        `SELECT status FROM a2_workforce_sessions WHERE id = $1`,
        [sessionId],
      );
      expect(sessionRows[0]!.status).toBe('REVOKED');

      // H. re-login works after logout.
      const reLogin = await request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email: 'admin@monienaija.local', password: 'MonieNaijaAdmin123!' });
      expect(reLogin.status).toBe(201);
      expect(reLogin.body.principal.roles).toEqual(['SUPER_ADMIN']);
      expect(reLogin.body.sessionId).not.toBe(sessionId);

      const reAuthorized = await request(app.getHttpServer())
        .get('/api/v1/internal/customers')
        .set('Authorization', `Bearer ${reLogin.body.accessToken as string}`);
      expect(reAuthorized.status).toBe(200);
    });
  });

  describe('staff logins added in Admin Web', () => {
    const ADD = '/api/v1/internal/a2/workforce/staff-logins';
    const signIn = (email: string, password: string, newPassword?: string) =>
      request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email, password, ...(newPassword ? { newPassword } : {}) });
    const owner = async (email = 'admin@monienaija.local') => {
      await seed(email);
      return (await signIn(email, 'MonieNaijaAdmin123!')).body.accessToken as string;
    };
    const add = (token: string, email: string) =>
      request(app.getHttpServer())
        .post(ADD)
        .set('Authorization', `Bearer ${token}`)
        .send({ email });

    it('starts with no role, needs its own password, and the temporary one works once', async () => {
      const token = await owner();
      const made = await add(token, 'Ada@MonieNaija.com');
      expect(made.status).toBe(201);
      expect(made.body.email).toBe('ada@monienaija.com');
      expect(made.headers['cache-control']).toBe('no-store');
      const temporary = made.body.temporaryPassword as string;

      expect((await signIn('ada@monienaija.com', 'wrong-password')).status).toBe(401);
      expect((await signIn('ada@monienaija.com', temporary)).status).toBe(428);
      expect((await signIn('ada@monienaija.com', temporary, 'short')).status).toBe(400);
      expect((await signIn('ada@monienaija.com', temporary, temporary)).status).toBe(400);
      expect((await signIn('ada@monienaija.com', 'wrong', 'Own-password-1')).status).toBe(401);
      expect(
        await dataSource.query(`SELECT 1 FROM a2_workforce_sessions WHERE principal_id=$1`, [
          made.body.principalId,
        ]),
      ).toHaveLength(0);

      // The password is saved, but a login with no role gets no session at all.
      expect((await signIn('ada@monienaija.com', temporary, 'Own-password-1')).status).toBe(403);
      expect((await signIn('ada@monienaija.com', temporary)).status).toBe(401);
      expect((await signIn('ada@monienaija.com', 'Own-password-1')).status).toBe(403);

      const role = await request(app.getHttpServer())
        .post('/api/v1/internal/a2/workforce/roles')
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetPrincipalId: made.body.principalId,
          roleKey: 'CUSTOMER_SERVICE',
          effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
          effectiveTo: new Date(Date.now() + 86_400_000).toISOString(),
        });
      expect(role.status).toBe(201);
      const first = await signIn('ada@monienaija.com', 'Own-password-1');
      expect(first.status).toBe(201);
      expect(first.body.principal).toMatchObject({
        principalId: made.body.principalId,
        roles: ['CUSTOMER_SERVICE'],
      });
      // This role may not give roles, so it cannot add anyone either.
      expect((await add(first.body.accessToken, 'x@monienaija.com')).status).toBe(403);

      const events = await dataSource.query(
        `SELECT action, new_values::text AS v FROM audit_events WHERE entity_type='LOCAL_ADMIN_CREDENTIAL'`,
      );
      expect(events.map((event: { action: string }) => event.action)).toEqual(
        expect.arrayContaining(['STAFF_LOGIN_ADDED', 'STAFF_PASSWORD_CHOSEN']),
      );
      expect(JSON.stringify(events)).not.toContain(temporary);
      expect(JSON.stringify(events)).not.toContain('Own-password-1');
    });

    it('is listed straight away so a role can be given', async () => {
      const token = await owner();
      const made = await add(token, 'tunde@monienaija.com');
      const list = await request(app.getHttpServer())
        .get('/api/v1/internal/workforce/directory?search=tunde')
        .set('Authorization', `Bearer ${token}`);
      expect(list.body.data).toEqual([
        expect.objectContaining({
          principalId: made.body.principalId,
          displayName: 'tunde@monienaija.com',
          accountStatus: 'NO_CATALOGUE_GRANT',
          roles: [],
        }),
      ]);
    });

    it('never touches an existing login, and only its maker can renew an unused one', async () => {
      const token = await owner();
      const other = await owner('second@monienaija.local');
      expect((await add(token, 'second@monienaija.local')).status).toBe(409);
      const made = await add(token, 'bola@monienaija.com');
      expect((await add(other, 'bola@monienaija.com')).status).toBe(409);
      const again = await add(token, 'bola@monienaija.com');
      expect(again.status).toBe(201);
      expect(again.body.principalId).toBe(made.body.principalId);
      expect((await signIn('bola@monienaija.com', made.body.temporaryPassword)).status).toBe(401);
      await signIn('bola@monienaija.com', again.body.temporaryPassword, 'Own-password-1');
      expect((await add(token, 'bola@monienaija.com')).status).toBe(409);
      expect((await signIn('second@monienaija.local', 'MonieNaijaAdmin123!')).status).toBe(201);
    });

    it('needs a signed-in person and a real email, and does not exist in production', async () => {
      const token = await owner();
      expect((await request(app.getHttpServer()).post(ADD).send({ email: 'a@b.co' })).status).toBe(
        401,
      );
      expect((await add(token, 'not an email')).status).toBe(400);
      process.env.NODE_ENV = 'production';
      try {
        await expect(
          localAdminService.addStaffLogin({ email: 'a@b.co' }, 'someone'),
        ).rejects.toThrow('Not found');
      } finally {
        process.env.NODE_ENV = 'test';
      }
    });
  });

  describe('sign-in code by email or text', () => {
    const REAL = 'ada.owner@gmail.com';
    const PASSWORD = 'MonieNaijaAdmin123!';
    let senders: NotificationProviderConfigService;
    let on = { email: true, sms: false };
    const mail: Array<{ destination: string; message: string; eventKey: string }> = [];
    const texts: Array<{ destination: string; message: string }> = [];
    let answers = true;

    beforeAll(() => {
      senders = app.get(NotificationProviderConfigService);
      const sender = (enabled: boolean, provider: string) => ({
        enabled,
        provider: enabled ? provider : 'none',
        gates: { configured: enabled },
        misconfigurationCode: null,
      });
      jest
        .spyOn(senders, 'getOverview')
        .mockImplementation(
          async () =>
            ({ email: sender(on.email, 'brevo'), sms: sender(on.sms, 'robase') }) as never,
        );
      jest.spyOn(senders, 'sendEmail').mockImplementation(async (sent) => {
        mail.push(sent);
        return { success: answers };
      });
      jest.spyOn(senders, 'sendSms').mockImplementation(async (sent) => {
        texts.push(sent);
        return { success: answers };
      });
    });
    beforeEach(() => {
      on = { email: true, sms: false };
      answers = true;
      mail.length = 0;
      texts.length = 0;
    });
    afterAll(() => jest.restoreAllMocks());

    const signIn = (email: string, password = PASSWORD, given: object = {}) =>
      request(app.getHttpServer())
        .post(LOGIN_PATH)
        .send({ email, password, ...given });
    const codeIn = (message: string) => /\b(\d{6})\b/.exec(message)![1]!;

    it('a real address is asked for the code; a wrong, old or used code does not work', async () => {
      await seed(REAL);
      expect((await signIn(REAL, 'wrong')).status).toBe(401);
      expect(mail).toHaveLength(0);
      const first = await signIn(REAL);
      expect(first.status).toBe(428);
      expect(first.body).toMatchObject({ step: 'CODE', sentTo: ['ad•••@gmail.com'], minutes: 10 });
      expect(first.body.accessToken).toBeUndefined();
      expect(mail[0]).toMatchObject({ destination: REAL });
      const old = { codeId: first.body.codeId, code: codeIn(mail[0]!.message) };

      const second = await signIn(REAL);
      expect((await signIn(REAL, PASSWORD, old)).status).toBe(400);
      const right = { codeId: second.body.codeId, code: codeIn(mail[1]!.message) };
      const wrong = { ...right, code: right.code === '000000' ? '000001' : '000000' };
      expect((await signIn(REAL, PASSWORD, wrong)).status).toBe(400);
      expect((await signIn(REAL, 'wrong', right)).status).toBe(401);
      expect((await signIn(REAL, PASSWORD, right)).status).toBe(201);
      expect((await signIn(REAL, PASSWORD, right)).status).toBe(400);

      const saved = JSON.stringify([
        await dataSource.query(`SELECT * FROM staff_sign_in_codes`),
        await dataSource.query(`SELECT * FROM audit_events`),
      ]);
      expect(saved).not.toContain(`"${right.code}"`);
    });

    it('five wrong tries end a code, and codes cannot be asked for without end', async () => {
      await seed(REAL);
      const { body } = await signIn(REAL);
      const right = codeIn(mail[0]!.message);
      const wrong = right === '000000' ? '000001' : '000000';
      const service = localAdminService;
      for (let i = 0; i < 5; i += 1)
        await expect(
          service.login(REAL, PASSWORD, undefined, { codeId: body.codeId, code: wrong }),
        ).rejects.toThrow('code');
      await expect(
        service.login(REAL, PASSWORD, undefined, { codeId: body.codeId, code: right }),
      ).rejects.toThrow('no longer works');
      for (let i = 0; i < 4; i += 1) await service.login(REAL, PASSWORD).catch(() => undefined);
      await expect(service.login(REAL, PASSWORD)).rejects.toMatchObject({ status: 429 });
      expect(mail).toHaveLength(5);
    });

    it('a made-up address still works, and a broken sender never lets anyone past the code', async () => {
      await seed('admin@monienaija.local');
      expect((await signIn('admin@monienaija.local')).status).toBe(201);
      expect(
        await dataSource.query(
          `SELECT 1 FROM audit_events WHERE action='STAFF_SIGN_IN_WITHOUT_CODE'`,
        ),
      ).toHaveLength(1);
      await seed(REAL);
      answers = false;
      const refused = await signIn(REAL);
      expect(refused.status).toBe(503);
      expect(refused.body.accessToken).toBeUndefined();
    });

    it('moving a login to a real address keeps its roles, and the old address is never given out', async () => {
      await seed('admin@monienaija.local');
      const { body } = await signIn('admin@monienaija.local');
      const token = body.accessToken as string;
      const me = (input: object) =>
        request(app.getHttpServer())
          .patch('/api/v1/internal/a2/workforce/staff-logins/me')
          .set('Authorization', `Bearer ${token}`)
          .send(input);
      expect((await me({ password: 'wrong', email: REAL })).status).toBe(400);
      expect((await me({ password: PASSWORD, email: REAL, phone: '0803 123 4567' })).body).toEqual({
        email: REAL,
        phone: '+2348031234567',
      });
      expect((await signIn('admin@monienaija.local')).status).toBe(401);
      await signIn(REAL);
      const session = await signIn(REAL, PASSWORD, await lastCode());
      expect(session.body.principal).toMatchObject({
        principalId: body.principal.principalId,
        roles: ['SUPER_ADMIN'],
      });
      // The old address cannot be used to make a second person with the same identity.
      const again = await request(app.getHttpServer())
        .post('/api/v1/internal/a2/workforce/staff-logins')
        .set('Authorization', `Bearer ${token}`)
        .send({ email: 'admin@monienaija.local' });
      expect(again.status).toBe(409);
      const names = await request(app.getHttpServer())
        .get('/api/v1/internal/workforce/directory?search=ada.owner')
        .set('Authorization', `Bearer ${token}`);
      expect(names.body.data[0]).toMatchObject({ displayName: REAL });
    });

    it('sends by text or both when that is chosen, and the owner can fix someone’s address', async () => {
      await seed(REAL);
      const service = app.get(StaffSignInCodeService);
      const way = jest.spyOn(service, 'chosenWay').mockResolvedValue('BOTH');
      on = { email: true, sms: true };
      await signIn(REAL);
      expect([mail.length, texts.length]).toEqual([1, 0]);
      const session = await signIn(REAL, PASSWORD, await lastCode());
      const token = session.body.accessToken as string;
      const change = (input: object) =>
        request(app.getHttpServer())
          .patch('/api/v1/internal/a2/workforce/staff-logins')
          .set('Authorization', `Bearer ${token}`)
          .send(input);
      const id = session.body.principal.principalId as string;
      expect((await change({ principalId: id, phone: '08031234567' })).status).toBe(200);
      const both = await signIn(REAL);
      expect(both.body.sentTo).toHaveLength(2);
      expect(codeIn(texts[0]!.message)).toBe(codeIn(mail[1]!.message));
      way.mockResolvedValue('SMS');
      await signIn(REAL);
      expect([mail.length, texts.length]).toEqual([2, 2]);
      expect((await change({ principalId: 'nobody', email: 'x@gmail.com' })).status).toBe(404);
      way.mockRestore();
    });

    /** The newest code and the sign-in it belongs to, as the person reads them. */
    async function lastCode() {
      const last = mail[mail.length - 1]!;
      return { codeId: last.eventKey.split(':')[1], code: codeIn(last.message) };
    }
  });

  it('the welcome email goes once to a new customer, even to an address not confirmed yet', async () => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_status, kyc_level)
       VALUES ($1,'welcome-1','INDIVIDUAL','ACTIVE','APPROVED','LEVEL_1')`,
      [id],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods (customer_id,type,value,normalized_value,is_primary)
       VALUES ($1,'EMAIL','ada@gmail.com','ada@gmail.com',true)`,
      [id],
    );
    await seedNotificationDefaultsV4(dataSource.manager);
    const senders = app.get(NotificationProviderConfigService);
    const welcome = app.get(CustomerWelcomeService);
    const overview = jest.spyOn(senders, 'getOverview');
    overview.mockResolvedValue({ email: { enabled: false, provider: 'none' } } as never);
    expect(await welcome.sendWaiting()).toBe(0);
    overview.mockResolvedValue({
      email: { enabled: true, provider: 'brevo', gates: { configured: true }, version: 1 },
    } as never);
    const send = jest.spyOn(senders, 'sendEmail').mockResolvedValue({ success: true });
    expect(await welcome.sendWaiting()).toBe(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      destination: 'ada@gmail.com',
      subject: 'Welcome to MonieNaija',
    });
    expect(await welcome.sendWaiting()).toBe(0);
    const inbox = await app.get(NotificationInboxService).listForCustomer(id);
    expect(inbox.items[0]).toMatchObject({ title: 'Welcome to MonieNaija' });
    jest.restoreAllMocks();
  });
});
