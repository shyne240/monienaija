import { createHash, randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import { PushDeviceTokenService } from '../src/notification/push-device-token.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * ARENA 22 (expansion) — push self-registration: owner derivation, scope validation and
 * cross-principal attacks, against real PostgreSQL.
 *
 * The sibling suite (arena22-push-audiences) proves the DELIVERY lifecycles. This one proves the
 * REGISTRATION surface, because that is where an attacker actually gets a foothold: a destination
 * row is what makes an audience addressable at all.
 *
 * Properties under test:
 *
 *   1. Ownership is derived from the authenticated principal, never from a request body.
 *   2. The application scope is a property of the authenticated surface; a client cannot
 *      substitute one (claim AGENT_ANDROID to reach an agent handset, or STAFF_WEB to appear in
 *      the staff audience).
 *   3. Registering a second principal on a device revokes the first BEFORE the new row exists, so
 *      there is no window in which both are addressable.
 *   4. A registration bound to a dead session is never addressable.
 *   5. A rejected registration leaves nothing behind.
 */

function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

/**
 * ARENA 22 (round 8) — seed a STAFF_WEB row without registering it.
 *
 * Browser registration is fail-closed until WebAuthn binding exists. These tests assert PROPERTIES
 * that are independent of how the row was created — scope isolation, revocation scoping, session
 * eligibility — so the row is written directly. The refusal itself is covered by
 * arena22-staff-web-guard.integration.spec.ts.
 */
async function seedStaff(
  db: DataSource,
  principalId: string,
  installationId: string,
  token: string,
  sessionId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO push_device_tokens
       (customer_id, agent_id, staff_principal_id, app_scope, platform, device_token, token_hash,
        installation_id, registered_at, last_seen_at, last_refreshed_at,
        installation_binding_hash, installation_binding_issued_at, session_id)
     VALUES (NULL, NULL, $1, 'STAFF_WEB', 'WEB', $2, $3, $4, NOW(), NOW(), NOW(), NULL, NULL, $5)`,
    [
      principalId,
      token,
      createHash('sha256').update(token, 'utf8').digest('hex'),
      installationId,
      sessionId,
    ],
  );
}

describe('ARENA 22 — push self-registration and cross-principal boundaries (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let tokens: PushDeviceTokenService;
  let resolver: NotificationChannelResolverService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22reg');
    tokens = new PushDeviceTokenService(dataSource);
    resolver = new NotificationChannelResolverService(dataSource);
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  async function createAgent(status = 'ACTIVE'): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,$2) RETURNING id`,
      [`agent-${randomUUID()}`, status],
    );
    return rows[0]!.id;
  }

  async function agentSession(
    agentId: string,
    opts: { status?: 'ACTIVE' | 'REVOKED' | 'EXPIRED'; expiresInMinutes?: number } = {},
  ): Promise<string> {
    const credentialRows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [agentId, `placeholder-${randomUUID()}`],
    );
    const status = opts.status ?? 'ACTIVE';
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at,
          last_seen_at, revoked_at, revoke_reason)
       VALUES ($1,$2,$3,'agent-api',$4::varchar,NOW(),NOW()+($5::int * INTERVAL '1 minute'),NOW(),
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE NOW() END,
               CASE WHEN $4::varchar = 'ACTIVE' THEN NULL ELSE 'test' END)
       RETURNING id`,
      [
        agentId,
        credentialRows[0]!.id,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        status,
        opts.expiresInMinutes ?? 60,
      ],
    );
    return rows[0]!.id;
  }

  async function staffSession(
    principalId: string,
    opts: { status?: 'ACTIVE' | 'REVOKED' | 'EXPIRED'; expiresInMinutes?: number } = {},
  ): Promise<string> {
    const status = opts.status ?? 'ACTIVE';
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO a2_workforce_sessions
         (id, principal_id, issuer, subject, token_hash, audience, status, assurance_level, roles,
          scopes, assertion_evidence, authenticated_at, issued_at, expires_at, last_seen_at,
          revoked_at, revoke_reason)
       VALUES ($5,$1,'test','sub',$2,'workforce-api',$3::varchar,'MFA','[]'::jsonb,'[]'::jsonb,
               '{}'::jsonb,NOW(),NOW(),NOW()+($4::int * INTERVAL '1 minute'),NOW(),
               CASE WHEN $3::varchar = 'ACTIVE' THEN NULL ELSE NOW() END,
               CASE WHEN $3::varchar = 'ACTIVE' THEN NULL ELSE 'test' END)
       RETURNING id`,
      [
        principalId,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        status,
        opts.expiresInMinutes ?? 60,
        randomUUID(),
      ],
    );
    return rows[0]!.id;
  }

  const rowsForInstallation = (installationId: string) =>
    dataSource.query<
      Array<{
        agent_id: string | null;
        staff_principal_id: string | null;
        customer_id: string | null;
        app_scope: string;
        revoked_reason: string | null;
        revoked_at: Date | null;
      }>
    >(
      `SELECT agent_id, staff_principal_id, customer_id, app_scope, revoked_reason, revoked_at
         FROM push_device_tokens
        WHERE installation_id = $1::uuid
        ORDER BY registered_at`,
      [installationId],
    );

  it('an agent registration is owned by the authenticated agent, never by a supplied id', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const installationId = randomUUID();

    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId, token: fcmToken('owner-agent'), sessionId },
    );

    const rows = await rowsForInstallation(installationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.agent_id).toBe(agentId);
    // The customer column stays NULL, so a customer resolver can never pick the row up even if
    // someone assumed the agent id was a customer id.
    expect(rows[0]!.customer_id).toBeNull();
    expect(rows[0]!.staff_principal_id).toBeNull();
  });

  it('a STAFF_WEB destination is scoped to the workforce principal id (row shape)', async () => {
    // ARENA 22 round 8: registering a browser destination is fail-closed until WebAuthn binding
    // exists, so it can no longer be created through registerForOwner. The SCOPE-ATTRIBUTION
    // property this test exists for — a staff row carries the workforce principal id, the STAFF_WEB
    // scope, and no agent id — is unchanged and still worth pinning, so the row is seeded directly.
    // The refusal itself is covered in arena22-staff-web-guard.integration.spec.ts.
    const principalId = `staff-${randomUUID()}`;
    const sessionId = await staffSession(principalId);
    const installationId = randomUUID();
    const token = fcmToken('owner-staff');

    await dataSource.query(
      `INSERT INTO push_device_tokens
         (customer_id, agent_id, staff_principal_id, app_scope, platform, device_token, token_hash,
          installation_id, registered_at, last_seen_at, last_refreshed_at,
          installation_binding_hash, installation_binding_issued_at, session_id)
       VALUES (NULL, NULL, $1, 'STAFF_WEB', 'WEB', $2, $3, $4, NOW(), NOW(), NOW(), NULL, NULL, $5)`,
      [
        principalId,
        token,
        createHash('sha256').update(token, 'utf8').digest('hex'),
        installationId,
        sessionId,
      ],
    );

    const rows = await rowsForInstallation(installationId);
    expect(rows[0]).toMatchObject({
      staff_principal_id: principalId,
      app_scope: 'STAFF_WEB',
      agent_id: null,
    });
  });

  it('scope substitution is refused: a staff principal cannot evict an agent destination', async () => {
    // CORRECTED CONTRACT. This previously asserted that registering the same installation as a
    // staff principal retired the agent's row (`ACCOUNT_SWITCH`). That was scope substitution
    // working as an eviction: naming an installation id was enough to take a destination away from
    // its owner. It is now refused unless the caller presents the token bound to that installation.
    const agentId = await createAgent();
    const agentSess = await agentSession(agentId);
    const principalId = `staff-${randomUUID()}`;
    const staffSess = await staffSession(principalId);
    const installationId = randomUUID();

    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId, token: fcmToken('swap-a'), sessionId: agentSess },
    );
    await expect(
      tokens.registerForOwner(
        { kind: 'STAFF', staffPrincipalId: principalId },
        { installationId, token: fcmToken('swap-s'), sessionId: staffSess },
      ),
    ).rejects.toMatchObject({ response: { code: 'STAFF_WEB_BINDING_NOT_AVAILABLE' } });

    const rows = await rowsForInstallation(installationId);
    // One row only: the agent's, still live, still agent-scoped. No staff destination exists.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app_scope: 'AGENT_ANDROID', revoked_at: null });
    expect(rows[0]!.revoked_reason).toBeNull();
  });

  it('an agent destination is unreachable from the customer resolver branch', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId, token: fcmToken('branch-agent'), sessionId },
    );

    // Pretending the agent id is a customer id must resolve to nothing.
    const viaCustomer = await resolver.resolve('CUSTOMER', agentId, 'PUSH');
    expect(viaCustomer.destination).toBeNull();
    expect(viaCustomer.pushRegistration).toBeUndefined();

    // The same value on the agent branch DOES resolve, proving the isolation is real rather than
    // the row being invisible to everybody.
    const viaAgent = await resolver.resolve('AGENT', agentId, 'PUSH');
    expect(viaAgent.destination).toBe(fcmToken('branch-agent'));
  });

  it('a staff destination is unreachable from the agent branch', async () => {
    const principalId = `staff-${randomUUID()}`;
    const sessionId = await staffSession(principalId);
    const installationId = randomUUID();
    await seedStaff(dataSource, principalId, installationId, fcmToken('branch-staff'), sessionId);

    expect((await resolver.resolve('AGENT', principalId, 'PUSH')).destination).toBeNull();
    expect((await resolver.resolve('STAFF', principalId, 'PUSH')).destination).toBe(
      fcmToken('branch-staff'),
    );
  });

  it('one principal cannot revoke another principal destination by guessing its installation id', async () => {
    const victimAgent = await createAgent();
    const victimSession = await agentSession(victimAgent);
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: victimAgent },
      { installationId, token: fcmToken('victim'), sessionId: victimSession },
    );

    const attacker = await createAgent();
    await agentSession(attacker);
    expect(
      (await tokens.revokeForOwner({ kind: 'AGENT', agentId: attacker }, installationId)).revoked,
    ).toBe(0);

    const principalId = `staff-${randomUUID()}`;
    await staffSession(principalId);
    expect(
      (
        await tokens.revokeForOwner(
          { kind: 'STAFF', staffPrincipalId: principalId },
          installationId,
        )
      ).revoked,
    ).toBe(0);
    expect((await tokens.revoke(randomUUID(), installationId)).revoked).toBe(0);

    // The victim is untouched and still addressable.
    expect((await resolver.resolve('AGENT', victimAgent, 'PUSH')).destination).toBe(
      fcmToken('victim'),
    );
  });

  it('revocation is scope-bound: an agent cannot revoke a staff row on the same installation', async () => {
    const principalId = `staff-${randomUUID()}`;
    const staffSess = await staffSession(principalId);
    const installationId = randomUUID();
    await seedStaff(dataSource, principalId, installationId, fcmToken('scope-bound'), staffSess);

    const agentId = await createAgent();
    await agentSession(agentId);
    // Even with the exact installation id and a live session, the scope predicate in the UPDATE
    // means an agent cannot clear a staff destination.
    expect((await tokens.revokeForOwner({ kind: 'AGENT', agentId }, installationId)).revoked).toBe(
      0,
    );
    expect((await resolver.resolve('STAFF', principalId, 'PUSH')).destination).toBe(
      fcmToken('scope-bound'),
    );
  });

  it('a registration against an already-revoked agent session is never addressable', async () => {
    const agentId = await createAgent();
    const revokedSession = await agentSession(agentId, { status: 'REVOKED' });
    const installationId = randomUUID();

    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId, token: fcmToken('dead-agent'), sessionId: revokedSession },
    );

    const resolved = await resolver.resolve('AGENT', agentId, 'PUSH');
    expect(resolved.destination).toBeNull();
    expect(resolved.reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  });

  it('a registration against an expired staff session is never addressable', async () => {
    const principalId = `staff-${randomUUID()}`;
    const expiredSession = await staffSession(principalId, { expiresInMinutes: -1 });
    const installationId = randomUUID();

    await seedStaff(
      dataSource,
      principalId,
      installationId,
      fcmToken('dead-staff'),
      expiredSession,
    );

    const resolved = await resolver.resolve('STAFF', principalId, 'PUSH');
    expect(resolved.destination).toBeNull();
    expect(resolved.reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  });

  it('revoking the session ends eligibility without touching the registration row', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId, token: fcmToken('logout-live'), sessionId },
    );
    expect((await resolver.resolve('AGENT', agentId, 'PUSH')).destination).toBe(
      fcmToken('logout-live'),
    );

    // Logout: the session is revoked and the device is told nothing.
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status = 'REVOKED', revoked_at = NOW()
        WHERE id = $1::uuid`,
      [sessionId],
    );

    expect((await resolver.resolve('AGENT', agentId, 'PUSH')).destination).toBeNull();
    // The row survives with no revocation of its own: eligibility came from the session, which is
    // exactly what makes an offline logout safe.
    const rows = await rowsForInstallation(installationId);
    expect(rows[0]!.revoked_at).toBeNull();
  });

  it('a rejected registration writes no row at all', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const installationId = randomUUID();

    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId },
        { installationId, token: 'short', sessionId },
      ),
    ).rejects.toThrow();

    expect(await rowsForInstallation(installationId)).toHaveLength(0);
  });

  it('an invalid agent session id is refused before any row is written', async () => {
    const agentId = await createAgent();
    const installationId = randomUUID();

    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId },
        { installationId, token: fcmToken('bad-session'), sessionId: 'not-a-session-id' },
      ),
    ).rejects.toThrow();

    expect(await rowsForInstallation(installationId)).toHaveLength(0);
  });

  // ── An installation id is a claim, not proof of ownership ───────────────────────────────

  it('an installation id alone can never authorize a revocation by another principal', async () => {
    // This is the distinction the review asked for. An installation id is CLIENT-SUPPLIED and is
    // therefore not evidence that the caller holds the device. It is used only to SELECT which of
    // the caller's OWN rows to retire; it never widens the WHERE clause beyond that owner.
    const owner = await createAgent();
    const ownerSession = await agentSession(owner);
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: owner },
      { installationId, token: fcmToken('claim-owned'), sessionId: ownerSession },
    );

    // Attacker supplies the exact installation id, and even a valid live session of their own.
    const attacker = await createAgent();
    await agentSession(attacker);
    const attempt = await tokens.revokeForOwner(
      { kind: 'AGENT', agentId: attacker },
      installationId,
    );

    // Zero rows touched, and the owner's destination is still addressable.
    expect(attempt.revoked).toBe(0);
    expect((await resolver.resolve('AGENT', owner, 'PUSH')).destination).toBe(
      fcmToken('claim-owned'),
    );
  });

  it('legitimate reassignment requires the BINDING SECRET, not a matching token', async () => {
    // CORRECTED CONTRACT. This previously treated "a second principal presents the same FCM token
    // with its own live session" as legitimate reassignment. A token is a bearer secret that leaks,
    // so it no longer authorizes anything. Handover now needs the installation binding secret.
    const first = await createAgent();
    const firstSession = await agentSession(first);
    const installationId = randomUUID();
    const deviceToken = fcmToken('reassign');

    const created = await tokens.registerForOwner(
      { kind: 'AGENT', agentId: first },
      { installationId, token: deviceToken, sessionId: firstSession },
    );
    const bindingSecret = created.bindingSecretIssued;
    expect(typeof bindingSecret).toBe('string');

    // Presenting the SAME token without the secret is refused.
    const second = await createAgent();
    const secondSession = await agentSession(second);
    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId: second },
        { installationId, token: deviceToken, sessionId: secondSession },
      ),
    ).rejects.toMatchObject({ response: { code: 'PUSH_INSTALLATION_BINDING_UNPROVEN' } });

    // With the secret, the handover succeeds.
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: second },
      {
        installationId,
        token: deviceToken,
        sessionId: secondSession,
        bindingSecret: bindingSecret!,
      },
    );

    const rows = await rowsForInstallation(installationId);
    const live = rows.filter((row) => row.revoked_at === null);
    expect(live).toHaveLength(1);
    expect(live[0]!.agent_id).toBe(second);
    const departed = rows.find((row) => row.revoked_at !== null)!;
    expect(departed.agent_id).toBe(first);
    expect(departed.revoked_reason).toBe('ACCOUNT_SWITCH');
    // The first principal can no longer be addressed on that device.
    expect((await resolver.resolve('AGENT', first, 'PUSH')).destination).toBeNull();
    expect((await resolver.resolve('AGENT', second, 'PUSH')).destination).toBe(deviceToken);
  });

  it('the owner listing returns only that owner rows, masked', async () => {
    const agentA = await createAgent();
    const sessA = await agentSession(agentA);
    const agentB = await createAgent();
    const sessB = await agentSession(agentB);
    const tokenA = fcmToken('list-a');
    const tokenB = fcmToken('list-b');

    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: agentA },
      { installationId: randomUUID(), token: tokenA, sessionId: sessA },
    );
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: agentB },
      { installationId: randomUUID(), token: tokenB, sessionId: sessB },
    );

    const listing = await tokens.listForOwner({ kind: 'AGENT', agentId: agentA });
    expect(listing.items).toHaveLength(1);
    expect(listing.items[0]!.appScope).toBe('AGENT_ANDROID');
    expect(listing.items[0]!.tokenMask).toBe(`****${tokenA.slice(-4)}`);
    const serialized = JSON.stringify(listing);
    expect(serialized).not.toContain(tokenA);
    expect(serialized).not.toContain(tokenB);
  });
});
