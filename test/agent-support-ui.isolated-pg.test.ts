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

test('browser creates and retrieves one support ticket after a lost response and sign in', async () => {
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
  let lost = false;
  const keys: string[] = [];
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
      (method === 'POST' &&
        (/^\/api\/v1\/agents\/sessions(?:\/logout)?$/.test(path) ||
          /^\/api\/v1\/agents\/me\/support\/tickets(?:\/[^/]+\/messages)?$/.test(path)));
    if (!allowed) {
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
        for (const key of ['authorization', 'content-type', 'idempotency-key']) {
          const value = req.headers[key];
          if (typeof value === 'string') headers[key] = value;
        }
        const result = await app.inject({
          method,
          url: path,
          headers,
          ...(body ? { payload: body } : {}),
        });
        if (method === 'POST' && path === '/api/v1/agents/me/support/tickets') {
          keys.push(headers['idempotency-key'] ?? '');
          if (!lost && result.statusCode === 201) {
            lost = true;
            res.destroy();
            return;
          }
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
        '[data-testid="agent-reference"],[data-testid="account-reference"],[data-testid="account-agent-id"],[data-testid="agent-id"],[data-testid="account-class"],[data-testid="support-success-reference"],[data-testid="support-detail-reference"],[data-testid^="support-ticket-ref"]{visibility:hidden!important}',
    });
    const balance = page.getByTestId('financial-balance');
    await balance.waitFor();
    expect(await balance.innerText()).toContain('0.00');
    await page.getByTestId('activity-empty').waitFor();
    await page.screenshot({ path: '.handoff/agent-audit-resumption/current/home-zero.png' });
    await page.getByTestId('float-visibility-toggle').click();
    expect(await balance.innerText()).not.toContain('0.00');
    await page.getByTestId('float-visibility-toggle').click();
    expect(await balance.innerText()).toContain('0.00');
    await page.getByTestId('tab-support').click();
    await page.getByTestId('support-new-ticket-button').click();
    await page.getByTestId('support-submit-button').click();
    await page.getByText('Subject must be at least 3 characters.').waitFor();
    await page.getByTestId('support-input-subject').fill('Synthetic profile question');
    await page
      .getByTestId('support-input-description')
      .fill('Please help with this synthetic profile question.');
    await page.getByTestId('support-submit-button').click();
    await page.getByTestId('support-success-card').waitFor({ timeout: 15000 });
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-submitted.png',
    });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    const rows: Array<{ id: string; related_transfer_id: string | null }> = await db.query(
      `SELECT id, related_transfer_id FROM support_tickets WHERE agent_id=$1`,
      [agentId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.related_transfer_id).toBeNull();
    await page.getByTestId('support-back-to-list-button').click();
    await page.locator('[data-testid=tab-account]:visible').first().click();
    await page.getByTestId('account-logout').click();
    await page.getByText('Agent sign in', { exact: true }).waitFor();
    await signIn();
    await page.locator('[data-testid=tab-support]:visible').first().click();
    await page.getByTestId(`support-ticket-item-${rows[0]!.id}`).click();
    await page.getByTestId('support-detail-subject').waitFor();
    expect(await page.getByTestId('support-detail-subject').innerText()).toBe(
      'Synthetic profile question',
    );
    await page.getByTestId('support-reply-input').fill('Additional synthetic details.');
    await page.getByTestId('support-reply-button').click();
    await page
      .locator('[data-testid^=support-message-]')
      .filter({ hasText: 'Additional synthetic details.' })
      .waitFor();
    const stored: Array<{ body: string }> = await db.query(
      'SELECT body FROM support_ticket_messages WHERE ticket_id=$1',
      [rows[0]!.id],
    );
    expect(stored.map((item) => item.body)).toContain('Additional synthetic details.');
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/support-reopened-reply.png',
    });
    expect(notifications.sent).toHaveLength(0);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 180_000);
