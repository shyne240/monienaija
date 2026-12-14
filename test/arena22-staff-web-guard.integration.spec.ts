/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createHash, pbkdf2Sync, randomUUID } from 'node:crypto';
// TypeScript's CommonJS target requires the export-assignment form to preserve Supertest's callable export.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import request = require('supertest');
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { PushDeviceTokenService } from '../src/notification/push-device-token.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import {
  createEligibleCustomer,
  makeCustomerFinanciallyEligible,
  seedGovernedTierPolicy,
} from './support/kyc-test-fixtures';

/**
 * ARENA 22 (round 8) — the STAFF_WEB fail-closed guard, over REAL HTTP.
 *
 * The staff browser is moving to WebAuthn (user verification for binding and handover, single-use
 * expiring challenges bound to principal/operation/destination, origin and RP ID verified). None of
 * that exists yet. So a browser destination must not be creatable at all — and the specific risk is
 * that the route still speaks the NATIVE bearer DTO (`bindingSecret` / `resetBinding`), which is the
 * weaker mechanism the decision explicitly rejected.
 *
 * This suite covers EVERY REACHABLE REGISTRATION PATH, not just the happy one:
 *
 *   1. staff POST with a valid workforce session and a well-formed native body
 *   2. staff POST carrying a bindingSecret (a bearer proof must not be accepted as a substitute)
 *   3. staff POST carrying resetBinding (the recovery flag must not be a bypass either)
 *   4. staff POST with a MALFORMED body (refusal must not depend on the payload parsing)
 *   5. staff POST by a read-only principal (receiving is otherwise allowed; registration is closed)
 *   6. the SERVICE layer directly (the guard must not be controller-only)
 *   7. the service layer for a STAFF owner with any scope-deriving input
 *
 * And it proves the guard is NARROW:
 *
 *   8. Customer native registration still works (201)
 *   9. Agent native registration still works (201)
 *  10. Staff revocation still works, so a browser can always clean up after itself
 *
 * Nothing here enables push. Every send path still refuses all callers.
 */

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const LIVE_TOKEN = (suffix: string) => `fcm_${suffix.padEnd(60, 'x')}:APA91b`;

describe('ARENA 22 — STAFF_WEB registration is fail-closed (real HTTP, real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let pushTokens: PushDeviceTokenService;
  const evidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('staffguard');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence.reader)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pushTokens = app.get(PushDeviceTokenService);
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    await seedGovernedTierPolicy(dataSource);
  });

  // ── Fixtures ────────────────────────────────────────────────────────────────────────────

  async function mintStaffSession(
    principalId: string,
    opts: { readOnly?: boolean } = {},
  ): Promise<string> {
    const roleKey = opts.readOnly ? 'FINANCE_AUDITOR' : 'FINANCE_PREPARER';
    const token = `staff-token-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO a2_finance_role_assignments
         (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
          interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids,
          audit_references, record_version)
       VALUES ($1,$2,1,$3,$4,'[]'::jsonb,'ACTIVE',false,
               NOW() - INTERVAL '1 day', NOW() + INTERVAL '30 days','test',NOW(),
               '[]'::jsonb,'[]'::jsonb,1)`,
      [randomUUID(), `assign-${randomUUID()}`, principalId, roleKey],
    );
    await dataSource.query(
      `INSERT INTO a2_workforce_sessions
         (id, principal_id, issuer, subject, token_hash, audience, status, assurance_level, roles,
          scopes, assertion_evidence, authenticated_at, issued_at, expires_at, last_seen_at,
          revoked_at, revoke_reason)
       VALUES ($1,$2,'test','sub',$3,'workforce-admin','ACTIVE','MFA','[]'::jsonb,'[]'::jsonb,
               '{}'::jsonb,NOW(),NOW(),NOW()+INTERVAL '60 minutes',NOW(),NULL,NULL)`,
      [randomUUID(), principalId, sha256(token)],
    );
    return token;
  }

  const staffPost = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/internal/notifications/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const countRows = async (installationId?: string): Promise<number> => {
    const rows = installationId
      ? await dataSource.query<Array<{ n: string }>>(
          `SELECT COUNT(*)::text AS n FROM push_device_tokens WHERE installation_id = $1::uuid`,
          [installationId],
        )
      : await dataSource.query<Array<{ n: string }>>(
          `SELECT COUNT(*)::text AS n FROM push_device_tokens`,
        );
    return Number(rows[0]!.n);
  };

  // ── 1. The primary path ─────────────────────────────────────────────────────────────────

  it('refuses a staff POST and writes nothing', async () => {
    const token = await mintStaffSession(`staff-${randomUUID()}`);
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('guard-plain') });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STAFF_WEB_BINDING_NOT_AVAILABLE');
    expect(await countRows(installationId)).toBe(0);
  });

  // ── 2. A bearer proof is not a substitute ───────────────────────────────────────────────

  it('refuses a staff POST that carries a bindingSecret', async () => {
    const token = await mintStaffSession(`staff-${randomUUID()}`);
    const installationId = randomUUID();

    const res = await staffPost(token, {
      installationId,
      token: LIVE_TOKEN('guard-secret'),
      // The native handover credential. If this were honoured, the browser would be bound by the
      // exact bearer mechanism the WebAuthn decision rejected.
      bindingSecret: 'a'.repeat(48),
    });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STAFF_WEB_BINDING_NOT_AVAILABLE');
    expect(await countRows(installationId)).toBe(0);
  });

  // ── 3. The recovery flag is not a bypass ────────────────────────────────────────────────

  it('refuses a staff POST that asks for resetBinding', async () => {
    const token = await mintStaffSession(`staff-${randomUUID()}`);
    const installationId = randomUUID();

    const res = await staffPost(token, {
      installationId,
      token: LIVE_TOKEN('guard-reset'),
      resetBinding: true,
    });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STAFF_WEB_BINDING_NOT_AVAILABLE');
    expect(await countRows(installationId)).toBe(0);
  });

  // ── 4. The refusal does not depend on the payload parsing ───────────────────────────────

  it('refuses a malformed staff POST, so the guard is not input-dependent', async () => {
    const token = await mintStaffSession(`staff-${randomUUID()}`);

    // Not a UUID, and a token far below the minimum length.
    const res = await staffPost(token, { installationId: 'not-a-uuid', token: 'short' });

    // Either the DTO refuses it (400) or the guard does (503). What must NOT happen is any write,
    // and what must not happen is a 5xx that suggests the guard was skipped.
    expect([400, 503]).toContain(res.status);
    expect(await countRows()).toBe(0);
  });

  // ── 5. A read-only principal is refused too ─────────────────────────────────────────────

  it('refuses a read-only workforce principal (closed at two independent layers)', async () => {
    // Read-only principals may legitimately RECEIVE notifications, so this surface does not exclude
    // them by design. In practice the route policy refuses a read-only FINANCE_AUDITOR earlier, with
    // a 403 — a DIFFERENT reason from the guard's 503, and both are fail-closed. Asserting the exact
    // status here would pin which layer happens to answer first, which is not the property that
    // matters. The property is: refused, and nothing written.
    const token = await mintStaffSession(`staff-${randomUUID()}`, { readOnly: true });
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('guard-readonly') });

    expect([403, 503]).toContain(res.status);
    expect(await countRows(installationId)).toBe(0);
  });

  // ── 6. The guard is not controller-only ─────────────────────────────────────────────────

  it('refuses at the SERVICE layer, so no caller can bypass the controller', async () => {
    // A controller-only guard leaves the service reachable by any future caller — a background job,
    // a migration helper, a new endpoint. This asserts the funnel itself refuses.
    await expect(
      pushTokens.registerForOwner(
        { kind: 'STAFF', staffPrincipalId: `staff-${randomUUID()}` },
        {
          installationId: randomUUID(),
          token: LIVE_TOKEN('guard-service'),
          sessionId: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({ status: 503 });

    expect(await countRows()).toBe(0);
  });

  it('refuses a staff registration even when every other input is valid', async () => {
    // Guards that only fire on malformed input are not guards. This one is valid in every respect
    // except the closed scope.
    const installationId = randomUUID();
    await expect(
      pushTokens.registerForOwner(
        { kind: 'STAFF', staffPrincipalId: `staff-${randomUUID()}` },
        {
          installationId,
          token: LIVE_TOKEN('guard-valid'),
          appVersion: '1.0.0',
          deviceModel: 'Chrome 140',
          locale: 'en-NG',
          sessionId: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({ status: 503 });

    expect(await countRows(installationId)).toBe(0);
  });

  // ── 8. Customer registration is untouched ──────────────────────────────────────────────

  it('leaves CUSTOMER native registration working', async () => {
    // A real login, not a hand-inserted session: the customer session path resolves through the
    // login service, so a forged row 401s and would make this test prove the wrong thing.
    const { customerId } = await createEligibleCustomer(dataSource, evidence);
    const password = 'guard-suite-customer-password';
    const salt = Buffer.from('arena22-guard-salt');
    const digest = pbkdf2Sync(password, salt, 10_000, 32, 'sha256');
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at,
          status, account_locked, failed_authentication_count, version)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE',false,0,1)`,
      [
        customerId,
        `PBKDF2$sha256$10000$${salt.toString('base64url')}$${digest.toString('base64url')}`,
      ],
    );
    await makeCustomerFinanciallyEligible(dataSource, customerId, evidence);
    const login = await request(app.getHttpServer())
      .post('/api/v1/customers/sessions')
      .send({ customerId, password });
    expect(login.status).toBe(200);
    const token = login.body.accessToken as string;

    const installationId = randomUUID();
    const res = await request(app.getHttpServer())
      .post('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({ installationId, token: LIVE_TOKEN('guard-customer'), locale: 'en-NG' });

    expect(res.status).toBe(201);
    expect(typeof res.body.bindingSecretIssued).toBe('string');

    const rows = await dataSource.query<Array<{ app_scope: string; customer_id: string }>>(
      `SELECT app_scope, customer_id FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app_scope: 'CUSTOMER_ANDROID', customer_id: customerId });
  });

  // ── 9. Agent registration is untouched ─────────────────────────────────────────────────

  it('leaves AGENT native registration working', async () => {
    const agent = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    const agentId = agent[0]!.id;
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,'fixture-hash','PBKDF2',1,NOW(),'ACTIVE')`,
      [agentId],
    );
    const token = `agent-token-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       SELECT $1, c.id, $2, 'agent-api', 'ACTIVE', NOW(), NOW()+INTERVAL '1 hour', NOW()
         FROM agent_authentication_credentials c WHERE c.agent_id = $1 LIMIT 1`,
      [agentId, sha256(token)],
    );

    const installationId = randomUUID();
    const res = await request(app.getHttpServer())
      .post('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({ installationId, token: LIVE_TOKEN('guard-agent') });

    expect(res.status).toBe(201);

    const rows = await dataSource.query<Array<{ app_scope: string; agent_id: string }>>(
      `SELECT app_scope, agent_id FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(rows[0]).toMatchObject({ app_scope: 'AGENT_ANDROID', agent_id: agentId });
  });

  // ── 10. Revocation stays available ─────────────────────────────────────────────────────

  it('still allows a staff browser to REVOKE, so a closed surface can clean up', async () => {
    const principalId = `staff-${randomUUID()}`;
    const token = await mintStaffSession(principalId);
    const installationId = randomUUID();

    // Seed a pre-existing browser row directly: registration is closed, but rows created before the
    // guard (or by an operator) must remain revocable. Closing a door must not trap someone inside.
    const seeded = LIVE_TOKEN('guard-revoke');
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (customer_id, agent_id, staff_principal_id, app_scope, platform, device_token,
          token_hash, installation_id, registered_at, last_seen_at, last_refreshed_at,
          installation_binding_hash, installation_binding_issued_at)
       VALUES (NULL, NULL, $1, 'STAFF_WEB', 'WEB', $2, $3, $4, NOW(), NOW(), NOW(), NULL, NULL)`,
      [principalId, seeded, sha256(seeded), installationId],
    );
    expect(await countRows(installationId)).toBe(1);

    const res = await request(app.getHttpServer())
      .delete('/api/v1/internal/notifications/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({ installationId });

    expect(res.status).toBe(200);

    const live = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(live[0]!.n).toBe('0');
  });

  it('still allows a staff browser to LIST its own destinations', async () => {
    const token = await mintStaffSession(`staff-${randomUUID()}`);
    const res = await request(app.getHttpServer())
      .get('/api/v1/internal/notifications/me/push-tokens')
      .set('Authorization', `Bearer ${token}`);

    // Listing is open (it returns nothing), which proves the guard is narrow: it closed creation,
    // not the whole surface.
    expect(res.status).toBe(200);
  });
});
