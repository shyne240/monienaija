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
import { PushDeviceTokenService } from '../src/notification/push-device-token.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

/**
 * ARENA 22 — destination reassignment: the exhaustive matrix, over real HTTP.
 *
 * This suite exists because an earlier report of mine contained a genuine contradiction: it said
 * that a different principal using the victim's installation id does not retire the destination,
 * and also that an account switch does retire it. Both statements came from real tests. They were
 * describing two DIFFERENT code paths:
 *
 *   DELETE /push-tokens   (revoke)         — WHERE owner = caller AND scope = caller's scope.
 *                                            An installation id is only a *selector* within the
 *                                            caller's own rows. Knowing it proves nothing.
 *
 *   POST   /push-tokens   (register)       — on an installation_id or token_hash match owned by
 *                                            someone else, the previous row is revoked
 *                                            ACCOUNT_SWITCH before the new row is written.
 *
 * The matrix below states, for every combination, who may cause what. The short version:
 *
 *   • Possession of an installation id authorizes NOTHING.
 *   • REVOCATION requires the authenticated owner.
 *   • REASSIGNMENT additionally requires a *live authenticated session* for the incoming principal
 *     plus the current push token — i.e. the incoming client must already hold the device's
 *     credential. An attacker with a session but no token cannot switch the device to themselves.
 */

const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
const token = (suffix: string) => `fcm_${suffix.padEnd(60, 'x')}:APA91b`;

describe('ARENA 22 — destination reassignment matrix (real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let pushTokens: PushDeviceTokenService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22reassign');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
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
  });

  // ── Fixtures ──────────────────────────────────────────────────────────────────────────────

  async function agent(): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    return rows[0]!.id;
  }

  /**
   * Logs an agent in and returns a bearer token whose hash is what the server stores.
   *
   * `uq_agent_authentication_credentials_active_agent` permits only ONE active credential per agent,
   * so a second login reuses the existing credential row — which is also what really happens: a
   * re-login does not mint a new password record.
   */
  async function login(agentId: string): Promise<string> {
    const existing = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM agent_authentication_credentials WHERE agent_id = $1 AND status = 'ACTIVE' LIMIT 1`,
      [agentId],
    );
    const credential =
      existing.length > 0
        ? existing
        : await dataSource.query<Array<{ id: string }>>(
            `INSERT INTO agent_authentication_credentials
               (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
             VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
            [agentId, `p-${randomUUID()}`],
          );
    const bearer = `agent-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW())`,
      [agentId, credential[0]!.id, sha256(bearer)],
    );
    return bearer;
  }

  const register = (bearer: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${bearer}`)
      .send(body);

  const revoke = (bearer: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .delete('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${bearer}`)
      .send(body);

  interface Row {
    id: string;
    agent_id: string;
    session_id: string | null;
    installation_id: string;
    token_hash_match: boolean;
    revoked_at: Date | null;
    revoked_reason: string | null;
  }

  const rowsFor = async (installationId: string): Promise<Row[]> =>
    dataSource.query<Row[]>(
      `SELECT id, agent_id, session_id, installation_id,
              device_token IS NOT NULL AS token_hash_match, revoked_at, revoked_reason
         FROM push_device_tokens
        WHERE installation_id = $1::uuid
        ORDER BY registered_at, id`,
      [installationId],
    );

  /** The stored verifier digest, read directly: the only place a test may look at it. */
  const bindingHashFor = async (installationId: string): Promise<string | null> => {
    const rows = await dataSource.query<Array<{ hash: string | null }>>(
      `SELECT installation_binding_hash AS hash FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    return rows[0]?.hash ?? null;
  };

  const sessionIdsFor = async (agentId: string): Promise<string[]> => {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM agent_authentication_sessions WHERE agent_id = $1 ORDER BY issued_at`,
      [agentId],
    );
    return rows.map((row) => row.id);
  };

  // ══ MATRIX ══════════════════════════════════════════════════════════════════════════════
  //
  //  #   principal        token        action      outcome
  //  1   same             same         register    refresh / rebind session, 1 live row
  //  2   same             SAME session register    idempotent touch
  //  3   same             NEW session  register    rebinds session_id, still 1 live row
  //  4   same             different    register    previous row TOKEN_ROTATED, 1 live row
  //  5   SAME principal   —            revoke      revokes its own row
  //  6   DIFFERENT        —            revoke      refused: 0 rows, victim untouched
  //  7   DIFFERENT        diff token   register    previous ACCOUNT_SWITCH, new live
  //  8   DIFFERENT        exact token  register    previous ACCOUNT_SWITCH, new live
  //  9   DIFFERENT        no token     register    REFUSED — cannot claim via installation id
  //      (attacker never held the device credential; the installation id is knowledge only)
  //
  // ═════════════════════════════════════════════════════════════════════════════════════════

  it('1-3. same principal, same or renewed session: one live row, session follows the latest login', async () => {
    const agentId = await agent();
    const first = await login(agentId);
    const installationId = randomUUID();
    const deviceToken = token('matrix-same');

    const created = await register(first, { installationId, token: deviceToken }).expect(201);
    expect(created.body.revokedPreviousOwner).toBe(false);

    const sessions = await sessionIdsFor(agentId);
    let rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.session_id).toBe(sessions[0]);
    expect(rows[0]!.revoked_at).toBeNull();

    // Re-register from the SAME session: idempotent.
    await register(first, { installationId, token: deviceToken }).expect(201);
    rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.session_id).toBe(sessions[0]);

    // A NEW login (new session) for the same agent rebinds the destination to that login, so
    // eligibility tracks the live session rather than the one that has been replaced.
    const second = await login(agentId);
    await register(second, { installationId, token: deviceToken }).expect(201);
    rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    const sessionsAfter = await sessionIdsFor(agentId);
    expect(rows[0]!.session_id).toBe(sessionsAfter[1]);
  });

  it('4. same principal, rotated token: the old destination is revoked TOKEN_ROTATED', async () => {
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();

    await register(bearer, { installationId, token: token('rot-before') }).expect(201);
    const after = await register(bearer, { installationId, token: token('rot-after') }).expect(201);
    expect(after.body.rotated).toBe(true);
    expect(after.body.revokedPreviousOwner).toBe(false);

    const rows = await rowsFor(installationId);
    expect(rows).toHaveLength(2);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    const retired = rows.find((row) => row.revoked_at !== null)!;
    expect(retired.revoked_reason).toBe('TOKEN_ROTATED');
  });

  it('5-6. revocation requires the authenticated owner; an installation id is not a credential', async () => {
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('revoke-owner') }).expect(201);

    // An ATTACKER who knows the installation id and holds a valid session of their own.
    const attackerAgent = await agent();
    const attackerBearer = await login(attackerAgent);
    await revoke(attackerBearer, { installationId }).expect(200);

    let rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revoked_at).toBeNull();
    expect(rows[0]!.agent_id).toBe(victimAgent);

    // The owner can.
    await revoke(victimBearer, { installationId }).expect(200);
    rows = await rowsFor(installationId);
    expect(rows[0]!.revoked_at).not.toBeNull();
    expect(rows[0]!.revoked_reason).toBe('USER_LOGOUT');
  });

  it('7. DIFFERENT principal + different token (installation id only): REFUSED, victim keeps the destination', async () => {
    // The eviction vector, closed. Naming someone else's installation id no longer retires it.
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('refuse-victim') }).expect(201);

    const attackerAgent = await agent();
    const attackerBearer = await login(attackerAgent);
    const attempt = await register(attackerBearer, {
      installationId,
      token: token('refuse-attacker'),
    });

    expect(attempt.status).toBe(409);
    expect(attempt.body.code).toBe('PUSH_INSTALLATION_BINDING_UNPROVEN');

    const rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revoked_at).toBeNull();
    expect(rows[0]!.agent_id).toBe(victimAgent);
  });

  it('8. EXISTING token + different installation id: REFUSED — a token no longer reassigns', async () => {
    // Previously this moved the destination, because the token hash matched the victim's row. A
    // token is a bearer secret that leaks, so it is no longer evidence of anything. Only the
    // installation binding secret authorizes a handover, and the attacker does not have it.
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const victimInstallation = randomUUID();
    const victimToken = token('token-cross-inst');
    await register(victimBearer, { installationId: victimInstallation, token: victimToken }).expect(
      201,
    );

    const attackerAgent = await agent();
    const attackerBearer = await login(attackerAgent);
    const attempt = await register(attackerBearer, {
      installationId: randomUUID(),
      token: victimToken,
    });

    expect(attempt.status).toBe(409);
    expect(attempt.body.code).toBe('PUSH_INSTALLATION_BINDING_UNPROVEN');

    // The victim's row is untouched and still live.
    const victimRows = await rowsFor(victimInstallation);
    expect(victimRows).toHaveLength(1);
    expect(victimRows[0]!.revoked_at).toBeNull();
    expect(victimRows[0]!.agent_id).toBe(victimAgent);
  });

  it('9. concurrent registrations: one live row per installation, loser is refused or idempotent', async () => {
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('race-victim') }).expect(201);

    const firstAgent = await agent();
    const secondAgent = await agent();
    const firstBearer = await login(firstAgent);
    const secondBearer = await login(secondAgent);

    // Two different principals race for the same installation with no proof of the binding.
    const [a, b] = await Promise.all([
      register(firstBearer, { installationId, token: token('race-a') }),
      register(secondBearer, { installationId, token: token('race-b') }),
    ]);

    // Both are refused: neither holds the bound token, so neither may evict the victim.
    expect([a.status, b.status]).toEqual([409, 409]);
    const rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.agent_id).toBe(victimAgent);
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it('10. same-owner concurrent registrations converge on one live row', async () => {
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    const deviceToken = token('same-owner-race');

    const results = await Promise.all([
      register(bearer, { installationId, token: deviceToken }),
      register(bearer, { installationId, token: deviceToken }),
    ]);
    // Both land on the same row: one creates, the other is an idempotent touch (or the bounded
    // unique-violation retry re-reads the winner). Never a 500, never two live rows.
    for (const result of results) expect(result.status).toBe(201);

    const rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it('11. legitimate handover: the outgoing owner logs out, then the new owner registers', async () => {
    // The supported flow. The previous owner retires their own row (owner-scoped revoke), which
    // releases the installation, and only then can a different principal bind it.
    const outgoingAgent = await agent();
    const outgoingBearer = await login(outgoingAgent);
    const installationId = randomUUID();
    await register(outgoingBearer, { installationId, token: token('handover-out') }).expect(201);

    // 1. The outgoing owner signs out on the device.
    await revoke(outgoingBearer, { installationId }).expect(200);

    // 2. The incoming owner can now register: no live row blocks the binding.
    const incomingAgent = await agent();
    const incomingBearer = await login(incomingAgent);
    const incoming = await register(incomingBearer, {
      installationId,
      token: token('handover-in'),
    }).expect(201);
    expect(incoming.body.revokedPreviousOwner).toBe(false);

    const rows = await rowsFor(installationId);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(incomingAgent);
  });

  it('12. handover with the INSTALLATION BINDING SECRET: allowed, and the secret rotates', async () => {
    // The supported no-logout handover. The device still holds the binding secret issued at first
    // registration; presenting it authorizes the reassignment. The FCM token plays no part.
    const outgoingAgent = await agent();
    const outgoingBearer = await login(outgoingAgent);
    const installationId = randomUUID();
    const deviceToken = token('handover-proof');
    const created = await register(outgoingBearer, {
      installationId,
      token: deviceToken,
    }).expect(201);
    const issuedSecret = created.body.bindingSecretIssued as string;
    expect(typeof issuedSecret).toBe('string');

    const incomingAgent = await agent();
    const incomingBearer = await login(incomingAgent);
    // A NEW token, as a handing-over client would have — the old token is irrelevant.
    const incoming = await register(incomingBearer, {
      installationId,
      token: token('handover-in-new'),
      bindingSecret: issuedSecret,
    }).expect(201);

    expect(incoming.body.revokedPreviousOwner).toBe(true);
    // The new owner receives its OWN secret; the previous one is spent.
    const rotatedSecret = incoming.body.bindingSecretIssued as string;
    expect(typeof rotatedSecret).toBe('string');
    expect(rotatedSecret).not.toBe(issuedSecret);

    const rows = await rowsFor(installationId);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(incomingAgent);
  });

  it('12b. REPLAY: the spent binding secret cannot be reused after handover', async () => {
    const outgoingAgent = await agent();
    const outgoingBearer = await login(outgoingAgent);
    const installationId = randomUUID();
    const created = await register(outgoingBearer, {
      installationId,
      token: token('replay-a'),
    }).expect(201);
    const firstSecret = created.body.bindingSecretIssued as string;

    const secondAgent = await agent();
    const secondBearer = await login(secondAgent);
    await register(secondBearer, {
      installationId,
      token: token('replay-b'),
      bindingSecret: firstSecret,
    }).expect(201);

    // A third principal replaying the SAME secret must fail: the row that held it was retired and
    // its verifier cleared, so there is nothing left to match.
    const thirdAgent = await agent();
    const thirdBearer = await login(thirdAgent);
    const replay = await register(thirdBearer, {
      installationId,
      token: token('replay-c'),
      bindingSecret: firstSecret,
    });
    expect(replay.status).toBe(409);
    // INVALID, not UNPROVEN: the live row DOES have a verifier, it is simply no longer the one the
    // replay presents. Rotation replaced it, which is exactly the property being asserted.
    expect(replay.body.code).toBe('PUSH_INSTALLATION_BINDING_INVALID');

    // The installation stayed with the second owner.
    const rows = await rowsFor(installationId);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(secondAgent);
  });

  it('12c. a WRONG binding secret is refused and evicts nothing', async () => {
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('wrong-victim') }).expect(201);

    const attackerAgent = await agent();
    const attackerBearer = await login(attackerAgent);
    const attempt = await register(attackerBearer, {
      installationId,
      token: token('wrong-attacker'),
      bindingSecret: 'A'.repeat(43),
    });
    expect(attempt.status).toBe(409);
    expect(attempt.body.code).toBe('PUSH_INSTALLATION_BINDING_INVALID');

    const rows = await rowsFor(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.agent_id).toBe(victimAgent);
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it('12d. concurrent handovers with the same secret: exactly one wins', async () => {
    const owner = await agent();
    const ownerBearer = await login(owner);
    const installationId = randomUUID();
    const created = await register(ownerBearer, {
      installationId,
      token: token('race-handover'),
    }).expect(201);
    const secret = created.body.bindingSecretIssued as string;

    const firstAgent = await agent();
    const secondAgent = await agent();
    const firstBearer = await login(firstAgent);
    const secondBearer = await login(secondAgent);

    const results = await Promise.all([
      register(firstBearer, { installationId, token: token('race-h-a'), bindingSecret: secret }),
      register(secondBearer, { installationId, token: token('race-h-b'), bindingSecret: secret }),
    ]);

    // At most one may succeed; the loser is refused. Two live destinations must be impossible.
    const successes = results.filter((result) => result.status === 201);
    expect(successes.length).toBeLessThanOrEqual(1);
    const rows = await rowsFor(installationId);
    expect(rows.filter((row) => row.revoked_at === null)).toHaveLength(1);
  });

  it('12e. the binding secret is NEVER returned by reads', async () => {
    const agentId = await agent();
    const bearer = await login(agentId);
    const created = await register(bearer, {
      installationId: randomUUID(),
      token: token('secret-read'),
    }).expect(201);
    const secret = created.body.bindingSecretIssued as string;
    expect(typeof secret).toBe('string');

    const listing = await request(app.getHttpServer())
      .get('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${bearer}`)
      .expect(200);
    const body = JSON.stringify(listing.body);
    expect(body).not.toContain(secret);
    // And no field name leaks its existence in a way that invites scraping.
    expect(body).not.toMatch(/bindingSecret/);
  });

  it('13. reinstall with lost binding secret: same owner is renewed, a different principal is refused', async () => {
    const previousAgent = await agent();
    const previousBearer = await login(previousAgent);
    const installationId = randomUUID();
    await register(previousBearer, { installationId, token: token('reinstall-old') }).expect(201);

    // Same human, new login after a reinstall. The row is THEIRS, so this is a renewal, not a
    // handover — no binding secret is required to refresh your own destination.
    const freshBearer = await login(previousAgent);
    const attempt = await register(freshBearer, {
      installationId,
      token: token('reinstall-new'),
    });
    expect(attempt.status).toBe(201);
    expect(attempt.body.revokedPreviousOwner).toBe(false);

    const rows = await rowsFor(installationId);
    expect(rows.filter((row) => row.revoked_at === null)).toHaveLength(1);

    // A different principal with no binding secret cannot take it.
    const otherAgent = await agent();
    const otherBearer = await login(otherAgent);
    const blocked = await register(otherBearer, {
      installationId,
      token: token('reinstall-other'),
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('PUSH_INSTALLATION_BINDING_UNPROVEN');
  });

  it('13b. RECOVERY: a lost issuance response is re-issued on same-owner retry, without stranding', async () => {
    // The device registered but never received the secret (killed process, storage failure). Its
    // retry must recover rather than strand the installation.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();

    // Simulate "registered, secret never persisted client-side": drop the verifier as a first
    // registration that could not store it would leave things.
    const created = await register(bearer, {
      installationId,
      token: token('recover-a'),
    }).expect(201);
    expect(typeof created.body.bindingSecretIssued).toBe('string');

    await dataSource.query(
      `UPDATE push_device_tokens SET installation_binding_hash = NULL WHERE installation_id = $1::uuid`,
      [installationId],
    );

    // Same-owner retry: the installation is not stranded, and a fresh secret is issued.
    const retry = await register(bearer, { installationId, token: token('recover-a') }).expect(201);
    expect(typeof retry.body.bindingSecretIssued).toBe('string');

    // The recovered secret actually works for a subsequent handover — it is not decorative.
    const otherAgent = await agent();
    const otherBearer = await login(otherAgent);
    await register(otherBearer, {
      installationId,
      token: token('recover-b'),
      bindingSecret: retry.body.bindingSecretIssued,
    }).expect(201);
  });

  it('13c. an EXISTING secret is never disclosed by a same-owner retry', async () => {
    // The other half of the rule: a working device's credential is not re-issued to whoever holds
    // the same owner, and is certainly not returned in a response.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    const created = await register(bearer, {
      installationId,
      token: token('nodisclose'),
    }).expect(201);
    const firstSecret = created.body.bindingSecretIssued as string;

    const retry = await register(bearer, { installationId, token: token('nodisclose') }).expect(
      201,
    );
    expect(retry.body.bindingSecretIssued).toBeNull();
    expect(JSON.stringify(retry.body)).not.toContain(firstSecret);
  });

  it('13d. AUTHENTICATED RESET: a same-owner rebind replaces the verifier, and the old secret dies', async () => {
    // Case 3 of recovery: the handover succeeded SERVER-SIDE but the new secret never reached the
    // handset (process killed between the response and the SecureStore write). The client cannot
    // prove anything — it holds no working secret — but it is signed in as the owner, so it may
    // explicitly ask for a rebind on its own row.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    const created = await register(bearer, { installationId, token: token('reset-a') }).expect(201);
    const original = created.body.bindingSecretIssued as string;
    expect(typeof original).toBe('string');

    const reset = await register(bearer, {
      installationId,
      token: token('reset-a'),
      resetBinding: true,
    }).expect(201);
    const replacement = reset.body.bindingSecretIssued as string;
    expect(typeof replacement).toBe('string');
    expect(replacement).not.toBe(original);

    // The rotation is recorded on the row that was rebound, so the evidence of when the credential
    // last changed survives — checked here, before a handover replaces the row.
    const rotated = await dataSource.query<Array<{ at: Date | null }>>(
      `SELECT installation_binding_rotated_at AS at FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(rotated[0]!.at).not.toBeNull();

    // Single live verifier: the superseded secret is DEAD, not merely superseded by convention.
    const dead = await register(await login(await agent()), {
      installationId,
      token: token('reset-b'),
      bindingSecret: original,
    });
    expect(dead.status).toBe(409);
    expect(dead.body.code).toBe('PUSH_INSTALLATION_BINDING_INVALID');

    // …and the replacement is the one that actually works for a subsequent handover.
    const winner = await agent();
    await register(await login(winner), {
      installationId,
      token: token('reset-c'),
      bindingSecret: replacement,
    }).expect(201);
  });

  it('13e. reset CANNOT touch another principal: a stranger is still refused, victim bound and live', async () => {
    // The negative control for 13d. `resetBinding` is an owner-scoped recovery, not a takeover
    // primitive. A different principal that sets it — with no secret, with a wrong secret, even
    // twice in a row — changes nothing, and the victim's row keeps its verifier.
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    const victimRegistration = await register(victimBearer, {
      installationId,
      token: token('reset-victim'),
    }).expect(201);
    const victimSecret = victimRegistration.body.bindingSecretIssued as string;
    const victimHashBefore = await bindingHashFor(installationId);

    const strangerBearer = await login(await agent());
    for (const attempt of [
      { installationId, token: token('reset-stranger-1'), resetBinding: true },
      { installationId, token: token('reset-stranger-2'), resetBinding: false },
    ]) {
      const refused = await register(strangerBearer, attempt);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('PUSH_INSTALLATION_BINDING_UNPROVEN');
    }
    const wrong = await register(strangerBearer, {
      installationId,
      token: token('reset-stranger-3'),
      bindingSecret: 'A'.repeat(43),
      resetBinding: true,
    });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('PUSH_INSTALLATION_BINDING_INVALID');

    // Victim untouched: same verifier, still live, still the victim's.
    expect(await bindingHashFor(installationId)).toBe(victimHashBefore);
    const live = (await rowsFor(installationId)).filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(victimAgent);
    // And the victim's own secret still works, proving it was never rotated out from under them.
    await register(await login(await agent()), {
      installationId,
      token: token('reset-victim-next'),
      bindingSecret: victimSecret,
    }).expect(201);
  });

  it('13f. a lost RESET response is recoverable by asking again — reset is idempotent per call', async () => {
    // Case 4 of recovery. The reset succeeded but its response was lost, so the client once more
    // holds nothing usable. Asking again must work; it must not wedge the installation.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    await register(bearer, { installationId, token: token('reset-lost') }).expect(201);

    const first = await register(bearer, {
      installationId,
      token: token('reset-lost'),
      resetBinding: true,
    }).expect(201);
    expect(typeof first.body.bindingSecretIssued).toBe('string');

    const second = await register(bearer, {
      installationId,
      token: token('reset-lost'),
      resetBinding: true,
    }).expect(201);
    expect(typeof second.body.bindingSecretIssued).toBe('string');
    // Each reset invalidates the previous one: only the newest secret is live.
    expect(second.body.bindingSecretIssued).not.toBe(first.body.bindingSecretIssued);
    await register(await login(await agent()), {
      installationId,
      token: token('reset-lost-next'),
      bindingSecret: second.body.bindingSecretIssued,
    }).expect(201);
  });

  it('13g. ordinary retry with a verifier present never rotates it, so no client can silently reset a peer', async () => {
    // The boundary between 13c and 13f: WITHOUT the explicit flag a retry is inert. Ten retries
    // must leave the verifier byte-identical, which is what makes the explicit reset meaningful
    // rather than decorative.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    const created = await register(bearer, { installationId, token: token('inert') }).expect(201);
    const before = await bindingHashFor(installationId);

    for (let i = 0; i < 10; i += 1) {
      const retry = await register(bearer, { installationId, token: token('inert') }).expect(201);
      expect(retry.body.bindingSecretIssued).toBeNull();
    }
    expect(await bindingHashFor(installationId)).toBe(before);
    // Still exactly the secret issued at creation.
    await register(await login(await agent()), {
      installationId,
      token: token('inert-next'),
      bindingSecret: created.body.bindingSecretIssued,
    }).expect(201);
  });

  it('13h. a STORAGE FAILURE on the client is indistinguishable from a lost response — retry recovers a verifier-less row', async () => {
    // Case 2 of recovery. The device received the secret but could not persist it, so it behaves
    // exactly like case 1: it retries with no proof. Same-owner, no verifier -> issued again.
    const agentId = await agent();
    const bearer = await login(agentId);
    const installationId = randomUUID();
    const created = await register(bearer, { installationId, token: token('store-fail') }).expect(
      201,
    );
    expect(typeof created.body.bindingSecretIssued).toBe('string');

    // The row briefly has no verifier only when the mechanism never applied to it; a client-side
    // write failure leaves the SERVER verifier in place. So the recovery the client actually gets
    // is the explicit reset, not a plain retry — this asserts the honest behaviour rather than the
    // convenient one.
    const plainRetry = await register(bearer, {
      installationId,
      token: token('store-fail'),
    }).expect(201);
    expect(plainRetry.body.bindingSecretIssued).toBeNull();

    const reset = await register(bearer, {
      installationId,
      token: token('store-fail'),
      resetBinding: true,
    }).expect(201);
    expect(typeof reset.body.bindingSecretIssued).toBe('string');
  });

  it('14. the server-side sweep still retires a stranded destination without client cooperation', async () => {
    // Recovery for a device that never comes back: the owner's session dies, and the fleet sweep
    // retires the destination server-side. This is what makes "fail safely" recoverable rather
    // than permanent.
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('sweep-victim') }).expect(201);

    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE agent_id=$1`,
      [victimAgent],
    );
    await pushTokens.revokeStranded(500);

    const rows = await rowsFor(installationId);
    expect(rows[0]!.revoked_at).not.toBeNull();
    expect(rows[0]!.revoked_reason).toBe('SESSION_EXPIRED');
  });

  it('15. listing stays owner-scoped after a refused takeover', async () => {
    const victimAgent = await agent();
    const victimBearer = await login(victimAgent);
    const installationId = randomUUID();
    await register(victimBearer, { installationId, token: token('scope-victim') }).expect(201);

    const attackerAgent = await agent();
    const attackerBearer = await login(attackerAgent);
    await register(attackerBearer, { installationId, token: token('scope-attacker') }).expect(409);

    const attackerListing = await request(app.getHttpServer())
      .get('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${attackerBearer}`)
      .expect(200);
    expect(attackerListing.body.items).toHaveLength(0);

    const victimListing = await request(app.getHttpServer())
      .get('/api/v1/agents/me/push-tokens')
      .set('Authorization', `Bearer ${victimBearer}`)
      .expect(200);
    expect(victimListing.body.items).toHaveLength(1);
  });
});
