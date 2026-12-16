import * as http from 'node:http';
import { chromium } from 'playwright';
import { WalletService } from '../src/wallet/wallet.service';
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
    .useValue(notifications)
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

test('support list loading, empty, failure retry, populated detail and back use normal navigation', async () => {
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
  await app.get(WalletService).createWallet({
    customerId: agentId,
    currency: 'NGN',
    idempotencyKey: `zero-wallet-${randomUUID()}`,
  });
  let failList = true;
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const realListStatuses: number[] = [];
  let injectedFailures = 0;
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
    const allowed =
      (method === 'GET' &&
        /^\/api\/v1\/agents\/me\/(financial-position|profile|capabilities|receiving-number|transactions|support\/tickets(?:\/[^/?]+(?:\/messages)?)?)(\?.*)?$/.test(
          path,
        )) ||
      (method === 'POST' && /^\/api\/v1\/agents\/sessions(?:\/logout)?$/.test(path));
    if (!allowed) {
      res.writeHead(403);
      res.end('audit route refused');
      return;
    }
    const list =
      method === 'GET' && /^\/api\/v1\/agents\/me\/support\/tickets(?:\?.*)?$/.test(path);
    if (list && failList) {
      void held.then(() => {
        injectedFailures++;
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'Temporarily unavailable' }));
      });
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
        if (list) realListStatuses.push(result.statusCode);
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
    const signIn = async () => {
      await page.locator('input').first().waitFor({ timeout: 120000 });
      await page.locator('input').nth(0).fill(agentId);
      await page.locator('input').nth(1).fill(password);
      await page.getByText('Sign in', { exact: true }).last().click();
      await page.getByTestId('home-screen').waitFor({ timeout: 30000 });
    };
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'domcontentloaded' });
    await signIn();
    await page.addStyleTag({
      content:
        '[data-testid^="support-ticket-ref"],[data-testid="support-detail-reference"],[data-testid="agent-reference"],[data-testid="account-reference"],[data-testid="account-agent-id"]{visibility:hidden!important}',
    });
    await page.getByTestId('tab-support').click();
    await page.getByTestId('support-loading').waitFor();
    await page.locator('[data-testid=tab-home]:visible').first().waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-list-loading-after.png',
    });
    await page.locator('[data-testid=tab-home]:visible').first().click();
    await page.getByTestId('home-screen').waitFor();
    await page.locator('[data-testid=tab-support]:visible').first().click();
    await page.getByTestId('support-loading').waitFor();
    release();
    await page.getByText('Could Not Load Support').waitFor({ timeout: 25000 });
    expect(injectedFailures).toBeGreaterThan(0);
    expect(realListStatuses).toEqual([]);
    await page.locator('[data-testid=tab-home]:visible').first().waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-list-error-after.png',
    });
    await page.locator('[data-testid=tab-home]:visible').first().click();
    await page.getByTestId('home-screen').waitFor();
    await page.locator('[data-testid=tab-support]:visible').first().click();
    await page.getByText('Could Not Load Support').waitFor();
    failList = false;
    await page.getByText('Retry', { exact: true }).click();
    await page.getByTestId('support-empty-card').waitFor({ timeout: 20000 });
    expect(realListStatuses).toContain(200);
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-list-empty.png',
    });
    const ticketId = randomUUID();
    await db.query(
      `INSERT INTO support_tickets (id, reference, agent_id, created_by_type, created_by_id, subject, category, description, status, priority)
      VALUES ($1,$2,$3,'AGENT',$3::uuid::text,'Synthetic account question','PROFILE','A synthetic support question.','OPEN','MEDIUM')`,
      [ticketId, `SYNTHETIC-${ticketId}`, agentId],
    );
    await page.locator('[data-testid=tab-account]:visible').first().click();
    await page.getByTestId('account-logout').click();
    await page.getByText('Agent sign in', { exact: true }).waitFor();
    await signIn();
    // The list uses a 15-second stale time; wait for its normal refetch on remount.
    await page.waitForTimeout(16000);
    await page.locator('[data-testid=tab-support]:visible').first().click();
    await page.getByTestId(`support-ticket-item-${ticketId}`).waitFor({ timeout: 20000 });
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-list-populated.png',
    });
    await page.getByTestId(`support-ticket-item-${ticketId}`).click();
    expect(await page.getByTestId('support-detail-subject').innerText()).toBe(
      'Synthetic account question',
    );
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-list-detail.png',
    });
    await page.getByRole('button', { name: /back/i }).first().click();
    await page.getByTestId(`support-ticket-item-${ticketId}`).waitFor();
    expect(await page.getByTestId('support-ticket-count').innerText()).toContain('1 request');
    expect((await app.get(WalletService).listWallets(agentId))[0]?.balanceMinor).toBe('0');
    expect(notifications.sent).toHaveLength(0);
  } finally {
    release();
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 180_000);
