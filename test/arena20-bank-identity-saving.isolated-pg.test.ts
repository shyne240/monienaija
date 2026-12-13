/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import {
  CustomerKycLevel,
  CustomerKycStatus,
  CustomerStatus,
} from '../src/customer/customer.enums';
import { CustomerBeneficiaryService } from '../src/customer-beneficiary/customer-beneficiary.service';
import {
  CustomerBeneficiaryStatus,
  CustomerBeneficiaryType,
} from '../src/customer-beneficiary/customer-beneficiary.enums';
import { BankBeneficiaryCreationService } from '../src/banking/bank-beneficiary-creation.service';
import { BankingAccountEnquiryService } from '../src/banking/banking-account-enquiry.service';
import { BankRecipientIdentityAndSavingPreference1785753601400 } from '../src/migrations/1785753601400-BankRecipientIdentityAndSavingPreference';
import { ValidateBankRecipientIdentity1785753601401 } from '../src/migrations/1785753601401-ValidateBankRecipientIdentity';
import {
  KycTierEvidenceReader,
  type TierEvidenceSnapshot,
} from '../src/kyc-verification/kyc-tier-evidence.reader';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { TestNotificationProvider } from '../src/notification/notification-provider.interface';
import { approveIsolatedKycTierPolicy } from './support/kyc-governance-fixtures';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

/**
 * ARENA 20 — BANK-IDENTITY-SAVING-PROPOSAL v2 approved implementation, verified ONLY on
 * the disposable, socket-only isolated cluster (never the shared test PG, never shared or
 * production infrastructure).
 *
 * Covers the approval's required test matrix:
 *   1. migration behaviour + canonical-bank FK/CHECK vs governed directory lifecycle
 *      (no invented bank records),
 *   2. cross-bank / cross-type identity + full-identity duplicate resolution,
 *   3. concurrency,
 *   4. saving preference never touching eligibility/status; Save OFF never un-saving an
 *      existing recipient (including a transfer-source structural guard),
 *   5. API compatibility (me-surface projections + PATCH contract),
 *   6. backfill classification (evidence-supported rows only; unknown rows unchanged
 *      and counted for owner decision),
 *   7. failed-migration data preservation (validation gate refuses, changes nothing),
 *   8. rollback conflict gate (no automatic merge/delete) + clean roundtrip.
 */

jest.setTimeout(180_000);

const cluster = isolatedKycCluster();
const socket = cluster.socketDirectory;
const databaseName = `arena20_bank_identity_${randomUUID().replace(/-/g, '')}`;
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
const defaultEnquiry = () =>
  Promise.resolve({ outcome: 'RESOLVED', accountName: 'Fixture Account Holder' });
/** Reassignable inside tests to force failures within the persist transaction (point 5). */
let enquiryImpl: () => Promise<{ outcome: string; accountName?: string }> = defaultEnquiry;

let banksAfterMigrations = '0';
let ownerA = '';
let ownerB = '';
let agentId = '';
let httpCustomer = '';

function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(secret, salt, 10000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

async function seedCustomer(): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic)
     VALUES($1,$2,'INDIVIDUAL',$3,$4,$5,false)`,
    [
      id,
      `cus-${id.slice(0, 12)}`,
      CustomerStatus.ACTIVE,
      CustomerKycLevel.LEVEL_1,
      CustomerKycStatus.APPROVED,
    ],
  );
  return id;
}

async function seedCustomerWithPassword(
  password: string,
): Promise<{ customerId: string; phone: string }> {
  const customerId = randomUUID();
  const phone = `808${String(7100000 + Math.floor(Math.random() * 899999)).padStart(7, '0')}`;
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
        expiresAt: new Date(Date.now() + 3_600_000),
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

async function seedBank(code: string, status: 'ACTIVE' | 'INACTIVE'): Promise<void> {
  await db.query(
    `INSERT INTO banks(bank_code,bank_name,short_name,nip_supported,status)
     VALUES($1,$2,$3,true,$4)
     ON CONFLICT (bank_code) DO UPDATE SET status = EXCLUDED.status, nip_supported = true`,
    [code, `Fixture ${code}`, code.slice(0, 8), status],
  );
}

async function login(customerId: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/customers/sessions',
    payload: { customerId, password },
  });
}

/** Raw fixture insert — the schema-level contract under test. */
async function rawInsertBeneficiary(row: {
  customerId?: string;
  agentId?: string;
  type: string;
  identifier: string;
  institution?: string | null;
  status?: string;
  verified?: boolean;
  savedAt?: string | null;
}): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO customer_beneficiaries(
       id,customer_id,agent_id,beneficiary_type,display_name,reference,
       destination_identifier,normalized_destination_identifier,destination_institution,
       saved_at,status,verified,version,created_at,updated_at)
     VALUES($1,$2,$3,$4,'Fixture Recipient',$5,$6,$6,$7,$8,$9,$10,1,clock_timestamp(),clock_timestamp())`,
    [
      id,
      row.customerId ?? null,
      row.agentId ?? null,
      row.type,
      `ref-${randomUUID()}`,
      row.identifier,
      row.institution ?? null,
      row.savedAt ?? null,
      row.status ?? 'ACTIVE',
      row.verified ?? true,
    ],
  );
  return id;
}

async function rowOf(id: string): Promise<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = await db.query(
    `SELECT * FROM customer_beneficiaries WHERE id = $1`,
    [id],
  );
  return rows[0]!;
}

async function indexNames(): Promise<string[]> {
  const rows: Array<{ indexname: string }> = await db.query(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'customer_beneficiaries'`,
  );
  return rows.map((r) => r.indexname);
}

function collectTransferSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectTransferSources(full, out);
    } else if (entry.endsWith('.ts') && entry.includes('transfer')) {
      out.push(full);
    }
  }
  return out;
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
  // Full pending set, one transaction — includes 1785753601400 + 1785753601401.
  await db.runMigrations({ transaction: 'all' });
  banksAfterMigrations = String((await db.query(`SELECT count(*)::text AS cnt FROM banks`))[0].cnt);

  const { AppModule } = await import('../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(db)
    .overrideProvider(KycTierEvidenceReader)
    .useValue({ read: (_m: unknown, id: string) => Promise.resolve(snapshots.get(id) ?? null) })
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(sms)
    // Account-name enquiry must never reach a provider from a disposable environment.
    // Tests reassign `enquiryImpl` to force failures inside the persist transaction.
    .overrideProvider(BankingAccountEnquiryService)
    .useValue({
      enquireForCustomer: () => enquiryImpl(),
      enquireForAgent: () => enquiryImpl(),
    })
    .compile();

  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const req = { all: [], any: [] };
  const definition = {
    regulatoryRequirementsConfirmed: true,
    effectiveFrom: '2020-01-01T00:00:00.000Z',
    effectiveUntil: null,
    regulatory: { LEVEL_1: req, LEVEL_2: req },
    operator: { LEVEL_1: req, LEVEL_2: req },
  };
  await approveIsolatedKycTierPolicy(db, cluster, definition);

  ownerA = await seedCustomer();
  ownerB = await seedCustomer();
  const agentRef = `ag-${randomUUID().slice(0, 12)}`;
  agentId = randomUUID();
  await db.query(`INSERT INTO agents(id, reference, status) VALUES($1,$2,'ACTIVE')`, [
    agentId,
    agentRef,
  ]);
  await seedBank('FIXBK1', 'ACTIVE');
  await seedBank('FIXBK2', 'ACTIVE');
  await seedBank('FIXOLD', 'INACTIVE');
  const http = await seedCustomerWithPassword('Correct-Horse-Battery-Staple-99!');
  httpCustomer = http.customerId;
}, 180_000);

afterAll(async () => {
  if (app) await app.close();
  if (db?.isInitialized) await db.destroy();
  if (admin.isInitialized) {
    if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin.destroy();
  }
});

describe('1. migration identity, canonical-bank FK/CHECK and directory lifecycle', () => {
  test('1.1 migrations introduce zero bank records (no invented directory rows)', () => {
    // Captured immediately after runMigrations, before this suite seeds fixture banks.
    expect(banksAfterMigrations).toBe('0');
  });

  test('1.2 FK rejects BANK_ACCOUNT rows whose code is absent from the directory', async () => {
    await expect(
      rawInsertBeneficiary({
        customerId: ownerA,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        identifier: '6000000001',
        institution: 'GHOSTBK',
      }),
    ).rejects.toThrow(/fk_customer_beneficiaries_bank_identity|violates foreign key/i);
  });

  test('1.3 required CHECK rejects BANK_ACCOUNT rows with NULL institution', async () => {
    await expect(
      rawInsertBeneficiary({
        customerId: ownerA,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        identifier: '6000000002',
        institution: null,
      }),
    ).rejects.toThrow(/chk_customer_beneficiaries_bank_identity_required|violates check/i);
  });

  test('1.4 non-bank rows keep their namespace (arbitrary/absent institution allowed)', async () => {
    const id = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.MOBILE_MONEY,
      identifier: '6000000003',
      institution: 'NOT_A_DIRECTORY_CODE',
    });
    const row = await rowOf(id);
    expect(row.destination_institution).toBe('NOT_A_DIRECTORY_CODE');
    expect(row.destination_bank_code).toBeNull();
    await db.query(`DELETE FROM customer_beneficiaries WHERE id = $1`, [id]);
  });

  test('1.5 service validation agrees with the constraints (canonical code only)', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const base = {
      displayName: 'Agree Check',
      destinationIdentifier: '6000000004',
      nickname: 'agree',
      actor: 'fixture',
    };
    await expect(
      svc.createBeneficiary(ownerA, {
        ...base,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        reference: `ref-${randomUUID()}`,
      }),
    ).rejects.toThrow(/canonical bank code/i);
    await expect(
      svc.createBeneficiary(ownerA, {
        ...base,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        destinationInstitution: 'nope!!',
        reference: `ref-${randomUUID()}`,
      }),
    ).rejects.toThrow(/canonical bank code/i);
    await expect(
      svc.createBeneficiary(ownerA, {
        ...base,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        destinationInstitution: 'GHOSTBK',
        reference: `ref-${randomUUID()}`,
      }),
    ).rejects.toThrow(/authoritative directory/i);
    await expect(
      svc.createBeneficiary(ownerA, {
        ...base,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        destinationInstitution: 'FIXOLD',
        reference: `ref-${randomUUID()}`,
      }),
    ).rejects.toThrow(/not ACTIVE/i);
  });

  test('1.6 directory lifecycle: status flip gates new creates; hard delete is FK-restricted', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const created = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Lifecycle Row',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '6000000005',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    expect(created.saved).toBe(true);

    await db.query(`UPDATE banks SET status = 'INACTIVE' WHERE bank_code = 'FIXBK1'`);
    // Existing row unaffected by the directory status flip (existence-based FK).
    const still = await rowOf(created.id);
    expect(still.destination_institution).toBe('FIXBK1');
    expect(still.status).toBe('PENDING');
    // New creates to an INACTIVE directory code are refused.
    await expect(
      svc.createBeneficiary(ownerA, {
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        displayName: 'After Flip',
        reference: `ref-${randomUUID()}`,
        destinationIdentifier: '6000000006',
        destinationInstitution: 'FIXBK1',
        actor: 'fixture',
      }),
    ).rejects.toThrow(/not ACTIVE/i);
    // Governed directory hard delete is blocked while beneficiaries reference the bank.
    await expect(db.query(`DELETE FROM banks WHERE bank_code = 'FIXBK1'`)).rejects.toThrow(
      /fk_customer_beneficiaries_bank_identity|violates foreign key/i,
    );
    const bankRows = await db.query(`SELECT status FROM banks WHERE bank_code = 'FIXBK1'`);
    expect(bankRows).toHaveLength(1);
    await db.query(`UPDATE banks SET status = 'ACTIVE' WHERE bank_code = 'FIXBK1'`);
  });
});

describe('2. cross-bank / cross-type identity and full-identity duplicate resolution', () => {
  test('2.1 same owner + same bank + same account conflicts (service and schema)', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const first = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Dup Target',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000001',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    await expect(
      svc.createBeneficiary(ownerA, {
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        displayName: 'Dup Target Again',
        reference: `ref-${randomUUID()}`,
        destinationIdentifier: '7000000001',
        destinationInstitution: 'FIXBK1',
        actor: 'fixture',
      }),
    ).rejects.toThrow(/already exists/i);
    // Schema level: the bank namespace index enforces the same identity.
    await expect(
      rawInsertBeneficiary({
        customerId: ownerA,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        identifier: '7000000001',
        institution: 'FIXBK1',
      }),
    ).rejects.toThrow(
      /duplicate key|unique constraint|uq_customer_beneficiaries_customer_bank_destination/i,
    );
    expect(first.saved).toBe(true);
  });

  test('2.2 same identifier at a DIFFERENT bank is a different destination (intended)', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const row = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Cross Bank',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000002',
      destinationInstitution: 'FIXBK2',
      actor: 'fixture',
    });
    expect(row.destinationInstitution).toBe('FIXBK2');
    const rows = await db.query(
      `SELECT count(*)::text AS cnt FROM customer_beneficiaries
        WHERE customer_id = $1 AND normalized_destination_identifier = '7000000002'
          AND beneficiary_type = 'BANK_ACCOUNT'`,
      [ownerA],
    );
    expect(rows[0].cnt).toBe('1');
  });

  test('2.3 same identifier across TYPES is intended sharing (no false conflict)', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const bankRow = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Type Share Bank',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000003',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    const walletRow = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Type Share Wallet',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000003',
      actor: 'fixture',
    });
    expect(bankRow.id).not.toBe(walletRow.id);
    // Duplicate within the non-bank namespace still conflicts.
    await expect(
      svc.createBeneficiary(ownerA, {
        type: CustomerBeneficiaryType.MOBILE_MONEY,
        displayName: 'Type Share Dup',
        reference: `ref-${randomUUID()}`,
        destinationIdentifier: '7000000003',
        actor: 'fixture',
      }),
    ).rejects.toThrow(/already exists/i);
  });

  test('2.4 the same bank identity at a different owner is a different destination', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const other = await svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Other Owner',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000004',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    expect(other.customerId).toBe(ownerB);
  });

  test('2.5 duplicate resolution maps only intended constraint violations', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    // Reference conflict maps to the reference contract message.
    const reference = `ref-${randomUUID()}`;
    await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Ref Owner',
      reference,
      destinationIdentifier: '7000000017',
      actor: 'fixture',
    });
    await expect(
      svc.createBeneficiary(ownerA, {
        type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
        displayName: 'Ref Thief',
        reference,
        destinationIdentifier: '7000000018',
        actor: 'fixture',
      }),
    ).rejects.toThrow(/reference/i);
    // Destination conflict maps to the destination contract message.
    await expect(
      svc.createBeneficiary(ownerA, {
        type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
        displayName: 'Dest Thief',
        reference: `ref-${randomUUID()}`,
        destinationIdentifier: '7000000017',
        actor: 'fixture',
      }),
    ).rejects.toThrow(/destination/i);
  });

  test('2.6 bank creation path uses the same identity, saves preference, writes history', async () => {
    const creation = app.get(BankBeneficiaryCreationService);
    const created = await creation.createForCustomer(ownerA, {
      bankCode: 'FIXBK1',
      accountNumber: '7000000009',
      nickname: 'bank-path',
    });
    expect(created.bankCode).toBe('FIXBK1');
    const rows = await db.query(
      `SELECT id, saved_at, destination_institution, beneficiary_type, status, verified
         FROM customer_beneficiaries WHERE id = $1`,
      [created.id],
    );
    expect(rows[0].destination_institution).toBe('FIXBK1');
    expect(rows[0].beneficiary_type).toBe('BANK_ACCOUNT');
    expect(rows[0].saved_at).not.toBeNull();
    expect(rows[0].status).toBe('ACTIVE');
    // History evidence written to the REAL table (regression for the corrected table name).
    const history = await db.query(
      `SELECT action FROM beneficiary_histories WHERE beneficiary_id = $1`,
      [created.id],
    );
    expect(history.map((h: { action: string }) => h.action)).toContain('CREATED');
    // Same full identity → conflict; Save OFF affects only the new row.
    await expect(
      creation.createForCustomer(ownerA, {
        bankCode: 'FIXBK1',
        accountNumber: '7000000009',
      }),
    ).rejects.toThrow(/already exists/i);
    const off = await creation.createForCustomer(ownerA, {
      bankCode: 'FIXBK2',
      accountNumber: '7000000010',
      saveRecipient: false,
    });
    const offRow = await rowOf(off.id);
    expect(offRow.saved_at).toBeNull();
    expect(offRow.status).toBe('ACTIVE');
    // The Save OFF create never touched the earlier saved row.
    const earlier = await rowOf(created.id);
    expect(earlier.saved_at).not.toBeNull();
    // Same account number at another bank is allowed (cross-bank identity).
    const otherBank = await creation.createForCustomer(ownerA, {
      bankCode: 'FIXBK2',
      accountNumber: '7000000009',
    });
    expect(otherBank.bankCode).toBe('FIXBK2');
  });
});

describe('3. concurrency', () => {
  test('3.1 two concurrent service creates of one identity: exactly one wins', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const attempt = () =>
      svc.createBeneficiary(ownerB, {
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        displayName: 'Concurrent',
        reference: `ref-${randomUUID()}`,
        destinationIdentifier: '7000000005',
        destinationInstitution: 'FIXBK1',
        actor: 'fixture',
      });
    const results = await Promise.allSettled([attempt(), attempt()]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/already exists/i);
  });

  test('3.2 two concurrent raw inserts of one identity: exactly one wins', async () => {
    const insert = () =>
      rawInsertBeneficiary({
        customerId: ownerB,
        type: CustomerBeneficiaryType.BANK_ACCOUNT,
        identifier: '7000000006',
        institution: 'FIXBK1',
      });
    const results = await Promise.allSettled([insert(), insert()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  test('3.3 concurrent creates at different banks / different types both succeed', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const bank1 = svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Concurrent Cross Bank 1',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000007',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    const bank2 = svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Concurrent Cross Bank 2',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000007',
      destinationInstitution: 'FIXBK2',
      actor: 'fixture',
    });
    const wallet = svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Concurrent Cross Type',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000007',
      actor: 'fixture',
    });
    const [a, b, c] = await Promise.all([bank1, bank2, wallet]);
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
  });
});

describe('4. saving preference never changes eligibility/status', () => {
  test('4.1 saveRecipient:false creates a row whose status/verified match the default flow', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const dflt = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Default Save',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000019',
      actor: 'fixture',
    });
    const off = await svc.createBeneficiary(ownerA, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Explicit Off',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000020',
      actor: 'fixture',
      saveRecipient: false,
    });
    expect(dflt.saved).toBe(true);
    expect(off.saved).toBe(false);
    expect(off.status).toBe(dflt.status);
    expect(off.verified).toBe(dflt.verified);
    expect(off.status).toBe(CustomerBeneficiaryStatus.PENDING);
  });

  test('4.2 PATCH saved:false touches only saved_at (status/verified/destination unchanged)', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const id = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      identifier: '7000000021',
      institution: 'FIXBK1',
      status: 'ACTIVE',
      verified: true,
      savedAt: new Date().toISOString(),
    });
    const before = await rowOf(id);
    const updated = await svc.updateBeneficiary(ownerA, id, {
      status: CustomerBeneficiaryStatus.ACTIVE,
      actor: 'fixture',
      saved: false,
    });
    expect(updated.saved).toBe(false);
    const after = await rowOf(id);
    expect(after.status).toBe(before.status);
    expect(after.verified).toBe(before.verified);
    expect(after.destination_institution).toBe(before.destination_institution);
    expect(after.destination_identifier).toBe(before.destination_identifier);
    expect(after.customer_id).toBe(before.customer_id);
    expect(after.saved_at).toBeNull();
    expect(Number(after.version)).toBe(Number(before.version) + 1);
    // Save back ON: still no status effect.
    const restored = await svc.updateBeneficiary(ownerA, id, {
      status: CustomerBeneficiaryStatus.ACTIVE,
      actor: 'fixture',
      saved: true,
    });
    expect(restored.saved).toBe(true);
    expect(restored.status).toBe(CustomerBeneficiaryStatus.ACTIVE);
  });

  test('4.3 combined PATCH: status transition and saved toggle apply together', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const id = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000022',
      status: 'ACTIVE',
      verified: true,
      savedAt: new Date().toISOString(),
    });
    const view = await svc.updateBeneficiary(ownerA, id, {
      status: CustomerBeneficiaryStatus.SUSPENDED,
      actor: 'fixture',
      saved: false,
    });
    expect(view.status).toBe(CustomerBeneficiaryStatus.SUSPENDED);
    expect(view.saved).toBe(false);
  });

  test('4.4 agent-lane saved toggle leaves status untouched', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const id = await rawInsertBeneficiary({
      agentId,
      type: CustomerBeneficiaryType.INTERNAL_AGENT,
      identifier: '7000000023',
      status: 'ACTIVE',
      verified: true,
      savedAt: new Date().toISOString(),
    });
    const view = await svc.updateAgentBeneficiary(
      agentId,
      id,
      CustomerBeneficiaryStatus.ACTIVE,
      false,
    );
    expect(view.saved).toBe(false);
    expect(view.status).toBe(CustomerBeneficiaryStatus.ACTIVE);
    expect(view.verified).toBe(true);
  });

  test('4.5 Save OFF on a create never unsaves any existing recipient', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    const existing = await svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Existing Saved',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000024',
      actor: 'fixture',
    });
    expect(existing.saved).toBe(true);
    const snapshot: Array<Record<string, unknown>> = await db.query(
      `SELECT id, saved_at, status, verified, version FROM customer_beneficiaries
        WHERE customer_id = $1 ORDER BY id`,
      [ownerB],
    );
    await svc.createBeneficiary(ownerB, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'New With Save Off',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000025',
      actor: 'fixture',
      saveRecipient: false,
    });
    const after: Array<Record<string, unknown>> = await db.query(
      `SELECT id, saved_at, status, verified, version FROM customer_beneficiaries
        WHERE customer_id = $1 ORDER BY id`,
      [ownerB],
    );
    const beforeById = new Map(snapshot.map((r) => [r.id as string, r]));
    for (const row of after) {
      const rowId = row.id as string | undefined;
      if (rowId === undefined) continue;
      const prior = beforeById.get(rowId);
      if (!prior) continue; // the new row
      expect(row.saved_at).toEqual(prior.saved_at);
      expect(row.status).toBe(prior.status);
      expect(row.verified).toBe(prior.verified);
      expect(Number(row.version)).toBe(Number(prior.version));
    }
  });

  test('4.6 transfer sources never reference saving preference or write beneficiaries (structural guard)', () => {
    const files = collectTransferSources(join(__dirname, '..', 'src'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/saved_at/);
      expect(content).not.toMatch(
        /UPDATE\s+customer_beneficiaries|DELETE\s+FROM\s+customer_beneficiaries|INSERT\s+INTO\s+customer_beneficiaries/i,
      );
    }
  });

  test('4.7 concurrent preference and status changes both persist — neither overwrites the other', async () => {
    const svc = app.get(CustomerBeneficiaryService);
    // Order A: preference first, status second (concurrently issued).
    const idA = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000027',
      status: 'ACTIVE',
      verified: true,
      savedAt: new Date().toISOString(),
    });
    const resultsA = await Promise.allSettled([
      svc.setSavedPreference({ type: 'CUSTOMER', id: ownerA }, idA, {
        saved: false,
        actor: 'concurrency',
      }),
      svc.updateBeneficiary(ownerA, idA, {
        status: CustomerBeneficiaryStatus.SUSPENDED,
        actor: 'concurrency',
      }),
    ]);
    expect(resultsA.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const rowA = await rowOf(idA);
    expect(rowA.status).toBe('SUSPENDED'); // status change applied
    expect(rowA.saved_at).toBeNull(); // preference change applied
    expect(Number(rowA.version)).toBe(3); // initial 1 + one bump per write

    // Order B: status first, preference second (concurrently issued).
    const idB = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000028',
      status: 'ACTIVE',
      verified: true,
      savedAt: null,
    });
    const resultsB = await Promise.allSettled([
      svc.updateBeneficiary(ownerA, idB, {
        status: CustomerBeneficiaryStatus.SUSPENDED,
        actor: 'concurrency',
      }),
      svc.setSavedPreference({ type: 'CUSTOMER', id: ownerA }, idB, {
        saved: true,
        actor: 'concurrency',
      }),
    ]);
    expect(resultsB.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const rowB = await rowOf(idB);
    expect(rowB.status).toBe('SUSPENDED'); // status change applied
    expect(rowB.saved_at).not.toBeNull(); // preference change applied
    expect(Number(rowB.version)).toBe(3);
    expect(rowB.verified).toBe(true); // verification untouched throughout
  });
});

describe('5. API compatibility — customer me surface', () => {
  let token = '';
  let bankBeneficiaryId = '';

  beforeAll(async () => {
    const password = 'Correct-Horse-Battery-Staple-99!';
    const session = await login(httpCustomer, password);
    expect(session.statusCode).toBe(200);
    token = session.json<{ accessToken: string }>().accessToken;
    expect(token).toBeTruthy();
    const svc = app.get(CustomerBeneficiaryService);
    const bank = await svc.createBeneficiary(httpCustomer, {
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      displayName: 'Http Bank Row',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000011',
      destinationInstitution: 'FIXBK1',
      actor: 'fixture',
    });
    bankBeneficiaryId = bank.id;
    await svc.createBeneficiary(httpCustomer, {
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      displayName: 'Http Wallet Row',
      reference: `ref-${randomUUID()}`,
      destinationIdentifier: '7000000016',
      actor: 'fixture',
    });
  }, 60_000);

  test('5.1 list keeps every pre-existing projection field and adds `saved`', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/customers/me/beneficiaries',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: Array<Record<string, unknown>> }>().items;
    expect(items.length).toBeGreaterThanOrEqual(2);
    for (const item of items) {
      for (const key of [
        'id',
        'nickname',
        'beneficiaryType',
        'receivingNumber',
        'isVerified',
        'isActive',
        'status',
        'createdAt',
      ]) {
        expect(Object.keys(item)).toContain(key);
      }
      expect(typeof item.saved).toBe('boolean');
    }
  });

  test('5.2 GET single still resolves and exposes saved', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/customers/me/beneficiaries/${bankBeneficiaryId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body.saved).toBe(true);
    expect(body.bankCode).toBe('FIXBK1');
  });

  test('5.3 PATCH saved:false flips preference only; status/isActive unchanged', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/customers/me/beneficiaries/${bankBeneficiaryId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { saved: false },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body.saved).toBe(false);
    expect(body.status).toBe('PENDING');
    expect(body.isActive).toBe(false);
    const row = await rowOf(bankBeneficiaryId);
    expect(row.saved_at).toBeNull();
    expect(row.status).toBe('PENDING');
  });

  test('5.4 PATCH validates the saved field and keeps the field whitelist', async () => {
    const bad = await app.inject({
      method: 'PATCH',
      url: `/api/v1/customers/me/beneficiaries/${bankBeneficiaryId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { saved: 'yes' },
    });
    expect(bad.statusCode).toBe(400);
    const unknown = await app.inject({
      method: 'PATCH',
      url: `/api/v1/customers/me/beneficiaries/${bankBeneficiaryId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { notAField: 1 },
    });
    expect(unknown.statusCode).toBe(400);
    const on = await app.inject({
      method: 'PATCH',
      url: `/api/v1/customers/me/beneficiaries/${bankBeneficiaryId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { saved: true },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json<Record<string, unknown>>().saved).toBe(true);
  });
});

describe('6. backfill classification — intent-gated; unknown rows unchanged and reported', () => {
  test('6.1 only explicit save-intent metadata backfills; bare CREATED history stays NULL and is counted', async () => {
    // Verification point 1: every pre-v2 writer records CREATED with metadata
    // {type, reference} ONLY (generic create, wallet-resolution create, bank create).
    // That shape proves creation, NOT explicit saving — it must not backfill.
    const bare = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000012',
      status: 'ACTIVE',
      savedAt: null,
    });
    await db.query(
      `INSERT INTO beneficiary_histories(id, beneficiary_id, action, actor, metadata, created_at)
       VALUES($1,$2,'CREATED','legacy-flow',$3,clock_timestamp())`,
      [randomUUID(), bare, JSON.stringify({ type: 'INTERNAL_CUSTOMER', reference: 'legacy' })],
    );
    // Unknown: no provenance at all.
    const unknown = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000013',
      status: 'ACTIVE',
      savedAt: null,
    });
    // The only provable evidence shape: CREATED metadata carrying an explicit
    // save-intent marker. No writer in this codebase emits it pre-v2 (source-verified);
    // the row exists solely to prove the gate mechanism itself works.
    const intended = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.INTERNAL_CUSTOMER,
      identifier: '7000000029',
      status: 'ACTIVE',
      savedAt: null,
    });
    await db.query(
      `INSERT INTO beneficiary_histories(id, beneficiary_id, action, actor, metadata, created_at)
       VALUES($1,$2,'CREATED','legacy-flow',$3,clock_timestamp())`,
      [
        randomUUID(),
        intended,
        JSON.stringify({ type: 'INTERNAL_CUSTOMER', reference: 'legacy', saved: true }),
      ],
    );

    // The exact intent-gated statement embedded in migration 1785753601400.
    await db.query(
      `UPDATE customer_beneficiaries b
          SET saved_at = b.created_at
        WHERE b.saved_at IS NULL
          AND EXISTS (
            SELECT 1 FROM beneficiary_histories h
             WHERE h.beneficiary_id = b.id
               AND h.action = 'CREATED'
               AND h.metadata ? 'saved'
               AND lower(h.metadata ->> 'saved') = 'true'
          )`,
    );

    expect((await rowOf(intended)).saved_at).not.toBeNull();
    const bareRow = await rowOf(bare);
    const unknownRow = await rowOf(unknown);
    expect(bareRow.saved_at).toBeNull(); // generic creation history alone: unclassified
    expect(unknownRow.saved_at).toBeNull();

    // Owner-decision report: unclassified rows stay untouched (nothing removed,
    // nothing guessed) and are counted with their state intact.
    const report = await db.query(
      `SELECT count(*)::text AS unknown_count
         FROM customer_beneficiaries b
        WHERE b.saved_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM beneficiary_histories h
             WHERE h.beneficiary_id = b.id
               AND h.action = 'CREATED'
               AND h.metadata ? 'saved'
               AND lower(h.metadata ->> 'saved') = 'true'
          )`,
    );
    expect(Number(report[0].unknown_count)).toBeGreaterThanOrEqual(2);
    expect(bareRow.status).toBe('ACTIVE');
    expect(bareRow.verified).toBe(true);
    expect(unknownRow.status).toBe('ACTIVE');

    // Test-controlled cleanup so later rollback tests start from a clean slate.
    await db.query(`DELETE FROM beneficiary_histories WHERE beneficiary_id = ANY($1::uuid[])`, [
      [bare, unknown, intended],
    ]);
    await db.query(`DELETE FROM customer_beneficiaries WHERE id = ANY($1::uuid[])`, [
      [bare, unknown, intended],
    ]);
  });
});

describe('7. failed-migration data preservation — validation gate refuses, changes nothing', () => {
  test('7.1 validation refuses while violations exist; data and constraints untouched; remediation then validates', async () => {
    const migration = new ValidateBankRecipientIdentity1785753601401();
    // Recreate the post-1400 (NOT VALID) state around a violating row.
    await db.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT chk_customer_beneficiaries_bank_identity_required`,
    );
    await db.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT fk_customer_beneficiaries_bank_identity`,
    );
    const violation = await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      identifier: '7000000014',
      institution: 'GHOSTBK',
    });
    await db.query(
      `ALTER TABLE customer_beneficiaries
         ADD CONSTRAINT fk_customer_beneficiaries_bank_identity
         FOREIGN KEY (destination_bank_code) REFERENCES banks(bank_code) NOT VALID`,
    );
    await db.query(
      `ALTER TABLE customer_beneficiaries
         ADD CONSTRAINT chk_customer_beneficiaries_bank_identity_required
         CHECK (beneficiary_type <> 'BANK_ACCOUNT' OR destination_bank_code IS NOT NULL) NOT VALID`,
    );

    const beforeCount = String(
      (await db.query(`SELECT count(*)::text AS cnt FROM customer_beneficiaries`))[0].cnt,
    );

    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await expect(migration.up(qr)).rejects.toThrow(/validation refused.*No rows were modified/i);
    } finally {
      await qr.release();
    }

    // Nothing changed: same row count, violation row intact, constraints still NOT VALID.
    const afterCount = String(
      (await db.query(`SELECT count(*)::text AS cnt FROM customer_beneficiaries`))[0].cnt,
    );
    expect(afterCount).toBe(beforeCount);
    const violationRow = await rowOf(violation);
    expect(violationRow.destination_institution).toBe('GHOSTBK');
    const validated = await db.query(
      `SELECT conname, convalidated FROM pg_constraint
        WHERE conname IN ('fk_customer_beneficiaries_bank_identity',
                          'chk_customer_beneficiaries_bank_identity_required')`,
    );
    expect(validated).toHaveLength(2);
    expect(validated.every((c: { convalidated: boolean }) => c.convalidated === false)).toBe(true);

    // Owner-decision remediation (test-controlled, explicitly not automatic): point the
    // violating row at a real directory code, then validation succeeds.
    await db.query(
      `UPDATE customer_beneficiaries SET destination_institution = 'FIXBK1' WHERE id = $1`,
      [violation],
    );
    const qr2 = db.createQueryRunner();
    await qr2.connect();
    try {
      await migration.up(qr2);
    } finally {
      await qr2.release();
    }
    const revalidated = await db.query(
      `SELECT convalidated FROM pg_constraint
        WHERE conname IN ('fk_customer_beneficiaries_bank_identity',
                          'chk_customer_beneficiaries_bank_identity_required')`,
    );
    expect(revalidated.every((c: { convalidated: boolean }) => c.convalidated === true)).toBe(true);
  });
});

describe('8. rollback — conflict gate first, then clean roundtrip', () => {
  test('8.1 down() aborts on live duplicate identifiers without merging or deleting anything', async () => {
    // Clean slate (test-controlled deletion of this suite's fixture rows).
    await db.query(`DELETE FROM beneficiary_verifications`);
    await db.query(`DELETE FROM beneficiary_histories`);
    await db.query(`DELETE FROM beneficiary_ownerships`);
    await db.query(`DELETE FROM customer_beneficiaries`);

    // Cross-bank pair the OLD single-namespace index would reject.
    await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      identifier: '7000000015',
      institution: 'FIXBK1',
    });
    await rawInsertBeneficiary({
      customerId: ownerA,
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      identifier: '7000000015',
      institution: 'FIXBK2',
    });

    const migration = new BankRecipientIdentityAndSavingPreference1785753601400();
    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await expect(migration.down(qr)).rejects.toThrow(/Rollback blocked.*no automatic merge/i);
    } finally {
      await qr.release();
    }

    // Gate ran BEFORE any schema change: the post-up state is untouched — both namespace
    // indexes still present, the retired old index still absent, rows intact.
    const indexes = await indexNames();
    expect(indexes).toContain('uq_customer_beneficiaries_customer_destination_nonbank');
    expect(indexes).toContain('uq_customer_beneficiaries_customer_bank_destination');
    expect(indexes).not.toContain('uq_customer_beneficiaries_customer_destination');
    const count = String(
      (await db.query(`SELECT count(*)::text AS cnt FROM customer_beneficiaries`))[0].cnt,
    );
    expect(count).toBe('2');
  });

  test('8.2 clean down() restores the pre-change schema, retains saved_at, preserves rows', async () => {
    // Test-controlled removal of the conflicting pair, then one benign row.
    await db.query(`DELETE FROM customer_beneficiaries`);
    const kept = await rawInsertBeneficiary({
      customerId: ownerB,
      type: CustomerBeneficiaryType.BANK_ACCOUNT,
      identifier: '7000000026',
      institution: 'FIXBK1',
      savedAt: new Date().toISOString(),
    });

    const migration = new BankRecipientIdentityAndSavingPreference1785753601400();
    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await migration.down(qr);
      const indexes = await indexNames();
      expect(indexes).toContain('uq_customer_beneficiaries_customer_destination');
      expect(indexes).not.toContain('uq_customer_beneficiaries_customer_destination_nonbank');
      expect(indexes).not.toContain('uq_customer_beneficiaries_customer_bank_destination');
      const constraints = await db.query(
        `SELECT conname FROM pg_constraint WHERE conname IN (
           'fk_customer_beneficiaries_bank_identity',
           'chk_customer_beneficiaries_bank_identity_required')`,
      );
      expect(constraints).toHaveLength(0);
      const columns = await db.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'customer_beneficiaries'`,
      );
      const names = columns.map((c: { column_name: string }) => c.column_name);
      expect(names).not.toContain('destination_bank_code');
      // saved_at retained by design (v2 B.5 — export-gated removal, never automatic).
      expect(names).toContain('saved_at');
      const row = await rowOf(kept);
      expect(row.saved_at).not.toBeNull();

      // Roundtrip: up() re-applies the additive change without disturbing the row.
      await migration.up(qr);
      const indexesAfter = await indexNames();
      expect(indexesAfter).toContain('uq_customer_beneficiaries_customer_destination_nonbank');
      expect(indexesAfter).toContain('uq_customer_beneficiaries_customer_bank_destination');
      expect(indexesAfter).not.toContain('uq_customer_beneficiaries_customer_destination');
      const rowAfter = await rowOf(kept);
      expect(rowAfter.saved_at).not.toBeNull();
      expect(rowAfter.destination_institution).toBe('FIXBK1');
      const constraintsAfter = await db.query(
        `SELECT conname, convalidated FROM pg_constraint WHERE conname IN (
           'fk_customer_beneficiaries_bank_identity',
           'chk_customer_beneficiaries_bank_identity_required')`,
      );
      expect(constraintsAfter).toHaveLength(2);
      expect(
        constraintsAfter.every((c: { convalidated: boolean }) => c.convalidated === false),
      ).toBe(true);
    } finally {
      await qr.release();
    }
  });
});

describe('9. bank-creation transaction: actual HTTP write, rollback, replay', () => {
  let token = '';
  const auth = () => ({ authorization: `Bearer ${token}` });

  async function snapshotCounts(): Promise<{ ben: string; hist: string; audit: string }> {
    // AUTHORIZATION_DECISION audits are excluded: the authz layer writes one per
    // request, independently of (and before) the business transaction under test.
    const [ben, hist, audit] = await Promise.all([
      db.query(`SELECT count(*)::text AS cnt FROM customer_beneficiaries`),
      db.query(`SELECT count(*)::text AS cnt FROM beneficiary_histories`),
      db.query(
        `SELECT count(*)::text AS cnt FROM audit_events WHERE entity_type <> 'AUTHORIZATION_DECISION'`,
      ),
    ]);
    return { ben: ben[0].cnt, hist: hist[0].cnt, audit: audit[0].cnt };
  }

  beforeAll(async () => {
    const session = await login(httpCustomer, 'Correct-Horse-Battery-Staple-99!');
    expect(session.statusCode).toBe(200);
    token = session.json<{ accessToken: string }>().accessToken;
    // Fresh directory code with no referencing rows, so the failure-injection below can
    // actually remove it (a referenced bank would be FK-restricted before persist runs).
    await seedBank('FIXBK3', 'ACTIVE');
  }, 60_000);

  test('9.1 HTTP bank-accounts create persists beneficiary + history + audit together', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/banking/beneficiaries/bank-accounts',
      headers: auth(),
      payload: { bankCode: 'FIXBK1', accountNumber: '7000000030', nickname: 'http-bank' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ id: string; bankCode: string; status: string }>();
    expect(body.bankCode).toBe('FIXBK1');
    expect(body.status).toBe('ACTIVE');

    const rows: Array<Record<string, unknown>> = await db.query(
      `SELECT id, saved_at, destination_institution, status, verified
         FROM customer_beneficiaries WHERE normalized_destination_identifier = '7000000030'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.destination_institution).toBe('FIXBK1');
    expect(rows[0]!.saved_at).not.toBeNull();
    expect(rows[0]!.status).toBe('ACTIVE');

    const history: Array<{ action: string }> = await db.query(
      `SELECT action FROM beneficiary_histories WHERE beneficiary_id = $1`,
      [rows[0]!.id],
    );
    expect(history.map((h) => h.action)).toContain('CREATED');

    const audits: Array<Record<string, unknown>> = await db.query(
      `SELECT previous_values, new_values FROM audit_events
        WHERE entity_id = $1 AND action = 'CREATED'`,
      [rows[0]!.id],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.previous_values).toBeNull();
    const newValues = audits[0]!.new_values as Record<string, unknown>;
    expect(newValues.bankCode).toBe('FIXBK1');
    expect(newValues.accountNumber).toBe('7000000030');
  });

  test('9.2 a failure inside the persist transaction rolls back every write', async () => {
    // Directory check passes first; removing FIXBK3 during the (mocked) enquiry makes
    // the beneficiary INSERT fail its FK inside the same transaction.
    enquiryImpl = async () => {
      await db.query(`DELETE FROM banks WHERE bank_code = 'FIXBK3'`);
      return { outcome: 'RESOLVED', accountName: 'Doomed Account' };
    };
    const before = await snapshotCounts();
    const t0: Array<{ clock_timestamp: Date }> = await db.query(`SELECT clock_timestamp()`);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/customers/me/banking/beneficiaries/bank-accounts',
        headers: auth(),
        payload: { bankCode: 'FIXBK3', accountNumber: '7000000031' },
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      enquiryImpl = defaultEnquiry;
      await seedBank('FIXBK3', 'ACTIVE');
    }
    // The authorization layer records its ALLOWED decision before the handler runs and
    // independently of the business transaction — that security record surviving is
    // correct. Everything the business transaction wrote must NOT have survived.
    const freshAudits: Array<{ entity_type: string; new_values: Record<string, unknown> }> =
      await db.query(`SELECT entity_type, new_values FROM audit_events WHERE occurred_at >= $1`, [
        t0[0]!.clock_timestamp,
      ]);
    expect(freshAudits.length).toBeGreaterThanOrEqual(1);
    expect(freshAudits.every((a) => a.entity_type === 'AUTHORIZATION_DECISION')).toBe(true);
    expect(
      freshAudits.some((a) => a.new_values && a.new_values.accountNumber === '7000000031'),
    ).toBe(false);
    const after = await snapshotCounts();
    expect(after).toEqual(before); // no beneficiary, no history, no business audit survived
    const rows = await db.query(
      `SELECT id FROM customer_beneficiaries WHERE normalized_destination_identifier = '7000000031'`,
    );
    expect(rows).toHaveLength(0);
  });

  test('9.3 replay after a failed attempt succeeds exactly once; further replays conflict without duplicates', async () => {
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/banking/beneficiaries/bank-accounts',
      headers: auth(),
      payload: { bankCode: 'FIXBK3', accountNumber: '7000000031', nickname: 'replayed' },
    });
    expect(res1.statusCode).toBe(201);
    const rows: Array<{ id: string }> = await db.query(
      `SELECT id FROM customer_beneficiaries WHERE normalized_destination_identifier = '7000000031'`,
    );
    expect(rows).toHaveLength(1);
    const history: Array<{ action: string }> = await db.query(
      `SELECT action FROM beneficiary_histories WHERE beneficiary_id = $1`,
      [rows[0]!.id],
    );
    expect(history.map((h) => h.action)).toEqual(['CREATED']);
    const audits: Array<{ cnt: string }> = await db.query(
      `SELECT count(*)::text AS cnt FROM audit_events WHERE new_values->>'accountNumber' = '7000000031'`,
    );
    expect(audits[0]!.cnt).toBe('1');

    const res2 = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/me/banking/beneficiaries/bank-accounts',
      headers: auth(),
      payload: { bankCode: 'FIXBK3', accountNumber: '7000000031', nickname: 'replayed-again' },
    });
    expect(res2.statusCode).toBe(409);
    const rowsAgain: Array<{ id: string }> = await db.query(
      `SELECT id FROM customer_beneficiaries WHERE normalized_destination_identifier = '7000000031'`,
    );
    expect(rowsAgain).toHaveLength(1); // replay never duplicates
    const auditsAgain: Array<{ cnt: string }> = await db.query(
      `SELECT count(*)::text AS cnt FROM audit_events WHERE new_values->>'accountNumber' = '7000000031'`,
    );
    expect(auditsAgain[0]!.cnt).toBe('1');
  });
});
