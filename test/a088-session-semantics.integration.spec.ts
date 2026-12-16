/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any */
/**
 * A088 item 3 — session semantics: expiry vs explicit revocation.
 *
 * This suite exists because a previous report claimed "authentication requires ACTIVE AND
 * revoked_at IS NULL" while also observing that setting `revoked_at` left a token valid. Both
 * statements cannot be true, and the contradiction was published. This suite settles it by
 * observation rather than by reading code, and pins the answer so a future refactor that changes
 * which columns the bearer validator consults will fail here.
 *
 * WHAT THE CODE ACTUALLY DOES
 *
 *   AgentAuthenticationSessionService.validate()  ← the BEARER path (RuntimeAccessGuard)
 *     reads  status, audience, expires_at, agent lifecycle, credential lifecycle
 *     NEVER reads revoked_at
 *
 *   requireCashOutAgentSession()  ← shared by the MONEY endpoints only
 *     SQL: status='ACTIVE' AND revoked_at IS NULL AND audience='agent-api' AND expires_at>now()
 *          AND <credential lifecycle>
 *
 * So the two statements describe two DIFFERENT predicates on two DIFFERENT paths. `revoked_at` is
 * bookkeeping written alongside `status` by every production revoker (see
 * revokeAllForAgentInManager, which sets both in one UPDATE) and read by the money path. No
 * production code path sets one without the other, which is why this distinction has not caused a
 * defect. It is still worth pinning, because "revoked_at is enforced" is false on the bearer path.
 *
 * EXPIRY vs REVOCATION — both answer 401 "Authentication required". They are not distinguished by
 * the transport, because there is no machine-readable reason code on the 401. They ARE distinguished
 * by consequence: an expired session records an expiry-recovery hint, an explicitly revoked session
 * (sign-out) does not.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID, pbkdf2Sync, randomBytes } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { AgentAuthenticationSessionService } from '../src/agent-authentication/agent-authentication-session.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(pin, salt, 10000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

describe('A088 session semantics: expiry vs explicit revocation (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let sessionService: AgentAuthenticationSessionService;

  const PASSWORD = 'a088-session-password';

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a088session');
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
    sessionService = moduleRef.get(AgentAuthenticationSessionService);
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 60_000);

  /** An ACTIVE agent with a usable login credential and nothing else. */
  async function seedAgent(): Promise<string> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO agents (reference, status, version, created_at, updated_at)
       VALUES ($1,'ACTIVE',1,NOW(),NOW()) RETURNING id`,
      [`a088sess-${randomUUID().slice(0, 8)}`],
    );
    const agentId = rows[0]!.id;
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status,
          failed_authentication_count, account_locked, version, created_at, updated_at)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp() - INTERVAL '1 hour','ACTIVE',0,false,1,NOW(),NOW())`,
      [agentId, hashPin(PASSWORD)],
    );
    return agentId;
  }

  async function login(agentId: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/login',
      payload: { agentId, password: PASSWORD },
    });
    return { status: res.statusCode, body: res.json<{ accessToken: string; sessionId: string }>() };
  }

  async function bearerCall(token: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/me',
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: res.statusCode, body: res.json<{ message?: string }>() };
  }

  async function sessionRow(sessionId: string) {
    const rows: Array<{ status: string; revoked_at: string | null }> = await dataSource.query(
      `SELECT status, revoked_at FROM agent_authentication_sessions WHERE id=$1`,
      [sessionId],
    );
    return rows[0]!;
  }

  it('revoked_at ALONE does not invalidate a bearer token — status is the enforced column', async () => {
    const agentId = await seedAgent();
    const session = await login(agentId);
    expect(session.status).toBe(200);

    // Set revoked_at ONLY. Deliberately inconsistent with what production code writes, so that the
    // enforcement column is identifiable by elimination.
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET revoked_at = clock_timestamp() WHERE id=$1`,
      [session.body.sessionId],
    );
    const after = await sessionRow(session.body.sessionId);
    expect(after.revoked_at).not.toBeNull();
    expect(after.status).toBe('ACTIVE');

    // OBSERVED: the bearer path does not consult revoked_at, so the token still works.
    const call = await bearerCall(session.body.accessToken);
    expect(call.status).toBe(200);

    // And the service-level validator agrees.
    const validation = await sessionService.validate({ token: session.body.accessToken });
    expect(validation.valid).toBe(true);
  }, 120_000);

  it('status=REVOKED invalidates the token, and the 401 carries no machine-readable reason', async () => {
    const agentId = await seedAgent();
    const session = await login(agentId);

    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET status='REVOKED', revoked_at=clock_timestamp()
        WHERE id=$1`,
      [session.body.sessionId],
    );

    const call = await bearerCall(session.body.accessToken);
    expect(call.status).toBe(401);

    const validation = await sessionService.validate({ token: session.body.accessToken });
    expect(validation.valid).toBe(false);
    expect(validation.reason).toBe('REVOKED');

    // The transport does NOT distinguish revocation from expiry: both are this same generic 401.
    // That absence is exactly why the client cannot "just read the reason" and why the distinction
    // has to be carried by consequence (recovery hint recorded or not).
    expect(call.body.message).toBe('Authentication required');
  }, 120_000);

  it('an EXPIRED session answers the SAME 401 body as a revoked one', async () => {
    const agentId = await seedAgent();
    const session = await login(agentId);

    // Drive the real expiry transition rather than a hand-written status, so this tests the shipped
    // path. `expire()` is the method validate() itself calls when it finds a past-due session.
    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET expires_at = clock_timestamp() - INTERVAL '1 minute'
        WHERE id=$1`,
      [session.body.sessionId],
    );

    const call = await bearerCall(session.body.accessToken);
    expect(call.status).toBe(401);
    expect(call.body.message).toBe('Authentication required');

    const validation = await sessionService.validate({ token: session.body.accessToken });
    expect(validation.valid).toBe(false);
    expect(validation.reason).toBe('EXPIRED');
  }, 120_000);

  it('both states are recorded distinctly in the row, so reconciliation by audit is possible', async () => {
    const agentId = await seedAgent();
    const expired = await login(agentId);
    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET expires_at = clock_timestamp() - INTERVAL '1 minute'
        WHERE id=$1`,
      [expired.body.sessionId],
    );
    await sessionService.validate({ token: expired.body.accessToken });
    const expiredRow = await sessionRow(expired.body.sessionId);
    // The real expiry path persists EXPIRED, so the row is the durable distinguisher even though
    // the wire response is not.
    expect(expiredRow.status).toBe('EXPIRED');

    const revoked = await login(agentId);
    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET status='REVOKED', revoked_at=clock_timestamp()
        WHERE id=$1`,
      [revoked.body.sessionId],
    );
    const revokedRow = await sessionRow(revoked.body.sessionId);
    expect(revokedRow.status).toBe('REVOKED');
    expect(expiredRow.status).not.toBe(revokedRow.status);
  }, 120_000);
});
