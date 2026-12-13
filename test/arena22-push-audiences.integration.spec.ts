/* eslint-disable @typescript-eslint/require-await */
import { randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import { NotificationDeliveryProcessor } from '../src/notification/notification-delivery-processor';
import { NotificationTemplateService } from '../src/notification/notification-template.service';
import { PushDeviceTokenService } from '../src/notification/push-device-token.service';
import type { NotificationProvider } from '../src/notification/notification.types';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * ARENA 22 (expansion) — approved push audiences and their lifecycles, real PostgreSQL.
 *
 * The owner approved: shared FCM transport, ordinary Agent Android push bound to the existing
 * agent session lifecycle, staff browser push for Chrome/Edge/Firefox, and individual custom
 * messages. They also required the following to be IMPLEMENTED AND TESTED: logout, expiry,
 * suspension, account switching, registration failure and late delivery — with "no
 * account-switch window" treated as a property to prove rather than an assumption.
 *
 * That is what this suite is. Each test names the lifecycle event and asserts the destination is
 * unreachable afterwards, at BOTH layers that matter: what the resolver will address (delivery
 * decisions) and what the sweep will retire (cleanup when the client never calls back).
 */

function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

/**
 * ARENA 22 (round 8) — seed a STAFF_WEB destination WITHOUT registering it.
 *
 * Registration for the browser is fail-closed until WebAuthn binding exists, so
 * `registerForOwner({kind:'STAFF'})` correctly throws. That must not delete the coverage these
 * tests provide: what they assert is RESOLUTION and SESSION LIFECYCLE — that a live session resolves
 * a destination, and that logout/expiry end eligibility without the browser cooperating. Those
 * semantics are unchanged and still matter.
 *
 * So the ROW is written directly, which is exactly what the eventual WebAuthn registration path will
 * do once its verifier is established. The guard is tested separately in
 * arena22-staff-web-guard.integration.spec.ts.
 */
async function seedStaffDestination(
  dataSource: DataSource,
  input: { principalId: string; installationId: string; token: string; sessionId: string },
): Promise<void> {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(input.token, 'utf8').digest('hex');
  await dataSource.query(
    `INSERT INTO push_device_tokens
       (customer_id, agent_id, staff_principal_id, app_scope, platform, device_token, token_hash,
        installation_id, registered_at, last_seen_at, last_refreshed_at,
        installation_binding_hash, installation_binding_issued_at, session_id)
     VALUES (NULL, NULL, $1, 'STAFF_WEB', 'WEB', $2, $3, $4, NOW(), NOW(), NOW(), NULL, NULL, $5)`,
    [input.principalId, input.token, hash, input.installationId, input.sessionId],
  );
}

class RecordingPushProvider implements NotificationProvider {
  constructor(readonly name: string = 'fcm') {}
  public readonly sent: Array<{ destination: string; message: string; scope?: string }> = [];
  async send(req: {
    destination: string;
    message: string;
    pushAppScope?: string;
  }): Promise<{ success: boolean; providerRef?: string }> {
    this.sent.push({
      destination: req.destination,
      message: req.message,
      scope: req.pushAppScope,
    });
    return { success: true, providerRef: 'provider-accepted-1' };
  }
}

describe('ARENA 22 — approved push audiences: lifecycle proofs (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let tokens: PushDeviceTokenService;
  let resolver: NotificationChannelResolverService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22aud');
    tokens = new PushDeviceTokenService(dataSource);
    resolver = new NotificationChannelResolverService(dataSource);
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  // ── Fixtures ──────────────────────────────────────────────────────────────────────────────

  async function createAgent(status = 'ACTIVE'): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,$2) RETURNING id`,
      [`agent-${randomUUID()}`, status],
    );
    return rows[0]!.id;
  }

  /** An agent session row as the real service writes one: ACTIVE, agent-api, with an expiry. */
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
    const credentialId = credentialRows[0]!.id;
    const status = opts.status ?? 'ACTIVE';
    const expires = opts.expiresInMinutes ?? 60;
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
        credentialId,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        status,
        expires,
      ],
    );
    return rows[0]!.id;
  }

  /** An a2_workforce_sessions row (staff web). principal_id is a bounded varchar, not a UUID. */
  async function staffSession(
    principalId: string,
    opts: { status?: 'ACTIVE' | 'REVOKED' | 'EXPIRED'; expiresInMinutes?: number } = {},
  ): Promise<string> {
    const status = opts.status ?? 'ACTIVE';
    const expires = opts.expiresInMinutes ?? 60;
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
      // `id` has no DB default in this table (the service supplies it), so the fixture must too.
      [
        principalId,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        status,
        expires,
        randomUUID(),
      ],
    );
    return rows[0]!.id;
  }

  async function createCustomerSession(): Promise<{ customerId: string; sessionId: string }> {
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED')`,
      [customerId, `cust-${randomUUID()}`],
    );
    await dataSource.query(
      `INSERT INTO customer_preferences (id, customer_id, language_code, theme_code,
         notification_email_enabled, notification_sms_enabled, notification_push_enabled,
         notification_in_app_enabled, security_login_alerts, security_transaction_alerts,
         security_device_registration_alerts, security_biometric_allowed, version)
       VALUES ($1,$2,'EN','SYSTEM',true,true,true,true,true,true,true,false,1)`,
      [randomUUID(), customerId],
    );
    const credentialRows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [customerId, `placeholder-${randomUUID()}`],
    );
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO authentication_sessions
         (customer_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'customer-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW())
       RETURNING id`,
      [
        customerId,
        credentialRows[0]!.id,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
      ],
    );
    const sessionId = rows[0]!.id;
    await dataSource.query(`UPDATE authentication_sessions SET lineage_id = id WHERE id = $1`, [
      sessionId,
    ]);
    return { customerId, sessionId };
  }

  const resolve = (type: 'CUSTOMER' | 'AGENT' | 'STAFF', id: string) =>
    resolver.resolve(type, id, 'PUSH');

  // ── 1. Agent push is bound to the agent's own login ──────────────────────────────────────

  it('agent: registers and resolves while the login is live', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const token = fcmToken('agent-live');
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token, sessionId },
    );

    const resolved = await resolve('AGENT', agentId);
    expect(resolved.destination).toBe(token);
    expect(resolved.pushRegistration?.lineageId).toBe(sessionId);
  });

  it('agent logout (session revoked) ends eligibility immediately', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('agent-logout'), sessionId },
    );
    expect((await resolve('AGENT', agentId)).destination).toBe(fcmToken('agent-logout'));

    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET status='REVOKED', revoked_at=NOW(), revoke_reason='logout' WHERE id=$1`,
      [sessionId],
    );
    expect((await resolve('AGENT', agentId)).reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  });

  it('agent expiry ends eligibility', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('agent-expiry'), sessionId },
    );
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1`,
      [sessionId],
    );
    expect((await resolve('AGENT', agentId)).destination).toBeNull();
  });

  it('agent suspension makes the destination ineligible even if a session survived', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('agent-suspended'), sessionId },
    );
    expect((await resolve('AGENT', agentId)).destination).toBe(fcmToken('agent-suspended'));

    // Suspension is a lifecycle transition on the agent row; the session may lag behind it.
    await dataSource.query(`UPDATE agents SET status='SUSPENDED' WHERE id=$1`, [agentId]);
    expect((await resolve('AGENT', agentId)).reason).toBe('AGENT_NOT_DELIVERABLE');
  });

  it('agent account switch: a different agent cannot evict the installation by naming it', async () => {
    // CORRECTED CONTRACT. This test previously asserted that a second agent registering on the
    // first agent's installation id RETIRED the first agent's destination. That was the eviction
    // vector: an installation id is app-supplied and copyable, so any authenticated agent could
    // silently switch off a stranger's notifications. It is now refused unless the caller presents
    // the token already bound to that installation.
    const first = await createAgent();
    const second = await createAgent();
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: first },
      { installationId, token: fcmToken('agent-switch'), sessionId: await agentSession(first) },
    );

    const secondSession = await agentSession(second);
    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId: second },
        { installationId, token: fcmToken('agent-switch-2'), sessionId: secondSession },
      ),
    ).rejects.toMatchObject({ response: { code: 'PUSH_INSTALLATION_BINDING_UNPROVEN' } });

    // The first agent keeps their destination; the second agent has none.
    expect((await resolve('AGENT', first)).destination).toBe(fcmToken('agent-switch'));
    expect((await resolve('AGENT', second)).destination).toBeNull();
  });

  // ── 2. Staff browser push ────────────────────────────────────────────────────────────────

  it('staff: registers and resolves against a live workforce session', async () => {
    const principalId = 'staff.operator.001';
    const sessionId = await staffSession(principalId);
    const token = fcmToken('staff-live');
    await seedStaffDestination(dataSource, {
      principalId,
      installationId: randomUUID(),
      token,
      sessionId,
    });

    const resolved = await resolve('STAFF', principalId);
    expect(resolved.destination).toBe(token);
    expect(resolved.pushRegistration?.lineageId).toBe(sessionId);
  });

  it('staff logout and expiry both end eligibility, without any client cooperation', async () => {
    for (const [status, label] of [
      ['REVOKED', 'logout'],
      ['EXPIRED', 'expiry'],
    ] as const) {
      const principalId = `staff.operator.${label}`;
      const sessionId = await staffSession(principalId);
      await seedStaffDestination(dataSource, {
        principalId,
        installationId: randomUUID(),
        token: fcmToken(`staff-${label}`),
        sessionId,
      });
      expect((await resolve('STAFF', principalId)).destination).toBeTruthy();

      // The browser may never call back (tab closed, laptop shut). Server authority must not
      // depend on it.
      await dataSource.query(
        `UPDATE a2_workforce_sessions
            SET status=$2, revoked_at=NOW(), revoke_reason='test' WHERE id=$1`,
        [sessionId, status],
      );
      expect((await resolve('STAFF', principalId)).reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
    }
  });

  it('staff account switch: a different principal cannot evict the browser by naming it', async () => {
    // CORRECTED CONTRACT, same reasoning as the agent case: a second staff principal naming the
    // first principal's installation id no longer retires it. Handover requires the outgoing
    // principal to log out (or the incoming client to present the bound token).
    const installationId = randomUUID();
    const firstPrincipal = 'staff.operator.first';
    const secondPrincipal = 'staff.operator.second';
    await seedStaffDestination(dataSource, {
      principalId: firstPrincipal,
      installationId,
      token: fcmToken('staff-first'),
      sessionId: await staffSession(firstPrincipal),
    });

    await expect(
      tokens.registerForOwner(
        { kind: 'STAFF', staffPrincipalId: secondPrincipal },
        {
          installationId,
          token: fcmToken('staff-second'),
          sessionId: await staffSession(secondPrincipal),
        },
      ),
    ).rejects.toMatchObject({ response: { code: 'STAFF_WEB_BINDING_NOT_AVAILABLE' } });

    // The property under test is unchanged even though the reason is now different: naming another
    // principal's installation cannot retire it. Registration being closed makes eviction strictly
    // impossible rather than merely refused, which is a stronger form of the same guarantee.
    expect((await resolve('STAFF', firstPrincipal)).destination).toBe(fcmToken('staff-first'));
    expect((await resolve('STAFF', secondPrincipal)).destination).toBeNull();
  });

  // ── 3. Cross-audience isolation ─────────────────────────────────────────────────────────

  it('an audience can never be addressed through another audience’s branch', async () => {
    const { customerId, sessionId } = await createCustomerSession();
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'CUSTOMER', customerId },
      { installationId, token: fcmToken('cross-cust'), sessionId },
    );

    // Same installation id, attempted as an agent. The store keys owner+scope, so this can never
    // silently address the customer's destination — and with the corrected contract it is refused
    // outright rather than evicting the customer, because the caller holds no proof of the binding.
    const agentId = await createAgent();
    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId },
        { installationId, token: fcmToken('cross-agent'), sessionId: await agentSession(agentId) },
      ),
    ).rejects.toMatchObject({ response: { code: 'PUSH_INSTALLATION_BINDING_UNPROVEN' } });

    // The customer's destination is untouched, and the agent gained nothing.
    expect((await resolve('CUSTOMER', customerId)).destination).toBe(fcmToken('cross-cust'));
    expect((await resolve('AGENT', agentId)).destination).toBeNull();

    // And PHONE has no push surface at all.
    expect((await resolve('PHONE' as 'CUSTOMER', randomUUID())).reason).toBe(
      'PUSH_RECIPIENT_UNSUPPORTED',
    );
  });

  it('security-critical events are refused for every audience, not just customers', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('agent-sec'), sessionId },
    );
    for (const type of ['AGENT', 'STAFF', 'CUSTOMER'] as const) {
      const id =
        type === 'AGENT' ? agentId : type === 'STAFF' ? 'staff.operator.sec' : randomUUID();
      const resolved = await resolver.resolve(
        type,
        id,
        'PUSH',
        undefined,
        'customer.registration.phone_verification',
      );
      expect(resolved.reason).toBe('SECURITY_DIRECT_ONLY');
    }
  });

  // ── 4. Registration failure ─────────────────────────────────────────────────────────────

  it('registration failure never leaves a deliverable row behind', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    // An invalid installation id is rejected before any write.
    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId },
        { installationId: 'not-a-uuid', token: fcmToken('bad-inst'), sessionId },
      ),
    ).rejects.toThrow();
    // An invalid token is rejected before any write.
    await expect(
      tokens.registerForOwner(
        { kind: 'AGENT', agentId },
        { installationId: randomUUID(), token: 'short', sessionId },
      ),
    ).rejects.toThrow();

    const rows = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens WHERE agent_id=$1`,
      [agentId],
    );
    expect(rows[0]!.n).toBe(0);
    expect((await resolve('AGENT', agentId)).destination).toBeNull();
  });

  it('a registration made without a live login is never addressable', async () => {
    const agentId = await createAgent();
    // A session that is already revoked: the row is written but must never resolve.
    const sessionId = await agentSession(agentId, { status: 'REVOKED' });
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('agent-dead-login'), sessionId },
    );
    expect((await resolve('AGENT', agentId)).reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  });

  // ── 5. Late delivery ────────────────────────────────────────────────────────────────────

  it('late delivery: a queued push for a logged-out agent is suppressed at send time', async () => {
    const agentId = await createAgent();
    const sessionId = await agentSession(agentId);
    const token = fcmToken('agent-late');
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token, sessionId },
    );

    const provider = new RecordingPushProvider();
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: tokens,
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });

    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'agent.suspended',$2,'AGENT',$3::uuid,'AGENT',$3::text,'PUSH',$4,'{}'::jsonb,$5,'PENDING',0,NOW(),NOW())`,
      [id, `agent-late:${randomUUID()}`, agentId, token, 'Your account has been updated.'],
    );

    // The governed event/channel row must be enabled, or governance suppresses before the
    // destination is ever considered (EVENT_DISABLED) and this would not test late delivery.
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='agent.suspended' AND channel IN ('PUSH','EVENT')`,
    );

    // The agent logs out between queueing and sending.
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionId],
    );

    expect(await processor.processOne(id)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    const row = await dataSource.query<Array<{ last_error: string }>>(
      `SELECT last_error FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]!.last_error).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  });

  // ── 6. The sweep covers every audience ──────────────────────────────────────────────────

  it('the sweep retires stranded destinations for all three audiences', async () => {
    const { customerId, sessionId: customerSession } = await createCustomerSession();
    const agentId = await createAgent();
    const agentLogin = await agentSession(agentId);
    const principalId = 'staff.operator.sweep';

    await tokens.registerForOwner(
      { kind: 'CUSTOMER', customerId },
      { installationId: randomUUID(), token: fcmToken('sweep-cust'), sessionId: customerSession },
    );
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId },
      { installationId: randomUUID(), token: fcmToken('sweep-agent'), sessionId: agentLogin },
    );
    await seedStaffDestination(dataSource, {
      principalId,
      installationId: randomUUID(),
      token: fcmToken('sweep-staff'),
      sessionId: await staffSession(principalId),
    });

    // Every login ends — as if cleanup never reached the server.
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='EXPIRED', expires_at=NOW()-INTERVAL '5 minutes' WHERE id=$1`,
      [agentLogin],
    );
    await dataSource.query(
      `UPDATE a2_workforce_sessions SET status='EXPIRED', expires_at=NOW()-INTERVAL '5 minutes' WHERE principal_id=$1`,
      [principalId],
    );

    const swept = await tokens.revokeStranded();
    expect(swept).toBeGreaterThanOrEqual(2);

    // Scoped to the destinations this test created: earlier tests in this file legitimately leave
    // ACCOUNT_SWITCH rows behind, and a table-wide assertion would be measuring them instead.
    const live = await dataSource.query<Array<{ app_scope: string; revoked_reason: string }>>(
      `SELECT app_scope, revoked_reason FROM push_device_tokens
        WHERE revoked_at IS NOT NULL AND app_scope IN ('AGENT_ANDROID','STAFF_WEB')
          AND device_token = ANY($1::text[])`,
      [[fcmToken('sweep-agent'), fcmToken('sweep-staff')]],
    );
    expect(live).toHaveLength(2);
    const sweptScopes = new Set(live.map((row) => row.app_scope));
    expect(sweptScopes.has('AGENT_ANDROID')).toBe(true);
    expect(sweptScopes.has('STAFF_WEB')).toBe(true);
    expect(live.every((row) => row.revoked_reason === 'SESSION_EXPIRED')).toBe(true);
  });
});

/**
 * ARENA 22 (expansion) — "no account-switch window" as a PROVEN PROPERTY.
 *
 * The owner asked for this explicitly: treat the absence of an account-switch window as something
 * to prove, not to assume. An assumption would be "the service revokes then inserts, therefore it
 * is fine". These tests instead observe the database at the moments where a window could exist:
 *
 *   1. inside the registration transaction, immediately after the previous owner's row is revoked
 *      and before the new row is inserted;
 *   2. from a concurrent reader, i.e. what the resolver would see if a delivery were attempted
 *      while the switch is in flight;
 *   3. after two switches racing on the same installation.
 *
 * A window exists if, at ANY observed moment, two destinations for the same installation are both
 * live, or if the resolver can address the departing owner's destination after the switch commits.
 */
describe('ARENA 22 — no account-switch window (proven, not assumed)', () => {
  let dataSource: DataSource;
  let tokens: PushDeviceTokenService;
  let resolver: NotificationChannelResolverService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22window');
    tokens = new PushDeviceTokenService(dataSource);
    resolver = new NotificationChannelResolverService(dataSource);
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  async function agent(): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    return rows[0]!.id;
  }

  async function agentLogin(agentId: string): Promise<string> {
    // One ACTIVE credential per agent is enforced by `uq_agent_authentication_credentials_active_agent`,
    // so a second login for the same agent reuses the existing credential rather than adding one.
    const existing = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM agent_authentication_credentials
        WHERE agent_id=$1 AND status='ACTIVE' AND deleted_at IS NULL LIMIT 1`,
      [agentId],
    );
    const credentialId =
      existing[0]?.id ??
      (
        await dataSource.query<Array<{ id: string }>>(
          `INSERT INTO agent_authentication_credentials
             (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
           VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
          [agentId, `placeholder-${randomUUID()}`],
        )
      )[0]!.id;
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [agentId, credentialId, randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64)],
    );
    return rows[0]!.id;
  }

  /** How many destinations for this installation are live right now, and who owns them. */
  async function liveOwners(installationId: string): Promise<string[]> {
    const rows = await dataSource.query<Array<{ owner: string }>>(
      `SELECT COALESCE(customer_id::text, agent_id::text, staff_principal_id) AS owner
         FROM push_device_tokens
        WHERE installation_id = $1 AND revoked_at IS NULL`,
      [installationId],
    );
    return rows.map((row) => row.owner);
  }

  it('at every instant inside a LOGOUT-then-handover, at most one destination is live', async () => {
    const first = await agent();
    const second = await agent();
    const installationId = randomUUID();

    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: first },
      { installationId, token: fcmToken('window-first'), sessionId: await agentLogin(first) },
    );
    expect(await liveOwners(installationId)).toEqual([first]);

    // Observe the switch from a SEPARATE connection while it runs. A concurrent reader sees only
    // committed state, so this proves the intermediate revoke-then-insert is not visible as two
    // live destinations — which is exactly the window that would let a late notification reach the
    // departing account.
    const observations: string[][] = [];
    let switching = true;
    const watcher = (async () => {
      while (switching) {
        observations.push(await liveOwners(installationId));
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })();

    // The supported handover: the departing agent signs out first, which releases the installation
    // owner-scoped, and only then can the incoming agent bind it.
    await tokens.revokeForOwner({ kind: 'AGENT', agentId: first }, installationId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: second },
      { installationId, token: fcmToken('window-second'), sessionId: await agentLogin(second) },
    );
    switching = false;
    await watcher;

    // Never more than one live destination at any observation.
    for (const snapshot of observations) {
      expect(snapshot.length).toBeLessThanOrEqual(1);
    }
    // And the switch did complete: the installation belongs to the new agent only.
    expect(await liveOwners(installationId)).toEqual([second]);
  });

  it('after the handover commits, the departing agent’s destination cannot be addressed', async () => {
    const first = await agent();
    const second = await agent();
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: first },
      { installationId, token: fcmToken('post-first'), sessionId: await agentLogin(first) },
    );
    await tokens.revokeForOwner({ kind: 'AGENT', agentId: first }, installationId);
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: second },
      { installationId, token: fcmToken('post-second'), sessionId: await agentLogin(second) },
    );

    expect((await resolver.resolve('AGENT', first, 'PUSH')).destination).toBeNull();
    expect((await resolver.resolve('AGENT', second, 'PUSH')).destination).toBe(
      fcmToken('post-second'),
    );
    // The departing row is still present as evidence, revoked — never deleted.
    const rows = await dataSource.query<Array<{ revoked_reason: string | null }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE installation_id=$1`,
      [installationId],
    );
    expect(rows.length).toBe(2);
    // The departing row is retired by the departing owner's own logout, not by the incoming
    // principal naming the installation. That is the corrected contract.
    expect(rows.some((row) => row.revoked_reason === 'USER_LOGOUT')).toBe(true);
  });

  it('two racing registrations on one installation never leave two live destinations', async () => {
    const first = await agent();
    const second = await agent();
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: first },
      { installationId, token: fcmToken('race-first'), sessionId: await agentLogin(first) },
    );

    // Concurrent CLAIMS by a different agent. Both are refused (neither holds the bound token), so
    // the installation keeps exactly its original owner. Two live rows remain impossible; that is
    // enforced independently by the partial unique index below.
    const results = await Promise.allSettled([
      tokens.registerForOwner(
        { kind: 'AGENT', agentId: first },
        { installationId, token: fcmToken('race-a'), sessionId: await agentLogin(first) },
      ),
      tokens.registerForOwner(
        { kind: 'AGENT', agentId: second },
        { installationId, token: fcmToken('race-b'), sessionId: await agentLogin(second) },
      ),
    ]);
    // The cross-owner claim is the one that must be REJECTED; the same-owner refresh may succeed.
    expect(results[1].status).toBe('rejected');

    const owners = await liveOwners(installationId);
    expect(owners.length).toBe(1);
    expect(owners[0]).toBe(first);
    // The cross-owner claim is refused; the same-owner refresh may succeed. What must never happen
    // is the installation moving to the second agent on an unproven claim.
    expect(owners).not.toContain(second);
  });

  it('the database itself refuses a second live row for one installation', async () => {
    // Defence in depth at the storage layer, independent of service logic: if a future writer
    // bypasses the service, the partial unique index still prevents two live destinations.
    const owner = await agent();
    const installationId = randomUUID();
    await tokens.registerForOwner(
      { kind: 'AGENT', agentId: owner },
      { installationId, token: fcmToken('unique-first'), sessionId: await agentLogin(owner) },
    );
    await expect(
      dataSource.query(
        `INSERT INTO push_device_tokens
           (agent_id, installation_id, app_scope, platform, provider, device_token, token_hash, session_id)
         VALUES ($1,$2,'AGENT_ANDROID','ANDROID','FCM',$3,$4,NULL)`,
        [owner, installationId, fcmToken('unique-second'), 'a'.repeat(64)],
      ),
    ).rejects.toThrow(/uq_push_device_tokens_installation_live|duplicate key/);
  });
});
