/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
// TypeScript's CommonJS target requires the export-assignment form to preserve Supertest's callable export.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import request = require('supertest');
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import { createEligibleCustomer, seedGovernedTierPolicy } from './support/kyc-test-fixtures';

/**
 * ARENA 22 (expansion) — the push self-registration surfaces over REAL HTTP.
 *
 * The route-policy tests assert registry metadata. That proves what the guard is *configured* to
 * do, not what the endpoint actually does: a handler that derived its owner from the body, or a
 * branch that never ran, would still pass a metadata test. These tests drive the real Fastify app
 * through the real guard, the real ValidationPipe and the real controller, and then read the
 * database to prove that a refusal wrote nothing.
 *
 * Deliberately uses the PRODUCTION ValidationPipe configuration (`forbidNonWhitelisted: true`),
 * unlike the older A7 suite, because "an unauthorized body field is rejected" is one of the
 * properties under test and the production setting is what makes it true.
 */

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

const LIVE_TOKEN = (suffix: string) => `fcm_${suffix.padEnd(60, 'x')}:APA91b`;

describe('ARENA 22 — push self-registration over real HTTP (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  // A real customer session cannot exist without passing the customer financial-eligibility gate,
  // which needs a governed tier policy and eligible identity evidence. Without these the validator
  // answers 503 ("Customer financial policy is unavailable") and the "wrong principal" tests would
  // pass for the wrong reason — the token would be rejected before principal type was ever
  // considered.
  const evidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22http');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence.reader)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    await seedGovernedTierPolicy(dataSource);
  });

  // ── Fixtures ──────────────────────────────────────────────────────────────────────────────

  async function createAgent(status = 'ACTIVE'): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,$2) RETURNING id`,
      [`agent-${randomUUID()}`, status],
    );
    return rows[0]!.id;
  }

  async function createAgentCredential(agentId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE')`,
      [agentId, `placeholder-${randomUUID()}`],
    );
  }

  /** A bearer token whose hash is stored, exactly as the real session service does it. */
  async function mintAgentSession(
    agentId: string,
    opts: { status?: 'ACTIVE' | 'REVOKED'; expiresInMinutes?: number } = {},
  ): Promise<string> {
    const credential = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM agent_authentication_credentials WHERE agent_id = $1 LIMIT 1`,
      [agentId],
    );
    const token = `agent-token-${randomUUID()}`;
    const status = opts.status ?? 'ACTIVE';
    await dataSource.query(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at,
          last_seen_at, revoked_at, revoke_reason)
       VALUES ($1,$2,$3,'agent-api',$4::varchar,NOW(),NOW()+($5::int * INTERVAL '1 minute'),NOW(),
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE NOW() END,
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE 'test' END)`,
      [agentId, credential[0]!.id, sha256(token), status, opts.expiresInMinutes ?? 60],
    );
    return token;
  }

  /**
   * A workforce session row; the bearer token is the SHA-256 of a random string.
   *
   * The role assignment is NOT decoration: `WorkforceSessionService.resolve` refuses to establish
   * or retain a session for a principal with no active, recognized catalogue role ("No valid
   * workforce roles"). A fixture that skipped it would prove only that such a principal is
   * refused, not that an ordinary staff member can register.
   */
  async function mintStaffSession(
    principalId: string,
    opts: { status?: 'ACTIVE' | 'REVOKED'; expiresInMinutes?: number } = {},
  ): Promise<string> {
    const token = `staff-token-${randomUUID()}`;
    const status = opts.status ?? 'ACTIVE';
    await dataSource.query(
      `INSERT INTO a2_finance_role_assignments
         (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
          interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids,
          audit_references, record_version)
       VALUES ($1,$2,1,$3,'FINANCE_PREPARER','[]'::jsonb,'ACTIVE',false,
               NOW() - INTERVAL '1 day', NOW() + INTERVAL '30 days','test',NOW(),
               '[]'::jsonb,'[]'::jsonb,1)`,
      [randomUUID(), `assign-${randomUUID()}`, principalId],
    );
    await dataSource.query(
      `INSERT INTO a2_workforce_sessions
         (id, principal_id, issuer, subject, token_hash, audience, status, assurance_level, roles,
          scopes, assertion_evidence, authenticated_at, issued_at, expires_at, last_seen_at,
          revoked_at, revoke_reason)
       VALUES ($1,$2,'test','sub',$3,'workforce-admin',$4::varchar,'MFA','[]'::jsonb,'[]'::jsonb,
               '{}'::jsonb,NOW(),NOW(),NOW()+($5::int * INTERVAL '1 minute'),NOW(),
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE NOW() END,
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE 'test' END)`,
      [randomUUID(), principalId, sha256(token), status, opts.expiresInMinutes ?? 60],
    );
    return token;
  }

  async function createCustomerWithSession(): Promise<{ customerId: string; token: string }> {
    const { customerId } = await createEligibleCustomer(dataSource, evidence);
    const credential = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [customerId, `placeholder-${randomUUID()}`],
    );
    const token = `customer-token-${randomUUID()}`;
    const inserted = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO authentication_sessions
         (customer_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'customer-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [customerId, credential[0]!.id, sha256(token)],
    );
    await dataSource.query(`UPDATE authentication_sessions SET lineage_id = id WHERE id = $1`, [
      inserted[0]!.id,
    ]);
    return { customerId, token };
  }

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

  const agentPost = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const staffPost = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/internal/notifications/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  // ── Happy path first, so later refusals are proven against a working endpoint ─────────────

  it('an authenticated agent registers its own destination and the row is correctly owned', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId);
    const installationId = randomUUID();

    const res = await agentPost(token, { installationId, token: LIVE_TOKEN('http-agent') });
    expect(res.status).toBe(201);

    const rows = await dataSource.query<
      Array<{ agent_id: string; app_scope: string; platform: string; customer_id: null }>
    >(
      `SELECT agent_id, app_scope, platform, customer_id FROM push_device_tokens
        WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      agent_id: agentId,
      app_scope: 'AGENT_ANDROID',
      platform: 'ANDROID',
      customer_id: null,
    });
    // The raw token never comes back.
    expect(JSON.stringify(res.body)).not.toContain(LIVE_TOKEN('http-agent'));
  });

  it('a staff browser destination is REFUSED while registration is closed', async () => {
    // ARENA 22 round 8 — the STAFF_WEB fail-closed guard. This test previously asserted 201, which
    // was correct at the time: the guard did not exist and "no browser client ships yet" was the
    // only thing standing between this route and a bearer-bound browser destination. That was not
    // an acceptable control, so the route now refuses and this test pins the refusal.
    const principalId = `staff-${randomUUID()}`;
    const token = await mintStaffSession(principalId);
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('http-staff') });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STAFF_WEB_BINDING_NOT_AVAILABLE');
    // The refusal is not a soft failure: nothing may be written.
    expect(await countRows(installationId)).toBe(0);
  });

  // ── Wrong principal ──────────────────────────────────────────────────────────────────────

  it('a CUSTOMER token is refused on the agent surface and writes nothing', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();

    const res = await agentPost(token, { installationId, token: LIVE_TOKEN('cust-on-agent') });
    expect([401, 403]).toContain(res.status);
    expect(await countRows(installationId)).toBe(0);
  });

  it('a CUSTOMER token is refused on the staff surface and writes nothing', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('cust-on-staff') });
    expect([401, 403]).toContain(res.status);
    expect(await countRows(installationId)).toBe(0);
  });

  it('an AGENT token is refused on the staff surface and writes nothing', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const agentToken = await mintAgentSession(agentId);
    const installationId = randomUUID();

    const res = await staffPost(agentToken, {
      installationId,
      token: LIVE_TOKEN('agent-on-staff'),
    });
    expect([401, 403]).toContain(res.status);
    expect(await countRows(installationId)).toBe(0);
  });

  it('a STAFF token cannot reach the agent surface', async () => {
    const principalId = `staff-${randomUUID()}`;
    const staffToken = await mintStaffSession(principalId);
    const installationId = randomUUID();

    const res = await agentPost(staffToken, {
      installationId,
      token: LIVE_TOKEN('staff-on-agent'),
    });
    expect([401, 403]).toContain(res.status);
    expect(await countRows(installationId)).toBe(0);
  });

  it('an unauthenticated request is refused on both surfaces', async () => {
    const installationId = randomUUID();
    const body = { installationId, token: LIVE_TOKEN('anon') };

    const agentRes = await request(app.getHttpServer())
      .post('/api/v1/agents/me/push-tokens')
      .send(body);
    expect(agentRes.status).toBe(401);

    const staffRes = await request(app.getHttpServer())
      .post('/api/v1/internal/notifications/me/push-tokens')
      .send(body);
    expect(staffRes.status).toBe(401);

    expect(await countRows(installationId)).toBe(0);
  });

  // ── Session state: missing, expired, revoked ────────────────────────────────────────────

  it('a REVOKED agent session is refused and writes nothing', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId, { status: 'REVOKED' });
    const installationId = randomUUID();

    const res = await agentPost(token, { installationId, token: LIVE_TOKEN('revoked-agent') });
    expect(res.status).toBe(401);
    expect(await countRows(installationId)).toBe(0);
  });

  it('an EXPIRED agent session is refused and writes nothing', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId, { expiresInMinutes: -1 });
    const installationId = randomUUID();

    const res = await agentPost(token, { installationId, token: LIVE_TOKEN('expired-agent') });
    expect(res.status).toBe(401);
    expect(await countRows(installationId)).toBe(0);
  });

  it('a REVOKED workforce session is refused and writes nothing', async () => {
    const principalId = `staff-${randomUUID()}`;
    const token = await mintStaffSession(principalId, { status: 'REVOKED' });
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('revoked-staff') });
    expect(res.status).toBe(401);
    expect(await countRows(installationId)).toBe(0);
  });

  it('an EXPIRED workforce session is refused and writes nothing', async () => {
    const principalId = `staff-${randomUUID()}`;
    const token = await mintStaffSession(principalId, { expiresInMinutes: -1 });
    const installationId = randomUUID();

    const res = await staffPost(token, { installationId, token: LIVE_TOKEN('expired-staff') });
    expect(res.status).toBe(401);
    expect(await countRows(installationId)).toBe(0);
  });

  it('a forged bearer token is refused on both surfaces', async () => {
    const installationId = randomUUID();
    const body = { installationId, token: LIVE_TOKEN('forged') };

    expect((await agentPost(`forged-${randomUUID()}`, body)).status).toBe(401);
    expect((await staffPost(`forged-${randomUUID()}`, body)).status).toBe(401);
    expect(await countRows(installationId)).toBe(0);
  });

  // ── Body fields that must not be accepted ───────────────────────────────────────────────

  it('an agent cannot name another agent as the owner in the body', async () => {
    const victim = await createAgent();
    const attacker = await createAgent();
    await createAgentCredential(attacker);
    const token = await mintAgentSession(attacker);
    const installationId = randomUUID();

    const res = await agentPost(token, {
      installationId,
      token: LIVE_TOKEN('smuggle-agent'),
      agentId: victim,
    });
    // forbidNonWhitelisted: an unknown field is a 400, not a silent override.
    expect(res.status).toBe(400);
    expect(await countRows(installationId)).toBe(0);
  });

  it('a staff principal cannot name another principal as the owner in the body', async () => {
    const victim = `staff-victim-${randomUUID()}`;
    const attacker = `staff-attacker-${randomUUID()}`;
    const token = await mintStaffSession(attacker);
    const installationId = randomUUID();

    const res = await staffPost(token, {
      installationId,
      token: LIVE_TOKEN('smuggle-staff'),
      staffPrincipalId: victim,
      principalId: victim,
    });
    expect(res.status).toBe(400);
    expect(await countRows(installationId)).toBe(0);
  });

  it('an application scope cannot be supplied by the client on either surface', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const agentToken = await mintAgentSession(agentId);
    const principalId = `staff-${randomUUID()}`;
    const staffToken = await mintStaffSession(principalId);

    const agentInstall = randomUUID();
    const agentRes = await agentPost(agentToken, {
      installationId: agentInstall,
      token: LIVE_TOKEN('scope-agent'),
      appScope: 'STAFF_WEB',
    });
    expect(agentRes.status).toBe(400);
    expect(await countRows(agentInstall)).toBe(0);

    const staffInstall = randomUUID();
    const staffRes = await staffPost(staffToken, {
      installationId: staffInstall,
      token: LIVE_TOKEN('scope-staff'),
      appScope: 'AGENT_ANDROID',
    });
    expect(staffRes.status).toBe(400);
    expect(await countRows(staffInstall)).toBe(0);
  });

  it('a session id supplied in the body is rejected rather than trusted', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId);
    const installationId = randomUUID();

    const res = await agentPost(token, {
      installationId,
      token: LIVE_TOKEN('smuggle-session'),
      sessionId: randomUUID(),
    });
    expect(res.status).toBe(400);
    expect(await countRows(installationId)).toBe(0);
  });

  // ── The send capability is SHIPPED UNGRANTED ───────────────────────────────────────────

  it('the workforce send surface refuses every caller while the capability is ungranted', async () => {
    // `notification.agent_send` / `notification.staff_send` are proposals. These routes exist and
    // must refuse for an ordinary authenticated workforce principal, a PRIVILEGED one, and the
    // owner of a registered destination alike.
    const principalId = `staff-${randomUUID()}`;
    const token = await mintStaffSession(principalId);
    const agentId = await createAgent();

    for (const path of [
      `/api/v1/internal/notifications/workforce-push/agents/${agentId}/previews`,
      `/api/v1/internal/notifications/workforce-push/staff/${principalId}/previews`,
    ]) {
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'This must never be sent.' });
      expect(res.status).toBe(403);
    }

    const confirm = await request(app.getHttpServer())
      .post(`/api/v1/internal/notifications/workforce-push/agents/previews/${randomUUID()}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send();
    expect(confirm.status).toBe(403);

    // And nothing was recorded anywhere.
    const rows = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM workforce_push_send_previews`,
    );
    expect(rows[0]!.n).toBe('0');
  });

  it('an AGENT or CUSTOMER token cannot even reach the workforce send surface', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const agentToken = await mintAgentSession(agentId);
    const { token: customerToken } = await createCustomerWithSession();

    for (const token of [agentToken, customerToken]) {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/internal/notifications/workforce-push/staff/${randomUUID()}/previews`)
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'no' });
      expect([401, 403]).toContain(res.status);
    }
  });

  // ── Malformed input is refused, not stored ─────────────────────────────────────────────

  it('a non-UUID installation id is a validation error, not a 500', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId);

    const res = await agentPost(token, {
      installationId: 'not-a-uuid',
      token: LIVE_TOKEN('bad-install'),
    });
    expect(res.status).toBe(400);
    expect(await countRows()).toBe(0);
  });

  it('a token with an illegal character class is a validation error', async () => {
    const agentId = await createAgent();
    await createAgentCredential(agentId);
    const token = await mintAgentSession(agentId);
    const installationId = randomUUID();

    const res = await agentPost(token, {
      installationId,
      token: `${'a'.repeat(30)} has spaces and /slashes/`,
    });
    expect(res.status).toBe(400);
    expect(await countRows(installationId)).toBe(0);
  });

  // ── Listing and revocation over HTTP ───────────────────────────────────────────────────

  it('listing returns only the caller own rows and never the raw token', async () => {
    const agentA = await createAgent();
    await createAgentCredential(agentA);
    const tokenA = await mintAgentSession(agentA);
    const agentB = await createAgent();
    await createAgentCredential(agentB);
    const tokenB = await mintAgentSession(agentB);

    const rawA = LIVE_TOKEN('list-http-a');
    const rawB = LIVE_TOKEN('list-http-b');
    await agentPost(tokenA, { installationId: randomUUID(), token: rawA }).expect(201);
    await agentPost(tokenB, { installationId: randomUUID(), token: rawB }).expect(201);

    const res = await request(app.getHttpServer())
      .get('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].appScope).toBe('AGENT_ANDROID');
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(rawA);
    expect(serialized).not.toContain(rawB);
  });

  it('another agent cannot retire a destination by supplying its installation id', async () => {
    const victim = await createAgent();
    await createAgentCredential(victim);
    const victimToken = await mintAgentSession(victim);
    const installationId = randomUUID();
    await agentPost(victimToken, { installationId, token: LIVE_TOKEN('victim-http') }).expect(201);

    const attacker = await createAgent();
    await createAgentCredential(attacker);
    const attackerToken = await mintAgentSession(attacker);

    const res = await request(app.getHttpServer())
      .delete('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({ installationId });

    // No 5xx, and crucially no revocation: an installation id is a claim, not proof of ownership.
    expect(res.status).toBeLessThan(300);
    const rows = await dataSource.query<Array<{ revoked_at: Date | null; agent_id: string }>>(
      `SELECT revoked_at, agent_id FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(rows[0]!.revoked_at).toBeNull();
    expect(rows[0]!.agent_id).toBe(victim);

    // And the legitimate owner CAN retire it, proving revocation works at all.
    await request(app.getHttpServer())
      .delete('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${victimToken}`)
      .send({ installationId })
      .expect(200);
    const after = await dataSource.query<Array<{ revoked_at: Date | null }>>(
      `SELECT revoked_at FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(after[0]!.revoked_at).not.toBeNull();
  });

  it('a legitimate same-device account switch requires the BINDING SECRET', async () => {
    // CORRECTED CONTRACT. This previously treated "second agent presents the same FCM token with
    // its own session" as a legitimate reassignment. A token is a bearer secret that leaks, so it
    // authorizes nothing; the binding secret issued at first registration is the evidence.
    const first = await createAgent();
    await createAgentCredential(first);
    const firstToken = await mintAgentSession(first);
    const installationId = randomUUID();
    const deviceToken = LIVE_TOKEN('switch-device');

    const created = await agentPost(firstToken, { installationId, token: deviceToken }).expect(201);
    const bindingSecret = created.body.bindingSecretIssued as string;
    expect(typeof bindingSecret).toBe('string');

    const second = await createAgent();
    await createAgentCredential(second);
    const secondToken = await mintAgentSession(second);

    // Without the secret: refused, first agent keeps the destination.
    await agentPost(secondToken, { installationId, token: deviceToken }).expect(409);

    // With the secret: legitimate handover.
    await agentPost(secondToken, { installationId, token: deviceToken, bindingSecret }).expect(201);

    const rows = await dataSource.query<
      Array<{ agent_id: string; revoked_at: Date | null; revoked_reason: string | null }>
    >(
      `SELECT agent_id, revoked_at, revoked_reason FROM push_device_tokens
        WHERE installation_id = $1::uuid ORDER BY registered_at`,
      [installationId],
    );
    expect(rows).toHaveLength(2);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(second);
    // The departing agent's row is retained as evidence, explicitly labelled as a switch.
    const departed = rows.find((row) => row.revoked_at !== null)!;
    expect(departed.agent_id).toBe(first);
    expect(departed.revoked_reason).toBe('ACCOUNT_SWITCH');
  });
});
