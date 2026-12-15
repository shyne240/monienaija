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

test('Agent support survives logout and validation errors without an external notification', async () => {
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
  const signIn = async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/sessions',
      payload: { agentId, password },
    });
    expect(response.statusCode).toBe(200);
    const { accessToken } = JSON.parse(response.body) as { accessToken: string };
    return { authorization: `Bearer ${accessToken}` };
  };
  const headers = await signIn();
  const url = '/api/v1/agents/me/support/tickets';
  const invalid = await app.inject({
    method: 'POST',
    url,
    headers,
    payload: { subject: '', category: 'OTHER', description: '' },
  });
  expect(invalid.statusCode).toBe(400);
  const payload = {
    subject: 'Synthetic profile question',
    category: 'PROFILE',
    description: 'Please help with this synthetic profile question.',
  };
  const requestHeaders = { ...headers, 'idempotency-key': `support-${randomUUID()}` };
  const createdTicket = await app.inject({ method: 'POST', url, headers: requestHeaders, payload });
  expect(createdTicket.statusCode).toBe(201);
  const ticket = JSON.parse(createdTicket.body) as {
    id: string;
    status: string;
    relatedTransferId: string | null;
  };
  expect(ticket).toMatchObject({ status: 'OPEN', relatedTransferId: null });
  const replay = await app.inject({ method: 'POST', url, headers: requestHeaders, payload });
  expect(replay.statusCode).toBe(201);
  expect((JSON.parse(replay.body) as { id: string }).id).toBe(ticket.id);
  const loggedOut = await app.inject({
    method: 'POST',
    url: '/api/v1/agents/sessions/logout',
    headers,
    payload: {},
  });
  expect(loggedOut.statusCode).toBe(200);
  expect(
    (await app.inject({ method: 'GET', url: `${url}/${ticket.id}`, headers })).statusCode,
  ).toBe(401);
  const newHeaders = await signIn();
  const reopened = await app.inject({
    method: 'GET',
    url: `${url}/${ticket.id}`,
    headers: newHeaders,
  });
  expect(reopened.statusCode).toBe(200);
  expect(reopened.json()).toMatchObject({
    id: ticket.id,
    ...payload,
    status: 'OPEN',
    relatedTransferId: null,
  });
  const invalidMessage = await app.inject({
    method: 'POST',
    url: `${url}/${ticket.id}/messages`,
    headers: newHeaders,
    payload: { body: '' },
  });
  expect(invalidMessage.statusCode).toBe(400);
  const message = await app.inject({
    method: 'POST',
    url: `${url}/${ticket.id}/messages`,
    headers: newHeaders,
    payload: { body: 'Additional synthetic details.' },
  });
  expect(message.statusCode).toBe(201);
  const messages = await app.inject({
    method: 'GET',
    url: `${url}/${ticket.id}/messages`,
    headers: newHeaders,
  });
  expect(messages.statusCode).toBe(200);
  expect(JSON.stringify(messages.json())).toContain('Additional synthetic details.');
  expect(notifications.sent).toHaveLength(0);
}, 180_000);
