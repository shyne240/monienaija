import * as http from 'node:http';
import { chromium } from 'playwright';
import { WalletService } from '../src/wallet/wallet.service';
import { CustomerService } from '../src/customer/customer.service';
import { CustomerStatus } from '../src/customer/customer.enums';
import {
  KycTierEvidenceReader,
  type TierEvidenceSnapshot,
} from '../src/kyc-verification/kyc-tier-evidence.reader';
import { approveIsolatedKycTierPolicy } from './support/kyc-governance-fixtures';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { TestNotificationProvider } from '../src/notification/notification-provider.interface';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

// Disposable database, real authentication and support services, in-memory notification adapter.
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
const notifications = new TestNotificationProvider();
const snapshots = new Map<string, TierEvidenceSnapshot>();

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
  console.log(`isolated-agent: database ${name} in ${cluster.socketDirectory}`);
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
    .overrideProvider(KycTierEvidenceReader)
    .useValue({
      read: (_manager: unknown, id: string) => Promise.resolve(snapshots.get(id) ?? null),
    })
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(notifications)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  await seedActivationConfig();
  await setPolicy();
}, 180_000);

afterAll(async () => {
  if (app) await app.close();
  if (db?.isInitialized) await db.destroy();
  if (admin.isInitialized) {
    if (created) {
      await admin.query(`DROP DATABASE "${name}"`);
      const remaining = await admin.query<Array<{ datname: string }>>(
        'SELECT datname FROM pg_database WHERE datname=$1',
        [name],
      );
      if (remaining.length) throw new Error(`Disposable database still exists: ${name}`);
      console.log(`isolated-agent: verified database absent ${name}`);
    }
    await admin.destroy();
  }
});

async function setPolicy() {
  const req = { all: [], any: [] };
  const definition = {
    regulatoryRequirementsConfirmed: true,
    effectiveFrom: '2020-01-01T00:00:00.000Z',
    effectiveUntil: null,
    regulatory: { LEVEL_1: req, LEVEL_2: req },
    operator: { LEVEL_1: req, LEVEL_2: req },
  };
  await approveIsolatedKycTierPolicy(db, cluster, definition);
}

async function seedActivationConfig() {
  const classId = randomUUID();
  const classCode = 'B2C_TEST_DEFAULT';
  await db.query(
    `INSERT INTO customer_classes(id,reference,code,name,kind,status,enabled,configuration_status,is_default,created_by,version,created_at,updated_at)
     VALUES($1,$2,$3,'B2C Test Default','CUSTOMER','ACTIVE',true,'CONFIGURED',false,'fixture',1,clock_timestamp(),clock_timestamp())
     ON CONFLICT (id) DO NOTHING`,
    [classId, `cc-${classId.slice(0, 8)}`, classCode],
  );
  for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3']) {
    await db.query(
      `INSERT INTO customer_tier_default_classes(tier,class_id,status,approved_at,approved_by,reason,created_by,updated_by,version,created_at,updated_at)
       VALUES($1,$2,'APPROVED',clock_timestamp(),'fixture','test seed','fixture','fixture',1,clock_timestamp(),clock_timestamp())
       ON CONFLICT (tier) DO UPDATE SET class_id=EXCLUDED.class_id,status='APPROVED',approved_at=clock_timestamp(),approved_by='fixture',updated_at=clock_timestamp()`,
      [tier, classId],
    );
  }
  const productCode = 'B2C_TEST_PRODUCT';
  await db.query(
    `INSERT INTO products(code,name,domain,currency,product_scope,status,enabled,configuration_status,created_by,version,created_at,updated_at)
     VALUES($1,'B2C Test Product','CUSTOMER','NGN','V1','ACTIVE',true,'CONFIGURED','fixture',1,clock_timestamp(),clock_timestamp())
     ON CONFLICT (code) DO UPDATE SET status='ACTIVE',enabled=true,configuration_status='CONFIGURED',updated_at=clock_timestamp()`,
    [productCode],
  );
  await db.query(
    `INSERT INTO fee_rules(id,product_code,currency,flat_fee_minor,percentage_bps,minimum_fee_minor,maximum_fee_minor,vat_bps,effective_from,effective_to,priority,is_active,created_by,version,created_at,updated_at,customer_class_code)
     VALUES($1,$2,'NGN',0,0,0,0,0,clock_timestamp()-interval '1 day',NULL,100,true,'fixture',1,clock_timestamp(),clock_timestamp(),$3)`,
    [randomUUID(), productCode, classCode],
  );
  const profileCode = 'B2C_TEST_PROFILE';
  await db.query(
    `INSERT INTO limit_profiles(code,name,kind,status,enabled,configuration_status,created_by,version,created_at,updated_at)
     VALUES($1,'B2C Test Profile','CUSTOMER','ACTIVE',true,'CONFIGURED','fixture',1,clock_timestamp(),clock_timestamp())
     ON CONFLICT (code) DO UPDATE SET status='ACTIVE',enabled=true,configuration_status='CONFIGURED',updated_at=clock_timestamp()`,
    [profileCode],
  );
  for (const dim of [
    'MAX_AMOUNT_PER_TX',
    'DAILY_AMOUNT',
    'WEEKLY_AMOUNT',
    'MONTHLY_AMOUNT',
    'WALLET_BALANCE_MAX',
  ]) {
    await db.query(
      `INSERT INTO limit_rules(id,limit_profile_code,product,direction,channel,currency,dimension,limit_value_minor,limit_value_count,version,effective_from,effective_to,is_active,priority,created_by,created_at,updated_at,is_unlimited)
       VALUES($1,$2,$3,NULL,NULL,'NGN',$4,100000000,NULL,1,clock_timestamp()-interval '1 day',NULL,true,100,'fixture',clock_timestamp(),clock_timestamp(),false)`,
      [randomUUID(), profileCode, productCode, dim],
    );
  }
  await db.query(
    `INSERT INTO limit_assignments(id,limit_profile_code,subject_type,subject_id,segment_code,precedence,effective_from,effective_to,is_active,created_by,version,created_at,updated_at)
     VALUES($1,$2,'SEGMENT',NULL,$3,100,clock_timestamp()-interval '1 day',NULL,true,'fixture',1,clock_timestamp(),clock_timestamp())`,
    [randomUUID(), profileCode, classCode],
  );
}
test('disposable trusted evidence recipient lookup and safe navigation', async () => {
  const agentId = randomUUID();
  const password = '246813';
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  const classId = randomUUID();
  await db.query(
    `INSERT INTO agent_classes (id, reference, code, name, is_active, applicable_services) VALUES ($1,$2,$3,'Synthetic Agent class',true,$4::jsonb)`,
    [
      classId,
      `REF-${classId}`,
      `CLASS-${classId}`,
      JSON.stringify(['CASH_IN', 'CASH_OUT', 'CASH_TO_CASH']),
    ],
  );
  await db.query(
    `INSERT INTO agents (id, reference, status, agent_class_id) VALUES ($1,$2,'ACTIVE',$3)`,
    [agentId, `SYNTHETIC-${agentId}`, classId],
  );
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
  // The established integration fixture uses is_synthetic=false to pass the real production gate.
  // This is fictional test data only in the verified disposable cluster, with a local evidence reader.
  const customerId = randomUUID();
  const phone = '8099999999';
  await db.query(
    `INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic) VALUES($1,$2,'INDIVIDUAL','DRAFT','LEVEL_1','APPROVED',false)`,
    [customerId, customerId],
  );
  await db.query(
    `INSERT INTO customer_contact_methods(customer_id,type,value,normalized_value,is_primary,verified_at) VALUES($1,'PHONE',$2,$2,true,clock_timestamp())`,
    [customerId, phone],
  );
  await db.query(
    `INSERT INTO customer_kyc_assessments(customer_id,kyc_level,kyc_status,assessed_by,expires_at) VALUES($1,'LEVEL_1','APPROVED','fixture',clock_timestamp()+interval '1 hour')`,
    [customerId],
  );
  snapshots.set(customerId, {
    identityRevision: 'fixture',
    evidence: [
      {
        id: randomUUID(),
        customerId,
        identityRevision: 'fixture',
        type: 'BVN',
        status: 'VERIFIED',
        provenance: 'VERIFIED_PROVIDER',
        verifiedAt: new Date(Date.now() - 10000),
        expiresAt: new Date(Date.now() + 1800000),
      },
    ],
  });
  await app
    .get(CustomerService)
    .updateStatus(customerId, { status: CustomerStatus.ACTIVE, actor: 'fixture' });
  await app
    .get(WalletService)
    .createWallet({ customerId, currency: 'NGN', idempotencyKey: randomUUID() });
  const statuses: Record<string, number> = {};
  const recipientStatuses: number[] = [];
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (!url.startsWith('/local/api/')) {
      const up = http.request(
        {
          host: '127.0.0.1',
          port: 8126,
          path: url,
          method: req.method,
          headers: { ...req.headers, host: '127.0.0.1:8126', origin: 'http://127.0.0.1:8126' },
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      up.on('error', () => {
        res.statusCode = 502;
        res.end();
      });
      req.pipe(up);
      return;
    }
    const path = url.slice(6);
    const method = req.method ?? 'GET';
    if (
      !(
        (method === 'GET' &&
          /^\/api\/v1\/agents\/me\/(financial-position|profile|capabilities|receiving-number|transactions|transfer-recipient)(\?.*)?$/.test(
            path,
          )) ||
        (method === 'POST' && path === '/api/v1/agents/sessions')
      )
    ) {
      res.writeHead(403);
      res.end('audit route refused');
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const headers: Record<string, string> = {};
        for (const key of ['authorization', 'content-type']) {
          const value = req.headers[key];
          if (typeof value === 'string') headers[key] = value;
        }
        const result = await app.inject({
          method,
          url: path,
          headers,
          ...(body ? { payload: body } : {}),
        });
        if (method === 'GET') statuses[path.split('?')[0]!] = result.statusCode;
        if (method === 'GET' && path.startsWith('/api/v1/agents/me/transfer-recipient?')) {
          recipientStatuses.push(result.statusCode);
        }
        res.writeHead(result.statusCode, { 'content-type': 'application/json' });
        res.end(result.body);
      })().catch(() => {
        res.writeHead(500);
        res.end();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No local audit listener');
  const browser = await chromium.launch({
    executablePath: '/tmp/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib' },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
    await page.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') await route.abort();
      else await route.continue();
    });
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('input').first().waitFor({ timeout: 120000 });
    await page.locator('input').nth(0).fill(agentId);
    await page.locator('input').nth(1).fill(password);
    await page.getByText('Sign in', { exact: true }).last().click();
    await page.getByTestId('nav-cash-to-wallet').waitFor({ timeout: 30000 });
    await page.getByTestId('nav-cash-to-wallet').click();
    await page.getByTestId('recipient-input').fill(phone);
    await page.getByTestId('recipient-verify-button').click();
    await page.getByTestId('recipient-identity-card').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/trusted-cashin-verified.png',
      mask: [
        page.getByTestId('recipient-input'),
        page.getByTestId('recipient-display'),
        page.getByTestId('recipient-number'),
      ],
    });
    await page.getByTestId('recipient-continue').click();
    await page.getByTestId('amount-input').waitFor();
    await page.getByText('Enter cash-in amount').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/trusted-cashin-amount.png',
      mask: [page.getByText(/Crediting wallet of/)],
    });
    await page.getByTestId('amount-continue').click();
    await page.getByTestId('amount-error').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-b6.png',
      mask: [page.getByText(/Crediting wallet of/)],
    });
    await page.getByTestId('amount-input').fill('2500');
    await page.getByTestId('amount-input').blur();
    expect(await page.getByTestId('amount-input').inputValue()).toBe('2,500.00');
    expect(await page.getByTestId('amount-preview').innerText()).toContain('2,500.00');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-b7.png',
      mask: [page.getByText(/Crediting wallet of/)],
    });
    await page.getByTestId('amount-input').fill('999999');
    expect(await page.getByTestId('amount-preview').innerText()).toContain('999,999.00');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-b8-preview.png',
      mask: [page.getByText(/Crediting wallet of/)],
    });
    await page.getByTestId('amount-input').fill('2500');
    await page.getByTestId('amount-continue').click();
    await page.getByTestId('confirm-summary-card').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/trusted-cashin-review.png',
      mask: [
        page.getByTestId('confirm-recipient'),
        page.getByTestId('confirm-number'),
        page.getByTestId('pin-input'),
      ],
    });
    await page.getByTestId('pin-input').fill('1234');
    expect(await page.getByTestId('pin-input').getAttribute('type')).toBe('password');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-b10.png',
      mask: [
        page.getByTestId('confirm-recipient'),
        page.getByTestId('confirm-number'),
        page.getByTestId('pin-input'),
      ],
    });
    // No financial submission. Return using the application back control.
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('amount-input').waitFor();
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('recipient-input').waitFor();
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('nav-wallet-to-cash').click();
    await page.getByTestId('w2c-recipient-input').fill(phone);
    await page.getByTestId('w2c-recipient-verify-button').click();
    await page.getByTestId('w2c-customer-identity-card').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/trusted-cashout-verified.png',
      mask: [
        page.getByTestId('w2c-recipient-input'),
        page.getByTestId('w2c-customer-display'),
        page.getByTestId('w2c-customer-number'),
      ],
    });
    await page.getByTestId('w2c-recipient-continue').click();
    await page.getByTestId('w2c-amount-input').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-c5.png',
      mask: [page.getByText(/Debiting customer wallet of/)],
    });
    await page.getByTestId('w2c-amount-continue').click();
    await page.getByTestId('w2c-amount-error').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-c6.png',
      mask: [page.getByText(/Debiting customer wallet of/)],
    });
    await page.getByTestId('w2c-amount-input').fill('1500');
    await page.getByTestId('w2c-amount-input').blur();
    expect(await page.getByTestId('w2c-amount-input').inputValue()).toBe('1,500.00');
    expect(await page.getByTestId('w2c-amount-preview').innerText()).toContain('1,500.00');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-c7.png',
      mask: [page.getByText(/Debiting customer wallet of/)],
    });
    await page.getByTestId('w2c-amount-input').fill('999999');
    expect(await page.getByTestId('w2c-amount-preview').innerText()).toContain('999,999.00');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-c8-preview.png',
      mask: [page.getByText(/Debiting customer wallet of/)],
    });
    await page.getByTestId('w2c-amount-input').fill('1500');
    await page.getByTestId('w2c-amount-continue').click();
    await page.getByTestId('w2c-storage-error').waitFor();
    expect(await page.getByRole('button', { name: 'Send verification code' }).isDisabled()).toBe(
      true,
    );
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/recipient-c9-storage.png',
      mask: [page.getByTestId('w2c-confirm-customer'), page.getByTestId('w2c-confirm-number')],
    });
    // Do not press any authorization or financial action.
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('w2c-amount-input').waitFor();
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('w2c-recipient-input').waitFor();
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId('nav-cash-to-cash').click();
    await page.getByTestId('beneficiary-phone-input').fill(phone);
    await page.getByTestId('beneficiary-verify-button').click();
    await page.getByTestId('beneficiary-resolved-card').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/trusted-sendcash-verified.png',
      mask: [
        page.getByTestId('beneficiary-phone-input'),
        page.getByTestId('beneficiary-display'),
        page.getByTestId('beneficiary-number'),
      ],
    });
    expect(recipientStatuses).toEqual([200, 200, 200]);
    expect(await app.get(WalletService).listWallets(agentId)).toHaveLength(0);
    expect(notifications.sent).toHaveLength(0);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 180_000);
