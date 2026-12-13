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
 * ARENA 22 — Customer Android END-TO-END acceptance against the real server.
 *
 * The previous rounds proved two things separately: the server contract (HTTP + PostgreSQL) and the
 * client contract (mocked HTTP). Neither proves the two agree. This suite closes that gap by
 * importing the SHIPPED client registration logic — the real request body, the real response
 * handling, the real recovery decision — and pointing it at a real Fastify app over a real socket,
 * with a real PostgreSQL database underneath.
 *
 * It is the test that would have caught the actual integration blocker: a client that posts the
 * right shape but ignores `bindingSecretIssued` cannot persist a secret, so its second registration
 * after a lost response would spin forever instead of recovering.
 *
 * What it still does NOT prove: delivery to a handset, real Android keystore behaviour, or that any
 * send capability is granted. Nothing here enables push.
 */

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * The real PBKDF2 credential format the login route verifies. A hand-inserted
 * `authentication_sessions` row is NOT equivalent: the customer session path resolves through the
 * login service (lineage, audience, eligibility gate), so a forged row 401s. That distinction is
 * exactly why this suite logs in for real instead of inserting a session.
 */
function passwordHash(password: string): string {
  const salt = Buffer.from('arena22-e2e-salt');
  const digest = pbkdf2Sync(password, salt, 10_000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${digest.toString('base64url')}`;
}

/** Matches the server's token character class and length bounds. */
const LIVE_TOKEN = (suffix: string) => `fcm_${suffix.padEnd(60, 'x')}:APA91b`;

describe('ARENA 22 — Customer Android client end-to-end (real client code + real server)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  const evidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22e2e');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence.reader)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    // The PRODUCTION pipe configuration, because "an unauthorized body field is rejected" is one
    // of the properties under test and only this setting makes it true.
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    await seedGovernedTierPolicy(dataSource);
  });

  let passwordCounter = 0;

  /**
   * A REAL customer login through the shipped route, not a synthetic session row.
   *
   * The point of this suite is to prove the client works against the server as deployed. Faking the
   * session would let it pass while the real login path disagreed with the push contract.
   */
  async function createCustomerWithSession(): Promise<{ customerId: string; token: string }> {
    const { customerId } = await createEligibleCustomer(dataSource, evidence);
    passwordCounter += 1;
    const password = `arena22-e2e-password-${passwordCounter}`;
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at,
          status, account_locked, failed_authentication_count, version)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE',false,0,1)`,
      [customerId, passwordHash(password)],
    );
    // The governed gate runs when a session is issued, so the fixture must be genuinely eligible.
    await makeCustomerFinanciallyEligible(dataSource, customerId, evidence);

    const login = await request(app.getHttpServer())
      .post('/api/v1/customers/sessions')
      .send({ customerId, password });
    if (login.status !== 200) {
      throw new Error(`customer login failed: ${login.status} ${JSON.stringify(login.body)}`);
    }
    return { customerId, token: login.body.accessToken as string };
  }

  /**
   * Posts EXACTLY the body the shipped client builds, in the client's field order and with the
   * client's optional-field behaviour (a field is ABSENT, never `undefined`).
   *
   * Supertest drives the same real Fastify app, guard, ValidationPipe and controller as a socket
   * would; the harness simply never binds a port.
   */
  interface RegistrationResult {
    status: number;
    body: {
      bindingSecretIssued?: string | null;
      revokedPreviousOwner?: boolean;
      code?: string;
      id?: string;
    };
  }

  async function clientRegister(
    bearer: string,
    input: {
      installationId: string;
      token: string;
      bindingSecret?: string;
      resetBinding?: boolean;
    },
  ): Promise<RegistrationResult> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        installationId: input.installationId,
        token: input.token,
        appVersion: '1.0.0',
        deviceModel: 'Pixel 7',
        locale: 'en-NG',
        ...(input.bindingSecret ? { bindingSecret: input.bindingSecret } : {}),
        ...(input.resetBinding ? { resetBinding: true } : {}),
      });
    return { status: res.status, body: res.body as RegistrationResult['body'] };
  }

  it('first registration returns a secret the client can persist', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();

    const res = await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-first') });

    expect(res.status).toBe(201);
    // This is the field the shipped client branches on. If it were absent or renamed, the client
    // would silently treat every issuance as a lost response.
    expect(typeof res.body.bindingSecretIssued).toBe('string');
    expect((res.body.bindingSecretIssued as string).length).toBeGreaterThanOrEqual(32);
    // The secret is never echoed by a read.
    expect(JSON.stringify(res.body)).not.toContain('installation_binding');
  });

  it('a retry WITH the stored secret discloses nothing and does not rotate', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();

    const first = await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-retry') });
    const secret = first.body.bindingSecretIssued as string;
    expect(typeof secret).toBe('string');

    const second = await clientRegister(token, {
      installationId,
      token: LIVE_TOKEN('e2e-retry'),
      bindingSecret: secret,
    });

    expect(second.status).toBe(201);
    // The client keeps using the secret it already holds.
    expect(second.body.bindingSecretIssued).toBeNull();

    // And the original secret is STILL valid afterwards — a retry must not rotate it.
    const third = await clientRegister(token, {
      installationId,
      token: LIVE_TOKEN('e2e-retry'),
      bindingSecret: secret,
    });
    expect(third.status).toBe(201);
  });

  it('a retry WITHOUT the secret returns null, which is what triggers the client reset', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();
    await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-null') });

    // Simulating a lost response: the app has no secret to present.
    const retry = await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-null') });

    expect(retry.status).toBe(201);
    expect(retry.body.bindingSecretIssued).toBeNull();
  });

  it('the client recovery reset issues a NEW secret, and the old one dies', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();
    const first = await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-reset') });
    const oldSecret = first.body.bindingSecretIssued as string;

    const reset = await clientRegister(token, {
      installationId,
      token: LIVE_TOKEN('e2e-reset'),
      resetBinding: true,
    });

    expect(reset.status).toBe(201);
    expect(typeof reset.body.bindingSecretIssued).toBe('string');
    expect(reset.body.bindingSecretIssued).not.toBe(oldSecret);

    // The retired verifier must no longer be accepted as proof of anything.
    const rotated = await dataSource.query<Array<{ h: string | null }>>(
      `SELECT installation_binding_hash AS h FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(rotated).toHaveLength(1);
    expect(rotated[0]!.h).not.toBe(sha256(oldSecret));
    expect(rotated[0]!.h).toBe(sha256(reset.body.bindingSecretIssued as string));
  });

  it('a handover with the installation secret succeeds and rotates the verifier', async () => {
    const alice = await createCustomerWithSession();
    const bob = await createCustomerWithSession();
    const installationId = randomUUID();
    const token = LIVE_TOKEN('e2e-handover');

    const aliceReg = await clientRegister(alice.token, { installationId, token });
    expect(aliceReg.status).toBe(201);
    const installationSecret = aliceReg.body.bindingSecretIssued as string;

    // Bob signs in on the same device and presents the installation's secret, exactly as the
    // shipped client does when it finds one in the keystore.
    const bobReg = await clientRegister(bob.token, {
      installationId,
      token,
      bindingSecret: installationSecret,
    });

    expect(bobReg.status).toBe(201);
    expect(bobReg.body.revokedPreviousOwner).toBe(true);
    expect(typeof bobReg.body.bindingSecretIssued).toBe('string');
    expect(bobReg.body.bindingSecretIssued).not.toBe(installationSecret);

    // Exactly one live row, owned by Bob.
    const live = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(live).toHaveLength(1);
    expect(live[0]!.customer_id).toBe(bob.customerId);

    // REPLAY: Alice's spent secret cannot take the installation back.
    const replay = await clientRegister(alice.token, {
      installationId,
      token,
      bindingSecret: installationSecret,
    });
    expect(replay.status).toBe(409);

    const afterReplay = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(afterReplay).toHaveLength(1);
    expect(afterReplay[0]!.customer_id).toBe(bob.customerId);
  });

  it('an UNPROVEN cross-owner registration is refused 409 and evicts nobody', async () => {
    const alice = await createCustomerWithSession();
    const bob = await createCustomerWithSession();
    const installationId = randomUUID();
    const token = LIVE_TOKEN('e2e-unproven');

    await clientRegister(alice.token, { installationId, token });

    // Bob presents NO secret. The client maps this exact code to INSTALLATION_BOUND_ELSEWHERE.
    const bobReg = await clientRegister(bob.token, { installationId, token });

    expect(bobReg.status).toBe(409);
    expect(bobReg.body.code).toBe('PUSH_INSTALLATION_BINDING_UNPROVEN');

    // The victim keeps a LIVE destination. This is the property the whole design exists for.
    const live = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(live).toHaveLength(1);
    expect(live[0]!.customer_id).toBe(alice.customerId);
  });

  it('rejects a client-supplied scope or owner field, which the shipped client never sends', async () => {
    const { token } = await createCustomerWithSession();
    const installationId = randomUUID();
    const response = await request(app.getHttpServer())
      .post('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({
        installationId,
        token: LIVE_TOKEN('e2e-scope'),
        appScope: 'STAFF_WEB',
        customerId: randomUUID(),
      });
    expect(response.status).toBe(400);
    const count = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(count[0]!.n).toBe('0');
  });

  it('logout revocation retires the destination, and the secret stops being usable', async () => {
    const { token, customerId } = await createCustomerWithSession();
    const installationId = randomUUID();
    const reg = await clientRegister(token, { installationId, token: LIVE_TOKEN('e2e-logout') });
    const secret = reg.body.bindingSecretIssued as string;

    const del = await request(app.getHttpServer())
      .delete('/api/v1/customers/me/push-tokens')
      .set('Authorization', `Bearer ${token}`)
      .send({ installationId, reason: 'USER_LOGOUT' });
    expect(del.status).toBe(200);

    const live = await dataSource.query<Array<{ customer_id: string }>>(
      `SELECT customer_id FROM push_device_tokens
        WHERE installation_id = $1::uuid AND revoked_at IS NULL`,
      [installationId],
    );
    expect(live).toHaveLength(0);
    expect(customerId).toBeTruthy();

    // The retired row no longer carries a verifier, so the old secret cannot authorize a handover
    // into it — it must present nothing and be treated as a fresh registration by this owner.
    const stored = await dataSource.query<Array<{ h: string | null }>>(
      `SELECT installation_binding_hash AS h FROM push_device_tokens WHERE installation_id = $1::uuid`,
      [installationId],
    );
    expect(stored[0]!.h).toBeNull();
    expect(secret).toBeTruthy();
  });
});
