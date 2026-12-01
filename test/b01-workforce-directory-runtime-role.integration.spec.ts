/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import * as request from 'supertest';
import type { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import type { A2WorkforceConfigurationV1 } from '../src/authorization/workforce-authentication.types';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  integrationDatabaseName,
} from './support/pg-harness';
import {
  adminConnectionTo,
  createMigratorOwnedDatabase,
  migratorDataSource,
  provisionClusterRoles,
  provisionDatabaseAfterMigrations,
  provisionDatabaseBeforeMigrations,
  provisionedRoleSet,
  roleConnection,
} from './support/protected-authority-provisioning';
import type { ProvisionedRoles } from './support/protected-authority-provisioning';

const DIRECTORY = '/api/v1/internal/workforce/directory';
const LOCAL_ADMIN_SESSIONS = '/api/v1/internal/a2/workforce/local-admin-sessions';

function localAdminPrincipalId(issuer: string, email: string): string {
  const digest = createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
  return `${issuer}:local-admin-credential:${digest}`;
}

function pbkdf2Hash(password: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, 10_000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

describe('B01 Workforce directory under deployed-equivalent runtime/authority DB roles', () => {
  let admin: DataSource;
  let adminOnDatabase: DataSource;
  let app: NestFastifyApplication;
  let sessions: A2WorkforceSessionService;
  let issuer: string;
  let runtime: DataSource;
  let authority: DataSource;
  let roles: ProvisionedRoles;
  let database: string;

  let superAdminEmail: string;
  let superAdminPassword: string;
  let superAdminPrincipalId: string;
  let superAdminToken: string;
  let superAdminSessionId: string;

  let staffAdaEmail: string;
  let staffAdaPrincipalId: string;
  let foreignStaffEmail: string;
  let foreignStaffPrincipalId: string;
  let supportTundeId: string;
  let operationsPrincipal: { principalId: string; token: string };
  let auditorPrincipal: { principalId: string; token: string };
  let revocablePrincipal: { principalId: string; token: string; sessionId: string };
  let scopedAdminPrincipal: { principalId: string; token: string; sessionId: string };
  let institutionId: string;
  let foreignInstitutionId: string;

  const savedEnvironment: Record<string, string | undefined> = {};
  const ENVIRONMENT_KEYS = [
    'NODE_ENV',
    'DB_HOST',
    'DB_PORT',
    'DB_NAME',
    'DB_USER',
    'DB_PASSWORD',
    'DB_SSL',
    'PROTECTED_AUTHORITY_DB_USER',
    'PROTECTED_AUTHORITY_DB_PASSWORD',
    'A2_WORKFORCE_ENABLED',
  ];

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function seedRoleAssignment(principalId: string, roleKey: string) {
    await authority.query(
      `INSERT INTO a2_finance_role_assignments
        (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
         initiated_scope, interim, effective_from, effective_to, assigned_by, assigned_at,
         approval_ids, audit_references)
       VALUES ($1,$2,1,$3,$4,'[]','ACTIVE','SUPER_ADMIN_SCOPE',true,
               now()-interval '1 minute', now()+interval '1 year', 'b01-suite', now(),
               '[]','[]')`,
      [
        randomUUID(),
        `b01-${principalId}-${roleKey}-${randomUUID().slice(0, 6)}`,
        principalId,
        roleKey,
      ],
    );
  }

  async function establishSessionFor(
    principalId: string,
  ): Promise<{ principalId: string; token: string; sessionId: string }> {
    const now = new Date();
    const established = await sessions.establish({
      issuer,
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'b01-suite',
    });
    return { principalId, token: established.accessToken, sessionId: established.sessionId };
  }

  beforeAll(async () => {
    admin = await createIntegrationDataSource('b01diradmin');
    roles = provisionedRoleSet('b01dir');
    await provisionClusterRoles(admin, roles);
    database = integrationDatabaseName('b01dir');
    await createMigratorOwnedDatabase(admin, database, roles.migratorRole);
    adminOnDatabase = adminConnectionTo(admin, database);
    await adminOnDatabase.initialize();
    await provisionDatabaseBeforeMigrations(adminOnDatabase, roles, database);

    const migrator = migratorDataSource(admin, roles, database);
    await migrator.initialize();
    try {
      await migrator.runMigrations({ transaction: 'all' });
    } finally {
      await migrator.destroy();
    }
    await provisionDatabaseAfterMigrations(adminOnDatabase, roles, database);

    for (const key of ENVIRONMENT_KEYS) savedEnvironment[key] = process.env[key];
    const options = admin.options;
    if (options.type !== 'postgres') throw new Error('PostgreSQL required');
    process.env.NODE_ENV = 'test';
    process.env.DB_HOST = String(options.host);
    process.env.DB_PORT = String(options.port);
    process.env.DB_NAME = database;
    process.env.DB_USER = roles.runtimeRole;
    process.env.DB_PASSWORD = roles.runtimePassword;
    process.env.DB_SSL = 'false';
    process.env.PROTECTED_AUTHORITY_DB_USER = roles.authorityRole;
    process.env.PROTECTED_AUTHORITY_DB_PASSWORD = roles.authorityPassword;
    process.env.A2_WORKFORCE_ENABLED = 'true';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    sessions = moduleRef.get(A2WorkforceSessionService);
    const workforceConfig = moduleRef.get<A2WorkforceConfigurationV1>(A2_WORKFORCE_CONFIG);
    issuer = workforceConfig.oidcIssuer || 'https://identity.issuer.invalid';
    runtime = roleConnection(
      adminOnDatabase,
      { user: roles.runtimeRole, password: roles.runtimePassword },
      database,
    );
    await runtime.initialize();
    authority = roleConnection(
      adminOnDatabase,
      { user: roles.authorityRole, password: roles.authorityPassword },
      database,
    );
    await authority.initialize();

    superAdminEmail = 'b01-super-admin@monienaija.local';
    superAdminPassword = 'B01-Strong-Password!123';
    superAdminPrincipalId = localAdminPrincipalId(issuer, superAdminEmail);
    await adminOnDatabase.query(
      `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
       VALUES ($1, $2, $3, 'PBKDF2')`,
      [randomUUID(), superAdminEmail, pbkdf2Hash(superAdminPassword)],
    );
    await seedRoleAssignment(superAdminPrincipalId, 'SUPER_ADMIN');

    const loginRes = await request(app.getHttpServer())
      .post(LOCAL_ADMIN_SESSIONS)
      .send({ email: superAdminEmail, password: superAdminPassword });
    expect(loginRes.status).toBe(201);
    superAdminToken = loginRes.body.accessToken as string;
    superAdminSessionId = loginRes.body.sessionId as string;

    // Seed named local-admin staff member Ada Okafor + institution restriction
    staffAdaEmail = 'ada.okafor@monienaija.local';
    staffAdaPrincipalId = localAdminPrincipalId(issuer, staffAdaEmail);
    await adminOnDatabase.query(
      `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
       VALUES ($1, $2, $3, 'PBKDF2')`,
      [randomUUID(), staffAdaEmail, pbkdf2Hash('Ada-Strong-Pass!123')],
    );
    await seedRoleAssignment(staffAdaPrincipalId, 'ADMINISTRATOR');

    institutionId = randomUUID();
    await adminOnDatabase.query(
      `INSERT INTO financial_institutions
        (id, reference, code, legal_name, institution_type, created_by)
       VALUES ($1, $2, 'B01KANO', 'Kano Microfinance Bank', 'PSP', 'b01-suite')`,
      [institutionId, `B01-FI-${institutionId.slice(0, 8).toUpperCase()}`],
    );
    await authority.query(
      `INSERT INTO workforce_institution_assignments
        (principal_id, institution_id, status, granted_by)
       VALUES ($1, $2, 'ACTIVE', 'b01-suite')`,
      [staffAdaPrincipalId, institutionId],
    );

    // Seed foreign institution and foreign staff member
    foreignInstitutionId = randomUUID();
    await adminOnDatabase.query(
      `INSERT INTO financial_institutions
        (id, reference, code, legal_name, institution_type, created_by)
       VALUES ($1, $2, 'B01ABJ', 'Abuja Commercial Bank', 'COMMERCIAL_BANK', 'b01-suite')`,
      [foreignInstitutionId, `B01-FI-${foreignInstitutionId.slice(0, 8).toUpperCase()}`],
    );
    foreignStaffEmail = 'foreign.staff@monienaija.local';
    foreignStaffPrincipalId = localAdminPrincipalId(issuer, foreignStaffEmail);
    await adminOnDatabase.query(
      `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
       VALUES ($1, $2, $3, 'PBKDF2')`,
      [randomUUID(), foreignStaffEmail, pbkdf2Hash('Foreign-Strong-Pass!123')],
    );
    await seedRoleAssignment(foreignStaffPrincipalId, 'OPERATIONS');
    await authority.query(
      `INSERT INTO workforce_institution_assignments
        (principal_id, institution_id, status, granted_by)
       VALUES ($1, $2, 'ACTIVE', 'b01-suite')`,
      [foreignStaffPrincipalId, foreignInstitutionId],
    );

    // Seed institution-scoped ADMINISTRATOR operator assigned to Kano Microfinance Bank only
    const scopedAdminId = `b01:scoped-admin:${randomUUID()}`;
    await seedRoleAssignment(scopedAdminId, 'ADMINISTRATOR');
    await authority.query(
      `INSERT INTO workforce_institution_assignments
        (principal_id, institution_id, status, granted_by)
       VALUES ($1, $2, 'ACTIVE', 'b01-suite')`,
      [scopedAdminId, institutionId],
    );
    scopedAdminPrincipal = await establishSessionFor(scopedAdminId);

    // Seed named support workforce user Tunde
    supportTundeId = randomUUID();
    await adminOnDatabase.query(
      `INSERT INTO support_workforce_users (id, username, password_hash, hash_algorithm, status, created_by)
       VALUES ($1, 'tunde.support', $2, 'PBKDF2', 'ACTIVE', 'b01-suite')`,
      [supportTundeId, pbkdf2Hash('Tunde-Support!123')],
    );
    await seedRoleAssignment(supportTundeId, 'FINANCE_AUDITOR');

    // Seed OPERATIONS (forbidden), FINANCE_AUDITOR (read-only view), and revocable staff
    const opId = `b01:ops:${randomUUID()}`;
    await seedRoleAssignment(opId, 'OPERATIONS');
    operationsPrincipal = await establishSessionFor(opId);

    const audId = `b01:aud:${randomUUID()}`;
    await seedRoleAssignment(audId, 'FINANCE_AUDITOR');
    auditorPrincipal = await establishSessionFor(audId);

    const revId = `b01:rev:${randomUUID()}`;
    await seedRoleAssignment(revId, 'ADMINISTRATOR');
    revocablePrincipal = await establishSessionFor(revId);
  }, 300_000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (runtime?.isInitialized) await runtime.destroy().catch(() => undefined);
    if (authority?.isInitialized) await authority.destroy().catch(() => undefined);
    if (adminOnDatabase?.isInitialized) await adminOnDatabase.destroy().catch(() => undefined);
    for (const key of ENVIRONMENT_KEYS) {
      if (savedEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnvironment[key];
    }
    if (admin) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
      } catch {
        // The next run drops it.
      }
      await destroyIntegrationDataSource(admin).catch(() => undefined);
    }
  }, 120_000);

  it('keeps ProtectedAuthorityService verified and raw a2_workforce_sessions inaccessible to runtime role', async () => {
    const inspection = await app.get(ProtectedAuthorityService).inspect();
    expect(inspection.status).toBe('verified');
    expect(inspection.observed.runtimeLoginRole).toBe(roles.runtimeRole);
    expect(inspection.observed.authorityLoginRole).toBe(roles.authorityRole);

    await expect(
      runtime.query('SELECT id, token_hash FROM a2_workforce_sessions LIMIT 1'),
    ).rejects.toThrow(/permission denied/i);
  });

  it('lists workforce directory with 200 (never 500), paginates, and searches by staff name/username', async () => {
    const page1 = await request(app.getHttpServer())
      .get(`${DIRECTORY}?page=1&limit=2`)
      .set(auth(superAdminToken));
    expect(page1.status).toBe(200);
    expect(page1.body.accessMode).toBe('READ_ONLY');
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.total).toBeGreaterThanOrEqual(5);
    expect(page1.body.totalPages).toBeGreaterThanOrEqual(3);
    expect(page1.body.hasNextPage).toBe(true);

    const page2 = await request(app.getHttpServer())
      .get(`${DIRECTORY}?page=2&limit=2`)
      .set(auth(superAdminToken));
    expect(page2.status).toBe(200);
    expect(page2.body.page).toBe(2);
    expect(page2.body.data.length).toBeGreaterThan(0);
    const page1Ids = new Set(
      (page1.body.data as Array<{ principalId: string }>).map((r) => r.principalId),
    );
    for (const row of page2.body.data as Array<{ principalId: string }>) {
      expect(page1Ids.has(row.principalId)).toBe(false);
    }

    // Search by local admin name/email
    const searchAda = await request(app.getHttpServer())
      .get(`${DIRECTORY}?search=ada.okafor&page=1&limit=20`)
      .set(auth(superAdminToken));
    expect(searchAda.status).toBe(200);
    expect(searchAda.body.total).toBe(1);
    expect(searchAda.body.data[0].principalId).toBe(staffAdaPrincipalId);
    expect(searchAda.body.data[0].displayName).toBe(staffAdaEmail);
    expect(searchAda.body.data[0].institutionScope.mode).toBe('INSTITUTIONS');
    expect(searchAda.body.data[0].institutionScope.active[0].institutionName).toBe(
      'Kano Microfinance Bank',
    );

    // Search by support username
    const searchTunde = await request(app.getHttpServer())
      .get(`${DIRECTORY}?search=tunde&page=1&limit=20`)
      .set(auth(superAdminToken));
    expect(searchTunde.status).toBe(200);
    expect(searchTunde.body.total).toBe(1);
    expect(searchTunde.body.data[0].principalId).toBe(supportTundeId);
    expect(searchTunde.body.data[0].displayName).toBe('tunde.support');
    expect(searchTunde.body.data[0].principalType).toBe('SUPPORT');
  });

  it('returns detail with institution scope & redaction and omits all sensitive session/credential fields', async () => {
    const detailRes = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(superAdminPrincipalId)}`)
      .set(auth(superAdminToken));
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.displayName).toBe(superAdminEmail);
    expect(detailRes.body.sessions.length).toBeGreaterThanOrEqual(1);
    const serialized = JSON.stringify(detailRes.body);
    expect(serialized).not.toMatch(
      /tokenHash|token_hash|passwordHash|password_hash|assertionEvidence|assertion_evidence|revokeReason|revoke_reason|"subject":|"issuer":/,
    );
    expect(detailRes.body.sessions[0]).toMatchObject({
      id: superAdminSessionId,
      status: 'ACTIVE',
      assuranceLevel: 'MFA',
    });

    // FINANCE_AUDITOR can inspect the directory as read-only principal
    const auditorRes = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(auditorPrincipal.principalId)}`)
      .set(auth(auditorPrincipal.token));
    expect(auditorRes.status).toBe(200);
    expect(auditorRes.body.readOnlyPrincipal).toBe(true);
  });

  it('rejects forbidden roles with 403 and revoked sessions with 401', async () => {
    const forbiddenList = await request(app.getHttpServer())
      .get(`${DIRECTORY}?page=1&limit=20`)
      .set(auth(operationsPrincipal.token));
    expect(forbiddenList.status).toBe(403);

    const forbiddenDetail = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(staffAdaPrincipalId)}`)
      .set(auth(operationsPrincipal.token));
    expect(forbiddenDetail.status).toBe(403);

    await sessions.revoke(
      revocablePrincipal.sessionId,
      {
        type: 'OPERATOR',
        principalId: revocablePrincipal.principalId,
        sessionId: revocablePrincipal.sessionId,
        audience: 'workforce-admin',
        roles: ['ADMINISTRATOR'],
        scopes: ['workforce.role.view'],
        customerAccess: 'NONE',
        agentAccess: 'NONE',
        aggregatorAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
      'B01 revoked-session verification',
    );

    const revokedList = await request(app.getHttpServer())
      .get(`${DIRECTORY}?page=1&limit=20`)
      .set(auth(revocablePrincipal.token));
    expect(revokedList.status).toBe(401);
  });

  it('scopes directory & detail to active institution assignments, denies foreign records (404), and enforces immediate revocation', async () => {
    const scopedList = await request(app.getHttpServer())
      .get(`${DIRECTORY}?page=1&limit=20`)
      .set(auth(scopedAdminPrincipal.token));
    expect(scopedList.status).toBe(200);
    const listedIds = (scopedList.body.data as Array<{ principalId: string }>).map(
      (row) => row.principalId,
    );
    expect(listedIds).toContain(staffAdaPrincipalId);
    expect(listedIds).not.toContain(foreignStaffPrincipalId);

    const ownDetail = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(staffAdaPrincipalId)}`)
      .set(auth(scopedAdminPrincipal.token));
    expect(ownDetail.status).toBe(200);
    expect(ownDetail.body.displayName).toBe(staffAdaEmail);

    // Direct access to foreign staff record and foreign institution filter must return 404
    const foreignDetail = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(foreignStaffPrincipalId)}`)
      .set(auth(scopedAdminPrincipal.token));
    expect(foreignDetail.status).toBe(404);

    const foreignFilter = await request(app.getHttpServer())
      .get(`${DIRECTORY}?institutionId=${encodeURIComponent(foreignInstitutionId)}`)
      .set(auth(scopedAdminPrincipal.token));
    expect(foreignFilter.status).toBe(404);

    // Separate SUPER_ADMIN session revokes the operator's institution assignment via HTTP
    const revokeScope = await request(app.getHttpServer())
      .delete(
        `/api/v1/internal/institutions/${encodeURIComponent(institutionId)}/workforce/${encodeURIComponent(scopedAdminPrincipal.principalId)}`,
      )
      .set(auth(superAdminToken));
    expect(revokeScope.status).toBe(200);
    expect(revokeScope.body.status).toBe('REVOKED');

    // Keeping the operator signed in: directory and detail immediately stop exposing Ada
    const afterRevokeList = await request(app.getHttpServer())
      .get(`${DIRECTORY}?search=ada.okafor&page=1&limit=20`)
      .set(auth(scopedAdminPrincipal.token));
    expect(afterRevokeList.status).toBe(200);
    expect(afterRevokeList.body.total).toBe(0);
    expect(afterRevokeList.body.data).toEqual([]);

    const afterRevokeDetail = await request(app.getHttpServer())
      .get(`${DIRECTORY}/${encodeURIComponent(staffAdaPrincipalId)}`)
      .set(auth(scopedAdminPrincipal.token));
    expect(afterRevokeDetail.status).toBe(404);
  });
});
