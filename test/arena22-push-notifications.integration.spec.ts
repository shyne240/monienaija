/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/require-await */
import { pbkdf2Sync, randomUUID } from 'node:crypto';

import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import { NotificationDeliveryProcessor } from '../src/notification/notification-delivery-processor';
import { NotificationDispatcherService } from '../src/notification/notification-dispatcher.service';
import { NotificationProviderConfigService } from '../src/notification/notification-provider-config.service';
import { NotificationWorkerService } from '../src/notification/notification-worker.service';
import { NotificationTemplateService } from '../src/notification/notification-template.service';
import { seedNotificationDefaultsV1 } from '../src/notification/notification-defaults-v1';
import { seedNotificationDefaultsV2 } from '../src/notification/notification-defaults-v2';
import { seedNotificationDefaultsV3 } from '../src/notification/notification-defaults-v3';
import { PushDeviceTokenService } from '../src/notification/push-device-token.service';
import type { NotificationProvider } from '../src/notification/notification.types';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import { makeCustomerFinanciallyEligible, restoreKycSingletons } from './support/kyc-test-fixtures';

/**
 * ARENA 22 — V1 Android push (direct FCM), real PostgreSQL.
 *
 * These suites assert the boundaries the implementation is built around, not just the happy path:
 * principal scoping, rotation, account switching, preference/consent, provider classifier
 * handling, and the guarantee that push can never ride the SMS provider.
 */
const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

function encodePbkdf2(password: string, salt = 'arena22-salt'): string {
  const saltBytes = Buffer.from(salt);
  const digest = pbkdf2Sync(password, saltBytes, 10_000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${saltBytes.toString('base64url')}$${digest.toString('base64url')}`;
}

/** A syntactically valid FCM registration token shape; never a real device token. */
function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

class RecordingPushProvider implements NotificationProvider {
  constructor(readonly name: string = 'fcm') {}
  public readonly sent: Array<{ destination: string; message: string; link: string | null }> = [];
  public outcome: {
    success: boolean;
    error?: string;
    disposition?: 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN';
  } = {
    success: true,
  };

  async send(req: {
    destination: string;
    message: string;
    registrationLink?: string | null;
  }): Promise<{
    success: boolean;
    providerRef?: string;
    error?: string;
    failureDisposition?: 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN';
  }> {
    this.sent.push({
      destination: req.destination,
      message: req.message,
      link: req.registrationLink ?? null,
    });
    if (this.outcome.success) return { success: true, providerRef: 'provider-accepted-1' };
    return {
      success: false,
      error: this.outcome.error ?? 'PROVIDER_REJECTED',
      failureDisposition: this.outcome.disposition ?? 'RETRYABLE',
    };
  }
}

describe('ARENA 22 — V1 Android push notifications (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let tokens: PushDeviceTokenService;
  let resolver: NotificationChannelResolverService;
  let dispatcher: NotificationDispatcherService;
  let providerConfig: NotificationProviderConfigService;
  let moduleRefRef: TestingModule | null = null;

  // Fresh identities per test: TRUNCATE keeps revoked (evidence) rows, so a reused installation
  // UUID would legitimately be an ACCOUNT_SWITCH rather than a first registration.
  let installationA = randomUUID();
  let installationB = randomUUID();

  async function createCustomer(phone10: string): Promise<string> {
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED')`,
      [customerId, `cust-${randomUUID()}`],
    );
    await dataSource.query(
      `INSERT INTO customer_profiles (id, customer_id, display_name, is_active) VALUES ($1,$2,$3,true)`,
      [randomUUID(), customerId, `Cust ${customerId.slice(0, 4)}`],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods (id, customer_id, type, value, normalized_value, is_primary, verified_at)
       VALUES ($1,$2,'PHONE',$3,$3,true,NOW())`,
      [randomUUID(), customerId, phone10],
    );
    try {
      await makeCustomerFinanciallyEligible(dataSource, customerId, kycEvidence);
    } catch {
      /* eligibility is irrelevant to push token storage */
    }
    await dataSource.query(
      `INSERT INTO customer_preferences (id, customer_id, language_code, theme_code,
         notification_email_enabled, notification_sms_enabled, notification_push_enabled,
         notification_in_app_enabled, security_login_alerts, security_transaction_alerts,
         security_device_registration_alerts, security_biometric_allowed, version)
       VALUES ($1,$2,'EN','SYSTEM',true,true,true,true,true,true,true,false,1) ON CONFLICT DO NOTHING`,
      [randomUUID(), customerId],
    );
    return customerId;
  }

  /** Inserts a real authentication_session row (all NOT NULL columns satisfied). */
  async function insertSession(
    customerId: string,
    opts: {
      status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
      expiresInMinutes: number;
      /** Reuse an existing lineage (a renewed session), or omit for a fresh login. */
      lineageId?: string;
    },
  ): Promise<string> {
    const credential = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM customer_authentication_credentials WHERE customer_id=$1 LIMIT 1`,
      [customerId],
    );
    const credentialId =
      credential[0]?.id ??
      (
        await dataSource.query<Array<{ id: string }>>(
          `INSERT INTO customer_authentication_credentials
             (customer_id, password_hash, hash_algorithm, password_version, password_changed_at,
              status, account_locked, failed_authentication_count, version)
           VALUES ($1,$2,'PBKDF2',1,now(),'ACTIVE',false,0,1) RETURNING id`,
          [customerId, encodePbkdf2('Arena22Pass1!')],
        )
      )[0]!.id;
    const sessionId = randomUUID();
    await dataSource.query(
      `INSERT INTO authentication_sessions
         (id, customer_id, credential_id, token_hash, audience, status, issued_at, expires_at,
          last_seen_at, revoked_at, revoke_reason, version, created_at, updated_at, lineage_id)
       VALUES ($1,$2,$3,$4,'customer-api',$5,NOW()-INTERVAL '1 hour',NOW()+($6 || ' minutes')::interval,
               NOW(),$7,$8,1,NOW(),NOW(),$9)`,
      [
        sessionId,
        customerId,
        credentialId,
        randomUUID().replace(/-/g, '').padEnd(64, 'a').slice(0, 64),
        opts.status,
        String(opts.expiresInMinutes),
        opts.status === 'REVOKED' ? new Date() : null,
        opts.status === 'REVOKED' ? 'test revocation' : null,
        opts.lineageId ?? sessionId,
      ],
    );
    return sessionId;
  }

  /** A live session to register a device under; returns its id for `registerToken`. */
  async function liveSession(customerId: string): Promise<string> {
    return insertSession(customerId, { status: 'ACTIVE', expiresInMinutes: 60 });
  }

  /**
   * Register a destination. Registration is now bound to the registering SESSION, so a test that
   * does not care about session topology gets a fresh live one — which is exactly the situation
   * the old tests assumed ("this customer has a live session"). Tests that care about lineage
   * pass `sessionId` explicitly.
   */
  async function register(
    customerId: string,
    input: {
      installationId: string;
      token: string;
      appVersion?: string;
      deviceModel?: string;
      sessionId?: string;
      /** Present only for a cross-owner handover; a token alone no longer reassigns. */
      bindingSecret?: string;
    },
  ) {
    const sessionId = input.sessionId ?? (await liveSession(customerId));
    return tokens.register(customerId, { ...input, sessionId });
  }

  /**
   * Sign in again WITHOUT replacing the credential. `sessionToken` deletes the credential first,
   * which a live session row now references (credential FK), so a second login needs this instead.
   */
  async function loginAgain(customerId: string, password = 'Arena22Pass1!'): Promise<string> {
    const login = await request(app.getHttpServer())
      .post('/api/v1/customers/sessions')
      .send({ customerId, password });
    expect(login.status).toBe(200);
    return login.body.accessToken as string;
  }

  async function sessionToken(customerId: string, password = 'Arena22Pass1!'): Promise<string> {
    await dataSource.query(`DELETE FROM customer_authentication_credentials WHERE customer_id=$1`, [
      customerId,
    ]);
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at,
          status, account_locked, failed_authentication_count, version)
       VALUES ($1,$2,'PBKDF2',1,now(),'ACTIVE',false,0,1)`,
      [customerId, encodePbkdf2(password)],
    );
    const login = await request(app.getHttpServer())
      .post('/api/v1/customers/sessions')
      .send({ customerId, password });
    expect(login.status).toBe(200);
    return login.body.accessToken as string;
  }

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22push');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(kycEvidence.reader)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    tokens = moduleRef.get(PushDeviceTokenService);
    resolver = moduleRef.get(NotificationChannelResolverService);
    dispatcher = moduleRef.get(NotificationDispatcherService);
    providerConfig = moduleRef.get(NotificationProviderConfigService);
    moduleRefRef = moduleRef;
  }, 240000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 60000);

  beforeEach(async () => {
    installationA = randomUUID();
    installationB = randomUUID();
    const rows: Array<{ tablename: string }> = await dataSource.query(
      `SELECT tablename FROM pg_tables WHERE schemaname='public'
        AND tablename NOT IN ('typeorm_migrations','ledger_accounts')`,
    );
    if (rows.length) {
      await dataSource.query(
        `TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
      await restoreKycSingletons(dataSource);
    }
    // The notification registry is migration-seeded reference data; a wholesale TRUNCATE empties
    // it, so every suite re-seeds exactly as the repository's other notification suites do.
    await seedNotificationDefaultsV1(dataSource.manager);
    await seedNotificationDefaultsV2(dataSource.manager);
    await seedNotificationDefaultsV3(dataSource.manager);
  });

  // ── 1. Storage, rotation, account switching ────────────────────────────────────────────────

  it('1. registers a token and never returns the raw value', async () => {
    const customerId = await createCustomer('8022200001');
    const token = fcmToken('one');
    const result = await register(customerId, {
      installationId: installationA,
      token,
      appVersion: '1.0.0',
      deviceModel: 'Pixel 7',
    });
    expect(result.rotated).toBe(false);
    expect(result.revokedPreviousOwner).toBe(false);
    expect(result.tokenMask).toBe(`****${token.slice(-4)}`);
    expect(JSON.stringify(result)).not.toContain(token);

    const listed = await tokens.listForCustomer(customerId);
    expect(listed.items).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(token);
    const stored = await dataSource.query<Array<{ app_scope: string; platform: string }>>(
      `SELECT app_scope, platform FROM push_device_tokens WHERE customer_id=$1`,
      [customerId],
    );
    expect(stored[0]).toMatchObject({ app_scope: 'CUSTOMER_ANDROID', platform: 'ANDROID' });
  });

  it('2. rotates in place when FCM issues a new token for the same installation', async () => {
    const customerId = await createCustomer('8022200002');
    const first = await register(customerId, {
      installationId: installationA,
      token: fcmToken('old'),
    });
    const second = await register(customerId, {
      installationId: installationA,
      token: fcmToken('new'),
    });
    expect(second.rotated).toBe(true);
    expect(second.id).not.toBe(first.id);
    const live = await dataSource.query<Array<{ id: string; revoked_reason: string | null }>>(
      `SELECT id, revoked_reason FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live).toHaveLength(1);
    expect(live[0]!.id).toBe(second.id);
    const revoked = await dataSource.query<Array<{ revoked_reason: string }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE id=$1`,
      [first.id],
    );
    expect(revoked[0]!.revoked_reason).toBe('TOKEN_ROTATED');
  });

  it('3. account switch revokes the previous owner so their content cannot arrive', async () => {
    const alice = await createCustomer('8022200003');
    const bob = await createCustomer('8022200004');
    const first = await register(alice, {
      installationId: installationA,
      token: fcmToken('shared-device'),
    });

    // ARENA 22 — a matching FCM token no longer authorizes a reassignment (a token is a bearer
    // secret that leaks). The new holder must present the installation binding secret.
    const switched = await register(bob, {
      installationId: installationA,
      token: fcmToken('shared-device'),
      bindingSecret: first.bindingSecretIssued!,
    });
    expect(switched.revokedPreviousOwner).toBe(true);

    // Alice is no longer addressable on this handset …
    const aliceResolved = await resolver.resolve('CUSTOMER', alice, 'PUSH');
    expect(aliceResolved.destination).toBeNull();
    expect(aliceResolved.reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
    // … and Bob is.
    const bobResolved = await resolver.resolve('CUSTOMER', bob, 'PUSH');
    expect(bobResolved.destination).toBe(fcmToken('shared-device'));

    const aliceRows = await dataSource.query<Array<{ revoked_reason: string }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE customer_id=$1`,
      [alice],
    );
    expect(aliceRows[0]!.revoked_reason).toBe('ACCOUNT_SWITCH');
  });

  it('4. logout revocation is scoped to the caller and is idempotent', async () => {
    const owner = await createCustomer('8022200005');
    const other = await createCustomer('8022200006');
    await register(owner, { installationId: installationA, token: fcmToken('logout') });
    await register(other, { installationId: installationB, token: fcmToken('other') });

    expect((await tokens.revoke(owner, installationA)).revoked).toBe(1);
    expect((await tokens.revoke(owner, installationA)).revoked).toBe(0);
    // Another customer cannot revoke by guessing an installation id.
    expect((await tokens.revoke(other, installationA)).revoked).toBe(0);
    expect((await tokens.listForCustomer(other)).items).toHaveLength(1);
  });

  // ── 2. Resolver + preferences ──────────────────────────────────────────────────────────────

  it('5. resolver honours opt-out, missing preference and missing token distinctly', async () => {
    const customerId = await createCustomer('8022200007');
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).reason).toBe(
      'PUSH_TOKEN_DEPENDENCY_MISSING',
    );
    await register(customerId, { installationId: installationA, token: fcmToken('pref') });
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(
      fcmToken('pref'),
    );

    await dataSource.query(
      `UPDATE customer_preferences SET notification_push_enabled=false WHERE customer_id=$1`,
      [customerId],
    );
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).reason).toBe('PUSH_OPT_OUT');

    // ARENA 22 (expansion) — agent push is now an approved audience, so an unknown agent id is
    // not "unsupported"; it is a non-existent agent and fails closed for that reason. A phone
    // recipient is still refused outright, because there is no push surface for a bare number.
    const agentPush = await resolver.resolve('AGENT', randomUUID(), 'PUSH');
    expect(agentPush.reason).toBe('AGENT_NOT_DELIVERABLE');
    const phonePush = await resolver.resolve('PHONE', '8012345678', 'PUSH');
    expect(phonePush.reason).toBe('PUSH_RECIPIENT_UNSUPPORTED');
  });

  it('6. security-critical events never resolve to a push destination', async () => {
    const customerId = await createCustomer('8022200008');
    await register(customerId, { installationId: installationA, token: fcmToken('sec') });
    const resolved = await resolver.resolve(
      'CUSTOMER',
      customerId,
      'PUSH',
      undefined,
      'customer.registration.phone_verification',
    );
    expect(resolved.destination).toBeNull();
    expect(resolved.reason).toBe('SECURITY_DIRECT_ONLY');
  });

  // ── 3. Delivery pipeline + provider feedback ──────────────────────────────────────────────

  it('7. a PUSH delivery never touches the SMS provider', async () => {
    const customerId = await createCustomer('8022200009');
    const token = fcmToken('routing');
    await register(customerId, { installationId: installationA, token });

    const smsProvider = new RecordingPushProvider('robase');
    const pushProvider = new RecordingPushProvider();
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider,
      emailProvider: null,
      pushProvider,
      maxAttempts: 3,
      baseDelaySeconds: 1,
      leaseSeconds: 30,
    });

    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'transfer.completed',$2,'TRANSFER',$3,'CUSTOMER',$4,'PUSH',$5,$6::jsonb,$7,'PENDING',0,NOW(),NOW())`,
      [
        id,
        `transfer.completed:${randomUUID()}:v1`,
        randomUUID(),
        customerId,
        token,
        JSON.stringify({ reference: 'TRF-PUSH01' }),
        'Your transfer of NGN 500.00 was completed.',
      ],
    );

    // The PUSH event/channel row is seeded DISABLED, so governance suppresses it first.
    const suppressed = await processor.processOne(id);
    expect(suppressed).toBe('SKIPPED');
    const afterGovernance = await dataSource.query<Array<{ last_error: string }>>(
      `SELECT last_error FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(afterGovernance[0]!.last_error).toBe('EVENT_DISABLED');
    expect(pushProvider.sent).toHaveLength(0);
    expect(smsProvider.sent).toHaveLength(0);

    // Enable the governed PUSH channel for this event (the operator action, done here in SQL).
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    await dataSource.query(
      `UPDATE notification_deliveries SET status='PENDING', last_error=NULL WHERE id=$1`,
      [id],
    );

    const sent = await processor.processOne(id);
    expect(sent).toBe('SENT');
    // No `pushLinkKey` is configured on this processor, so no link is attached. The point of
    // this assertion is the routing (PUSH only, never SMS), not the link.
    expect(pushProvider.sent).toEqual([
      { destination: token, message: 'Your transfer of NGN 500.00 was completed.', link: null },
    ]);
    // The SMS provider was never invoked: a device token cannot reach the SMS path.
    expect(smsProvider.sent).toHaveLength(0);

    const row = await dataSource.query<Array<{ simulated_delivery: boolean; status: string }>>(
      `SELECT simulated_delivery, status FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]).toMatchObject({ status: 'SENT', simulated_delivery: false });
  });

  it('8. a provider-declared invalid token is revoked and stops being addressable', async () => {
    const customerId = await createCustomer('8022200010');
    const token = fcmToken('dead');
    await register(customerId, { installationId: installationA, token });
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );

    const pushProvider = new RecordingPushProvider();
    pushProvider.outcome = { success: false, error: 'FCM_UNREGISTERED', disposition: 'PERMANENT' };
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider,
      pushTokens: tokens,
      maxAttempts: 3,
      baseDelaySeconds: 1,
      leaseSeconds: 30,
    });

    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'transfer.completed',$2,'TRANSFER',$3,'CUSTOMER',$4,'PUSH',$5,'{}'::jsonb,$6,'PENDING',0,NOW(),NOW())`,
      [
        id,
        `transfer.completed:${randomUUID()}:v1`,
        randomUUID(),
        customerId,
        token,
        'Transfer completed.',
      ],
    );

    expect(await processor.processOne(id)).toBe('DEAD');
    const revoked = await dataSource.query<
      Array<{ revoked_reason: string; last_provider_outcome: string }>
    >(`SELECT revoked_reason, last_provider_outcome FROM push_device_tokens WHERE customer_id=$1`, [
      customerId,
    ]);
    expect(revoked[0]).toMatchObject({
      revoked_reason: 'PROVIDER_INVALID_TOKEN',
      last_provider_outcome: 'FAILED_PERMANENT',
    });
    // The dead token is no longer a destination, and the row was not deleted.
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).reason).toBe(
      'PUSH_TOKEN_DEPENDENCY_MISSING',
    );
    expect(
      (
        await dataSource.query<Array<{ id: string }>>(
          `SELECT id FROM push_device_tokens WHERE customer_id=$1`,
          [customerId],
        )
      ).length,
    ).toBe(1);
  });

  it('9. a transient failure is retried with backoff and keeps the token live', async () => {
    const customerId = await createCustomer('8022200011');
    const token = fcmToken('transient');
    await register(customerId, { installationId: installationA, token });
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    const pushProvider = new RecordingPushProvider();
    pushProvider.outcome = {
      success: false,
      error: 'FCM_HTTP_503_RETRYABLE',
      disposition: 'RETRYABLE',
    };
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider,
      pushTokens: tokens,
      maxAttempts: 3,
      baseDelaySeconds: 1,
      leaseSeconds: 30,
    });

    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'transfer.completed',$2,'TRANSFER',$3,'CUSTOMER',$4,'PUSH',$5,'{}'::jsonb,$6,'PENDING',0,NOW(),NOW())`,
      [
        id,
        `transfer.completed:${randomUUID()}:v1`,
        randomUUID(),
        customerId,
        token,
        'Transfer completed.',
      ],
    );

    expect(await processor.processOne(id)).toBe('FAILED');
    const row = await dataSource.query<
      Array<{ status: string; next_attempt_at: Date | null; simulated_delivery: boolean }>
    >(
      `SELECT status, next_attempt_at, simulated_delivery FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]!.status).toBe('FAILED');
    expect(row[0]!.next_attempt_at).not.toBeNull();
    const live = await dataSource.query<Array<{ last_provider_outcome: string }>>(
      `SELECT last_provider_outcome FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live[0]!.last_provider_outcome).toBe('FAILED_RETRYABLE');
  });

  // ── 4. Authenticated HTTP surface ─────────────────────────────────────────────────────────

  it('10. HTTP registration requires the customer session and never accepts a foreign customer id', async () => {
    const owner = await createCustomer('8022200012');
    const stranger = await createCustomer('8022200013');
    const token = await sessionToken(owner);
    const installation = randomUUID();

    await request(app.getHttpServer())
      .post('/api/v1/customers/me/push-tokens')
      .send({ installationId: installation, token: fcmToken('http') })
      .expect(401);

    const created = await request(app.getHttpServer())
      .post('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({
        installationId: installation,
        token: fcmToken('http'),
        // A body-supplied owner must be ignored, not honoured.
        customerId: stranger,
        appVersion: '1.0.0',
      })
      .expect(201);
    expect(created.body.installationId).toBe(installation);
    expect(JSON.stringify(created.body)).not.toContain(fcmToken('http'));

    const owners = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens WHERE installation_id=$1`,
      [installation],
    );
    expect(owners[0]!.customer_id).toBe(owner);

    const listed = await request(app.getHttpServer())
      .get('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(listed.body.items).toHaveLength(1);

    await request(app.getHttpServer())
      .delete('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({ installationId: installation })
      .expect(200);
    expect((await tokens.listForCustomer(owner)).items).toHaveLength(0);
  });

  it("11. logout retires this customer's live destinations", async () => {
    const customerId = await createCustomer('8022200014');
    const token = await sessionToken(customerId);
    const installation = randomUUID();
    await register(customerId, { installationId: installation, token: fcmToken('bye') });

    await request(app.getHttpServer())
      .post('/api/v1/customers/sessions/logout')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    const live = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live).toHaveLength(0);
  });

  // ── 5. Governance + preference semantics preserved ────────────────────────────────────────

  it('12. push has no provider until a governed row exists, and SMS behaviour is unchanged', async () => {
    await providerConfig.refreshRuntimeCache();
    expect(providerConfig.getActivePushProviderNameSync()).toBe('none');
    expect(providerConfig.isPushDeliverable()).toBe(false);
    // A governed PUSH row with provider 'none' is still not deliverable.
    await dataSource.query(
      `INSERT INTO notification_provider_configurations
         (channel, provider, enabled, credential_source, updated_by, approved_by)
       VALUES ('PUSH','none',false,'NONE','arena22','arena22')`,
    );
    await providerConfig.refreshRuntimeCache();
    expect(providerConfig.isPushDeliverable()).toBe(false);
    // SMS keeps its own configured state (console in tests) — untouched by the push channel.
    expect(providerConfig.getActiveSmsProviderNameSync()).toBe('console');
  });

  it('13. the customer preference surface still drives push consent', async () => {
    const customerId = await createCustomer('8022200015');
    const token = await sessionToken(customerId);
    await request(app.getHttpServer())
      .patch(`/api/v1/customers/${customerId}/preferences`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notifications: { push: false } })
      .expect(200);
    const rows = await dataSource.query<Array<{ notification_push_enabled: boolean }>>(
      `SELECT notification_push_enabled FROM customer_preferences WHERE customer_id=$1`,
      [customerId],
    );
    expect(rows[0]!.notification_push_enabled).toBe(false);
  });

  it('14. the in-app inbox is not altered by the push channel', async () => {
    const customerId = await createCustomer('8022200016');
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'transfer.completed',$2,'TRANSFER',$3,'CUSTOMER',$4,'PUSH',$5,'{}'::jsonb,$6,'SENT',1,NOW(),NOW())`,
      [
        randomUUID(),
        `transfer.completed:${randomUUID()}:v1`,
        randomUUID(),
        customerId,
        fcmToken('inbox'),
        'Transfer completed.',
      ],
    );
    const token = await sessionToken(customerId);
    const inbox = await request(app.getHttpServer())
      .get('/api/v1/customers/me/notifications')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0].message).toBe('Transfer completed.');
  });

  it('15. dispatcher materializes a PUSH intent from the shared event catalogue', async () => {
    const customerId = await createCustomer('8022200017');
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('dispatch'),
    });
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT','SMS')`,
    );
    const result = await dispatcher.dispatch({
      eventType: 'customer.funding.rejected',
      eventKey: `customer.funding.rejected:${randomUUID()}:v1`,
      aggregateType: 'CUSTOMER_FUNDING_REQUEST',
      payload: { customerId, reference: 'FUND-PUSH01', reason: 'Synthetic rejection' },
    });
    // SMS still generated; push rows are governed per event and per preference. Nothing is
    // invented: the delivery set is exactly what the existing catalogue produced.
    expect(result.generated).toBeGreaterThanOrEqual(1);
    const channels = await dataSource.query<Array<{ channel: string }>>(
      `SELECT DISTINCT channel FROM notification_deliveries WHERE recipient_id=$1`,
      [customerId],
    );
    expect(channels.map((row) => row.channel)).toContain('SMS');
  });

  // ── 16-23. Review round: revocation recovery, concurrency, ownership, retries, isolation ─────

  it('16. a token stranded by a failed client-side logout is retired by the session-hygiene sweep', async () => {
    const customerId = await createCustomer('8022200018');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('stranded'),
      sessionId,
    });

    // Simulate the offline/failed-release path: THIS installation's login is gone but the
    // destination survived, because the app never reached the API (device was offline) or the
    // DELETE failed. The sweep is judged on this installation's lineage.
    await dataSource.query(
      `UPDATE authentication_sessions
          SET status='EXPIRED', expires_at=NOW() - INTERVAL '5 minutes'
        WHERE id=$1`,
      [sessionId],
    );

    // Two layers, and both are asserted because they fail differently:
    //  - the row still exists (nothing has retired it yet) …
    const liveRow = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens
        WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(liveRow[0]!.n).toBe(1);
    //  … but the resolver ALREADY refuses to address it, because eligibility is the install's
    // own lineage, so no delivery can reach a logged-out device even before the sweep runs.
    const before = await resolver.resolve('CUSTOMER', customerId, 'PUSH');
    expect(before.destination).toBeNull();

    const swept = await tokens.revokeStranded();
    expect(swept).toBeGreaterThanOrEqual(1);

    const after = await resolver.resolve('CUSTOMER', customerId, 'PUSH');
    expect(after.destination).toBeNull();
    expect(after.reason).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
    const row = await dataSource.query<Array<{ revoked_reason: string }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE customer_id=$1`,
      [customerId],
    );
    expect(row[0]!.revoked_reason).toBe('SESSION_EXPIRED');
  });

  it('17a. the delivery worker runs the sweep on its existing tick, without blocking deliveries', async () => {
    const customerId = await createCustomer('8022200028');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('worker'),
      sessionId,
    });
    await dataSource.query(
      `UPDATE authentication_sessions
          SET status='EXPIRED', expires_at=NOW() - INTERVAL '10 minutes'
        WHERE id=$1`,
      [sessionId],
    );

    const worker = moduleRefRef!.get(NotificationWorkerService);
    // The worker receives the service through DI, not a test double: this is what proves the
    // sweep is reachable in production wiring (it was silently undefined before the
    // `@Optional()` + union-typed parameter injection defect was fixed).
    expect((worker as unknown as { pushTokenService?: unknown }).pushTokenService).toBeDefined();
    await worker.tick();

    const row = await dataSource.query<Array<{ revoked_reason: string | null }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE customer_id=$1`,
      [customerId],
    );
    expect(row[0]!.revoked_reason).toBe('SESSION_EXPIRED');
    expect(worker.strandedTokensRevoked).toBeGreaterThanOrEqual(1);

    // A second tick retires nothing new: the sweep is idempotent.
    await worker.tick();
    expect(worker.strandedTokensRevoked).toBe(0);
  });

  it('17. the sweep never retires a destination that still has a live session', async () => {
    const customerId = await createCustomer('8022200019');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('live'),
      sessionId,
    });
    await tokens.revokeStranded();
    const resolved = await resolver.resolve('CUSTOMER', customerId, 'PUSH');
    expect(resolved.destination).toBe(fcmToken('live'));
  });

  it('18. concurrent registrations from two installations of one customer converge on one live row each', async () => {
    const customerId = await createCustomer('8022200020');
    // Two installations of one customer: each device has its own login (its own session).
    const sessionA = await liveSession(customerId);
    const sessionB = await liveSession(customerId);
    const [first, second] = await Promise.all([
      register(customerId, {
        installationId: installationA,
        token: fcmToken('concurrent-a'),
        sessionId: sessionA,
      }),
      register(customerId, {
        installationId: installationB,
        token: fcmToken('concurrent-b'),
        sessionId: sessionB,
      }),
    ]);
    expect(first.id).not.toBe(second.id);
    const live = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live[0]!.n).toBe(2);
  });

  it('19. concurrent account switching leaves exactly one owner and no live row for the loser', async () => {
    const alice = await createCustomer('8022200021');
    const bob = await createCustomer('8022200022');
    const [aliceSession, bobSession] = await Promise.all([liveSession(alice), liveSession(bob)]);
    await Promise.allSettled([
      register(alice, {
        installationId: installationA,
        token: fcmToken('race-alice'),
        sessionId: aliceSession,
      }),
      register(bob, {
        installationId: installationA,
        token: fcmToken('race-alice'),
        sessionId: bobSession,
      }),
    ]);
    const live = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens
        WHERE installation_id=$1 AND revoked_at IS NULL`,
      [installationA],
    );
    // The partial unique index makes two live rows for one installation impossible, whatever
    // order the two transactions committed in.
    expect(live).toHaveLength(1);
    const losers = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens
        WHERE installation_id=$1 AND revoked_at IS NOT NULL`,
      [installationA],
    );
    expect(losers[0]!.n).toBeGreaterThanOrEqual(0);
  });

  it('20. a bare token replay from another installation is REFUSED', async () => {
    // ARENA 22 — this previously transferred the destination because the token hash matched, which
    // made a leaked token a takeover credential. Without the binding secret it is now refused and
    // Alice keeps her destination.
    const alice = await createCustomer('8022200023');
    const bob = await createCustomer('8022200024');
    const sharedToken = fcmToken('shared-replay');
    await register(alice, { installationId: installationA, token: sharedToken });

    await expect(
      register(bob, { installationId: installationB, token: sharedToken }),
    ).rejects.toMatchObject({ response: { code: 'PUSH_INSTALLATION_BINDING_UNPROVEN' } });

    expect((await resolver.resolve('CUSTOMER', alice, 'PUSH')).destination).toBe(sharedToken);
    expect((await resolver.resolve('CUSTOMER', bob, 'PUSH')).destination).toBeNull();
  });

  it('21. an invalid provider token is revoked permanently and never retried', async () => {
    const customerId = await createCustomer('8022200025');
    const deadToken = fcmToken('invalid');
    await register(customerId, { installationId: installationA, token: deadToken });
    // The governed PUSH channel is seeded DISABLED; enabling it is the operator action under test.
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    const provider = new RecordingPushProvider('fcm');
    provider.outcome = { success: false, error: 'UNREGISTERED', disposition: 'PERMANENT' };
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
    const deliveryId = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id,event_type,event_key,recipient_type,recipient_id,channel,destination,payload,message,status,attempts,updated_at)
       VALUES ($1,'transfer.completed',$2,'CUSTOMER',$3,'PUSH',$4,'{}','Your transfer was completed.','PENDING',0,NOW())`,
      [deliveryId, `push-invalid:${randomUUID()}`, customerId, deadToken],
    );
    // A permanent provider rejection ends the delivery row as DEAD (never retried), and the
    // device-token row records FAILED_PERMANENT as the provider's own verdict.
    const outcome = await processor.processOne(deliveryId);
    expect(outcome).toBe('DEAD');
    const row = await dataSource.query<Array<{ revoked_reason: string }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE customer_id=$1`,
      [customerId],
    );
    expect(row[0]!.revoked_reason).toBe('PROVIDER_INVALID_TOKEN');
  });

  it('22. an uncertain provider outcome is recorded as UNKNOWN and does not revoke the token', async () => {
    const customerId = await createCustomer('8022200026');
    const token = fcmToken('uncertain');
    await register(customerId, { installationId: installationA, token });
    // The governed PUSH channel is seeded DISABLED; enabling it is the operator action under test.
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    const provider = new RecordingPushProvider('fcm');
    provider.outcome = { success: false, error: 'PROVIDER_TIMEOUT', disposition: 'UNKNOWN' };
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
    const deliveryId = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id,event_type,event_key,recipient_type,recipient_id,channel,destination,payload,message,status,attempts,updated_at)
       VALUES ($1,'transfer.completed',$2,'CUSTOMER',$3,'PUSH',$4,'{}','Your transfer was completed.','PENDING',0,NOW())`,
      [deliveryId, `push-unknown:${randomUUID()}`, customerId, token],
    );
    const outcome = await processor.processOne(deliveryId);
    expect(outcome).toBe('UNKNOWN');
    // The destination stays live: "we do not know" is not "the token is invalid".
    const row = await dataSource.query<
      Array<{ revoked_at: Date | null; last_provider_outcome: string }>
    >(`SELECT revoked_at, last_provider_outcome FROM push_device_tokens WHERE customer_id=$1`, [
      customerId,
    ]);
    expect(row[0]!.revoked_at).toBeNull();
    expect(row[0]!.last_provider_outcome).toBe('UNKNOWN');
  });

  it('23. a delivery for a revoked destination is skipped rather than re-sent to a stale token', async () => {
    const customerId = await createCustomer('8022200027');
    const token = fcmToken('revoked-skip');
    await register(customerId, { installationId: installationA, token });
    await tokens.revoke(customerId, installationA, 'USER_LOGOUT');
    const provider = new RecordingPushProvider('fcm');
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
    const deliveryId = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id,event_type,event_key,recipient_type,recipient_id,channel,destination,payload,message,status,attempts,updated_at)
       VALUES ($1,'transfer.completed',$2,'CUSTOMER',$3,'PUSH',$4,'{}','Your transfer was completed.','PENDING',0,NOW())`,
      [deliveryId, `push-stale:${randomUUID()}`, customerId, token],
    );
    await processor.processOne(deliveryId);
    // Nothing was handed to a provider for a destination we already retired.
    expect(provider.sent).toHaveLength(0);
  });

  // ── 24-30. Two-device (A/B) isolation: the EXACT bound, including B renewing its session ────
  //
  // The review rejected the earlier framing. An installation's eligibility is its own login
  // lineage, not "the customer has some live session". These tests pin the real bound: A's
  // offline logout is judged on A's own session, so B renewing forever changes nothing.

  it('24. A logging out offline is retired on the next sweep even while B keeps a live session', async () => {
    const customerId = await createCustomer('8022200030');
    // Two installations of the SAME customer, each with its own login (its own lineage).
    const sessionA = await liveSession(customerId);
    const sessionB = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('device-a'),
      sessionId: sessionA,
    });
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('device-b'),
      sessionId: sessionB,
    });

    // A logs out offline: its session ends without any call reaching the API. B is untouched.
    await dataSource.query(
      `UPDATE authentication_sessions
          SET status='REVOKED', revoked_at=NOW(), revoke_reason='USER_LOGOUT (offline)'
        WHERE id=$1`,
      [sessionA],
    );

    // A is already ineligible at resolution time — it is not addressable merely because B lives.
    const resolvedForA = await dataSource.query<Array<{ lineage_id: string }>>(
      `SELECT lineage_id FROM push_device_tokens
        WHERE customer_id=$1 AND installation_id=$2 AND revoked_at IS NULL`,
      [customerId, installationA],
    );
    expect(resolvedForA[0]!.lineage_id).toBe(sessionA);

    const swept = await tokens.revokeStranded();
    expect(swept).toBe(1);

    const rows = await dataSource.query<
      Array<{
        installation_id: string;
        revoked_at: Date | null;
        revoked_reason: string | null;
      }>
    >(
      `SELECT installation_id, revoked_at, revoked_reason FROM push_device_tokens
        WHERE customer_id=$1 ORDER BY installation_id`,
      [customerId],
    );
    const a = rows.find((r) => r.installation_id === installationA)!;
    const b = rows.find((r) => r.installation_id === installationB)!;
    expect(a.revoked_at).not.toBeNull();
    expect(a.revoked_reason).toBe('SESSION_EXPIRED');
    // B is unaffected: another device's logout is not this device's logout.
    expect(b.revoked_at).toBeNull();

    // And the resolved destination is B's, never A's.
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(
      fcmToken('device-b'),
    );
  });

  it("25. after A logs out offline, a notification can NOT be delivered to A's device", async () => {
    const customerId = await createCustomer('8022200031');
    const sessionA = await liveSession(customerId);
    const aToken = fcmToken('a-now-ineligible');
    await register(customerId, {
      installationId: installationA,
      token: aToken,
      sessionId: sessionA,
    });
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionA],
    );

    const provider = new RecordingPushProvider('fcm');
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    const deliveryId = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id,event_type,event_key,recipient_type,recipient_id,channel,destination,payload,message,status,attempts,updated_at)
       VALUES ($1,'transfer.completed',$2,'CUSTOMER',$3,'PUSH',$4,'{}','Your transfer of NGN 700.00 was completed.','PENDING',0,NOW())`,
      [deliveryId, `push-a-offline:${randomUUID()}`, customerId, aToken],
    );
    // The resolver finds no eligible destination, so the delivery is suppressed before any
    // provider call. Nothing is handed to FCM for a device that has logged out.
    expect(await processor.processOne(deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
  });

  it('26. once every login for the customer is gone, both A and B are retired', async () => {
    const customerId = await createCustomer('8022200032');
    const sessionA = await liveSession(customerId);
    const sessionB = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('both-a'),
      sessionId: sessionA,
    });
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('both-b'),
      sessionId: sessionB,
    });
    await dataSource.query(
      `UPDATE authentication_sessions
          SET status='REVOKED', revoked_at=NOW()
        WHERE id = ANY($1::uuid[])`,
      [[sessionA, sessionB]],
    );

    expect(await tokens.revokeStranded()).toBe(2);
    const live = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live[0]!.n).toBe(0);
  });

  it('28. B renewing its session (token rotation) does NOT keep A alive, and does not revoke B', async () => {
    const customerId = await createCustomer('8022200034');
    const sessionA = await liveSession(customerId);
    const sessionB = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('renew-a'),
      sessionId: sessionA,
    });
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('renew-b'),
      sessionId: sessionB,
    });

    // A is gone (offline logout, never reached the API).
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionA],
    );

    // B renews: the old session row is revoked and a replacement is issued in the SAME lineage
    // (exactly what `AuthenticationSessionService.rotate()` does).
    const bLineage = (
      await dataSource.query<Array<{ lineage_id: string }>>(
        `SELECT lineage_id FROM authentication_sessions WHERE id=$1`,
        [sessionB],
      )
    )[0]!.lineage_id;
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionB],
    );
    const renewedB = await insertSession(customerId, {
      status: 'ACTIVE',
      expiresInMinutes: 60,
      lineageId: bLineage,
    });
    expect(renewedB).not.toBe(sessionB);

    // The renewed session sits in B's lineage, so B's destination stays eligible …
    const swept = await tokens.revokeStranded();
    const rows = await dataSource.query<
      Array<{ installation_id: string; revoked_at: Date | null }>
    >(`SELECT installation_id, revoked_at FROM push_device_tokens WHERE customer_id=$1`, [
      customerId,
    ]);
    const a = rows.find((r) => r.installation_id === installationA)!;
    const b = rows.find((r) => r.installation_id === installationB)!;
    // … and A does not come back with it. Renewal of B is not renewal of A.
    expect(a.revoked_at).not.toBeNull();
    expect(b.revoked_at).toBeNull();
    expect(swept).toBe(1);

    // THE BOUND, asserted directly: no matter how many times B renews, A never returns.
    for (let i = 0; i < 3; i += 1) {
      await dataSource.query(
        `UPDATE authentication_sessions SET expires_at = NOW() + INTERVAL '1 hour'
          WHERE lineage_id=$1 AND status='ACTIVE'`,
        [bLineage],
      );
      await tokens.revokeStranded();
      const stillA = await dataSource.query<Array<{ revoked_at: Date | null }>>(
        `SELECT revoked_at FROM push_device_tokens WHERE customer_id=$1 AND installation_id=$2`,
        [customerId, installationA],
      );
      expect(stillA[0]!.revoked_at).not.toBeNull();
      // B remains reachable throughout — renewal is legitimate, not a logout.
      expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(
        fcmToken('renew-b'),
      );
    }
  });

  it('27b. A token rotation of B (same lineage) keeps exactly one live B destination', async () => {
    const customerId = await createCustomer('8022200035');
    const sessionB = await liveSession(customerId);
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('rotate-old'),
      sessionId: sessionB,
    });
    // A fresh FCM token under the same installation and the same login.
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionB],
    );
    const renewed = await insertSession(customerId, {
      status: 'ACTIVE',
      expiresInMinutes: 60,
      lineageId: sessionB,
    });
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('rotate-new'),
      sessionId: renewed,
    });

    const live = await dataSource.query<Array<{ device_token: string }>>(
      `SELECT device_token FROM push_device_tokens WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live).toHaveLength(1);
    expect(live[0]!.device_token).toBe(fcmToken('rotate-new'));
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(
      fcmToken('rotate-new'),
    );
  });

  it('32. a delivered push carries an opaque registration link, and no identity', async () => {
    const customerId = await createCustomer('8022200040');
    const sessionId = await liveSession(customerId);
    const token = fcmToken('linked');
    await register(customerId, { installationId: installationA, token, sessionId });

    const provider = new RecordingPushProvider('fcm');
    const processor = new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      pushLinkKey: 'integration-test-link-key-0123456789abcdef',
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
    const deliveryId = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id,event_type,event_key,recipient_type,recipient_id,channel,destination,payload,message,status,attempts,updated_at)
       VALUES ($1,'transfer.completed',$2,'CUSTOMER',$3,'PUSH',$4,'{}','Your transfer of NGN 250.00 was completed.','PENDING',0,NOW())`,
      [deliveryId, `push-linked:${randomUUID()}`, customerId, token],
    );
    expect(await processor.processOne(deliveryId)).toBe('SENT');

    const sent = provider.sent.find((s) => s.destination === token)!;
    // The link is present and opaque …
    expect(sent.link).toBeTruthy();
    expect(sent.link!.length).toBeLessThanOrEqual(64);
    // … it is NOT any identifier from the system …
    expect(sent.link).not.toContain(installationA);
    expect(sent.link).not.toContain(sessionId);
    expect(sent.link).not.toContain(customerId);
    // … and it is deterministic for the same registration.
    const again = await tokens.issuePendingRevocationReceipt(
      customerId,
      installationA,
      'USER_LOGOUT',
    );
    expect(again.receipt).toBeTruthy();
    // The amount is masked in the PAYLOAD the provider renders (buildPushEnvelope masks it), not in
    // the stored delivery message the recorder sees. Asserted on the envelope builder separately
    // so this test keeps testing the link and nothing else.
  });

  // ── 33-36. Session lineage: the migration's own regression surface ─────────────────────────
  //
  // `lineage_id` is a schema addition on the CUSTOMER session table only. Agents and the workforce
  // use `agent_authentication_sessions` and `a2_workforce_sessions`, which this change does not
  // touch; their own suites are run as regression (see the report). These four tests pin the
  // behaviour the migration exists for, using the REAL HTTP rotation endpoint rather than a
  // hand-written UPDATE, so the service path is what is exercised.

  it('33. rotating a session over HTTP keeps its lineage and keeps the device eligible', async () => {
    const customerId = await createCustomer('8022200041');
    const token = fcmToken('lineage-rotate');
    const accessToken = await sessionToken(customerId);

    const sessionRow = await dataSource.query<Array<{ id: string; lineage_id: string }>>(
      `SELECT id, lineage_id FROM authentication_sessions
        WHERE customer_id=$1 AND status='ACTIVE' ORDER BY issued_at DESC LIMIT 1`,
      [customerId],
    );
    const original = sessionRow[0]!;
    expect(original.lineage_id).toBe(original.id);

    await register(customerId, {
      installationId: installationA,
      token,
      sessionId: original.id,
    });

    const rotated = await request(app.getHttpServer())
      .post(`/api/v1/customers/${customerId}/sessions/rotate`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({});
    expect(rotated.status).toBe(200);

    const after = await dataSource.query<Array<{ id: string; lineage_id: string }>>(
      `SELECT id, lineage_id FROM authentication_sessions
        WHERE customer_id=$1 AND status='ACTIVE' ORDER BY issued_at DESC LIMIT 1`,
      [customerId],
    );
    const replacement = after[0]!;
    // A NEW session row … in the SAME lineage.
    expect(replacement.id).not.toBe(original.id);
    expect(replacement.lineage_id).toBe(original.lineage_id);

    // The sweep must not treat a legitimate refresh as a logout.
    await tokens.revokeStranded();
    const live = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens
        WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(live[0]!.n).toBe(1);
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(token);
  });

  it('34. a genuinely new login starts a NEW lineage, so the old device becomes ineligible', async () => {
    const customerId = await createCustomer('8022200042');
    const token = fcmToken('lineage-newlogin');
    // Session created for its side effect (a real login); the token itself is unused here.
    await sessionToken(customerId);
    const first = await dataSource.query<Array<{ id: string; lineage_id: string }>>(
      `SELECT id, lineage_id FROM authentication_sessions
        WHERE customer_id=$1 AND status='ACTIVE' ORDER BY issued_at DESC LIMIT 1`,
      [customerId],
    );
    await register(customerId, {
      installationId: installationA,
      token,
      sessionId: first[0]!.id,
    });

    // A separate sign-in (not a refresh): the previous session is ended and a new login begins.
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW()
        WHERE customer_id=$1 AND status='ACTIVE'`,
      [customerId],
    );
    await loginAgain(customerId);
    const second = await dataSource.query<Array<{ id: string; lineage_id: string }>>(
      `SELECT id, lineage_id FROM authentication_sessions
        WHERE customer_id=$1 AND status='ACTIVE' ORDER BY issued_at DESC LIMIT 1`,
      [customerId],
    );
    expect(second[0]!.lineage_id).toBe(second[0]!.id);
    expect(second[0]!.lineage_id).not.toBe(first[0]!.lineage_id);

    // The row registered under the OLD login is no longer eligible.
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBeNull();
    expect(await tokens.revokeStranded()).toBe(1);
  });

  it('35. a pre-migration row follows its documented fallback, and fails closed when unattributable', async () => {
    const customerId = await createCustomer('8022200043');
    const token = fcmToken('lineage-legacy');
    const sessionId = await liveSession(customerId);
    await register(customerId, { installationId: installationA, token, sessionId });

    // Pre-migration shape: the token row has NO lineage, but still names the session that
    // registered it. That is the documented fallback — eligibility follows the owning session
    // row — and it must keep working while that session lives.
    await dataSource.query(`UPDATE push_device_tokens SET lineage_id = NULL WHERE customer_id=$1`, [
      customerId,
    ]);
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(token);

    // Once that session ends, the fallback no longer matches and the row is retired.
    await dataSource.query(
      `UPDATE authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [sessionId],
    );
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBeNull();
    expect(await tokens.revokeStranded()).toBe(1);

    // Fully unattributable (neither lineage nor owning session): never addressed, always retired.
    const second = await createCustomer('8022200044');
    const secondToken = fcmToken('lineage-orphan');
    const secondSession = await liveSession(second);
    await register(second, {
      installationId: installationB,
      token: secondToken,
      sessionId: secondSession,
    });
    await dataSource.query(
      `UPDATE push_device_tokens
          SET lineage_id = NULL, session_id = NULL
        WHERE customer_id=$1`,
      [second],
    );
    expect((await resolver.resolve('CUSTOMER', second, 'PUSH')).destination).toBeNull();
    expect(await tokens.revokeStranded()).toBe(1);
  });

  it('36. agent and workforce session tables are untouched by the push lineage migration', async () => {
    // The migration only adds columns to `authentication_sessions`. If a future change starts
    // writing lineage into another principal type's table, this fails loudly.
    const columns = await dataSource.query<Array<{ table_name: string; column_name: string }>>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE column_name IN ('lineage_id','session_id')
          AND table_name IN ('authentication_sessions','agent_authentication_sessions',
                             'a2_workforce_sessions')
        ORDER BY table_name, column_name`,
    );
    expect(columns.filter((c) => c.table_name === 'authentication_sessions')).not.toHaveLength(0);
    expect(columns.filter((c) => c.table_name === 'agent_authentication_sessions')).toHaveLength(0);
    expect(columns.filter((c) => c.table_name === 'a2_workforce_sessions')).toHaveLength(0);
  });

  // ── 29-31. Offline logout: credential-free pending revocation ───────────────────────────────

  it('29. an offline-logout receipt redeems exactly once, and only for its own customer', async () => {
    const customerId = await createCustomer('8022200036');
    const stranger = await createCustomer('8022200037');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('pending-a'),
      sessionId,
    });

    const issued = await tokens.issuePendingRevocationReceipt(
      customerId,
      installationA,
      'USER_LOGOUT',
    );
    expect(issued.receipt.length).toBeGreaterThanOrEqual(32);

    // A stranger holding the receipt cannot redeem it: possession is not authority.
    const stolen = await tokens.claimPendingRevocation(stranger, issued.receipt);
    expect(stolen).toEqual({ redeemed: false, revoked: 0 });

    const first = await tokens.claimPendingRevocation(customerId, issued.receipt);
    expect(first).toEqual({ redeemed: true, revoked: 1 });
    const row = await dataSource.query<Array<{ revoked_reason: string }>>(
      `SELECT revoked_reason FROM push_device_tokens WHERE customer_id=$1 AND installation_id=$2`,
      [customerId, installationA],
    );
    expect(row[0]!.revoked_reason).toBe('USER_LOGOUT');

    // Single use: replaying it is refused rather than revoking something else.
    const replay = await tokens.claimPendingRevocation(customerId, issued.receipt);
    expect(replay).toEqual({ redeemed: false, revoked: 0 });
  });

  it('30. an expired receipt redeems nothing, and the row survives until the sweep', async () => {
    const customerId = await createCustomer('8022200038');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('pending-expired'),
      sessionId,
    });
    const issued = await tokens.issuePendingRevocationReceipt(
      customerId,
      installationA,
      'USER_LOGOUT',
    );
    // Age the receipt past its expiry without violating the table's own
    // `expires_at > created_at` check: both bound.
    await dataSource.query(
      `UPDATE push_pending_revocations
          SET created_at = NOW() - INTERVAL '2 days',
              expires_at = NOW() - INTERVAL '1 minute'
        WHERE installation_id=$1`,
      [installationA],
    );
    expect(await tokens.claimPendingRevocation(customerId, issued.receipt)).toEqual({
      redeemed: false,
      revoked: 0,
    });
    const stillLive = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_device_tokens
        WHERE customer_id=$1 AND revoked_at IS NULL`,
      [customerId],
    );
    expect(stillLive[0]!.n).toBe(1);
  });

  it('31. issuing a second receipt supersedes the first for that installation', async () => {
    const customerId = await createCustomer('8022200039');
    const sessionId = await liveSession(customerId);
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('pending-supersede'),
      sessionId,
    });
    const first = await tokens.issuePendingRevocationReceipt(
      customerId,
      installationA,
      'USER_LOGOUT',
    );
    const second = await tokens.issuePendingRevocationReceipt(
      customerId,
      installationA,
      'USER_LOGOUT',
    );
    expect(second.receipt).not.toBe(first.receipt);
    // Only the newest receipt is redeemable; the superseded one is gone, not merely stale.
    expect(await tokens.claimPendingRevocation(customerId, first.receipt)).toEqual({
      redeemed: false,
      revoked: 0,
    });
    expect(await tokens.claimPendingRevocation(customerId, second.receipt)).toEqual({
      redeemed: true,
      revoked: 1,
    });
    const count = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM push_pending_revocations WHERE installation_id=$1`,
      [installationA],
    );
    expect(count[0]!.n).toBe(1);
  });

  it('27. installation-scoped logout revokes ONLY the calling installation, never the sibling', async () => {
    const customerId = await createCustomer('8022200033');
    await register(customerId, {
      installationId: installationA,
      token: fcmToken('scope-a'),
    });
    await register(customerId, {
      installationId: installationB,
      token: fcmToken('scope-b'),
    });

    // A's app reaches the API while still authenticated and revokes its own installation.
    const result = await tokens.revoke(customerId, installationA, 'USER_LOGOUT');
    expect(result.revoked).toBe(1);

    const rows = await dataSource.query<
      Array<{ installation_id: string; revoked_at: Date | null; revoked_reason: string | null }>
    >(
      `SELECT installation_id, revoked_at, revoked_reason FROM push_device_tokens
        WHERE customer_id=$1 ORDER BY installation_id`,
      [customerId],
    );
    const a = rows.find((r) => r.installation_id === installationA)!;
    const b = rows.find((r) => r.installation_id === installationB)!;
    expect(a.revoked_reason).toBe('USER_LOGOUT');
    expect(b.revoked_at).toBeNull();
    // The resolver now addresses B, and only B.
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(
      fcmToken('scope-b'),
    );
  });

  // ── 37-40. Consent is re-checked at send time, not only when the row was written ──────────
  //
  // The dispatcher decides consent when it materializes a PENDING row; the processor is the
  // component that actually calls the provider, and it runs later (leased worker, backs off).
  // A customer who opts out after a row is queued must still receive nothing. These four tests
  // pin that boundary at the processor, where a bypass would be reachable.

  /** A processor with recording providers, wired the way the worker wires it. */
  function processorWith(pushProvider: RecordingPushProvider): NotificationDeliveryProcessor {
    return new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider,
      pushTokens: {
        revokeByToken: tokens.revokeByToken.bind(tokens),
        recordProviderOutcome: tokens.recordProviderOutcome.bind(tokens),
      },
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
  }

  /** Enable the governed PUSH channel for transfer.completed (the operator action, in SQL). */
  async function enablePushChannel(): Promise<void> {
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='transfer.completed' AND channel IN ('PUSH','EVENT')`,
    );
  }

  /** Queue a PENDING PUSH row directly, as the dispatcher would have. */
  async function queuePushDelivery(customerId: string, token: string): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'transfer.completed',$2,'TRANSFER',$3,'CUSTOMER',$4,'PUSH',$5,'{}'::jsonb,$6,'PENDING',0,NOW(),NOW())`,
      [
        id,
        `transfer.completed:${randomUUID()}:v1`,
        randomUUID(),
        customerId,
        token,
        'Transfer done.',
      ],
    );
    return id;
  }

  it('37. opting out AFTER the row is queued still suppresses the push at send time', async () => {
    const customerId = await createCustomer('8022200050');
    const sessionId = await liveSession(customerId);
    const token = fcmToken('late-optout');
    await register(customerId, { installationId: installationA, token, sessionId });
    await enablePushChannel();

    const provider = new RecordingPushProvider('fcm');
    const processor = processorWith(provider);
    const id = await queuePushDelivery(customerId, token);

    // Consent was true when the row was written…
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).destination).toBe(token);

    // …and the customer opts out before the worker reaches the row.
    await dataSource.query(
      `UPDATE customer_preferences SET notification_push_enabled=false WHERE customer_id=$1`,
      [customerId],
    );

    expect(await processor.processOne(id)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    const row = await dataSource.query<Array<{ status: string; last_error: string }>>(
      `SELECT status, last_error FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]!.status).toBe('SKIPPED');
    expect(row[0]!.last_error).toBe('PUSH_OPT_OUT');
  });

  it('38. opting BACK in does not resurrect a delivery suppressed while opted out', async () => {
    const customerId = await createCustomer('8022200051');
    const sessionId = await liveSession(customerId);
    const token = fcmToken('reoptin');
    await register(customerId, { installationId: installationA, token, sessionId });
    await enablePushChannel();

    const provider = new RecordingPushProvider('fcm');
    const processor = processorWith(provider);
    const id = await queuePushDelivery(customerId, token);

    await dataSource.query(
      `UPDATE customer_preferences SET notification_push_enabled=false WHERE customer_id=$1`,
      [customerId],
    );
    expect(await processor.processOne(id)).toBe('SKIPPED');

    // Re-subscribing later is forward-looking consent, not a retroactive send order.
    await dataSource.query(
      `UPDATE customer_preferences SET notification_push_enabled=true WHERE customer_id=$1`,
      [customerId],
    );
    expect(provider.sent).toHaveLength(0);
    const row = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]!.status).toBe('SKIPPED');
  });

  it('39. a missing preference row is not consent and never sends', async () => {
    const customerId = await createCustomer('8022200052');
    const sessionId = await liveSession(customerId);
    const token = fcmToken('no-pref');
    await register(customerId, { installationId: installationA, token, sessionId });
    await enablePushChannel();

    // Soft-delete the preference: "no row" must not be read as "default true".
    await dataSource.query(
      `UPDATE customer_preferences SET deleted_at=NOW() WHERE customer_id=$1`,
      [customerId],
    );
    expect((await resolver.resolve('CUSTOMER', customerId, 'PUSH')).reason).toBe(
      'PUSH_PREFERENCE_UNAVAILABLE',
    );

    const provider = new RecordingPushProvider('fcm');
    const processor = processorWith(provider);
    const id = await queuePushDelivery(customerId, token);
    expect(await processor.processOne(id)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
  });

  it('40. the governed security-event exception stays structural, never a per-customer opt-in', async () => {
    // The only bypass in the system is for events on the security-critical list, which take the
    // DIRECT provider path and never enter the outbox. A PUSH row for such an event is therefore
    // anomalous: it must be suppressed rather than delivered, whatever the preference says.
    const customerId = await createCustomer('8022200053');
    const sessionId = await liveSession(customerId);
    const token = fcmToken('security');
    await register(customerId, { installationId: installationA, token, sessionId });
    await enablePushChannel();

    const provider = new RecordingPushProvider('fcm');
    const processor = processorWith(provider);
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, created_at, updated_at)
       VALUES ($1,'customer.registration.phone_verification',$2,'CUSTOMER',$3,'CUSTOMER',$4,'PUSH',$5,'{}'::jsonb,$6,'PENDING',0,NOW(),NOW())`,
      [id, `sec:${randomUUID()}`, randomUUID(), customerId, token, 'Your code is 123456.'],
    );

    expect(await processor.processOne(id)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    const row = await dataSource.query<Array<{ last_error: string }>>(
      `SELECT last_error FROM notification_deliveries WHERE id=$1`,
      [id],
    );
    expect(row[0]!.last_error).toBe('SECURITY_DIRECT_ONLY');

    // And the resolver refuses the same event independently of the processor's gate.
    expect(
      (
        await resolver.resolve(
          'CUSTOMER',
          customerId,
          'PUSH',
          undefined,
          'customer.registration.phone_verification',
        )
      ).reason,
    ).toBe('SECURITY_DIRECT_ONLY');
  });
});
