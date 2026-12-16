import * as http from 'node:http';
import { chromium } from 'playwright';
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

test('first sign-in requires credential rotation and persists the replacement', async () => {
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
    (id, agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status, failed_authentication_count, account_locked, version, rotation_required)
    VALUES ($1,$2,$3,'SCRYPT',1,NOW(),'ACTIVE',0,false,1,true)`,
    [
      randomUUID(),
      agentId,
      `scrypt$16384$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`,
    ],
  );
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
        /^\/api\/v1\/agents\/me\/(financial-position|profile|capabilities|receiving-number|transactions|transaction-pin|contact)(\?.*)?$/.test(
          path,
        )) ||
      (method === 'POST' &&
        (/^\/api\/v1\/agents\/sessions(?:\/logout)?$/.test(path) ||
          path === '/api/v1/agents/credentials/rotate'));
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
    await page.getByTestId('login-button').waitFor({ timeout: 120000 });
    await page.getByTestId('login-button').click();
    expect(await page.getByTestId('login-error').innerText()).toContain('Agent ID');
    await page.getByTestId('agent-id-input').fill(agentId);
    await page.getByTestId('password-input').fill('111111');
    const [refused] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/agents/sessions') && response.request().method() === 'POST',
      ),
      page.getByTestId('login-button').click(),
    ]);
    expect(refused.status()).toBe(401);
    await page.getByTestId('login-error').waitFor();
    expect(await page.getByTestId('login-error').innerText()).toMatch(
      /invalid|credentials|passcode/i,
    );
    await page.getByTestId('agent-id-input').fill(agentId);
    await page.getByTestId('password-input').fill(password);
    await page.getByTestId('login-button').click();
    await page.getByTestId('rotate-button').waitFor();
    expect(await page.getByTestId('home-screen').count()).toBe(0);
    await page.getByTestId('rotate-button').click();
    await page.getByText('Your current (temporary) password is required').waitFor();
    await page.screenshot({
      path: '.handoff/agent-audit-resumption/current/rotation-validation.png',
    });
    await page.getByTestId('current-password-input').fill(password);
    await page.getByTestId('new-password-input').fill('135790');
    await page.getByTestId('confirm-password-input').fill('135791');
    await page.getByTestId('rotate-button').click();
    await page.getByText('The two passcodes do not match. Please re-enter them.').waitFor();
    await page.getByTestId('confirm-password-input').fill('135790');
    await page.getByTestId('rotate-button').click();
    await page.getByTestId('home-screen').waitFor({ timeout: 30000 });
    const credentials: Array<{ rotation_required: boolean; password_version: number }> =
      await db.query(
        'SELECT rotation_required, password_version FROM agent_authentication_credentials WHERE agent_id=$1',
        [agentId],
      );
    expect(credentials[0]).toMatchObject({ rotation_required: false, password_version: 2 });
    await page.getByTestId('tab-account').click();
    await page.getByTestId('account-logout').click();
    await page.getByTestId('login-button').waitFor();
    await page.getByTestId('agent-id-input').fill(agentId);
    await page.getByTestId('password-input').fill('135790');
    await page.getByTestId('login-button').click();
    await page.getByTestId('home-screen').waitFor({ timeout: 30000 });
    expect(notifications.sent).toHaveLength(0);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 180_000);
