import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { CustomerTransactionPinService } from '../src/customer/customer-transaction-pin.service';
import {
  CustomerStatus,
  CustomerKycLevel,
  CustomerKycStatus,
} from '../src/customer/customer.enums';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import type { TierEvidenceSnapshot } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { TestNotificationProvider } from '../src/notification/notification-provider.interface';
import { approveIsolatedKycTierPolicy } from './support/kyc-governance-fixtures';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

/**
 * ARENA 20 — explicit credential backward-compatibility regressions.
 *
 * These cases deliberately KEEP legacy fixtures (they are the point of the suite):
 * pre-transition nonnumeric/long login credentials, staff-issued temporary credentials,
 * and six-digit transaction PINs must all keep working while new issuance follows the
 * approved contracts (six-digit passcode, four-digit PIN) with authoritative validation.
 * No credential value in this file is a production secret; all are test fixtures.
 */

const cluster = isolatedKycCluster();
const socket = cluster.socketDirectory;
const databaseName = `kyc_arena20_credcompat_${randomUUID().replace(/-/g, '')}`;
const admin = new DataSource({
  type: 'postgres',
  host: socket,
  port: cluster.port,
  username: 'kyc_synthetic',
  database: 'postgres',
  synchronize: false,
  migrationsRun: false,
  entities: [],
  migrations: [],
});

let created = false;
let db: DataSource;
let app: NestFastifyApplication;
const sms = new TestNotificationProvider();
const snapshots = new Map<string, TierEvidenceSnapshot>();
let phoneCounter = 7000000;

function nextNormalizedPhone(): string {
  phoneCounter += 1;
  return `808${String(phoneCounter).padStart(7, '0')}`;
}

function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(secret, salt, 10000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

async function seedCustomerWithPassword(
  password: string,
): Promise<{ customerId: string; phone: string }> {
  const customerId = randomUUID();
  const phone = nextNormalizedPhone();
  await db.query(
    `INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic)
     VALUES($1,$2,'INDIVIDUAL',$3,$4,$5,false)`,
    [
      customerId,
      `cus-${customerId.slice(0, 12)}`,
      CustomerStatus.ACTIVE,
      CustomerKycLevel.LEVEL_1,
      CustomerKycStatus.APPROVED,
    ],
  );
  await db.query(
    `INSERT INTO customer_profiles(id,customer_id,display_name,first_name,last_name,date_of_birth,is_active)
     VALUES($1,$2,'Ada Lovelace','Ada','Lovelace','1992-04-12',true)`,
    [randomUUID(), customerId],
  );
  await db.query(
    `INSERT INTO customer_contact_methods(id,customer_id,type,value,normalized_value,is_primary,verified_at)
     VALUES($1,$2,'PHONE',$3,$3,true,clock_timestamp())`,
    [randomUUID(), customerId, phone],
  );
  await db.query(
    `INSERT INTO customer_kyc_assessments(id,customer_id,kyc_level,kyc_status,assessed_by,is_current,expires_at)
     VALUES($1,$2,'LEVEL_1','APPROVED','fixture',true,clock_timestamp()+interval '1 hour')`,
    [randomUUID(), customerId],
  );
  snapshots.set(customerId, {
    identityRevision: 'rev-1',
    evidence: [
      {
        id: randomUUID(),
        customerId,
        identityRevision: 'rev-1',
        type: 'BVN',
        status: 'VERIFIED',
        provenance: 'VERIFIED_PROVIDER',
        verifiedAt: new Date(Date.now() - 10_000),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ],
  });
  await db.query(
    `INSERT INTO customer_authentication_credentials(
       id,customer_id,password_hash,hash_algorithm,password_version,status,
       rotation_required,password_expires_at,mobile_otp_required
     ) VALUES($1,$2,$3,'PBKDF2',1,'ACTIVE',false,null,false)`,
    [randomUUID(), customerId, hashSecret(password)],
  );
  return { customerId, phone };
}

async function login(customerId: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/customers/sessions',
    payload: { customerId, password },
  });
}

beforeAll(async () => {
  await admin.initialize();
  await assertIsolatedKycCluster(admin, cluster);
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  db = new DataSource({
    type: 'postgres',
    host: socket,
    port: cluster.port,
    username: 'kyc_synthetic',
    database: databaseName,
    synchronize: false,
    migrationsRun: false,
    migrationsTableName: 'typeorm_migrations',
    entities: [`${__dirname}/../src/**/*.entity.ts`],
    migrations: [`${__dirname}/../src/migrations/*.ts`],
  });
  await db.initialize();
  await db.runMigrations({ transaction: 'all' });

  const { AppModule } = await import('../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(db)
    .overrideProvider(KycTierEvidenceReader)
    .useValue({ read: (_m: unknown, id: string) => Promise.resolve(snapshots.get(id) ?? null) })
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(sms)
    .compile();

  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  // Session issuance depends on the governed tier policy singleton (as every other
  // isolated suite seeds); approve the same fixture definition they use.
  const req = { all: [], any: [] };
  const definition = {
    regulatoryRequirementsConfirmed: true,
    effectiveFrom: '2020-01-01T00:00:00.000Z',
    effectiveUntil: null,
    regulatory: { LEVEL_1: req, LEVEL_2: req },
    operator: { LEVEL_1: req, LEVEL_2: req },
  };
  await approveIsolatedKycTierPolicy(db, cluster, definition);
}, 180_000);

afterAll(async () => {
  if (app) await app.close();
  if (db?.isInitialized) await db.destroy();
  if (admin.isInitialized) {
    if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin.destroy();
  }
});

describe('ARENA 20 credential backward compatibility (isolated PG)', () => {
  test('1. existing nonnumeric, longer-than-six login credentials still authenticate', async () => {
    const legacy = 'Correct-Horse-Battery-Staple-99!';
    const { customerId } = await seedCustomerWithPassword(legacy);
    const ok = await login(customerId, legacy);
    expect(ok.statusCode).toBe(200);
    expect(ok.json<{ accessToken: string }>().accessToken).toBeTruthy();
    const refused = await login(customerId, 'Wrong-Horse-Battery-Staple-99!');
    expect(refused.statusCode).toBe(401);
  });

  test('2. staff-issued temporary credential still works as rotation proof and rotates to six digits', async () => {
    const temp = 'TempPass2026!';
    const { customerId } = await seedCustomerWithPassword(temp);
    await db.query(
      `UPDATE customer_authentication_credentials SET rotation_required=true,
         password_expires_at=clock_timestamp()+interval '1 hour'
       WHERE customer_id=$1`,
      [customerId],
    );
    // Rotation proof accepts the temporary credential in its issued format (permissive proof).
    const rotated = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/credentials/rotate',
      payload: { customerId, currentPassword: temp, newPassword: '654321' },
    });
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json<{ accessToken: string }>().accessToken).toBeTruthy();

    // The rotated six-digit passcode is the only credential that authenticates afterwards.
    expect((await login(customerId, '654321')).statusCode).toBe(200);
    expect((await login(customerId, temp)).statusCode).toBe(401);

    const [cred] = await db.query<Array<{ rotation_required: boolean; password_version: number }>>(
      `SELECT rotation_required, password_version FROM customer_authentication_credentials
       WHERE customer_id=$1`,
      [customerId],
    );
    expect(cred!.rotation_required).toBe(false);
    expect(Number(cred!.password_version)).toBe(2);
  });

  test('3. new passcodes are rejected authoritatively for non-six-digit formats', async () => {
    // Rotation issuance (DTO-level, no session required): rejects before any handler work.
    for (const bad of ['1234567', 'abcdef', '12345', '']) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/customers/credentials/rotate',
        payload: { customerId: randomUUID(), currentPassword: 'whatever', newPassword: bad },
      });
      expect(res.statusCode).toBe(400);
    }
    // Complete-registration issuance rejects at the contract boundary too.
    const complete = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/registration',
      payload: {
        phone: '08012345678',
        verificationToken: 'x'.repeat(24),
        password: '1234567',
      },
    });
    expect(complete.statusCode).toBe(400);

    // Self-service change requires a session, then applies the same authoritative rule.
    const { customerId } = await seedCustomerWithPassword('LegacyPass-42!');
    const session = await login(customerId, 'LegacyPass-42!');
    expect(session.statusCode).toBe(200);
    const token = session.json<{ accessToken: string }>().accessToken;
    const change = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/password',
      headers: { authorization: `Bearer ${token}` },
      payload: { currentPassword: 'LegacyPass-42!', newPassword: '1234567' },
    });
    expect(change.statusCode).toBe(400);
  });

  test('4. legacy six-digit transaction PINs still authorize and can be changed to four digits', async () => {
    const { customerId } = await seedCustomerWithPassword('PinOwner-Pass-1!');
    const pinService = app.get(CustomerTransactionPinService);
    await pinService.setTransactionPin(customerId, {
      pinHash: hashSecret('334455'),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
      createOnly: true,
    });
    const session = await login(customerId, 'PinOwner-Pass-1!');
    expect(session.statusCode).toBe(200);
    const token = session.json<{ accessToken: string }>().accessToken;
    const auth = { authorization: `Bearer ${token}` };

    // Usage contract (4-12): the legacy PIN authorizes.
    const verifyLegacy = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/verify',
      headers: auth,
      payload: { pin: '334455' },
    });
    expect(verifyLegacy.statusCode).toBe(200);
    expect(verifyLegacy.json<{ verified: boolean }>().verified).toBe(true);

    // The holder can replace it with an approved four-digit PIN; current-PIN proof stays 4-12.
    const change = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/change',
      headers: auth,
      payload: { currentPin: '334455', newPin: '1234' },
    });
    expect(change.statusCode).toBe(200);

    const verifyNew = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/verify',
      headers: auth,
      payload: { pin: '1234' },
    });
    expect(verifyNew.json<{ verified: boolean }>().verified).toBe(true);
    const verifyOld = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/verify',
      headers: auth,
      payload: { pin: '334455' },
    });
    expect(verifyOld.json<{ verified: boolean }>().verified).toBe(false);
  });

  test('5. new transaction PINs reject non-four-digit values at issuance', async () => {
    const { customerId } = await seedCustomerWithPassword('NewPinOwner-Pass-1!');
    const session = await login(customerId, 'NewPinOwner-Pass-1!');
    expect(session.statusCode).toBe(200);
    const token = session.json<{ accessToken: string }>().accessToken;
    const auth = { authorization: `Bearer ${token}` };

    for (const bad of ['12', '12345', '12345678', 'abcd']) {
      const create = await app.inject({
        method: 'POST',
        url: '/api/v1/customers/me/transaction-pin',
        headers: auth,
        payload: { pin: bad },
      });
      expect(create.statusCode).toBe(400);
    }
    // Change: current proof may be legacy-shaped, but the NEW pin must be exactly four digits.
    const pinService = app.get(CustomerTransactionPinService);
    await pinService.setTransactionPin(customerId, {
      pinHash: hashSecret('987654'),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
      createOnly: true,
    });
    const change = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/change',
      headers: auth,
      payload: { currentPin: '987654', newPin: '12345' },
    });
    expect(change.statusCode).toBe(400);
    const okChange = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/transaction-pin/change',
      headers: auth,
      payload: { currentPin: '987654', newPin: '4321' },
    });
    expect(okChange.statusCode).toBe(200);
  });

  test('6. current-credential proof stays compatible while the changed credential follows the new contract', async () => {
    const legacy = 'Some-Old-Nonnumeric-Credential-77!';
    const { customerId, phone } = await seedCustomerWithPassword(legacy);

    // Wrong current credential with an otherwise-valid new passcode →401 (proof enforced).
    const session = await login(customerId, legacy);
    expect(session.statusCode).toBe(200);
    const token = session.json<{ accessToken: string }>().accessToken;
    const wrongCurrent = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/password',
      headers: { authorization: `Bearer ${token}` },
      payload: { currentPassword: 'not-the-credential', newPassword: '654321' },
    });
    expect(wrongCurrent.statusCode).toBe(401);

    // Correct legacy current credential + six-digit new passcode →200; transition complete.
    const change = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/password',
      headers: { authorization: `Bearer ${token}` },
      payload: { currentPassword: legacy, newPassword: '654321' },
    });
    expect(change.statusCode).toBe(200);
    expect(change.json<{ changed: boolean }>().changed).toBe(true);

    expect((await login(customerId, '654321')).statusCode).toBe(200);
    expect((await login(customerId, legacy)).statusCode).toBe(401);
    // Phone-identifier login (the customer-facing identifier) works with the new passcode too.
    const byPhone = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/sessions',
      payload: { phone: `0${phone}`, password: '654321' },
    });
    expect(byPhone.statusCode).toBe(200);
  });
});
