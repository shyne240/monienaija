#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 — boots the real customer API for the customer-mobile theme walkthrough.
 *
 * Follows the proven wallet-statement acceptance bootstrap: a disposable EmbeddedPostgreSQL
 * cluster, the integration harness (fully migrated from scratch), the real AppModule in-process
 * with the platform's own TestNotificationProvider (so the customer-registration OTP flow runs
 * for real) and the approved KYC test-evidence seam so wallet provisioning can pass the governed
 * gate on this disposable database.
 *
 * The notification provider additionally mirrors every delivery to
 * /tmp/arena20-notifications.json so a separate capture process can read OTP codes.
 *
 * Run:
 *   node scripts/arena20-boot-api.cjs
 * Environment:
 *   ARENA20_API_PORT (default 3000), ARENA20_PG_PORT (default 55444)
 */
require('ts-node/register/transpile-only');
require('reflect-metadata');

const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const EmbeddedPostgres = require('embedded-postgres').default;

const API_PORT = Number(process.env.ARENA20_API_PORT || 3000);
const PG_PORT = Number(process.env.ARENA20_PG_PORT || 55444);
const NOTIFICATIONS_FILE = '/tmp/arena20-notifications.json';

async function main() {
  const cluster = new EmbeddedPostgres({
    databaseDir: `/tmp/arena20-pg-${process.pid}`,
    port: PG_PORT,
    user: 'arena20',
    password: randomUUID(),
    persistent: false,
    onLog: () => {},
    onError: (m) => console.error('[pg]', m),
  });

  await cluster.initialise();
  await cluster.start();
  await cluster.createDatabase('monienaija');
  const cfg = cluster.getPgClient().connectionParameters;

  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
  process.env.DB_HOST = '127.0.0.1';
  process.env.DB_PORT = String(cfg.port);
  process.env.DB_NAME = 'monienaija';
  process.env.DB_USER = cfg.user;
  process.env.DB_PASSWORD = cfg.password;
  process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
  process.env.PG_TEST_RUN_ID = `arena20${Date.now().toString(36)}`;
  process.env.NOTIFICATION_WORKER_ENABLED = 'false';
  process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
  process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';

  const { createIntegrationDataSourceFromScratch } = require('../test/support/pg-harness');
  const dataSource = await createIntegrationDataSourceFromScratch('arena20');

  const { Test } = require('@nestjs/testing');
  const { ValidationPipe } = require('@nestjs/common');
  const { FastifyAdapter } = require('@nestjs/platform-fastify');
  const { AppModule } = require('../src/app.module');
  const {
    createTestEvidenceReader,
    overrideTrustedEvidenceReader,
  } = require('../test/support/kyc-test-evidence-reader');
  const { NOTIFICATION_PROVIDER_TOKEN } = require('../src/notification/notification.constants');
  const {
    TestNotificationProvider,
  } = require('../src/notification/notification-provider.interface');

  class FileMirrorNotificationProvider extends TestNotificationProvider {
    async send(request) {
      const result = await super.send(request);
      try {
        const existing = JSON.parse(fs.readFileSync(NOTIFICATIONS_FILE, 'utf8'));
        existing.push({
          destination: request.destination,
          message: request.message,
          at: new Date().toISOString(),
        });
        fs.writeFileSync(NOTIFICATIONS_FILE, JSON.stringify(existing, null, 2));
      } catch {
        fs.writeFileSync(
          NOTIFICATIONS_FILE,
          JSON.stringify(
            [{ destination: request.destination, message: request.message, at: new Date().toISOString() }],
            null,
            2,
          ),
        );
      }
      return result;
    }
  }

  const smsProvider = new FileMirrorNotificationProvider();
  const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(require('typeorm').DataSource)
    .useValue(dataSource)
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(smsProvider);
  const mod = await overrideTrustedEvidenceReader(builder, kycEvidence).compile();
  const app = mod.createNestApplication(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  // The Expo web origin talks to this API directly from the capture browser.
  app.enableCors({
    origin: ['http://localhost:8081', 'http://127.0.0.1:8081'],
    credentials: false,
  });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  await app.listen({ port: API_PORT, host: '0.0.0.0' });
  fs.writeFileSync(NOTIFICATIONS_FILE, '[]');
  console.log(`ARENA20_API_READY on ${API_PORT}`);
}

main().catch((error) => {
  console.error('ARENA20_API_FAILED', error);
  process.exit(1);
});
