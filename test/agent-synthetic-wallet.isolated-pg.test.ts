import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WalletService } from '../src/wallet/wallet.service';
import { LedgerService } from '../src/ledger/ledger.service';
import { LedgerAccountType, LedgerEntryDirection } from '../src/ledger/ledger.enums';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { TestNotificationProvider } from '../src/notification/notification-provider.interface';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

// This suite is only run by the disposable socket-only PostgreSQL runner. It intentionally uses
// the real wallet and authentication services, with a test-only notification adapter.
const cluster = isolatedKycCluster();
const name = `agent_audit_${randomUUID().replace(/-/g, '')}`;
const admin = new DataSource({
  type: 'postgres',
  host: cluster.socketDirectory,
  port: cluster.port,
  username: 'kyc_synthetic',
  database: 'postgres',
  entities: [],
  migrations: [],
  synchronize: false,
});
let db: DataSource;
let app: NestFastifyApplication;
let created = false;

beforeAll(async () => {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.BANKING_ENABLED !== 'false' ||
    process.env.BANKING_DISPATCH_WORKER_ENABLED !== 'false' ||
    process.env.BANK_TO_WALLET_ENABLED !== 'false' ||
    process.env.BANK_TO_WALLET_PRODUCTION_ENABLED !== 'false' ||
    process.env.BANK_TO_WALLET_RETURN_EXECUTION_ENABLED !== 'false' ||
    process.env.NOTIFICATION_EMAIL_PROVIDER !== 'none' ||
    process.env.NOTIFICATION_WORKER_ENABLED !== 'false' ||
    process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED !== 'false'
  ) {
    throw new Error(
      'Synthetic audit requires test mode with banking and notification workers disabled',
    );
  }
  await admin.initialize();
  await assertIsolatedKycCluster(admin, cluster);
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  db = new DataSource({
    type: 'postgres',
    host: cluster.socketDirectory,
    port: cluster.port,
    username: 'kyc_synthetic',
    database: name,
    synchronize: false,
    migrationsRun: false,
    migrationsTableName: 'typeorm_migrations',
    entities: [`${__dirname}/../src/**/*.entity.ts`],
    migrations: [`${__dirname}/../src/migrations/*.ts`],
  });
  await db.initialize();
  await assertIsolatedKycCluster(db, cluster);
  await db.runMigrations({ transaction: 'all' });
  const { AppModule } = await import('../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(db)
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(new TestNotificationProvider())
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}, 180_000);

afterAll(async () => {
  if (app) await app.close();
  if (db?.isInitialized) await db.destroy();
  if (admin.isInitialized) {
    if (created) await admin.query(`DROP DATABASE "${name}"`);
    await admin.destroy();
  }
});

test('a synthetic Agent signs in, provisions a wallet and replays isolated funding safely', async () => {
  const agentId = randomUUID();
  const password = '246813';
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  await db.query(`INSERT INTO agents (id, reference, status) VALUES ($1,$2,'ACTIVE')`, [
    agentId,
    `SYNTHETIC-${agentId}`,
  ]);
  await db.query(
    `INSERT INTO agent_authentication_credentials
    (id, agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status, failed_authentication_count, account_locked, version)
    VALUES ($1,$2,$3,'SCRYPT',1,NOW(),'ACTIVE',0,false,1)`,
    [
      randomUUID(),
      agentId,
      `scrypt$16384$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`,
    ],
  );
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/agents/sessions',
    payload: { agentId, password },
  });
  expect(login.statusCode).toBe(200);
  const token = (JSON.parse(login.body) as { accessToken: string }).accessToken;
  expect(token).toBeTruthy();
  const headers = { authorization: `Bearer ${token}` };
  const before = await app.inject({
    method: 'GET',
    url: '/api/v1/agents/me/financial-position',
    headers,
  });
  expect(before.statusCode).toBe(200);
  expect((JSON.parse(before.body) as { walletExists: boolean }).walletExists).toBe(false);
  const wallets = app.get(WalletService);
  const key = `audit-wallet-${randomUUID()}`;
  const wallet = await wallets.createWallet({
    customerId: agentId,
    currency: 'NGN',
    idempotencyKey: key,
  });
  expect(wallet.balanceMinor).toBe('0');
  expect(
    (await wallets.createWallet({ customerId: agentId, currency: 'NGN', idempotencyKey: key })).id,
  ).toBe(wallet.id);
  const after = await app.inject({
    method: 'GET',
    url: '/api/v1/agents/me/financial-position',
    headers,
  });
  expect(after.statusCode).toBe(200);
  expect(after.json()).toMatchObject({
    walletExists: true,
    balanceMinor: '0',
    availableBalanceMinor: '0',
  });
  // Balanced synthetic funding, performed only inside the marked disposable cluster.
  const ledger = app.get(LedgerService);
  const source = await ledger.createAccount({
    code: `AUDIT-SOURCE-${randomUUID()}`,
    name: 'Synthetic audit funding source',
    currency: 'NGN',
    accountType: LedgerAccountType.ASSET,
    allowNegativeBalance: true,
  });
  const funding = {
    idempotencyKey: `audit-funding-${randomUUID()}`,
    currency: 'NGN',
    reference: `AUDIT-FUND-${randomUUID()}`,
    lines: [
      { accountId: source.id, direction: LedgerEntryDirection.DEBIT, amountMinor: '150000' },
      {
        accountId: wallet.ledgerAccountId,
        direction: LedgerEntryDirection.CREDIT,
        amountMinor: '150000',
      },
    ],
  };
  const posted = await ledger.postJournal(funding);
  const replay = await ledger.postJournal(funding);
  expect(replay.id).toBe(posted.id);
  const funded = await app.inject({
    method: 'GET',
    url: '/api/v1/agents/me/financial-position',
    headers,
  });
  expect(funded.statusCode).toBe(200);
  expect(funded.json()).toMatchObject({
    walletExists: true,
    balanceMinor: '150000',
    availableBalanceMinor: '150000',
  });
  const logout = await app.inject({
    method: 'POST',
    url: '/api/v1/agents/sessions/logout',
    headers,
    payload: {},
  });
  expect(logout.statusCode).toBe(200);
  const denied = await app.inject({
    method: 'GET',
    url: '/api/v1/agents/me/financial-position',
    headers,
  });
  expect(denied.statusCode).toBe(401);
}, 180_000);
